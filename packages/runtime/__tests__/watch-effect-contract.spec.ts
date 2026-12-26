import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  nextTick,
  ref,
  setReactiveScheduling,
  watch,
  watchEffect,
  type WatchEffectOptions,
} from '../../rue/src'
import { createOwner, disposeOwner, runWithOwner } from '../src/runtime-core/reactive.browser'

beforeEach(() => setReactiveScheduling('sync'))
afterEach(() => {
  setReactiveScheduling('frame')
  vi.useRealTimers()
})

it('passes cleanup to rest and default parameters and accepts returned cleanup', () => {
  const source = ref(0)
  const cleaned: string[] = []
  const rest = watch(source, (...args) => args[2](() => cleaned.push('rest')), { immediate: true })
  const defaults = watch(
    source,
    (_next, _old, register = () => {}) => {
      register(() => cleaned.push('default'))
      return () => cleaned.push('returned')
    },
    { immediate: true },
  )
  rest.dispose()
  defaults.dispose()
  source.dispose()
  expect(cleaned).toEqual(['rest', 'default', 'returned'])
})

it('runs an immediate once watcher only once after a self-write', () => {
  const source = ref(0)
  const seen: number[] = []
  const handle = watch(
    source,
    next => {
      seen.push(next)
      if (next === 0) source.value++
    },
    { immediate: true, once: true },
  )
  expect(seen).toEqual([0])
  handle.dispose()
  source.dispose()
})

it.each(['dispose', 'owner'])('cleans each tracked run in order on %s', stop => {
  const owner = createOwner()
  const source = ref(0)
  const noise = ref(0)
  const events: string[] = []
  const handle = runWithOwner(owner, () =>
    watchEffect(register => {
      const n = source.value
      events.push('run' + n)
      register(() => {
        void noise.value
        events.push('clean' + n)
      })
      return () => events.push('return' + n)
    }),
  )
  source.value++
  noise.value++
  if (!handle) throw new Error('owner did not create a watcher')
  if (stop === 'dispose') handle.dispose()
  disposeOwner(owner)
  source.value++
  expect(events).toEqual(['run0', 'clean0', 'return0', 'run1', 'clean1', 'return1'])
  source.dispose()
  noise.dispose()
})

it('coalesces post runs and cancels a pending run on disposal', async () => {
  const source = ref(0)
  const seen: number[] = []
  const handle = watchEffect(
    async () => {
      seen.push(source.value)
    },
    { flush: 'post' },
  )
  expect(seen).toEqual([0])
  source.value = 1
  source.value = 2
  expect(seen).toEqual([0])
  await nextTick()
  expect(seen).toEqual([0, 2])
  source.value++
  handle.dispose()
  await nextTick()
  expect(seen).toEqual([0, 2])
  source.dispose()
})

it.each(['pre', 'sync'] as const)('uses %s timing under microtask scheduling', async flush => {
  setReactiveScheduling('microtask')
  const source = ref(0)
  const seen: number[] = []
  const handle = watchEffect(() => seen.push(source.value), { flush })
  source.value++
  expect(seen).toEqual(flush === 'pre' ? [0] : [0, 1])
  await nextTick()
  expect(seen).toEqual([0, 1])
  handle.dispose()
  source.dispose()
})

it('prefers scheduler over debounce and debounce over post flush', async () => {
  vi.useFakeTimers()
  const source = ref(0)
  let scheduled: (() => void) | undefined
  const options: WatchEffectOptions = { flush: 'post', debounce: 20 }
  const custom: number[] = []
  const delayed: number[] = []
  const first = watchEffect(() => custom.push(source.value), {
    ...options,
    scheduler: run => {
      scheduled = run
    },
  })
  const second = watchEffect(() => delayed.push(source.value), options)
  source.value++
  await nextTick()
  expect(custom).toEqual([0])
  expect(delayed).toEqual([0])
  scheduled?.()
  expect(custom).toEqual([0, 1])
  vi.advanceTimersByTime(10)
  source.value++
  vi.advanceTimersByTime(10)
  expect(delayed).toEqual([0])
  vi.advanceTimersByTime(10)
  expect(delayed).toEqual([0, 2])
  first.dispose()
  scheduled?.()
  expect(custom).toEqual([0, 1])
  second.dispose()
  source.dispose()
})
