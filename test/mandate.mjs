// M4 Mandate 测试：工单授权凭证的创建、续派拦截、撤销与权限变更复核。
import { tmpdir } from 'node:os'
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import * as plugin from '../index.js'

const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + e.message) }
}

const dir = mkdtempSync(path.join(tmpdir(), 'sa-mandate-'))
mkdirSync(dir, { recursive: true })
let preset = 'workspace-write'
let route = null

function makeCtx(role) {
  const tools = new Map()
  const prompts = []
  const ctx = {
    role,
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } },
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
    on() { return () => {} },
    get(name) {
      if (name === 'sessions') return { get: () => ({ id: 'session-router-1' }) }
      if (name === 'permissionPresets') return { current: () => preset, set: (_session, name) => { preset = name }, catalog: () => ({ options: [] }) }
      if (name === 'connection') return { fetch: { register(candidate) { route = candidate; return () => {} } } }
      if (name === 'agents') return { get: () => undefined }
      return undefined
    },
    subagents: {
      async startActivation() { return { childId: 'session-worker-1', name: 'worker-t1' } },
      async sendMessage() { return 'msg-1' },
      async interrupt() { return true },
    },
    logger: { warn() {} },
  }
  return { ctx, tools, prompts }
}

const router = makeCtx('router')
await plugin.apply(router.ctx, { role: 'router', storeDir: dir, wakeMergeMs: 20 })
const host = makeCtx('host')
await plugin.apply(host.ctx, { role: 'host', storeDir: dir })
const create = router.tools.get('ticket_create')
const send = router.tools.get('ticket_send')
let ticketId = ''

async function rpc(method, payload) {
  const envelope = {
    type: 'client-request',
    rpcId: 'rpc-' + Math.random().toString(36).slice(2, 6),
    method: 'dsh-poor-agent/state',
    payload: { method, payload },
  }
  const response = await route.fetch(new Request('http://localhost/api/dsh-poor-agent/state', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(envelope),
  }))
  const body = await response.json()
  return body.result
}

const readState = () => JSON.parse(readFileSync(path.join(dir, 'tickets.json'), 'utf8'))

await check('ticket_create records inferred mandate', async () => {
  const out = await create.execute({ title: 'mandate probe', brief: 'do it' }, { agent: { id: 'session-router-1' } })
  ticketId = /已创建 (T-[0-9a-z]+)/.exec(out.message)?.[1]
  if (!ticketId) throw new Error('no ticket id: ' + out.message)
  const state = readState()
  const mandate = (state.mandates || []).find((item) => item.ticketId === ticketId)
  if (!mandate) throw new Error('mandate missing')
  if (mandate.strength !== 'inferred') throw new Error('strength=' + mandate.strength)
  if (mandate.basis !== 'user') throw new Error('basis=' + mandate.basis)
  if (mandate.policyVersion !== 'workspace-write') throw new Error('policy=' + mandate.policyVersion)
})

await check('ticket_send allowed while mandate active', async () => {
  const out = await send.execute({ ticket_id: ticketId, message: 'continue' }, { agent: { id: 'session-router-1' } })
  if (!out.message.includes('已投递')) throw new Error(out.message)
})

await check('policy change requires review', async () => {
  preset = 'danger-full-access'
  let failed = false
  try {
    await send.execute({ ticket_id: ticketId, message: 'continue again' }, { agent: { id: 'session-router-1' } })
  } catch (error) {
    failed = true
    if (!String(error.message).includes('复核')) throw new Error(error.message)
  }
  if (!failed) throw new Error('send should be rejected after policy change')
  const ticket = readState().tickets.find((item) => item.id === ticketId)
  if (!ticket.needsReview) throw new Error('needsReview not set')
})

