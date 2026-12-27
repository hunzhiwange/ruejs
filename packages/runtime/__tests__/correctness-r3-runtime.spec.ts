import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from 'vitest'
import * as rue from '../../rue/src'
import { _$compiledScalarEffect } from '../src/compiler-runtime/scalar-reactivity'
import { mountCompiledFixture } from './compiled-component-test-utils'

beforeEach(() => rue.setReactiveScheduling('sync'))
afterEach(() => rue.setReactiveScheduling('frame'))

function mount(source: string, props = {}) {
  return mountCompiledFixture(source, { host: document.createElement('main'), props })
}

it('evaluates spread props before the overriding JSX attribute exactly once', ({
  onTestFinished,
}) => {
  const order: string[] = []
  const app = mount(
    `
    export const View = p => <button {...p.attrs()} title={p.override()}/>
  `,
    {
      attrs() {
        order.push('spread')
        return { title: 'early', id: 'kept' }
      },
      override() {
        order.push('explicit')
        return 'late'
      },
    },
  )
  onTestFinished(app.dispose)
  expect(order).toEqual(['spread', 'explicit'])
  expect(app.host.querySelector('#kept')!.getAttribute('title')).toBe('late')
})

it('keeps only the explicit click handler when a dynamic spread loses its ref', async ({
  onTestFinished,
}) => {
  const ref = vi.fn()
  const spread = vi.fn()
  const click = vi.fn()
  const app = mount(
    `
    import {ref} from '@rue-js/rue'
    export const enabled = ref(true)
    export const View = p => <button {...(enabled.value ? p.attrs : {})} onClick={p.click}/>
  `,
    { attrs: { ref, onClick: spread }, click },
  )
  onTestFinished(app.dispose)
  const button = app.host.querySelector('button')!
  expect(ref.mock.calls).toEqual([[button]])
  button.click()
  expect(click).toHaveBeenCalledOnce()
  app.exports.enabled.value = false
  await rue.nextTick()
  expect(ref.mock.calls).toEqual([[button], [null]])
  button.click()
  expect(click).toHaveBeenCalledTimes(2)
  expect(spread).not.toHaveBeenCalled()
})

it('preserves static false attributes and normalizes nested class values', ({ onTestFinished }) => {
  const app = mount(
    `
    export const View = p => <div aria-hidden={false} data-ready={false} draggable={false} class={p.classes}/>
  `,
    { classes: ['base', { active: true, hidden: false }] },
  )
  onTestFinished(app.dispose)
  const node = app.host.querySelector('div')!
  expect(['aria-hidden', 'data-ready', 'draggable'].map(key => node.getAttribute(key))).toEqual([
    'false',
    'false',
    'false',
  ])
  expect(node.className).toBe('base active')
})

it('writes zero and false as live input values', ({ onTestFinished }) => {
  const app = mount(
    'export const View = p => <div><input value={p.zero}/><input value={p.flag}/></div>',
    { zero: 0, flag: false },
  )
  onTestFinished(app.dispose)
  expect(Array.from(app.host.querySelectorAll('input'), el => el.value)).toEqual(['0', 'false'])
})

it('refreshes optional child text and keyed length across useState splices', async ({
  onTestFinished,
}) => {
  const app = mount(`
    import {useState} from '@rue-js/rue'
    export let remove
    export function View(){
      const [state] = useState({rows:[{id:1,name:'A'},{id:2,name:'B'}]})
      remove = () => state.rows.splice(0,1)
      return <div><b>{state.rows[0]?.name}</b>{state.rows.map(row=><i key={row.id}>{row.name}</i>)}</div>
    }
  `)
  onTestFinished(app.dispose)
  for (const [first, names] of [
    ['A', 'AB'],
    ['B', 'B'],
    ['', ''],
  ] as const) {
    expect(app.host.querySelector('b')!.textContent).toBe(first)
    expect(Array.from(app.host.querySelectorAll('i'), el => el.textContent)).toEqual([...names])
    if (names) {
      app.exports.remove()
      await rue.nextTick()
    }
  }
})

it('prefers returned cleanup over null for a direct compiled callback ref', () => {
  const cleanup = vi.fn()
  const attach = vi.fn(() => cleanup)
  const app = mount('export const View = p => <input ref={p.attach}/>', { attach })
  const input = app.host.querySelector('input')!
  app.dispose()
  expect(input).toBeInstanceOf(HTMLInputElement)
  expect(attach.mock.calls).toEqual([[input]])
  expect(cleanup).toHaveBeenCalledOnce()
})

it('exposes getter watch in place of watchPath and watchFn', ({ onTestFinished }) => {
  expectTypeOf<Extract<'watchFn' | 'watchPath', keyof typeof rue>>().toBeNever()
  expect(rue).not.toHaveProperty('watchFn')
  expect(rue).not.toHaveProperty('watchPath')
  const source = rue.signal({ n: 1 })
  const derived = rue.computed(() => source.get())
  const seen: unknown[] = []
  const watcher = rue.watch(
    () => derived.getPath('n'),
    next => seen.push(next),
  )
  onTestFinished(() => {
    watcher.dispose()
    derived.dispose()
    source.dispose()
  })
  source.set({ n: 2 })
  expect(seen).toEqual([2])
})

it('tracks only top-level refs at depth one', ({ onTestFinished }) => {
  const top = rue.ref(1)
  const child = rue.ref(2)
  const seen = vi.fn()
  const watcher = rue.watch(() => ({ top, nested: { child } }), seen, { deep: 1 })
  onTestFinished(() => {
    watcher.dispose()
    top.dispose()
    child.dispose()
  })
  child.value++
  expect(seen).not.toHaveBeenCalled()
  top.value++
  expect(seen).toHaveBeenCalledOnce()
})

it('never emits undefined while a watched computed getter fails', ({ onTestFinished }) => {
  const source = rue.ref(1)
  const value = rue.computed(() => {
    if (source.value < 0) throw new Error('invalid')
    return source.value
  })
  const seen = vi.fn()
  const watcher = rue.watch(value, seen)
  onTestFinished(() => {
    watcher.dispose()
    value.dispose()
    source.dispose()
  })
  expect(() => {
    source.value = -1
  }).toThrow('invalid')
  expect(seen).not.toHaveBeenCalled()
  source.value = 2
  expect(seen).toHaveBeenCalledExactlyOnceWith(2, 1, expect.any(Function))
})

it('silences scalar subscribers after public signal disposal', ({ onTestFinished }) => {
  const source = rue.signal(1)
  const seen: number[] = []
  const sub = _$compiledScalarEffect(() => seen.push(source.get()))
  onTestFinished(() => sub.dispose())
  source.set(2)
  source.dispose()
  source.set(3)
  expect(seen).toEqual([1, 2])
})
