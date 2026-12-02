/**
 * Host 角色离线自测：确认工作台状态 RPC、权限申请桥与权限切换 RPC 行为正确。
 * 用法：node test/host.mjs
 */
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'super-agent-host-'))
const storeDir = path.join(dir, 'super-agent')
await fsp.mkdir(storeDir, { recursive: true })
await fsp.writeFile(path.join(storeDir, 'tickets.json'), JSON.stringify({
  version: 1,
  routerSessionId: 'sess-router-1',
  routerUpdatedAt: '2026-01-01T00:00:00.000Z',
  tickets: [
    {
      id: 'T-test1',
      title: 'demo',
      status: 'running',
      stage: 'working',
      summary: 'hello',
      workerName: 'worker-t-test1',
      workerSessionId: 'sess-worker-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:01:00.000Z',
      reports: [{ at: '2026-01-01T00:01:00.000Z', status: 'progress', stage: 'working', summary: 'working' }],
    },
  ],
}), 'utf8')

let route = null
const disposers = []
const events = []
const appliedPresets = []
const ctx = {
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
  },
  on(event, handler, options) {
    const registration = { event, handler, options }
    events.push(registration)
    return () => {
      const index = events.indexOf(registration)
      if (index >= 0) events.splice(index, 1)
    }
  },
  get(name) {
    if (name === 'connection') {
      return {
        fetch: {
          register(candidate) {
            route = candidate
            return () => { route = null }
          },
        },
      }
    }
    if (name === 'sessions') {
      return {
        get(id) {
          return id ? { id } : undefined
        },
      }
    }
    if (name === 'permissionPresets') {
      return {
        catalog() {
          return {
            options: [
              { value: 'read-only', name: 'Read only', description: '只读' },
              { value: 'workspace-write', name: 'Workspace write' },
              { value: 'danger-full-access', name: 'Full access' },
            ],
            defaultOptions: ['workspace-write'],
            defaultPreset: 'workspace-write',
          }
        },
        set(session, preset) {
          appliedPresets.push({ sessionId: session?.id, preset })
        },
        current() {
          return 'workspace-write'
        },
      }
    }
    return undefined
  },
  logger: { warn: (...args) => console.warn('[warn]', ...args), info: () => {} },
}

async function callRpc(method, payload) {
  const request = new Request('http://localhost/api/dsh-poor-agent/state', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'client-request',
      rpcId: `rpc-${Math.random().toString(36).slice(2)}`,
      method: 'dsh-poor-agent/state',
      payload: { method, payload },
    }),
  })
  const response = await route.fetch(request)
  if (!(response instanceof Response)) throw new Error('FAIL: fetch must return Response')
  if (response.status !== 200) throw new Error(`FAIL: status ${response.status}`)
  const data = await response.json()
  if (data.type !== 'server-response' || !data.rpcId) throw new Error('FAIL: rpc envelope')
  return data.result
}

apply(ctx, { role: 'host', storeDir })
if (!route) throw new Error('FAIL: state rpc was not registered')
if (route.path !== '/api/dsh-poor-agent/state') throw new Error(`FAIL: unexpected path ${route.path}`)
if (!Array.isArray(route.methods) || !route.methods.includes('POST')) throw new Error('FAIL: methods must include POST')

const stateResult = await callRpc('state', {})
if (!stateResult || stateResult.ok !== true) throw new Error('FAIL: ok !== true')
const value = stateResult.value
if (value.routerSessionId !== 'sess-router-1') throw new Error('FAIL: routerSessionId')
if (!Array.isArray(value.tickets) || value.tickets.length !== 1) throw new Error('FAIL: tickets')
const [ticket] = value.tickets
if (ticket.id !== 'T-test1' || ticket.status !== 'running' || ticket.workerSessionId !== 'sess-worker-1') {
  throw new Error('FAIL: ticket shape')
}
if (!value.maxWorkers || typeof value.updatedAt !== 'string') throw new Error('FAIL: meta')
if (!Array.isArray(value.presets) || value.presets.length !== 3) throw new Error('FAIL: presets')
if (value.routerPreset !== 'workspace-write') throw new Error('FAIL: routerPreset')
if (!Array.isArray(value.pendingApprovals) || value.pendingApprovals.length !== 0) throw new Error('FAIL: pendingApprovals')

// 权限申请桥：Worker 的 approval/request 应进入待批列表，allow 后返回 allowed-once 并记入汇报。
const approvalListener = events.find((item) => item.event === 'approval/request' && item.options && item.options.prepend)
if (!approvalListener) throw new Error('FAIL: approval/request bridge not registered')
const approvalPromise = approvalListener.handler({
  agent: { id: 'sess-worker-1' },
  toolName: 'pwsh',
  callId: 'call-1',
  reason: '需要写文件',
}, () => Promise.resolve('unavailable'))
await new Promise((resolve) => setTimeout(resolve, 30))

