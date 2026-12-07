/**
 * v2.1.7 回归测试：覆盖体检报告里的 P1/P2 修复点。
 * 用法：node test/regression.mjs
 */
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + (e?.message ?? e)) }
}

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'poor-agent-regression-'))
const storeDir = path.join(root, 'poor-agent')
await fsp.mkdir(storeDir, { recursive: true })
await fsp.mkdir(path.join(storeDir, 'notes'), { recursive: true })
await fsp.writeFile(path.join(storeDir, 'notes', 'wk.txt'), 'before', 'utf8')
const now = new Date().toISOString()
const older = new Date(Date.now() - 60_000).toISOString()
const seedTickets = (tickets) => fsp.writeFile(path.join(storeDir, 'tickets.json'), JSON.stringify({
  version: 1,
  routerSessionId: 'sess-r1',
  routerUpdatedAt: now,
  tickets,
}, null, 2), 'utf8')

await seedTickets([
  {
    id: 'T-run1', title: 'running one', brief: 'p', status: 'running', stage: 'working', stageGroup: 'working',
    summary: '', cwd: null, workerName: 'w1', workerSessionId: 'sess-w1', routerSessionId: 'sess-r1',
    attempts: 1, wakeStatuses: { waiting: now }, createdAt: older, updatedAt: now, closedAt: null, reports: [],
  },
  {
    id: 'T-reuse2', title: 'older done on same worker', brief: 'p', status: 'done', stage: 'finished', stageGroup: 'ended',
    summary: 'old', cwd: null, workerName: 'w1', workerSessionId: 'sess-w1', routerSessionId: 'sess-r1',
    attempts: 1, createdAt: older, updatedAt: older, closedAt: older, reports: [],
  },
  {
    id: 'T-wk', title: 'worker ticket', brief: 'p', status: 'running', stage: 'working', stageGroup: 'working',
    summary: '', cwd: null, workerName: 'worker-wktest', workerSessionId: 'sess-wk', routerSessionId: 'sess-r1',
    attempts: 1, createdAt: older, updatedAt: now, closedAt: null, reports: [],
  },
  {
    id: 'T-closed', title: 'closed one', brief: 'p', status: 'done', stage: 'finished', stageGroup: 'ended',
    summary: 'closed', cwd: null, workerName: 'w2', workerSessionId: 'sess-w2', routerSessionId: 'sess-r1',
    attempts: 1, createdAt: older, updatedAt: older, closedAt: older, archivedAt: older, reports: [],
  },
])

const guards = []
const handlers = new Map()
const prompts = []
const routerTools = new Map()

const files = new Map()
const absOf = (filePath) => path.join(storeDir, filePath)
files.set(absOf('notes/a.txt'), 'before')
files.set(absOf('replay.txt'), '')
files.set(absOf('notes/wk.txt'), 'before')
const fsMock = {
  async resolve(filePath) { return absOf(filePath) },
  async stat(target) { return files.has(String(target)) ? { version: 1, size: 10 } : null },
  async readText(target) { return files.get(String(target)) ?? '' },
  async writeText(target, content) { files.set(String(target), content); return { written: true } },
  async editText(target, { oldString, newString, replaceAll }) {
    const current = files.get(String(target)) ?? ''
    files.set(String(target), replaceAll ? current.split(oldString).join(newString) : current.replace(oldString, newString))
    return { replacements: 1 }
  },
}

const routerCtx = {
  tools: {
    register(def) { routerTools.set(def.name, def); return () => routerTools.delete(def.name) },
    guard(fn) { guards.push(fn); return () => { const i = guards.indexOf(fn); if (i >= 0) guards.splice(i, 1) } },
  },
  effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  on(event, handler) { handlers.set(event, handler); return () => handlers.delete(event) },
  get(name) {
    if (name === 'fs') return fsMock
    if (name === 'sessionController') return { prompt(request) { prompts.push(request); return Promise.resolve({ accepted: true }) } }
    if (name === 'sandboxPolicy') return { registerWritableRoot() { return () => {} } }
    return undefined
  },
  subagents: {
    async startActivation() { return { childId: 'sess-w9', name: 'w9' } },
    async sendMessage() { return true },
    async interrupt() { return true },
  },
  logger: { warn: () => {}, info: () => {} },
}
await apply(routerCtx, { role: 'router', storeDir })
if (!guards.length) throw new Error('FAIL: destructive guard not registered')

