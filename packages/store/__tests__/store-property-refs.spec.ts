import { afterEach, expect, expectTypeOf, it } from 'vitest'
import { computed, isRef, ref, setReactiveScheduling, unref, watch, watchEffect } from '@rue-js/rue'
import { __rueGetCompiledReactiveDebugState as graphStats } from '../../runtime/src/runtime-core/compiled'
import { createStore, defineStore, storeToRefs } from '../src'

afterEach(() => setReactiveScheduling('microtask'))

it('publishes dynamic properties and snapshots together and keeps removed fields observable', ({
  onTestFinished,
}) => {
  setReactiveScheduling('sync')
  const before = graphStats()
  const root = createStore()
  onTestFinished(() => root.dispose())
  const store = defineStore('fields', {
    state: () => ({ n: 1 }),
    getters: { doubled: s => s.n * 2 },
    actions: {
      increment(this: any) {
        this.n++
      },
    },
  })(root)
  const refs = storeToRefs(store)
  expect(Object.keys(refs).sort()).toEqual(['doubled', 'n'])
  expect(isRef(refs.doubled)).toBe(true)
  expect(unref(refs.doubled)).toBe(2)
  expect(Reflect.set(refs.doubled, 'value', 8)).toBe(false)

  const snapshots: unknown[] = []
  store.$subscribe((_, s) => snapshots.push([s, store.count, Object.hasOwn(store, 'n')]))
  store.$set('count', 10)
  const direct: unknown[] = []
  const watched: unknown[] = []
  const h = watchEffect(() => {
    direct.push(store.n)
  })
  const w = watch(refs.n, value => watched.push(value), { immediate: true, flush: 'sync' })
  store.$state = {}
  expect(Object.keys(store)).not.toContain('n')
  expect('n' in store).toBe(false)
  expect(storeToRefs(store)).not.toHaveProperty('n')
  store.$reset()

  expect(direct).toEqual([1, undefined, 1])
  expect(watched).toEqual([1, undefined, 1])
  expect(snapshots).toEqual([
    [{ n: 1, count: 10 }, 10, true],
    [{}, undefined, false],
    [{ n: 1 }, undefined, true],
  ])
  const allocated = graphStats()
  expect(storeToRefs(store).n).toBe(refs.n)
  expect(graphStats()).toEqual(allocated)
  store.$state = {}
  refs.n.value = 2
  expect([isRef(refs.n), unref(refs.n), store.$state]).toEqual([true, 2, { n: 2 }])
  store.increment()
  expect(refs.n.value).toBe(3)
  w.dispose()
  h.dispose()
  root.dispose()
  expect(graphStats()).toEqual(before)
})

it('reuses setup refs and computed getters while forwarding plain state writes', ({
  onTestFinished,
}) => {
  const root = createStore()
  onTestFinished(() => root.dispose())
  const count = ref(2)
  onTestFinished(() => count.dispose())
  const doubled = computed(() => count.value * 2)
  onTestFinished(() => doubled.dispose())
  const store = defineStore('setup', () => ({ count, doubled, name: 'Rue' }))(root)
  const refs = storeToRefs(store)
  expectTypeOf(unref(refs.count)).toEqualTypeOf<number>()
  expectTypeOf(unref(refs.doubled)).toEqualTypeOf<number>()
  expect(refs.count).toBe(count)
  expect(refs.doubled).toBe(doubled)
  expect(Reflect.set(refs.doubled, 'value', 1)).toBe(false)
  refs.count.value = 4
  expect(store.doubled).toBe(8)
  store.name = 'new'
  expect(unref(refs.name)).toBe('new')
  refs.name.value = 'next'
  expect(store.$state).toEqual({ count: 4, name: 'next' })
})

it.for(['T05', 'T06'])(
  'round 6 %s follows the plugin source for reads and writes',
  (id, { onTestFinished }) => {
    const root = createStore()
    const source = ref(7)
    onTestFinished(() => {
      root.dispose()
      source.dispose()
    })
    const extension = {
      get count() {
        return source.value
      },
      set count(value: number) {
        source.value = value
      },
    }
    if (id === 'T06') root.use(() => extension)
    const store = defineStore('plugin', { state: () => ({ count: 1 }) })(root)
    if (id === 'T05') {
      expect(storeToRefs(store).count.value).toBe(1)
      root.use(() => extension)
    }
    const field = storeToRefs(store).count
    const first = field.value
    source.value = 9
    expect([store.count, first, field.value]).toEqual([9, 7, 9])
    root.use(() => extension)
    expect(storeToRefs(store).count).toBe(field)
    field.value = 11
    expect([source.value, store.count, store.$state.count]).toEqual([11, 11, 1])
    store.$set('count', 3)
    expect([store.$state.count, field.value]).toEqual([3, 11])
  },
)

it('releases only replaced plugin computations and preserves borrowed handles', ({
  onTestFinished,
}) => {
  const before = graphStats()
  const count = ref(1)
  const source = ref(7)
  const root = createStore()
  onTestFinished(() => {
    root.dispose()
    count.dispose()
    source.dispose()
  })
  const store = defineStore('borrowed', () => ({ count }))(root)
  expect(storeToRefs(store).count).toBe(count)
  let reads = 0
  root.use(() => ({
    get count() {
      return source.value
    },
    get other() {
      reads++
      return source.value * 2
    },
  }))
  const refs = storeToRefs(store)
  expect(Reflect.set(refs.count, 'value', 8)).toBe(false)
  expect([refs.count.value, refs.other.value]).toEqual([7, 14])
  const allocated = graphStats()
  root.use(() => ({
    get count() {
      return count.value + 10
    },
  }))
  const next = storeToRefs(store)
  expect(next.other).toBe(refs.other)
  expect([next.count.value, next.other.value, reads]).toEqual([11, 14, 1])
  expect(graphStats()).toEqual(allocated)
  count.value = 4
  expect(next.count.value).toBe(14)
  root.dispose()
  count.value = 5
  expect(count.value).toBe(5)
  count.dispose()
  source.dispose()
  expect(graphStats()).toEqual(before)
})

it('respects a plugin removing the setter from a borrowed ref', ({ onTestFinished }) => {
  const count = ref(1)
  const root = createStore()
  onTestFinished(() => {
    root.dispose()
    count.dispose()
  })
  const store = defineStore('readonly', () => ({ count }))(root)
  const get = Object.getOwnPropertyDescriptor(store, 'count')!.get
  root.use(() => Object.defineProperty({}, 'count', { enumerable: true, get, set: undefined }))
  const field = storeToRefs(store).count
  expect(Reflect.set(field, 'value', 2)).toBe(false)
  count.value = 3
  expect(field.value).toBe(3)
})
