// @vitest-environment jsdom

import { onTestFinished, afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from '@rue-js/rue'

import { createMemoryHistory, createRouter, createWebHistory, createWebHashHistory } from '../src'

const flushScroll = async () => {
  await nextTick()
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

let scrollX = 0
let scrollY = 0

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  scrollX = 0
  scrollY = 0
})

const mockWindowScroll = () => {
  Object.defineProperty(window, 'scrollX', { configurable: true, get: () => scrollX })
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY })
  return vi.spyOn(window, 'scrollTo').mockImplementation((options: any) => {
    scrollX = options.left ?? scrollX
    scrollY = options.top ?? scrollY
  })
}

const routes = [
  { path: '/', component: () => null },
  { path: '/a', component: () => null },
  { path: '/b', component: () => null },
  { path: '/c', component: () => null },
  { path: '/guide', component: () => null },
]

describe('router scroll behavior', () => {
  it('normalizes memory history navigation sources', () => {
    const history = createMemoryHistory('/')
    const sources: unknown[] = []
    history.listen(source => sources.push(source))

    history.push('/a')
    history.replace('/b')
    history.back?.()

    expect(sources).toEqual(['push', 'replace', 'pop'])
    expect(history.location()).toBe('/')
  })

  it('scrolls new pushes to the top before page-load', async () => {
    scrollX = 40
    scrollY = 90
    const scrollTo = mockWindowScroll()
    const positionsAtPageLoad: number[] = []
    const onPageLoad = () => positionsAtPageLoad.push(scrollY)
    document.addEventListener('rue:page-load', onPageLoad)
    const router = createRouter({ history: createMemoryHistory('/'), routes })

    await router.push('/a')
    await flushScroll()
    document.removeEventListener('rue:page-load', onPageLoad)

    expect(scrollTo).toHaveBeenCalledWith({ left: 0, top: 0 })
    expect(positionsAtPageLoad).toEqual([0])
  })

  it('restores the saved position on pop navigation', async () => {
    scrollY = 120
    const scrollTo = mockWindowScroll()
    const router = createRouter({ history: createMemoryHistory('/'), routes })

    await router.push('/a')
    await flushScroll()
    scrollY = 320
    await router.push('/b')
    await flushScroll()
    scrollTo.mockClear()

    router.back()
    await flushScroll()

    expect(router.currentPath.get()).toBe('/a')
    expect(scrollTo).toHaveBeenCalledWith({ left: 0, top: 320 })
  })

  it.each([
    ['memory', createMemoryHistory],
    ['web', createWebHistory],
    ['hash', createWebHashHistory],
  ] as const)('restores repeated entries in %s history', async (_, createHistory) => {
    window.history.replaceState(null, '', '/')
    const history = createHistory()
    const router = createRouter({ history, routes })
    onTestFinished(() => {
      router.dispose()
      window.history.replaceState(null, '', '/')
    })
    mockWindowScroll()
    for (const [path, top] of [
      ['/a', 120],
      ['/b', 240],
      ['/a', 360],
      ['/c', 480],
    ] as const) {
      await router.push(path)
      await flushScroll()
      scrollY = top
    }
    for (const top of [360, 240, 120]) {
      router.back()
      await vi.waitFor(() => expect(scrollY).toBe(top))
    }
    history.go?.(2)
    await vi.waitFor(() => expect(scrollY).toBe(360))
  })

  it('saves the committed page when a cancelled pop is followed by a new branch', async () => {
    mockWindowScroll()
    const history = createMemoryHistory('/a')
    const router = createRouter({ history, routes })
    onTestFinished(() => router.dispose())
    scrollY = 120
    await router.push('/b')
    await flushScroll()
    const stopGuard = router.beforeEach(() => false)
    router.back()
    await flushScroll()
    expect(history.location()).toBe('/b')
    stopGuard()
    await router.replace('/c')
    await flushScroll()
    scrollY = 360
    router.back()
    await flushScroll()
    expect(scrollY).toBe(120)
    history.go?.(1)
    await flushScroll()
    expect(scrollY).toBe(360)
    router.back()
    await flushScroll()
    await router.push('/c')
    await flushScroll()
    expect(scrollY).toBe(0)
    scrollY = 480
    router.back()
    await flushScroll()
    history.go?.(1)
    await flushScroll()
    expect(scrollY).toBe(480)
  })

  it.each(['navigate', 'dispose'])('ignores a late scroll after %s', async action => {
    const scrollTo = mockWindowScroll()
    let release!: () => void
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const router = createRouter({
      history: createMemoryHistory(),
      routes,
      async scrollBehavior(to) {
        if (to?.path === '/a') {
          await gate
          return { left: 0, top: 100 }
        }
        return { left: 0, top: 200 }
      },
    })
    await router.push('/a')
    await flushScroll()
    if (action === 'dispose') router.dispose()
    else await router.push('/b')
    await flushScroll()
    release()
    await flushScroll()
    expect(scrollTo.mock.calls).toEqual(action === 'dispose' ? [] : [[{ left: 0, top: 200 }]])
    router.dispose()
  })

  it('prefers a decoded hash target and safely falls back when it is missing', async () => {
    const scrollTo = mockWindowScroll()
    const target = document.createElement('section')
    target.id = 'hello world'
    const scrollIntoView = vi.fn()
    target.scrollIntoView = scrollIntoView
    document.body.appendChild(target)
    const router = createRouter({ history: createMemoryHistory('/'), routes })

    await router.push('/guide#hello%20world')
    await flushScroll()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollTo).not.toHaveBeenCalled()

    await router.push('/a#missing%ZZ')
    await flushScroll()
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 0 })
  })

  it('supports false, coordinates, and selector results from scrollBehavior', async () => {
    const scrollTo = mockWindowScroll()
    const target = document.createElement('div')
    target.id = 'custom-target'
    const scrollIntoView = vi.fn()
    target.scrollIntoView = scrollIntoView
    document.body.appendChild(target)
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes,
      scrollBehavior(to) {
        if (to?.path === '/a') return false
        if (to?.path === '/b') return { left: 4, top: 8 }
        return '#custom-target'
      },
    })

    await router.push('/a')
    await flushScroll()
    expect(scrollTo).not.toHaveBeenCalled()

    await router.push('/b')
    await flushScroll()
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 4, top: 8 })

    await router.push('/guide')
    await flushScroll()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('does not scroll for duplicated or aborted navigation', async () => {
    const scrollTo = mockWindowScroll()
    const router = createRouter({
      history: createMemoryHistory('/'),
      routes: [...routes, { path: '/blocked', component: () => null, beforeEnter: () => false }],
    })

    await router.push('/')
    await router.push('/blocked')
    await flushScroll()

    expect(scrollTo).not.toHaveBeenCalled()
  })
})