let route = null
const hostCtx = {
  effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  on() { return () => {} },
  get(name) {
    if (name === 'connection') return { fetch: { register(candidate) { route = candidate; return () => { route = null } } } }
    if (name === 'sessions') return { get: (id) => (id ? { id } : undefined) }
    if (name === 'sandboxPolicy') return { registerWritableRoot() { return () => {} } }
    if (name === 'subagents') return { namesOf: () => ({ self: null }), async sendMessage() { return 'm' } }
    return undefined
  },
  subagents: { async sendMessage() { return 'm' } },
  logger: { warn: () => {}, info: () => {} },
}
await apply(hostCtx, { role: 'host', storeDir })
if (!route) throw new Error('FAIL: host RPC route not registered')

async function callRpc(method, payload) {
  const request = new Request('http://localhost/api/dsh-poor-agent/state', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'rpc-' + Math.random().toString(36).slice(2), method: 'dsh-poor-agent/state', payload: { method, payload } }),
  })
  const response = await route.fetch(request)
  return response.json().then((data) => data.result)
}

const readOps = () => fsp.readFile(path.join(storeDir, 'pending-ops.json'), 'utf8').then(JSON.parse).catch(() => [])
const readAllow = () => fsp.readFile(path.join(storeDir, 'destructive-allow.json'), 'utf8').then(JSON.parse).catch(() => [])
const readTickets = () => fsp.readFile(path.join(storeDir, 'tickets.json'), 'utf8').then(JSON.parse)

// ---- 1. shell 写语义被拦截（P1 / H-02） ----
await check('destructive shell guard blocks Set-Content', async () => {
  const guard = guards[0]
  const result = guard({ name: 'pwsh', args: { command: 'Set-Content -Path a.txt -Value pwned' }, agent: { id: 'sess-w1' } })
  if (typeof result !== 'string' || !result.includes('DESTRUCTIVE_APPROVAL_REQUIRED')) throw new Error('not blocked: ' + String(result))
})
await check('destructive shell guard allows read-only command', async () => {
  const guard = guards[0]
  const result = guard({ name: 'pwsh', args: { command: 'Get-ChildItem -Path .' }, agent: { id: 'sess-w1' } })
  if (result !== undefined) throw new Error('blocked read-only: ' + String(result))
})

// ---- 2. edit 覆盖也算破坏性操作（P1 / H-01） ----
await check('edit on existing file is blocked and queued', async () => {
  let error = null
  try {
    await routerTools.get('edit').execute({ file_path: 'notes/a.txt', old_string: 'before', new_string: 'after' }, { agent: { id: 'sess-r1', session: { cwd: storeDir } } })
  } catch (e) { error = e }
  if (!error || !String(error.message).includes('DESTRUCTIVE_APPROVAL_REQUIRED')) throw new Error('not blocked: ' + (error ? error.message : 'no error'))
  const ops = await readOps()
  if (!ops.some((op) => op.kind === 'edit' && String(op.path).replace(/\\/g,'/').endsWith('notes/a.txt'))) throw new Error('op not queued: ' + JSON.stringify(ops))
})

// ---- 3. ops-answer 对不存在工单不落放行（P2 / H-10） ----
await check('ops-answer with missing ticket writes nothing', async () => {
  const ops = await readOps()
  const ghost = { id: 'O-ghost', at: now, kind: 'overwrite', tool: 'write', agentId: 'sess-w1', ticketId: 'T-missing', path: 'ghost.txt', before: '', after: '' }
  await fsp.writeFile(path.join(storeDir, 'pending-ops.json'), JSON.stringify([...ops, ghost], null, 2), 'utf8')
  const result = await callRpc('ops-answer', { opId: 'O-ghost', decision: 'allow' })
  if (result.ok !== false) throw new Error('expected failure, got ' + JSON.stringify(result))
  const after = await readOps()
  if (!after.some((op) => op.id === 'O-ghost')) throw new Error('pending op removed despite failure')
  const allow = await readAllow()
  if (allow.some((item) => item.path === 'ghost.txt')) throw new Error('allow written for missing ticket')
})

// ---- 3c. 允许一次 = 真正重放被拦下的写入（R2/R4 的根因修复） ----
await check('ops-answer allow replays the queued write', async () => {
  let error = null
  try {
    await routerTools.get('write').execute({ file_path: 'replay.txt', content: 'replayed' }, { agent: { id: 'sess-r1', session: { cwd: storeDir } } })
  } catch (e) { error = e }
  if (!error) throw new Error('not blocked')
  const ops = await readOps()
  const op = ops.find((item) => item.kind === 'overwrite' && String(item.path).replace(/\\/g,'/').endsWith('replay.txt'))
  if (!op) throw new Error('op missing: ' + JSON.stringify(ops))
  const result = await callRpc('ops-answer', { opId: op.id, decision: 'allow' })
  if (result.ok !== true) throw new Error(JSON.stringify(result))
  const written = await fsp.readFile(path.join(storeDir, 'replay.txt'), 'utf8')
  if (written !== 'replayed') throw new Error('file not replayed: ' + written)
})

