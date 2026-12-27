import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import swc from '@swc/core'
import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  historyGo,
  injectLocalScript,
  launchCorrectnessBrowser,
  withCorrectnessPage,
} from './correctness-browser'

type Guard = 'allow' | 'deny' | 'throw'
declare global {
  interface Window {
    mountHistory(): void
    historyCase: {
      push(path: string): Promise<unknown>
      replace(path: string): Promise<unknown>
      filter(page: number): void
      guard(mode: Guard): void
      pops: string[]
      read(): Promise<Record<string, unknown>>
      dispose(): void
    }
  }
}

function bundle() {
  const { code } = swc.transformSync(
    `
    import {useApp, nextTick, setReactiveScheduling} from '@rue-js/rue'
    import {createRouter, createWebHistory, useRoute} from '@rue-js/router'
    import {createStore, defineStore, createQuerySync, parseAsInteger} from '@rue-js/store'

    setReactiveScheduling('sync')
    const useFilter = defineStore('filter', {state: () => ({page: 1})})
    function View() {
      const route = useRoute()
      const filter = useFilter()
      return <output>{route.get()?.name ?? 'missing'}:{filter.page}</output>
    }
    const retired = []
    window.mountHistory = () => {
      // Observe native registration pairs without replacing event delivery.
      const add = window.addEventListener, remove = window.removeEventListener
      const listeners = new Map([['popstate', new Set()], ['rue:history-change', new Set()]])
      window.addEventListener = function(type, fn, options) {
        listeners.get(type)?.add(fn)
        return add.call(this, type, fn, options)
      }
      window.removeEventListener = function(type, fn, options) {
        listeners.get(type)?.delete(fn)
        return remove.call(this, type, fn, options)
      }
      const root = createStore()
      root.use(createQuerySync({stores: {filter: {
        page: {parser: parseAsInteger.withDefault(1), history: 'push'}
      }}}))
      const filter = useFilter(root)
      const router = createRouter({
        history: createWebHistory(),
        routes: [
          {path: '/', name: 'home', component: View},
          {path: '/details', name: 'detail', component: View}
        ],
        scrollBehavior: () => false
      })
      const host = document.body.appendChild(document.createElement('div'))
      const app = useApp(View).use(root).use(router)
      app.mount(host)
      let mode = 'allow'
      const ends = [], pops = []
      const href = () => location.pathname + location.search + location.hash
      const position = () => history.state.__rue_history_position
      const record = () => pops.push(position() + ':' + href())
      const finish = ({detail: {type, to, failure}}) => {
        ends.push([type, to?.name ?? 'missing', failure?.type ?? failure?.message ?? 'ok'].join(':'))
      }
      window.addEventListener('popstate', record)
      // Only track the app's listeners, excluding Playwright's one-shot traversal probes.
      window.addEventListener = add
      document.addEventListener('rue:after-navigation', finish)
      let calls = 0
      router.afterEach(() => calls++)
      router.beforeEach(() => {
        if (mode === 'throw') throw new Error('guard failed')
        return mode === 'allow'
      })
      window.historyCase = {
        push: router.push, replace: router.replace, pops,
        filter: value => { filter.page = value },
        guard: value => { mode = value },
        async read() {
          await router.isReady()
          await nextTick()
          return {
            href: href(), position: position(), length: history.length,
            path: router.currentPath.get(), name: router.route.get()?.name ?? null,
            page: filter.page, dom: host.querySelector('output')?.textContent,
            ends, calls, pops, silent: retired.every(check => check())
          }
        },
        dispose() {
          window.removeEventListener('popstate', record)
          document.removeEventListener('rue:after-navigation', finish)
          app.unmount()
          router.dispose()
          root.dispose()
          window.removeEventListener = remove
          host.remove()
          for (const [event, active] of listeners) {
            if (active.size) throw new Error(event + ' listeners left after disposal: ' + active.size)
          }
          const count = calls, value = filter.page
          retired.push(() => calls === count && filter.page === value && !host.querySelector('output'))
        }
      }
    }
  `,
    {
      filename: 'history-case.tsx',
      jsc: {
        parser: { syntax: 'typescript', tsx: true },
        target: 'es2022',
        experimental: { plugins: [[resolve('packages/swc-plugin-rue/swc-plugin-rue.wasm'), {}]] },
      },
      module: { type: 'es6' },
    },
  )
  return execFileSync(
    'esbuild',
    [
      '--bundle',
      '--conditions=development',
      '--alias:@rue-js/rue/internal=./packages/rue/src/compiler-runtime/entries',
    ],
    { input: code, encoding: 'utf8' },
  )
}

let browser: Browser
let script: string
beforeAll(async () => {
  script = bundle()
  browser = await launchCorrectnessBrowser()
}, 180_000)
afterAll(async () => {
  await browser?.close()
})

