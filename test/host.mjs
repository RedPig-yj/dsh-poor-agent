/**
 * Host 角色离线自测：确认工作台状态 RPC、权限申请桥与权限切换 RPC 行为正确。
 * 用法：node test/host.mjs
 */
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'poor-agent-host-'))
const storeDir = path.join(dir, 'poor-agent')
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
const writableRoots = []
const sentMessages = []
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
    if (name === 'sandboxPolicy') {
      return {
        registerWritableRoot(session, root) {
          writableRoots.push({ sessionId: session?.id, root })
          return () => {}
        },
      }
    }
    if (name === 'agents') {
      return {
        get(id) {
          return id ? { id, session: { id } } : undefined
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
    if (name === 'subagents') {
      return {
        namesOf(agent) {
          return { self: agent?.id === 'sess-by-name' ? 'worker-t-test1' : 'someone-else' }
        },
        async sendMessage(sender, targetId, blocks) {
          sentMessages.push({ senderId: sender?.id, targetId, text: blocks?.[0]?.text })
          return 'msg-1'
        },
      }
    }
    return undefined
  },
  logger: { warn: (...args) => console.warn('[warn]', ...args), info: () => {} },
  subagents: {
    async sendMessage(sender, targetId, blocks) {
      sentMessages.push({ senderId: sender?.id, targetId, text: blocks?.[0]?.text })
      return 'msg-1'
    },
  },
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

// 身份兜底：agent.id 与工单记录不一致时，用 subagents.namesOf().self 与 workerName 匹配。
const byName = approvalListener.handler({
  agent: { id: 'sess-by-name' },
  toolName: 'write',
}, () => Promise.resolve('unavailable'))
await new Promise((resolve) => setTimeout(resolve, 30))
const namedState = (await callRpc('state', {})).value
const namedPending = namedState.pendingApprovals.find((item) => item.toolName === 'write')
if (!namedPending || namedPending.ticketId !== 'T-test1') {
  throw new Error('FAIL: approval should match worker by name fallback')
}
await callRpc('approval-answer', { requestId: namedPending.id, decision: 'reject' })
if (await byName !== 'rejected') throw new Error('FAIL: name-matched approval outcome')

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

// 能力申请：Worker 上报 pendingCapability → 前台批准 → 注册可写根、唤醒 Worker、工单恢复 running。
const extraDir = path.join(dir, 'exports')
await fsp.mkdir(extraDir, { recursive: true })
const rawCap = JSON.parse(await fsp.readFile(file, 'utf8'))
rawCap.tickets.push({
  id: 'T-cap1',
  title: 'capability demo',
  status: 'waiting',
  stage: 'capability',
  summary: '能力申请：writable_dir',
  workerName: 'worker-t-cap1',
  workerSessionId: 'sess-worker-cap',
  routerSessionId: 'sess-router-1',
  createdAt: '2026-01-01T00:02:00.000Z',
  updatedAt: '2026-01-01T00:02:00.000Z',
  reports: [],
  pendingCapability: { id: 'C-1', kind: 'writable_dir', target: extraDir, reason: 'need export dir', at: '2026-01-01T00:02:00.000Z' },
})
await fsp.writeFile(file, JSON.stringify(rawCap, null, 2), 'utf8')
const capState = (await callRpc('state', {})).value
const capTicket = capState.tickets.find((item) => item.id === 'T-cap1')
if (!capTicket || !capTicket.pendingCapability) throw new Error('FAIL: pendingCapability not exposed')
const capAnswered = await callRpc('capability-answer', { ticketId: 'T-cap1', decision: 'grant' })
if (!capAnswered || capAnswered.ok !== true) throw new Error('FAIL: capability-answer grant')
const capAfter = capAnswered.value.tickets.find((item) => item.id === 'T-cap1')
if (!capAfter || capAfter.pendingCapability !== null) throw new Error('FAIL: capability not cleared')
if (capAfter.status !== 'running' || capAfter.stage !== 'capability-granted') throw new Error('FAIL: capability ticket state')
if (!writableRoots.some((item) => item.root === extraDir && item.sessionId === 'sess-worker-cap')) {
  throw new Error('FAIL: registerWritableRoot not called for worker session')
}
if (!sentMessages.some((item) => item.targetId === 'sess-worker-cap')) {
  throw new Error('FAIL: worker was not woken after grant')
}
// r34：能力申请裁决必须进审批历史（此前只写 phases.jsonl，前台审计看不到）。
const historyFile = path.join(storeDir, 'approval-history.json')
const historyDoc = JSON.parse(await fsp.readFile(historyFile, 'utf8'))
const capHistory = (historyDoc.entries || []).find((item) => item && item.kind === 'capability' && item.ticketId === 'T-cap1')
if (!capHistory) throw new Error('FAIL: capability decision not recorded in approval-history')
if (capHistory.approved !== true) throw new Error('FAIL: capability history approved flag')
if (capHistory.capabilityTarget !== extraDir) throw new Error('FAIL: capability history target')
if (String(capHistory.note || '') !== '能力申请已批准') throw new Error('FAIL: capability history note')
console.log('ok: capability decision recorded in approval-history')
const capDenied = await callRpc('capability-answer', { ticketId: 'T-cap1', decision: 'grant' })
if (!capDenied || capDenied.ok !== false) throw new Error('FAIL: second answer must fail (no pending request)')
// 收尾：把能力测试工单置为结束，避免影响后面的工作流删除断言。
const rawDone = JSON.parse(await fsp.readFile(file, 'utf8'))
const capDone = rawDone.tickets.find((item) => item.id === 'T-cap1')
if (capDone) { capDone.status = 'done'; capDone.stageGroup = 'ended' }
await fsp.writeFile(file, JSON.stringify(rawDone, null, 2), 'utf8')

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
