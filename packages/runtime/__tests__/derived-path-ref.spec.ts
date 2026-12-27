import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from 'vitest'
import {
  computed,
  customRef,
  effect,
  ref,
  setReactiveScheduling,
  signal,
  watch,
} from '../src/runtime-core/reactive.browser'

beforeEach(() => setReactiveScheduling('sync'))
afterEach(() => setReactiveScheduling('frame'))

it('exposes path reads and omits deep writes on both computed variants', ({ onTestFinished }) => {
  const readonly = computed(() => ({ n: 1 }))
  const writable = computed({ get: () => ({ n: 1 }), set: vi.fn() })
  const removed = ['setPath', 'updatePath', 'mutatePath', 'mutateObservedPath'] as const
  type Removed = (typeof removed)[number]
  expectTypeOf<Extract<Removed, keyof typeof readonly | keyof typeof writable>>().toBeNever()
  for (const handle of [readonly, writable]) {
    onTestFinished(() => handle.dispose())
    expect(handle.getPath('n')).toBe(1)
    for (const method of removed) {
      expect(method in handle).toBe(false)
    }
  }
})

it('passes whole-value updates through the writable setter', ({ onTestFinished }) => {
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
  derived.update(current => ({ n: current.n + 1 }))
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
  expect(seen).toHaveBeenCalledExactlyOnceWith(2, 1, expect.any(Function))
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
  expect(seen).toHaveBeenCalledExactlyOnceWith(2, 1, expect.any(Function))
  expect(update).toHaveBeenCalledTimes(1)
})

function writableProfile(onTestFinished: (cleanup: () => void) => void) {
  const initial = { user: { n: 1 } }
  const source = signal(initial)
  const set = vi.fn((next: typeof initial) => source.set(next))
  const derived = computed({ get: () => source.get(), set })
  const increment = vi.fn((current: typeof initial) => ({
    ...current,
    user: { ...current.user, n: current.user.n + 1 },
  }))
  onTestFinished(() => {
    derived.dispose()
    source.dispose()
  })
  return { initial, source, derived, set, increment }
}

it('N01 reads the current user on the first writable computed update', ({ onTestFinished }) => {
  const { derived, increment } = writableProfile(onTestFinished)
  derived.update(increment)
  expect(increment).toHaveBeenCalledExactlyOnceWith({ user: { n: 1 } })
  expect(derived.getPath('user.n')).toBe(2)
})

it('N02 updates the replacement root without changing either previous user', ({
  onTestFinished,
}) => {
  const { source, derived, increment } = writableProfile(onTestFinished)
  const original = derived.get()
  const replacement = { user: { n: 2 } }
  source.set(replacement)
  derived.update(increment)
  expect(increment).toHaveBeenCalledTimes(1)
  expect(increment.mock.calls[0][0]).toBe(replacement)
  expect(original.user.n).toBe(1)
  expect(replacement.user.n).toBe(2)
  expect(derived.getPath('user.n')).toBe(3)
})

it('N03 notifies the source path once after a cached computed update', ({ onTestFinished }) => {
  const { source, derived, increment, set } = writableProfile(onTestFinished)
  const cleanup = vi.fn()
  const seen = vi.fn((_next: unknown, _old: unknown, register: (fn: () => void) => void) => {
    register(cleanup)
  })
  const watcher = watch(() => source.getPath('user.n'), seen)
  onTestFinished(() => watcher.dispose())
  expect(derived.get().user.n).toBe(1)
  derived.update(increment)
  expect(increment).toHaveBeenCalledTimes(1)
  expect(set).toHaveBeenCalledTimes(1)
  expect(source.peek().user.n).toBe(2)
  expect(seen).toHaveBeenCalledExactlyOnceWith(2, 1, expect.any(Function))
  expect(cleanup).not.toHaveBeenCalled()
  watcher.dispose()
  expect(cleanup).toHaveBeenCalledTimes(1)
})

it('N04 commits a new root through the setter exactly once', ({ onTestFinished }) => {
  const { initial, source, derived, increment, set } = writableProfile(onTestFinished)
  const seen = vi.fn()
  const watcher = watch(() => source.getPath('user.n'), seen)
  onTestFinished(() => watcher.dispose())
  derived.update(increment)
  expect(increment).toHaveBeenCalledTimes(1)
  expect(set).toHaveBeenCalledExactlyOnceWith({ user: { n: 2 } })
  const next = set.mock.calls[0][0]
  expect(next).not.toBe(initial)
  expect(next.user).not.toBe(initial.user)
  expect(source.peek()).toBe(next)
  expect(seen).toHaveBeenCalledExactlyOnceWith(2, 1, expect.any(Function))
})

it('rejects readonly updates and skips the setter when an updater throws', ({ onTestFinished }) => {
  const { initial, source, derived, set } = writableProfile(onTestFinished)
  const readonly = computed(() => source.get())
  onTestFinished(() => readonly.dispose())
  const fail = vi.fn(() => {
    throw Error('stop')
  })
  // @ts-expect-error Readonly writes must also fail for JavaScript callers.
  expect(() => readonly.set(initial)).toThrow('computed value is readonly')
  // @ts-expect-error Readonly writes must also fail for JavaScript callers.
  expect(() => readonly.update(fail)).toThrow('computed value is readonly')
  expect(fail).not.toHaveBeenCalled()
  expect(() => derived.update(fail)).toThrow('stop')
  expect(fail).toHaveBeenCalledTimes(1)
  expect(set).not.toHaveBeenCalled()
  expect(source.peek()).toBe(initial)
  expect(initial.user.n).toBe(1)
})