function compare(
  steps: string[],
  actual: Record<string, unknown>,
  expected: Record<string, unknown>,
) {
  for (const [field, value] of Object.entries(expected))
    expect(actual[field], steps.join(' → ') + ' / ' + field).toEqual(value)
}

it('reports the operation prefix and first divergent history field', () => {
  expect(() =>
    compare(['mount', 'back'], { page: 2, dom: 'home:2' }, { page: 1, dom: 'home:1' }),
  ).toThrow('mount → back / page')
})

async function scenario(page: Page) {
  await injectLocalScript(page, script)
  const initial = await page.evaluate(() => {
    window.mountHistory()
    return history.length
  })
  const steps: string[] = [],
    ends: string[] = [],
    pops: string[] = []
  async function check(
    step: string,
    href: string,
    position: number,
    added: number,
    name: string | null,
    value: number,
    end?: string,
  ) {
    steps.push(step)
    if (end) ends.push(end)
    compare(steps, await page.evaluate(() => window.historyCase.read()), {
      href,
      position,
      length: initial + added,
      path: href.split('?')[0],
      name,
      page: value,
      dom: (name ?? 'missing') + ':' + value,
      ends,
      calls: ends.length,
      pops,
      silent: true,
    })
  }
  async function go(delta: number, first: string, restore?: string) {
    steps.push('history.go(' + delta + ')')
    const entry = await historyGo(page, delta)
    expect(entry.path, steps.join(' → ')).toBe(first.slice(first.indexOf(':') + 1))
    pops.push(first)
    if (restore) {
      pops.push(restore)
      await expect
        .poll(() => page.evaluate(() => window.historyCase.pops), { message: steps.join(' → ') })
        .toEqual(pops)
    }
  }
  await check('mount', '/', 0, 0, 'home', 1)
  return { check, go, ends, pops }
}

for (const via of ['router', 'store']) {
  it.each(['allow', 'deny', 'throw'] as const)(
    'X01–03 ' + via + ' query push then history.go(-2) with %s',
    async mode => {
      await withCorrectnessPage(browser, async page => {
        const { check, go } = await scenario(page)
        try {
          if (via === 'router') await page.evaluate(() => window.historyCase.push('/?page=2'))
          else await page.evaluate(() => window.historyCase.filter(2))
          await check(
            via + ' query',
            '/?page=2',
            1,
            1,
            'home',
            2,
            via === 'router' ? 'push:home:ok' : undefined,
          )
          await page.evaluate(() => window.historyCase.push('/details?page=3'))
          await check('detail', '/details?page=3', 2, 2, 'detail', 3, 'push:detail:ok')
          await page.evaluate(value => window.historyCase.guard(value), mode)
          await go(-2, '0:/', mode === 'allow' ? undefined : '2:/details?page=3')
          if (mode !== 'allow') {
            await check(
              mode,
              '/details?page=3',
              2,
              2,
              'detail',
              3,
              'pop:home:' + (mode === 'deny' ? 'aborted' : 'guard failed'),
            )
            await page.evaluate(() => window.historyCase.guard('allow'))
            await go(-2, '0:/')
          }
          await check('allow', '/', 0, 2, 'home', 1, 'pop:home:ok')
          await go(1, '1:/?page=2')
          await check('forward', '/?page=2', 1, 2, 'home', 2, 'pop:home:ok')
        } finally {
          await page.evaluate(() => window.historyCase.dispose())
        }
      })
    },
  )
}

it('preserves equal URLs at distinct positions, replaces unmatched routes and retires old subscriptions', async () => {
  await withCorrectnessPage(browser, async page => {
    const { check, go, ends, pops } = await scenario(page)
    try {
      await page.evaluate(() => window.historyCase.filter(2))
      await check('filter', '/?page=2', 1, 1, 'home', 2)
      await page.evaluate(() => window.historyCase.filter(1))
      await check('reset', '/', 2, 2, 'home', 1)
      await go(-2, '0:/')
      await check('same URL', '/', 0, 2, 'home', 1, 'pop:home:ok')
      await page.evaluate(() => {
        window.historyCase.dispose()
        window.mountHistory()
      })
      ends.length = pops.length = 0
      await check('remount', '/', 0, 2, 'home', 1)
      await go(1, '1:/?page=2')
      await check('forward', '/?page=2', 1, 2, 'home', 2, 'pop:home:ok')
      await page.evaluate(() => window.historyCase.replace('/unknown?page=4'))
      await check('replace', '/unknown?page=4', 1, 2, null, 4, 'replace:missing:ok')
      await go(1, '2:/')
      await check('last', '/', 2, 2, 'home', 1, 'pop:home:ok')
      await go(-1, '1:/unknown?page=4')
      await check('back', '/unknown?page=4', 1, 2, null, 4, 'pop:missing:ok')
    } finally {
      await page.evaluate(() => window.historyCase.dispose())
    }
  })
})
