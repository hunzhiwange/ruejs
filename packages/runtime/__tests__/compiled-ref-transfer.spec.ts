// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { _$compiledBindUseRef, shallowRef } from '../src/compiler-runtime/hooks'
import {
  createOwner,
  disposeOwner,
  runWithOwner,
  setReactiveScheduling,
} from '../src/runtime-core/compiled'
import { nextTick } from '../src/runtime-core/reactive.browser'
import { mountCompiledFixture } from './compiled-component-test-utils'

afterEach(() => setReactiveScheduling('frame'))

it('transfers the original input only when the getter returns a different callback', async () => {
  const input = document.createElement('input')
  const events: Array<[string, Element | null]> = []
  const first = (el: Element | null) => events.push(['first', el])
  const second = (el: Element | null) => events.push(['second', el])
  const current = shallowRef(first)
  const owner = createOwner()
  runWithOwner(owner, () => _$compiledBindUseRef(input, () => current.value))
  current.value = second
  await nextTick()
  expect(events.map(([name]) => name)).toEqual(['first', 'first', 'second'])
  expect(events[0][1]).toBe(input)
  expect(events[1][1]).toBeNull()
  expect(events[2][1]).toBe(input)
  current.value = first
  disposeOwner(owner)
  await nextTick()
  expect(events.slice(3)).toEqual([['second', null]])
})

it('runs returned cleanup once and switches object refs without tracking callback reads', async () => {
  const input = document.createElement('input')
  const noise = shallowRef(0)
  const cleanup = vi.fn(() => noise.value)
  const first = vi.fn(() => {
    void noise.value
    return cleanup
  })
  const a = { current: null as Element | null }
  const b = { current: null as Element | null }
  const index = shallowRef(0)
  const targets = [first, first, a, b]
  const read = vi.fn(() => targets[index.value])
  const owner = createOwner()
  runWithOwner(owner, () => _$compiledBindUseRef(input, read))
  noise.value++
  await nextTick()
  expect(read).toHaveBeenCalledTimes(1)
  index.value++
  await nextTick()
  expect(first).toHaveBeenCalledTimes(1)
  expect(cleanup).not.toHaveBeenCalled()
  index.value++
  await nextTick()
  expect(first).toHaveBeenCalledTimes(1)
  expect(cleanup).toHaveBeenCalledTimes(1)
  expect(a.current).toBe(input)
  noise.value++
  await nextTick()
  expect(read).toHaveBeenCalledTimes(3)
  index.value++
  await nextTick()
  expect(a.current).toBeNull()
  expect(b.current).toBe(input)
  disposeOwner(owner)
  expect(b.current).toBeNull()
  expect(cleanup).toHaveBeenCalledTimes(1)
})

it('releases a callback that disposes its owner during the initial bind', async () => {
  const owner = createOwner()
  const cleanup = vi.fn()
  const first = () => {
    disposeOwner(owner)
    return cleanup
  }
  const second = vi.fn(first)
  const current = shallowRef(first)
  runWithOwner(owner, () =>
    _$compiledBindUseRef(document.createElement('input'), () => current.value),
  )
  expect(cleanup).toHaveBeenCalledTimes(1)
  current.value = second
  await nextTick()
  expect(second).not.toHaveBeenCalled()
  expect(cleanup).toHaveBeenCalledTimes(1)
})

it('transfers a compiled child ref prop without replacing the input', async () => {
  const mounted = mountCompiledFixture(
    `
    import {ref} from '@rue-js/rue'
    export const index = ref(0)
    export const events = []
    const first = el => events.push(['first', el])
    const second = el => events.push(['second', el])
    function Box(props) { return <input ref={props.inputRef}/> }
    export function View() { return <Box inputRef={index.value < 2 ? first : second}/> }
  `,
    { host: document.createElement('div') },
  )
  try {
    const { events, index } = mounted.exports
    const input = mounted.host.querySelector('input')
    expect(input).toBeInstanceOf(HTMLInputElement)
    index.value = 1
    await nextTick()
    expect(events).toHaveLength(1)
    index.value = 2
    await nextTick()
    expect(mounted.host.querySelector('input')).toBe(input)
    expect(events.map(([name]: [string]) => name)).toEqual(['first', 'first', 'second'])
    expect(events[0][1]).toBe(input)
    expect(events[1][1]).toBeNull()
    expect(events[2][1]).toBe(input)
  } finally {
    mounted.dispose()
  }
  expect(mounted.exports.events.slice(3)).toEqual([['second', null]])
})