// ---- 3b. 已失效操作：裁决幂等成功（前端不再报「已处理或已失效」） ----
await check('ops-answer for missing op returns stale ok', async () => {
  const result = await callRpc('ops-answer', { opId: 'O-does-not-exist', decision: 'deny' })
  if (result.ok !== true || result.value?.stale !== true) throw new Error(JSON.stringify(result))
})

// ---- 12. 同路径两次不同写入都保留在队列（R5：计数与多审批） ----
await check('two different writes to one path keep two queued ops', async () => {
  const exec = { agent: { id: 'sess-r1', session: { cwd: storeDir } } }
  await routerTools.get('write').execute({ file_path: 'notes/dup.txt', content: 'one' }, exec)
  await routerTools.get('write').execute({ file_path: 'notes/dup.txt', content: 'two' }, exec).catch(() => {})
  await routerTools.get('write').execute({ file_path: 'notes/dup.txt', content: 'three' }, exec).catch(() => {})
  const state = await callRpc('state', {})
  const ops = (state.value?.pendingOps ?? []).filter((op) => String(op?.path ?? '').replace(/\\/g, '/').endsWith('notes/dup.txt'))
  if (ops.length !== 2) throw new Error('expected 2 queued ops, got ' + ops.length)
})

// ---- 13. 写入内容与现状一致时不拦截（R5：批准后死循环） ----
await check('writing identical content is not destructive', async () => {
  const exec = { agent: { id: 'sess-r1', session: { cwd: storeDir } } }
  await routerTools.get('write').execute({ file_path: 'notes/same.txt', content: 'same' }, exec)
  const before = (await readOps()).length
  const result = await routerTools.get('write').execute({ file_path: 'notes/same.txt', content: 'same' }, exec)
  if (!result) throw new Error('identical write should pass')
  const after = (await readOps()).length
  if (after !== before) throw new Error('identical write should not queue')
})

// ---- 14. Worker 上下文 id/name 对不上时，裁决仍按 workerSessionId 归到工单（R4） ----
await check('worker op is attributed by session id when agent id differs', async () => {
  const exec = { agent: { id: 'agent-unknown', name: 'display-name', session: { id: 'sess-wk', cwd: storeDir } } }
  const before = (await readOps()).length
  await routerTools.get('write').execute({ file_path: 'notes/wk.txt', content: 'after' }, exec).catch(() => {})
  const ops = await readOps()
  if (ops.length !== before + 1) throw new Error('op not queued')
  const op = ops[ops.length - 1]
  if (op.ticketId !== null && op.ticketId !== undefined) throw new Error('expected null ticketId at queue time, got ' + op.ticketId)
  const result = await callRpc('ops-answer', { opId: op.id, decision: 'allow' })
  if (!result?.ok) throw new Error('ops-answer failed: ' + JSON.stringify(result))
  const tickets = await readTickets()
  const ticket = (tickets.tickets ?? tickets).find((item) => item.id === 'T-wk')
  if (ticket.status !== 'running' || ticket.stage !== 'ops-granted') throw new Error('ticket not resumed: ' + ticket.status + '/' + ticket.stage)
})

// ---- 4. 未知 RPC 显式报错（P2 / H-11） ----
await check('unknown RPC returns bad-request', async () => {
  const result = await callRpc('ticket-reuse', { ticketId: 'T-run1' })
  if (result.ok !== false || result.error?.code !== 'bad-request') throw new Error(JSON.stringify(result))
})

// ---- 5. 越权汇报被拒（P2 / H-13） ----
const workerCtx = {
  tools: { register(def) { routerTools.set(def.name, def); return () => routerTools.delete(def.name) } },
  effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  on() { return () => {} },
  get() { return undefined },
  subagents: { async startActivation() { return {} }, async sendMessage() { return true }, async interrupt() { return true } },
}
await apply(workerCtx, { role: 'worker', storeDir })
await check('report from another worker session is rejected', async () => {
  let error = null
  try {
    await routerTools.get('ticket_report').execute({ ticket_id: 'T-run1', status: 'progress', stage: 'x', summary: 'hijack' }, { agent: { id: 'sess-w2' } })
  } catch (e) { error = e }
  if (!error || !String(error.message).includes('不能跨工单汇报')) throw new Error('not rejected: ' + (error ? error.message : 'no error'))
})

