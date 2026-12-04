// M1 事件驱动唤醒测试：Worker 汇报 / 会话结束 → 往 Router 会话注入 [worker_report] 卡片。
// 不依赖真实 DSH：用 fake ctx + sessionController.prompt 探针。
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import * as plugin from '../index.js'

const storeDir = mkdtempSync(path.join(tmpdir(), 'sa-wake-'))
mkdirSync(storeDir, { recursive: true })
const ticketId = 'T-waketest'
const workerSessionId = 'session-worker-1'
const routerSessionId = 'session-router-1'

function seed() {
  writeFileSync(path.join(storeDir, 'tickets.json'), JSON.stringify({
    version: 1,
    tickets: [{
      id: ticketId,
      title: 'wake probe',
      brief: 'probe',
      status: 'running',
      stage: 'working',
      summary: '',
      cwd: null,
      workerName: 'worker',
      workerSessionId,
      routerSessionId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      closedAt: null,
      reports: [],
    }],
  }, null, 2), 'utf8')
}

function makeCtx(role) {
  const tools = new Map()
  const prompts = []
  const signals = []
  const handlers = new Map()
  const disposers = []
  const sessionController = {
    prompt(request, signal) {
      prompts.push(request)
      signals.push(signal)
      return Promise.resolve({ accepted: true })
    },
  }
  const ctx = {
    role,
    tools: {
      register(def) {
        tools.set(def.name, def)
        return () => tools.delete(def.name)
      },
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => { if (typeof dispose === 'function') dispose() }
    },
    on(event, handler) {
      handlers.set(event, handler)
      return () => handlers.delete(event)
    },
    get(name) {
      if (name === 'sessionController') return sessionController
      return undefined
    },
    subagents: {
      async startActivation() { return { childId: workerSessionId, name: 'worker' } },
      async sendMessage() { return true },
      async interrupt() { return true },
    },
  }
  return { ctx, tools, prompts, signals, handlers, disposers }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (predicate, timeoutMs = 6000) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true
    await sleep(100)
  }
  return false
}
const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + e.message) }
}

// ---- Worker 汇报 → 唤醒 ----
seed()
const worker = makeCtx('worker')
await plugin.apply(worker.ctx, { role: 'worker', storeDir, wakeMergeMs: 20 })
// v2.1.7：唤醒卡落在 effects.json，只有 Router/Host 角色的 drain 会投递；这里在同一 ctx 上再挂 router 角色。
await plugin.apply(worker.ctx, { role: 'router', storeDir })
const report = worker.tools.get('ticket_report')

await check('waiting report injects worker_report card', async () => {
  await report.execute({ ticket_id: ticketId, status: 'waiting', summary: 'need user input', stage: 'waiting-for-user' }, { agent: { id: workerSessionId } })
  await waitFor(() => worker.prompts.length >= 1)
  if (worker.prompts.length !== 1) throw new Error('prompts=' + worker.prompts.length)
  const req = worker.prompts[0]
  if (req.sessionId !== routerSessionId) throw new Error('sessionId=' + req.sessionId)
  if (req.mode !== 'queue') throw new Error('mode=' + req.mode)
  const text = req.content.map((part) => part.text ?? '').join('')
  if (!text.includes('[worker_report]')) throw new Error('missing header: ' + text)
  if (!text.includes('status=waiting')) throw new Error('missing status: ' + text)
  if (!text.includes('ticket_send')) throw new Error('missing next step: ' + text)
  if (!(worker.signals[0] instanceof AbortSignal)) throw new Error('prompt signal missing (rc.5 bug)')
})

await check('same status twice only wakes once', async () => {
  await report.execute({ ticket_id: ticketId, status: 'waiting', summary: 'still waiting' }, { agent: { id: workerSessionId } })
  await sleep(2500)
  if (worker.prompts.length !== 1) throw new Error('duplicate wake: ' + worker.prompts.length)
})

await check('ready report wakes again', async () => {
  await report.execute({ ticket_id: ticketId, status: 'ready', summary: 'all done', stage: 'done' }, { agent: { id: workerSessionId } })
  await waitFor(() => worker.prompts.length >= 2)
  if (worker.prompts.length !== 2) throw new Error('prompts=' + worker.prompts.length)
  const text = worker.prompts[1].content.map((part) => part.text ?? '').join('')
  if (!text.includes('status=ready')) throw new Error(text)
})

await check('progress does not wake', async () => {
  await report.execute({ ticket_id: ticketId, status: 'progress', summary: 'midway', stage: 'implement' }, { agent: { id: workerSessionId } })
  await sleep(2500)
  if (worker.prompts.length !== 2) throw new Error('progress should not wake: ' + worker.prompts.length)
})

