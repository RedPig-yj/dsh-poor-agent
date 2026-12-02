/**
 * Client 角色离线自测：在「插槽尚未声明」的时序下加载 client.js，
 * 确认侧栏条目与 main 面板会在插槽出现后通过 inject 登记。
 * 用法：node test/client.mjs
 */
import assert from 'node:assert/strict'

const registrations = []
const locales = []
const effects = []
const pendingInject = []

const fakeReact = {
  createElement: () => null,
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
}

globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      assert.equal(definition.id, 'dsh-poor-agent')
      const module = definition.factory((name) => {
        if (name === 'react') return fakeReact
        throw new Error(`unexpected require: ${name}`)
      })
      assert.ok(Array.isArray(module.inject) && module.inject.includes('slots'))
      const ctx = {
        effect(fn) {
          const dispose = fn()
          if (typeof dispose === 'function') effects.push(dispose)
        },
        locale: {
          register(namespace, dict) {
            locales.push(namespace)
            assert.ok(dict && dict.zh && dict.en)
          },
          bind() {
            return (key) => key
          },
        },
        slots: {
          // 真机上 sidebar.panellist / main 由宿主页面稍后声明：这里先挂起，
          // 等模拟的宿主准备好插槽后再执行回调。
          inject(name, register) {
            pendingInject.push({ name, register })
            return () => {}
          },
          register(meta) {
            registrations.push(meta)
            return () => {}
          },
        },
        get() {
          return undefined
        },
      }
      module.apply(ctx)
    },
  },
}

await import('../client.js')

assert.equal(pendingInject.length, 2, 'expected two slots.inject waits')
assert.deepEqual(pendingInject.map((item) => item.name).sort(), ['main', 'sidebar.panellist'])
assert.deepEqual(registrations, [], 'nothing should register before slots declare')

// 模拟宿主页面创建插槽后逐个触发注入。
for (const item of pendingInject) item.register()

const sidebar = registrations.find((meta) => meta.name === 'sidebar.panellist')
const main = registrations.find((meta) => meta.name === 'main')
assert.ok(sidebar, 'missing sidebar.panellist registration')
assert.ok(main, 'missing main registration')
assert.equal(sidebar.id, 'super-agent')
assert.equal(main.key, 'super-agent')
assert.equal(sidebar.order, 12)
assert.equal(typeof sidebar.label, 'function')
assert.ok(locales.includes('super-agent'), 'locale namespace not registered')
assert.ok(effects.length >= 1, 'effect not registered for cleanup')

console.log('ok: sidebar entry injected ->', JSON.stringify({ id: sidebar.id, order: sidebar.order, label: sidebar.label() }))
console.log('ok: main panel injected ->', JSON.stringify({ name: main.name, key: main.key }))
console.log('ok: locale namespaces ->', JSON.stringify(locales))
