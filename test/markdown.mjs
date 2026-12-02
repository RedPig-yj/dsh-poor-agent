import fs from 'node:fs'
import vm from 'node:vm'

const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const start = src.indexOf('const MD_INLINE')
const end = src.indexOf('function groupChat')
if (start < 0 || end < 0) throw new Error('markdown section not found')
const section = src.slice(start, end)

const sandbox = {
  module: { exports: {} },
  children: [],
}
const prelude = [
  'const h = (type, props, ...children) => ({ type, props: props || {}, children })',
  'const useMemo = (fn) => fn()',
  'function fmtTime() { return "" }',
  '',
].join('\n')

vm.runInNewContext(prelude + '\n' + section + '\n;module.exports = { parseMarkdown, renderInline };', sandbox)
const { parseMarkdown, renderInline } = sandbox.module.exports

let failures = 0
const check = (name, condition) => {
  if (!condition) { failures += 1; console.log('FAIL:', name) }
  else console.log('ok:', name)
}
const kinds = (blocks) => blocks.map((block) => block.type + (block.props?.className ? '.' + block.props.className : ''))

const rich = parseMarkdown([
  '## 任务结果',
  '',
  '处理完成，**3 个文件**已更新，详见 `reports/a.md`。',
  '',
  '- 第一步完成',
  '- 第二步完成',
  '',
  '```js',
  'const total = 1 + 2',
  '```',
  '',
  '> 注意：这是引用',
  '',
  '| 项目 | 状态 |',
  '| --- | --- |',
  '| 文档 | 完成 |',
].join('\n'))
check('heading -> sa-h2', kinds(rich).includes('div.sa-h sa-h2'))
check('paragraph -> sa-p', kinds(rich).includes('p.sa-p'))
check('list -> sa-ul', kinds(rich).includes('ul.sa-list'))
check('code fence -> sa-pre', kinds(rich).includes('pre.sa-pre'))
check('quote -> sa-quote', kinds(rich).includes('blockquote.sa-quote'))
check('table -> sa-table', kinds(rich).includes('div.sa-table-wrap') && rich.some((block) => block.children.some((child) => child && child.props && child.props.className === 'sa-table')))
check('inline strong', renderInline('**粗体**', 'k').some((node) => node.type === 'strong'))
check('inline code', renderInline('`x`', 'k').some((node) => node.type === 'code'))

const plain = parseMarkdown('第一行\n第二行\n\n第二段')
check('plain text paragraphs', kinds(plain).filter((kind) => kind === 'p.sa-p').length === 2)
check('plain text keeps lines', plain[0].children.length === 1 && String(plain[0].children[0]).includes('第一行\n第二行'))

const ordered = parseMarkdown('1. 甲\n2. 乙')
check('ordered list -> sa-ol', kinds(ordered).includes('ol.sa-list'))

if (failures > 0) { console.log('FAILED:', failures); process.exit(1) }
console.log('all markdown checks passed')