// ---- 会话结束 → 唤醒 ----
seed()
// 停掉上一段 worker ctx 上的 drain 定时器，避免它抢走本段的唤醒卡。
for (const dispose of worker.disposers) {
  try { dispose() } catch { /* ignore */ }
}
const router = makeCtx('router')
await plugin.apply(router.ctx, { role: 'router', storeDir, wakeMergeMs: 20 })
await check('subagent/end archives and wakes router', async () => {
  const handler = router.handlers.get('subagent/end')
  if (typeof handler !== 'function') throw new Error('no subagent/end handler')
  handler({ id: workerSessionId, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'finished work' }] })
  await waitFor(() => router.prompts.length >= 1)
  if (router.prompts.length !== 1) throw new Error('prompts=' + router.prompts.length)
  const tip = router.prompts[0]
  if (tip.sessionId !== routerSessionId) throw new Error('sessionId=' + tip.sessionId)
  const text = tip.content.map((part) => part.text ?? '').join('')
  if (!text.includes('status=done')) throw new Error(text)
})

// ---- agents.followup 降级通道 ----
{
  const seeded = mkdtempSync(path.join(tmpdir(), 'sa-wake-agents-'))
  writeFileSync(path.join(seeded, 'tickets.json'), JSON.stringify({
    version: 1,
    tickets: [{
      id: 'T-followup', title: 'followup probe', brief: 'probe', status: 'running', stage: 'working',
      summary: '', cwd: null, workerName: 'worker', workerSessionId: 'session-w2',
      routerSessionId: 'session-router-2', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      closedAt: null, reports: [],
    }],
  }, null, 2), 'utf8')
  const tools = new Map()
  const followed = []
  const ctx = {
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } },
    effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
    on() { return () => {} },
    get(name) {
      if (name === 'agents') return { get: (id) => (id === 'session-router-2' ? { followup: (msg) => { followed.push(msg); return Promise.resolve() } } : undefined) }
      return undefined
    },
    subagents: { async startActivation() { return {} }, async sendMessage() { return true }, async interrupt() { return true } },
  }
  await plugin.apply(ctx, { role: 'worker', storeDir: seeded, wakeMergeMs: 20 })
  // drain 只有 Router/Host 角色会跑：这里再挂一个 router 实例消费队列。
  await plugin.apply(ctx, { role: 'router', storeDir: seeded })
  await tools.get('ticket_report').execute({ ticket_id: 'T-followup', status: 'ready', summary: 'done' }, { agent: { id: 'session-w2' } })
  await waitFor(() => followed.length >= 1)
  if (followed.length !== 1) results.push('FAIL: agents.followup fallback -> ' + followed.length)
  else if (!String(followed[0].content?.[0]?.text ?? '').includes('[worker_report]')) results.push('FAIL: agents.followup content')
  else results.push('ok: agents.followup fallback')
}

// ---- sessionController.prompt 抛错（rc.5 throwIfAborted 回归）→ 降级 followup ----
{
  const seeded = mkdtempSync(path.join(tmpdir(), 'sa-wake-throw-'))
  writeFileSync(path.join(seeded, 'tickets.json'), JSON.stringify({
    version: 1,
    tickets: [{
      id: 'T-throw', title: 'throw probe', brief: 'probe', status: 'running', stage: 'working',
      summary: '', cwd: null, workerName: 'worker', workerSessionId: 'session-w3',
      routerSessionId: 'session-router-3', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      closedAt: null, reports: [],
    }],
  }, null, 2), 'utf8')
  const tools = new Map()
  const followed = []
  const ctx = {
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } },
    effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
    on() { return () => {} },
    get(name) {
      if (name === 'sessionController') return { prompt() { throw new Error("Cannot read properties of undefined (reading 'throwIfAborted')") } }
      if (name === 'agents') return { get: (id) => (id === 'session-router-3' ? { followup: (msg) => { followed.push(msg); return Promise.resolve() } } : undefined) }
      return undefined
    },
    subagents: { async startActivation() { return {} }, async sendMessage() { return true }, async interrupt() { return true } },
  }
  await plugin.apply(ctx, { role: 'worker', storeDir: seeded, wakeMergeMs: 20 })
  await plugin.apply(ctx, { role: 'router', storeDir: seeded })
  await tools.get('ticket_report').execute({ ticket_id: 'T-throw', status: 'ready', summary: 'done' }, { agent: { id: 'session-w3' } })
  await waitFor(() => followed.length >= 1)
  if (followed.length !== 1) results.push('FAIL: prompt throw falls back to followup -> ' + followed.length)
  else if (!String(followed[0].content?.[0]?.text ?? '').includes('[worker_report]')) results.push('FAIL: fallback followup content')
  else results.push('ok: prompt throw falls back to followup')
}

for (const line of results) console.log(line)
if (results.some((line) => line.startsWith('FAIL'))) process.exit(1)
