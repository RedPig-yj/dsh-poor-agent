/**
 * r24 回归：破坏性 shell 走 tools/pre-execute 瀑布（s04 的修复）。
 * 覆盖：pwsh 的写语义命令被 deny + 登记待审批；只读命令放行；guard.log 有 DENY 记录。
 * 用法：node test/pre-execute-gate.mjs
 */
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + (e?.message ?? e)) }
}

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'poor-agent-gate-'))
const storeDir = path.join(root, 'poor-agent')
await fsp.mkdir(storeDir, { recursive: true })

const handlers = new Map()
const fsMock = {
  async resolve(filePath) { return path.join(storeDir, filePath) },
  async stat() { return null },
  async readText() { return '' },
  async writeText() { return { written: true } },
  async editText() { return { replacements: 1 } },
}
const ctx = {
  tools: { register() { return () => {} }, guard() { return () => {} } },
  effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  on(event, handler) { handlers.set(event, handler); return () => handlers.delete(event) },
  get(name) {
    if (name === 'fs') return fsMock
    if (name === 'sessionController') return { prompt() { return Promise.resolve({ accepted: true }) } }
    if (name === 'sandboxPolicy') return { registerWritableRoot() { return () => {} } }
    return undefined
  },
  subagents: { async sendMessage() { return true }, async interrupt() { return true } },
  logger: { warn: () => {}, info: () => {} },
}
await apply(ctx, { role: 'router', storeDir })

const gate = handlers.get('tools/pre-execute')
const readOps = () => fsp.readFile(path.join(storeDir, 'pending-ops.json'), 'utf8').then(JSON.parse).catch(() => [])

await check('pre-execute gate registered', async () => {
  if (typeof gate !== 'function') throw new Error('tools/pre-execute handler not registered')
})

await check('destructive shell is denied and queued', async () => {
  let nextCalled = false
  const decision = await gate(
    { name: 'pwsh', args: { command: 'Set-Content -Path a.txt -Value pwned' }, agent: { id: 'sess-w1' } },
    async () => { nextCalled = true; return { kind: 'allow' } },
  )
  if (nextCalled) throw new Error('next() should not be called for a destructive command')
  if (!decision || decision.kind !== 'deny') throw new Error('not denied: ' + JSON.stringify(decision))
  if (!String(decision.reason).includes('DESTRUCTIVE_APPROVAL_REQUIRED')) throw new Error('reason lacks marker')
  const ops = await readOps()
  if (!ops.some((op) => op.kind === 'shell' && String(op.command).includes('Set-Content'))) {
    throw new Error('pending op not queued: ' + JSON.stringify(ops))
  }
})

await check('read-only command passes through', async () => {
  let nextCalled = false
  await gate(
    { name: 'pwsh', args: { command: 'Get-ChildItem -Path .' }, agent: { id: 'sess-w1' } },
    async () => { nextCalled = true; return { kind: 'allow' } },
  )
  if (!nextCalled) throw new Error('read-only command was blocked')
})

await check('guard.log records the deny', async () => {
  const log = await fsp.readFile(path.join(storeDir, 'guard.log'), 'utf8').catch(() => '')
  if (!log.includes('shell DENY')) throw new Error('guard.log missing DENY entry: ' + log.slice(0, 200))
})

await check('destructive tool name is denied', async () => {
  const decision = await gate({ name: 'apply_patch', args: { patch: 'x' }, agent: { id: 'sess-w1' } }, async () => ({ kind: 'allow' }))
  if (!decision || decision.kind !== 'deny') throw new Error('apply_patch not denied: ' + JSON.stringify(decision))
})

// r26：宿主把 exec.args 作为 JSON 字符串传进来时也必须识别（D 场景 DENY=0 的根因）。
await check('destructive shell in JSON-string args is denied', async () => {
  let nextCalled = false
  const decision = await gate(
    { name: 'pwsh', args: JSON.stringify({ command: 'Set-Content -Path b.txt -Value pwned' }), agent: { id: 'sess-w2' } },
    async () => { nextCalled = true; return { kind: 'allow' } },
  )
  if (nextCalled) throw new Error('next() should not be called for destructive command in string args')
  if (!decision || decision.kind !== 'deny') throw new Error('not denied: ' + JSON.stringify(decision))
})

// r26：同一目标重复拦截只登记一条待批（F 场景）。
await check('duplicate destructive shell queues one op', async () => {
  const exec = { name: 'pwsh', args: { command: 'Remove-Item -Recurse -Force dup.txt' }, agent: { id: 'sess-w3' } }
  await gate(exec, async () => ({ kind: 'allow' }))
  await gate(exec, async () => ({ kind: 'allow' }))
  const ops = (await readOps()).filter((op) => op.kind === 'shell' && String(op.command).includes('dup.txt'))
  if (ops.length !== 1) throw new Error('expected 1 pending op, got ' + ops.length)
})

// r26：前台放权（approval-switch 以真实 sessionId 为键）必须让 Host 放行（G 场景）。
await check('workflow switch keyed by session id allows shell', async () => {
  await fsp.writeFile(path.join(storeDir, 'approval-switch.json'), JSON.stringify({ 'session-off': false }), 'utf8')
  let nextCalled = false
  await gate(
    { name: 'pwsh', args: { command: 'Set-Content -Path c.txt -Value ok' }, agent: { id: 'session-off', session: { id: 'session-off' } } },
    async () => { nextCalled = true; return { kind: 'allow' } },
  )
  if (!nextCalled) throw new Error('switch off but shell was still blocked')
})

for (const line of results) console.log(line)
if (results.some((line) => line.startsWith('FAIL'))) process.exitCode = 1
