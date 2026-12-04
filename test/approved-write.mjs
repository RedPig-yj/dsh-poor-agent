// 批准写入回退：ctx.fs.resolve 返回 { targetKey, displayPath }，沙箱拒绝时插件直写。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as plugin from '../index.js'

const dir = mkdtempSync(path.join(tmpdir(), 'sa-aw-'))
mkdirSync(dir, { recursive: true })
const file = path.join(dir, 'note.txt')
writeFileSync(file, 'alpha\nbeta\n', 'utf8')
writeFileSync(path.join(dir, 'destructive-allow.json'), JSON.stringify([
  { kind: 'edit', agentId: 'router-1', path: file, at: Date.now() },
  { kind: 'overwrite', agentId: 'router-1', path: file, at: Date.now() },
]), 'utf8')

const tools = new Map()
const ctx = {
  effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  on() { return () => {} },
  tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {}, effect: () => () => {}, on: () => {} },
  get(name) {
    if (name === 'fs') {
      return {
        resolve: async () => ({ targetKey: file, displayPath: file }),
        stat: async () => ({ type: 'file', version: 'v1' }),
        readText: async () => readFileSync(file, 'utf8'),
        writeText: async () => { throw new Error('file access denied under workspace-write mode') },
        editText: async () => { throw new Error('file access denied under workspace-write mode') },
      }
    }
    if (name === 'sessionController') return { prompt: async () => ({}), cancel: async () => {} }
    if (name === 'agents') return { get: () => undefined, followup: async () => {} }
    if (name === 'sessions') return { get: () => undefined }
    return undefined
  },
  logger: { warn: () => {} },
}
await plugin.apply(ctx, { role: 'router', storeDir: dir })

const edit = tools.get('edit')
const write = tools.get('write')
if (!edit || !write) throw new Error('router tools missing')

const exec = { agent: { id: 'router-1', session: { id: 'session-router-1', header: { cwd: dir } } }, signal: new AbortController().signal }
const edited = await edit.execute({ file_path: file, old_string: 'beta', new_string: 'gamma' }, exec)
if (!String(edited.message ?? '').startsWith('已编辑')) throw new Error('edit message=' + JSON.stringify(edited))
if (!readFileSync(file, 'utf8').includes('gamma')) throw new Error('edit did not apply')
const written = await write.execute({ file_path: file, content: 'rewritten\n' }, exec)
if (!String(written.message ?? '').includes('直写')) throw new Error('write message=' + JSON.stringify(written))
if (readFileSync(file, 'utf8') !== 'rewritten\n') throw new Error('write did not apply')
console.log('ok: approved edit/write fall back to direct write when sandbox denies')
