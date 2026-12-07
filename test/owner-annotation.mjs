/**
 * r24 鍥炲綊锛氬鎵瑰崱 / 鐮村潖鎬ц褰曡妭鐐圭殑銆屽伐浣滄祦 + 宸ュ崟銆嶅綊灞炴爣娉ㄣ€? * 瑕嗙洊 s05锛歐orker 鍙戣捣鐨勮鐩栨搷浣?ticketId 涓虹┖鏃讹紝搴旀寜 workerSessionId / workerName 鍙嶆煡宸ュ崟锛? * 鑰屼笉鏄樉绀烘垚銆屼富鎺с€嶃€傜敤娉曪細node test/owner-annotation.mjs
 */
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + (e?.message ?? e)) }
}

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'poor-agent-owner-'))
const storeDir = path.join(root, 'poor-agent')
await fsp.mkdir(storeDir, { recursive: true })
const now = new Date().toISOString()

await fsp.writeFile(path.join(storeDir, 'tickets.json'), JSON.stringify({
  version: 1,
  routerSessionId: 'sess-r7',
  routerUpdatedAt: now,
  tickets: [{
    id: 'T-wk9', title: 'worker nine ticket', brief: 'p', status: 'running', stage: 'working', stageGroup: 'working',
    summary: '', cwd: null, workerName: 'w9', workerSessionId: 'sess-w9', routerSessionId: 'sess-r7',
    attempts: 1, createdAt: now, updatedAt: now, closedAt: null, reports: [],
  }],
}, null, 2), 'utf8')

await fsp.writeFile(path.join(storeDir, 'pending-ops.json'), JSON.stringify([{
  id: 'O-a1', at: now, kind: 'overwrite', tool: 'write',
  agentId: 'sess-unknown', agentName: 'w9', sessionId: 'sess-w9', ticketId: null,
  path: 'x.txt', before: '', after: 'y', detail: '瑕嗙洊 x.txt',
}], null, 2), 'utf8')

await fsp.writeFile(path.join(storeDir, 'approval-history.json'), JSON.stringify({
  version: 1,
  entries: [{
    id: 'H-a1', at: now, kind: 'overwrite', approved: false,
    agentId: 'sess-unknown', agentName: 'w9', ticketId: null,
    workflowId: null, path: 'x.txt', after: 'y', backup: 'y',
  }],
  annotations: { nodes: {}, edges: {} },
}, null, 2), 'utf8')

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

await check('pending op without ticketId is attributed to the worker ticket', async () => {
  const rawState = await callRpc('state', {}); const state = rawState?.value ?? rawState
  const op = (state.pendingOps ?? []).find((item) => item.id === 'O-a1')
  if (!op) throw new Error('pending op missing: ' + JSON.stringify(state.pendingOps))
  if (op.ticketId !== 'T-wk9') throw new Error('ticketId not resolved: ' + String(op.ticketId))
  if (op.ticketTitle !== 'worker nine ticket') throw new Error('ticketTitle missing: ' + String(op.ticketTitle))
  if (op.workflowId !== 'sess-r7') throw new Error('workflowId missing: ' + String(op.workflowId))
})

await check('approval history entry without ticketId is attributed too', async () => {
  const rawBody = await callRpc('approval-history', {}); const body = rawBody?.value ?? rawBody
  const entry = (body.entries ?? []).find((item) => item.id === 'H-a1')
  if (!entry) throw new Error('history entry missing')
  if (entry.ticketId !== 'T-wk9') throw new Error('ticketId not resolved: ' + String(entry.ticketId))
  if (entry.ticketTitle !== 'worker nine ticket') throw new Error('ticketTitle missing: ' + String(entry.ticketTitle))
  if (entry.workflowId !== 'sess-r7') throw new Error('workflowId missing: ' + String(entry.workflowId))
})

for (const line of results) console.log(line)
if (results.some((line) => line.startsWith('FAIL'))) process.exitCode = 1

