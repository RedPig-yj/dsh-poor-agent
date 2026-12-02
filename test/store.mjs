// M3 存储测试：SQLite 为真相源，tickets.json 为只读导出；外部改导出会重新导入。
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import * as plugin from '../index.js'

const results = []
async function check(name, fn) {
  try { await fn(); results.push('ok: ' + name) } catch (e) { results.push('FAIL: ' + name + ' -> ' + e.message) }
}

const makeCtx = () => ({
  tools: { register() { return () => {} } },
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
  on() { return () => {} },
  get() { return undefined },
  subagents: { async startActivation() { return {} }, async sendMessage() { return true }, async interrupt() { return true } },
})

function ticket(id, extra = {}) {
  return {
    id, title: id, brief: 'probe', status: 'running', stage: 'working', summary: '', cwd: null,
    workerName: 'worker', workerSessionId: 'session-w-' + id, routerSessionId: 'session-router-1',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), closedAt: null, reports: [],
    ...extra,
  }
}

await check('imports tickets.json, writes state.db, journal grows', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sa-store-'))
  writeFileSync(path.join(dir, 'tickets.json'), JSON.stringify({ version: 1, tickets: [ticket('T-s1')] }, null, 2), 'utf8')
  const ctx = makeCtx()
  await plugin.apply(ctx, { role: 'worker', storeDir: dir })
  const map = new Map()
  ctx.tools.register = (def) => { map.set(def.name, def); return () => {} }
  await plugin.apply(ctx, { role: 'worker', storeDir: dir })
  await map.get('ticket_report').execute({ ticket_id: 'T-s1', status: 'progress', summary: 'working' }, { agent: { id: 'session-w-T-s1' } })
  if (!existsSync(path.join(dir, 'state.db'))) throw new Error('state.db missing')
  const db = new DatabaseSync(path.join(dir, 'state.db'))
  const rows = db.prepare('SELECT kind FROM journal ORDER BY id').all()
  if (!rows.some((row) => row.kind === 'save')) throw new Error('no save journal rows: ' + JSON.stringify(rows))
  const exported = JSON.parse(readFileSync(path.join(dir, 'tickets.json'), 'utf8'))
  if (exported.tickets[0].status !== 'progress') throw new Error('export not updated: ' + JSON.stringify(exported.tickets[0]))
  db.close()
})

await check('external edit of tickets.json is re-imported', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sa-store-re-'))
  writeFileSync(path.join(dir, 'tickets.json'), JSON.stringify({ version: 1, tickets: [ticket('T-a')] }, null, 2), 'utf8')
  const map = new Map()
  const ctx = makeCtx()
  ctx.tools.register = (def) => { map.set(def.name, def); return () => {} }
  await plugin.apply(ctx, { role: 'worker', storeDir: dir })
  await map.get('ticket_report').execute({ ticket_id: 'T-a', status: 'progress', summary: 'x' }, { agent: { id: 'session-w-T-a' } })
  // 外部写入：加一条工单
  writeFileSync(path.join(dir, 'tickets.json'), JSON.stringify({ version: 1, tickets: [ticket('T-a', { status: 'running' }), ticket('T-b')] }, null, 2), 'utf8')
  await map.get('ticket_list')?.execute?.({}, { agent: { id: 'session-router-1' } })
  // ticket_list 只在 router 角色注册；用 worker 的 ticket_report 触发 load 后观察异常即可：
  let failed = false
  try {
    await map.get('ticket_report').execute({ ticket_id: 'T-b', status: 'progress', summary: 'y' }, { agent: { id: 'session-w-T-b' } })
  } catch (e) {
    failed = true
  }
  if (failed) throw new Error('re-import failed: report on T-b threw')
  const exported = JSON.parse(readFileSync(path.join(dir, 'tickets.json'), 'utf8'))
  if (exported.tickets.length !== 2) throw new Error('tickets=' + exported.tickets.length)
})

for (const line of results) console.log(line)
if (results.some((line) => line.startsWith('FAIL'))) process.exit(1)