const pendingState = (await callRpc('state', {})).value
if (!Array.isArray(pendingState.pendingApprovals) || pendingState.pendingApprovals.length !== 1) {
  throw new Error('FAIL: pending approval not visible')
}
const [approval] = pendingState.pendingApprovals
if (approval.toolName !== 'pwsh' || approval.ticketId !== 'T-test1' || approval.scope !== 'worker') {
  throw new Error('FAIL: approval shape')
}

const answer = await callRpc('approval-answer', { requestId: approval.id, decision: 'allow' })
if (!answer || answer.ok !== true) throw new Error('FAIL: approval-answer')
if (await approvalPromise !== 'allowed-once') throw new Error('FAIL: approval outcome')
await new Promise((resolve) => setTimeout(resolve, 50))

const afterState = (await callRpc('state', {})).value
if (afterState.pendingApprovals.length !== 0) throw new Error('FAIL: approval not cleared')
const report = afterState.tickets[0].reports.find((item) => item.stage === 'approval')
if (!report || report.status !== 'allowed-once') throw new Error('FAIL: approval not recorded in ticket reports')

// 非本系统 agent 的审批请求必须交回默认审批链。
const foreign = await approvalListener.handler({
  agent: { id: 'sess-other' },
  toolName: 'pwsh',
}, () => Promise.resolve('unavailable'))
if (foreign !== 'unavailable') throw new Error('FAIL: foreign approval should fall through to next()')

// 权限切换：Worker 会话与默认 Worker 权限。
const setPreset = await callRpc('set-preset', { sessionId: 'sess-worker-1', preset: 'danger-full-access' })
if (!setPreset || setPreset.ok !== true) throw new Error('FAIL: set-preset')
if (!appliedPresets.some((item) => item.sessionId === 'sess-worker-1' && item.preset === 'danger-full-access')) {
  throw new Error('FAIL: permissionPresets.set not called')
}

// 人工删除工单：运行中的工单拒绝删除；已结束的工单可删除。
const blockedDelete = await callRpc('ticket-delete', { ticketId: 'T-test1' })
if (!blockedDelete || blockedDelete.ok !== false) throw new Error('FAIL: running ticket must not be deletable')
if (!String(blockedDelete.error?.message ?? '').includes('仍在运行')) {
  throw new Error('FAIL: running ticket delete error message')
}
const file = path.join(storeDir, 'tickets.json')
const raw = JSON.parse(await fsp.readFile(file, 'utf8'))
raw.tickets[0].status = 'done'
await fsp.writeFile(file, JSON.stringify(raw, null, 2), 'utf8')
const deleted = await callRpc('ticket-delete', { ticketId: 'T-test1' })
if (!deleted || deleted.ok !== true) throw new Error('FAIL: ticket-delete')
if (deleted.value.removed !== true) throw new Error('FAIL: ticket-delete removed flag')
if (deleted.value.tickets.some((item) => item.id === 'T-test1')) throw new Error('FAIL: ticket not removed')

// 重命名工作流：写入 sessions[id].title 并出现在 payload。
const renamed = await callRpc('rename-workflow', { sessionId: 'sess-router-1', title: '  重构前台  ' })
if (!renamed || renamed.ok !== true) throw new Error('FAIL: rename-workflow')
const renamedRow = (renamed.value.sessions || []).find((item) => item.sessionId === 'sess-router-1')
if (!renamedRow || renamedRow.title !== '重构前台') throw new Error('FAIL: rename-workflow title')
const emptyRename = await callRpc('rename-workflow', { sessionId: 'sess-router-1', title: '   ' })
if (!emptyRename || emptyRename.ok !== false) throw new Error('FAIL: empty title must be rejected')

// 删除工作流：移除 sessions 记录与它的工单。
const wfDelete = await callRpc('workflow-delete', { sessionId: 'sess-router-1' })
if (!wfDelete || wfDelete.ok !== true) throw new Error('FAIL: workflow-delete')
if ((wfDelete.value.sessions || []).some((item) => item.sessionId === 'sess-router-1')) {
  throw new Error('FAIL: workflow still listed after delete')
}
const missingWf = await callRpc('workflow-delete', { sessionId: 'sess-router-1' })
if (!missingWf || missingWf.ok !== false) throw new Error('FAIL: deleting missing workflow must fail')

console.log('ok: host state rpc registered at', route.path)
console.log('ok: payload', JSON.stringify({ routerSessionId: value.routerSessionId, tickets: value.tickets.length, maxWorkers: value.maxWorkers }))
console.log('ok: approval bridge', JSON.stringify({ id: approval.id, tool: approval.toolName, outcome: 'allowed-once' }))
console.log('ok: presets', JSON.stringify({ applied: appliedPresets }))
console.log('ok: ticket-delete', JSON.stringify({ guarded: blockedDelete.error?.message, removed: deleted.value.removed }))
while (disposers.length > 0) disposers.pop()()
await fsp.rm(dir, { recursive: true, force: true })
