// @vitest-environment jsdom

import { onTestFinished, afterEach, describe, expect, it, vi } from 'vitest'
import { type FC, setReactiveScheduling, watchEffect, nextTick, useApp } from '@rue-js/rue'

import {
  NavigationFailureType,
  type NavigationLifecycleDetail,
  RouterView,
  createMemoryHistory,
  createRouter,
  useAsyncRouteComponent,
} from '../src'

const listeners: Array<() => void> = []

const listen = (name: string, callback: (event: CustomEvent<any>) => void) => {
  const listener = callback as EventListener
  document.addEventListener(name, listener)
  listeners.push(() => document.removeEventListener(name, listener))
}

const flushPageLoad = async () => {
  await nextTick()
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

afterEach(() => {
  listeners.splice(0).forEach(dispose => dispose())
  document.body.innerHTML = ''
  document.title = ''
})

describe('router navigation lifecycle', () => {
  it('publishes matching paths before a synchronous subscriber replaces the route', async ({
    onTestFinished,
  }) => {
    setReactiveScheduling('sync')
    onTestFinished(() => setReactiveScheduling('frame'))
    const history = createMemoryHistory('/')
    const router = createRouter({
      history,
      routes: ['/', '/a', '/b'].map(path => ({ path, component: () => null })),
    })
    onTestFinished(() => router.dispose())
    const snapshots: Array<[string, string, string | undefined]> = []
    const completed: unknown[] = []
    router.afterEach((to, _from, failure) => {
      completed.push([to?.path, failure && 'type' in failure ? failure.type : undefined])
    })
    let nested: ReturnType<typeof router.replace> | undefined
    const effect = watchEffect(() => {
      const path = router.currentPath.get()
      snapshots.push([history.location(), path, router.route.get()?.path])
      if (path === '/a') nested = router.replace('/b')
    })
    onTestFinished(() => effect.dispose())
    await expect(router.push('/a')).resolves.toMatchObject({ type: 'cancelled' })
    await expect(nested).resolves.toBeUndefined()
    expect(snapshots[0]).toEqual(['/', '/', '/'])
    expect(snapshots).toContainEqual(['/a', '/a', '/a'])
    for (const [href, path, matched] of snapshots) {
      expect([href, matched]).toEqual([path, path])
    }
    expect([history.location(), router.currentPath.get(), router.route.get()?.path]).toEqual([
      '/b',
      '/b',
      '/b',
    ])
    expect(completed).toHaveLength(2)
    expect(completed).toContainEqual(['/a', 'cancelled'])
    expect(completed).toContainEqual(['/b', undefined])
  })

  it('resolves each redirect once before continuing through guards and lazy loading', async ({
    onTestFinished,
  }) => {
    const calls: string[] = []
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: () => null },
        {
          path: '/start',
          redirect: () => {
            calls.push('redirect')
            return '/guarded'
          },
        },
        {
          path: '/guarded',
          beforeEnter: () => {
            calls.push('guard')
            return '/lazy'
          },
        },
        {
          path: '/lazy',
          component: useAsyncRouteComponent(async () => {
            calls.push('load')
            return () => null
          }),
        },
      ],
    })
    onTestFinished(() => router.dispose())
    await router.push('/start')
    expect(router.currentPath.get()).toBe('/lazy')
    expect(calls).toEqual(['redirect', 'guard', 'load'])
  })

  it('emits success events around DOM flush and announces and focuses the new page', async () => {
    const events: string[] = []
    const Home: FC = () => <main data-testid="page">Home</main>
    const Guide: FC = () => <main data-testid="page">Guide DOM</main>
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: Home, meta: { title: 'Home title' } },
        { path: '/guide', component: Guide, meta: { title: 'Guide title' } },
      ],
    })
    const container = document.createElement('div')
    document.body.appendChild(container)
    useApp(RouterView).use(router).mount(container)
    await flushPageLoad()

    listen('rue:before-navigation', event => {
      events.push(
        `before:${event.detail.from?.path}->${event.detail.to?.path}:${event.detail.type}`,
      )
    })
    listen('rue:after-navigation', event => {
      events.push(
        `after:${event.detail.from?.path}->${event.detail.to?.path}:${event.detail.failure ? 'failed' : 'ok'}`,
      )
    })
    listen('rue:page-load', event => {
      events.push(
        `load:${event.detail.to?.path}:${container.querySelector('[data-testid="page"]')?.textContent}`,
      )
    })

    await router.push('/guide')
    expect(events).toEqual(['before:/->/guide:push', 'after:/->/guide:ok'])
    await flushPageLoad()

    expect(events).toEqual(['before:/->/guide:push', 'after:/->/guide:ok', 'load:/guide:Guide DOM'])
    const announcer = document.querySelector('[data-rue-route-announcer]')
    expect(announcer?.getAttribute('aria-live')).toBe('assertive')
    expect(announcer?.textContent).toBe('Guide title')
    expect(document.activeElement).toBe(container.querySelector('[data-testid="page"]'))
  })

  it('prefers document.title for announcements and preserves an existing focus target', async () => {
    const Page: FC = ({ children }: any) => <main data-testid="page">{children}</main>
    const App: FC = () => (
      <div>
        <input data-testid="search" />
        <RouterView />
      </div>
    )
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: () => <Page>Home</Page> },
        { path: '/next', component: () => <Page>Next</Page>, meta: { title: 'Meta title' } },
      ],
    })
    const container = document.createElement('div')
    document.body.appendChild(container)
    useApp(App).use(router).mount(container)
    await flushPageLoad()
    const search = container.querySelector('[data-testid="search"]') as HTMLInputElement
    search.focus()
    document.title = 'Document title'

    await router.push('/next')
    await flushPageLoad()

    expect(document.querySelector('[data-rue-route-announcer]')?.textContent).toBe('Document title')
    expect(document.activeElement).toBe(search)
  })

  it('emits failure after events without page-load for duplicate and aborted navigation', async () => {
    const events: string[] = []
    const Page: FC = () => null
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: Page },
        { path: '/blocked', component: Page, beforeEnter: () => false },
      ],
    })
    for (const name of ['rue:before-navigation', 'rue:after-navigation', 'rue:page-load']) {
      listen(name, event => {
        events.push(
          `${name}:${event.detail.failure?.type ?? 'ok'}:${event.detail.to?.path ?? 'missing'}`,
        )
      })
    }

    const duplicated = await router.push('/')
    const aborted = await router.push('/blocked')
    await flushPageLoad()

    expect(duplicated?.type).toBe(NavigationFailureType.duplicated)
    expect(aborted?.type).toBe(NavigationFailureType.aborted)
    expect(events).toEqual([
      'rue:before-navigation:ok:/',
      'rue:after-navigation:duplicated:/',
      'rue:before-navigation:ok:/blocked',
      'rue:after-navigation:aborted:/blocked',
    ])
  })

  it('reports a stale lazy navigation as cancelled without loading its page', async () => {
    const events: string[] = []
    let resolveSlow: ((value: { default: FC }) => void) | undefined
    const Slow = useAsyncRouteComponent(
      () =>
        new Promise(resolve => {
          resolveSlow = resolve
        }),
    )
    const Page: FC = () => null
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: Page },
        { path: '/slow', component: Slow },
        { path: '/fast', component: Page },
      ],
    })
    listen('rue:before-navigation', event => events.push(`before:${event.detail.to?.path}`))
    listen('rue:after-navigation', event =>
      events.push(`after:${event.detail.to?.path}:${event.detail.failure?.type ?? 'ok'}`),
    )
    listen('rue:page-load', event => events.push(`load:${event.detail.to?.path}`))

    const slowNavigation = router.push('/slow')
    await Promise.resolve()
    await router.push('/fast')
    await flushPageLoad()
    resolveSlow?.({ default: Page })
    await slowNavigation
    await flushPageLoad()

    expect(events).toEqual([
      'before:/slow',
      'before:/fast',
      'after:/fast:ok',
      'load:/fast',
      'after:/slow:cancelled',
    ])
  })
})

