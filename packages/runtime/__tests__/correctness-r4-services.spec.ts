import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, useAsyncRouteComponent } from '../../router/src'
import {
  computed,
  nextTick,
  ref,
  setReactiveScheduling,
  shallowRef,
  triggerRef,
  watch,
  watchEffect,
} from '../../rue/src'
import { createQuerySync, createStore, defineStore, parseAsString } from '../../store/src'

beforeEach(() => setReactiveScheduling('sync'))
afterEach(() => setReactiveScheduling('frame'))

function lazyRouter(loader: Parameters<typeof useAsyncRouteComponent>[0]) {
  return createRouter({
    history: createMemoryHistory('/'),
    routes: [
      { path: '/', component: () => null },
      { path: '/lazy', component: useAsyncRouteComponent(loader) },
    ],
    scrollBehavior: () => false,
  })
}

it('shares an in-flight prefetch started inside its own loader', async ({ onTestFinished }) => {
  let nested: Promise<void> | undefined
  let calls = 0
  const router = lazyRouter(async () => {
    if (++calls === 1) nested = router.prefetch('/lazy')
    return () => null
  })
  onTestFinished(() => router.dispose())
  await router.prefetch('/lazy')
  await nested
  expect(calls).toBe(1)
})

it('retries a rejected prefetch on navigation', async ({ onTestFinished }) => {
  const loader = vi.fn(async () => () => null).mockRejectedValueOnce(new Error('load failed'))
  const router = lazyRouter(loader)
  onTestFinished(() => router.dispose())
  await expect(router.prefetch('/lazy')).rejects.toThrow('load failed')
  await router.push('/lazy')
  expect(router.currentPath.get()).toBe('/lazy')
  expect(loader).toHaveBeenCalledTimes(2)
})

it('refreshes a direct shallow ref watch synchronously after in-place mutation', ({
  onTestFinished,
}) => {
  const source = shallowRef({ n: 1 })
  const seen: number[] = []
  const handle = watch(source, value => {
    seen.push(value.n)
  })
  onTestFinished(() => {
    handle.dispose()
    source.dispose()
  })
  source.value.n = 2
  expect(seen).toEqual([])
  triggerRef(source)
  expect(seen).toEqual([2])
})

it('keeps query sync reads out of the effect writing another field', async ({ onTestFinished }) => {
  const { href } = location
  const state = history.state
  const root = createStore()
  root.use(createQuerySync({ stores: { search: { q: parseAsString } } }))
  const store = defineStore('search', { state: () => ({ q: '', n: 0 }) })(root)
  const write = vi.fn(() => {
    store.$set('n', 1)
  })
  const handle = watchEffect(write)
  onTestFinished(() => {
    handle.dispose()
    root.dispose()
    history.replaceState(state, '', href)
  })
  store.q = 'rue'
  await nextTick()
  expect(new URL(location.href).searchParams.get('q')).toBe('rue')
  expect(write).toHaveBeenCalledOnce()
})

it('disconnects external path readers on store disposal', ({ onTestFinished }) => {
  const root = createStore()
  const x = ref(1)
  const store = defineStore('borrowed', () => ({ x }))(root)
  const seen: number[] = []
  const handle = watchEffect(() => {
    seen.push(store.getPath('x'))
  })
  onTestFinished(() => {
    handle.dispose()
    root.dispose()
    x.dispose()
  })
  store.$dispose()
  x.value = 2
  expect(x.value).toBe(2)
  expect(seen).toEqual([1])
})

it('preserves setup objects with a business get method', ({ onTestFinished }) => {
  const root = createStore()
  onTestFinished(() => root.dispose())
  const data = { label: 'kept', get: vi.fn(() => 'derived') }
  const store = defineStore('record', () => ({ data }))(root)
  expect(store.data).toBe(data)
  expect(data.get).not.toHaveBeenCalled()
})

it('forwards setup store assignments to writable computed setters', ({ onTestFinished }) => {
  const root = createStore()
  onTestFinished(() => root.dispose())
  const store = defineStore('counter', () => {
    const base = ref(1)
    const twice = computed({
      get: () => base.value * 2,
      set: (value: number) => {
        base.value = value / 2
      },
    })
    return { base, twice }
  })(root)
  store.twice = 10
  expect([store.base, store.twice]).toEqual([5, 10])
})
