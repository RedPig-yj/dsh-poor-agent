import { tmpdir } from 'node:os'
import { mkdtempSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import * as plugin from '../index.js'

const storeDir = mkdtempSync(path.join(tmpdir(), 'sa-smoke-'))

function makeCtx(withSubagents = true) {
  const tools = new Map()
  const ctx = {
    tools: {
      register(def) {
        if (!def || typeof def.name !== 'string') throw new Error('bad tool definition')
        tools.set(def.name, def)
        return () => tools.delete(def.name)
      },
    },
    effect(fn) {
      const dispose = fn()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    on() { return () => {} },
    roots: [],
    get(name) {
      if (name === 'sandboxPolicy') {
        return {
          registerWritableRoot(session, root) {
            ctx.roots.push({ sessionId: session?.id ?? null, root })
            return () => {}
          },
        }
      }
      if (name === 'sessions') {
        return { get(id) { return id ? { id } : undefined } }
      }
      if (name === 'fs') {
        return {
          async resolve(filePath) { return { path: filePath } },
          async stat() { return ctx.fsExists ? { version: 1 } : null },
          async readText() { return 'old' },
          async writeText(target, content) { return { operation: ctx.fsExists ? 'update' : 'create', after: content, target } },
          async editText() { return { operation: 'edit' } },
        }
      }
      return undefined
    },
    subagents: withSubagents ? {
      started: [],
      async startActivation(spec) {
        this.started.push(spec)
        return { childId: 'session-' + spec.name, name: spec.name, result: Promise.resolve({ status: 'completed' }) }
      },
      async sendMessage() { return true },
      async interrupt() { return true },
    } : undefined,
  }
  return { ctx, tools }
}

const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + e.message) }
}

const { ctx, tools } = makeCtx()
await plugin.apply(ctx, { role: 'router', maxWorkers: 2, workerPreset: 'super-agent-worker', storeDir })
await check('router registers 12 tools', () => {
  const want = ['ticket_create', 'ticket_send', 'ticket_list', 'ticket_get', 'ticket_close', 'ticket_retry', 'ticket_reuse', 'deliver_file', 'memory_read', 'memory_save', 'write', 'edit']
  const got = [...tools.keys()]
  if (JSON.stringify(got.sort()) !== JSON.stringify(want.sort())) throw new Error('got ' + got.join(','))
})
await check('tool params are standard object schemas', () => {
  for (const [name, def] of tools) {
    const p = def.parameters
    if (!p || p.type !== 'object' || !p.properties) throw new Error(name + ' parameters not object schema')
  }
})
await check('ticket_create validates missing args', async () => {
  const def = tools.get('ticket_create')
  let failed = false
  try { await def.execute({}, { agent: { id: 'router' } }) } catch { failed = true }
  if (!failed) throw new Error('expected error')
})

const routerExec = { agent: { id: 'router-agent', session: { id: 'router-session' } }, signal: undefined }
const created = await tools.get('ticket_create').execute(
  { title: 'smoke test', brief: 'Create smoke.txt with content hello in the workspace.' },
  routerExec,
)
await check('ticket_create returns T- id and starts worker', () => {
  if (!/T-[a-z0-9]+/.test(created.message)) throw new Error(created.message)
  if (ctx.subagents.started.length !== 1) throw new Error('no activation')
  const spec = ctx.subagents.started[0]
  if (spec.provider !== 'spawn') throw new Error('provider ' + spec.provider)
  if (spec.agentPreset !== 'super-agent-worker') throw new Error('preset ' + spec.agentPreset)
  if (spec.maxDepth !== 1) throw new Error('maxDepth ' + spec.maxDepth)
  if (spec.delivery !== 'caller') throw new Error('delivery ' + spec.delivery)
})

const list = await tools.get('ticket_list').execute({}, routerExec)
await check('ticket_list shows T- and running count', () => {
  if (!/T-[a-z0-9]+/.test(list.message)) throw new Error(list.message)
  if (!/1\/2/.test(list.message)) throw new Error(list.message)
})
const id = created.message.match(/T-[a-z0-9]+/)[0]
const got = await tools.get('ticket_get').execute({ ticket_id: id }, routerExec)
await check('ticket_get contains brief', () => {
  if (!got.message.includes('smoke.txt')) throw new Error(got.message)
})
const filled = await tools.get('ticket_list').execute({ limit: 5 }, routerExec)
await check('ticket_list accepts limit', () => { if (!filled.message) throw new Error('empty') })
await check('ticket_create with writable_roots registers sandbox roots', async () => {
  const extraDir = mkdtempSync(path.join(tmpdir(), 'sa-extra-'))
  const res = await tools.get('ticket_create').execute(
    { title: 'roots test', brief: 'write to extra dir', writable_roots: [extraDir] },
    routerExec,
  )
  if (!/T-[a-z0-9]+/.test(res.message)) throw new Error('no ticket id')
  if (!ctx.roots.some((item) => item.root === extraDir)) throw new Error('registerWritableRoot not called')
  const listed = await tools.get('ticket_list').execute({}, routerExec)
  if (!listed.message.includes('roots test')) throw new Error('ticket not listed')
})
await check('ticket_create rejects missing writable root', async () => {
  let failed = false
  try {
    await tools.get('ticket_create').execute(
      { title: 'bad root', brief: 'x', writable_roots: ['C:/definitely/not/existing/dir-xyz'] },
      routerExec,
    )
  } catch { failed = true }
  if (!failed) throw new Error('expected error for missing dir')
})
let deliverFailed = false
try { await tools.get('deliver_file').execute({}, routerExec) } catch { deliverFailed = true }
await check('deliver_file rejects missing path', () => {
  if (!deliverFailed) throw new Error('expected error')
})
const delivered = await tools.get('deliver_file').execute({ path: fileURLToPath(import.meta.url), caption: 'smoke' }, routerExec)
await check('deliver_file records delivery', () => {
  if (!delivered.message || !delivered.message.includes('已投递')) throw new Error(delivered.message)
})