await check('mandate-refresh clears review and updates policy', async () => {
  const result = await rpc('mandate-refresh', { ticketId })
  if (!result.ok) throw new Error(JSON.stringify(result))
  if (!result.value.refreshed) throw new Error('not refreshed')
  const ticket = result.value.tickets.find((item) => item.id === ticketId)
  if (ticket.mandate.needsReview) throw new Error('still needs review')
  if (ticket.mandate.policyVersion !== 'danger-full-access') throw new Error('policy=' + ticket.mandate.policyVersion)
  const out = await send.execute({ ticket_id: ticketId, message: 'now allowed' }, { agent: { id: 'session-router-1' } })
  if (!out.message.includes('已投递')) throw new Error(out.message)
})

await check('revoked mandate blocks send and retry', async () => {
  const result = await rpc('mandate-revoke', { ticketId })
  if (!result.ok) throw new Error(JSON.stringify(result))
  if (!result.value.revoked) throw new Error('not revoked')
  let blocked = false
  try {
    await send.execute({ ticket_id: ticketId, message: 'should fail' }, { agent: { id: 'session-router-1' } })
  } catch (error) {
    blocked = true
    if (!String(error.message).includes('撤销')) throw new Error(error.message)
  }
  if (!blocked) throw new Error('send should be blocked after revoke')
  const ticket = readState().tickets.find((item) => item.id === ticketId)
  ticket.status = 'failed'
  ticket.stageGroup = 'ended'
  const fs = await import('node:fs')
  fs.writeFileSync(path.join(dir, 'tickets.json'), JSON.stringify(readState(), null, 2), 'utf8')
  let retryBlocked = false
  try {
    await router.tools.get('ticket_retry').execute({ ticket_id: ticketId }, { agent: { id: 'session-router-1' } })
  } catch (error) {
    retryBlocked = true
    if (!String(error.message).includes('撤销')) throw new Error(error.message)
  }
  if (!retryBlocked) throw new Error('retry should be blocked after revoke')
})

await check('legacy ticket (no mandate) can be revoked from front desk', async () => {
  const fs = await import('node:fs')
  const state = readState()
  state.tickets.push({
    id: 'T-legacy1',
    title: 'legacy',
    brief: 'legacy ticket created before M4',
    status: 'done',
    stage: 'closed',
    stageGroup: 'ended',
    routerSessionId: 'session-router-1',
    workerSessionId: 'session-worker-legacy',
    reports: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
  fs.writeFileSync(path.join(dir, 'tickets.json'), JSON.stringify(state, null, 2), 'utf8')
  const result = await rpc('mandate-revoke', { ticketId: 'T-legacy1' })
  if (!result.ok) throw new Error(JSON.stringify(result))
  if (!result.value.revoked) throw new Error('not revoked')
  const ticket = result.value.tickets.find((item) => item.id === 'T-legacy1')
  if (!ticket.mandate || !ticket.mandate.revokedAt) throw new Error('legacy mandate not recorded')
})
await check('router preset change marks open tickets for review', async () => {
  const out = await create.execute({ title: 'review probe', brief: 'only done after review' }, { agent: { id: 'session-router-1' } })
  const id = /已创建 (T-[0-9a-z]+)/.exec(out.message)?.[1]
  if (!id) throw new Error(out.message)
  const result = await rpc('set-preset', { sessionId: 'session-router-1', preset: 'read-only' })
  if (!result.ok) throw new Error(JSON.stringify(result))
  const ticket = result.value.tickets.find((item) => item.id === id)
  if (!ticket.needsReview) throw new Error('needsReview not set after preset change')
  const payloadTicket = result.value.tickets.find((item) => item.id === id)
  if (payloadTicket.mandate?.needsReview !== true) throw new Error('payload mandate.needsReview missing')
  let blocked = false
  try {
    await send.execute({ ticket_id: id, message: 'should be blocked' }, { agent: { id: 'session-router-1' } })
  } catch (error) {
    blocked = true
    if (!String(error.message).includes('复核')) throw new Error(error.message)
  }
  if (!blocked) throw new Error('send should be blocked after preset change')
})
for (const line of results) console.log(line)
if (results.some((line) => line.startsWith('FAIL'))) process.exit(1)
