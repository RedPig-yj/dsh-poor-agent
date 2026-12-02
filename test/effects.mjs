// M3 持久化 effect 队列测试：
//  - 唤醒注入先落盘到 effects.json，成功标记 done
//  - 注入失败按退避重试，attempts 递增，恢复后 done
//  - 达到 MAX_ATTEMPTS 后进入 dead（保留现场）
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import * as plugin from '../index.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + e.message) }
}

function seedTicket(dir, ticket) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'tickets.json'), JSON.stringify({ version: 1, tickets: [ticket] }, null, 2), 'utf8')
}

function makeCtx(role, { storeDir, failTimes = 0, onPrompt = () => {} } = {}) {
  const tools = new Map()
  const handlers = new Map()
  let calls = 0
  const sessionController = {
    prompt(request) {
      calls += 1
      onPrompt(request)
      if (calls <= failTimes) return Promise.reject(new Error('probe failure ' + calls))
      return Promise.resolve({ accepted: true })
    },
  }
  const ctx = {
    role,
    tools: {
      register(def) { tools.set(def.name, def); return () => tools.delete(def.name) },
    },
    effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
    on(event, handler) { handlers.set(event, handler); return () => handlers.delete(event) },
    get(name) { return name === 'sessionController' ? sessionController : undefined },
    subagents: {
      async startActivation() { return { childId: 'session-worker-1', name: 'worker' } },
      async sendMessage() { return true },
      async interrupt() { return true },
    },
  }
  return { ctx, tools, handlers, calls: () => calls }
}

const readEffects = (dir) => JSON.parse(readFileSync(path.join(dir, 'effects.json'), 'utf8')).items

// ---- 1. 失败后重试成功 ----
await check('failed wake is persisted, retried, then done', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sa-eff-'))
  seedTicket(dir, {
    id: 'T-eff1', title: 'effect probe', brief: 'probe', status: 'running', stage: 'working',
    summary: '', cwd: null, workerName: 'worker', workerSessionId: 'session-worker-1',
    routerSessionId: 'session-router-1', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    closedAt: null, reports: [],
  })
  const worker = makeCtx('worker', { storeDir: dir, failTimes: 1 })
  await plugin.apply(worker.ctx, { role: 'worker', storeDir: dir, wakeMergeMs: 20 })
  // worker 角色不跑 drain ticker（Router/Host 才有），这里手动用 router 实例消费队列。
  const router = makeCtx('router', { storeDir: dir, failTimes: 0 })
  await plugin.apply(router.ctx, { role: 'router', storeDir: dir, wakeMergeMs: 20, maxWorkers: 1 })
  await worker.tools.get('ticket_report').execute(
    { ticket_id: 'T-eff1', status: 'ready', summary: 'done' },
    { agent: { id: 'session-worker-1' } },
  )
  await sleep(500)
  const first = readEffects(dir)
  if (first.length !== 1) throw new Error('effects=' + JSON.stringify(first))
  if (first[0].kind !== 'wake') throw new Error('kind=' + first[0].kind)
  if (first[0].status === 'done') throw new Error('should not be done after failure')
  if (first[0].attempts !== 1) throw new Error('attempts=' + first[0].attempts)
  // 失败一次后 2s 退避，drain tick 1.5s，等 3s。
  await sleep(3200)
  const final = readEffects(dir)
  if (final[0].status !== 'done') throw new Error('final status=' + final[0].status)
  if (final[0].attempts < 2) throw new Error('attempts=' + final[0].attempts)
})

// ---- 2. 达到最大次数进入 dead ----
await check('exhausted effect becomes dead', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sa-eff-dead-'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'effects.json'), JSON.stringify({
    version: 1,
    items: [{
      id: 'E-manual', kind: 'wake',
      payload: { sessionId: 'session-router-1', cards: ['[worker_report] T-dead'] },
      attempts: 4, dueAt: 0, createdAt: new Date().toISOString(), status: 'pending', lastError: null,
    }],
  }, null, 2), 'utf8')
  const router = makeCtx('router', { storeDir: dir, failTimes: 99 })
  await plugin.apply(router.ctx, { role: 'router', storeDir: dir, wakeMergeMs: 20 })
  await sleep(500)
  const items = readEffects(dir)
  if (items[0].status !== 'dead') throw new Error('status=' + items[0].status)
  if (items[0].attempts !== 5) throw new Error('attempts=' + items[0].attempts)
  if (!String(items[0].lastError).includes('probe failure')) throw new Error('lastError=' + items[0].lastError)
})

for (const line of results) console.log(line)
if (results.some((line) => line.startsWith('FAIL'))) process.exit(1)