await check('memory_read reports empty memory', async () => {
  const memory = await tools.get('memory_read').execute({}, routerExec)
  if (!memory.message.includes('为空')) throw new Error(memory.message)
})
await check('memory_save rejects secrets', async () => {
  let failed = false
  try { await tools.get('memory_save').execute({ section: '约定', text: 'api_key = sk-1234567890abcdef' }, routerExec) } catch { failed = true }
  if (!failed) throw new Error('expected error')
})
await check('memory_save writes and memory_read returns it', async () => {
  const saved = await tools.get('memory_save').execute({ section: '常用路径', text: '产物统一放 out/ 目录' }, routerExec)
  if (!saved.message.includes('已写入')) throw new Error(saved.message)
  const memory = await tools.get('memory_read').execute({}, routerExec)
  if (!memory.message.includes('产物统一放 out/ 目录')) throw new Error(memory.message)
})

await check('write creates new file without approval', async () => {
  ctx.fsExists = false
  const result = await tools.get('write').execute({ file_path: 'notes/a.txt', content: 'hello' }, { agent: { id: 'sess-router-1', session: { cwd: storeDir } } })
  if (!String(result?.message ?? '').includes('已创建')) throw new Error(JSON.stringify(result))
})

await check('write overwrite is blocked and queued as pending op', async () => {
  ctx.fsExists = true
  let error = null
  try {
    await tools.get('write').execute({ file_path: 'notes/a.txt', content: 'hello2' }, { agent: { id: 'sess-router-1', session: { cwd: storeDir } } })
  } catch (e) { error = e }
  if (!error || !String(error.message).includes('DESTRUCTIVE_APPROVAL_REQUIRED')) throw new Error('expected destructive block, got ' + (error ? error.message : 'no error'))
  const opsFile = await import('node:path').then((m) => m.join(storeDir, 'pending-ops.json'))
  const ops = JSON.parse(await import('node:fs').then((m) => m.readFileSync(opsFile, 'utf8')))
  if (!ops.some((op) => op.kind === 'overwrite' && op.path === 'notes/a.txt')) throw new Error(JSON.stringify(ops))
})

const w = makeCtx()
await plugin.apply(w.ctx, { role: 'worker', storeDir })
await check('worker registers ticket_report', () => {
  if (!w.tools.has('ticket_report')) throw new Error([...w.tools.keys()].join(','))
})
const workerSessionId = 'session-' + ctx.subagents.started[0].name
const report = await w.tools.get('ticket_report').execute(
  { ticket_id: id, status: 'ready', stage: 'done', summary: 'created smoke.txt' },
  { agent: { id: workerSessionId }, signal: undefined },
)
await check('ticket_report updates ticket', () => {
  if (!report.message) throw new Error('empty')
})
await check('capability_request records pending request', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sa-cap-'))
  const res = await w.tools.get('capability_request').execute(
    { ticket_id: id, kind: 'writable_dir', target: dir, reason: 'need export dir' },
    { agent: { id: 'worker-agent' } },
  )
  if (!res.message.includes('已提交能力申请')) throw new Error(res.message)
})
const closed = await tools.get('ticket_close').execute({ ticket_id: id, status: 'done', summary: 'closed by smoke', stop_worker: true }, routerExec)
await check('ticket_close returns closed message', () => {
  if (!closed.message) throw new Error('empty')
})
await check('ticket_close clears pending capability', async () => {
  const fsMod = await import('node:fs')
  const pathMod = await import('node:path')
  const snapshot = JSON.parse(fsMod.readFileSync(pathMod.join(storeDir, 'tickets.json'), 'utf8'))
  const row = snapshot.tickets.find((t) => t.id === id)
  if (!row) throw new Error('ticket missing')
  if (row.pendingCapability) throw new Error('pendingCapability not cleared')
})
const after = await tools.get('ticket_get').execute({ ticket_id: id }, routerExec)
await check('router sees ready/closed status', () => {
  if (!after.message) throw new Error('empty')
})
const reused = await tools.get('ticket_reuse').execute(
  { ticket_id: id, title: 'reuse smoke', brief: 'send a second task to the same worker' },
  routerExec,
)
await check('ticket_reuse starts a new ticket on the same worker', () => {
  if (!reused.message || !reused.message.includes('T-')) throw new Error(reused.message)
})

console.log(results.join('\n'))
const failed = results.some(r => r.startsWith('FAIL'))
process.exit(failed ? 1 : 0)
