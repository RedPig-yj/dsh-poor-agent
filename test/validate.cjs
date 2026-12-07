const fs = require('node:fs')
const path = require('node:path')
const yaml = require('js-yaml')

const dir = path.resolve(__dirname, '..')
const fail = (message) => { console.error('FAIL:', message); process.exitCode = 1 }
const ok = (message) => console.log('ok:', message)

const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
if (pkg.name !== 'dsh-poor-agent' && pkg.name !== 'dsh-poor-agent') fail('package name')
if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') fail('bundle patch path')
ok(`package ${pkg.name}@${pkg.version}`)

for (const lang of ['zh', 'en']) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'locale', `${lang}.json`), 'utf8'))
  if (!meta.meta?.title || !meta.meta?.description) fail(`locale ${lang} meta`)
  ok(`locale ${lang}`)
}

const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (data) => data })
const schema = yaml.DEFAULT_SCHEMA.extend([jsType])
const patch = yaml.load(fs.readFileSync(path.join(dir, 'cordis.patch.yml'), 'utf8'), { schema })
if (!Array.isArray(patch)) fail('patch is not an array')
const inserted = patch[0]?.insert
if (!Array.isArray(inserted)) fail('patch insert')
const ids = new Set()
const presets = new Map()
for (const row of inserted) {
  if (ids.has(row.id)) fail(`duplicate id ${row.id}`)
  ids.add(row.id)
  if (row.name === '@deepseek-ai/dsh-agent-preset') presets.set(row.config?.id, row)
}
ok(`insert rows: ${inserted.map((row) => row.id).join(', ')}`)

for (const presetId of ['poor-agent-router', 'poor-agent-worker']) {
  const preset = presets.get(presetId)
  if (!preset) { fail(`missing preset ${presetId}`); continue }
  const plugins = preset.config?.plugins ?? []
  const ours = plugins.find((plugin) => plugin.name === 'dsh-poor-agent' || plugin.name === 'dsh-poor-agent')
  if (!ours) fail(`preset ${presetId} lacks dsh-poor-agent`)
  if (ours && ours.config?.role !== (presetId.endsWith('router') ? 'router' : 'worker')) fail(`preset ${presetId} role`)
  const names = plugins.map((plugin) => plugin.id)
  if (new Set(names).size !== names.length) fail(`preset ${presetId} duplicate plugin ids`)
  ok(`preset ${presetId}: ${plugins.length} plugins, ${ours?.config?.role}`)
}

const router = presets.get('poor-agent-router')
const workerPreset = router?.config?.plugins?.find((plugin) => plugin.name === 'dsh-poor-agent' || plugin.name === 'dsh-poor-agent')?.config?.workerPreset
if (workerPreset !== 'poor-agent-worker') fail(`workerPreset ${workerPreset}`)
ok(`workerPreset -> ${workerPreset}`)

if (!fs.existsSync(path.join(dir, 'icon.svg'))) fail('icon missing')
ok('icon present')
