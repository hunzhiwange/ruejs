// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, ref, setReactiveScheduling, signal } from '@rue-js/rue'
import { adoptOwner, createOwner, disposeOwner, runWithOwner } from '@rue-js/rue/internal/reactive'
import {
  _$writeComponent,
  _$writeElement,
  _$writeText,
  renderToString,
  type ServerComponent,
} from '../../runtime/src/compiler-runtime/ssr-writer'

import { attachStoreRoot, createStore, defineStore, storeToRefs, useStoreRoot } from '../src'

const mountedRoots: ReturnType<typeof createStore>[] = []

const createTestRoot = () => {
  const root = createStore()
  mountedRoots.push(root)
  return root
}

afterEach(() => {
  while (mountedRoots.length > 0) {
    mountedRoots.pop()?.dispose()
  }
  setReactiveScheduling('microtask')
})

describe('@rue-js/store edge cases and SSR isolation', () => {
  it('treats plain business objects containing a value property as state in setup stores', () => {
    const root = createTestRoot()
    const rawSignal = signal({ name: 'Rue' })

    const useFormStore = defineStore('plain-value-setup', () => {
      const count = ref(1)
      const doubled = computed(() => count.value * 2)

      return {
        selected: { value: 'cn', label: 'China' },
        options: [{ value: 'cn', label: 'China' }],
        count,
        rawSignal,
        doubled,
        select(this: any, next: { value: string; label: string }) {
          this.selected = next
        },
      }
    })

    const store = useFormStore(root)

    expect(store.selected).toEqual({ value: 'cn', label: 'China' })
    expect(store.getPath(['selected', 'value'])).toBe('cn')
    expect(store.get()).toEqual({
      selected: { value: 'cn', label: 'China' },
      options: [{ value: 'cn', label: 'China' }],
      count: 1,
      rawSignal: { name: 'Rue' },
    })

    store.select({ value: 'us', label: 'USA' })
    expect(store.selected).toEqual({ value: 'us', label: 'USA' })

    store.$patch({ selected: { label: 'United States' } })
    expect(store.selected).toEqual({ value: 'us', label: 'United States' })

    store.count = 3
    expect(store.doubled).toBe(6)

    store.set(['rawSignal', 'name'], 'Store')
    expect(rawSignal.peek()).toEqual({ name: 'Store' })

    const refs = storeToRefs(store)
    expect(refs.selected.value).toEqual({ value: 'us', label: 'United States' })
    expect(refs.count.value).toBe(3)
    expect(refs.doubled.value).toBe(6)
  })

  it('clears nested dictionary on $patch({}) and replaces state cleanly via $state setter and setup $reset', () => {
    const root = createTestRoot()

    const useFilterStore = defineStore('filter', {
      state: () => ({
        tags: { a: true, b: true } as Record<string, boolean>,
        filter: {
          active: { x: 1 } as Record<string, number>,
          mode: 'all',
        },
        legacy: 'old',
      }),
    })

    const filterStore = useFilterStore(root)

    filterStore.$patch({ tags: {} })
    expect(filterStore.tags).toEqual({})

    filterStore.$patch({ filter: { active: {} } })
    expect(filterStore.filter).toEqual({ active: {}, mode: 'all' })

    const nextNested = { a: 2 }
    filterStore.$state = {
      tags: { fresh: true },
      nested: nextNested,
    }
    nextNested.a = 999

    expect(filterStore.tags).toEqual({ fresh: true })
    expect(filterStore.nested).toEqual({ a: 2 })
    expect('legacy' in filterStore).toBe(false)
    expect('filter' in filterStore).toBe(false)
    expect(Object.keys(filterStore.$state).sort()).toEqual(['nested', 'tags'])

    const useSetupStore = defineStore('setup-reset-and-empty-patch', () => ({
      count: ref(1),
      tags: ref<Record<string, boolean>>({ a: true }),
      label: 'init',
    }))

    const setupStore = useSetupStore(root)
    setupStore.$patch({ tags: {} })
    expect(setupStore.tags).toEqual({})

    setupStore.set('temp', 'dynamic')
    setupStore.$patch({ count: 5, label: 'changed', extra: 42 })
    expect('temp' in setupStore).toBe(true)
    expect('extra' in setupStore).toBe(true)

    setupStore.$reset()
    expect(setupStore.count).toBe(1)
    expect(setupStore.tags).toEqual({ a: true })
    expect(setupStore.label).toBe('init')
    expect('temp' in setupStore).toBe(false)
    expect('extra' in setupStore).toBe(false)
    expect(Object.keys(setupStore.$state).sort()).toEqual(['count', 'label', 'tags'])
  })

  it('runs $subscribe callback untracked under store owner and synchronous getters reflect mutations immediately', () => {
    const root = createTestRoot()

    const useCounterStore = defineStore('sync-getters-and-subscribe', {
      state: () => ({
        count: 2,
        multiplier: 3,
      }),
      getters: {
        product(store) {
          return store.getPath(['count']) * store.multiplier
        },
        summary(this: any) {
          return `${this.count}x${this.multiplier}=${this.product}`
        },
      },
    })

    const store = useCounterStore(root)
    expect(store.product).toBe(6)
    expect(store.summary).toBe('2x3=6')

    // Options store getters must reflect mutations synchronously without nextTick.
    store.set(['count'], 5)
    expect(store.product).toBe(15)
    expect(store.summary).toBe('5x3=15')

    store.$patch({ multiplier: 4 })
    expect(store.product).toBe(20)
    expect(store.summary).toBe('5x4=20')

    setReactiveScheduling('sync')
    const other = signal(0)
    const events: string[] = []

    const unsubscribeExternal = store.$subscribe((_mutation, state) => {
      events.push(`${state.count}:${other.get()}`)
    })

    store.set(['count'], 6)
    expect(events).toEqual(['6:0'])

    // External signal read inside $subscribe callback must NOT trigger phantom store notifications.
    other.set(99)
    expect(events).toEqual(['6:0'])

    store.set(['count'], 7)
    expect(events).toEqual(['6:0', '7:99'])
    unsubscribeExternal()

    // Subscription registered under a child owner must survive child unmount until explicitly unsubscribed or store disposed.
    const childEvents: number[] = []
    const childOwner = createOwner()
    adoptOwner(childOwner, undefined)
    const unsubscribeChild = runWithOwner(childOwner, () =>
      store.$subscribe((_mutation, state) => {
        childEvents.push(state.count)
      }),
    )!

    const disposeEvents: number[] = []
    const secondChildOwner = createOwner()
    adoptOwner(secondChildOwner, undefined)
    runWithOwner(secondChildOwner, () =>
      store.$subscribe((_mutation, state) => {
        disposeEvents.push(state.count)
      }),
    )

    disposeOwner(childOwner)
    disposeOwner(secondChildOwner)

    store.set(['count'], 8)
    expect(childEvents).toEqual([8])
    expect(disposeEvents).toEqual([8])

    unsubscribeChild()
    store.set(['count'], 9)
    expect(childEvents).toEqual([8])
    expect(disposeEvents).toEqual([8, 9])

    store.$dispose()
    store.set(['count'], 10)
    expect(disposeEvents).toEqual([8, 9])
  })

  it('keeps interleaved setup and options actions in their own roots', async () => {
    const a = createTestRoot()
    const b = createTestRoot()
    attachStoreRoot(b)
    const counter = defineStore('counter', { state: () => ({ n: 0 }) })
    const setup = defineStore('setup', () => ({
      async increment(gate: Promise<void>) {
        counter().n++
        await gate
        counter().n++
      },
    }))
    const options = defineStore('options', {
      actions: {
        async change(gate: Promise<void>) {
          counter().n++
          await gate
          await setup(b).increment(Promise.resolve())
          counter().n++
        },
      },
    })

    let resumeA!: () => void
    let resumeB!: () => void
    const actionA = options(a).change(
      new Promise<void>(resolve => {
        resumeA = resolve
      }),
    )
    const actionB = setup(b).increment(
      new Promise<void>(resolve => {
        resumeB = resolve
      }),
    )
    expect(counter()).toBe(counter(b))
    expect([counter(a).n, counter(b).n]).toEqual([1, 1])
    resumeA()
    await actionA
    expect([counter(a).n, counter(b).n]).toEqual([2, 3])
    resumeB()
    await actionB
    expect([counter(a).n, counter(b).n]).toEqual([2, 4])
    expect(counter()).toBe(counter(b))
  })

  it('restores the caller root after rejection and binds a retried setup action', async () => {
    const a = createTestRoot()
    const b = createTestRoot()
    attachStoreRoot(b)
    const counter = defineStore('counter', { state: () => ({ n: 0 }) })
    const worker = defineStore('worker', () => ({
      async change(fail: boolean) {
        await Promise.resolve()
        counter().n++
        if (fail) throw new Error('failed')
      },
    }))(a)

    await expect(worker.change(true)).rejects.toThrow('failed')
    expect(counter()).toBe(counter(b))
    await worker.change(false)
    expect([counter(a).n, counter(b).n]).toEqual([2, 0])
  })

  it('supports captured instances and explicit roots without host async context', async () => {
    vi.resetModules()
    vi.stubGlobal('process', Object.create(process, { getBuiltinModule: { value: undefined } }))
    try {
      const portable = await import('../src')
      const a = portable.createStore()
      const b = portable.createStore()
      mountedRoots.push(a, b)
      portable.attachStoreRoot(b)
      const counter = portable.defineStore('counter', { state: () => ({ n: 0 }) })
      const worker = portable.defineStore('worker', () => ({
        async change() {
          const instance = counter()
          const root = portable.useStoreRoot()
          await Promise.resolve()
          instance.n++
          counter(root).n++
          return portable.useStoreRoot()
        },
      }))
      expect(await worker(a).change()).toBe(b)
      expect([counter(a).n, counter(b).n]).toEqual([2, 0])
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('isolates StoreRoot across concurrent async SSR renders', async () => {
    const useUserStore = defineStore('ssr-user', {
      state: () => ({
        name: 'anonymous',
      }),
    })

    const AsyncUserBadge: ServerComponent<{ gate: Promise<void> }> = async props => {
      const before = useUserStore().name
      await props.gate
      return async writer => {
        await _$writeElement(
          writer,
          'article',
          'article',
          () => ({
            'data-before': before,
            'data-after': useUserStore().name,
          }),
          async innerWriter => {
            await _$writeText(innerWriter, 'name', () => useUserStore().name)
          },
        )
      }
    }

    const App: ServerComponent<{ gate: Promise<void> }> = props => async writer => {
      await _$writeElement(
        writer,
        'main',
        'main',
        () => ({}),
        async innerWriter => {
          await _$writeComponent(innerWriter, 'badge', AsyncUserBadge, () => props, null)
        },
      )
    }

    const UninstalledApp: ServerComponent = () => async writer => {
      await _$writeText(writer, 'user', () => useUserStore().name)
    }

    const rootA = createTestRoot()
    const rootB = createTestRoot()
    useUserStore(rootA).set('name', 'Alice')
    useUserStore(rootB).set('name', 'Bob')

    let releaseA!: () => void
    let releaseB!: () => void
    const gateA = new Promise<void>(resolve => {
      releaseA = resolve
    })
    const gateB = new Promise<void>(resolve => {
      releaseB = resolve
    })

    const renderA = renderToString(App, {
      install() {
        rootA.install(null, [])
      },
      props: { gate: gateA },
    })
    const renderB = renderToString(App, {
      install() {
        rootB.install(null, [])
      },
      props: { gate: gateB },
    })

    // Resolve B before A so request B finishes while request A is still suspended.
    releaseB()
    await Promise.resolve()
    releaseA()

    const [htmlA, htmlB] = await Promise.all([renderA, renderB])

    expect(htmlA).toContain('data-before="Alice"')
    expect(htmlA).toContain('data-after="Alice"')
    expect(htmlA).toContain('Alice')
    expect(htmlA).not.toContain('Bob')

    expect(htmlB).toContain('data-before="Bob"')
    expect(htmlB).toContain('data-after="Bob"')
    expect(htmlB).toContain('Bob')
    expect(htmlB).not.toContain('Alice')

    // A stale module-level activeStoreRoot from outside SSR must never leak into SSR renders,
    // and calling attachStoreRoot / useStoreRoot without an appTarget during SSR must never read or write __activeStoreRoot.
    const leakedRoot = createTestRoot()
    useUserStore(leakedRoot).set('name', 'Leaked')
    attachStoreRoot(leakedRoot)

    await expect(renderToString(UninstalledApp)).rejects.toThrow('Store root not installed')

    const ssrEphemeralRoot = createTestRoot()
    useUserStore(ssrEphemeralRoot).set('name', 'Ephemeral')
    let leakedDuringSsr: string | null = null
    let threwDuringSsr = false

    const DetachedAsyncSsrApp: ServerComponent = async () => {
      await Promise.resolve()
      // Outside the synchronous owner frame while __rue_is_server_rendering__ is active,
      // getCurrentAppTarget() is null; SSR must neither write nor read global __activeStoreRoot.
      attachStoreRoot(ssrEphemeralRoot)
      try {
        leakedDuringSsr = useUserStore().name
      } catch {
        threwDuringSsr = true
      }
      return async writer => {
        await _$writeText(writer, 'ok', () => 'ok')
      }
    }

    await renderToString(DetachedAsyncSsrApp)
    expect(threwDuringSsr).toBe(true)
    expect(leakedDuringSsr).toBeNull()
    expect(useStoreRoot()).toBe(leakedRoot)

    // Owner-scoped StoreRootContext isolates concurrent owner trees even without an appTarget.
    const ownerA = createOwner()
    adoptOwner(ownerA, undefined)
    const ownerB = createOwner()
    adoptOwner(ownerB, undefined)
    const ctxRootA = createTestRoot()
    const ctxRootB = createTestRoot()
    useUserStore(ctxRootA).set('name', 'CtxA')
    useUserStore(ctxRootB).set('name', 'CtxB')

    runWithOwner(ownerA, () => attachStoreRoot(ctxRootA))
    runWithOwner(ownerB, () => attachStoreRoot(ctxRootB))

    expect(runWithOwner(ownerA, () => useUserStore().name)).toBe('CtxA')
    expect(runWithOwner(ownerB, () => useUserStore().name)).toBe('CtxB')
    disposeOwner(ownerA)
    disposeOwner(ownerB)
  })
})
