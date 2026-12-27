// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computed,
  nextTick,
  onScopeDispose,
  ref,
  setReactiveScheduling,
  signal,
  watchEffect,
} from '@rue-js/rue'

import {
  attachStoreRoot,
  createQuerySync,
  createStore,
  defineStore,
  parseAsInteger,
  parseAsString,
} from '../src'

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
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

describe('@rue-js/store round 2 regressions', () => {
  it('keeps borrowed refs reactive across roots and releases refs created in setup', ({
    onTestFinished,
  }) => {
    setReactiveScheduling('sync')
    const shared = ref(0)
    const use = defineStore('shared', () => ({ shared, local: ref(0) }))
    const a = use(createTestRoot())
    const b = use(createTestRoot())
    const sharedSeen: number[] = []
    const localSeen: number[] = []
    const observeShared = watchEffect(() => {
      sharedSeen.push(b.shared)
    })
    const observeLocal = watchEffect(() => {
      localSeen.push(a.local)
    })
    onTestFinished(() => {
      observeShared.dispose()
      observeLocal.dispose()
      shared.dispose()
    })
    shared.value = a.local = 1
    a.$dispose()
    shared.value = a.local = 2
    expect(sharedSeen).toEqual([0, 1, 2])
    expect(localSeen).toEqual([0, 1])
  })

  it.each(['before', 'after'])('releases plugin effects installed %s store creation', when => {
    setReactiveScheduling('sync')
    const root = createTestRoot()
    const source = ref(0)
    const seen: number[] = []
    const plugin = () => {
      watchEffect(() => {
        seen.push(source.value)
      })
    }
    if (when === 'before') root.use(plugin)
    const store = defineStore('plugin', {})(root)
    if (when === 'after') root.use(plugin)
    source.value = 1
    store.$dispose()
    source.value = 2
    expect(seen).toEqual([0, 1])
    source.dispose()
  })

  it('releases a partially initialized plugin once and allows a fresh instance', () => {
    const root = createTestRoot()
    const cleanup = vi.fn()
    let disposePartial: (() => void) | undefined
    root.use(({ store }) => {
      onScopeDispose(cleanup)
      if (!disposePartial) {
        disposePartial = store.$dispose
        throw new Error('plugin failed')
      }
    })
    const use = defineStore('retry', {})
    expect(() => use(root)).toThrow('plugin failed')
    expect(cleanup).toHaveBeenCalledTimes(1)
    const replacement = use(root)
    disposePartial?.()
    expect(use(root)).toBe(replacement)
    expect(cleanup).toHaveBeenCalledTimes(1)
    root.dispose()
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it('keeps the replacement created by a failing cleanup and releases siblings on root disposal', () => {
    const root = createTestRoot()
    const failure = new Error('cleanup failed')
    let cleanups = 0
    const use = defineStore('broken', () => {
      onScopeDispose(() => {
        ++cleanups
        if (cleanups === 1) use(root)
        throw failure
      })
      return { n: 0 }
    })
    const old = use(root)
    old.n = 3
    expect(() => old.$dispose()).toThrow(failure)
    const replacement = root._s.get('broken')
    expect(use(root)).toBe(replacement)
    expect(replacement?.n).toBe(0)
    old.$dispose()
    const siblingCleanup = vi.fn()
    defineStore('sibling', () => {
      onScopeDispose(siblingCleanup)
      return {}
    })(root)
    expect(() => root.dispose()).toThrow(failure)
    root.dispose()
    expect(root._s.size).toBe(0)
    expect(siblingCleanup).toHaveBeenCalledTimes(1)
    expect(cleanups).toBe(2)
  })

  it('BUG-ST-01: setup store $dispose stops setup effects without disposing sibling nested stores', () => {
    setReactiveScheduling('sync')
    const root = createTestRoot()
    const external = signal(0)
    const innerExternal = signal(10)
    const outerSeen: number[] = []
    const innerSeen: number[] = []

    const useInner = defineStore('reg-st01-inner', () => {
      const value = ref(1)
      watchEffect(() => {
        innerSeen.push(innerExternal.get())
      })
      return { value }
    })

    const useOuter = defineStore('reg-st01-outer', () => {
      const inner = useInner()
      const count = ref(0)
      watchEffect(() => {
        outerSeen.push(external.get())
      })
      return { count, innerValue: computed(() => inner.value) }
    })

    const outer = useOuter(root)
    expect(outerSeen).toEqual([0])
    expect(innerSeen).toEqual([10])

    outer.$dispose()
    external.set(1)
    innerExternal.set(20)

    expect(outerSeen).toEqual([0])
    expect(innerSeen).toEqual([10, 20])
  })

  it('BUG-ST-01: cleans up partial effects when setup store factory throws', () => {
    setReactiveScheduling('sync')
    const root = createTestRoot()
    const external = signal(0)
    const seen: number[] = []

    const useBroken = defineStore('reg-st01-broken', () => {
      watchEffect(() => {
        seen.push(external.get())
      })
      throw new Error('setup failed')
    })

    expect(() => useBroken(root)).toThrow('setup failed')
    expect(seen).toEqual([0])
    expect(root._s.has('reg-st01-broken')).toBe(false)

    external.set(1)
    expect(seen).toEqual([0])
  })

  it('BUG-ST-02a/b/c: resolves explicit store root across nested setup, options actions, setup actions and getters without cross-app leaks', () => {
    const active = createTestRoot()
    attachStoreRoot(active)
    const rootA = createTestRoot()
    const rootB = createTestRoot()

    const useInner = defineStore('reg-st02-inner', {
      state: () => ({ tag: 'unset' }),
    })
    useInner(active).set('tag', 'active')
    useInner(rootA).set('tag', 'A')
    useInner(rootB).set('tag', 'B')

    const useSetupOuter = defineStore('reg-st02-setup-outer', () => {
      const inner = useInner()
      return {
        initialTag: inner.tag,
        readInSetupAction() {
          return useInner().tag
        },
      }
    })

    const useOptionsOuter = defineStore('reg-st02-options-outer', {
      state: () => ({}),
      getters: {
        innerTag() {
          return useInner().tag
        },
      },
      actions: {
        readInAction() {
          return useInner().tag
        },
        callOtherRoot(otherStore: ReturnType<typeof useOptionsOuter>) {
          return `${useInner().tag}->${otherStore.readInAction()}->${useInner().tag}`
        },
      },
    })

    const setupA = useSetupOuter(rootA)
    const optionsA = useOptionsOuter(rootA)
    const optionsB = useOptionsOuter(rootB)

    expect(setupA.initialTag).toBe('A')
    expect(setupA.readInSetupAction()).toBe('A')
    expect(optionsA.innerTag).toBe('A')
    expect(optionsA.readInAction()).toBe('A')
    expect(optionsB.readInAction()).toBe('B')
    expect(optionsA.callOtherRoot(optionsB)).toBe('A->B->A')

    // Isolated root without any active global root still resolves nested stores in setup and actions.
    active.dispose()
    const isolated = createTestRoot()
    const useIsoInner = defineStore('reg-st02-iso-inner', { state: () => ({ v: 42 }) })
    const useIsoSetup = defineStore('reg-st02-iso-setup', () => {
      const inner = useIsoInner()
      return { v: computed(() => inner.v) }
    })
    const useIsoOptions = defineStore('reg-st02-iso-options', {
      state: () => ({}),
      actions: {
        read() {
          return useIsoInner().v
        },
      },
    })

    expect(useIsoSetup(isolated).v).toBe(42)
    expect(isolated._s.has('reg-st02-iso-inner')).toBe(true)
    expect(useIsoOptions(isolated).read()).toBe(42)
  })

  it('BUG-ST-03: preserves sibling object identity and avoids spurious sibling path notifications on nested writes', () => {
    setReactiveScheduling('sync')
    const root = createTestRoot()
    const store = defineStore('reg-st03-sharing', {
      state: () => ({
        profile: { name: 'Rue' },
        nested: {
          active: { count: 0 },
          untouched: { label: 'keep' },
        },
        count: 0,
      }),
    })(root)

    const profileBefore = store.getPath(['profile'])
    const untouchedBefore = store.getPath(['nested', 'untouched'])
    const profileRuns: unknown[] = []
    const untouchedRuns: unknown[] = []

    const stopProfile = watchEffect(() => {
      profileRuns.push(store.getPath(['profile']))
    })
    const stopUntouched = watchEffect(() => {
      untouchedRuns.push(store.getPath(['nested', 'untouched']))
    })

    store.set('count', 1)
    store.set(['nested', 'active', 'count'], 2)
    store.$patch({ count: 3 })

    expect(store.getPath(['profile'])).toBe(profileBefore)
    expect(store.getPath(['nested', 'untouched'])).toBe(untouchedBefore)
    expect(store.getPath(['nested', 'active', 'count'])).toBe(2)
    expect(store.getPath(['count'])).toBe(3)
    expect(profileRuns).toHaveLength(1)
    expect(untouchedRuns).toHaveLength(1)

    stopProfile.dispose()
    stopUntouched.dispose()
  })

  it('BUG-ST-04: $reset restores Set, Map, RegExp, typed array and class instance state across repeated resets', () => {
    class Session {
      token: string
      constructor(token: string) {
        this.token = token
      }
      label() {
        return `session:${this.token}`
      }
    }

    const root = createTestRoot()
    const store = defineStore('reg-st04-reset', {
      state: () => ({
        tags: new Set(['a']),
        meta: new Map<string, { score: number }>([['k', { score: 1 }]]),
        pattern: /rue/gi,
        bytes: new Uint8Array([1, 2, 3]),
        session: new Session('initial'),
      }),
    })(root)

    store.$patch((state: any) => {
      state.tags.add('b')
      state.meta.get('k').score = 99
      state.meta.set('extra', { score: 2 })
      state.pattern.lastIndex = 5
      state.bytes[0] = 42
      state.session.token = 'changed'
    })

    expect(store.tags.has('b')).toBe(true)
    expect(store.meta.get('k')?.score).toBe(99)
    expect(store.meta.has('extra')).toBe(true)
    expect(store.bytes[0]).toBe(42)
    expect(store.session.token).toBe('changed')

    store.$reset()

    expect(Array.from(store.tags)).toEqual(['a'])
    expect(store.meta.get('k')).toEqual({ score: 1 })
    expect(store.meta.has('extra')).toBe(false)
    expect(store.pattern.lastIndex).toBe(0)
    expect(Array.from(store.bytes)).toEqual([1, 2, 3])
    expect(store.session).toBeInstanceOf(Session)
    expect(store.session.token).toBe('initial')
    expect(store.session.label()).toBe('session:initial')

    // Mutate again after first reset to confirm initialState was not shared with restored state.
    store.tags.add('c')
    store.session.token = 'changed-again'
    store.$reset()

    expect(Array.from(store.tags)).toEqual(['a'])
    expect(store.session.token).toBe('initial')
  })

  it('BUG-ST-05: path writes into a setup ref holding a class instance notify readers, effects and subscribers and support $reset', () => {
    setReactiveScheduling('sync')
    class Session {
      token = 'old'
      nested = { role: 'guest' }
    }

    const root = createTestRoot()
    const store = defineStore('reg-st05-class-ref', () => ({
      session: ref(new Session()),
    }))(root)

    const seenTokens: string[] = []
    const subscribedTokens: string[] = []
    const stopEffect = watchEffect(() => {
      seenTokens.push(store.getPath(['session', 'token']))
    })
    const unsubscribe = store.$subscribe((_m, state) => {
      subscribedTokens.push(state.session.token)
    })

    expect(store.getPath(['session', 'token'])).toBe('old')

    store.set(['session', 'token'], 'new')
    expect(store.getPath(['session', 'token'])).toBe('new')
    expect(store.session).toBeInstanceOf(Session)
    expect(seenTokens).toEqual(['old', 'new'])
    expect(subscribedTokens).toEqual(['new'])

    store.set(['session', 'nested', 'role'], 'admin')
    expect(store.getPath(['session', 'nested', 'role'])).toBe('admin')

    store.$reset()
    expect(store.getPath(['session', 'token'])).toBe('old')
    expect(store.getPath(['session', 'nested', 'role'])).toBe('guest')

    unsubscribe()
    stopEffect.dispose()
  })

  it('runs immediate and subsequent callbacks in the store root and restores the active root', () => {
    setReactiveScheduling('sync')
    const a = createTestRoot()
    const b = createTestRoot()
    attachStoreRoot(b)
    const target = defineStore('target', { state: () => ({ count: 0 }) })
    const source = defineStore('source', { state: () => ({ count: 0 }) })(a)
    source.$subscribe(
      () => {
        target().count++
        throw new Error('subscriber failed')
      },
      { immediate: true },
    )
    expect([target(a).count, target(b).count]).toEqual([1, 0])
    source.count++
    expect([target(a).count, target(b).count]).toEqual([2, 0])
    expect(target()).toBe(target(b))
  })

  it('delivers the latest snapshot once to later subscribers after a synchronous write', () => {
    setReactiveScheduling('sync')
    const store = defineStore('totals', { state: () => ({ count: 0, total: 0 }) })(createTestRoot())
    const totals: number[] = []
    store.$subscribe((_, state) => {
      if (state.total === 0) store.total = 10
      state.total = -1
    })
    store.$subscribe((_, state) => totals.push(state.total))
    store.count++
    expect(totals).toEqual([10])
    expect(store.total).toBe(10)
  })

  it.each(['unsubscribe', 'dispose'])(
    'skips pending callbacks after %s during delivery',
    action => {
      setReactiveScheduling('sync')
      const store = defineStore('cleanup', { state: () => ({ count: 0 }) })(createTestRoot())
      const pending = vi.fn()
      store.$subscribe(() => {
        if (action === 'dispose') store.$dispose()
        else unsubscribe()
      })
      const unsubscribe = store.$subscribe(pending)
      store.count++
      store.count++
      expect(pending).not.toHaveBeenCalled()
    },
  )

  it('BUG-ST-07: isolates throwing $subscribe callbacks across sync and microtask scheduling without starving siblings', async () => {
    setReactiveScheduling('sync')
    const root = createTestRoot()
    const store = defineStore('reg-st07-sub', { state: () => ({ count: 0, items: ['a'] }) })(root)
    const seen: number[] = []
    const seenItems: string[][] = []

    store.$subscribe(() => {
      throw new Error('sync subscriber failed')
    })
    store.$subscribe((_m, state) => {
      state.items.push('mutated-in-sub')
      seen.push(state.count)
    })
    store.$subscribe((_m, state) => {
      seenItems.push(state.items.slice())
    })

    store.set('count', 1)
    store.set('count', 2)

    expect(seen).toEqual([1, 2])
    expect(seenItems).toEqual([['a'], ['a']])
    expect(store.items).toEqual(['a'])

    // Verify microtask scheduling also isolates errors cleanly without unhandled rejections.
    setReactiveScheduling('microtask')
    const asyncSeen: number[] = []
    const asyncStore = defineStore('reg-st07-async', { state: () => ({ count: 0 }) })(root)
    asyncStore.$subscribe(() => {
      throw new Error('async subscriber failed')
    })
    asyncStore.$subscribe((_m, state) => {
      asyncSeen.push(state.count)
    })

    asyncStore.set('count', 10)
    await nextTick()
    asyncStore.set('count', 20)
    await nextTick()

    expect(asyncSeen).toEqual([10, 20])
  })

  it('BUG-ST-13: querySync preserves same-tick user mutations after popstate without echoing untouched URL fields', async () => {
    setReactiveScheduling('microtask')
    window.history.replaceState(null, '', '/?q=a')

    const root = createTestRoot()
    root.use(
      createQuerySync({
        stores: {
          'reg-st13-qs': {
            q: parseAsString.withDefault(''),
            page: parseAsInteger.withDefault(1),
          },
        },
      }),
    )

    const store = defineStore('reg-st13-qs', { state: () => ({ q: '', page: 1 }) })(root)
    expect(store.q).toBe('a')

    const replaceStateSpy = vi.spyOn(window.history, 'replaceState')

    // Pure popstate without user mutation should not echo back to history.
    window.history.pushState(null, '', '/?q=b')
    window.dispatchEvent(new PopStateEvent('popstate'))
    for (let i = 0; i < 3; i++) {
      await nextTick()
      await Promise.resolve()
    }
    expect(store.q).toBe('b')
    expect(replaceStateSpy).not.toHaveBeenCalled()

    // Popstate followed by same-tick user change on another field must keep both.
    window.history.pushState(null, '', '/?q=c')
    window.dispatchEvent(new PopStateEvent('popstate'))
    store.page = 5
    for (let i = 0; i < 5; i++) {
      await nextTick()
      await Promise.resolve()
    }
    expect(store.q).toBe('c')
    expect(new URLSearchParams(window.location.search).get('q')).toBe('c')
    expect(new URLSearchParams(window.location.search).get('page')).toBe('5')

    // Popstate followed by same-tick user override on the same field must flush the user value.
    window.history.pushState(null, '', '/?q=d')
    window.dispatchEvent(new PopStateEvent('popstate'))
    store.q = 'override'
    for (let i = 0; i < 5; i++) {
      await nextTick()
      await Promise.resolve()
    }
    expect(store.q).toBe('override')
    expect(new URLSearchParams(window.location.search).get('q')).toBe('override')
  })
})

describe('Store round 6', () => {
  it('T01 T02 reuses the ready instance and releases its only effect', () => {
    setReactiveScheduling('sync')
    const root = createTestRoot()
    const source = ref(0)
    const seen: number[] = []
    const cleanup = vi.fn()
    const setup = vi.fn(() => {
      onScopeDispose(cleanup)
      watchEffect(() => {
        seen.push(source.value)
      })
      return { source }
    })
    const use = defineStore('demo', setup)
    let calls = 0
    let nested: unknown
    root.use(() => {
      if (++calls === 1) {
        nested = use()
        use().$patch({ source: 1 })
      }
    })
    const outer = use(root)
    expect(nested).toBe(outer)
    expect(use(root)).toBe(outer)
    expect(setup).toHaveBeenCalledTimes(1)
    expect(calls).toBe(1)
    outer.$dispose()
    source.value = 2
    expect(source.value).toBe(2)
    expect(seen).toEqual([0, 1])
    expect(cleanup).toHaveBeenCalledTimes(1)
    source.dispose()
  })

  it('T03 keeps nested stores independent and rejects setup cycles only in the same root', () => {
    const root = createTestRoot()
    const other = createTestRoot()
    const child = defineStore('child', {})
    const same = defineStore('parent', {})
    const parent = defineStore('parent', () => {
      expect(() => same()).toThrow(/circular.*parent/i)
      return { n: 1 }
    })
    let nested: unknown
    root.use(({ id }) => {
      if (id === 'parent') nested = child()
    })
    const store = parent(root)
    expect(child(root)).toBe(nested)
    expect(same(root)).toBe(store)
    expect(same(other)).not.toBe(store)
    store.$dispose()
    expect(child(root)).toBe(nested)
  })

  it('T04 delivers new plugins once in registration order during creation and backfill', () => {
    const root = createTestRoot()
    const seen: string[] = []
    root.use(({ id }) => {
      if (id === 'a')
        root.use(({ id }) => {
          seen.push(id)
        })
    })
    root.use(({ id }) => {
      seen.push('first-' + id)
    })
    defineStore('a', {})(root)
    defineStore('b', {})(root)
    expect(seen).toEqual(['first-a', 'a', 'first-b', 'b'])
    seen.length = 0
    root.use(({ id }) => {
      if (id === 'a')
        root.use(({ id }) => {
          seen.push('last-' + id)
        })
      seen.push(id)
    })
    for (const id of ['a', 'b'])
      expect(seen.filter(x => x.endsWith(id))).toEqual([id, 'last-' + id])
  })

  it.each([true, false])('T18 T19 rolls back plugin failure with reentry=%s', reenter => {
    const root = createTestRoot()
    const use = defineStore('retry', { state: () => ({ n: 0 }) })
    const failure = Error('plugin failed')
    const cleanup = Error('cleanup failed')
    let attempts = 0
    root.use(({ store }) => {
      if (++attempts !== 1) return
      const target = reenter ? use() : store
      target.n = 7
      onScopeDispose(() => {
        throw cleanup
      })
      throw failure
    })
    expect(() => use(root)).toThrow(expect.objectContaining({ errors: [failure, cleanup] }))
    expect(root._s.size).toBe(0)
    expect(use(root).n).toBe(0)
    expect(attempts).toBe(2)
  })

  it('detaches a failed store before its cleanup creates a replacement', () => {
    const root = createTestRoot()
    const use = defineStore('replace', { state: () => ({ n: 0 }) })
    let calls = 0
    let replacement: unknown
    root.use(({ store }) => {
      if (++calls !== 1) return
      store.n = 7
      onScopeDispose(() => {
        replacement = use(root)
      })
      throw Error('plugin failed')
    })
    expect(() => use(root)).toThrow('plugin failed')
    expect(use(root)).toBe(replacement)
    expect(use(root).n).toBe(0)
    expect(calls).toBe(2)
  })

  it('keeps a replacement created during plugin disposal', () => {
    const root = createTestRoot()
    const use = defineStore('replace', {})
    let calls = 0
    let replacement: unknown
    root.use(({ store }) => {
      if (++calls === 1) {
        store.$dispose()
        replacement = use(root)
      }
    })
    expect(() => use(root)).toThrow('disposed during initialization')
    expect(use(root)).toBe(replacement)
    expect(calls).toBe(2)
  })
})