// 六轮审计 G07–G12
it.each([
  ['G07', '/missing', 'abort'],
  ['G08', '/missing', 'throw'],
  ['G09', '/a', 'abort'],
  ['G10', '/missing', 'allow'],
])('%s back from %s when guards %s', async (_id, from, mode) => {
  const history = createMemoryHistory('/')
  const router = createRouter({
    history,
    routes: ['/', '/a'].map(path => ({ path, component: () => null })),
  })
  onTestFinished(() => router.dispose())
  await router.push(from)
  const previous = router.route.get()
  if (from === '/missing') expect(previous).toBeNull()
  const ends: NavigationLifecycleDetail[] = []
  listen('rue:after-navigation', event => ends.push(event.detail))
  const error = new Error('guard failed')
  router.beforeEach(() => {
    if (mode === 'throw') throw error
    return mode === 'allow'
  })
  router.back()
  await router.isReady()
  const path = mode === 'allow' ? '/' : from
  expect([history.location(), router.currentPath.get()]).toEqual([path, path])
  if (mode === 'allow') expect(router.route.get()?.path).toBe('/')
  else expect(router.route.get()).toBe(previous)
  expect(ends).toHaveLength(1)
  expect(ends[0]).toMatchObject({ type: 'pop', to: { path: '/' }, from: previous })
  if (mode === 'throw') {
    expect(ends[0].failure).toBe(error)
  } else if (mode === 'abort') {
    expect(ends[0].failure).toMatchObject({ type: NavigationFailureType.aborted })
  } else {
    expect(ends[0].failure).toBeUndefined()
  }
})

