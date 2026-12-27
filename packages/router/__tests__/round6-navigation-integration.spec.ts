// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { nextTick, setReactiveScheduling } from '@rue-js/rue'
import { createStore, createQuerySync, defineStore, parseAsInteger } from '../../store/src'
import {
  createRouter,
  createWebHistory,
  NavigationFailureType,
  type NavigationLifecycleDetail,
} from '../src'

it('round 6 X01 G01 G14 keeps the named entry on rollback and delivers the next query pop once', async ({
  onTestFinished,
}) => {
  const original = { href: location.href, state: history.state }
  history.replaceState(null, '', '/')
  setReactiveScheduling('sync')
  const root = createStore()
  onTestFinished(() => {
    root.dispose()
    history.replaceState(original.state, '', original.href)
    setReactiveScheduling('frame')
  })
  root.use(
    createQuerySync({
      stores: { filter: { page: { parser: parseAsInteger.withDefault(1), history: 'push' } } },
    }),
  )
  const filter = defineStore('filter', { state: () => ({ page: 1 }) })(root)
  const component = () => null
  const router = createRouter({
    history: createWebHistory(),
    routes: [
      { path: '/', name: 'list', component },
      { path: '/docs/:id', name: 'article', component },
      { path: '/docs/new', name: 'create', component },
    ],
    scrollBehavior: () => false,
  })
  onTestFinished(() => router.dispose())
  const snapshot = () => [
    location.pathname + location.search,
    history.state.__rue_history_position,
    router.currentPath.get(),
    router.route.get()?.name,
    filter.page,
  ]
  filter.page = 2
  await nextTick()
  await router.isReady()
  const query = ['/?page=2', 1, '/', 'list', 2]
  expect(snapshot()).toEqual(query)
  await router.push({ name: 'create' })
  const detail = ['/docs/new', 2, '/docs/new', 'create', 1]
  expect(snapshot()).toEqual(detail)

  const error = new Error('observer')
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => {
    report.mockRestore()
  })
  const first = vi.fn().mockImplementationOnce(() => {
    throw error
  })
  const outcomes: unknown[] = []
  router.afterEach(first)
  router.afterEach((_to, _from, failure) => outcomes.push(failure))
  const events: NavigationLifecycleDetail[] = []
  const after = (event: Event) =>
    events.push((event as CustomEvent<NavigationLifecycleDetail>).detail)
  const pops: number[] = []
  const pop = () => pops.push(history.state.__rue_history_position)
  document.addEventListener('rue:after-navigation', after)
  window.addEventListener('popstate', pop)
  onTestFinished(() => {
    document.removeEventListener('rue:after-navigation', after)
    window.removeEventListener('popstate', pop)
  })

  const removeGuard = router.beforeEach(() => false)
  history.go(-2)
  await expect.poll(() => pops).toEqual([0, 2])
  await router.isReady()
  expect(snapshot()).toEqual(detail)
  expect(outcomes).toEqual([expect.objectContaining({ type: NavigationFailureType.aborted })])
  expect(events.map(e => e.failure)).toEqual(outcomes)
  expect(report).toHaveBeenCalledExactlyOnceWith(error)

  removeGuard()
  history.back()
  await expect.poll(() => pops).toEqual([0, 2, 1])
  await router.isReady()
  await nextTick()
  expect(snapshot()).toEqual(query)
  expect(first).toHaveBeenCalledTimes(2)
  expect(outcomes).toEqual([
    expect.objectContaining({ type: NavigationFailureType.aborted }),
    undefined,
  ])
  expect(events.map(e => e.failure)).toEqual(outcomes)
})
