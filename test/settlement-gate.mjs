// 原生完成提示闸门：Worker 子代理的 settlement 被拦下，其它子代理照常投递。
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as plugin from '../index.js'

class FakeSubagents {
  constructor() { this.calls = [] }
  notifySettlement(activation) { this.calls.push(String(activation?.childId ?? '')) }
  async startActivation() { throw new Error('not used') }
  async sendMessage() {}
  async interrupt() {}
}

const storeDir = mkdtempSync(path.join(tmpdir(), 'sa-gate-'))
const fake = new FakeSubagents()
const tools = new Map()
const ctx = {
  subagents: fake,
  tools: { register: (t) => { tools.set(t.name, t); return () => {} }, guard: () => {}, effect: () => () => {}, on: () => {} },
  effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  on() { return () => {} },
  get() { return undefined },
  logger: { warn: () => {} },
}
plugin.apply(ctx, { role: 'router', storeDir })

fake.notifySettlement({ childId: 'worker-t-1', path: ['router', 'worker-t-1'], accepted: true }, { output: [] })
fake.notifySettlement({ childId: 'session-abc', path: ['router', 'session-abc'], accepted: true }, { output: [] })
fake.notifySettlement({ childId: 'session-xyz', path: ['other'], accepted: true }, { output: [] })

if (JSON.stringify(fake.calls) !== JSON.stringify(['session-abc', 'session-xyz'])) {
  throw new Error('settlement gate calls=' + JSON.stringify(fake.calls))
}
console.log('ok: worker settlement suppressed, other children untouched')