// ---- 6. 已关闭工单拒绝迟到汇报（P2 / H-14） ----
await check('late report on closed ticket is rejected', async () => {
  let error = null
  try {
    await routerTools.get('ticket_report').execute({ ticket_id: 'T-closed', status: 'ready', stage: 'done', summary: 'late' }, { agent: { id: 'sess-w2' } })
  } catch (e) { error = e }
  if (!error || !String(error.message).includes('已关闭/归档')) throw new Error('not rejected: ' + (error ? error.message : 'no error'))
})

// ---- 7. ticket_send 清空唤醒闩锁（P1 / B1） ----
await check('ticket_send resets wake latches', async () => {
  const result = await routerTools.get('ticket_send').execute({ ticket_id: 'T-run1', message: 'continue' }, { agent: { id: 'sess-r1' } })
  if (!result?.message) throw new Error('empty result')
  const state = await readTickets()
  const ticket = state.tickets.find((item) => item.id === 'T-run1')
  if (!ticket) throw new Error('ticket missing')
  if (ticket.wakeStatuses && Object.keys(ticket.wakeStatuses).length) throw new Error('wakeStatuses not reset: ' + JSON.stringify(ticket.wakeStatuses))
})

// ---- 8. subagent/end 按最新运行工单归档（P1 / H-05） ----
await check('subagent/end archives the live ticket, not the reused source', async () => {
  const handler = handlers.get('subagent/end')
  if (typeof handler !== 'function') throw new Error('no subagent/end handler')
  await handler({ id: 'sess-w1', stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'finished' }] })
  let state = await readTickets()
  const deadline = Date.now() + 6000
  while (Date.now() < deadline && state.tickets.find((item) => item.id === 'T-run1').status === 'running') {
    await new Promise((resolve) => setTimeout(resolve, 50))
    state = await readTickets()
  }
  const live = state.tickets.find((item) => item.id === 'T-run1')
  const source = state.tickets.find((item) => item.id === 'T-reuse2')
  if (live.status !== 'done') throw new Error('live ticket status=' + live.status)
  if (!live.closedAt) throw new Error('live ticket not closed')
  if (source.summary !== 'old') throw new Error('reused source was overwritten: ' + source.summary)
})

// ---- 9. state RPC 正常 ----
await check('state RPC still returns payload', async () => {
  const result = await callRpc('state', {})
  if (result.ok !== true || !Array.isArray(result.value?.tickets)) throw new Error(JSON.stringify(result).slice(0, 200))
})

// ---- 10. 会话树：branch-add 记录分支节点 ----
await check('branch-add records a session branch', async () => {
  const result = await callRpc('branch-add', { sessionId: 'sess-b1', parentId: 'sess-r1', atSeq: 7, turn: 2, title: '分支一' })
  if (result.ok !== true) throw new Error(JSON.stringify(result).slice(0, 200))
  const branches = result.value?.branches ?? []
  const node = branches.find((branch) => branch.sessionId === 'sess-b1')
  if (!node) throw new Error('branch node missing: ' + JSON.stringify(branches))
  if (node.parentId !== 'sess-r1' || node.atSeq !== 7 || node.turn !== 2) throw new Error('branch node mismatch: ' + JSON.stringify(node))
})

// ---- 11. 会话树注释与轮次登记 ----
await check('tree annotations and turns round-trip', async () => {
  const note = await callRpc('tree-annotate', { kind: 'node', key: 'sess-b1:0', text: '分支起点' })
  if (note.ok !== true) throw new Error(JSON.stringify(note).slice(0, 200))
  if (note.value?.annotations?.nodes?.['sess-b1:0'] !== '分支起点') throw new Error('annotation not stored: ' + JSON.stringify(note.value?.annotations))
  const turns = await callRpc('tree-turns', { sessionId: 'sess-r1', turns: [{ turn: 0, seq: 1, text: 'hello', time: '00:00:01' }] })
  if (turns.ok !== true) throw new Error(JSON.stringify(turns).slice(0, 200))
  const state = await callRpc('state', {})
  if (!state.value?.treeTurns?.['sess-r1']?.length) throw new Error('turns not stored')
})

for (const line of results) console.log(line)
if (results.some((line) => line.startsWith('FAIL'))) process.exit(1)
