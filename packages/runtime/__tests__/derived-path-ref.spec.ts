import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  computed,
  customRef,
  effect,
  ref,
  setReactiveScheduling,
  watch,
} from '../src/runtime-core/reactive.browser'

beforeEach(() => setReactiveScheduling('sync'))
afterEach(() => setReactiveScheduling('frame'))

it('rejects readonly path writes before invoking any user callback', ({ onTestFinished }) => {
  const derived = computed(() => ({ n: 1 }))
  onTestFinished(() => derived.dispose())
  const mutate = vi.fn(() => {
    derived.value.n = 2
  })
  expect(derived.get().n).toBe(1)
  for (const write of [
    () => derived.setPath('n', 2),
    () => derived.updatePath('n', mutate),
    () => derived.mutatePath([], mutate),
    () => derived.mutateObservedPath([], mutate),
  ]) {
    expect(write).toThrow('computed value is readonly')
    expect(derived.peek().n).toBe(1)
  }
  expect(mutate).not.toHaveBeenCalled()
})

it('passes writable path replacements to the setter with a fresh root', ({ onTestFinished }) => {
  const previous = { n: 1 }
  const source = ref(previous)
  const set = vi.fn((next: typeof previous) => {
    source.value = next
  })
  const derived = computed({ get: () => source.value, set })
  onTestFinished(() => {
    derived.dispose()
    source.dispose()
  })
  derived.updatePath('n', n => Number(n) + 1)
  expect(set).toHaveBeenCalledExactlyOnceWith({ n: 2 })
  expect(previous.n).toBe(1)
  expect(derived.value.n).toBe(2)
})

it('gates path subscriptions, recovers from errors, and keeps peek untracked', ({
  onTestFinished,
}) => {
  const source = ref({ n: 1 })
  const derived = computed(() => {
    const value = source.value
    if (value.n < 0) throw Error('invalid')
    return value
  })
  const seen = vi.fn()
  const read = vi.fn(() => derived.getPath('n'))
  const watcher = watch(read, seen)
  const peek = vi.fn(() => {
    derived.peekPath('n')
  })
  const reader = effect(peek)
  onTestFinished(() => {
    reader.dispose()
    watcher.dispose()
    derived.dispose()
    source.dispose()
  })
  source.value = { n: 1 }
  expect(read).toHaveBeenCalledTimes(1)
  try {
    source.value = { n: -1 }
  } catch (error) {
    expect(error).toEqual(Error('invalid'))
  }
  expect(() => derived.peekPath('n')).toThrow('invalid')
  expect(seen).not.toHaveBeenCalled()
  source.value = { n: 2 }
  expect(seen).toHaveBeenCalledExactlyOnceWith(2, 1)
  watcher.dispose()
  source.value = { n: 3 }
  expect(seen).toHaveBeenCalledTimes(1)
  expect(peek).toHaveBeenCalledTimes(1)
})

it('updates from the custom getter and leaves notification to the factory', ({
  onTestFinished,
}) => {
  let value = 1
  let notify!: () => void
  const set = vi.fn((next: number) => {
    value = next
  })
  const state = customRef<number>((track, trigger) => {
    notify = trigger
    return {
      get() {
        track()
        return value
      },
      set,
    }
  })
  const seen = vi.fn()
  const watcher = watch(state, seen)
  const update = vi.fn(() => state.update(n => n + 1))
  const writer = effect(update)
  onTestFinished(() => {
    writer.dispose()
    watcher.dispose()
    state.dispose()
  })
  expect(state.value).toBe(2)
  expect(() =>
    state.update(() => {
      throw Error('stop')
    }),
  ).toThrow('stop')
  expect(set).toHaveBeenCalledExactlyOnceWith(2)
  expect(seen).not.toHaveBeenCalled()
  notify()
  expect(seen).toHaveBeenCalledExactlyOnceWith(2, 1)
  expect(update).toHaveBeenCalledTimes(1)
})