it.each([
  ['G11', '/missing-one', '/missing-two'],
  ['G12', '/a', '/b'],
])('%s only loads the last committed page from %s to %s', async (id, first, last) => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  onTestFinished(() => {
    scroll.mockRestore()
  })
  let release!: () => void
  const pending = new Promise<void>(resolve => {
    release = resolve
  })
  const router = createRouter({
    history: createMemoryHistory('/'),
    routes: ['/', '/a', '/b'].map(path => ({ path, component: () => null })),
    scrollBehavior: async () => {
      const top = router.currentPath.get() === first ? 1 : 2
      await pending
      return { left: 0, top }
    },
  })
  onTestFinished(() => router.dispose())
  const loads: NavigationLifecycleDetail[] = []
  listen('rue:page-load', event => loads.push(event.detail))
  await router.push(first)
  await nextTick()
  await router.push(last)
  release()
  document.title = last
  router.beforeEach(() => false)
  await expect(router.push('/')).resolves.toMatchObject({ type: NavigationFailureType.aborted })
  await nextTick()
  await vi.runAllTimersAsync()
  expect(router.currentPath.get()).toBe(last)
  expect(scroll).toHaveBeenCalledTimes(1)
  expect(scroll).toHaveBeenCalledWith({ left: 0, top: 2 })
  expect(document.querySelector('[data-rue-route-announcer]')?.textContent).toBe(last)
  expect(loads.map(({ to, from }) => [to?.path, from?.path])).toEqual([
    id === 'G11' ? [undefined, undefined] : [last, first],
  ])
})

it('restores an unmatched entry when a pop redirect fails to load', async () => {
  const history = createMemoryHistory('/')
  const error = new Error('load failed')
  const router = createRouter({
    history,
    routes: [
      { path: '/', component: () => null },
      {
        path: '/lazy',
        component: useAsyncRouteComponent(async () => {
          throw error
        }),
      },
    ],
  })
  onTestFinished(() => router.dispose())
  await router.push('/missing')
  router.beforeEach(to => (to?.path === '/' ? '/lazy' : true))
  const ends: NavigationLifecycleDetail[] = []
  listen('rue:after-navigation', event => ends.push(event.detail))
  router.back()
  await router.isReady()
  expect([history.location(), router.currentPath.get(), router.route.get()]).toEqual([
    '/missing',
    '/missing',
    null,
  ])
  expect(ends).toHaveLength(1)
  expect(ends[0].failure).toBe(error)
})

it('skips page-load when focusing main commits another page', async () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const router = createRouter({
    history: createMemoryHistory('/'),
    routes: [{ path: '/', component: () => null }],
    scrollBehavior: () => false,
  })
  onTestFinished(() => router.dispose())
  const main = document.createElement('main')
  document.body.append(main)
  main.addEventListener('focus', () => void router.push('/second'), { once: true })
  const loads: string[] = []
  listen('rue:page-load', () => loads.push(router.currentPath.get()))
  await router.push('/first')
  await nextTick()
  await vi.runAllTimersAsync()
  expect(loads).toEqual(['/second'])
})
