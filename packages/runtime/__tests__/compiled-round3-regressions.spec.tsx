// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import * as rue from '../../rue/src'
import { compileComponent } from './compiled-component-test-utils'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'

const disposers: Array<() => void> = []
afterEach(() => {
  while (disposers.length) disposers.pop()?.()
  document.body.replaceChildren()
  rue.setReactiveScheduling('frame')
})

function mount(source: string, props = {}) {
  rue.setReactiveScheduling('sync')
  const module = { exports: {} as Record<string, any> }
  new Function('require', 'module', 'exports', compileComponent(source))(
    (id: string) => {
      if (id === '@rue-js/rue') return rue
      const capability = resolveCompilerCapability(id)
      if (!capability) throw Error('Unexpected import ' + id)
      return capability
    },
    module,
    module.exports,
  )
  const mounted = createMountedCompiledTestComponent(module.exports.View, document.body, props)
  disposers.push(mounted.dispose)
  return module.exports
}

it('preserves enumerated false and maps native events on descendants', () => {
  const events: string[] = []
  mount(
    `export const View = p => <section draggable={false} onDoubleClick={p.record} onFocus={p.record} onGotPointerCapture={p.record}><input/></section>`,
    { record: (e: Event) => events.push(e.type) },
  )
  expect(document.querySelector('section')!.getAttribute('draggable')).toBe('false')
  const types = ['dblclick', 'focusin', 'gotpointercapture']
  for (const type of types)
    document.querySelector('input')!.dispatchEvent(new Event(type, { bubbles: true }))
  expect(events).toEqual(types)
})

it('reads an accessor once for keyed row text', () => {
  const app = mount(`
    import { ref } from '@rue-js/rue'
    export let reads = 0
    const rows = ref([{ id: 1, get name() { return ++reads } }])
    export const View = () => <ul>{rows.value.map(row => <li key={row.id}>{row.name}</li>)}</ul>
  `)
  expect([document.body.textContent, app.reads]).toEqual(['1', 1])
})

it('patches the same keyed node for leaf writes and row replacement', async () => {
  const app = mount(`
    import { useState } from '@rue-js/rue'
    export let rename, replace
    export function View() {
      const [state] = useState({ rows: [{ id: 1, name: 'first' }] })
      rename = () => { state.rows[0].name = 'second' }
      replace = () => { state.rows[0] = { id: 1, name: 'third' } }
      return <ul>{state.rows.map(row => <li key={row.id}>{row.name}</li>)}</ul>
    }
  `)
  const row = document.querySelector('li')!
  expect(row.textContent).toBe('first')
  app.rename()
  await rue.nextTick()
  expect(row.textContent).toBe('second')
  app.replace()
  await rue.nextTick()
  expect(document.querySelector('li')).toBe(row)
  expect(row.textContent).toBe('third')
})

it('hands the mounted input to the replacement callback', async () => {
  const first = vi.fn()
  const second = vi.fn()
  const app = mount(
    `
    import { ref } from '@rue-js/rue'
    export let change
    export function View(p) {
      const cb = ref(p.first)
      change = () => { cb.value = p.second }
      return <input ref={cb.value}/>
    }
  `,
    { first, second },
  )
  const input = document.querySelector('input')!
  app.change()
  await rue.nextTick()
  expect(first.mock.calls).toEqual([[input], [null]])
  expect(second.mock.calls).toEqual([[input]])
  expect(document.querySelector('input')).toBe(input)
})

it('sets live and reset values for direct compiled input attributes', () => {
  mount(
    `export const View = p => <form><input defaultValue={p.initial}/><input type="checkbox" defaultChecked={p.checked}/><input defaultValue={p.initial} value={p.live}/></form>`,
    { initial: 'reset', checked: true, live: 'controlled' },
  )
  const [text, box, controlled] = document.querySelectorAll('input')
  expect([text.value, box.checked, controlled.value]).toEqual(['reset', true, 'controlled'])
  text.value = 'edited'
  box.checked = false
  text.form!.reset()
  expect([text.value, box.checked, controlled.value]).toEqual(['reset', true, 'reset'])
})

it('watches a path on the public signal returned by compiled code', () => {
  const record = vi.fn()
  mount(
    `
    import { signal, watch } from '@rue-js/rue'
    export function View(p) {
      const state = signal({ name: 'first', other: 1 })
      watch(() => state.getPath(['name']), name => p.record(name))
      return <button onClick={() => { state.setPath('other', 2); state.setPath('name', 'second') }}>edit</button>
    }
  `,
    { record },
  )
  document.querySelector('button')!.click()
  expect(record.mock.calls).toEqual([['second']])
})
