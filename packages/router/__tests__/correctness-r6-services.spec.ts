// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick, ref, setReactiveScheduling, signal, watchEffect } from '@rue-js/rue'
import type { NavigationLifecycleDetail } from '../src/navigation-lifecycle'
import { createRouter, createMemoryHistory } from '../src'
import {
  createStore,
  defineStore,
  createQuerySync,
  parseAsInteger,
  parseAsJson,
  storeToRefs,
} from '../../store/src'
const clean: (() => void)[] = []
const initialUrl = location.href

function root() {
  const stores = createStore()
  clean.push(() => stores.dispose())
  return stores
}

beforeEach(() => {
  setReactiveScheduling('sync')
})
afterEach(() => {
  while (clean.length) clean.pop()!()
  vi.restoreAllMocks()
  vi.useRealTimers()
  history.replaceState(null, '', initialUrl)
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

function navigation() {
  const h = createMemoryHistory('/')
  const r = createRouter({
    history: h,
    routes: ['/', '/a', '/b'].map(path => ({ path, component: () => null })),
    scrollBehavior: () => false,
  })
  clean.push(() => r.dispose())
  return { r, h }
}

function events(name: string) {
  const details: NavigationLifecycleDetail[] = []
  const record = (event: Event) => {
    details.push((event as CustomEvent<NavigationLifecycleDetail>).detail)
  }
  document.addEventListener(name, record)
  clean.push(() => document.removeEventListener(name, record))
  return details
}

it.each([
  ['G09', '/a', 'abort', '/a', 'aborted'],
  ['G10', '/missing', 'allow', '/', 'ok'],
])('%s back from %s with %s', async (_, from, mode, path, outcome) => {
  const { r, h } = navigation()
  await r.push(from)
  expect(r.currentPath.get()).toBe(from)
  const ends = events('rue:after-navigation')
  r.beforeEach(() => mode === 'allow')
  h.back!()
  await r.isReady()
  expect([
    h.location(),
    r.currentPath.get(),
    ends.map(({ failure }) =>
      failure instanceof Error ? failure.message : (failure?.type ?? 'ok'),
    ),
  ]).toEqual([path, path, [outcome]])
})

it('G12 only announces the last page from /a to /b', async () => {
  vi.useFakeTimers()
  const { r } = navigation()
  const loads = events('rue:page-load')
  await r.push('/a')
  await r.push('/b')
  await nextTick()
  await vi.runAllTimersAsync()
  expect(loads.map(detail => detail.to?.path ?? null)).toEqual(['/b'])
  expect(r.currentPath.get()).toBe('/b')
})

for (const [id, phase] of [
  ['G17', 'second'],
  ['G18', 'after'],
] as const) {
  it(id + ' ' + phase + ' guard reads do not attach to an initiating reactive effect', async () => {
    const { r } = navigation()
    const external = signal(0)
    clean.push(() => external.dispose())
    const reads: number[] = []
    if (phase === 'second') {
      r.beforeEach(() => true)
      r.beforeEach(() => {
        reads.push(external.get())
        return false
      })
    } else {
      r.beforeEach(() => false)
      r.afterEach(() => {
        reads.push(external.get())
      })
    }
    let runs = 0
    const watcher = watchEffect(() => {
      runs++
      void r.push('/a')
    })
    clean.push(() => watcher.dispose())
    await r.isReady()
    external.set(1)
    await nextTick()
    await r.isReady()
    expect(reads).toEqual([0])
    expect(runs).toBe(1)
  })
}

it('G19 afterEach throwing once during back does not split the committed path and history', async () => {
  const { r, h } = navigation()
  await r.push('/a')
  const observer = vi.fn().mockImplementationOnce(() => {
    throw Error('listener')
  })
  r.afterEach(observer)
  h.back!()
  await r.isReady().catch(() => {})
  expect(observer).toHaveBeenCalled()
  expect([h.location(), r.currentPath.get()]).toEqual(['/', '/'])
})

it('T03 accessing another store inside a plugin preserves both instances', () => {
  const r = root(),
    useName = defineStore('name', { state: () => ({ q: 'ok' }) })
  let nested: ReturnType<typeof useName> | undefined
  r.use(({ id }) => {
    if (id === 'demo') nested = useName(r)
  })
  const use = defineStore('demo', { state: () => ({ n: 0 }) })
  const a = use(r)
  expect([a === use(r), nested === useName(r)]).toEqual([true, true])
})

it('T06 applying the same descriptor before first access observes the plugin source', () => {
  const r = root(),
    source = ref(7)
  clean.push(() => source.dispose())
  r.use(() => ({
    get count() {
      return source.value
    },
    set count(v: number) {
      source.value = v
    },
  }))
  const s = defineStore('a', { state: () => ({ count: 1 }) })(r)
  const b = storeToRefs(s).count!
  const first = b.value
  source.value = 9
  expect([s.count, first, b.value]).toEqual([9, 7, 9])
})

it('T14 repeated reads of a missing field update after adding it', () => {
  const s = defineStore('demo', { state: () => ({ n: 1 }) })(root())
  expect(s.getPath('other')).toBeUndefined()
  s.$patch({ other: 2 })
  expect(s.getPath('other')).toBe(2)
})

it('T15 a URL write followed by popstate restores the initial query default', async () => {
  history.replaceState(null, '', '/items')
  const r = root()
  r.use(createQuerySync({ stores: { demo: { page: parseAsInteger.withDefault(1) } } }))
  const s = defineStore('demo', { state: () => ({ page: 1 }) })(r)
  s.page = 3
  await nextTick()
  await Promise.resolve()
  expect(location.search).toBe('?page=3')
  history.replaceState(null, '', '/items')
  window.dispatchEvent(new PopStateEvent('popstate'))
  expect(s.page).toBe(1)
})

it('T17 an unchanged query field does not write after an unrelated store update', async () => {
  history.replaceState(null, '', '/items?x=%5B1%5D')
  const r = root()
  r.use(createQuerySync({ stores: { demo: { x: parseAsJson<number[]>() } } }))
  const s = defineStore('demo', { state: () => ({ x: [], n: 0 }) })(r)
  expect(s.x).toEqual([1])
  const spy = vi.spyOn(history, 'replaceState')
  s.n++
  await nextTick()
  await Promise.resolve()
  expect(spy).not.toHaveBeenCalled()
})

it('T19 a plugin failure without reentry leaves no partially initialized state', () => {
  const r = root()
  const use = defineStore('a', { state: () => ({ n: 0 }) })
  let fail = true
  r.use(({ store }) => {
    if (fail) {
      fail = false
      store.n = 7
      throw Error('setup failed')
    }
  })
  expect(() => use(r)).toThrow('setup failed')
  expect(use(r).n).toBe(0)
})
