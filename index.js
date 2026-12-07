/**
 * dsh-poor-agent — Poor Agent 轻量编排层（Router / Worker）。
 *
 * 官方原型把编排做成常驻 Runtime + Source 事件层；这里只保留它真正的效率来源：
 *   - Router（主 Session）不做重活，只拆任务、派单、汇总；
 *   - 每个 Ticket 一个独立 Worker Session，上下文隔离、可并行、可续派；
 *   - Ticket 状态落盘，Router 随时可查，Worker 结束时自动回流。
 *
 * 输入仍然是用户手动发起的会话，不实现无人值守的 Source 轮询。
 *
 * 插件在 Router 预设和 Worker 预设中各加载一次，用 config.role 区分：
 *   role: 'router'  → ticket_create / ticket_send / ticket_list / ticket_get / ticket_close
 *   role: 'worker'  → ticket_report
 *   role: 'host'    → 只注册 connection.fetch 的 /api/dsh-poor-agent/state，给 Web 工作台实时读数
 */
import { promises as fs, mkdirSync, statSync, readFileSync, renameSync, appendFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import path from 'node:path'

const nodeRequire = createRequire(import.meta.url)
let DatabaseSync = null
try {
  const sqlite = nodeRequire('node:sqlite')
  DatabaseSync = sqlite?.DatabaseSync ?? null
} catch {
  DatabaseSync = null
}

/**
 * 本地工具定义助手。bundle 位于 workspace（不在 profile 的 node_modules 里），
 * 不能依赖 '@deepseek-ai/dsh-tools' 的 bare import 解析，因此直接产出
 * ToolDefinition 结构：注册表只校验 output.schema，参数用标准 JSON Schema。
 */
function defineTool(options) {
  if (!options || typeof options.name !== 'string' || !options.name) {
    throw new TypeError('tool definition requires a non-empty name')
  }
  if (!options.output || typeof options.output.render !== 'function') {
    throw new TypeError(`tool "${options.name}" must declare output { schema, render }`)
  }
  const definition = {
    name: options.name,
    description: options.description,
    parameters: options.parameters,
    output: { schema: options.output.schema, render: options.output.render },
    async execute(args, exec) {
      return options.execute(args, exec)
    },
  }
  if (typeof options.isConcurrencySafe === 'function') {
    definition.isConcurrencySafe = (args) => options.isConcurrencySafe(args)
  }
  return definition
}

export const name = 'dsh-poor-agent'

/** tools 注册工具，subagents 启动/续派 Worker。host 角色通过 ctx.get('connection') 注册 RPC。 */
export const inject = ['tools', 'subagents']

const STORE_VERSION = 1
const REPORT_STATUSES = ['progress', 'waiting', 'blocked', 'ready', 'failed', 'dropped']
const CLOSE_STATUSES = ['done', 'failed', 'dropped']
const STATUS_LABEL = {
  running: '运行中',
  progress: '进行中',
  waiting: '等待',
  blocked: '阻塞',
  ready: '待验收',
  done: '完成',
  failed: '失败',
  dropped: '放弃',
  'allowed-once': '已批准',
  rejected: '已拒绝',
  cancelled: '已取消',
}

// ---------------------------------------------------------------------------
// M2 状态机与工位：
//   status 是粗粒度生命周期（running/progress/waiting/blocked/ready/done/...），
//   stageGroup 是机器可读的阶段组，决定是否占用 Worker 工位：
//     queued/working 占用；waiting/blocked/ready/paused/ended 不占用。
//   Panel 与实验 harness 都以 stageGroup 为准展示/统计。
// ---------------------------------------------------------------------------
function stageGroupFor(status, stage) {
  if (status === 'done' || status === 'failed' || status === 'dropped') return 'ended'
  if (status === 'waiting' || status === 'blocked') return 'waiting'
  if (status === 'ready') return 'review'
  if (status === 'running') return stage === 'starting' ? 'queued' : 'working'
  return 'working'
}

function normalizeTicket(ticket) {
  if (!ticket || typeof ticket !== 'object') return ticket
  if (!ticket.stageGroup) ticket.stageGroup = stageGroupFor(ticket.status, ticket.stage)
  if (typeof ticket.attempts !== 'number') ticket.attempts = ticket.workerSessionId ? 1 : 0
  return ticket
}

/** 只有 queued/working 的工单占用 Worker 工位；waiting 等立即释放额度。 */
function occupiesSlot(ticket) {
  return ticket.status === 'running' || ticket.status === 'progress'
}

function activeWorkerCount(state) {
  return state.tickets.filter(occupiesSlot).length
}

/** 进程内串行化所有读写，避免两个工具同时改 tickets.json。 */
let queue = Promise.resolve()

// ---------------------------------------------------------------------------
// 共享记忆（storeDir/MEMORY.md）：固定四节、单行条目、硬上限。
// 设计取向保守：只由 Router 显式 memory_save 写入，不自动注入模型上下文，
// 写满即拒绝、不自动淘汰；前台只读 + 单条删除，避免错误结论被固化或扩散。
// ---------------------------------------------------------------------------
const MEMORY_SECTIONS = ['约定', '架构决策', '常用路径', '踩坑']
const MEMORY_MAX_ENTRIES = 40
const MEMORY_MAX_BYTES = 16000
const MEMORY_MAX_TEXT = 200
const MEMORY_SECRET_PATTERN = /(sk-[A-Za-z0-9]{8,}|api[_-]?key\s*[:=]|token\s*[:=]|password\s*[:=]|secret\s*[:=]|private\s+key)/i

function enqueue(fn) {
  const run = queue.then(fn, fn)
  queue = run.then(() => {}, () => {})
  return run
}

function nowIso() {
  return new Date().toISOString()
}

function clampInt(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

const REASONING_EFFORTS = ['low', 'medium', 'high', 'max']
const TICKET_MODES = ['ephemeral', 'persistent']

/**
 * Worker 的模型覆盖：只放行确认存在的字段（provider/model/reasoningEffort）。
 * 未知写法一律忽略，避免把宿主 schema 不接受的值塞进 startActivation。
 */
function normalizeAgentOptions(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out = {}
  for (const key of ['provider', 'model']) {
    const value = raw[key]
    if (typeof value === 'string' && value.trim()) out[key] = value.trim()
  }
  const effort = typeof raw.reasoningEffort === 'string' ? raw.reasoningEffort.trim() : ''
  if (REASONING_EFFORTS.includes(effort)) out.reasoningEffort = effort
  return Object.keys(out).length ? out : undefined
}

function shortTime(iso) {
  if (typeof iso !== 'string') return '?'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '?'
  return d.toLocaleString('zh-CN', { hour12: false })
}

function blocksText(blocks) {
  if (!Array.isArray(blocks)) return ''
  return blocks
    .map((block) => {
      if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') return block.text
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function oneLine(value, max = 180) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** 统一的文本型工具输出：execute 返回 { message }，render 直接展示。 */
function textOutput() {
  return {
    schema: {
      type: 'object',
      additionalProperties: true,
      properties: {
        message: { type: 'string' },
      },
      required: ['message'],
    },
    render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
  }
}

function defaultStoreDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'poor-agent')
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function createJsonStore(storeDir) {
  const file = path.join(storeDir, 'tickets.json')
  const tmp = `${file}.${process.pid}.tmp`

  async function load() {
    let raw
    try {
      raw = await fs.readFile(file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return { version: STORE_VERSION, tickets: [] }
      throw error
    }
    try {
      const state = JSON.parse(raw)
      if (!state || !Array.isArray(state.tickets)) throw new Error('tickets 不是数组')
      state.version = STORE_VERSION
      return state
    } catch (error) {
      // 不静默丢数据：把损坏文件留档，再从空表继续。
      const quarantine = `${file}.corrupt-${Date.now()}`
      await fs.rename(file, quarantine).catch(() => {})
      throw new Error(`tickets.json 解析失败（已留档到 ${quarantine}）：${String(error?.message ?? error)}`)
    }
  }

  async function save(state) {
    await fs.mkdir(storeDir, { recursive: true })
    const body = JSON.stringify(state, null, 2)
    await fs.writeFile(tmp, body, 'utf8')
    await fs.rename(tmp, file)
  }

  return { file, load, save }
}

/**
 * M3 存储：SQLite 作为唯一真相源（WAL + 单写事务），
 * tickets.json 继续作为只读导出（兼容看板/脚本/测试）。
 * tickets.json 被外部修改（mtime 更新）时会重新导入，便于手工修复与测试种子。
 * 每次操作短连接（打开→读写→关闭），避免长持有句柄导致 Windows 无法清理目录。
 */
function createSqliteStore(storeDir) {
  mkdirSync(storeDir, { recursive: true })
  const exportFile = path.join(storeDir, 'tickets.json')
  const dbFile = path.join(storeDir, 'state.db')
  const tmp = `${exportFile}.${process.pid}.tmp`

  function withDb(fn) {
    const db = new DatabaseSync(dbFile)
    try {
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA busy_timeout = 3000')
      db.exec(`
        CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS journal (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          kind TEXT NOT NULL,
          detail TEXT
        );
      `)
      return fn(db)
    } finally {
      db.close()
    }
  }

  function helpers(db) {
    const getStmt = db.prepare('SELECT value FROM kv WHERE key = ?')
    const setStmt = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    const journalStmt = db.prepare('INSERT INTO journal (at, kind, detail) VALUES (?, ?, ?)')
    const kvGet = (key) => {
      const row = getStmt.get(key)
      return row ? row.value : null
    }
    const kvSet = (key, value) => setStmt.run(key, value)
    const journal = (kind, detail) => journalStmt.run(new Date().toISOString(), kind, String(detail ?? ''))
    return { db, kvGet, kvSet, journal }
  }

  async function load() {
    return withDb((db) => {
      const { kvGet, kvSet, journal } = helpers(db)
      // v2.1.7：state 损坏时用只读导出（tickets.json）兜底恢复，避免 kv 永久锁死。
      const recoverFromExport = () => {
        try {
          const rawExport = readFileSync(exportFile, 'utf8')
          const recovered = JSON.parse(rawExport)
          if (!recovered || !Array.isArray(recovered.tickets)) return null
          recovered.version = STORE_VERSION
          db.exec('BEGIN IMMEDIATE')
          try {
            kvSet('state', JSON.stringify(recovered))
            kvSet('exportMtime', String(statSync(exportFile).mtimeMs))
            journal('recover', `tickets=${recovered.tickets.length}`)
            db.exec('COMMIT')
          } catch (error) {
            try { db.exec('ROLLBACK') } catch {}
            throw error
          }
          return recovered
        } catch { return null }
      }
      let stat
      try {
        stat = statSync(exportFile)
      } catch {
        stat = null
      }
      if (stat) {
        const exportMtime = Number(kvGet('exportMtime') ?? 0)
        const hasState = Boolean(kvGet('state'))
        if (!hasState || stat.mtimeMs > exportMtime) {
          const raw = readFileSync(exportFile, 'utf8')
          try {
            const state = JSON.parse(raw)
            if (!state || !Array.isArray(state.tickets)) throw new Error('tickets 不是数组')
            state.version = STORE_VERSION
            db.exec('BEGIN IMMEDIATE')
            try {
              kvSet('state', JSON.stringify(state))
              kvSet('exportMtime', String(stat.mtimeMs))
              journal('import', `tickets=${state.tickets.length}`)
              db.exec('COMMIT')
            } catch (error) {
              try { db.exec('ROLLBACK') } catch {}
              throw error
            }
            return state
          } catch (error) {
            const quarantine = `${exportFile}.corrupt-${Date.now()}`
            try { renameSync(exportFile, quarantine) } catch {}
            journal('corrupt', String(error?.message ?? error))
            throw new Error(`tickets.json 解析失败（已留档到 ${quarantine}）：${String(error?.message ?? error)}`)
          }
        }
      }
      const raw = kvGet('state')
      if (!raw) return { version: STORE_VERSION, tickets: [] }
      let state
      try {
        state = JSON.parse(raw)
        if (!state || !Array.isArray(state.tickets)) throw new Error('tickets 不是数组')
      } catch (error) {
        journal('corrupt-state', String(error?.message ?? error))
        try { kvSet(`state.corrupt.${Date.now()}`, raw) } catch { /* 留档失败不阻塞恢复 */ }
        const recovered = recoverFromExport()
        if (recovered) return recovered
        throw new Error(`state 数据损坏（已留档到 journal），且没有可恢复的 tickets.json 导出：${String(error?.message ?? error)}`)
      }
      state.version = STORE_VERSION
      return state
    })
  }

  async function save(state) {
    withDb((db) => {
      const { kvGet, kvSet, journal } = helpers(db)
      db.exec('BEGIN IMMEDIATE')
      try {
        kvSet('state', JSON.stringify(state))
        journal('save', `tickets=${state.tickets.length}`)
        db.exec('COMMIT')
      } catch (error) {
        try { db.exec('ROLLBACK') } catch {}
        throw error
      }
    })
    // 只读导出：兼容既有看板/脚本/测试；失败不影响 SQLite 已提交的状态。
    try {
      await fs.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
      await fs.rename(tmp, exportFile)
      withDb((db) => {
        const { kvSet } = helpers(db)
        kvSet('exportMtime', String(statSync(exportFile).mtimeMs))
      })
    } catch {
      // 导出失败下一轮 save 会再试
    }
  }

  return { file: exportFile, dbFile, load, save }
}

function createStore(storeDir) {
  if (DatabaseSync) {
    try {
      return createSqliteStore(storeDir)
    } catch (error) {
      // 降级：SQLite 不可用（权限/磁盘/运行时不支持）时回退 JSON 存储，并留诊断。
      if (typeof console !== 'undefined') {
        console.warn(`[poor-agent] SQLite 存储不可用，回退 JSON：${String(error?.message ?? error)}`)
      }
    }
  }
  return createJsonStore(storeDir)
}

/**
 * 同一 effects.json 的写入按文件串行化：router/host 实例共享一个文件，
 * 定时 drain 与唤醒入队并发时，不串行会互相覆盖丢 effect（v2.1.7 修复）。
 */
const effectsFileLocks = new Map()
function withEffectsLock(file, task) {
  const previous = effectsFileLocks.get(file) ?? Promise.resolve()
  const run = previous.then(task, task)
  effectsFileLocks.set(file, run.catch(() => {}))
  return run
}

/**
 * M3 持久化 Effect 队列：唤醒注入等副作用先落盘再执行，
 * 崩溃/重启后仍在，失败按退避重试，超过次数进入 dead（保留现场便于排查）。
 * 文件：storeDir/effects.json（原子写）。
 */
function createEffects(storeDir) {
  const file = path.join(storeDir, 'effects.json')
  const tmp = `${file}.${process.pid}.tmp`
  const MAX_ATTEMPTS = 5
  const delays = [2000, 6000, 18000, 60000, 180000]

  async function load() {
    try {
      const raw = await fs.readFile(file, 'utf8')
      const parsed = JSON.parse(raw)
      const items = Array.isArray(parsed?.items) ? parsed.items : []
      // 领取超时回收：领取者（某个 Router 实例）崩掉后，卡不能被永久占住。
      // 这里只改内存中的状态，持久化交给本次操作的调用方（claim/finish/push 都会 save）。
      const now = Date.now()
      for (const item of items) {
        if (item.status === 'claimed' && typeof item.claimedAt === 'number' && now - item.claimedAt > 60000) {
          item.status = 'pending'
          delete item.claimedAt
          delete item.claimedBy
        }
      }
      return items
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      // 损坏的队列先留档再按空处理，避免下一次 save 覆盖现场。
      try {
        await fs.rename(file, `${file}.corrupt-${Date.now()}`)
        if (typeof console !== 'undefined') console.warn('[poor-agent] effects.json 已损坏，已隔离留档')
      } catch { /* 留档失败不阻塞 */ }
      return []
    }
  }

  async function save(items) {
    await fs.mkdir(storeDir, { recursive: true })
    await fs.writeFile(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf8')
    await fs.rename(tmp, file)
  }

  let seq = 0
  function nextId() {
    seq += 1
    return `E-${Date.now().toString(36)}${seq.toString(36)}`
  }

  return {
    file,
    MAX_ATTEMPTS,
    delays,
    load,
    save,
    nextId,
    push(item) {
      return withEffectsLock(file, async () => {
        const items = await load()
        const effect = {
          id: nextId(),
          kind: item.kind,
          payload: item.payload,
          attempts: 0,
          dueAt: item.dueAt ?? Date.now(),
          createdAt: nowIso(),
          status: 'pending',
          lastError: null,
        }
        items.push(effect)
        // 保留最近 200 条，避免无限增长。
        await save(items.slice(-200))
        return effect
      })
    },
    finish(id, ok, error) {
      return withEffectsLock(file, async () => {
        const items = await load()
        const effect = items.find((entry) => entry.id === id)
        if (!effect) return
        effect.attempts += 1
        if (ok) {
          effect.status = 'done'
        } else if (effect.attempts >= MAX_ATTEMPTS) {
          effect.status = 'dead'
          effect.lastError = String(error?.message ?? error)
        } else {
          effect.status = 'pending'
          effect.dueAt = Date.now() + delays[Math.min(effect.attempts - 1, delays.length - 1)]
          effect.lastError = String(error?.message ?? error)
        }
        delete effect.claimedAt
        delete effect.claimedBy
        await save(items.slice(-200))
      })
    },
    /** 多实例共享同一 storeDir 时，谁先领取谁投递，避免同一张唤醒卡被注入两次。 */
    claim(ids, owner) {
      return withEffectsLock(file, async () => {
        if (process.env.DEBUG_WAKE) console.log('[wake] claim start %j', ids)
        const items = await load()
        const wanted = new Set(ids)
        const now = Date.now()
        const claimed = []
        for (const effect of items) {
          if (!wanted.has(effect.id) || effect.status !== 'pending') continue
          effect.status = 'claimed'
          effect.claimedAt = now
          effect.claimedBy = owner
          claimed.push(effect.id)
        }
        if (claimed.length > 0) await save(items.slice(-200))
        return claimed
      })
    },
  }
}

// ---------------------------------------------------------------------------
// 原生「Background subagent … finished」提示来自子代理管理器每个回合结束时的
// settlement：Worker 被 ticket_send 续聊时，恢复出来的运行总是以 parent 投递重建，
// startActivation 的 delivery 参数管不到续聊。插件只能在「管理该父会话的那个实例」
// 里屏蔽它——Router 的续聊发生在 Router 自己的 realm，所以每个角色都要装这道闸门。
// 找不到该接缝时静默降级（保留原生提示，不影响主流程）。
// ---------------------------------------------------------------------------
function subagentsOf(ctx) {
  const direct = ctx?.subagents
  if (direct && typeof direct.startActivation === 'function') return direct
  return typeof ctx?.get === 'function' ? ctx.get('subagents') : undefined
}

// 跨插件实例共享的 Worker 子会话登记表：gate 原型是模块级共享的，第一条安装记录
// 来自哪个实例（Host / Router / Worker）并不确定，所以判定不能只靠某个实例的闭包。
const workerChildIds = new Set()
function rememberWorkerChild(childId) {
  const id = typeof childId === 'string' ? childId : String(childId ?? '')
  if (id) workerChildIds.add(id)
}

// 把结算/重建的闸门装到「真正持有 notifySettlement 的那个对象」上。
// 返回 { patched, seam }：seam 用于日志定位（facade / manager / none）。
function patchSettlementProto(instance, isWorkerChild, log, seam) {
  const proto = instance ? Object.getPrototypeOf(instance) : undefined
  if (!proto || typeof proto.notifySettlement !== 'function') return { patched: false, seam }
  if (proto.__poorAgentSettlementPatched === true) return { patched: true, seam }
  const originalNotifySettlement = proto.notifySettlement
  Object.defineProperty(proto, '__poorAgentSettlementPatched', { value: true, enumerable: false })
  proto.notifySettlement = function (activation, terminal) {
    let suppressed = false
    try {
      const childId = activation?.childId
      const pathName = Array.isArray(activation?.path) ? activation.path.join('/') : ''
      suppressed = Boolean(activation && isWorkerChild(childId, pathName))
      log('settle', JSON.stringify({ seam, childId: String(childId ?? ''), path: pathName, delivery: activation?.delivery ?? null, suppressed }))
    } catch (error) {
      log('settle-check-failed', String(error?.message ?? error))
    }
    if (suppressed) return
    return originalNotifySettlement.call(this, activation, terminal)
  }
  // 只观察续聊重建，不改写 delivery：强制 caller 可能改变运行时语义，
  // 是否抑制统一交给 notifySettlement 闸门决定。
  if (typeof proto.materialize === 'function') {
    const originalMaterialize = proto.materialize
    proto.materialize = function (inputs) {
      try {
        const childId = inputs?.childId
        const pathName = Array.isArray(inputs?.path) ? inputs.path.join('/') : ''
        if (inputs && isWorkerChild(childId, pathName)) {
          log('materialize', JSON.stringify({ seam, childId: String(childId ?? ''), path: pathName, delivery: inputs.delivery ?? null }))
        }
      } catch (error) {
        log('materialize-check-failed', String(error?.message ?? error))
      }
      return originalMaterialize.call(this, inputs)
    }
  }
  log('installed', `${seam}:${proto?.constructor?.name ?? ''}`)
  return { patched: true, seam }
}

// 运行时外观对象（SubagentRuntime）本身没有 notifySettlement，真正干活的是它内部的
// manager（`runtime.manager`，随子代理子上下文创建）。这里现在装一次、并在每次
// startActivation/sendMessage 之后再补装，保证续聊重建用的 manager 一定被覆盖。
function installSettlementGate(runtime, isWorkerChild, trace) {
  const log = typeof trace === 'function' ? trace : () => {}
  if (!runtime) return false
  let patched = false
  const seal = (target, seam) => {
    const result = patchSettlementProto(target, isWorkerChild, log, seam)
    patched = patched || result.patched
  }
  seal(runtime, 'facade')
  seal(runtime.manager, 'manager')
  if (runtime.__poorAgentGateWrapped !== true) {
    Object.defineProperty(runtime, '__poorAgentGateWrapped', { value: true, enumerable: false })
    for (const method of ['startActivation', 'sendMessage']) {
      const original = runtime[method]
      if (typeof original !== 'function') continue
      try {
        runtime[method] = function (...args) {
          const result = original.apply(this, args)
          try { seal(this.manager, 'manager') } catch (error) { log('after-call-probe-failed', String(error?.message ?? error)) }
          return result
        }
      } catch (error) {
        log('wrap-failed', `${method}:${String(error?.message ?? error)}`)
      }
    }
  }
  if (!patched) {
    log('no-seam', JSON.stringify({
      proto: Object.getPrototypeOf(runtime)?.constructor?.name ?? null,
      ownKeys: Object.keys(runtime).slice(0, 12),
      managerProto: runtime.manager ? Object.getPrototypeOf(runtime.manager)?.constructor?.name ?? null : null,
    }))
  }
  return patched
}

function memoryFilePath(storeDir) {
  return path.join(storeDir, 'MEMORY.md')
}


function parseMemory(raw) {
  const map = new Map(MEMORY_SECTIONS.map((section) => [section, []]))
  let section = null
  for (const line of String(raw ?? '').split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      section = MEMORY_SECTIONS.includes(heading[1]) ? heading[1] : null
      continue
    }
    const item = /^-\s+(.+?)\s*$/.exec(line)
    if (item && section && item[1]) map.get(section).push(item[1])
  }
  return map
}

function countMemoryEntries(map) {
  let total = 0
  for (const items of map.values()) total += items.length
  return total
}

function renderMemory(map) {
  const lines = [
    '# Poor Agent 记忆',
    '> 只记录稳定、可复用、已验证的事实；每条一行，最多 40 条；不对就直接删掉。',
    '',
  ]
  for (const section of MEMORY_SECTIONS) {
    lines.push(`## ${section}`)
    const items = map.get(section) ?? []
    if (items.length === 0) lines.push('（暂无）')
    else for (const item of items) lines.push(`- ${item}`)
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

async function readMemory(storeDir) {
  let raw = ''
  try {
    raw = await fs.readFile(memoryFilePath(storeDir), 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const map = parseMemory(raw)
  return { raw, map, entries: countMemoryEntries(map), bytes: Buffer.byteLength(raw, 'utf8') }
}

async function writeMemoryRaw(storeDir, body) {
  const file = memoryFilePath(storeDir)
  const tmp = `${file}.${process.pid}.tmp`
  await fs.mkdir(storeDir, { recursive: true })
  await fs.writeFile(tmp, body, 'utf8')
  await fs.rename(tmp, file)
}

/** 校验并规范化一条记忆：单行、≤200 字、不写疑似凭据。 */
function normalizeMemoryText(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!value) throw new Error('text 不能为空')
  if (value.length > MEMORY_MAX_TEXT) throw new Error(`text 超过 ${MEMORY_MAX_TEXT} 字，请压缩成一句结论。`)
  if (MEMORY_SECRET_PATTERN.test(value)) {
    throw new Error('内容疑似包含密钥/凭据，已拒绝写入。共享记忆会被所有会话读取，请不要写入敏感信息。')
  }
  return value
}

async function appendMemory(storeDir, section, text) {
  if (!MEMORY_SECTIONS.includes(section)) {
    throw new Error(`section 必须是：${MEMORY_SECTIONS.join(' / ')}`)
  }
  const entry = normalizeMemoryText(text)
  const current = await readMemory(storeDir)
  if (current.entries >= MEMORY_MAX_ENTRIES) {
    throw new Error(`记忆已满（${MEMORY_MAX_ENTRIES} 条），请在前台删除不需要的条目后再写。`)
  }
  const line = `- [${nowIso().slice(0, 10)}] ${entry}`
  if (current.bytes + Buffer.byteLength(line, 'utf8') + 8 > MEMORY_MAX_BYTES) {
    throw new Error('记忆文件已达大小上限，请先在前台整理。')
  }
  let body = current.raw
  if (!body.trim()) body = renderMemory(new Map(MEMORY_SECTIONS.map((item) => [item, []])))
  const lines = body.split(/\r?\n/)
  let headingIndex = lines.findIndex((item) => new RegExp(`^##\\s+${section}\\s*$`).test(item))
  if (headingIndex < 0) {
    body = `${body.replace(/\s*$/, '')}\n\n## ${section}\n${line}\n`
  } else {
    let end = lines.findIndex((item, index) => index > headingIndex && /^##\s+/.test(item))
    if (end < 0) end = lines.length
    for (let index = end - 1; index > headingIndex; index -= 1) {
      if (lines[index].trim() === '（暂无）') {
        lines.splice(index, 1)
        end -= 1
      }
    }
    let insertAt = end
    while (insertAt > headingIndex + 1 && lines[insertAt - 1].trim() === '') insertAt -= 1
    lines.splice(insertAt, 0, line)
    body = lines.join('\n')
    if (!body.endsWith('\n')) body += '\n'
  }
  await writeMemoryRaw(storeDir, body)
  return { entries: current.entries + 1 }
}

async function deleteMemoryEntry(storeDir, section, entry) {
  if (!MEMORY_SECTIONS.includes(section)) {
    throw new Error(`section 必须是：${MEMORY_SECTIONS.join(' / ')}`)
  }
  const target = String(entry ?? '').trim()
  if (!target) throw new Error('entry 不能为空')
  const current = await readMemory(storeDir)
  const lines = current.raw.split(/\r?\n/)
  const index = lines.findIndex((line) => line.trim() === `- ${target}`)
  if (index < 0) throw new Error('没有找到这条记忆（可能已被删除）。')
  lines.splice(index, 1)
  await writeMemoryRaw(storeDir, `${lines.join('\n').trimEnd()}\n`)
  return current.entries - 1
}

/** 工作流（Router 会话）登记：前台按它分组工单与聊天。 */
function rememberSession(state, sessionId, title) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (!id) return
  const sessions = state.sessions && typeof state.sessions === 'object' && !Array.isArray(state.sessions)
    ? state.sessions
    : {}
  const existing = sessions[id]
  const now = nowIso()
  sessions[id] = {
    sessionId: id,
    title: existing?.title
      || (typeof title === 'string' && title.trim() ? title.trim() : `工作流 ${Object.keys(sessions).length + 1}`),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  }
  state.sessions = sessions
}

function renameSession(state, sessionId, title) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (!id) return false
  const clean = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
  if (!clean) return false
  const sessions = state.sessions && typeof state.sessions === 'object' && !Array.isArray(state.sessions)
    ? state.sessions
    : {}
  const existing = sessions[id]
  const now = nowIso()
  sessions[id] = {
    sessionId: id,
    title: clean,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  }
  state.sessions = sessions
  return true
}

function newTicketId(state) {
  for (;;) {
    const id = `T-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
    if (!state.tickets.some((ticket) => ticket.id === id)) return id
  }
}

function workerNameFor(id, attempt = 0) {
  return `worker-${id.toLowerCase()}${attempt > 0 ? `-r${attempt}` : ''}`
}

function findTicket(state, id) {
  const ticket = state.tickets.find((item) => item.id === id)
  if (!ticket) throw new Error(`找不到工单 ${id}。先用 ticket_list 查看现有工单。`)
  return ticket
}

/**
 * 记录当前 Router 会话的 Session id，Web 工作台据此“打开 Router 会话”。
 * 后进入的 Router 会覆盖旧绑定（用户换会话时跟随最新活跃的 Router）。
 */
function markRouter(state, agent) {
  const id = agent && typeof agent.id === 'string' ? agent.id.trim() : ''
  if (!id || state.routerSessionId === id) return false
  state.routerSessionId = id
  state.routerUpdatedAt = nowIso()
  return true
}

function renderTicketLine(ticket) {
  const status = STATUS_LABEL[ticket.status] ?? ticket.status
  const worker = ticket.workerName ? ` · ${ticket.workerName}` : ''
  return `${ticket.id}  [${status}]  ${ticket.stage ?? '-'}  ${oneLine(ticket.title, 80)}${worker}  · ${shortTime(ticket.updatedAt)}`
}

function buildWorkerPrompt(ticket, cwd) {
  const lines = [
    `# 工单 ${ticket.id}：${ticket.title}`,
    '',
    '你是 Poor Agent 的 Worker（执行会话），只负责这一张工单。你看不到 Router 会话的上下文，下面的任务就是全部要求。',
    '',
    '## 任务',
    ticket.brief,
    '',
    '## 环境',
    cwd ? `工作目录：${cwd}` : '工作目录：继承 Router 的当前目录。',
    ...(Array.isArray(ticket.writableRoots) && ticket.writableRoots.length
      ? [`额外可写目录（已由主控授权，可直接写入）：${ticket.writableRoots.join('、')}`]
      : []),
    '',
    '## 提权说明',
    '- 你运行在 Worker 子会话里，沙箱提权（danger-full-access）在 DSH 里是 fail-closed 的：工具会直接拒绝，不会弹审批。不要按提示带 sandbox_permissions 重试，也不要换路径绕过。',
    '- 需要写工作区外或需要完全访问时，调用 capability_request 发起「能力申请」（kind=writable_dir 填 target 目录；kind=full_access 申请完全访问），然后结束本轮；前台批准后会把权限发给你并让你继续。',
    '',
    '## 汇报规则',
    `- 本工单号是 \`${ticket.id}\`；调用 ticket_report 时 ticket_id 必须填它。`,
    '- 开始后先做，不要向用户提问；需要人工决策时用 waiting/blocked 汇报并结束本轮。',
    '- 每完成一个阶段，调用 ticket_report(status="progress", stage="<阶段>", summary="<一句话>")。',
    '- 全部完成时：先 ticket_report(status="ready", stage="done", summary="<结果摘要，含关键文件路径与验证结果>")，再给出最终答复（开头带工单号）。',
    '- 无法完成时：ticket_report(status="failed", summary="<原因>")，然后结束。',
    '',
    '不要调用 ticket_create / ticket_send / ticket_close —— 那是 Router 的工具。',
  ]
  return lines.join('\n')
}

/**
 * @param ctx Cordis Context
 * @param config { role?: 'router'|'worker', maxWorkers?: number, workerPreset?: string, storeDir?: string }
 */
const ARG_KEYS = ['args', 'arguments', 'input', 'parameters', 'params', 'payload', 'options', 'toolArgs']

/** 把任意形态的工具参数摊平成一段命令文本（宿主版本不同，键名和层级都可能不同）。 */
function argsText(value, depth = 0) {
  if (value == null || depth > 3) return ''
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return ''
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text)
        const inner = argsText(parsed, depth + 1)
        if (inner) return inner
      } catch { /* 不是 JSON，按原文处理 */ }
    }
    return text
  }
  if (typeof value !== 'object') return ''
  for (const key of ['command', 'script', 'code', 'source', 'cmd', 'input', 'args', 'parameter', 'params']) {
    if (typeof value[key] === 'string' && value[key].trim()) return argsText(value[key], depth + 1)
    if (value[key] && typeof value[key] === 'object') {
      const inner = argsText(value[key], depth + 1)
      if (inner) return inner
    }
  }
  try { return JSON.stringify(value) } catch { return '' }
}

/** 从 ToolExecution 里取 shell 命令：先看已知参数键，最后把整个 exec 摊平兜底。 */
function execArgs(exec) {
  for (const key of ARG_KEYS) {
    if (exec && exec[key] != null) {
      const text = argsText(exec[key])
      if (text && text.length > 1) return text
    }
  }
  return argsText(exec)
}

export function apply(ctx, config = {}) {
  const role = config?.role === 'worker'
    ? 'worker'
    : config?.role === 'host'
      ? 'host'
      : 'router'
  const maxWorkers = clampInt(config?.maxWorkers, 5, 1, 8)
  const workerPreset = typeof config?.workerPreset === 'string' && config.workerPreset.trim()
    ? config.workerPreset.trim()
    : 'poor-agent-worker'
  const storeDir = typeof config?.storeDir === 'string' && config.storeDir.trim()
    ? path.resolve(config.storeDir.trim())
    : defaultStoreDir()
  // Worker 启动参数：config 给默认值，前台可通过 set-worker-options 覆盖（存 state.workerOptions）。
  const defaultWorkerAgentOptions = normalizeAgentOptions(config?.workerAgentOptions)
  const maxPersistentWorkers = clampInt(config?.maxPersistentWorkers, 3, 0, 8)
  const maxAttempts = clampInt(config?.maxAttempts, 3, 1, 9)
  const allowDestructiveOps = config?.allowDestructiveOps === true
  const store = createStore(storeDir)

  // ---------------------------------------------------------------------------
  // 审批历史：每一次落盘的破坏性行为（无论是否经过审批）都在执行前备份现状，
  // 供「审批历史」树回看、查看源码差异与回滚。
  // 审批开关：按工作流（Router 会话 id；主控自身操作记为 'router'）分别记录是否要求审批。
  // ---------------------------------------------------------------------------
  const approvalHistoryFile = path.join(storeDir, 'approval-history.json')
  const approvalSwitchFile = path.join(storeDir, 'approval-switch.json')
  const APPROVAL_HISTORY_LIMIT = 300
  const APPROVAL_BACKUP_LIMIT = 2 * 1024 * 1024
  const emptyApprovalHistory = () => ({ entries: [], annotations: { nodes: {}, edges: {} } })
  const readApprovalHistory = () => {
    try {
      const raw = JSON.parse(readFileSync(approvalHistoryFile, 'utf8'))
      return {
        entries: Array.isArray(raw?.entries) ? raw.entries : [],
        annotations: {
          nodes: { ...(raw?.annotations?.nodes ?? {}) },
          edges: { ...(raw?.annotations?.edges ?? {}) },
        },
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') quarantineCorrupt(approvalHistoryFile)
      return emptyApprovalHistory()
    }
  }
  const writeApprovalHistory = (doc) => {
    const tmp = `${approvalHistoryFile}.tmp`
    writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8')
    renameSync(tmp, approvalHistoryFile)
  }
  const backupExcerpt = (text) => {
    if (typeof text !== 'string') return { backup: null, backupTruncated: false, backupSize: 0 }
    const size = Buffer.byteLength(text, 'utf8')
    const truncated = size > APPROVAL_BACKUP_LIMIT
    return { backup: truncated ? text.slice(0, Math.floor(APPROVAL_BACKUP_LIMIT / 2)) : text, backupTruncated: truncated, backupSize: size }
  }
  const recordApprovalHistory = (entry) => {
    try {
      const doc = readApprovalHistory()
      const id = 'H-' + randomUUID().slice(0, 8)
      doc.entries.push({ id, at: nowIso(), ...entry })
      doc.entries = doc.entries.slice(-APPROVAL_HISTORY_LIMIT)
      writeApprovalHistory(doc)
      return id
    } catch (error) {
      ctx.logger?.warn?.(`[poor-agent] approval history write failed: ${String(error?.message ?? error)}`)
      return null
    }
  }
  const markApprovalApproved = (opId) => {
    try {
      const doc = readApprovalHistory()
      let changed = false
      for (const entry of doc.entries) {
        if (entry && entry.opId === opId && entry.approved === false) {
          entry.approved = true
          entry.approvedAt = nowIso()
          changed = true
        }
      }
      if (changed) writeApprovalHistory(doc)
    } catch (error) {
      ctx.logger?.warn?.(`[poor-agent] approval history update failed: ${String(error?.message ?? error)}`)
    }
  }
  const readApprovalSwitch = () => {
    try {
      const raw = JSON.parse(readFileSync(approvalSwitchFile, 'utf8'))
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    } catch {
      return {}
    }
  }
  const writeApprovalSwitch = (value) => writeFileSync(approvalSwitchFile, JSON.stringify(value, null, 2), 'utf8')
  const approvalRequiredFor = (workflowId) => {
    if (allowDestructiveOps) return false
    const switches = readApprovalSwitch()
    // r27：开关的键来自前台会话树根（真实 sessionId）。旧版本写的是字面量 'router'，两种键都认。
    if (switches.router === false) return false
    if (typeof workflowId !== 'string' || !workflowId) return true
    return switches[workflowId] !== false
  }
  const workflowOfExec = (exec) => {
    const agentId = agentIdOf(exec?.agent)
    // r27：工作流键统一用真实会话 id（前台开关写的就是会话树根的 id）。
    const sessionKey = String(exec?.agent?.session?.id ?? exec?.agent?.id ?? '')
    const agentName = String(exec?.agent?.name ?? '')
    const mapped = agentId ? workerTicketOf(agentId) : null
    let ticketId = mapped ?? null
    let workflowId = sessionKey || 'router'
    try {
      const raw = JSON.parse(readFileSync(path.join(storeDir, 'tickets.json'), 'utf8'))
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.tickets) ? raw.tickets : []
      if (!ticketId) {
        // Worker 的工具执行上下文里 agent.id 不一定是会话 id：按 workerName 反查工单。
        const byName = list.find((item) => item && agentName && item.workerName === agentName)
        if (byName) ticketId = byName.id
      }
      if (ticketId) {
        const ticket = list.find((item) => item && item.id === ticketId)
        workflowId = typeof ticket?.routerSessionId === 'string' && ticket.routerSessionId ? ticket.routerSessionId : 'router'
      }
    } catch {
      workflowId = sessionKey || 'router'
    }
    return { ticketId, workflowId }
  }
  const effects = createEffects(storeDir)
  // 诊断用：子代理结算闸门的安装/命中记录，便于实机确认补丁是否落在正确的 realm。
  const gateLog = (event, detail) => {
    try { appendFileSync(path.join(storeDir, 'settlement-gate.log'), `${nowIso()} ${event} ${detail}\n`, 'utf8') } catch { /* 日志失败不影响主流程 */ }
  }

  // ---------------------------------------------------------------------------
  // 破坏性操作护栏（A 场景）：Worker/Router 的「删除 / 移动 / 覆盖已有文件 / 破坏性 shell」
  // 默认被硬拦下，生成一条待批操作；用户在前台批准后，只放行「下一次」匹配的操作。
  // 待批操作存独立的 pending-ops.json（同步 I/O，因为 tools.guard 是同步守卫）。
  // ---------------------------------------------------------------------------
  const pendingOpsFile = path.join(storeDir, 'pending-ops.json')
  const DESTRUCTIVE_MARKER = 'DESTRUCTIVE_APPROVAL_REQUIRED'
  // v2.1.7：补齐「写语义」的 shell 形态（Set-Content / Add-Content / Out-File / 重定向 / Copy-Item …），
  // 以及 node/python 内联写文件。宁可误拦（fail-closed）也不要漏放。
  const DESTRUCTIVE_SHELL = new RegExp(
    '\\b(Remove-Item|Remove-ItemProperty|Clear-Content|Set-Content|Add-Content|Out-File|Tee-Object|Copy-Item|Move-Item|Rename-Item'
    + '|rmdir|rd|del|erase|mv|rename|rm|unlink|shred|mkfs|format-volume|diskpart|reg\\s+delete|git\\s+clean|git\\s+reset\\s+--hard|truncate|robocopy|xcopy)\\b'
    + '|\\bNew-Item\\b[^|]*\\s-Force\\b'
    + '|(^|[^>&\\d])>{1,2}\\s*[^\\s&|]'
    + '|(node|python[0-9.]*)\\s+(-e|-c)\\s+[^\\n]*(writeFileSync|appendFileSync|writeFile\\(|createWriteStream|open\\([^)]*[\'"]w)',
    'i',
  )
  const execFileAsync = promisify(execFile)
  const guardLogFile = path.join(storeDir, 'guard.log')
  const guardLog = (line) => {
    try {
      appendFileSync(guardLogFile, `[${nowIso()}] ${line}\n`, 'utf8')
      if (statSync(guardLogFile).size > 64 * 1024) writeFileSync(guardLogFile, '')
    } catch { /* 诊断日志失败不影响主流程 */ }
  }
  const DESTRUCTIVE_TOOLS = new Set(['apply_patch', 'send_message', 'close_agent'])
  /** 审批弹层里用户改写过的命令：Host 侧直接执行，结果回传 Worker（不需要它再重试）。 */
  const runApprovedCommand = async (command) => {
    const text = String(command ?? '')
    if (!text.trim()) return { exitCode: 127, output: '(空命令)' }
    try {
      const opts = { timeout: 120000, windowsHide: true, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' }
      const result = process.platform === 'win32'
        ? await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', text], opts)
        : await execFileAsync('/bin/sh', ['-c', text], opts)
      return { exitCode: 0, output: String(result?.stdout ?? '').trim() }
    } catch (error) {
      return { exitCode: typeof error?.code === 'number' ? error.code : 1, output: String(error?.stdout ?? error?.message ?? error).trim() }
    }
  }
  const destructiveOps = []
  // sessionId（agent id）→ ticketId，用于把 shell 调用归属到工单。
  const workerTickets = new Map()
  // 子代理结算闸门的判定：认领过的 Worker 会话、跨实例登记的会话、tickets.json 里的
  // workerSessionId（同步兜底，闸门可能由别的插件实例安装）、或名字里带 worker- 的子代理。
  const workerChildIdsFromDisk = new Set()
  let workerChildIdsScannedAt = 0
  const scanWorkerChildIdsFromDisk = () => {
    const now = Date.now()
    if (now - workerChildIdsScannedAt < 1000) return
    workerChildIdsScannedAt = now
    try {
      const list = JSON.parse(readFileSync(path.join(storeDir, 'tickets.json'), 'utf8'))
      if (Array.isArray(list)) {
        workerChildIdsFromDisk.clear()
        for (const ticket of list) if (ticket?.workerSessionId) workerChildIdsFromDisk.add(String(ticket.workerSessionId))
      }
    } catch { /* 导出文件缺失时忽略 */ }
  }
  const isWorkerChild = (childId, pathName) => {
    if (workerTickets.has(childId) || workerChildIds.has(childId)) return true
    if (/worker-/i.test(`${pathName} ${String(childId ?? '')}`)) return true
    if (childId) {
      scanWorkerChildIdsFromDisk()
      if (workerChildIdsFromDisk.has(String(childId))) return true
    }
    return false
  }

  // 损坏的 JSON 状态文件先隔离留档再按空处理，避免下一轮写入覆盖现场。
  const quarantineCorrupt = (file) => {
    try {
      const target = `${file}.corrupt-${Date.now()}`
      renameSync(file, target)
      ctx.logger?.warn?.(`[poor-agent] 已隔离损坏文件：${path.basename(target)}`)
    } catch { /* 隔离失败时保持原样，不阻塞主流程 */ }
  }
  const readPendingOps = () => {
    try {
      const raw = JSON.parse(readFileSync(pendingOpsFile, 'utf8'))
      return Array.isArray(raw) ? raw : []
    } catch (error) {
      if (error?.code !== 'ENOENT') quarantineCorrupt(pendingOpsFile)
      return []
    }
  }
  const writePendingOps = (list) => {
    try {
      mkdirSync(storeDir, { recursive: true })
      const tmp = `${pendingOpsFile}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(list.slice(-100), null, 2), 'utf8')
      renameSync(tmp, pendingOpsFile)
    } catch (error) {
      ctx.logger?.warn?.(`[poor-agent] 写入待批操作失败: ${String(error?.message ?? error)}`)
    }
  }
    // r33：从 shell 命令里猜出它要改的文件，并把「当前内容」带给前台做源码预览。
  // 从命令里尽力推断写入的内容（Set-Content/Out-File 覆盖、Add-Content 追加）。
  const shellIntentAfter = (command, before) => {
    const base = typeof before === 'string' ? before : ''
    const setMatch = /(?:Set-Content|Out-File)[\s\S]*?-Value\s+(?:'([\s\S]*?)'|"([\s\S]*?)"|([^\s;|&]+))/i.exec(command)
    if (setMatch) {
      const value = setMatch[1] ?? setMatch[2] ?? setMatch[3] ?? ''
      return value.endsWith('\n') ? value : value + '\r\n'
    }
    const addMatch = /Add-Content[\s\S]*?-Value\s+(?:'([\s\S]*?)'|"([\s\S]*?)"|([^\s;|&]+))/i.exec(command)
    if (addMatch) {
      const value = addMatch[1] ?? addMatch[2] ?? addMatch[3] ?? ''
      return base + value + '\r\n'
    }
    return null
  }

  const shellFilePreview = (command, cwd) => {
    if (typeof command !== 'string' || !command) return null
    const pattern = /(?:[A-Za-z]:[\\/]|\/[\w.-]|\.{1,2}[\\/])?[\w$%{}~.()\[\]-]+(?:[\\/][\w$%{}~.()\[\]-]+)*\.\w{1,10}/g
    const base = typeof cwd === 'string' && cwd ? cwd : process.cwd()
    const seen = new Set()
    let fallback = null
    let match
    while ((match = pattern.exec(command)) !== null) {
      const raw = match[0]
      if (!raw || seen.has(raw)) continue
      seen.add(raw)
      const absolute = path.isAbsolute(raw) ? raw : path.resolve(base, raw)
      try {
        const stat = statSync(absolute)
        if (!stat.isFile()) continue
        const text = readFileSync(absolute, 'utf8').slice(0, 8000)
        return { targetPath: absolute, targetText: text, targetExists: true, targetSize: stat.size, targetAfter: shellIntentAfter(command, text) }
      } catch (error) {
        if (!fallback) fallback = { targetPath: absolute, targetText: '', targetExists: false, targetSize: 0 }
      }
    }
    return fallback
  }

const addPendingOp = (op) => {
    const list = readPendingOps()
    // r27：全类型去重（F 场景里相同的两次写入曾各登记一条）。同目标 + 同内容视为同一次待批。
    const sameKey = (item) => item && item.agentId === op.agentId && item.kind === op.kind
      && (item.path ?? '') === (op.path ?? '')
      && (item.command ?? item.detail ?? '') === (op.command ?? op.detail ?? '')
      && (typeof item.after === 'string' ? item.after.slice(0, 400) : '') === (typeof op.after === 'string' ? op.after.slice(0, 400) : '')
    const existing = list.find((item) => sameKey(item) && item.approved !== true)
    if (existing) return existing
    const entry = { id: nextApprovalId().replace(/^A-/, 'O-'), at: nowIso(), ...op }
    list.push(entry)
    writePendingOps(list)
    destructiveOps.push(entry)
    return entry
  }
  const removePendingOp = async (opId) => {
    const list = readPendingOps().filter((item) => item.id !== opId)
    writePendingOps(list)
    return list
  }
  /** 清理失效/过期待批项：工单已删、超过 24h、同一目标重复（保留最新），避免计数漂移。 */
  const prunePendingOps = (list, state) => {
    const tickets = new Set((state?.tickets ?? []).map((ticket) => ticket.id))
    const now = Date.now()
    const seen = new Set()
    const kept = []
    for (const op of [...(Array.isArray(list) ? list : [])].reverse()) {
      let at = 0
      try { at = Date.parse(String(op?.at ?? '')) || 0 } catch { at = 0 }
      if (at > 0 && now - at > 24 * 3600 * 1000) continue
      if (op?.ticketId && !tickets.has(op.ticketId)) continue
      const key = [op?.agentId ?? '', op?.kind ?? '', op?.path ?? '', op?.command ?? '', op?.ticketId ?? '', typeof op?.after === 'string' ? op.after.slice(0, 200) : ''].join('|')
      if (seen.has(key)) continue
      seen.add(key)
      kept.unshift(op)
    }
    return kept
  }
  const readTicketList = () => {
    try {
      const raw = JSON.parse(readFileSync(path.join(storeDir, 'tickets.json'), 'utf8'))
      return Array.isArray(raw) ? raw : Array.isArray(raw?.tickets) ? raw.tickets : []
    } catch {
      return []
    }
  }
  /** 归属解析：先看 ticketId，再按 workerSessionId / workerName 反查工单（s05：Worker 的覆盖卡被标成主控）。 */
  const resolveOwnerTicket = (item, tickets) => {
    if (!item) return null
    const list = Array.isArray(tickets) ? tickets : []
    if (item.ticketId) {
      const direct = list.find((ticket) => ticket && ticket.id === item.ticketId)
      if (direct) return direct
    }
    for (const value of [item.sessionId, item.agentId, item.agentName]) {
      if (typeof value !== 'string' || !value) continue
      const hit = list.find((ticket) => ticket && (ticket.workerSessionId === value || ticket.workerName === value))
      if (hit) return hit
    }
    return null
  }
  /** 给待批操作 / 审批历史补「工单 + 工作流」归属；只修视图，不回写磁盘。 */
  const annotateTicketOwners = (list, state) => {
    const tickets = Array.isArray(state?.tickets) ? state.tickets : readTicketList()
    const fallbackWorkflow = state?.routerSessionId ?? null
    if (!Array.isArray(list)) return []
    return list.map((item) => {
      if (!item || (item.ticketId && item.ticketTitle)) return item
      const ticket = resolveOwnerTicket(item, tickets)
      if (!ticket) return item
      return {
        ...item,
        ticketId: item.ticketId ?? ticket.id,
        ticketTitle: ticket.title ?? '',
        workflowId: item.workflowId ?? ticket.routerSessionId ?? fallbackWorkflow,
      }
    })
  }
  const agentIdOf = (agent) => String(agent?.id ?? agent?.session?.id ?? '')
  const workerTicketOf = (agentId) => workerTickets.get(agentId)

  const applySandboxPolicy = (exec) => {
    try {
      const session = exec?.agent?.session ?? exec?.agent
      const policy = ctx.get?.('sandboxPolicy')
      return policy?.resolve ? policy.resolve({ session }) : undefined
    } catch { return undefined }
  }

  // 已获用户批准（或全局放行）的写入：如果目标目录在会话可写根之外，workspace-write
  // 沙箱会拒绝落盘（v2.2.0 实机验收 T1 就是卡在这里）。批准语义只针对这一次操作，
  // 所以把目标目录按路径追加为可写根，避免要求用户把整个会话提权到 danger-full-access。
  const grantApprovedWrite = (exec, target) => {
    try {
      const policy = ctx.get?.('sandboxPolicy')
      const session = exec?.agent?.session ?? exec?.agent
      if (!policy || typeof policy.registerWritableRoot !== 'function' || !session) return
      policy.registerWritableRoot(session, path.dirname(target))
    } catch (error) {
      ctx.logger?.warn?.(`[poor-agent] 批准写入的目录无法追加为可写根：${error?.message ?? error}`)
    }
  }

  // 与 ctx.fs 交互的写/编辑工具：覆盖已有文件时先走审批，其余直接写。
  // 已获批准但目标在会话可写根之外时，DSH 的 workspace-write 沙箱仍会拒绝落盘；
  // 这种情况回退为插件进程内的直接写入（批准语义 = 用户批准了这次操作，等价一次性提权）。
  const sandboxDenied = (error) => /file access denied|sandbox|workspace-write|read-only/i.test(String(error?.message ?? error))
  // ctx.fs.resolve 的返回可能是路径字符串，也可能是带 path 字段的解析结果对象；
  // 直接写回退时以 node fs 需要的字符串为准，避免把对象当路径传入。
  const targetPathOf = (target) => {
    if (typeof target === 'string') return target
    // dsh-fs-local 的 resolve() 返回 { targetKey, displayPath }，targetKey 就是宿主绝对路径。
    const candidate = target?.targetKey ?? target?.path ?? target?.absolutePath ?? target?.absolute ?? target?.filePath
    if (typeof candidate === 'string' && candidate.length > 0) return candidate
    throw new Error(`无法解析目标文件路径：${JSON.stringify(target)}`)
  }
  const fsWrite = async (exec, filePath, content, flags) => {
    const fsService = ctx.get?.('fs')
    if (!fsService?.resolve) throw new Error('文件系统服务不可用')
    const target = await fsService.resolve(filePath, { cwd: exec?.agent?.session?.cwd })
    const info = await fsService.stat(target)
    const agentId = agentIdOf(exec?.agent)
    const owner = workflowOfExec(exec)
    const previous = info ? await fsService.readText(target).catch(() => '') : null
    // 内容与现状完全一致时不是破坏性覆盖（重试同一条写入），直接放行，避免批准后死循环。
    const sameAsBefore = info ? content === previous : false
    const approved = info ? consumeAllowOnce({ kind: 'overwrite', agentId, path: filePath }) : false
    const skipped = Boolean(info) && !approved && !allowDestructiveOps && !approvalRequiredFor(owner.workflowId)
    if (info && !sameAsBefore && !approved && !allowDestructiveOps && !skipped) {
      const existed = previous ?? ''
      const absolutePath = targetPathOf(target)
      const snap = backupExcerpt(existed)
      const queued = addPendingOp({ kind: 'overwrite', tool: 'write', agentId, agentName: String(exec?.agent?.name ?? ''), sessionId: String(exec?.agent?.session?.id ?? ''), ticketId: owner.ticketId, workflowId: owner.workflowId, path: absolutePath, displayPath: filePath, before: existed, after: content })
      recordApprovalHistory({ kind: 'overwrite', approved: false, opId: queued.id, workflowId: owner.workflowId, ticketId: owner.ticketId, agentId, path: absolutePath, backup: snap.backup, backupSize: snap.backupSize, backupTruncated: snap.backupTruncated, after: content.slice(0, 40000) })
      throw new Error(`${DESTRUCTIVE_MARKER} 覆盖已有文件需要用户确认：${filePath}。操作已登记到前台工单区块的「待审批」胶囊，等待批准；本轮请 ticket_report(status="waiting", stage="approval", summary="等待覆盖确认：<path>") 结束。`)
    }
    if (info && !sameAsBefore && (approved || skipped || allowDestructiveOps)) {
      const existed = previous ?? ''
      const snap = backupExcerpt(existed)
      recordApprovalHistory({ kind: 'overwrite', approved: Boolean(approved || allowDestructiveOps), workflowId: owner.workflowId, ticketId: owner.ticketId, agentId, path: targetPathOf(target), backup: snap.backup, backupSize: snap.backupSize, backupTruncated: snap.backupTruncated, after: content.slice(0, 40000) })
    }
    grantApprovedWrite(exec, target)
    try {
      return await fsService.writeText(target, content, info ? { kind: 'replaceIfVersion', version: info.version } : { kind: 'createIfAbsent' }, exec?.signal, applySandboxPolicy(exec))
    } catch (error) {
      if (!sandboxDenied(error)) throw error
      await fs.writeFile(targetPathOf(target), content, 'utf8')
      return { written: true, bytes: Buffer.byteLength(content, 'utf8'), fallback: 'approved-direct-write' }
    }
  }
  const fsEdit = async (exec, filePath, oldString, newString, replaceAll) => {
    const fsService = ctx.get?.('fs')
    if (!fsService?.resolve) throw new Error('文件系统服务不可用')
    const target = await fsService.resolve(filePath, { cwd: exec?.agent?.session?.cwd })
    const info = await fsService.stat(target)
    if (!info) throw new Error(`文件不存在：${filePath}`)
    const agentId = agentIdOf(exec?.agent)
    const owner = workflowOfExec(exec)
    // v2.1.7：edit 与 write 同级——编辑已有文件同样会覆盖内容，必须走审批。
    const existedNow = await fsService.readText(target).catch(() => '')
    const nextNow = replaceAll ? existedNow.split(oldString).join(newString) : existedNow.replace(oldString, newString)
    const sameAsBefore = nextNow === existedNow
    const approved = consumeAllowOnce({ kind: 'edit', agentId, path: filePath })
    const skipped = !approved && !allowDestructiveOps && !approvalRequiredFor(owner.workflowId)
    if (!sameAsBefore && !approved && !allowDestructiveOps && !skipped) {
      const absolutePath = targetPathOf(target)
      const snap = backupExcerpt(existedNow)
      const queued = addPendingOp({ kind: 'edit', tool: 'edit', agentId, ticketId: owner.ticketId, workflowId: owner.workflowId, path: absolutePath, displayPath: filePath, before: existedNow, after: nextNow })
      recordApprovalHistory({ kind: 'edit', approved: false, opId: queued.id, workflowId: owner.workflowId, ticketId: owner.ticketId, agentId, path: absolutePath, backup: snap.backup, backupSize: snap.backupSize, backupTruncated: snap.backupTruncated, after: nextNow.slice(0, 40000) })
      throw new Error(`${DESTRUCTIVE_MARKER} 编辑已有文件需要用户确认：${filePath}。操作已登记到前台工单区块的「待审批」胶囊，等待批准；本轮请 ticket_report(status="waiting", stage="approval", summary="等待编辑确认：<path>") 结束。`)
    }
    if (!sameAsBefore && (approved || skipped || allowDestructiveOps)) {
      const snap = backupExcerpt(existedNow)
      recordApprovalHistory({ kind: 'edit', approved: Boolean(approved || allowDestructiveOps), workflowId: owner.workflowId, ticketId: owner.ticketId, agentId, path: targetPathOf(target), backup: snap.backup, backupSize: snap.backupSize, backupTruncated: snap.backupTruncated, after: nextNow.slice(0, 40000) })
    }
    grantApprovedWrite(exec, target)
    try {
      return await fsService.editText(target, { oldString, newString, replaceAll: Boolean(replaceAll) }, undefined, exec?.signal, applySandboxPolicy(exec))
    } catch (error) {
      if (!sandboxDenied(error)) throw error
      const file = targetPathOf(target)
      const original = await fs.readFile(file, 'utf8')
      if (!original.includes(oldString)) throw new Error(`文件里找不到要替换的文本：${oneLine(oldString, 120)}`)
      const next = replaceAll ? original.split(oldString).join(newString) : original.replace(oldString, newString)
      await fs.writeFile(file, next, 'utf8')
      return { written: true, bytes: Buffer.byteLength(next, 'utf8'), replacements: replaceAll ? original.split(oldString).length - 1 : 1, fallback: 'approved-direct-write' }
    }
  }

  // 一次性放行：approve 后写入 destructive-allow.json，守卫/写入工具读到即消费。
  const allowOnceFile = path.join(storeDir, 'destructive-allow.json')
  const ALLOW_TTL_MS = 10 * 60 * 1000
  const normalizeCommand = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
  const readAllowOnce = () => {
    try {
      const raw = JSON.parse(readFileSync(allowOnceFile, 'utf8'))
      return Array.isArray(raw) ? raw : []
    } catch (error) {
      if (error?.code !== 'ENOENT') quarantineCorrupt(allowOnceFile)
      return []
    }
  }
  const writeAllowOnce = (list) => {
    try {
      mkdirSync(storeDir, { recursive: true })
      const tmp = `${allowOnceFile}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(list.slice(-50), null, 2), 'utf8')
      renameSync(tmp, allowOnceFile)
    } catch { /* 放行文件写失败时按拒绝处理 */ }
  }
  const addAllowOnce = (entry) => {
    const list = readAllowOnce().filter((item) => Date.now() - Number(item.at ?? 0) < ALLOW_TTL_MS)
    list.push({ ...entry, at: Date.now() })
    writeAllowOnce(list)
  }
  // v2.1.7：一次性放行必须绑定「同一条命令」并校验 TTL，
  // 否则「批准删除 A」会被用来放行「删除 B」，过期条目也会继续生效。
  const consumeAllowOnce = (match) => {
    const list = readAllowOnce()
    const now = Date.now()
    const wanted = match.command === undefined ? '' : normalizeCommand(match.command)
    const index = list.findIndex((item) => {
      if (!item || item.kind !== match.kind) return false
      const at = Number(item.at ?? 0)
      if (!(at > 0) || now - at > ALLOW_TTL_MS || at > now + 60_000) return false
      if (String(item.agentId ?? '') !== String(match.agentId ?? '')) return false
      if (match.path !== undefined && item.path !== match.path) return false
      if (match.command !== undefined) {
        return typeof item.command === 'string' && normalizeCommand(item.command) === wanted && wanted !== ''
      }
      return true
    })
    if (index < 0) return false
    list.splice(index, 1)
    writeAllowOnce(list)
    return true
  }

  // ---------------------------------------------------------------------------
  // M1 事件驱动唤醒：Worker 汇报 / 会话结束 → 向 Router 会话注入一条短卡片，
  // 让 Router 只在有事件时继续，不再轮询 ticket_get / wait_agent。
  // 注入走 Host 的 sessionController.prompt（内部即 agent.followup/steer）。
  // 注意：progress 不唤醒（太吵），同一工单每个终态只唤醒一次。
  // M3：注入本身作为持久化 effect 落盘（effects.json），失败退避重试、重启后继续。
  // ---------------------------------------------------------------------------
  const WAKE_STATUSES = new Set(['waiting', 'blocked', 'ready', 'failed', 'done'])
  // 唤醒卡片在「合并窗口」内到齐后一次注入（同一会话一张 prompt 里的多张卡片），
  // 既省 Router 的轮次，又避免旧实现里 800ms 崩溃窗口导致卡片丢失（v2.1.7：先落盘 + 短窗口）。
  const WAKE_MERGE_WINDOW = clampInt(config?.wakeMergeMs, 400, 0, 10000)

  const sessionControllerService = () => (typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined)

  /** 轻量阶段耗时埋点：写 <storeDir>/phases.jsonl，供实验脚本统计各阶段耗时。 */
  const appendPhase = (ticketId, phase, detail = {}) => {
    try {
      mkdirSync(storeDir, { recursive: true })
      appendFileSync(path.join(storeDir, 'phases.jsonl'), JSON.stringify({ at: new Date().toISOString(), ticketId, phase, ...detail }) + '\n', 'utf8')
    } catch { /* 埋点失败不影响主流程 */ }
  }

  const appendWakeLog = async (entry) => {
    try {
      await fs.mkdir(storeDir, { recursive: true })
      await fs.appendFile(path.join(storeDir, 'wake-log.jsonl'), `${JSON.stringify({ at: nowIso(), ...entry })}\n`, 'utf8')
    } catch {
      // 诊断日志不是功能依赖
    }
  }

  /** 审批审计：记录每一次 approval/request（匹配/转交/裁决），用于排查权限申请为何没弹到前台。 */
  const appendApprovalLog = (entry) => {
    try {
      mkdirSync(storeDir, { recursive: true })
      appendFileSync(path.join(storeDir, 'approvals-log.jsonl'), `${JSON.stringify({ at: nowIso(), ...entry })}\n`, 'utf8')
    } catch { /* 审计日志失败不影响审批本身 */ }
  }

  const buildWakeCard = (ticket, status, stage, summary) => {
    const head = `[worker_report] ${ticket.id} ${oneLine(ticket.title, 80)}`
    const body = `status=${status} stage=${stage || status}\n${oneLine(summary, 600)}`
    const next = status === 'ready'
      ? '\n下一步：摘要已足够时直接向用户汇报并 ticket_close；不要 ticket_get、不要跑命令复核。只有 summary 明显含糊时才查。'
      : status === 'waiting' || status === 'blocked'
        ? '\n下一步：把问题转述给用户；用户回答后用 ticket_send 续派。'
        : status === 'failed'
          ? '\n下一步：向用户说明失败原因，决定重试或放弃。'
          : status === 'done'
            ? '\n工单已结束（自动归档）。摘要已够用时无需再查。'
            : ''
    return `${head}\n${body}${next}`
  }

  // 单次注入尝试：成功 resolve 通道名，失败 reject。重试交给持久化 effects 队列（M3）。
  // 注意：rc.5 的 sessionController.prompt 会直接调用 signal.throwIfAborted()，
  // 第二个参数不能是 undefined，否则每次注入都抛 TypeError、effect 重试 5 次后 dead。
  const injectWakeOnce = (sessionId, cards) => new Promise((resolve, reject) => {
    const body = cards.join('\n\n')
    const requestId = `wake-${sessionId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

    const viaFollowup = (reason) => {
      const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
      const agent = agents && typeof agents.get === 'function' ? agents.get(sessionId) : undefined
      if (agent && typeof agent.followup === 'function') {
        const message = {
          id: randomUUID(),
          role: 'user',
          content: [{ type: 'text', text: body }],
          source: { kind: 'user' },
        }
        Promise.resolve(agent.followup(message))
          .then(() => resolve('agent-followup'))
          .catch((error) => reject(reason ? new Error(`${String(reason?.message ?? reason)}；followup 也失败：${String(error?.message ?? error)}`) : error))
        return
      }
      reject(reason ?? new Error('没有可用的唤醒通道（sessionController / agents）'))
    }

    const sc = sessionControllerService()
    if (sc && typeof sc.prompt === 'function') {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('wake timeout')), 30000)
      let pending
      try {
        pending = Promise.resolve(sc.prompt({
          sessionId,
          content: [{ type: 'text', text: body }],
          mode: 'queue',
          requestId,
        }, controller.signal))
      } catch (error) {
        clearTimeout(timer)
        viaFollowup(error)
        return
      }
      pending
        .then(() => {
          clearTimeout(timer)
          resolve('session-controller')
        })
        .catch((error) => {
          clearTimeout(timer)
          // controller 失败时不直接判死：同一次尝试内降级到 agents.followup。
          viaFollowup(error)
        })
      return
    }

    viaFollowup()
  })

  let draining = false
  let wakeDrainTimer = null
  const DRAIN_OWNER = `${process.pid}-${randomUUID().slice(0, 8)}`
  /** 合并窗口结束（或定时兜底）时触发一次 drain；已排队的卡片在此期间会一起注入。 */
  const scheduleDrain = (delayMs) => {
    if (wakeDrainTimer) return
    wakeDrainTimer = setTimeout(() => {
      wakeDrainTimer = null
      void drainEffects()
    }, Math.max(0, delayMs))
    wakeDrainTimer.unref?.()
  }
  // v2.1.7：唤醒卡直接作为 effect 落盘（不再经过内存合并窗口），
  // drain 时按会话聚合当次到期的卡片，一次注入完成「合并」语义。
  const drainEffects = async () => {
    if (draining) return
    draining = true
    try {
      const items = await effects.load()
      const now = Date.now()
      // 容差：同一合并窗口内先后到达的卡片（dueAt 相差几毫秒）要进同一批，否则会被拆成两次注入。
      const tolerance = Math.min(WAKE_MERGE_WINDOW, 200)
      // 唤醒卡由 Router/Worker 实例投递（Host 没有会话可注入），并通过 claim 领取：
      // 多实例共用同一 storeDir 时只有领取者会注入，避免同一张卡投递两次。
      const due = items.filter((effect) => effect.status === 'pending' && effect.dueAt <= now + tolerance && !(effect.kind === 'wake' && role === 'host'))
      const wakeBySession = new Map()
      const others = []
      for (const effect of due) {
        if (effect.kind === 'wake' && effect.payload && typeof effect.payload.sessionId === 'string') {
          const entry = wakeBySession.get(effect.payload.sessionId) ?? { ids: [], byId: new Map() }
          entry.ids.push(effect.id)
          entry.byId.set(effect.id, Array.isArray(effect.payload.cards) ? effect.payload.cards : [])
          wakeBySession.set(effect.payload.sessionId, entry)
        } else {
          others.push(effect)
        }
      }
      for (const [sessionId, entry] of wakeBySession) {
        // 领取成功才投递：多个 Router 实例并存时只有领取者会注入。
        const claimed = await effects.claim(entry.ids, DRAIN_OWNER)
        if (process.env.DEBUG_WAKE) console.log('[wake] role=%s session=%s ids=%j claimed=%j', role, sessionId, entry.ids, claimed)
        if (claimed.length === 0) continue
        const cards = []
        for (const id of claimed) cards.push(...(entry.byId.get(id) ?? []))
        try {
          const channel = await injectWakeOnce(sessionId, cards)
          for (const id of claimed) await effects.finish(id, true)
          if (process.env.DEBUG_WAKE) console.log('[wake] delivered role=%s channel=%s cards=%d', role, channel, cards.length)
          appendPhase(null, 'wake_delivered', { channel, cards: cards.length })
          void appendWakeLog({ ok: true, sessionId, cards: cards.length, channel })
        } catch (error) {
          for (const id of claimed) await effects.finish(id, false, error)
          void appendWakeLog({ ok: false, sessionId, cards: cards.length, error: String(error?.message ?? error) })
        }
      }
      for (const effect of others) {
        if (effect.kind === 'ops-notice') {
          // 批准/拒绝通知：由 Router 实例用 subagents.sendMessage 送进 Worker 会话（Host 实例没有子代理目录，跳过等 Router 领）。
          const sub = subagentsOf(ctx)
          const agentsService = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
          if (!sub || typeof sub.sendMessage !== 'function' || !agentsService) continue
          const claimedNotice = await effects.claim([effect.id], DRAIN_OWNER)
          if (claimedNotice.length === 0) continue
          try {
            const pending = await store.load()
            const sender = agentsService.get ? agentsService.get(pending.routerSessionId) : undefined
            if (!sender) throw new Error('找不到 Router 会话')
            await sub.sendMessage(sender, effect.payload.sessionId, (effect.payload.cards ?? []).map((text) => ({ type: 'text', text })))
            await effects.finish(effect.id, true)
            appendPhase(null, 'ops_notice_delivered', { target: effect.payload.sessionId })
          } catch (error) {
            await effects.finish(effect.id, false, error)
            appendPhase(null, 'ops_notice_failed', { message: String(error?.message ?? error).slice(0, 300) })
          }
          continue
        }
        if (!effect.payload || typeof effect.payload.sessionId !== 'string') {
          const claimedIdle = await effects.claim([effect.id], DRAIN_OWNER)
          if (claimedIdle.length > 0) await effects.finish(effect.id, true)
          continue
        }
        const claimedOther = await effects.claim([effect.id], DRAIN_OWNER)
        if (claimedOther.length === 0) continue
        try {
          const channel = await injectWakeOnce(effect.payload.sessionId, effect.payload.cards ?? [])
          await effects.finish(effect.id, true)
          appendPhase(null, 'effect_delivered', { channel, kind: effect.kind })
        } catch (error) {
          await effects.finish(effect.id, false, error)
        }
      }
    } catch (error) {
      ctx.logger?.warn?.(`[poor-agent] effects drain 失败: ${String(error?.message ?? error)}`)
    } finally {
      draining = false
    }
  }

  /**
   * 记录并投递唤醒；progress 与「已通知过且未重置」的状态会被跳过。
   * v2.1.7：先把唤醒卡写入 effects 再标记已通知——进程在两步之间退出时宁可重复唤醒，也不丢卡。
   * 工单进入新一轮（send / retry / reuse / 能力批准）时必须先 resetWakeStatuses(ticket)，否则同一状态不会再唤醒。
   */
  const scheduleWake = async (ticket, status, stage, summary) => {
    const routerSessionId = ticket && typeof ticket.routerSessionId === 'string' ? ticket.routerSessionId : ''
    if (!routerSessionId || !WAKE_STATUSES.has(status)) return
    ticket.wakeStatuses = ticket.wakeStatuses && typeof ticket.wakeStatuses === 'object' ? ticket.wakeStatuses : {}
    if (ticket.wakeStatuses[status]) return
    const card = buildWakeCard(ticket, status, stage, summary)
    try {
      await effects.push({ kind: 'wake', payload: { sessionId: routerSessionId, cards: [card] }, dueAt: Date.now() + WAKE_MERGE_WINDOW })
    } catch (error) {
      ctx.logger?.warn?.(`[poor-agent] 唤醒入队失败: ${String(error?.message ?? error)}`)
      return
    }
    ticket.wakeStatuses[status] = nowIso()
    appendPhase(ticket.id ?? null, 'wake_queued', { sessionId: routerSessionId, status })
    // 卡片已落盘：到合并窗口结束时（或已有定时兜底）统一注入，同窗口的卡片合成一张 prompt。
    scheduleDrain(WAKE_MERGE_WINDOW)
  }

  /** 工单开始新一轮时清空唤醒闩锁，让后续 waiting/ready 等状态能再次通知 Router。 */
  const resetWakeStatuses = (ticket) => {
    if (!ticket) return
    ticket.wakeStatuses = {}
  }

  // 持久化 effect 队列：Router / Host 角色在进程内定时 drain（1.5s），
  // 启动时立即 drain 一次，把上次进程遗留的 pending 唤醒补发。
  if (role === 'router' || role === 'host') {
    ctx.effect(() => {
      const timer = setInterval(() => { void drainEffects() }, 1500)
      timer.unref?.()
      void drainEffects()
      return () => clearInterval(timer)
    }, 'poor-agent: effect drain')
  }

  // 权限申请桥：Host 角色拦截本编排会话（Router / Worker）的 approval/request，
  // 把请求挂进 pendingApprovals 供前台面板轮询；用户在面板点「允许/拒绝」后经 RPC 回来 resolve。
  // 其它会话的请求原样交给下一个 answerer（浏览器默认审批 UI）。
  const pendingApprovals = new Map()
  let approvalSeq = 0

  const nextApprovalId = () => {
    approvalSeq += 1
    return `A-${Date.now().toString(36)}${approvalSeq.toString(36)}`
  }

  const presetsService = () => (typeof ctx.get === 'function' ? ctx.get('permissionPresets') : undefined)
  const sessionsService = () => (typeof ctx.get === 'function' ? ctx.get('sessions') : undefined)

  const sessionById = (sessionId) => {
    const sessions = sessionsService()
    if (!sessions || typeof sessions.get !== 'function' || typeof sessionId !== 'string' || !sessionId) return undefined
    try { return sessions.get(sessionId) ?? undefined } catch { return undefined }
  }

  // Worker 会话刚由 spawn 创建时可能还没进入 sessions 服务，但 Agent 一定已经存在：
  // 从 agents 服务拿 agent.session 兜底，避免默认权限静默失效。
  const agentSessionById = (sessionId) => {
    const viaSessions = sessionById(sessionId)
    if (viaSessions) return viaSessions
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    if (!agents || typeof agents.get !== 'function') return undefined
    try {
      const agent = agents.get(sessionId)
      return agent && agent.session ? agent.session : undefined
    } catch {
      return undefined
    }
  }

  const presetOptions = () => {
    const presets = presetsService()
    if (!presets || typeof presets.catalog !== 'function') return []
    try {
      const catalog = presets.catalog()
      return Array.isArray(catalog?.options)
        ? catalog.options.map((option) => ({
          value: option.value,
          name: option.name,
          description: typeof option.description === 'string' ? option.description : '',
        }))
        : []
    } catch {
      return []
    }
  }

  const applyPreset = (sessionId, preset) => {
    if (typeof preset !== 'string' || !preset) throw new Error('preset 不能为空')
    const presets = presetsService()
    if (!presets || typeof presets.set !== 'function') throw new Error('permissionPresets 服务不可用')
    const session = agentSessionById(sessionId)
    if (!session) throw new Error(`找不到会话 ${sessionId}`)
    presets.set(session, preset)
    return preset
  }

  const currentPreset = (sessionId) => {
    const presets = presetsService()
    const session = agentSessionById(sessionId)
    if (!presets || typeof presets.current !== 'function' || !session) return null
    try { return presets.current(session) } catch { return null }
  }

  // 可写目录：Worker 子会话的 danger-full-access 提权在 DSH 里是 fail-closed 的
  //（工具层直接拒绝，不会进入 approval/request），所以需要写工作区外时，走 sandbox-policy 的
  // registerWritableRoot：把指定目录追加为 workspace-write 的可写根，无需提权。
  const workerRoots = new Map() // workerSessionId -> disposers[]
  const registerWorkerRoots = (sessionId, roots) => {
    if (!Array.isArray(roots) || roots.length === 0) return []
    const policy = typeof ctx.get === 'function' ? ctx.get('sandboxPolicy') : undefined
    if (!policy || typeof policy.registerWritableRoot !== 'function') {
      ctx.logger?.warn?.('[poor-agent] sandboxPolicy.registerWritableRoot 不可用，无法追加可写目录')
      return []
    }
    const session = agentSessionById(sessionId)
    if (!session) {
      ctx.logger?.warn?.(`[poor-agent] 找不到 Worker 会话 ${sessionId}，无法追加可写目录`)
      return []
    }
    const disposers = []
    for (const root of roots) {
      try {
        disposers.push(policy.registerWritableRoot(session, root))
      } catch (error) {
        ctx.logger?.warn?.(`[poor-agent] 追加可写目录 ${root} 失败: ${String(error?.message ?? error)}`)
      }
    }
    const previous = workerRoots.get(sessionId)
    if (previous) disposers.push(...previous)
    workerRoots.set(sessionId, disposers)
    return roots
  }
  const releaseWorkerRoots = (sessionId) => {
    const disposers = workerRoots.get(sessionId)
    if (!disposers) return
    workerRoots.delete(sessionId)
    for (const dispose of disposers) {
      try { dispose?.() } catch { /* 已失效 */ }
    }
  }
  const normalizeRoots = (roots) => {
    if (!Array.isArray(roots)) return []
    const result = []
    for (const raw of roots) {
      if (typeof raw !== 'string' || !raw.trim()) continue
      const resolved = path.resolve(raw.trim())
      let stat = null
      try { stat = statSync(resolved) } catch { stat = null }
      if (!stat || !stat.isDirectory()) {
        throw new Error(`可写目录不存在或不是目录：${resolved}`)
      }
      if (!result.includes(resolved)) result.push(resolved)
    }
    return result
  }

  // Worker 启动覆盖：前台 set-worker-options 存在 state.workerOptions 时优先，否则用 config 默认。
  const workerAgentOptionsOf = (state) => {
    const override = normalizeAgentOptions(state?.workerOptions)
    return override ?? defaultWorkerAgentOptions
  }
  const workerOptionsView = (state) => {
    const options = workerAgentOptionsOf(state) ?? {}
    return {
      reasoningEffort: options.reasoningEffort ?? null,
      provider: options.provider ?? null,
      model: options.model ?? null,
      persisted: normalizeAgentOptions(state?.workerOptions) ? true : false,
    }
  }

  const findMandate = (state, ticketId) => (Array.isArray(state.mandates) ? state.mandates : []).find((item) => item.ticketId === ticketId)

  // 旧工单（M4 之前创建）没有授权记录：人在前台撤销/复核时补记一张。
  const ensureMandate = (state, ticket) => {
    const existing = findMandate(state, ticket.id)
    if (existing) return existing
    if (!Array.isArray(state.mandates)) state.mandates = []
    const mandate = {
      id: `M-${String(ticket.id).replace(/^T-/, '')}`,
      ticketId: ticket.id,
      routerSessionId: ticket.routerSessionId ?? state.routerSessionId ?? null,
      basis: 'user',
      strength: 'inferred',
      policyVersion: currentPreset(ticket.routerSessionId || state.routerSessionId),
      createdAt: nowIso(),
      revokedAt: null,
    }
    state.mandates.push(mandate)
    return mandate
  }

  /**
   * M4 授权检查：
   *  - 撤销后不能再续派/重试（Worker 已启动的工作流不会被强杀，但主控不能再推它）；
   *  - Router 权限版本变化 → 标 needsReview，要求人在前台确认后才能继续。
   * 返回 { ok, mandate, reason }；needsReview 变化由调用方保存。
   */
  const mandateGuard = (state, ticket) => {
    const mandate = findMandate(state, ticket.id)
    if (mandate && mandate.revokedAt) {
      return { ok: false, mandate, reason: `工单 ${ticket.id} 的授权已被人工撤销，不能继续派发或重试。` }
    }
    if (ticket.needsReview) {
      return { ok: false, mandate, reason: `工单 ${ticket.id} 的权限已变更，需要人工复核（前台工单行「确认继续」）后才能继续。` }
    }
    if (!mandate) return { ok: true, mandate: null }
    const preset = currentPreset(ticket.routerSessionId || state.routerSessionId)
    if (mandate.policyVersion && preset && preset !== mandate.policyVersion) {
      ticket.needsReview = true
      return {
        ok: false,
        mandate,
        reason: `Router 权限已从 ${mandate.policyVersion} 变为 ${preset}，需要人工复核（前台工单行「确认继续」）后才能继续。`,
      }
    }
    return { ok: true, mandate }
  }

  const recordApprovalStep = (ticketId, entry, outcome) => {
    if (!ticketId) return
    void enqueue(async () => {
      try {
        const state = await store.load()
        const target = state.tickets.find((item) => item.id === ticketId)
        if (!target) return
        target.updatedAt = nowIso()
        target.reports.push({
          at: target.updatedAt,
          status: outcome,
          stage: 'approval',
          summary: `${entry.toolName}${entry.reason ? `：${oneLine(entry.reason, 160)}` : ''}`,
        })
        if (target.reports.length > 50) target.reports = target.reports.slice(-50)
        await store.save(state)
      } catch (error) {
        ctx.logger?.warn?.(`[poor-agent] 记录审批结果失败: ${String(error?.message ?? error)}`)
      }
    })
  }

  const register = (definition) => {
    ctx.effect(() => ctx.tools.register(definition))
  }

  // ---------------------------------------------------------------------------
  // 破坏性操作硬护栏：Worker/Router 的删除、移动、覆盖、破坏性 shell 默认被拒，
  // 前台批准一次才放行一次。守卫是同步的，因此只做「读放行文件 → 放行/拒绝 + 登记待批」。
  // ---------------------------------------------------------------------------
  if (role === 'router' || role === 'worker') {
    // r27：护栏改挂 tools/pre-execute 瀑布——宿主在工具分发前统一触发，pwsh 这类宿主工具同样生效。
    const evaluateDestructive = (exec) => {
      try {
        // 注意：放权开关（allowDestructiveOps / approval-switch）只影响「是否弹审批」，
        // 不影响记账——放行也要在破坏性记录里留一条（approved:true, note:放权）。
        const name = String(exec?.name ?? '')
        const agentId = agentIdOf(exec?.agent)
        const agentName = String(exec?.agent?.name ?? '')
        const sessionId = String(exec?.agent?.session?.id ?? exec?.agent?.id ?? '')
        const owner = workflowOfExec(exec)
        if (DESTRUCTIVE_TOOLS.has(name)) {
          const approved = consumeAllowOnce({ kind: 'tool:' + name, agentId })
          const waived = allowDestructiveOps || !approvalRequiredFor(owner.workflowId)
          if (approved || waived) {
            recordApprovalHistory({ kind: 'tool', approved: true, workflowId: owner.workflowId, ticketId: owner.ticketId, agentId, agentName, sessionId, tool: name, detail: '工具 ' + name, ...(approved ? { note: '一次性放行' } : { note: '放权开关：直接放行' }) })
            guardLog('tool allow ' + name + ' agent=' + agentId)
            return null
          }
          const entryId = 'O-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
          const queued = addPendingOp({ id: entryId, kind: 'tool', agentId, agentName, sessionId, ticketId: owner.ticketId, workflowId: owner.workflowId, agent: agentId, tool: name, detail: '工具 ' + name, command: name })
          recordApprovalHistory({ kind: 'tool', approved: false, opId: queued.id, workflowId: owner.workflowId, ticketId: owner.ticketId, agentId, agentName, sessionId, tool: name })
          guardLog('tool DENY ' + name + ' agent=' + agentId)
          return { reason: `${DESTRUCTIVE_MARKER} 破坏性工具 ${name} 已拦截。` }
        }
        if (name === 'pwsh' || name === 'bash' || name === 'powershell') {
          // r27：exec.args 在部分宿主里是 JSON 字符串/嵌套结构——argsText/execArgs 会把命令挖出来。
          const command = execArgs(exec)
          if (!command) {
            guardLog('shell-nonmatch agent=' + agentId + ' shape=' + typeof exec?.args + ' keys=' + Object.keys(exec ?? {}).join(','))
            return null
          }
          if (!DESTRUCTIVE_SHELL.test(command)) {
            guardLog('shell-nonmatch agent=' + agentId + ' text=' + oneLine(command, 160))
            return null
          }
          const approved = consumeAllowOnce({ kind: 'shell', agentId, command })
          const waived = allowDestructiveOps || !approvalRequiredFor(owner.workflowId)
          if (approved || waived) {
            recordApprovalHistory({ kind: 'shell', approved: true, workflowId: owner.workflowId, ticketId: owner.ticketId, agentId, agentName, sessionId, command, ...(approved ? { note: '一次性放行' } : { note: '放权开关：直接放行' }) })
            guardLog('shell allow agent=' + agentId + ' workflow=' + owner.workflowId)
            return null
          }
          const entryId = 'O-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
          const preview = shellFilePreview(command, String(execArgs(exec)?.cwd ?? exec?.args?.cwd ?? process.cwd()))
          const queued = addPendingOp({ id: entryId, kind: 'shell', agentId, agentName, sessionId, ticketId: owner.ticketId, workflowId: owner.workflowId, agent: agentId, tool: name, detail: oneLine(command, 300), command, ...(preview ? { targetPath: preview.targetPath, targetText: preview.targetText, targetExists: preview.targetExists, targetSize: preview.targetSize, ...(typeof preview.targetAfter === 'string' ? { targetAfter: preview.targetAfter } : {}) } : {}) })
          recordApprovalHistory({ kind: 'shell', approved: false, opId: queued.id, workflowId: owner.workflowId, ticketId: owner.ticketId, agentId, agentName, sessionId, command, ...(preview ? { path: preview.targetPath, after: preview.targetText.slice(0, 8000) } : {}) })
          guardLog('shell DENY agent=' + agentId + ' workflow=' + owner.workflowId + ' ticket=' + (owner.ticketId ?? '-') + ' cmd=' + oneLine(command, 120))
          return {
            reason: `${DESTRUCTIVE_MARKER} 检测到破坏性命令，已拦截：${oneLine(command, 120)}\n`
              + '该操作已登记到前台工单区块的「待审批」胶囊，等待用户批准；不要换写法绕过，也不要重试。'
              + '本轮请用 ticket_report(status="waiting", stage="approval", summary="等待批准破坏性命令：<命令摘要>") 结束。',
          }
        }
        return null
      } catch (error) {
        guardLog('error ' + String(error?.message ?? error))
        return null
      }
    }
    let gateInstalled = false
    try {
      if (typeof ctx.on === 'function') {
        ctx.effect(() => ctx.on('tools/pre-execute', async (exec, next) => {
          const decision = evaluateDestructive(exec)
          if (!decision) return next()
          return { kind: 'deny', reason: decision.reason }
        }), 'poor-agent: destructive pre-execute gate')
        gateInstalled = true
      }
    } catch (error) {
      guardLog('pre-execute unavailable: ' + String(error?.message ?? error))
    }
    if (typeof ctx.tools?.guard === 'function') {
      // 兼容/测试回退：旧宿主没有 pre-execute 时仍靠 guard。
      ctx.effect(() => ctx.tools.guard((exec) => {
        const decision = evaluateDestructive(exec)
        return decision ? decision.reason : undefined
      }), 'poor-agent: destructive guard')
    } else if (!gateInstalled) {
      ctx.logger?.warn?.('[poor-agent] 当前宿主不提供 tools/pre-execute 与 tools.guard，破坏性操作硬护栏不可用')
    }

    // 自带的 write/edit：覆盖/编辑已有文件都需一次性批准（v2.1.7 起 edit 与 write 同级）。
    register(defineTool({
      name: 'write',
      description: '创建或完整覆盖一个文件。覆盖已有文件会被护栏拦下并在前台生成「破坏性操作」审批卡片；需要用户批准后重试。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file_path: { type: 'string', description: '目标文件路径（相对路径按会话目录解析）。' },
          content: { type: 'string', description: '完整的新文件内容。' },
        },
        required: ['file_path', 'content'],
      },
      output: textOutput(),
      async execute(args, exec) {
        const outcome = await fsWrite(exec, String(args.file_path), String(args.content))
        if (outcome?.fallback) return { message: `已写入 ${outcome.bytes} 字节（审批通过后直写）。` }
        return { message: `${outcome.operation === 'create' ? '已创建' : '已更新'} ${String(outcome.after ?? '').length} 字符。` }
      },
    }))
    register(defineTool({
      name: 'edit',
      description: '对文件做一次字面量替换（old_string → new_string）。要求唯一匹配，除非 replace_all。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file_path: { type: 'string' },
          old_string: { type: 'string' },
          new_string: { type: 'string' },
          replace_all: { type: 'boolean', description: '替换所有匹配（默认只允许唯一匹配）。' },
        },
        required: ['file_path', 'old_string', 'new_string'],
      },
      output: textOutput(),
      async execute(args, exec) {
        await fsEdit(exec, String(args.file_path), String(args.old_string), String(args.new_string), args.replace_all)
        return { message: `已编辑 ${args.file_path}。` }
      },
    }))
  }

  // ---------------------------------------------------------------------------
  // Router 工具
  // ---------------------------------------------------------------------------

  if (role === 'router') {
    register(defineTool({
      name: 'ticket_create',
      description:
        '创建一张工单（Ticket），并立刻启动一个独立的 Worker 会话去执行。适合多步骤、可并行、耗时或需要大量读写的任务。'
        + `同时最多 ${maxWorkers} 个运行中的 Worker。创建后立即回复用户"已派发"，不要在本会话里等待结果；`
        + 'Worker 完成时你会收到通知。请把目标、约束、验收标准和相关路径写进 brief，Worker 看不到本会话上下文。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: {
            type: 'string',
            description: '一句话工单标题（用于列表展示，最多 120 字）。',
          },
          brief: {
            type: 'string',
            description: 'Worker 的完整任务说明：目标、范围、约束、验收标准、涉及的文件/命令。要能让一个没有上下文的执行者直接开工。',
          },
          cwd: {
            type: 'string',
            description: '可选：Worker 的初始工作目录。相对路径按 Router 当前目录解析；省略则继承 Router 的目录。',
          },
          mode: {
            type: 'string',
            enum: TICKET_MODES,
            description: '可选：ephemeral（默认，一次性，关闭后归档）或 persistent（常驻 Worker，可复用继续派活，受 maxPersistentWorkers 限制）。',
          },
          writable_roots: {
            type: 'array',
            items: { type: 'string' },
            description: '可选：需要额外写入的绝对目录列表（工作区外）。Worker 子会话的提权审批在 DSH 里是 fail-closed，'
              + '不会弹审批；要写工作区外，请用这个参数把目录追加为可写根（目录必须已存在）。不要给整盘。',
          },
        },
        required: ['title', 'brief'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const parent = exec.agent
        if (!parent) throw new Error('ticket_create 需要由 Agent 会话调用')
        const title = String(args.title ?? '').trim()
        const brief = String(args.brief ?? '').trim()
        if (!title) throw new Error('title 不能为空')
        if (!brief) throw new Error('brief 不能为空')
        const cwd = typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd.trim() : undefined
        const mode = TICKET_MODES.includes(args.mode) ? args.mode : 'ephemeral'
        const writableRoots = normalizeRoots(args.writable_roots)

        return enqueue(async () => {
          const state = await store.load()
          markRouter(state, parent)
          rememberSession(state, parent.id)
          const active = activeWorkerCount(state)
          if (active >= maxWorkers) {
            throw new Error(
              `Worker 已满（${active}/${maxWorkers}）。先等已有工单结束，或用 ticket_list 查看后 ticket_close 掉不需要的工单。`,
            )
          }
          if (mode === 'persistent') {
            const persistent = state.tickets.filter((item) => item.mode === 'persistent' && !item.archivedAt).length
            if (persistent >= maxPersistentWorkers) {
              throw new Error(`常驻 Worker 已达上限（${persistent}/${maxPersistentWorkers}）。先在前台释放一个常驻工单，或改用 ephemeral。`)
            }
          }

          const id = newTicketId(state)
          const createdAt = nowIso()
          const agentOptions = workerAgentOptionsOf(state)
          const ticket = {
            id,
            title: title.slice(0, 120),
            brief,
            mode,
            status: 'running',
            stage: 'starting',
            stageGroup: 'queued',
            attempts: 0,
            summary: '',
            cwd: cwd ?? null,
            writableRoots,
            routerSessionId: parent.id,
            workerName: null,
            workerSessionId: null,
            createdAt,
            updatedAt: createdAt,
            closedAt: null,
            reports: [{ at: createdAt, status: 'running', stage: 'starting', summary: '工单创建' }],
          }
          state.tickets.push(ticket)
          // M4 Mandate：一张工单对应一张授权凭证，记录「凭什么可以继续派发」。
          // Router 创建的工单默认 basis=user、strength=inferred（由主控从用户消息推断），
          // 并固化当时的 Router 权限版本；只有人能在前台撤销，Policy 变化则需复核。
          state.mandates = Array.isArray(state.mandates) ? state.mandates : []
          state.mandates.push({
            id: `M-${id.slice(2)}`,
            ticketId: id,
            routerSessionId: parent.id,
            basis: 'user',
            strength: 'inferred',
            policyVersion: currentPreset(parent.id),
            createdAt,
            revokedAt: null,
          })
          await store.save(state)
          appendPhase(id, 'dispatched', { mode: ticket.mode ?? 'ephemeral' })

          try {
            const started = await ctx.subagents.startActivation({
              provider: 'spawn',
              label: `Ticket ${id}: ${title}`,
              name: workerNameFor(id),
              prompt: [{ type: 'text', text: buildWorkerPrompt(ticket, cwd) }],
              parent,
              ...(cwd === undefined ? {} : { cwd }),
              agentPreset: workerPreset,
              ...(agentOptions ? { agentOptions } : {}),
              maxDepth: 1,
              signal: exec?.signal ?? new AbortController().signal,
              // v2.1.7：改 'caller'——原生 settlement 不再投给 Router，由插件 [worker_report]（此时已排队）统一通知。
              delivery: 'caller',
            })
            ticket.workerName = started.name
            ticket.workerSessionId = String(started.childId)
            ticket.stage = 'working'
            ticket.stageGroup = 'working'
            ticket.attempts = (ticket.attempts ?? 0) + 1
            ticket.updatedAt = nowIso()
            ticket.reports.push({ at: ticket.updatedAt, status: 'running', stage: 'working', summary: `Worker ${started.name} 已启动` })
            await store.save(state)
            appendPhase(id, 'worker_started', { worker: String(started.childId) })
            if (writableRoots.length) registerWorkerRoots(ticket.workerSessionId, writableRoots)
            workerTickets.set(ticket.workerSessionId, ticket.id)
    rememberWorkerChild(ticket.workerSessionId)
            return {
              message: `已创建 ${id}，Worker「${started.name}」已启动。\n标题：${ticket.title}\n下一步：立即回复用户已派发，不要在此等待结果。`,
            }
          } catch (error) {
            ticket.status = 'failed'
            ticket.stage = 'spawn-failed'
            ticket.stageGroup = 'ended'
            ticket.summary = String(error?.message ?? error)
            ticket.updatedAt = nowIso()
            ticket.closedAt = ticket.updatedAt
            // 启动失败即归档：否则永久占用 Worker 名额，后续派单被配额卡死（v2.1.7）。
            if ((ticket.mode ?? 'ephemeral') === 'ephemeral' && !ticket.archivedAt) ticket.archivedAt = ticket.updatedAt
            ticket.reports.push({ at: ticket.updatedAt, status: 'failed', stage: 'spawn-failed', summary: ticket.summary })
            await store.save(state)
            throw new Error(`工单 ${id} 创建失败：${ticket.summary}`)
          }
        })
      },
    }))

    register(defineTool({
      name: 'ticket_send',
      description:
        '给某张工单的 Worker 发一条后续消息。Worker 正在运行会在下一步收到；已结束/等待中的 Worker 会被冷恢复并开始新一轮。'
        + '用于用户回答 Worker 的 waiting/blocked 问题，或补充新要求。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ticket_id: { type: 'string', description: '工单号，例如 T-abc123xyz。' },
          message: { type: 'string', description: '要投递给 Worker 的完整消息。' },
        },
        required: ['ticket_id', 'message'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const parent = exec.agent
        if (!parent) throw new Error('ticket_send 需要由 Agent 会话调用')
        const id = String(args.ticket_id ?? '').trim()
        const message = String(args.message ?? '').trim()
        if (!message) throw new Error('message 不能为空')

        return enqueue(async () => {
          const state = await store.load()
          markRouter(state, parent)
          const ticket = findTicket(state, id)
          if (!ticket.workerSessionId) throw new Error(`工单 ${id} 没有可用的 Worker（状态：${ticket.status}）。`)
          if (ticket.pendingCapability) {
            throw new Error(`工单 ${id} 正在等待能力申请裁决（${ticket.pendingCapability.kind}），先在前台批准/拒绝，再续派。`)
          }
          const guard = mandateGuard(state, ticket)
          if (!guard.ok) {
            await store.save(state)
            throw new Error(guard.reason)
          }
          // 冷恢复已结束/归档的 Worker 会重新占用并发名额（v2.1.7）。
          if (ticket.status !== 'running' && ticket.status !== 'progress') {
            const active = activeWorkerCount(state)
            if (active >= maxWorkers) throw new Error(`Worker 已满（${active}/${maxWorkers}），先等其它工单结束。`)
          }
          const messageId = await ctx.subagents.sendMessage(
            parent,
            ticket.workerSessionId,
            [{ type: 'text', text: message }],
            { signal: exec?.signal ?? new AbortController().signal },
          )
          ticket.status = 'running'
          ticket.stage = 'resumed'
          ticket.stageGroup = 'working'
          ticket.closedAt = null
          ticket.archivedAt = null
          // 新一轮开始：清空唤醒闩锁，后续 waiting/ready 才能再次通知 Router。
          resetWakeStatuses(ticket)
          ticket.updatedAt = nowIso()
          ticket.reports.push({ at: ticket.updatedAt, status: 'running', stage: 'resumed', summary: oneLine(message, 200) })
          await store.save(state)
          return { message: `已投递给 ${ticket.workerName ?? id}（messageId: ${String(messageId)}）。` }
        })
      },
    }))

    register(defineTool({
      name: 'ticket_reuse',
      description:
        '把一张新任务派给已存在的 Worker（复用它的会话与上下文），而不是新建 Worker。'
        + '用于「让之前的 T-xxx 继续做…」「找那个熟悉 X 的 Worker」这类请求。'
        + '源工单必须有 workerSessionId 且当前不在运行中；新工单会记录 reusedFrom。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ticket_id: { type: 'string', description: '要复用的源工单号（它的 Worker 会话会被继续使用）。' },
          title: { type: 'string', description: '新任务的一句话标题（最多 120 字）。' },
          brief: { type: 'string', description: '新任务的完整说明（Worker 已有旧上下文，但仍要写清目标与验收）。' },
        },
        required: ['ticket_id', 'title', 'brief'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const parent = exec.agent
        if (!parent) throw new Error('ticket_reuse 需要由 Agent 会话调用')
        const sourceId = String(args.ticket_id ?? '').trim()
        const title = String(args.title ?? '').trim()
        const brief = String(args.brief ?? '').trim()
        if (!title) throw new Error('title 不能为空')
        if (!brief) throw new Error('brief 不能为空')

        return enqueue(async () => {
          const state = await store.load()
          markRouter(state, parent)
          const source = normalizeTicket(findTicket(state, sourceId))
          if (!source.workerSessionId) {
            throw new Error(`工单 ${sourceId} 没有可复用的 Worker 会话（可能还在启动中或已失败）。`)
          }
          if (source.status === 'running' || source.status === 'progress') {
            throw new Error(`工单 ${sourceId} 的 Worker 仍在运行，等它结束后再复用，或直接 ticket_send 追加要求。`)
          }
          const guard = mandateGuard(state, source)
          if (!guard.ok) {
            await store.save(state)
            throw new Error(guard.reason)
          }
          const active = activeWorkerCount(state)
          if (active >= maxWorkers) {
            throw new Error(`Worker 已满（${active}/${maxWorkers}）。先等已有工单结束。`)
          }

          const id = newTicketId(state)
          const createdAt = nowIso()
          const ticket = {
            id,
            title: title.slice(0, 120),
            brief,
            mode: 'ephemeral',
            status: 'running',
            stage: 'resumed',
            stageGroup: 'working',
            attempts: 1,
            summary: '',
            cwd: source.cwd ?? null,
            routerSessionId: parent.id,
            workerName: source.workerName,
            workerSessionId: source.workerSessionId,
            reusedFrom: source.id,
            createdAt,
            updatedAt: createdAt,
            closedAt: null,
            archivedAt: null,
            reports: [{ at: createdAt, status: 'running', stage: 'resumed', summary: `复用 ${source.id} 的 Worker ${source.workerName ?? ''}`.trim() }],
          }
          state.tickets.push(ticket)
          state.mandates = Array.isArray(state.mandates) ? state.mandates : []
          state.mandates.push({
            id: `M-${id.slice(2)}`,
            ticketId: id,
            routerSessionId: parent.id,
            basis: 'user',
            strength: 'inferred',
            policyVersion: currentPreset(parent.id),
            createdAt,
            revokedAt: null,
          })
          await store.save(state)

          try {
            const prompt = `[new_ticket] ${id} ${ticket.title}\n${brief}\n\n沿用你之前会话里的上下文继续执行；完成后用 ticket_report 汇报（ticket_id=${id}）。`
            await ctx.subagents.sendMessage(parent, source.workerSessionId, [{ type: 'text', text: prompt }], { signal: exec?.signal ?? new AbortController().signal })
            ticket.updatedAt = nowIso()
            ticket.reports.push({ at: ticket.updatedAt, status: 'running', stage: 'resumed', summary: '新任务已投递给原 Worker' })
            workerTickets.set(ticket.workerSessionId, ticket.id)
    rememberWorkerChild(ticket.workerSessionId)
            await store.save(state)
            return {
              message: `已创建 ${id}，复用 Worker「${ticket.workerName ?? source.id}」（原工单 ${source.id}）。\n下一步：回复用户已派发，不要等待结果。`,
            }
          } catch (error) {
            ticket.status = 'failed'
            ticket.stage = 'reuse-failed'
            ticket.stageGroup = 'ended'
            ticket.summary = String(error?.message ?? error)
            ticket.updatedAt = nowIso()
            ticket.closedAt = ticket.updatedAt
            ticket.reports.push({ at: ticket.updatedAt, status: 'failed', stage: 'reuse-failed', summary: ticket.summary })
            await store.save(state)
            throw new Error(`复用 ${source.id} 失败：${ticket.summary}`)
          }
        })
      },
    }))

    register(defineTool({
      name: 'ticket_list',
      description: '查看工单看板：状态、阶段、标题、Worker 和最近更新时间。用于回答"进展如何"或在派单前检查并发占用。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: {
            type: 'string',
            enum: [...Object.keys(STATUS_LABEL)],
            description: '可选：只看某一状态。省略则列出全部（含已关闭）。',
          },
          limit: {
            type: 'integer',
            description: '最多返回多少条，默认 40，最大 100。',
          },
        },
      },
      output: textOutput(),
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const status = typeof args.status === 'string' && args.status ? args.status : undefined
        const limit = clampInt(args.limit, 40, 1, 100)
        return enqueue(async () => {
          const state = await store.load()
          if (markRouter(state, exec.agent)) await store.save(state)
          const tickets = state.tickets
            .filter((ticket) => status === undefined || ticket.status === status)
            .slice()
            .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
            .slice(0, limit)
          if (tickets.length === 0) return { message: status ? `没有状态为 ${status} 的工单。` : '还没有工单。' }
          const active = activeWorkerCount(state)
          const lines = [
            `工单 ${tickets.length} 张（运行中 ${active}/${maxWorkers}）：`,
            ...tickets.map(renderTicketLine),
          ]
          return { message: lines.join('\n') }
        })
      },
    }))

    register(defineTool({
      name: 'ticket_get',
      description: '读取一张工单的完整信息：brief、Worker、状态、结果摘要和最近汇报。收到 Worker 完成通知后先用它核对结果。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ticket_id: { type: 'string', description: '工单号。' },
        },
        required: ['ticket_id'],
      },
      output: textOutput(),
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const id = String(args.ticket_id ?? '').trim()
        return enqueue(async () => {
          const state = await store.load()
          if (markRouter(state, exec.agent)) await store.save(state)
          const ticket = findTicket(state, id)
          const reports = (ticket.reports ?? []).slice(-8).map((report) =>
            `  - ${shortTime(report.at)} [${report.status}${report.stage ? `/${report.stage}` : ''}] ${oneLine(report.summary, 240)}`,
          )
          const lines = [
            `${ticket.id}  [${STATUS_LABEL[ticket.status] ?? ticket.status}]  ${ticket.stage ?? '-'}`,
            `标题：${ticket.title}`,
            `Worker：${ticket.workerName ?? '（未启动）'}  session=${ticket.workerSessionId ?? '-'}`,
            `目录：${ticket.cwd ?? '（继承 Router）'}`,
            `创建：${shortTime(ticket.createdAt)}    更新：${shortTime(ticket.updatedAt)}`,
            `摘要：${oneLine(ticket.summary, 1200) || '（暂无）'}`,
            '最近汇报：',
            ...(reports.length > 0 ? reports : ['  （暂无）']),
            '任务 brief：',
            ticket.brief,
          ]
          return { message: lines.join('\n') }
        })
      },
    }))

    register(defineTool({
      name: 'ticket_close',
      description:
        '关闭工单，写入最终状态与摘要。Worker 已结束或结果已验收时使用；工单不再需要时也可关闭。'
        + '若 Worker 仍在运行，默认保留它，传 stop_worker=true 才会中断。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ticket_id: { type: 'string', description: '工单号。' },
          status: {
            type: 'string',
            enum: CLOSE_STATUSES,
            description: '关闭状态：done（验收完成）、failed（失败）、dropped（放弃）。默认 done。',
          },
          summary: { type: 'string', description: '可选：最终结果/原因，会写入工单摘要。' },
          stop_worker: { type: 'boolean', description: '可选：为 true 时中断仍在运行的 Worker。' },
        },
        required: ['ticket_id'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const id = String(args.ticket_id ?? '').trim()
        const status = CLOSE_STATUSES.includes(args.status) ? args.status : 'done'
        const summary = typeof args.summary === 'string' ? args.summary.trim() : ''
        return enqueue(async () => {
          const state = await store.load()
          markRouter(state, exec.agent)
          const ticket = findTicket(state, id)
          let interrupted = false
          if (args.stop_worker === true && ticket.workerSessionId && exec.agent) {
            try {
              ctx.subagents.interrupt(ticket.workerSessionId, { kind: 'ancestor', agent: exec.agent })
              interrupted = true
            } catch (error) {
              // Worker 可能已经结束；关闭工单不应因此失败。
              ctx.logger?.warn?.(`[poor-agent] interrupt ${id} failed: ${String(error?.message ?? error)}`)
            }
          }
          // v2.1.7：重复关闭是幂等的；关闭时清掉悬挂的能力申请与复核标记。
          if (ticket.status === status && ticket.closedAt) {
            return { message: `工单 ${ticket.id} 已经是「${STATUS_LABEL[status] ?? status}」状态，已关闭，无需重复关闭。` }
          }
          ticket.pendingCapability = null
          ticket.needsReview = false
          ticket.status = status
          ticket.stage = 'closed'
          ticket.stageGroup = 'ended'
          if (summary) ticket.summary = summary
          ticket.updatedAt = nowIso()
          ticket.closedAt = ticket.updatedAt
          resetWakeStatuses(ticket)
          ticket.reports.push({ at: ticket.updatedAt, status, stage: 'closed', summary: summary || 'Router 关闭工单' })
          // 一次性 Worker：关闭即归档，从活跃列表移走，避免无限堆叠；
          // 常驻 Worker 保留在前台「常驻」区，等人工释放。
          if ((ticket.mode ?? 'ephemeral') === 'ephemeral' && !ticket.archivedAt) {
            ticket.archivedAt = ticket.updatedAt
          }
          await store.save(state)
          if (ticket.workerSessionId) releaseWorkerRoots(ticket.workerSessionId)
          return {
            message: `已关闭 ${ticket.id}：${STATUS_LABEL[status] ?? status}${interrupted ? '（Worker 已请求中断）' : ''}。`,
          }
        })
      },
    }))

    register(defineTool({
      name: 'ticket_retry',
      description:
        '重试一张失败/阻塞/被放弃的工单：用原 brief 重新启动一个 Worker（最多 2 次尝试）。'
        + '只在确认失败原因是可恢复的（环境抖动、命令超时、缺一步操作）时使用；不要用它绕过用户明确拒绝。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ticket_id: { type: 'string', description: '工单号。' },
        },
        required: ['ticket_id'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const parent = exec.agent
        if (!parent) throw new Error('ticket_retry 需要由 Agent 会话调用')
        const id = String(args.ticket_id ?? '').trim()
        return enqueue(async () => {
          const state = await store.load()
          markRouter(state, parent)
          const ticket = normalizeTicket(findTicket(state, id))
          const guard = mandateGuard(state, ticket)
          if (!guard.ok) {
            await store.save(state)
            throw new Error(guard.reason)
          }
          if (!['failed', 'blocked', 'dropped'].includes(ticket.status)) {
            throw new Error(`工单 ${id} 当前状态是 ${ticket.status}，只有 failed/blocked/dropped 可以重试。`)
          }
          if ((ticket.attempts ?? 0) >= maxAttempts) {
            throw new Error(`工单 ${id} 已重试过 ${ticket.attempts} 次（上限 ${maxAttempts}），请新建工单。`)
          }
          const active = activeWorkerCount(state)
          if (active >= maxWorkers) {
            throw new Error(`Worker 已满（${active}/${maxWorkers}），先等其它工单结束。`)
          }
          const agentOptions = workerAgentOptionsOf(state)
          try {
            const started = await ctx.subagents.startActivation({
              provider: 'spawn',
              label: `Ticket ${ticket.id}: ${ticket.title}`,
              name: workerNameFor(ticket.id, (ticket.attempts ?? 0) + 1),
              prompt: [{ type: 'text', text: buildWorkerPrompt(ticket, ticket.cwd ?? undefined) }],
              parent,
              ...(ticket.cwd ? { cwd: ticket.cwd } : {}),
              agentPreset: workerPreset,
              ...(agentOptions ? { agentOptions } : {}),
              maxDepth: 1,
              signal: exec?.signal ?? new AbortController().signal,
              delivery: 'caller',
            })
            ticket.status = 'running'
            ticket.stage = 'retrying'
            ticket.stageGroup = 'working'
            ticket.workerName = started.name
            ticket.workerSessionId = String(started.childId)
            ticket.attempts = (ticket.attempts ?? 0) + 1
            ticket.closedAt = null
            ticket.archivedAt = null
            resetWakeStatuses(ticket)
            ticket.updatedAt = nowIso()
            ticket.reports.push({ at: ticket.updatedAt, status: 'running', stage: 'retrying', summary: `第 ${ticket.attempts} 次尝试，Worker ${started.name} 已启动` })
            await store.save(state)
            if (Array.isArray(ticket.writableRoots) && ticket.writableRoots.length) {
              registerWorkerRoots(ticket.workerSessionId, ticket.writableRoots)
            }
            workerTickets.set(ticket.workerSessionId, ticket.id)
    rememberWorkerChild(ticket.workerSessionId)
            return { message: `已重试 ${ticket.id}（第 ${ticket.attempts} 次），Worker「${started.name}」已启动。` }
          } catch (error) {
            ticket.status = 'failed'
            ticket.stage = 'retry-failed'
            ticket.stageGroup = 'ended'
            ticket.summary = String(error?.message ?? error)
            ticket.updatedAt = nowIso()
            ticket.closedAt = ticket.updatedAt
            // 失败即归档，否则常驻配额会被永远占住（v2.1.7）。
            if ((ticket.mode ?? 'ephemeral') === 'ephemeral' && !ticket.archivedAt) ticket.archivedAt = ticket.updatedAt
            ticket.reports.push({ at: ticket.updatedAt, status: 'failed', stage: 'retry-failed', summary: ticket.summary })
            await store.save(state)
            throw new Error(`重试 ${ticket.id} 失败：${ticket.summary}`)
          }
        })
      },
    }))

    register(defineTool({
      name: 'deliver_file',
      description:
        '把本机文件投递到前台对话，用户可以直接查看、播放或下载。用于交付图片、视频、音频、PDF 等产物。'
        + 'path 是文件的本机绝对路径（也接受相对当前工作目录的路径），单文件上限 512MB。'
        + '投递后会记录在前台看板的 deliveries 里，前台每 2 秒刷新一次，不需要重复投递。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', description: '要投递的文件路径。' },
          caption: { type: 'string', description: '可选：给用户看的一句话说明。' },
        },
        required: ['path'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const raw = String(args.path ?? '').trim()
        if (!raw) throw new Error('path 不能为空')
        const absolute = path.resolve(raw)
        let stat
        try {
          stat = await fs.stat(absolute)
        } catch {
          throw new Error(`文件不存在：${absolute}`)
        }
        if (!stat.isFile()) throw new Error(`不是文件：${absolute}`)
        if (stat.size > 512 * 1024 * 1024) throw new Error('文件超过 512MB，无法投递')
        const caption = typeof args.caption === 'string' ? args.caption.trim() : ''
        return enqueue(async () => {
          const state = await store.load()
          markRouter(state, exec.agent)
          const deliveries = Array.isArray(state.deliveries) ? state.deliveries : []
          const name = path.basename(absolute)
          deliveries.push({
            id: `D-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
            path: absolute,
            name,
            bytes: stat.size,
            caption,
            at: nowIso(),
            routerSessionId: exec.agent?.id ?? state.routerSessionId ?? null,
          })
          state.deliveries = deliveries.slice(-200)
          await store.save(state)
          return { message: `已投递 ${name}（${formatBytes(stat.size)}）到前台。` }
        })
      },
    }))

    register(defineTool({
      name: 'memory_read',
      description:
        '读取跨会话共享记忆（约定 / 架构决策 / 常用路径 / 踩坑）。新会话开始、或需要确认既有约定时调用一次。'
        + '记忆只包含稳定、可复用的事实；具体任务的进展请看工单汇报。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
        required: [],
      },
      output: textOutput(),
      isConcurrencySafe: () => true,
      async execute() {
        const memory = await readMemory(storeDir)
        if (memory.entries === 0) {
          return { message: '共享记忆为空。等出现稳定、可复用的结论时再用 memory_save 记录。' }
        }
        return { message: `${renderMemory(memory.map)}\n（共 ${memory.entries}/${MEMORY_MAX_ENTRIES} 条）` }
      },
    }))

    register(defineTool({
      name: 'memory_save',
      description:
        '把一条稳定、可复用、已验证的事实写入跨会话共享记忆，供以后所有工作流继承。'
        + '只在用户明确要求或自己验证过之后调用；写一句结论（≤200 字、单行），不要写某次任务的临时进展（那属于 ticket 汇报）。'
        + `禁止写入密钥/密码/token。固定分节：${MEMORY_SECTIONS.join(' / ')}；最多 ${MEMORY_MAX_ENTRIES} 条，写满会拒绝。`,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          section: { type: 'string', enum: [...MEMORY_SECTIONS], description: '记忆分节。' },
          text: { type: 'string', description: '一条结论，单行，≤200 字。' },
        },
        required: ['section', 'text'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args) {
        const section = String(args.section ?? '').trim()
        const text = String(args.text ?? '').trim()
        return enqueue(async () => {
          const result = await appendMemory(storeDir, section, text)
          return { message: `已写入共享记忆（${result.entries}/${MEMORY_MAX_ENTRIES} 条）。所有工作流的下一个会话都能读到。` }
        })
      },
    }))

    // Worker 结束时把仍在运行/推进中的工单自动归档；等待人工或待验收的工单保持原状态，交给 Router 处理。
    // 事件不可用时仍可靠 Router 手动 ticket_close。
    if (role === 'router') {
      // Router 的续聊（ticket_send）会在这个 realm 里重建运行并产生原生 settlement，闸门要装在这里。
      try {
        const subagents = subagentsOf(ctx)
        if (installSettlementGate(subagents, isWorkerChild, gateLog)) {
          ctx.logger?.warn?.('[poor-agent] 已在 Router 会话内屏蔽 Worker 子代理的原生完成提示（改用 [worker_report] 单一通知）')
        }
      } catch (error) {
        ctx.logger?.warn?.(`[poor-agent] Worker 完成提示去重不可用：${error?.message ?? error}`)
      }
      ctx.effect(() => ctx.on('subagent/end', (info) => {
        void (async () => {
          const childId = info && typeof info === 'object' && info.id !== undefined ? String(info.id) : ''
          if (!childId) return
          await enqueue(async () => {
            const state = await store.load()
            // v2.1.7：同一 Worker 可能被多张工单复用（reuse），只归档「当前正在运行」的那张（updatedAt 最新）。
            const live = state.tickets
              .filter((item) => item.workerSessionId === childId && (item.status === 'running' || item.status === 'progress'))
              .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
            const ticket = live[0]
            if (!ticket) return
            const text = blocksText(info.lastAssistantMessage).trim()
            const failed = info.stopReason === 'error'
            ticket.status = failed ? 'failed' : 'done'
            ticket.stage = 'finished'
            ticket.stageGroup = 'ended'
            if (text) ticket.summary = text.slice(0, 4000)
            ticket.updatedAt = nowIso()
            ticket.closedAt = ticket.updatedAt
            ticket.reports.push({
              at: ticket.updatedAt,
              status: ticket.status,
              stage: 'finished',
              summary: text ? oneLine(text, 400) : `Worker 结束（${String(info.stopReason ?? 'unknown')}）`,
            })
            // Worker 会话结束也要唤醒 Router（若该工单还没收到过终态通知）。
            await scheduleWake(ticket, ticket.status, 'finished', ticket.summary)
            await store.save(state)
          })
        })().catch((error) => {
          ctx.logger?.warn?.(`[poor-agent] subagent/end 归档失败: ${String(error?.message ?? error)}`)
        })
      }))
    }
  }

  // ---------------------------------------------------------------------------
  // Host：常驻状态接口，Web 工作台经 Connection RPC 轮询 /api/dsh-poor-agent/state
  // ---------------------------------------------------------------------------

  if (role === 'host') {
    // Host 实例也装一次：旧版进程里 Worker 的结算由这里转发时同样要拦。
    try {
      const subagents = typeof ctx.get === 'function' ? ctx.get('subagents') : undefined
      if (installSettlementGate(subagents, isWorkerChild, gateLog)) {
        ctx.logger?.warn?.('[poor-agent] 已在 Host 进程内屏蔽 Worker 子代理的原生完成提示（改用 [worker_report] 单一通知）')
      }
    } catch (error) {
      ctx.logger?.warn?.(`[poor-agent] Worker 完成提示去重不可用：${error?.message ?? error}`)
    }

    // DSH 插件的 HTTP 面走 connection.fetch.register + connection.rpc.call，
    // 由 DSH 负责浏览器鉴权、Origin 信任与 rpcId 关联。
    const RPC_ENDPOINT = 'dsh-poor-agent/state'
    const RPC_PATH = `/api/${RPC_ENDPOINT}`
    const HTTP_PATH = '/poor-agent/api/state'
    const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

    // 诊断落盘：Host 侧没有可见日志，注册结果写进 storeDir/host-rpc.json 便于排查。
    const writeStatus = async (entry) => {
      try {
        await fs.mkdir(storeDir, { recursive: true })
        await fs.writeFile(path.join(storeDir, 'host-rpc.json'), JSON.stringify({
          at: nowIso(),
          pid: process.pid,
          rpcPath: RPC_PATH,
          httpPath: HTTP_PATH,
          ...entry,
        }, null, 2), 'utf8')
      } catch {
        // 诊断文件不是功能依赖
      }
    }

    const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), {
      status,
      headers: JSON_HEADERS,
    })

    // 浏览器侧诊断：client.js 通过 RPC 上报 apply / 插槽登记，追加进 storeDir。
    const appendClientLog = async (entry) => {
      try {
        await fs.mkdir(storeDir, { recursive: true })
        await fs.appendFile(path.join(storeDir, 'client-log.jsonl'), `${JSON.stringify({ at: nowIso(), ...entry })}\n`, 'utf8')
      } catch {
        // 诊断不是功能依赖
      }
    }

    // 浏览器 boot graph 诊断：确认 dsh-poor-agent 的 client row 是否进了图。
    const writeClientGraph = async () => {
      try {
        await fs.mkdir(storeDir, { recursive: true })
        const info = { at: nowIso(), available: false }
        const cm = typeof ctx.get === 'function' ? ctx.get('clientModules') : undefined
        info.available = Boolean(cm)
        if (cm) {
          try {
            info.methods = Object.getOwnPropertyNames(Object.getPrototypeOf(cm) ?? {})
              .filter((key) => key !== 'constructor')
          } catch {
            // 忽略
          }
          for (const key of ['graph', 'composed', 'bootGraph', 'snapshot']) {
            try {
              const value = typeof cm[key] === 'function' ? cm[key]() : cm[key]
              if (value && Array.isArray(value.entries)) {
                info.source = key
                info.entries = value.entries.map((entry) => ({
                  id: entry.id ?? entry.name ?? null,
                  phase: entry.phase ?? null,
                  immediately: entry.immediately ?? null,
                }))
                break
              }
            } catch (error) {
              info[`${key}Error`] = String(error?.message ?? error)
            }
          }
        }
        try {
          const entries = typeof ctx.loader?.entries === 'function' ? [...ctx.loader.entries()] : []
          info.loaderEntries = entries.map((entry) => entry.options?.name ?? null).filter(Boolean)
        } catch (error) {
          info.loaderError = String(error?.message ?? error)
        }
        await fs.writeFile(path.join(storeDir, 'client-graph.json'), JSON.stringify(info, null, 2), 'utf8')
      } catch {
        // 诊断不是功能依赖
      }
    }

    const reply = (rpcId, result) => jsonResponse({
      type: 'server-response',
      rpcId,
      result: result.ok === false
        ? { ...result, error: { ...(result.error ?? {}), details: result.error?.details ?? {} } }
        : result,
    })

    // 权限申请只有一个答案：Host 里先于浏览器默认审批 UI 接管 Router/Worker 的请求，
    // 面板上出现「允许一次 / 拒绝」；用户在别处（例如打开完整对话）没法再看到同一请求。
    ctx.effect(() => ctx.on('approval/request', (request, next) => {
      const agentId = request && request.agent && typeof request.agent.id === 'string' ? request.agent.id : ''
      if (!agentId) return next()
      // 只读加载，不能进 enqueue：等待用户期间不能挡住 ticket_* 工具。
      return store.load().then((state) => {
        const ticket = state.tickets.find((item) => item.workerSessionId === agentId)
        const isRouter = state.routerSessionId === agentId
        // 子代理有时以 name 暴露身份；用 workerName 兜底匹配，避免“明明是我们的 Worker 却转交默认审批”。
        let name = ''
        try {
          name = String(ctx.get('subagents')?.namesOf?.(request.agent)?.self ?? '')
        } catch { /* 忽略：只是兜底匹配 */ }
        const byName = !ticket && name ? state.tickets.find((item) => item.workerName === name) : null
        const matched = ticket ?? byName
        appendApprovalLog({
          at: nowIso(),
          event: 'request',
          agentId,
          name,
          matched: Boolean(matched || isRouter),
          ticketId: matched ? matched.id : null,
          toolName: typeof request.toolName === 'string' ? request.toolName : 'tool',
          reason: typeof request.reason === 'string' ? request.reason : '',
        })
        if (!matched && !isRouter) {
          return next().then((outcome) => {
            appendApprovalLog({ at: nowIso(), event: 'delegated', agentId, ticketId: null, outcome: String(outcome ?? '') })
            return outcome
          })
        }
        const ticketRef = matched
        return new Promise((resolve) => {
          const id = nextApprovalId()
          const entry = {
            id,
            agentId,
            ticketId: ticketRef ? ticketRef.id : null,
            scope: ticketRef ? 'worker' : 'router',
            toolName: typeof request.toolName === 'string' ? request.toolName : 'tool',
            callId: request.callId === undefined ? null : String(request.callId),
            reason: typeof request.reason === 'string' ? request.reason : '',
            at: nowIso(),
          }
          let settled = false
          let timeout = null
          const finish = (outcome) => {
            if (settled) return
            settled = true
            if (timeout !== null) clearTimeout(timeout)
            pendingApprovals.delete(id)
            if (request.signal) request.signal.removeEventListener('abort', onAbort)
            resolve(outcome)
            appendApprovalLog({ at: nowIso(), event: 'decided', id, agentId, ticketId: entry.ticketId, toolName: entry.toolName, outcome })
            recordApprovalStep(entry.ticketId, entry, outcome)
          }
          const onAbort = () => finish('cancelled')
          if (request.signal) {
            if (request.signal.aborted) {
              resolve('cancelled')
              return
            }
            request.signal.addEventListener('abort', onAbort, { once: true })
          }
          // 用户长时间不处理时释放 Worker，避免整个会话永久挂着。
          timeout = setTimeout(() => finish('cancelled'), 30 * 60 * 1000)
          entry.decide = finish
          pendingApprovals.set(id, entry)
        })
      }).catch((error) => {
        ctx.logger?.warn?.(`[poor-agent] 读取工单板失败，转交默认审批: ${String(error?.message ?? error)}`)
        return next()
      })
    }, { prepend: true }))

    // 诊断用：构建标记，前台底部显示，便于确认运行的是新代码。
    const BUILD = 'r35-2026-12-07';
    const buildPayload = async () => {
      const state = await store.load()
      const memory = await readMemory(storeDir)
      const sessionsMap = state.sessions && typeof state.sessions === 'object' && !Array.isArray(state.sessions)
        ? state.sessions
        : {}
      const sessions = Object.values(sessionsMap)
        .filter((session) => session && typeof session.sessionId === 'string')
        .map((session) => ({
          sessionId: session.sessionId,
          title: typeof session.title === 'string' ? session.title : '工作流',
          createdAt: session.createdAt ?? null,
          updatedAt: session.updatedAt ?? null,
          ticketCount: state.tickets.filter((ticket) => ticket.routerSessionId === session.sessionId).length,
        }))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      const branches = (Array.isArray(state.branches) ? state.branches : [])
        .filter((branch) => branch && typeof branch.sessionId === 'string')
        .map((branch) => ({
          sessionId: branch.sessionId,
          parentId: typeof branch.parentId === 'string' ? branch.parentId : null,
          workflowId: typeof branch.workflowId === 'string' ? branch.workflowId : null,
          atSeq: typeof branch.atSeq === 'number' ? branch.atSeq : null,
          turn: typeof branch.turn === 'number' ? branch.turn : null,
          title: typeof branch.title === 'string' ? branch.title : '',
          createdAt: branch.createdAt ?? null,
        }))
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      const treeTurns = {}
      for (const [sessionId, turns] of Object.entries(state.treeTurns ?? {})) {
        if (!Array.isArray(turns) || !turns.length) continue
        treeTurns[sessionId] = turns.map((turn) => ({
          turn: Number(turn.turn) || 0,
          seq: Number.isFinite(Number(turn.seq)) ? Number(turn.seq) : null,
          text: typeof turn.text === 'string' ? turn.text.slice(0, 4000) : '',
          time: turn.time ?? null,
        }))
      }
      const annotations = {
        nodes: { ...(state.annotations?.nodes ?? {}) },
        edges: { ...(state.annotations?.edges ?? {}) },
      }
      return {
        ok: true,
        version: STORE_VERSION,
        updatedAt: nowIso(),
        maxWorkers,
        routerSessionId: typeof state.routerSessionId === 'string' ? state.routerSessionId : null,
        routerUpdatedAt: typeof state.routerUpdatedAt === 'string' ? state.routerUpdatedAt : null,
        routerPreset: currentPreset(state.routerSessionId),
        presets: presetOptions(),
        workerOptions: workerOptionsView(state),
        maxPersistentWorkers,
        slots: { used: activeWorkerCount(state), limit: maxWorkers },
        sessions,
        branches,
        treeTurns,
        annotations,
        approvalSwitch: readApprovalSwitch(),
        memory: {
          entries: memory.entries,
          max: MEMORY_MAX_ENTRIES,
          sections: MEMORY_SECTIONS.map((section) => ({ name: section, entries: memory.map.get(section) ?? [] })),
        },
        pendingApprovals: [...pendingApprovals.values()].map((entry) => ({
          id: entry.id,
          agentId: entry.agentId,
          ticketId: entry.ticketId,
          scope: entry.scope,
          toolName: entry.toolName,
          callId: entry.callId,
          reason: entry.reason,
          at: entry.at,
        })),
        build: BUILD,
        pendingOps: annotateTicketOwners(prunePendingOps(readPendingOps(), state), state),
        tickets: state.tickets.slice(-300).map((ticket) => ({
          id: ticket.id,
          title: ticket.title,
          status: ticket.status,
          stage: typeof ticket.stage === 'string' ? ticket.stage : null,
          stageGroup: stageGroupFor(ticket.status, ticket.stage),
          attempts: typeof ticket.attempts === 'number' ? ticket.attempts : 0,
          mode: ticket.mode === 'persistent' ? 'persistent' : 'ephemeral',
          archivedAt: ticket.archivedAt ?? null,
          reusedFrom: ticket.reusedFrom ?? null,
          summary: typeof ticket.summary === 'string' ? ticket.summary : '',
          cwd: ticket.cwd ?? null,
          routerSessionId: typeof ticket.routerSessionId === 'string' ? ticket.routerSessionId : null,
          preset: currentPreset(ticket.workerSessionId) ?? (typeof ticket.preset === 'string' ? ticket.preset : null),
          workerName: ticket.workerName ?? null,
          workerSessionId: ticket.workerSessionId ?? null,
          createdAt: ticket.createdAt ?? null,
          updatedAt: ticket.updatedAt ?? null,
          closedAt: ticket.closedAt ?? null,
          needsReview: Boolean(ticket.needsReview),
          pendingCapability: ticket.pendingCapability ?? null,
          writableRoots: Array.isArray(ticket.writableRoots) ? ticket.writableRoots : [],
          mandate: (() => {
            const mandate = findMandate(state, ticket.id)
            if (!mandate) return null
            return {
              id: mandate.id,
              basis: mandate.basis ?? 'user',
              strength: mandate.strength ?? 'inferred',
              policyVersion: mandate.policyVersion ?? null,
              revokedAt: mandate.revokedAt ?? null,
              needsReview: Boolean(ticket.needsReview),
            }
          })(),
          reports: Array.isArray(ticket.reports) ? ticket.reports.slice(-12) : [],
        })),
        deliveries: (Array.isArray(state.deliveries) ? state.deliveries.slice(-50) : []).map((delivery) => ({
          id: delivery.id,
          name: delivery.name,
          path: delivery.path,
          bytes: delivery.bytes,
          caption: typeof delivery.caption === 'string' ? delivery.caption : '',
          at: delivery.at ?? null,
          routerSessionId: delivery.routerSessionId ?? null,
        })),
      }
    }

    const handleRpc = async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
        return new Response('content type must be application/json', { status: 415 })
      }
      let message
      try {
        message = await request.json()
      } catch {
        return new Response('body is not JSON', { status: 400 })
      }
      const rpcId = typeof message?.rpcId === 'string' ? message.rpcId : 'invalid-request'
      if (message?.type !== 'client-request'
        || typeof message?.rpcId !== 'string'
        || message?.method !== RPC_ENDPOINT
        || !message?.payload
        || typeof message.payload.method !== 'string') {
        return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'Invalid poor-agent request.' } })
      }
      try {
        if (message.payload.method === 'client-log') {
          await appendClientLog(message.payload.payload ?? {})
          return reply(rpcId, { ok: true, value: { ok: true } })
        }
        if (message.payload.method === 'bind') {
          // 前台面板创建/选中会话后回写绑定，保证 Router 工具与面板看同一张工单板。
          const sessionId = message.payload.payload?.sessionId
          const title = message.payload.payload?.title
          if (typeof sessionId !== 'string' || !sessionId.trim()) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'sessionId is required.' } })
          }
          await enqueue(async () => {
            const state = await store.load()
            state.routerSessionId = sessionId.trim()
            state.routerUpdatedAt = nowIso()
            rememberSession(state, sessionId.trim(), typeof title === 'string' ? title : undefined)
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'branch-add') {
          // 会话分支：记录 fork 出来的子会话，供「会话树」展示与跳转。
          const p = message.payload.payload ?? {}
          const sessionId = typeof p.sessionId === 'string' ? p.sessionId.trim() : ''
          const parentId = typeof p.parentId === 'string' ? p.parentId.trim() : ''
          if (!sessionId || !parentId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'branch-add 需要 sessionId 与 parentId。' } })
          }
          const atSeq = Number.isFinite(Number(p.atSeq)) ? Number(p.atSeq) : null
          const turn = Number.isFinite(Number(p.turn)) ? Number(p.turn) : null
          const title = typeof p.title === 'string' ? p.title.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
          const workflowId = typeof p.workflowId === 'string' && p.workflowId.trim() ? p.workflowId.trim() : parentId
          await enqueue(async () => {
            const state = await store.load()
            const branches = Array.isArray(state.branches) ? state.branches : []
            const existing = branches.find((branch) => branch && branch.sessionId === sessionId)
            if (existing) {
              existing.parentId = parentId
              existing.workflowId = workflowId
              if (atSeq !== null) existing.atSeq = atSeq
              if (turn !== null) existing.turn = turn
              if (title) existing.title = title
            } else {
              branches.push({ sessionId, parentId, workflowId, atSeq, turn, title, createdAt: nowIso() })
            }
            state.branches = branches.slice(-200)
            rememberSession(state, sessionId, title || undefined)
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'tree-turns') {
          // 会话树数据：前端把当前会话每轮的提示语登记进来，供可视化树与悬停预览使用。
          const p = message.payload.payload ?? {}
          const sessionId = typeof p.sessionId === 'string' ? p.sessionId.trim() : ''
          if (!sessionId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'tree-turns 需要 sessionId。' } })
          }
          const turns = Array.isArray(p.turns) ? p.turns.slice(-200).map((turn) => ({
            turn: Number(turn?.turn) || 0,
            seq: Number.isFinite(Number(turn?.seq)) ? Number(turn.seq) : null,
            text: typeof turn?.text === 'string' ? turn.text.replace(/\s+/g, ' ').trim().slice(0, 4000) : '',
            time: typeof turn?.time === 'string' ? turn.time : null,
          })) : []
          await enqueue(async () => {
            const state = await store.load()
            const treeTurns = { ...(state.treeTurns ?? {}) }
            treeTurns[sessionId] = turns
            const ids = Object.keys(treeTurns)
            if (ids.length > 50) {
              // 插入序即时间序：只保留最近 50 个会话。
              for (const stale of ids.slice(0, ids.length - 50)) delete treeTurns[stale]
            }
            state.treeTurns = treeTurns
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: { ok: true } })
        }
        if (message.payload.method === 'tree-annotate') {
          // 会话树注释：节点与连线上可编辑的草稿文本（不改变定位/跳转语义）。
          const p = message.payload.payload ?? {}
          const kind = p.kind === 'edge' ? 'edges' : 'nodes'
          const key = typeof p.key === 'string' ? p.key.trim() : ''
          if (!key) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'tree-annotate 需要 key。' } })
          }
          const text = typeof p.text === 'string' ? p.text.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
          await enqueue(async () => {
            const state = await store.load()
            const annotations = state.annotations ?? { nodes: {}, edges: {} }
            const next = { nodes: { ...(annotations.nodes ?? {}) }, edges: { ...(annotations.edges ?? {}) } }
            if (text) next[kind][key] = text
            else delete next[kind][key]
            const total = Object.keys(next.nodes).length + Object.keys(next.edges).length
            if (total > 2000) throw new Error('注释数量已达上限（2000）。')
            state.annotations = next
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'rename-workflow') {
          // 前台重命名工作流：写 tickets.json 的 sessions[id].title，供下拉与看板显示。
          const sessionId = message.payload.payload?.sessionId
          const title = message.payload.payload?.title
          if (typeof sessionId !== 'string' || !sessionId.trim()) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'sessionId is required.' } })
          }
          if (typeof title !== 'string' || !title.trim()) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: '标题不能为空。' } })
          }
          let renamed = false
          await enqueue(async () => {
            const state = await store.load()
            renamed = renameSession(state, sessionId, title)
            if (renamed) await store.save(state)
          })
          if (!renamed) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: '标题不能为空。' } })
          }
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'workflow-delete') {
          // 前台删除工作流：移除 sessions[id] 与它的工单记录；有运行中工单则拒绝。
          const sessionId = message.payload.payload?.sessionId
          if (typeof sessionId !== 'string' || !sessionId.trim()) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'sessionId is required.' } })
          }
          let removedTickets = 0
          await enqueue(async () => {
            const state = await store.load()
            const sessions = state.sessions && typeof state.sessions === 'object' && !Array.isArray(state.sessions)
              ? state.sessions
              : {}
            if (!sessions[sessionId]) throw new Error('工作流不存在或已被删除。')
            const own = state.tickets.filter((ticket) => ticket.routerSessionId === sessionId)
            const active = own.find((ticket) => ticket.status === 'running' || ticket.status === 'progress')
            if (active) throw new Error(`该工作流还有运行中的工单 ${active.id}，先关闭工单再删除。`)
            for (const ticket of own) {
              for (const entry of pendingApprovals.values()) {
                if (entry.ticketId === ticket.id) entry.decide('cancelled')
              }
            }
            state.tickets = state.tickets.filter((ticket) => ticket.routerSessionId !== sessionId)
            removedTickets = own.length
            delete sessions[sessionId]
            // 工作流删除时连同它的分支节点与分支会话一起清理。
            const branches = Array.isArray(state.branches) ? state.branches : []
            const doomed = new Set([sessionId])
            for (const branch of branches) {
              if (branch && (branch.workflowId === sessionId || branch.sessionId === sessionId)) doomed.add(branch.sessionId)
            }
            for (const id of doomed) if (id !== sessionId) delete sessions[id]
            state.branches = branches.filter((branch) => branch && !doomed.has(branch.sessionId))
            state.sessions = sessions
            if (state.routerSessionId === sessionId) {
              state.routerSessionId = null
              state.routerUpdatedAt = nowIso()
            }
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), removedTickets } })
        }
        if (message.payload.method === 'ticket-delete') {
          // 前台人工删除一条工单：只允许删除非运行中的工单；运行中的需先关闭/停止。
          const ticketId = message.payload.payload?.ticketId
          if (typeof ticketId !== 'string' || !ticketId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'ticketId is required.' } })
          }
          let removed = false
          await enqueue(async () => {
            const state = await store.load()
            const index = state.tickets.findIndex((item) => item.id === ticketId)
            if (index < 0) throw new Error('工单不存在或已被删除。')
            const ticket = state.tickets[index]
            if (ticket.status === 'running' || ticket.status === 'progress') {
              throw new Error('Worker 仍在运行，请先关闭工单（ticket_close）再删除。')
            }
            for (const [requestId, entry] of pendingApprovals) {
              if (entry.ticketId === ticketId) entry.decide('cancelled')
            }
            state.tickets.splice(index, 1)
            await store.save(state)
            removed = true
          })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), removed } })
        }
        if (message.payload.method === 'ticket-reuse') {
          // 前台「复用工单」：把新任务派给已有 Worker（复用会话），规则与 ticket_reuse 工具一致。
          const sourceId = message.payload.payload?.ticketId
          const title = message.payload.payload?.title
          const brief = message.payload.payload?.brief
          if (typeof sourceId !== 'string' || !sourceId.trim()) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'ticketId is required.' } })
          }
          if (typeof title !== 'string' || !title.trim()) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: '标题不能为空。' } })
          }
          if (typeof brief !== 'string' || !brief.trim()) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: '任务说明不能为空。' } })
          }
          try {
            const result = await enqueue(async () => {
              const state = await store.load()
              const routerSessionId = state.routerSessionId
              if (!routerSessionId) throw new Error('当前没有绑定 Router 会话，无法复用 Worker。')
              const parent = typeof agentSessionById === 'function' ? agentSessionById(routerSessionId) : null
              if (!parent) throw new Error('绑定的 Router 会话已不存在，请先打开一个 Router 会话。')
              const source = normalizeTicket(findTicket(state, sourceId.trim()))
              if (!source.workerSessionId) {
                throw new Error(`工单 ${sourceId} 没有可复用的 Worker 会话（可能还在启动中或已失败）。`)
              }
              if (source.status === 'running' || source.status === 'progress') {
                throw new Error(`工单 ${sourceId} 的 Worker 仍在运行，等它结束后再复用，或直接发送追加要求。`)
              }
              const guard = mandateGuard(state, source)
              if (!guard.ok) {
                await store.save(state)
                throw new Error(guard.reason)
              }
              const active = activeWorkerCount(state)
              if (active >= maxWorkers) {
                throw new Error(`Worker 已满（${active}/${maxWorkers}）。先等已有工单结束。`)
              }
              const id = newTicketId(state)
              const createdAt = nowIso()
              const ticket = {
                id,
                title: title.trim().slice(0, 120),
                brief: brief.trim(),
                mode: 'ephemeral',
                status: 'running',
                stage: 'resumed',
                stageGroup: 'working',
                attempts: 1,
                summary: '',
                cwd: source.cwd ?? null,
                routerSessionId,
                workerName: source.workerName,
                workerSessionId: source.workerSessionId,
                reusedFrom: source.id,
                createdAt,
                updatedAt: createdAt,
                closedAt: null,
                archivedAt: null,
                reports: [{ at: createdAt, status: 'running', stage: 'resumed', summary: `复用 ${source.id} 的 Worker ${source.workerName ?? ''}`.trim() }],
              }
              state.tickets.push(ticket)
              state.mandates = Array.isArray(state.mandates) ? state.mandates : []
              state.mandates.push({
                id: `M-${id.slice(2)}`,
                ticketId: id,
                routerSessionId,
                basis: 'user',
                strength: 'inferred',
                policyVersion: currentPreset(routerSessionId),
                createdAt,
                revokedAt: null,
              })
              await store.save(state)
              try {
                const prompt = `[new_ticket] ${id} ${ticket.title}\n${ticket.brief}\n\n沿用你之前会话里的上下文继续执行；完成后用 ticket_report 汇报（ticket_id=${id}）。`
                await ctx.subagents.sendMessage(parent, source.workerSessionId, [{ type: 'text', text: prompt }], {})
                ticket.updatedAt = nowIso()
                ticket.reports.push({ at: ticket.updatedAt, status: 'running', stage: 'resumed', summary: '新任务已投递给原 Worker' })
                workerTickets.set(ticket.workerSessionId, ticket.id)
    rememberWorkerChild(ticket.workerSessionId)
                await store.save(state)
                return `已创建 ${id}，复用 Worker「${ticket.workerName ?? source.id}」（原工单 ${source.id}）。`
              } catch (error) {
                ticket.status = 'failed'
                ticket.stage = 'reuse-failed'
                ticket.stageGroup = 'ended'
                ticket.summary = String(error?.message ?? error)
                ticket.updatedAt = nowIso()
                ticket.closedAt = ticket.updatedAt
                ticket.reports.push({ at: ticket.updatedAt, status: 'failed', stage: 'reuse-failed', summary: ticket.summary })
                await store.save(state)
                throw new Error(`复用 ${source.id} 失败：${ticket.summary}`)
              }
            })
            return reply(rpcId, { ok: true, value: { ...(await buildPayload()), message: result } })
          } catch (error) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: String(error?.message ?? error) } })
          }
        }
        if (message.payload.method === 'ticket-retry') {
          // 前台重试失败/阻塞/放弃的工单：与 ticket_retry 相同的规则，但不需要 Router 工具在场。
          const ticketId = message.payload.payload?.ticketId
          if (typeof ticketId !== 'string' || !ticketId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'ticketId is required.' } })
          }
          let retried = false
          let note = ''
          await enqueue(async () => {
            const current = await store.load()
            const ticket = normalizeTicket(findTicket(current, ticketId))
            const guard = mandateGuard(current, ticket)
            if (!guard.ok) {
              await store.save(current)
              throw new Error(guard.reason)
            }
            if (!['failed', 'blocked', 'dropped'].includes(ticket.status)) {
              throw new Error(`工单 ${ticketId} 当前状态是 ${ticket.status}，只有 failed/blocked/dropped 可以重试。`)
            }
            if ((ticket.attempts ?? 0) >= maxAttempts) throw new Error(`工单 ${ticketId} 已重试过 ${ticket.attempts} 次（上限 ${maxAttempts}），请新建工单。`)
            const active = activeWorkerCount(current)
            if (active >= maxWorkers) throw new Error(`Worker 已满（${active}/${maxWorkers}），先等其它工单结束。`)
            const routerId = ticket.routerSessionId || current.routerSessionId
            const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
            const agent = routerId && agents && typeof agents.get === 'function' ? agents.get(routerId) : undefined
            if (!agent) throw new Error('没有可用的 Router 会话，无法启动 Worker（先在前台发一条消息）。')
            try {
              const started = await ctx.subagents.startActivation({
                provider: 'spawn',
                label: `Ticket ${ticket.id}: ${ticket.title}`,
                name: workerNameFor(ticket.id, (ticket.attempts ?? 0) + 1),
                prompt: [{ type: 'text', text: buildWorkerPrompt(ticket, ticket.cwd ?? undefined) }],
                parent: agent,
                ...(ticket.cwd ? { cwd: ticket.cwd } : {}),
                agentPreset: workerPreset,
                ...(workerAgentOptionsOf(current) ? { agentOptions: workerAgentOptionsOf(current) } : {}),
                maxDepth: 1,
                delivery: 'caller',
                signal: new AbortController().signal,
              })
              ticket.status = 'running'
              ticket.stage = 'retrying'
              ticket.stageGroup = 'working'
              ticket.workerName = started.name
              ticket.workerSessionId = String(started.childId)
              ticket.attempts = (ticket.attempts ?? 0) + 1
              ticket.closedAt = null
              ticket.archivedAt = null
              resetWakeStatuses(ticket)
              ticket.updatedAt = nowIso()
              ticket.reports.push({ at: ticket.updatedAt, status: 'running', stage: 'retrying', summary: `第 ${ticket.attempts} 次尝试，Worker ${started.name} 已启动` })
              await store.save(current)
              if (Array.isArray(ticket.writableRoots) && ticket.writableRoots.length) {
                registerWorkerRoots(ticket.workerSessionId, ticket.writableRoots)
              }
              workerTickets.set(ticket.workerSessionId, ticket.id)
    rememberWorkerChild(ticket.workerSessionId)
              retried = true
              note = `已重试 ${ticket.id}（第 ${ticket.attempts} 次）`
            } catch (error) {
              ticket.status = 'failed'
              ticket.stage = 'retry-failed'
              ticket.stageGroup = 'ended'
              ticket.summary = String(error?.message ?? error)
              ticket.updatedAt = nowIso()
              ticket.closedAt = ticket.updatedAt
              if ((ticket.mode ?? 'ephemeral') === 'ephemeral' && !ticket.archivedAt) ticket.archivedAt = ticket.updatedAt
              ticket.reports.push({ at: ticket.updatedAt, status: 'failed', stage: 'retry-failed', summary: ticket.summary })
              await store.save(current)
              throw new Error(`重试 ${ticket.id} 失败：${ticket.summary}`)
            }
          })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), retried, message: note } })
        }
        if (message.payload.method === 'worker-release') {
          // 前台手动释放一张 Worker：常驻工单归档；仍在运行的 Worker 尽力中断。
          const ticketId = message.payload.payload?.ticketId
          if (typeof ticketId !== 'string' || !ticketId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'ticketId is required.' } })
          }
          let released = false
          let interrupted = false
          await enqueue(async () => {
            const state = await store.load()
            const ticket = normalizeTicket(findTicket(state, ticketId))
            if ((ticket.status === 'running' || ticket.status === 'progress') && ticket.workerSessionId) {
              const routerId = ticket.routerSessionId || state.routerSessionId
              const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
              const agent = routerId && agents && typeof agents.get === 'function' ? agents.get(routerId) : undefined
              if (agent) {
                try {
                  ctx.subagents.interrupt(ticket.workerSessionId, { kind: 'ancestor', agent })
                  interrupted = true
                } catch {
                  // 已结束或无法中断时忽略
                }
              }
            }
            if (!ticket.archivedAt) {
              ticket.archivedAt = nowIso()
              ticket.updatedAt = ticket.archivedAt
              if (ticket.status === 'running' || ticket.status === 'progress') {
                ticket.status = 'dropped'
                ticket.stage = 'released'
                ticket.stageGroup = 'ended'
                ticket.closedAt = ticket.updatedAt
              }
              ticket.reports.push({ at: ticket.updatedAt, status: 'released', stage: 'worker', summary: interrupted ? '人工释放（Worker 已中断）' : '人工释放（归档）' })
              // v2.1.7：释放必须做完整清理——能力申请、复核标记、唤醒闩锁、可写根都归零。
              ticket.pendingCapability = null
              ticket.needsReview = false
              resetWakeStatuses(ticket)
              released = true
            }
            await store.save(state)
            if (ticket.workerSessionId) releaseWorkerRoots(ticket.workerSessionId)
          })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), released, interrupted } })
        }
        if (message.payload.method === 'set-worker-options') {
          // 前台显式设置 Worker 的推理强度（空字符串 = 回到跟随默认）。
          const raw = message.payload.payload?.reasoningEffort
          const effort = typeof raw === 'string' ? raw.trim() : ''
          if (effort && !REASONING_EFFORTS.includes(effort)) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: `reasoningEffort 只能是 ${REASONING_EFFORTS.join('/')} 或空。` } })
          }
          await enqueue(async () => {
            const state = await store.load()
            const current = normalizeAgentOptions(state.workerOptions) ?? {}
            const next = effort ? { ...current, reasoningEffort: effort } : { ...current }
            if (!effort) delete next.reasoningEffort
            state.workerOptions = normalizeAgentOptions(next) ?? null
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'mandate-revoke') {
          // 只允许人从前台撤销授权：撤销后 Router 不能再 ticket_send / ticket_retry 该工单。
          const ticketId = message.payload.payload?.ticketId
          if (typeof ticketId !== 'string' || !ticketId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'ticketId is required.' } })
          }
          let revoked = false
          await enqueue(async () => {
            const state = await store.load()
            const ticket = state.tickets.find((item) => item.id === ticketId)
            if (!ticket) throw new Error(`工单 ${ticketId} 不存在或已被删除。`)
            const mandate = ensureMandate(state, ticket)
            if (!mandate.revokedAt) {
              mandate.revokedAt = nowIso()
              ticket.needsReview = false
              ticket.updatedAt = nowIso()
              ticket.reports.push({ at: ticket.updatedAt, status: 'revoked', stage: 'mandate', summary: '人工撤销授权（前台）' })
              if (ticket.reports.length > 50) ticket.reports = ticket.reports.slice(-50)
              revoked = true
            }
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), revoked } })
        }
        if (message.payload.method === 'mandate-refresh') {
          // 权限版本变化后的复核：人确认后把授权更新到当前 Router 权限。
          const ticketId = message.payload.payload?.ticketId
          if (typeof ticketId !== 'string' || !ticketId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'ticketId is required.' } })
          }
          let refreshed = false
          await enqueue(async () => {
            const state = await store.load()
            const ticket = state.tickets.find((item) => item.id === ticketId)
            if (!ticket) throw new Error(`工单 ${ticketId} 不存在或已被删除。`)
            const mandate = ensureMandate(state, ticket)
            if (mandate.revokedAt) throw new Error(`工单 ${ticketId} 的授权已被撤销，不能复核。`)
            const preset = currentPreset(ticket.routerSessionId || mandate.routerSessionId)
            if (preset) mandate.policyVersion = preset
            ticket.needsReview = false
            ticket.updatedAt = nowIso()
            ticket.reports.push({ at: ticket.updatedAt, status: 'reviewed', stage: 'mandate', summary: `人工确认继续（权限 ${preset ?? '未知'}）` })
            if (ticket.reports.length > 50) ticket.reports = ticket.reports.slice(-50)
            refreshed = true
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), refreshed } })
        }
        if (message.payload.method === 'delivery-delete') {
          // 前台删除一条交付记录：只从看板移除，不动磁盘上的原始文件，也不影响会话。
          const deliveryId = message.payload.payload?.deliveryId
          if (typeof deliveryId !== 'string' || !deliveryId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'deliveryId is required.' } })
          }
          let removed = false
          await enqueue(async () => {
            const state = await store.load()
            const list = Array.isArray(state.deliveries) ? state.deliveries : []
            state.deliveries = list.filter((item) => item.id !== deliveryId)
            removed = state.deliveries.length !== list.length
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), removed } })
        }
        if (message.payload.method === 'delivery-workflow-delete') {
          // 前台删除某个工作流在交付区里的整组文件：不影响工作流本身，也不删除磁盘文件。
          const sessionId = message.payload.payload?.sessionId ?? null
          let removed = 0
          await enqueue(async () => {
            const state = await store.load()
            const list = Array.isArray(state.deliveries) ? state.deliveries : []
            const keep = list.filter((item) => (sessionId ? (item.routerSessionId || '') !== sessionId : Boolean(item.routerSessionId)))
            removed = list.length - keep.length
            state.deliveries = keep
            await store.save(state)
          })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), removed } })
        }
        if (message.payload.method === 'memory-delete') {
          // 前台删除一条共享记忆：保守入口，只删除完全匹配的一行。
          const section = message.payload.payload?.section
          const entry = message.payload.payload?.entry
          if (typeof section !== 'string' || typeof entry !== 'string' || !entry.trim()) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'section 与 entry 必填。' } })
          }
          await enqueue(async () => {
            await deleteMemoryEntry(storeDir, section, entry)
          })
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'capability-answer') {
          // 前台对 Worker 的「能力申请」做裁决：授予可写目录或完全访问，然后唤醒 Worker 继续。
          const ticketId = message.payload.payload?.ticketId
          const decision = message.payload.payload?.decision
          if (typeof ticketId !== 'string' || !ticketId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'ticketId is required.' } })
          }
          if (decision !== 'grant' && decision !== 'deny') {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'decision must be grant or deny.' } })
          }
          const outcome = await enqueue(async () => {
            const state = await store.load()
            const ticket = findTicket(state, ticketId)
            // v2.1.7：已归档/已关闭的工单不能被能力裁决复活。
            if (ticket.archivedAt || ticket.closedAt || !['waiting', 'blocked'].includes(ticket.status)) {
              throw new Error(`工单 ${ticketId} 已结束或不在等待状态（${ticket.status}），能力申请已失效。`)
            }
            const request = ticket.pendingCapability
            if (!request) throw new Error('该工单没有待处理的能力申请。')
            let granted = false
            if (decision === 'grant') {
              if (request.kind === 'writable_dir') {
                const roots = normalizeRoots([request.target])
                if (ticket.workerSessionId) registerWorkerRoots(ticket.workerSessionId, roots)
                ticket.writableRoots = Array.from(new Set([...(ticket.writableRoots ?? []), ...roots]))
              } else if (request.kind === 'full_access') {
                applyPreset(ticket.workerSessionId, 'danger-full-access')
              }
              granted = true
            }
            ticket.pendingCapability = null
            ticket.lastCapability = { ...request, granted, answeredAt: nowIso() }
            resetWakeStatuses(ticket)
            ticket.status = granted ? 'running' : 'blocked'
            ticket.stage = granted ? 'capability-granted' : 'capability-denied'
            ticket.stageGroup = stageGroupFor(ticket.status, ticket.stage)
            ticket.summary = granted
              ? `能力申请已批准：${request.kind}${request.target ? ' ' + request.target : ''}`
              : `能力申请被拒绝：${request.kind}${request.target ? ' ' + request.target : ''}`
            ticket.updatedAt = nowIso()
            ticket.reports.push({ at: ticket.updatedAt, status: granted ? 'running' : 'blocked', stage: ticket.stage, summary: ticket.summary })
            if (ticket.reports.length > 50) ticket.reports = ticket.reports.slice(-50)
            await store.save(state)
            return { ticket, granted, request, routerSessionId: ticket.routerSessionId ?? state.routerSessionId }
          })
          // r34：能力申请同样进审批历史（此前只写 phases.jsonl，破坏性记录里看不到）。
          try {
            recordApprovalHistory({
              kind: 'capability',
              approved: outcome.granted,
              workflowId: outcome.ticket.routerSessionId ?? null,
              ticketId: outcome.ticket.id ?? null,
              agentId: outcome.ticket.workerSessionId ?? null,
              agentName: outcome.ticket.workerName ?? null,
              capability: outcome.request.kind ?? null,
              capabilityTarget: outcome.request.target ?? null,
              reason: outcome.request.reason ?? null,
              note: outcome.granted ? '能力申请已批准' : '能力申请已拒绝',
            })
          } catch (error) {
            ctx.logger?.warn?.('[poor-agent] capability history failed: ' + String(error?.message ?? error))
          }
          if (outcome.ticket.workerSessionId) {
            // r27：批准与拒绝都要真的把 Worker 叫醒（I 场景：批准后 Worker 停滞）。
            const target = outcome.ticket.workerSessionId
            const phaseId = outcome.ticket.id ?? 'router'
            const body = outcome.granted
              ? `[capability_granted] ${outcome.request.kind}${outcome.request.target ? ' ' + outcome.request.target : ''} 已由前台批准，请继续完成工单 ${outcome.ticket.id}。`
              : `[capability_denied] 能力申请被拒绝（${outcome.request.kind}${outcome.request.target ? ' ' + outcome.request.target : ''}）。不要换路径绕过，请说明原因并用 ticket_report(status="blocked", ...) 上报。`
            appendPhase(phaseId, outcome.granted ? 'capability-granted' : 'capability-denied', { target })
            let channel = null
            try {
              const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
              const sender = outcome.routerSessionId && agents?.get ? agents.get(outcome.routerSessionId) : undefined
              if (sender && typeof ctx.subagents?.sendMessage === 'function') {
                await ctx.subagents.sendMessage(sender, target, [{ type: 'text', text: body }], { signal: new AbortController().signal })
                channel = 'sendMessage'
              }
            } catch (error) {
              appendPhase(phaseId, 'capability_wake_sendmessage_failed', { message: String(error?.message ?? error).slice(0, 300) })
            }
            if (!channel) {
              try { channel = await injectWakeOnce(target, [body]) } catch (error) {
                appendPhase(phaseId, 'capability_wake_prompt_failed', { message: String(error?.message ?? error).slice(0, 300) })
              }
            }
            if (!channel) {
              try {
                await effects.push({ kind: 'ops-notice', payload: { sessionId: target, cards: [body] }, dueAt: Date.now() + WAKE_MERGE_WINDOW })
                channel = 'ops-notice'
              } catch (error) {
                appendPhase(phaseId, 'capability_wake_effect_failed', { message: String(error?.message ?? error).slice(0, 300) })
              }
            }
            appendPhase(phaseId, 'capability_wake', { channel: channel ?? 'none' })
          }
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'ops-answer') {
          // 前台对「破坏性操作」的裁决：批准 = 只放行一次（shell 或指定文件覆盖）；拒绝 = 通知 Worker 换方案。
          const opId = message.payload.payload?.opId
          const decision = message.payload.payload?.decision
          if (typeof opId !== 'string' || !opId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'opId is required.' } })
          }
          if (decision !== 'allow' && decision !== 'deny') {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'decision must be allow or deny.' } })
          }
          // v2.3.0：审批弹层允许前台改写命令后再放行（E 场景「自己补参数再执行」）。
          const rawOverride = message.payload.payload?.overrideCommand
          const overrideCommand = typeof rawOverride === 'string' ? rawOverride.trim() : ''
          const list = readPendingOps()
          const op = list.find((item) => item.id === opId)
          if (!op) {
            // 已处理/被清理：视为幂等成功，避免前端误报红条。
            return reply(rpcId, { ok: true, value: { ...(await buildPayload()), stale: true } })
          }
          // v2.1.7：先校验工单仍然存在，再落「一次性放行」——避免工单已删时放行记录残留。
          const outcome = await enqueue(async () => {
            const state = await store.load()
            // Worker 工具上下文里的 agent.id/name 与工单登记值可能对不上（续聊、委托后），
            // 裁决时按 workerSessionId / workerName 再兜底反查一次，避免把 Worker 的操作当成主控操作。
            const ticket = op.ticketId
              ? (state.tickets.find((item) => item.id === op.ticketId) ?? null)
              : (state.tickets.find((item) => item && (
                (op.sessionId && item.workerSessionId === op.sessionId)
                || (op.agentId && item.workerSessionId === op.agentId)
                || (op.agentName && item.workerName === op.agentName)
              )) ?? null)
            if (op.ticketId && !ticket) {
              throw new Error(`工单 ${op.ticketId} 不存在或已被删除，本次裁决作废（未写入放行）。`)
            }
            // 重新读取一次再删：避免用陈旧快照覆盖并发新增的待审批项（A6 登记丢失的根因）。
            writePendingOps(readPendingOps().filter((item) => item.id !== opId))
            let replayed = false
            let executed = null
            if (decision === 'allow') {
              if (op.kind === 'shell' && overrideCommand) {
                // 用户在弹层里改写/补充了命令：按改写后的命令执行一次，并把退出码回报给 Worker。
                executed = await runApprovedCommand(overrideCommand)
                guardLog(`shell OVERRIDE agent=${String(op.agentId ?? '')} workflow=${String(op.workflowId ?? '')} cmd=${overrideCommand.slice(0, 300).replace(/\s+/g, ' ')} exit=${executed.exitCode}`)
                recordApprovalHistory({
                  kind: 'shell',
                  approved: true,
                  workflowId: op.workflowId ?? null,
                  ticketId: op.ticketId ?? null,
                  agentId: op.agentId ?? null,
                  filePath: null,
                  before: null,
                  after: null,
                  note: `按改写后的命令执行：${overrideCommand.slice(0, 400)}`,
                  backup: 'via-override',
                })
              } else if (op.kind !== 'shell' && op.path && typeof op.after === 'string' && path.isAbsolute(op.path)) {
                await fs.writeFile(op.path, op.after, 'utf8')
                replayed = true
              } else if (op.kind !== 'shell' && op.path && typeof op.after === 'string') {
                throw new Error('该操作是旧版本登记的（路径不是绝对路径），无法自动重放；请拒绝后重新发起一次。')
              } else {
                addAllowOnce({
                  kind: op.kind,
                  agentId: op.agentId,
                  ...(op.path ? { path: op.path } : {}),
                  ...(op.command ? { command: op.command } : {}),
                })
              }
              markApprovalApproved(op.id)
            }
            if (ticket) {
              ticket.updatedAt = nowIso()
              resetWakeStatuses(ticket)
              ticket.status = decision === 'allow' ? 'running' : 'blocked'
              ticket.stage = decision === 'allow' ? 'ops-granted' : 'ops-denied'
              ticket.stageGroup = stageGroupFor(ticket.status, ticket.stage)
              ticket.summary = `${decision === 'allow' ? '已批准' : '已拒绝'}破坏性操作：${oneLine(op.detail, 160)}`
              ticket.reports.push({ at: ticket.updatedAt, status: ticket.status, stage: ticket.stage, summary: ticket.summary })
              if (ticket.reports.length > 50) ticket.reports = ticket.reports.slice(-50)
              await store.save(state)
            }
            return {
              ticketId: ticket?.id ?? null,
              targetSessionId: ticket?.workerSessionId ?? op.agentId,
              routerSessionId: ticket?.routerSessionId ?? state.routerSessionId ?? null,
              replayed,
              executed,
            }
          })
          try {
            const body = decision === 'allow'
              ? (outcome.executed
                ? `[ops_granted] 用户批准并改写了这条命令，插件已按改写后的命令执行完毕（退出码 ${outcome.executed.exitCode}）。无需重试；请直接用 ticket_report 汇报结果。${outcome.executed.output ? `\n\n命令输出：\n${outcome.executed.output.slice(0, 1500)}` : ''}`
                : outcome.replayed
                ? `[ops_granted] 用户已批准这次操作（${op.kind}：${oneLine(op.detail, 200)}），并且已由插件代为执行完毕，无需再重试；请直接用 ticket_report 汇报结果。`
                : `[ops_granted] 用户已批准这次操作（${op.kind}：${oneLine(op.detail, 200)}）。只放行一次，请按原计划重试一次；完成后照常 ticket_report。`)
              : `[ops_denied] 用户拒绝了这次操作（${op.kind}：${oneLine(op.detail, 200)}）。不要换写法绕过，请说明原因并用 ticket_report(status="blocked", ...) 上报。`
            const target = outcome.targetSessionId
            const phaseId = outcome.ticketId ?? 'router'
            appendPhase(phaseId, decision === 'allow' ? 'ops_granted' : 'ops_denied', { opId: op.id, target: target ?? null })
            let channel = null
            if (target) {
              // ① Host 上下文直接 sendMessage（Router 子代理目录里最可靠）
              try {
                const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
                const sender = outcome.routerSessionId && agents?.get ? agents.get(outcome.routerSessionId) : undefined
                if (sender && typeof ctx.subagents?.sendMessage === 'function') {
                  await ctx.subagents.sendMessage(sender, target, [{ type: 'text', text: body }], { signal: new AbortController().signal })
                  channel = 'sendMessage'
                }
              } catch (error) {
                appendPhase(phaseId, 'ops_wake_sendmessage_failed', { message: String(error?.message ?? error).slice(0, 300) })
              }
              // ② 当前上下文 sessionController.prompt / followup
              if (!channel) {
                try {
                  channel = await injectWakeOnce(target, [body])
                } catch (error) {
                  appendPhase(phaseId, 'ops_wake_prompt_failed', { message: String(error?.message ?? error).slice(0, 300) })
                }
              }
              // ③ 落盘成 wake effect，交给 Router/Worker 实例（它们的 sessionController 一定能唤起子会话）
              if (!channel) {
                try {
                  await effects.push({ kind: 'ops-notice', payload: { sessionId: target, cards: [body] }, dueAt: Date.now() + WAKE_MERGE_WINDOW })
                  channel = 'ops-notice'
                } catch (error) {
                  appendPhase(phaseId, 'ops_wake_effect_failed', { message: String(error?.message ?? error).slice(0, 300) })
                }
              }
            }
            appendPhase(phaseId, 'ops_wake', { channel: channel ?? 'none', target: target ?? null })
          } catch (error) {
            ctx.logger?.warn?.(`[poor-agent] ops-answer wake failed: ${String(error?.message ?? error)}`)
          }
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'approval-switch') {
          // 工作流级审批开关：enabled=false 时该工作流的破坏性行为不再请求审批（仍会写入审批历史并备份）。
          const workflowId = message.payload.payload?.workflowId
          const enabled = message.payload.payload?.enabled
          if (typeof workflowId !== 'string' || !workflowId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'workflowId is required.' } })
          }
          if (typeof enabled !== 'boolean') {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'enabled must be boolean.' } })
          }
          await enqueue(async () => {
            const current = readApprovalSwitch()
            current[workflowId] = enabled
            writeApprovalSwitch(current)
          })
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'ticket-close') {
          // 前台直接关闭工单（J 场景：运行中的工单原本既不能关也不能删，形成死锁）。
          const ticketId = message.payload.payload?.ticketId
          const rawStatus = message.payload.payload?.status
          const status = ['done', 'failed', 'dropped'].includes(rawStatus) ? rawStatus : 'dropped'
          const summary = typeof message.payload.payload?.summary === 'string' && message.payload.payload.summary.trim()
            ? message.payload.payload.summary.trim()
            : '前台手动关闭'
          const stopWorker = message.payload.payload?.stopWorker !== false
          if (typeof ticketId !== 'string' || !ticketId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'ticketId is required.' } })
          }
          let closed = false
          let workerSessionId = null
          await enqueue(async () => {
            const state = await store.load()
            const ticket = findTicket(state, ticketId)
            if (!ticket) throw new Error(`工单 ${ticketId} 不存在。`)
            workerSessionId = ticket.workerSessionId ?? null
            // 重复关闭是幂等的。
            if (ticket.closedAt && ticket.status === status) return
            ticket.status = status
            ticket.stage = 'closed'
            ticket.stageGroup = stageGroupFor(status, 'closed')
            ticket.summary = summary
            ticket.closedAt = ticket.closedAt ?? nowIso()
            ticket.endedAt = ticket.endedAt ?? ticket.closedAt
            ticket.updatedAt = nowIso()
            ticket.pendingCapability = null
            if (!Array.isArray(ticket.reports)) ticket.reports = []
            ticket.reports.push({ at: ticket.updatedAt, status, stage: 'closed', summary })
            if (ticket.reports.length > 50) ticket.reports = ticket.reports.slice(-50)
            await store.save(state)
            closed = true
            appendPhase(ticketId, 'ticket_closed', { status, stopWorker, source: 'foreground' })
          })
          let interrupted = false
          if (stopWorker && workerSessionId) {
            try {
              if (typeof ctx.subagents?.interrupt === 'function') {
                await ctx.subagents.interrupt(workerSessionId, { kind: 'user' })
                interrupted = true
              }
            } catch (error) {
              ctx.logger?.warn?.(`[poor-agent] ticket-close interrupt ${ticketId} failed: ${String(error?.message ?? error)}`)
            }
          }
          if (closed) appendPhase(ticketId, stopWorker ? (interrupted ? 'worker_stopped' : 'worker_stop_failed') : 'worker_kept', { interrupted, workerSessionId })
          return reply(rpcId, { ok: true, value: { ...(await buildPayload()), closed, interrupted } })
        }
        if (message.payload.method === 'approval-history') {
          const workflowId = message.payload.payload?.workflowId
          const doc = readApprovalHistory()
          const entries = (
            typeof workflowId === 'string' && workflowId
              ? doc.entries.filter((entry) => entry.workflowId === workflowId)
              : doc.entries
          ).map((entry) => ({
            id: entry.id,
            at: entry.at,
            kind: entry.kind,
            approved: typeof entry.approved === 'boolean' ? entry.approved : null,
            opId: entry.opId ?? null,
            workflowId: entry.workflowId ?? null,
            ticketId: entry.ticketId ?? null,
            ticketTitle: entry.ticketTitle ?? null,
            agentName: entry.agentName ?? null,
            sessionId: entry.sessionId ?? null,
            agentId: entry.agentId ?? null,
            path: entry.path ?? null,
            command: typeof entry.command === 'string' ? entry.command : null,
            hasBackup: typeof entry.backup === 'string',
            backupSize: entry.backupSize ?? 0,
            rolledBackAt: entry.rolledBackAt ?? null,
          }))
          return reply(rpcId, { ok: true, value: { ok: true, entries: annotateTicketOwners(entries, null), annotations: doc.annotations } })
        }
        if (message.payload.method === 'approval-history-detail') {
          const id = message.payload.payload?.id
          if (typeof id !== 'string' || !id) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'id is required.' } })
          }
          const doc = readApprovalHistory()
          const entry = doc.entries.find((item) => item && item.id === id)
          if (!entry) return reply(rpcId, { ok: false, error: { code: 'not-found', message: `找不到审批历史 ${id}` } })
          let current = null
          if (typeof entry.path === 'string' && entry.path) {
            try {
              const raw = readFileSync(entry.path)
              current = raw.slice(0, 400000).toString('utf8')
            } catch { current = null }
          }
          return reply(rpcId, { ok: true, value: { ok: true, entry, current } })
        }
        if (message.payload.method === 'approval-history-annotate') {
          const kind = message.payload.payload?.kind
          const key = message.payload.payload?.key
          const text = message.payload.payload?.text
          if (kind !== 'node' && kind !== 'edge') {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'kind must be node or edge.' } })
          }
          if (typeof key !== 'string' || !key) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'key is required.' } })
          }
          let annotations = null
          await enqueue(async () => {
            const doc = readApprovalHistory()
            const map = kind === 'node' ? doc.annotations.nodes : doc.annotations.edges
            const value = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
            if (value) map[key] = value
            else delete map[key]
            if (Object.keys(doc.annotations.nodes).length + Object.keys(doc.annotations.edges).length > 2000) {
              throw new Error('注释数量已达上限（2000）。')
            }
            writeApprovalHistory(doc)
            annotations = doc.annotations
          })
          return reply(rpcId, { ok: true, value: { ok: true, annotations } })
        }
        if (message.payload.method === 'approval-history-rollback') {
          const id = message.payload.payload?.id
          if (typeof id !== 'string' || !id) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'id is required.' } })
          }
          const result = await enqueue(async () => {
            const doc = readApprovalHistory()
            const entry = doc.entries.find((item) => item && item.id === id)
            if (!entry) throw new Error(`找不到审批历史 ${id}`)
            if (entry.kind === 'rollback') throw new Error('回滚记录本身不能再次回滚。')
            if (typeof entry.backup !== 'string' || !entry.path) throw new Error('该记录没有可回滚的备份（shell 操作无法快照）。')
            await fs.writeFile(entry.path, entry.backup, 'utf8')
            entry.rolledBackAt = nowIso()
            entry.rolledBackBy = 'H-' + randomUUID().slice(0, 8)
            doc.entries.push({ id: entry.rolledBackBy, at: nowIso(), kind: 'rollback', approved: true, workflowId: entry.workflowId ?? null, ticketId: entry.ticketId ?? null, targetId: entry.id, path: entry.path, backup: null, backupSize: 0, rolledBackFrom: entry.id })
            doc.entries = doc.entries.slice(-APPROVAL_HISTORY_LIMIT)
            writeApprovalHistory(doc)
            return entry.id
          })
          return reply(rpcId, { ok: true, value: { ok: true, rolledBackId: result } })
        }
        if (message.payload.method === 'approval-answer') {
          // 前台面板对 Worker/Router 权限申请的裁决；结果直接 resolve 等待中的 approval/request。
          const requestId = message.payload.payload?.requestId
          const decision = message.payload.payload?.decision
          if (typeof requestId !== 'string' || !requestId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'requestId is required.' } })
          }
          if (decision !== 'allow' && decision !== 'reject') {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'decision must be allow or reject.' } })
          }
          const entry = pendingApprovals.get(requestId)
          if (!entry) {
            return reply(rpcId, { ok: false, error: { code: 'not-pending', message: '该权限申请已处理或已失效。' } })
          }
          entry.decide(decision === 'allow' ? 'allowed-once' : 'rejected')
          return reply(rpcId, { ok: true, value: { ok: true, requestId, decision } })
        }
        if (message.payload.method === 'set-preset') {
          // 前台切换某个会话（Router 或某个 Worker）的权限预设：立即作用于正在跑的会话。
          const sessionId = message.payload.payload?.sessionId
          const preset = message.payload.payload?.preset
          if (typeof sessionId !== 'string' || !sessionId) {
            return reply(rpcId, { ok: false, error: { code: 'bad-request', message: 'sessionId is required.' } })
          }
          const previous = currentPreset(sessionId)
          applyPreset(sessionId, preset)
          await enqueue(async () => {
            const state = await store.load()
            if (state.routerSessionId !== sessionId) {
              const ticket = state.tickets.find((item) => item.workerSessionId === sessionId)
              if (ticket) {
                ticket.preset = preset
                ticket.updatedAt = nowIso()
                await store.save(state)
              }
              return
            }
            // Router 权限变化：该工作流下未结束的工单全部进入「待复核」，主控续派前必须由人确认。
            if (previous && preset && previous !== preset) {
              let marked = 0
              for (const ticket of state.tickets) {
                if ((ticket.routerSessionId ?? state.routerSessionId) !== sessionId) continue
                if (['done', 'failed', 'dropped'].includes(ticket.status)) continue
                ticket.needsReview = true
                ticket.updatedAt = nowIso()
                ticket.reports.push({ at: ticket.updatedAt, status: 'review', stage: 'mandate', summary: `Router 权限 ${previous} → ${preset}，等待人工复核` })
                if (ticket.reports.length > 50) ticket.reports = ticket.reports.slice(-50)
                marked += 1
              }
              if (marked) await store.save(state)
            }
          })
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        if (message.payload.method === 'state') {
          return reply(rpcId, { ok: true, value: await buildPayload() })
        }
        // v2.1.7：未知方法显式报错，不再静默返回全量状态（曾导致 ticket-reuse 假成功）。
        return reply(rpcId, {
          ok: false,
          error: { code: 'bad-request', message: `未知的 RPC 方法：${String(message.payload.method ?? '')}` },
        })
      } catch (error) {
        return reply(rpcId, { ok: false, error: { code: 'internal', message: String(error?.message ?? error) } })
      }
    }

    // 兜底：connection 服务不可用时，仍尝试挂普通 Web 路由（GET 返回同一份数据）。
    const handleHttp = async () => {
      try {
        return jsonResponse(await buildPayload())
      } catch (error) {
        return jsonResponse({ ok: false, error: { code: 'internal', message: String(error?.message ?? error) } }, 500)
      }
    }

    ctx.effect(() => {
      let disposed = false
      let timer = null
      let disposeRpc = null
      let disposeHttp = null
      let attempts = 0

      const mountHttp = () => {
        if (disposeHttp) return
        const webServer = typeof ctx.get === 'function'
          ? (ctx.get('webServer') ?? ctx.get('webserver'))
          : undefined
        if (!webServer || typeof webServer.register !== 'function') {
          ctx.logger?.warn?.('[poor-agent] webServer 服务不可用，未挂 HTTP 兜底路由')
          return
        }
        try {
          disposeHttp = webServer.register({ path: HTTP_PATH, resource: handleHttp })
          ctx.logger?.info?.('[poor-agent] HTTP 兜底路由已注册')
          void writeStatus({ ok: Boolean(disposeRpc), rpc: Boolean(disposeRpc), http: true })
        } catch (error) {
          ctx.logger?.warn?.(`[poor-agent] HTTP 兜底路由注册失败：${String(error?.message ?? error)}`)
        }
      }

      const attempt = () => {
        timer = null
        if (disposed || disposeRpc) return
        const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
        if (!connection || typeof connection.fetch?.register !== 'function') {
          attempts += 1
          if (attempts === 1) ctx.logger?.warn?.('[poor-agent] connection 服务尚未就绪，稍后重试注册状态接口')
          if (attempts <= 60) {
            timer = setTimeout(attempt, 250)
          } else {
            ctx.logger?.warn?.('[poor-agent] connection 服务不可用，改用 HTTP 兜底路由')
            void writeStatus({ ok: false, rpc: false, reason: 'connection service unavailable after 60 attempts' })
            mountHttp()
          }
          return
        }
        try {
          disposeRpc = connection.fetch.register({
            path: RPC_PATH,
            methods: ['POST'],
            requestBody: 'buffered',
            fetch: handleRpc,
          })
          ctx.logger?.info?.('[poor-agent] 工作台状态接口已注册')
          void writeStatus({ ok: true, rpc: true })
          void writeClientGraph()
        } catch (error) {
          ctx.logger?.warn?.(`[poor-agent] 状态接口注册失败：${String(error?.message ?? error)}`)
          void writeStatus({ ok: false, rpc: false, reason: String(error?.message ?? error) })
          mountHttp()
        }
      }

      attempt()
      return () => {
        disposed = true
        if (timer !== null) clearTimeout(timer)
        if (typeof disposeRpc === 'function') disposeRpc()
        if (typeof disposeHttp === 'function') disposeHttp()
      }
    }, 'poor-agent: state rpc')
  }

  // ---------------------------------------------------------------------------
  // Worker 工具
  // ---------------------------------------------------------------------------

  if (role === 'worker') {
    // Worker 自己的 realm 里也可能持有子代理管理器；装上闸门保持各实例一致。
    try {
      const subagents = typeof ctx.get === 'function' ? ctx.get('subagents') : undefined
      installSettlementGate(subagents, isWorkerChild, gateLog)
    } catch { /* 接缝不可用时保留原生提示 */ }
    register(defineTool({
      name: 'capability_request',
      description:
        'Worker 专用：当任务需要写工作区外目录、或需要完全访问权限时，向主控/前台发起能力申请。'
        + '提交后本轮直接结束（状态变 waiting），主控或前台批准后会把权限发给你并让你继续。'
        + '不要尝试用 sandbox_permissions 提权——Worker 子会话里那条通道是 fail-closed 的。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ticket_id: { type: 'string', description: '工单号。' },
          kind: {
            type: 'string',
            enum: ['writable_dir', 'full_access'],
            description: 'writable_dir=追加一个可写目录（对文件工具生效）；full_access=把本 Worker 会话提升为完全访问（含 shell）。',
          },
          target: { type: 'string', description: 'writable_dir 时填目标绝对目录，必须已存在；full_access 可留空。' },
          reason: { type: 'string', description: '为什么需要这个权限（一句话，会展示给前台）。' },
        },
        required: ['ticket_id', 'kind', 'reason'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args) {
        const id = String(args.ticket_id ?? '').trim()
        const kind = String(args.kind ?? '').trim()
        const reason = String(args.reason ?? '').trim()
        if (!['writable_dir', 'full_access'].includes(kind)) throw new Error('kind 必须是 writable_dir 或 full_access')
        if (!reason) throw new Error('reason 不能为空')
        const target = kind === 'writable_dir' ? String(args.target ?? '').trim() : ''
        if (kind === 'writable_dir' && !target) throw new Error('writable_dir 需要 target')
        if (kind === 'writable_dir') normalizeRoots([target])
        return enqueue(async () => {
          const state = await store.load()
          const ticket = findTicket(state, id)
          ticket.pendingCapability = {
            id: 'C-' + Math.random().toString(36).slice(2, 8),
            kind,
            target,
            reason,
            at: nowIso(),
          }
          ticket.status = 'waiting'
          ticket.stage = 'capability'
          ticket.stageGroup = 'waiting'
          ticket.summary = `能力申请：${kind}${target ? ' ' + target : ''}（${reason}）`
          ticket.updatedAt = nowIso()
          ticket.reports.push({ at: ticket.updatedAt, status: 'waiting', stage: 'capability', summary: ticket.summary })
          if (ticket.reports.length > 50) ticket.reports = ticket.reports.slice(-50)
          // v2.1.7：能力申请也要唤醒 Router，否则主控对 Worker 的卡点一无所知。
          await scheduleWake(ticket, 'waiting', 'capability', ticket.summary)
          await store.save(state)
          return { message: `已提交能力申请（${kind}${target ? ' ' + target : ''}），等待主控/前台批准；本轮请结束。` }
        })
      },
    }))
    register(defineTool({
      name: 'ticket_report',
      description:
        'Worker 专用：把本工单的状态、阶段和结果摘要写进工单看板，Router 会看到。'
        + '完成时用 ready；需要人工决策时用 waiting 或 blocked，然后结束本轮；失败用 failed。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ticket_id: { type: 'string', description: '工单号（任务开头给出的那个）。' },
          status: {
            type: 'string',
            enum: REPORT_STATUSES,
            description: 'progress=阶段进展，waiting=等人工回答，blocked=被阻塞，ready=已可验收，failed=失败，dropped=放弃。',
          },
          summary: { type: 'string', description: '结果或问题摘要。ready 时写清改了什么、验证结果和关键路径。' },
          stage: { type: 'string', description: '可选：当前阶段名，如 implement / test / waiting-for-user。' },
        },
        required: ['ticket_id', 'status', 'summary'],
      },
      output: textOutput(),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const id = String(args.ticket_id ?? '').trim()
        const status = String(args.status ?? '').trim()
        const summary = String(args.summary ?? '').trim()
        const stage = typeof args.stage === 'string' && args.stage.trim() ? args.stage.trim() : status
        if (!REPORT_STATUSES.includes(status)) throw new Error(`status 必须是 ${REPORT_STATUSES.join(' / ')}`)
        if (!summary) throw new Error('summary 不能为空')
        return enqueue(async () => {
          const state = await store.load()
          const ticket = findTicket(state, id)
          // v2.1.7：汇报必须来自该工单自己的 Worker 会话；已关闭/归档的工单拒绝迟到汇报。
          const workerId = agentIdOf(exec?.agent)
          if (ticket.workerSessionId && workerId && ticket.workerSessionId !== workerId) {
            throw new Error(`工单 ${id} 属于另一个 Worker 会话，不能跨工单汇报。`)
          }
          if (ticket.closedAt || ticket.archivedAt) {
            throw new Error(`工单 ${id} 已关闭/归档（${ticket.status}），迟到的汇报不再改变状态；如需继续请新建工单或由 Router 用 ticket_send 续派。`)
          }
          ticket.status = status
          ticket.stage = stage
          ticket.stageGroup = stageGroupFor(status, stage)
          ticket.summary = summary
          ticket.updatedAt = nowIso()
          if (status === 'failed' || status === 'dropped') ticket.closedAt = ticket.updatedAt
          ticket.reports.push({ at: ticket.updatedAt, status, stage, summary })
          if (ticket.reports.length > 50) ticket.reports = ticket.reports.slice(-50)
          // 先登记唤醒（写入 wakeStatuses），再落盘，避免重启后重复唤醒。
          await scheduleWake(ticket, status, stage, summary)
          await store.save(state)
          if (status === 'ready' || status === 'failed' || status === 'blocked' || status === 'dropped') {
            appendPhase(id, 'worker_' + status, { stage })
          }
          return { message: `已记录 ${id}：${STATUS_LABEL[status] ?? status}（${stage}）。` }
        })
      },
    }))
  }
}
