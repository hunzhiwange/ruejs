// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { type FC, nextTick, useApp } from '@rue-js/rue'

import {
  NavigationFailureType,
  RouterLink,
  RouterView,
  createMemoryHistory,
  createRouter,
  createWebHashHistory,
  createWebHistory,
  isNavigationFailure,
  useAsyncRouteComponent,
} from '../src'

const EmptyPage: FC = () => null

const flushAsync = async (cycles = 4) => {
  for (let i = 0; i < cycles; i += 1) {
    await nextTick()
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

const click = (el: Element) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
  el.dispatchEvent(event)
  return event
}

const captureUnhandled = () => {
  const saved = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection')
  const reasons: unknown[] = []
  const onUnhandled = (reason: unknown) => {
    reasons.push(reason)
  }
  process.on('unhandledRejection', onUnhandled)
  return {
    reasons,
    restore: () => {
      process.off('unhandledRejection', onUnhandled)
      saved.forEach(listener => process.on('unhandledRejection', listener as any))
    },
  }
}

afterEach(() => {
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

describe('router round-2 regressions', () => {
  it('BUG-RT-01: matches and settles spaces and non-ASCII percent-encoded paths in createWebHistory', async () => {
    window.history.replaceState(null, '', '/')
    const routes = [
      { path: '/', name: 'home', component: EmptyPage },
      { path: '/docs/:slug', name: 'doc', component: EmptyPage },
      { path: '/关于', name: 'about', component: EmptyPage },
    ]
    const router = createRouter({ history: createWebHistory(), routes })
    try {
      await expect(router.push('/docs/hello world')).resolves.toBeUndefined()
      expect(router.route.get()?.params).toEqual({ slug: 'hello world' })

      const duplicate = await router.push('/docs/hello%20world')
      expect(isNavigationFailure(duplicate, NavigationFailureType.duplicated)).toBe(true)

      await expect(router.push({ name: 'doc', params: { slug: 'a/b c' } })).resolves.toBeUndefined()
      expect(router.route.get()?.params).toEqual({ slug: 'a/b c' })

      await expect(router.push('/关于')).resolves.toBeUndefined()
      expect(router.route.get()?.name).toBe('about')
    } finally {
      router.dispose()
    }

    window.history.replaceState(null, '', '/关于')
    const initialRouter = createRouter({ history: createWebHistory(), routes })
    try {
      expect(initialRouter.route.get()?.name).toBe('about')
    } finally {
      initialRouter.dispose()
    }
  })

  it('decodes raw captures once after an encoded static prefix', async () => {
    const prefix = encodeURIComponent('📁文档%')
    const router = createRouter({
      history: createMemoryHistory(`/${prefix}/%252F`),
      routes: [{ path: '/📁文档%/:id', name: 'doc', component: EmptyPage }],
    })
    try {
      expect(router.route.get()?.params.id).toBe('%2F')
      for (const id of ['/', '%2F']) {
        await expect(router.push({ name: 'doc', params: { id } })).resolves.toBeUndefined()
        expect(router.history.location()).toBe(`/📁文档%/${encodeURIComponent(id)}`)
        expect(router.route.get()?.params.id).toBe(id)
      }
      await router.replace(`/${prefix}/%ZZ?q=1#part`)
      expect(router.route.get()?.params.id).toBe('%ZZ')
      expect(router.history.location()).toBe(`/${prefix}/%ZZ?q=1#part`)
    } finally {
      router.dispose()
    }
  })

  it('BUG-RT-02: isReady waits for in-flight async guard and lazy component navigations', async () => {
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/guarded', component: EmptyPage },
      ],
    })
    router.beforeEach(async () => {
      await new Promise(resolve => setTimeout(resolve, 10))
    })
    try {
      void router.push('/guarded')
      await router.isReady()
      expect(router.currentPath.get()).toBe('/guarded')
    } finally {
      router.dispose()
    }

    let resolveLazy: ((value: { default: FC }) => void) | undefined
    const Lazy = useAsyncRouteComponent(
      () =>
        new Promise(resolve => {
          resolveLazy = resolve
        }),
    )
    const lazyRouter = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/lazy', component: Lazy },
      ],
    })
    try {
      void lazyRouter.push('/lazy')
      let readyResolved = false
      const ready = lazyRouter.isReady().then(() => {
        readyResolved = true
      })
      await flushAsync(2)
      expect(readyResolved).toBe(false)
      resolveLazy?.({ default: EmptyPage })
      await ready
      expect(readyResolved).toBe(true)
      expect(lazyRouter.currentPath.get()).toBe('/lazy')
    } finally {
      lazyRouter.dispose()
    }
  })

  it('BUG-RT-03: isReady on a committed route preserves route identity and emits rue:page-load', async () => {
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/target', component: EmptyPage },
      ],
    })
    const pageLoads: string[] = []
    const onPageLoad = (event: Event) => {
      const path = (event as CustomEvent).detail.to?.path
      if (path === '/target') {
        pageLoads.push(path)
      }
    }
    await flushAsync()
    document.addEventListener('rue:page-load', onPageLoad)
    try {
      await router.push('/target')
      const committed = router.route.get()
      await router.isReady()
      expect(router.route.get()).toBe(committed)
      await flushAsync()
      expect(pageLoads).toEqual(['/target'])
    } finally {
      document.removeEventListener('rue:page-load', onPageLoad)
      router.dispose()
    }
  })

  it('BUG-RT-04: lazy component failure during push triggers afterEach and rue:after-navigation', async () => {
    const Broken = useAsyncRouteComponent(() => Promise.reject(new Error('chunk failed')))
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/broken', component: Broken },
      ],
    })
    const after = vi.fn()
    router.afterEach(after)
    const afterEvents: unknown[] = []
    const onAfter = (event: Event) => afterEvents.push((event as CustomEvent).detail)
    document.addEventListener('rue:after-navigation', onAfter)
    try {
      await expect(router.push('/broken')).rejects.toThrow('chunk failed')
      expect(router.currentPath.get()).toBe('/')
      expect(after).toHaveBeenCalledTimes(1)
      expect(after.mock.calls[0]?.[2]).toBeInstanceOf(Error)
      expect(afterEvents).toHaveLength(1)
    } finally {
      document.removeEventListener('rue:after-navigation', onAfter)
      router.dispose()
    }
  })

  it('BUG-RT-05: popping back to the committed entry cancels a pending pop navigation', async () => {
    const history = createMemoryHistory('/')
    const router = createRouter({
      history,
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/a', component: EmptyPage },
        { path: '/b', component: EmptyPage },
      ],
    })
    try {
      await router.push('/a')
      await router.push('/b')
      router.back()
      await flushAsync()
      expect(router.currentPath.get()).toBe('/a')

      let release: (() => void) | undefined
      router.beforeEach(to =>
        to?.path === '/b'
          ? new Promise<void>(resolve => {
              release = resolve
            })
          : undefined,
      )

      history.go!(1)
      await flushAsync(1)
      router.back()
      await flushAsync(1)
      release?.()
      await flushAsync()

      expect(history.location()).toBe('/a')
      expect(router.currentPath.get()).toBe('/a')
    } finally {
      router.dispose()
    }
  })

  it('BUG-RT-06: self-unregistering beforeEach and afterEach guards do not skip the next guard', async () => {
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/a', component: EmptyPage },
        { path: '/b', component: EmptyPage },
      ],
    })
    const firstBefore = vi.fn()
    const secondBefore = vi.fn()
    const firstAfter = vi.fn()
    const secondAfter = vi.fn()

    const stopBefore = router.beforeEach(() => {
      firstBefore()
      stopBefore()
    })
    router.beforeEach(secondBefore)

    const stopAfter = router.afterEach(() => {
      firstAfter()
      stopAfter()
    })
    router.afterEach(secondAfter)

    try {
      await router.push('/a')
      expect(firstBefore).toHaveBeenCalledTimes(1)
      expect(secondBefore).toHaveBeenCalledTimes(1)
      expect(firstAfter).toHaveBeenCalledTimes(1)
      expect(secondAfter).toHaveBeenCalledTimes(1)

      await router.push('/b')
      expect(firstBefore).toHaveBeenCalledTimes(1)
      expect(secondBefore).toHaveBeenCalledTimes(2)
      expect(firstAfter).toHaveBeenCalledTimes(1)
      expect(secondAfter).toHaveBeenCalledTimes(2)
    } finally {
      router.dispose()
    }
  })

  it('BUG-RT-07: RouterLink ignores non-_self targets and download links while keeping _self navigation', async () => {
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/next', component: EmptyPage },
        { path: '/self', component: EmptyPage },
      ],
    })
    const App: FC = () => (
      <main>
        <RouterLink data-testid="blank" to="/next" target="_blank">
          Blank
        </RouterLink>
        <RouterLink data-testid="parent" to="/next" target="_parent">
          Parent
        </RouterLink>
        <RouterLink data-testid="download" to="/next" download="report.pdf">
          Download
        </RouterLink>
        <RouterLink data-testid="self" to="/self" target="_self">
          Self
        </RouterLink>
      </main>
    )
    const container = document.createElement('div')
    document.body.appendChild(container)
    const app = useApp(App).use(router)
    app.mount(container)
    try {
      for (const id of ['blank', 'parent', 'download']) {
        const anchor = container.querySelector(`[data-testid="${id}"]`)!
        let routerPrevented = false
        anchor.addEventListener('click', e => {
          routerPrevented = e.defaultPrevented
          e.preventDefault()
        })
        click(anchor)
        await flushAsync()
        expect(routerPrevented).toBe(false)
        expect(router.currentPath.get()).toBe('/')
      }

      const selfAnchor = container.querySelector('[data-testid="self"]')!
      click(selfAnchor)
      await router.isReady()
      await flushAsync()
      expect(router.currentPath.get()).toBe('/self')
    } finally {
      app.unmount()
      router.dispose()
    }
  })

  it('BUG-RT-08: escapes regex metacharacters in static route path segments', async () => {
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/files/report.pdf', name: 'report', component: EmptyPage },
        { path: '/files/a+b[1](x)', name: 'special', component: EmptyPage },
        { path: '/files/:name', name: 'file', component: EmptyPage },
      ],
    })
    try {
      await router.push('/files/reportXpdf')
      expect(router.route.get()?.name).toBe('file')
      expect(router.route.get()?.params).toEqual({ name: 'reportXpdf' })

      await router.push('/files/report.pdf')
      expect(router.route.get()?.name).toBe('report')

      await router.push('/files/a+b[1](x)')
      expect(router.route.get()?.name).toBe('special')
    } finally {
      router.dispose()
    }
  })

  it('BUG-RT-09: unmounting an app preserves router reusability across remounts for memory and web history', async () => {
    const history = createMemoryHistory('/')
    const router = createRouter({
      history,
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/a', component: EmptyPage },
      ],
    })
    const first = document.createElement('div')
    const second = document.createElement('div')
    document.body.append(first, second)

    const app1 = useApp(RouterView).use(router)
    app1.mount(first)
    app1.unmount()

    const app2 = useApp(RouterView).use(router)
    app2.mount(second)
    try {
      await router.push('/a')
      router.back()
      await flushAsync()
      expect(history.location()).toBe('/')
      expect(router.currentPath.get()).toBe('/')
    } finally {
      app2.unmount()
      router.dispose()
    }

    // Also verify web history remount re-attaches popstate listener cleanly.
    window.history.replaceState(null, '', '/')
    const webRouter = createRouter({
      history: createWebHistory(),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/b', component: EmptyPage },
      ],
    })
    const webApp1 = useApp(RouterView).use(webRouter)
    webApp1.mount(first)
    webApp1.unmount()

    const webApp2 = useApp(RouterView).use(webRouter)
    webApp2.mount(second)
    try {
      await webRouter.push('/b')
      window.history.back()
      await flushAsync()
      expect(webRouter.currentPath.get()).toBe('/')
    } finally {
      webApp2.unmount()
      webRouter.dispose()
    }
  })

  it('BUG-RT-10: createWebHashHistory initializes "#/" via replaceState without adding history entries', () => {
    window.history.replaceState(null, '', '/')
    const before = window.history.length
    const history = createWebHashHistory()
    try {
      expect(window.location.hash).toBe('#/')
      expect(window.history.length).toBe(before)
    } finally {
      history.destroy?.()
    }
  })

  it('BUG-RT-11: throwing or rejecting scrollBehavior still dispatches rue:page-load without unhandled rejection', async () => {
    const capture = captureUnhandled()
    const pageLoads: string[] = []
    const onPageLoad = (event: Event) => {
      pageLoads.push((event as CustomEvent).detail.to?.path)
    }
    document.addEventListener('rue:page-load', onPageLoad)
    let mode: 'sync' | 'async' = 'sync'
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/a', component: EmptyPage },
        { path: '/b', component: EmptyPage },
      ],
      scrollBehavior: () => {
        if (mode === 'sync') {
          throw new Error('sync scroll failed')
        }
        return Promise.reject(new Error('async scroll failed'))
      },
    })
    try {
      await router.push('/a')
      await flushAsync()
      mode = 'async'
      await router.push('/b')
      await flushAsync()
      expect(pageLoads).toEqual(['/a', '/b'])
      expect(capture.reasons).toEqual([])
    } finally {
      document.removeEventListener('rue:page-load', onPageLoad)
      router.dispose()
      capture.restore()
    }
  })

  it('BUG-RT-12: initial lazy route load failure does not leak an unhandled rejection', async () => {
    const capture = captureUnhandled()
    const Broken = useAsyncRouteComponent(() => Promise.reject(new Error('initial chunk failed')))
    let router: ReturnType<typeof createRouter> | null = null
    try {
      router = createRouter({
        history: createMemoryHistory('/'),
        routes: [{ path: '/', component: Broken }],
      })
      await flushAsync()
      expect(capture.reasons).toEqual([])
    } finally {
      router?.dispose()
      capture.restore()
    }
  })

  it('BUG-RT-13: parent redirect to default child resolves without looping and does not hijack sibling children', async () => {
    const Layout: FC = () => null
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        {
          path: '/guide',
          component: Layout,
          redirect: '/guide/intro',
          children: [
            { path: 'intro', name: 'guide-intro', component: EmptyPage },
            { path: 'advanced', name: 'guide-advanced', component: EmptyPage },
          ],
        },
      ],
    })
    try {
      await router.push('/guide')
      expect(router.route.get()?.name).toBe('guide-intro')

      await router.push('/guide/advanced')
      expect(router.route.get()?.name).toBe('guide-advanced')
    } finally {
      router.dispose()
    }
  })

  it('rejects named locations outside their record pattern before navigation or prefetch', async () => {
    const slugLoader = vi.fn(async () => EmptyPage)
    const scrollBehavior = vi.fn(() => false as const)
    const history = createMemoryHistory('/')
    const router = createRouter({
      history,
      scrollBehavior,
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/item/:id(\\d+)', name: 'item', component: EmptyPage },
        { path: '/item/:slug', component: useAsyncRouteComponent(slugLoader) },
      ],
    })
    try {
      await router.isReady()
      const initialRoute = router.route.get()
      const push = vi.spyOn(history, 'push')
      const replace = vi.spyOn(history, 'replace')
      scrollBehavior.mockClear()
      const invalid = { name: 'item', params: { id: 'abc' } }
      for (const navigate of [router.push, router.replace, router.prefetch]) {
        await expect(navigate(invalid)).rejects.toThrow(/Invalid params/)
      }
      expect(router.route.get()).toBe(initialRoute)
      expect(router.currentPath.get()).toBe('/')
      expect(history.location()).toBe('/')
      expect(push).not.toHaveBeenCalled()
      expect(replace).not.toHaveBeenCalled()
      expect(scrollBehavior).not.toHaveBeenCalled()
      expect(slugLoader).not.toHaveBeenCalled()

      await router.push({ name: 'item', params: { id: 12 } })
      expect(router.route.get()).toMatchObject({ name: 'item', params: { id: '12' } })
    } finally {
      router.dispose()
    }
  })

  it('validates inherited and optional named params using the same decoding as route matching', async () => {
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [
        { path: '/', component: EmptyPage },
        { path: '/old/:label', redirect: { name: 'label' }, component: EmptyPage },
        { path: '/label/:label(字[^/]+)/:id(\\d+)?', name: 'label', component: EmptyPage },
      ],
    })
    try {
      const label = '字%2F'
      await router.push('/old/' + encodeURIComponent(label))
      expect(router.route.get()).toMatchObject({ name: 'label', params: { label, id: '' } })
      await router.replace({ name: 'label', params: { label, id: 0 } })
      expect(router.history.location()).toBe('/label/' + encodeURIComponent(label) + '/0')
      expect(router.route.get()?.params).toEqual({ label, id: '0' })
    } finally {
      router.dispose()
    }
  })
})
