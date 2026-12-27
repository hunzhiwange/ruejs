import { expect, it } from 'vitest'
import { evaluateComponent, mountCompiledFixture } from './compiled-component-test-utils'
import {
  compilerCapabilities,
  createMountedCompiledTestComponent,
} from './compiler-capability-test-runtime'

it('U23 shares a counted default across direct and shorthand reads', () => {
  const view = mountCompiledFixture(
    `
    export let calls = 0
    export function View({ value: item = ++calls }) {
      return <p>{item}:{({ item }).item}</p>
    }
  `,
    { host: document.createElement('div') },
  )
  try {
    expect(view.host.textContent).toBe('1:1')
    expect(view.exports.calls).toBe(1)
  } finally {
    view.dispose()
  }
})

it('U24 keeps default objects local to each instance and respects shadowing', () => {
  const { exports: app } = evaluateComponent(`
    export const instances = []
    export function View({ item = {} }) {
      const inner = item => ({ item })
      instances.push(item)
      return <p>{item === ({item}).item && inner(7).item === 7 ? 'yes' : 'no'}</p>
    }
  `)
  const host = document.createElement('div')
  const mounts = [1, 2].map(() => createMountedCompiledTestComponent(app.View, host))
  try {
    expect(host.textContent).toBe('yesyes')
    expect(app.instances).toHaveLength(2)
    expect(app.instances[0]).not.toBe(app.instances[1])
  } finally {
    mounts.forEach(mount => mount.dispose())
  }
})

it('U23 rebinds only on withdrawal or a change to an active earlier parameter', () => {
  const { reactive, component } = compilerCapabilities
  reactive.setReactiveScheduling('sync')
  const { exports: app } = evaluateComponent(`
    export let calls = 0, read, readItem
    function make(seed) { calls++; return { seed } }
    export function View({ seed: first = 1, value: item = make(first), ...rest }) {
      readItem = () => item
      read = () => ({ item, rest })
      return <p>{String(item?.seed ?? item)}:{rest.extra}</p>
    }
  `)
  const props = reactive.signal<Record<string, unknown>>({ value: null })
  const host = document.createElement('div')
  const root = component._$createComponent(app.View, () => props.get())
  root.__rue_compiled_mount(host)
  let runs = 0
  const subscription = reactive.effect(() => {
    app.readItem()
    runs++
  })
  try {
    for (const value of [null, 0, false]) {
      props.set({ value, seed: 2 })
      expect(app.read().item).toBe(value)
      expect(app.calls).toBe(0)
    }
    props.set({ extra: 'a' })
    const initial = app.read().item
    expect(host.textContent).toBe('1:a')
    expect(app.calls).toBe(1)
    const before = runs
    props.set({ value: undefined, extra: 'b' })
    expect(runs).toBe(before)
    expect(app.read().item).toBe(initial)
    expect(app.read().rest).toEqual({ extra: 'b' })
    expect(app.calls).toBe(1)
    props.set({ seed: 3, extra: 'c' })
    expect(runs).toBe(before + 1)
    expect(host.textContent).toBe('3:c')
    expect(app.calls).toBe(2)
    const explicit = { seed: 8 }
    props.set({ seed: 4, value: explicit })
    expect(app.read().item).toBe(explicit)
    expect(app.calls).toBe(2)
    props.set({ seed: 4 })
    expect(app.read().item.seed).toBe(4)
    expect(app.calls).toBe(3)
  } finally {
    subscription.dispose()
    root.dispose()
    props.dispose()
  }
})

it('U23 initializes aliases of one input in parameter order before setup', () => {
  const view = mountCompiledFixture(
    `
    export const calls = []
    function make(name) { calls.push(name); return name }
    export function View({ value: first = make('a'), value: second = make('b') }) {
      calls.push('setup')
      return <p>{second}:{first}</p>
    }
  `,
    { host: document.createElement('div') },
  )
  try {
    expect(view.host.textContent).toBe('b:a')
    expect(view.exports.calls).toEqual(['a', 'b', 'setup'])
  } finally {
    view.dispose()
  }
})
