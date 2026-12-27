// @vitest-environment jsdom

// 第六轮审计 X01–X03
import { beforeEach, afterEach, it, expect } from 'vitest'
import { setReactiveScheduling, nextTick } from '@rue-js/rue'
import { createRouter, createWebHistory, createWebHashHistory } from '../src'
import { createStore, createQuerySync, defineStore, parseAsInteger } from '../../store/src'
const original = location.href
const clean: (() => void)[] = []
beforeEach(() => {
  history.replaceState(null, '', '/')
  setReactiveScheduling('sync')
})
afterEach(() => {
  while (clean.length) clean.pop()!()
  history.replaceState(null, '', original)
  setReactiveScheduling('frame')
})
const position = () => history.state.__rue_history_position
const href = () => location.pathname + location.search
async function visit(via: 'router' | 'store', abort: boolean) {
  const root = createStore()
  clean.push(() => root.dispose())
  root.use(
    createQuerySync({
      stores: { filter: { page: { parser: parseAsInteger.withDefault(1), history: 'push' } } },
    }),
  )
  const filter = defineStore('filter', { state: () => ({ page: 1 }) })(root)
  const router = createRouter({
    history: createWebHistory(),
    routes: ['/', '/details'].map(path => ({ path, component: () => null })),
    scrollBehavior: () => false,
  })
  clean.push(() => router.dispose())
  expect(position()).toBe(0)
  history.replaceState({ ...history.state, custom: 42 }, '', '/')
  if (via === 'router') await router.push('/?page=2')
  else filter.page = 2
  await nextTick()
  await Promise.resolve()
  expect([location.search, filter.page]).toEqual(['?page=2', 2])
  expect(position()).toBe(1)
  if (via === 'store') expect(history.state.custom).toBe(42)
  await router.push('/details')
  expect(position()).toBe(2)
  expect([location.pathname, filter.page]).toEqual(['/details', 1])
  if (abort) router.beforeEach(() => false)
  const pops: [string, number][] = []
  const record = () => {
    pops.push([href(), position()])
  }
  window.addEventListener('popstate', record)
  clean.push(() => window.removeEventListener('popstate', record))
  history.go(-2)
  await expect.poll(() => pops.length).toBe(abort ? 2 : 1)
  await router.isReady()
  expect(pops).toEqual(
    abort
      ? [
          ['/', 0],
          ['/details', 2],
        ]
      : [['/', 0]],
  )
  return [href(), router.currentPath.get(), filter.page]
}
it('X01 an aborted history jump across a querySync push restores the committed detail entry', async () => {
  expect(await visit('store', true)).toEqual(['/details', '/details', 1])
})
it('X02 the same jump across a router-created query entry rolls back to detail', async () => {
  expect(await visit('router', true)).toEqual(['/details', '/details', 1])
})
it('X03 an allowed history jump across a querySync push arrives at the requested page', async () => {
  expect(await visit('store', false)).toEqual(['/', '/', 1])
})

it('keeps repeated hrefs distinct across consecutive query pushes and a replace', async () => {
  const root = createStore()
  clean.push(() => root.dispose())
  root.use(
    createQuerySync({
      stores: {
        filter: {
          page: { parser: parseAsInteger.withDefault(1), history: 'push' },
          size: parseAsInteger.withDefault(10),
        },
      },
    }),
  )
  const filter = defineStore('filter', { state: () => ({ page: 1, size: 10 }) })(root)
  const saved: unknown[] = []
  const router = createRouter({
    history: createWebHistory(),
    routes: [{ path: '/', component: () => null }],
    scrollBehavior: (_to, _from, position) => {
      saved.push(position)
      return false
    },
  })
  clean.push(() => router.dispose())
  filter.page = 2
  await nextTick()
  expect([href(), position()]).toEqual(['/?page=2', 1])
  filter.size = 20
  await nextTick()
  expect([href(), position()]).toEqual(['/?page=2&size=20', 1])
  filter.size = 10
  filter.page = 1
  await nextTick()
  expect([href(), position()]).toEqual(['/', 2])
  const pops: number[] = []
  const record = () => {
    pops.push(position())
  }
  window.addEventListener('popstate', record)
  clean.push(() => window.removeEventListener('popstate', record))
  const removeGuard = router.beforeEach(() => false)
  history.go(-2)
  await expect.poll(() => pops).toEqual([0, 2])
  removeGuard()
  history.back()
  await expect.poll(() => pops).toEqual([0, 2, 1])
  await router.isReady()
  expect([href(), filter.page, filter.size]).toEqual(['/?page=2&size=20', 2, 20])
  await expect.poll(() => saved.at(-1)).toEqual({ left: 0, top: 0 })
})

it('shares one position across active web histories and leaves hash and detached histories alone', async () => {
  history.replaceState(null, '', '/#/items')
  const root = createStore()
  clean.push(() => root.dispose())
  root.use(
    createQuerySync({
      stores: { filter: { page: { parser: parseAsInteger.withDefault(1), history: 'push' } } },
    }),
  )
  const filter = defineStore('filter', { state: () => ({ page: 1 }) })(root)
  const changes: string[] = []
  const [first, second, hash] = [createWebHistory(), createWebHistory(), createWebHashHistory()]
  for (const entry of [first, second, hash]) clean.push(() => entry.destroy?.())
  const stop = first.listen(() => changes.push('first'))
  second.listen(() => changes.push('second'))
  hash.listen(() => changes.push('hash'))
  filter.page = 2
  await nextTick()
  expect(position()).toBe(1)
  expect(changes).toEqual(['first', 'second'])
  stop?.()
  second.destroy?.()
  filter.page = 3
  await nextTick()
  expect(position()).toBe(1)
  expect(hash.location()).toBe('/items')
  expect(changes).toEqual(['first', 'second'])
})
