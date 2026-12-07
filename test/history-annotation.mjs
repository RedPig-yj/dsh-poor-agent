/**
 * 破坏性记录树注释的 RPC 契约：approval-history-annotate 必须把写回后的
 * annotations 一起返回，客户端才能立刻把注释画到节点/连线上（否则界面上
 * 看起来「注释没生效」）。用法：node test/history-annotation.mjs
 */
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + (e?.message ?? e)) }
}

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'poor-agent-annotation-'))
const storeDir = path.join(root, 'poor-agent')
await fsp.mkdir(storeDir, { recursive: true })
const now = new Date().toISOString()

await fsp.writeFile(path.join(storeDir, 'approval-history.json'), JSON.stringify({
  version: 1,
  entries: [{
    id: 'H-n1', at: now, kind: 'overwrite', approved: true,
    agentId: 'sess-x', agentName: 'x', ticketId: null,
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

await check('annotate reply carries the updated annotations map', async () => {
  const raw = await callRpc('approval-history-annotate', { kind: 'node', key: 'H-n1', text: 'look here' })
  const value = raw?.value ?? raw
  if (!value?.ok) throw new Error('annotate failed: ' + JSON.stringify(raw))
  if (!value.annotations) throw new Error('annotations missing from reply: ' + JSON.stringify(value))
  if (value.annotations.nodes?.['H-n1'] !== 'look here') throw new Error('node note not returned: ' + JSON.stringify(value.annotations))
})

await check('annotations survive the next approval-history read', async () => {
  const raw = await callRpc('approval-history', {})
  const body = raw?.value ?? raw
  if (body.annotations?.nodes?.['H-n1'] !== 'look here') throw new Error('note not persisted: ' + JSON.stringify(body.annotations))
})

await check('empty text clears the note and returns the map without it', async () => {
  const raw = await callRpc('approval-history-annotate', { kind: 'node', key: 'H-n1', text: '' })
  const value = raw?.value ?? raw
  if (value.annotations?.nodes?.['H-n1']) throw new Error('note not cleared: ' + JSON.stringify(value.annotations))
})

for (const line of results) console.log(line)
if (results.some((line) => line.startsWith('FAIL'))) process.exitCode = 1
