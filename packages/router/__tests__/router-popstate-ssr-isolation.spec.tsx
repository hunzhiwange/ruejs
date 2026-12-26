// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { type FC, nextTick, useApp } from '@rue-js/rue'

import {
  NavigationFailureType,
  RouterView,
  createMemoryHistory,
  createRouter,
  createWebHashHistory,
  createWebHistory,
  isNavigationFailure,
} from '../src'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const EmptyPage: FC = () => null

const flushAsync = async (cycles = 4) => {
  for (let i = 0; i < cycles; i += 1) {
    await nextTick()
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

const currentBrowserHref = () =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`

const routerSourceDeps = () => ({
  'router.tsx': readFileSync(resolve(import.meta.dirname, '../src/index.tsx'), 'utf8'),
  'prefetch.ts': readFileSync(resolve(import.meta.dirname, '../src/prefetch.ts'), 'utf8'),
  'navigation-lifecycle.ts': readFileSync(
    resolve(import.meta.dirname, '../src/navigation-lifecycle.ts'),
    'utf8',
  ),
  'scroll.ts': readFileSync(resolve(import.meta.dirname, '../src/scroll.ts'), 'utf8'),
  'view-transitions.ts': readFileSync(
    resolve(import.meta.dirname, '../src/view-transitions.ts'),
    'utf8',
  ),
})

afterEach(() => {
  document.body.innerHTML = ''
  delete (document as any).startViewTransition
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('router popstate rollback, percent-encoding tolerance, view transitions, and SSR isolation', () => {
  it('settles a waiting guard on dispose and protects a replacement router sharing history', async ({
    onTestFinished,
  }) => {
    const history = createMemoryHistory('/')
    const routes = ['/', '/a', '/b'].map(path => ({ path, component: EmptyPage }))
    const stale = createRouter({ history, routes })
    let rejectGuard!: (reason: Error) => void
    stale.beforeEach(
      () =>
        new Promise<boolean>((_, reject) => {
          rejectGuard = reject
        }),
    )
    const waiting = stale.push('/a')
    stale.dispose()
    const active = createRouter({ history, routes })
    onTestFinished(() => active.dispose())
    await active.push('/b')
    await expect(waiting).resolves.toMatchObject({ type: 'cancelled' })
    rejectGuard(new Error('late guard rejection'))
    await expect(stale.push('/a')).resolves.toMatchObject({ type: 'cancelled' })
    await expect(stale.replace('/a')).resolves.toMatchObject({ type: 'cancelled' })
    stale.back()
    await active.isReady()
    expect([history.location(), active.currentPath.get(), active.route.get()?.path]).toEqual([
      '/b',
      '/b',
      '/b',
    ])
  })

  it('settles a queued view transition once when disposed', async () => {
    let update!: () => void
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: (callback: () => void) => {
        update = callback
        return {}
      },
    })
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: ['/', '/a'].map(path => ({ path, component: EmptyPage })),
      viewTransitions: true,
    })
    const after = vi.fn()
    router.afterEach(after)
    const navigation = router.push('/a')
    router.dispose()
    await expect(navigation).resolves.toMatchObject({ type: 'cancelled' })
    update()
    expect(after).toHaveBeenCalledTimes(1)
    expect(router.currentPath.get()).toBe('/')
  })

  it('restores full query and hash without overwriting previous history entry when popstate is aborted', async () => {
    window.history.replaceState(null, '', '/cart')

    const routes = [
      { path: '/cart', name: 'cart', component: EmptyPage },
      { path: '/checkout', name: 'checkout', component: EmptyPage },
    ]

    const webHistory = createWebHistory()
    const router = createRouter({ history: webHistory, routes })

    try {
      await router.push('/checkout?cart=42#pay')
      expect(currentBrowserHref()).toBe('/checkout?cart=42#pay')
      expect(router.currentPath.get()).toBe('/checkout')

      const stopGuard = router.beforeEach(() => false)
      const replaceSpy = vi.spyOn(window.history, 'replaceState')

      window.history.back()
      await flushAsync()

      expect(router.currentPath.get()).toBe('/checkout')
      expect(currentBrowserHref()).toBe('/checkout?cart=42#pay')
      expect(replaceSpy).not.toHaveBeenCalled()

      // Previous history entry (/cart) must remain intact when guard is later removed.
      stopGuard()
      window.history.back()
      await flushAsync()

      expect(router.currentPath.get()).toBe('/cart')
      expect(currentBrowserHref()).toBe('/cart')
    } finally {
      ;(router as any).dispose?.()
    }

    // Verify the same rollback fidelity on createMemoryHistory.
    const memoryHistory = createMemoryHistory('/cart')
    const memoryRouter = createRouter({ history: memoryHistory, routes })
    try {
      await memoryRouter.push('/checkout?cart=42#pay')
      const stopMemoryGuard = memoryRouter.beforeEach(() => false)

      memoryRouter.back()
      await flushAsync()

      expect(memoryRouter.currentPath.get()).toBe('/checkout')
      expect(memoryHistory.location()).toBe('/checkout?cart=42#pay')

      stopMemoryGuard()
      memoryRouter.back()
      await flushAsync()

      expect(memoryRouter.currentPath.get()).toBe('/cart')
      expect(memoryHistory.location()).toBe('/cart')
    } finally {
      ;(memoryRouter as any).dispose?.()
    }
  })

  it('handles malformed percent-encoded params without uncaught URIError and still runs afterEach', async () => {
    const routes = [
      { path: '/', name: 'home', component: EmptyPage },
      { path: '/users/:id', name: 'user', component: EmptyPage },
    ]
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes,
    })
    const afterEachSpy = vi.fn()
    router.afterEach(afterEachSpy)

    try {
      await expect(router.push('/users/100%')).resolves.toBeUndefined()
      expect(router.currentPath.get()).toBe('/users/100%')
      expect(router.route.get()?.params).toEqual({ id: '100%' })
      expect(afterEachSpy).toHaveBeenCalledTimes(1)
      expect(afterEachSpy.mock.calls[0]?.[0]?.path).toBe('/users/100%')

      // Initializing directly on a malformed percent-encoded URL must not throw URIError.
      const initialRouter = createRouter({
        history: createMemoryHistory('/users/100%'),
        routes,
      })
      expect(initialRouter.currentPath.get()).toBe('/users/100%')
      expect(initialRouter.route.get()?.params).toEqual({ id: '100%' })
      ;(initialRouter as any).dispose?.()

      // Popstate to a malformed percent-encoded URL must not cause unhandled rejection.
      const unhandled: unknown[] = []
      const onUnhandled = (reason: unknown) => unhandled.push(reason)
      process.on('unhandledRejection', onUnhandled)
      try {
        window.history.replaceState(null, '', '/')
        const webRouter = createRouter({ history: createWebHistory(), routes })
        const webAfterEach = vi.fn()
        webRouter.afterEach(webAfterEach)
        try {
          window.history.pushState(null, '', '/users/%E0%A4%A')
          window.dispatchEvent(new PopStateEvent('popstate'))
          await flushAsync()

          expect(unhandled).toEqual([])
          expect(webAfterEach).toHaveBeenCalledTimes(1)
          expect(webRouter.route.get()?.params).toEqual({ id: '%E0%A4%A' })
        } finally {
          ;(webRouter as any).dispose?.()
        }
      } finally {
        process.off('unhandledRejection', onUnhandled)
      }
    } finally {
      ;(router as any).dispose?.()
    }
  })

  it('ignores stale ViewTransition commit and cleans up window history listeners on dispose', async () => {
    const callbacks: Array<() => void> = []
    ;(document as any).startViewTransition = vi.fn((callback: () => void) => {
      callbacks.push(callback)
      return {
        ready: Promise.resolve(),
        finished: Promise.resolve(),
        updateCallbackDone: Promise.resolve(),
      }
    })

    const routes = [
      { path: '/', component: EmptyPage },
      { path: '/a', component: EmptyPage },
      { path: '/b', component: EmptyPage },
    ]
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes,
      viewTransitions: true,
    })

    try {
      const navA = router.push('/a')
      await Promise.resolve()
      const navB = router.push('/b')
      await Promise.resolve()

      expect(callbacks).toHaveLength(2)

      // Commit the newer navigation (/b) first.
      callbacks[1]?.()
      await expect(navB).resolves.toBeUndefined()
      expect(router.currentPath.get()).toBe('/b')
      expect(router.route.get()?.path).toBe('/b')

      // Stale transition callback for /a fires later and must NOT roll back /b to /a.
      callbacks[0]?.()
      const staleResult = await navA
      expect(isNavigationFailure(staleResult, NavigationFailureType.cancelled)).toBe(true)
      expect(router.currentPath.get()).toBe('/b')
      expect(router.route.get()?.path).toBe('/b')
    } finally {
      ;(router as any).dispose?.()
    }

    // Verify window popstate listener cleanup on router.dispose().
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    window.history.replaceState(null, '', '/')

    const webHistory = createWebHistory()
    const webRouter = createRouter({ history: webHistory, routes })
    const popstateListener = addSpy.mock.calls.find(([type]) => type === 'popstate')?.[1]
    expect(popstateListener).toBeTypeOf('function')

    const beforeSpy = vi.fn()
    webRouter.beforeEach(beforeSpy)
    ;(webRouter as any).dispose?.()

    expect(removeSpy).toHaveBeenCalledWith('popstate', popstateListener)
    window.history.pushState(null, '', '/a')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await flushAsync()
    expect(beforeSpy).not.toHaveBeenCalled()
    expect(webRouter.currentPath.get()).toBe('/')

    // Verify window hashchange listener cleanup on hashHistory.destroy().
    addSpy.mockClear()
    removeSpy.mockClear()
    const hashHistory = createWebHashHistory()
    const hashListener = addSpy.mock.calls.find(([type]) => type === 'hashchange')?.[1]
    expect(hashListener).toBeTypeOf('function')
    ;(hashHistory as any).destroy?.()
    expect(removeSpy).toHaveBeenCalledWith('hashchange', hashListener)

    // Verify app unmount cleans up attached router's window popstate listener.
    addSpy.mockClear()
    removeSpy.mockClear()
    window.history.replaceState(null, '', '/')
    const mountedRouter = createRouter({ history: createWebHistory(), routes })
    const mountedListener = addSpy.mock.calls.find(([type]) => type === 'popstate')?.[1]
    expect(mountedListener).toBeTypeOf('function')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const app = useApp(RouterView).use(mountedRouter)
    app.mount(container)
    app.unmount()
    expect(removeSpy).toHaveBeenCalledWith('popstate', mountedListener)
  })

  it('isolates useRouter and useRoute across concurrent async SSR renders', async () => {
    const server = compileNodePlan(
      `
        import {
          RouterLink,
          RouterView,
          attachRouter,
          createMemoryHistory,
          createRouter,
          useRoute,
          useRouter,
        } from './router.tsx'

        export { attachRouter, createMemoryHistory, createRouter }

        const AsyncOrderPage = async props => {
          const routerBefore = useRouter()
          const routeBefore = useRoute()
          const beforePath = routeBefore.get()?.path
          const beforeCurrent = routerBefore.currentPath.get()
          await props.gate
          return (
            <article data-before={beforePath + '|' + beforeCurrent}>
              <span data-after={useRoute().get()?.path + '|' + useRouter().currentPath.get()}>
                {useRoute().get()?.path}
              </span>
              <RouterLink to={{ name: 'detail', params: { id: props.linkId } }}>detail</RouterLink>
            </article>
          )
        }

        export const App = props => (
          <main>
            <AsyncOrderPage gate={props.gate} linkId={props.linkId} />
          </main>
        )

        export const UninstalledCheck = () => {
          const path = useRoute().get()?.path
          return <p>{path}</p>
        }

        export const UninstalledLink = () => (
          <RouterLink to="/standalone">standalone</RouterLink>
        )

        export const createTestRouter = (initialPath, gate) =>
          createRouter({
            history: createMemoryHistory(initialPath),
            routes: [
              {
                path: '/orders/:slug',
                name: 'order',
                component: async ({ params }) => {
                  const before = useRoute().get()?.path
                  if (gate) await gate
                  return (
                    <section data-view-before={before} data-view-after={useRoute().get()?.path}>
                      {params.slug}
                    </section>
                  )
                },
              },
              { path: '/detail/:id', name: 'detail', component: () => <p>detail</p> },
            ],
          })

        export const ViewApp = () => <RouterView />
      `,
      'server',
      false,
      routerSourceDeps(),
    )

    const routerA = server.createTestRouter('/orders/alpha')
    const routerB = server.createTestRouter('/orders/beta')

    let releaseA!: () => void
    let releaseB!: () => void
    const gateA = new Promise<void>(resolve => {
      releaseA = resolve
    })
    const gateB = new Promise<void>(resolve => {
      releaseB = resolve
    })

    const renderA = server.renderToString(server.App, {
      install() {
        server.attachRouter(routerA)
      },
      props: { gate: gateA, linkId: 'a' },
    })
    const renderB = server.renderToString(server.App, {
      install() {
        server.attachRouter(routerB)
      },
      props: { gate: gateB, linkId: 'b' },
    })

    // Resolve B before A so request B finishes while request A is still suspended.
    releaseB()
    await Promise.resolve()
    releaseA()

    const [htmlA, htmlB] = await Promise.all([renderA, renderB])

    expect(htmlA).toContain('data-before="/orders/alpha|/orders/alpha"')
    expect(htmlA).toContain('data-after="/orders/alpha|/orders/alpha"')
    expect(htmlA).toContain('href="/detail/a"')
    expect(htmlA).not.toContain('/orders/beta')
    expect(htmlA).not.toContain('href="/detail/b"')

    expect(htmlB).toContain('data-before="/orders/beta|/orders/beta"')
    expect(htmlB).toContain('data-after="/orders/beta|/orders/beta"')
    expect(htmlB).toContain('href="/detail/b"')
    expect(htmlB).not.toContain('/orders/alpha')
    expect(htmlB).not.toContain('href="/detail/a"')

    // Concurrent RouterView SSR renders also stay strictly isolated.
    let releaseViewA!: () => void
    let releaseViewB!: () => void
    const viewGateA = new Promise<void>(resolve => {
      releaseViewA = resolve
    })
    const viewGateB = new Promise<void>(resolve => {
      releaseViewB = resolve
    })
    const viewRouterA = server.createTestRouter('/orders/view-alpha', viewGateA)
    const viewRouterB = server.createTestRouter('/orders/view-beta', viewGateB)

    const viewRenderA = server.renderToString(server.ViewApp, {
      install() {
        server.attachRouter(viewRouterA)
      },
    })
    const viewRenderB = server.renderToString(server.ViewApp, {
      install() {
        server.attachRouter(viewRouterB)
      },
    })

    releaseViewB()
    await Promise.resolve()
    releaseViewA()

    const [viewHtmlA, viewHtmlB] = await Promise.all([viewRenderA, viewRenderB])
    expect(viewHtmlA).toContain('data-view-before="/orders/view-alpha"')
    expect(viewHtmlA).toContain('data-view-after="/orders/view-alpha"')
    expect(viewHtmlA).toContain('view-alpha')
    expect(viewHtmlA).not.toContain('view-beta')
    expect(viewHtmlB).toContain('data-view-before="/orders/view-beta"')
    expect(viewHtmlB).toContain('data-view-after="/orders/view-beta"')
    expect(viewHtmlB).toContain('view-beta')
    expect(viewHtmlB).not.toContain('view-alpha')

    // A stale module-level activeRouter from outside SSR must never leak into SSR requests.
    const leakedRouter = server.createTestRouter('/orders/leaked')
    server.attachRouter(leakedRouter)

    await expect(server.renderToString(server.UninstalledCheck)).rejects.toThrow(
      'Router not installed',
    )
    const linkHtml = await server.renderToString(server.UninstalledLink)
    expect(linkHtml).toContain('href="/standalone"')
  })
})
