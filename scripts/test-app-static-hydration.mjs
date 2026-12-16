import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { createStaticPreviewServer } from '@rue-js/server-renderer/static'

const staticDir = path.resolve('dist_static')
const server = createStaticPreviewServer({ staticDir })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
const failures = []
const coverage = {
  nodes: 0,
  removed: 0,
  routes: 0,
  boundaries: 0,
  controls: 0,
  retained: 0,
  routesWithReplacements: 0,
}

async function visit(route, corrupt = false) {
  const page = await browser.newPage()
  if (route === '/jsx/async-hydration') await page.setViewportSize({ width: 620, height: 480 })
  const errors = []
  page.on('pageerror', error => errors.push(error.stack || error.message))
  page.setDefaultTimeout(6000)
  const liveData = [
    '/examples/fetching-data',
    '/examples/resources',
    '/examples/resources-jsx',
  ].includes(route)
  if (liveData)
    await page.route('https://api.github.com/repos/rust-lang/rust/commits**', async request => {
      const branch = new URL(request.request().url()).searchParams.get('sha')
      if (branch === 'main') await new Promise(r => setTimeout(r, 1800))
      if (branch === 'stable') return request.fulfill({ status: 503, json: {} })
      await request.fulfill({
        json: [
          {
            sha: 'abc123456',
            html_url: 'https://example.org/',
            author: null,
            commit: {
              message: 'result-' + branch,
              author: { name: 'Rue', date: '2026-01-01T00:00:00Z' },
            },
          },
        ],
      })
    })
  let release
  const gate = new Promise(resolve => {
    release = resolve
  })
  try {
    await page.route('**/assets/main-*.js', async request => {
      await gate
      await request.continue()
    })
    await page.goto(base + route, { waitUntil: 'commit' })
    await page.waitForFunction(() => document.readyState !== 'loading')
    const initial = await page.evaluate(
      ({ route, corrupt }) => {
        const hosts = [...document.querySelectorAll('[data-rb]')]
        const input = document.querySelector('main article input[type=text]')
        if (route === '/examples/local-todo-list') {
          input.focus()
          input.value = 'typed before hydration'
          input.setSelectionRange(3, 8)
        }
        if (route === '/examples/form-bindings') {
          document.querySelector('#checkbox').checked = false
          document.querySelector('#two').checked = true
          const multi = document.querySelector('main select[multiple]')
          multi.options[2].selected = true
        }
        if (corrupt) {
          const button = [...document.querySelectorAll('main button')].find(
            b => b.textContent === '+1',
          )
          button.replaceWith(document.createElement('span'))
        }
        const original = new Set()
        const walk = document.createTreeWalker(document.querySelector('#app'), NodeFilter.SHOW_ALL)
        do {
          original.add(walk.currentNode)
        } while (walk.nextNode())
        window.snapshotNodes = original
        if (route === '/design/countdown') {
          const digits = [...document.querySelectorAll('main .countdown [data-countdown-value]')]
          window.digits = digits.map(el => [el, el.dataset.countdownValue])
        }
        window.boundaries = [...document.querySelectorAll('[data-rue-async]')]
        window.readyBoundaries = new Set()
        window.activations = new MutationObserver(records => {
          for (const { target, oldValue } of records)
            if (oldValue === 'pending' && target.dataset.rueAsync === 'ready')
              window.readyBoundaries.add(target)
        })
        window.activations.observe(document, {
          attributes: true,
          subtree: true,
          attributeOldValue: true,
          attributeFilter: ['data-rue-async'],
        })
        window.headerLinks = [...document.querySelectorAll('.site-header a')].map(a => [
          a.href,
          a.textContent,
        ])
        window.beforeText = document.querySelector('main')?.textContent
        window.detached = []
        window.watch = new MutationObserver(records => {
          for (const record of records)
            for (const node of record.removedNodes) {
              if (original.has(node))
                window.detached.push(
                  (node.outerHTML ?? node.nodeName + ':' + node.nodeValue).slice(0, 96),
                )
            }
        })
        window.watch.observe(document, { childList: true, subtree: true })
        window.controlsBeforeHydration = [
          ...document.querySelectorAll('main button,main input,main select,main textarea'),
        ]
        window.originalNodes = [
          document.querySelector('.site-header'),
          document.querySelector('main'),
          document.querySelector('#app > div > footer'),
          ...document.querySelectorAll('[data-site-markdown], [data-site-markdown] h1'),
          ...document.querySelectorAll('button,input,select,textarea'),
        ]
        // An empty custom element upgrades on browser registration, creating
        // its first light DOM button. Verify both its host and its new child.
        if (route === '/examples/web-components') {
          const signal = document.querySelector('rue-light-signal:empty')
          if (!signal) throw new Error('Expected an unupgraded light DOM host')
          window.originalNodes.push(signal)
        }
        if (document.querySelector('script[src*="/assets/main-"]') && !hosts.length)
          throw new Error('Missing hydration markers on ' + route)
        return hosts.length
      },
      { route, corrupt },
    )
    release()
    if (initial) {
      await page.waitForFunction(() => document.querySelector('[data-site-ready]'))
      if (liveData) await page.locator('main').getByText('result-main', { exact: true }).waitFor()
      const count = await page.evaluate(() => window.boundaries.length)
      if (route === '/jsx/async-hydration') {
        assert.equal(count, 4)
        const panels = page.locator('main [data-rue-async]')
        const ready = index =>
          page.waitForFunction(i => window.readyBoundaries.has(window.boundaries[i]), index)
        await ready(0)
        for (const index of [1, 2, 3])
          assert.equal(await panels.nth(index).getAttribute('data-rue-async'), 'pending')
        await page.setViewportSize({ width: 1100, height: 480 })
        await ready(1)
        const toggle = panels.nth(2).getByRole('button')
        await toggle.click()
        await ready(2)
        assert.equal(
          await toggle.getAttribute('aria-expanded'),
          'true',
          'First deferred click was lost',
        )
        await panels.nth(3).locator('section').scrollIntoViewIfNeeded()
        await ready(3)
      }
      if (route === '/jsx/suspense') assert(count >= 5)
      if (count)
        await page.waitForFunction(
          () =>
            window.boundaries.every(
              el =>
                window.readyBoundaries.has(el) && el.isConnected && el.dataset.rueAsync === 'ready',
            ),
          null,
          { timeout: 15000 },
        )
      if (route === '/design/calendar') {
        await page.waitForFunction(
          () => !document.querySelector('[data-preview-pending=true]'),
          null,
          { timeout: 10000 },
        )
        assert((await page.locator('main button').count()) > 50)
      }
      if (route === '/design/countdown') {
        await page.waitForFunction(() =>
          window.digits.some(([el, value]) => el.dataset.countdownValue !== value),
        )
      }
      // A minimum observation period also covers timers on routes without async blocks.
      // Async completion is gated on all original boundaries, never on this timer.
      await page.waitForTimeout(Number(process.env.RUE_OBSERVE_MS || 1500))
      assert.equal(await page.locator('[data-rue-async]').count(), count)
      assert.equal(await page.locator('[data-rue-async]:not([data-rue-async=ready])').count(), 0)
      if (route === '/jsx/async-hydration' || route === '/jsx/suspense')
        assert.equal(
          await page.locator('main [data-rue-async] > :is(article,section)').count(),
          count,
        )
      const result = await page.evaluate(() => ({
        textDiff: (() => {
          const before = window.beforeText ?? ''
          const after = document.querySelector('main')?.textContent ?? ''
          if (before === after) return
          let i = 0
          while (before[i] === after[i]) i++
          return [
            before.slice(Math.max(0, i - 12), i + 32),
            after.slice(Math.max(0, i - 12), i + 32),
          ]
        })(),
        nodes: window.snapshotNodes.size,
        disconnected: [...window.snapshotNodes].filter(n => !n.isConnected).length,
        sameHeader:
          JSON.stringify(window.headerLinks) ===
          JSON.stringify(
            [...document.querySelectorAll('.site-header a')].map(a => [a.href, a.textContent]),
          ),
        detached: window.detached,
        stop: window.watch.disconnect(),
        controls: window.controlsBeforeHydration.length,
        live: document.querySelectorAll('main button,main input,main select,main textarea').length,
        retained: window.controlsBeforeHydration.filter(node => node.isConnected).length,
        lost: window.originalNodes
          .filter(node => !node?.isConnected)
          .map(node => node?.outerHTML.slice(0, 100)),
      }))
      if (!corrupt) {
        coverage.nodes += result.nodes
        coverage.removed += result.detached.length
        coverage.routes++
        coverage.boundaries += initial
        coverage.controls += result.controls
        coverage.retained += result.retained
        if (result.controls !== result.retained) coverage.routesWithReplacements++
      }
      if (result.textDiff) console.log('diff', route, JSON.stringify(result.textDiff))
      assert.deepEqual(
        result.detached,
        [],
        'Original DOM disconnected on ' + route + JSON.stringify(result.detached.slice(0, 3)),
      )
      assert.equal(result.disconnected, 0)
      assert(result.sameHeader, 'Header links were changed during hydration')
      assert.deepEqual(result.lost, [])
      if (route === '/examples/web-components') {
        const emit = page.locator('rue-light-signal button')
        assert.equal(await emit.count(), 1)
        assert.equal(await emit.innerText(), 'emit')
        assert.equal(result.live, result.controls + 1)
      } else if (route === '/design/calendar') {
        assert(result.live > result.controls)
      } else if (!corrupt) {
        assert.equal(result.live, result.controls, 'Control count changed during hydration')
      }
    }
    const main = page.locator('main')
    if (liveData) {
      for (const branch of ['beta', 'stable', 'main']) {
        await main.getByText(branch, { exact: true }).first().click()
        if (branch === 'stable')
          await main.locator('[role=alert]').filter({ hasText: '503' }).waitFor()
        else await main.getByText('result-' + branch, { exact: true }).waitFor()
      }
    }
    if (route === '/design/calendar') {
      const custom = main.getByTestId('custom-header-calendar')
      await custom.getByText('年视图', { exact: true }).click()
      await custom.locator('button.btn-primary').filter({ hasText: '年视图' }).waitFor()
      await main.getByTestId('cally-picker-button').click()
      await main.getByTestId('cally-picker-panel').waitFor({ state: 'visible' })
    }
    if (route === '/design/alert') {
      const close = main.getByRole('button', { name: 'Close alert' })
      assert.equal(await close.count(), 2)
      const second = await close.nth(1).elementHandle()
      await close.first().click()
      await main.getByText('Invite sent', { exact: true }).waitFor({ state: 'detached' })
      assert(await second.evaluate(node => node.isConnected))
      assert.equal(await close.count(), 1)
      await second.click()
      await close.waitFor({ state: 'detached' })
    }
    if (route === '/api/api/application') {
      await page.locator('[data-site-search] button').first().click()
      await page.locator('input[type=search]').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.site-header a[href="/settings"]').click()
      await page.waitForURL('**/settings')
      await main.locator('select').first().waitFor()
      await page.goBack()
      await page.locator('#doc-body h1').waitFor()
      assert.equal(await page.locator('#doc-body').count(), 1)
      assert(
        await page.evaluate(
          () => window.originalNodes[0] === document.querySelector('.site-header'),
        ),
      )
    }
    if (route === '/guide/guide/introduction') {
      const sidebar = page.locator('main aside').first()
      const section = sidebar.locator('.collapse').first()
      await section.locator('button.collapse-title').click()
      await page.waitForFunction(
        () => !document.querySelector('main .collapse').classList.contains('collapse-open'),
      )
      await sidebar.locator('input').fill('表单')
      await page.waitForFunction(
        () => document.querySelectorAll('[data-rue-sidebar-href]').length === 1,
      )
      await sidebar.locator('[data-rue-sidebar-href]').click()
      await page.waitForURL('**/guide/guide/essentials/forms')
      await page.waitForFunction(() =>
        document.querySelector('#doc-body h1')?.textContent.includes('表单'),
      )
      assert(await page.evaluate(() => window.originalNodes[0].isConnected))
    }
    if (route === '/examples/local-todo-list') {
      const input = main.locator('article input[type=text]')
      assert.deepEqual(
        await input.evaluate(el => [
          el.value,
          document.activeElement === el,
          el.selectionStart,
          el.selectionEnd,
        ]),
        ['typed before hydration', true, 3, 8],
      )
      await main.getByText('添加', { exact: true }).click()
      await main.getByText('typed before hydration', { exact: true }).waitFor()
    }
    if (route === '/examples/on-activated') {
      const logs = main.locator('ul.timeline li')
      const before = await logs.count()
      await main.getByText('设置面板', { exact: true }).first().click()
      await logs.nth(before).waitFor()
      await main.getByText('清空', { exact: true }).click()
      await logs.filter({ hasText: '暂无事件' }).waitFor()
      assert.equal(await logs.count(), 1)
    }
    if (route === '/examples/list-transition') {
      const rows = main.locator('.list-shell ul > li')
      assert.equal(await rows.count(), 5)
      await main.getByRole('button', { name: 'Insert at random index' }).click()
      await rows.nth(5).waitFor()
      assert.equal(await rows.count(), 6)
      await main.getByRole('button', { name: 'Reset', exact: true }).click()
      await rows.nth(5).waitFor({ state: 'detached' })
      assert.deepEqual(await rows.locator('span').allTextContents(), ['1', '2', '3', '4', '5'])
    }
    if (route === '/examples/use-state-counter') {
      await main.getByText('+1', { exact: true }).click()
      await main.getByText('1', { exact: true }).waitFor()
      await main.getByRole('tab', { name: '代码' }).click()
      await page.locator('main article pre').first().waitFor()
      await main.getByRole('tab', { name: '效果' }).click()
      await main.getByText('+1', { exact: true }).waitFor()
    }
    if (route === '/design/form') {
      const names = main.getByPlaceholder('输入成员名称')
      const before = await names.count()
      assert(before > 0)
      await main.getByRole('button', { name: '新增成员', exact: true }).click()
      await names.nth(before).waitFor()
      assert.equal(await names.count(), before + 1)
    }
    if (route === '/design/carousel') {
      const preview = main
        .locator('div.component-preview')
        .filter({ hasText: 'Carousel with indicator buttons' })
        .first()
      const dot = preview.locator('[data-rue-carousel-dot="1"]')
      await dot.click()
      await preview.locator('[data-rue-carousel-dot="1"][aria-current="true"]').waitFor()
      assert.equal(await dot.getAttribute('aria-current'), 'true')
      assert.equal((await preview.locator('button[aria-pressed=true]').innerText()).trim(), '2')
    }
    if (route === '/design/alert') {
      const tabs = page.locator('div.component-preview [role=tablist]').first()
      const preview = page.locator('div.component-preview').first()
      const code = tabs.getByRole('tab', { name: 'JSX代码' })
      await code.click()
      await preview.locator('pre').first().waitFor()
      assert.equal(await code.getAttribute('aria-selected'), 'true')
      await tabs.getByRole('tab', { name: '预览' }).click()
      await preview.locator('pre').first().waitFor({ state: 'detached' })
      assert.equal(await code.getAttribute('aria-selected'), 'false')
    }
    if (route === '/examples/hello-world') {
      await main.getByRole('tab', { name: '代码' }).click()
      await main.locator('article pre').first().waitFor()
      await main.getByRole('tab', { name: '效果' }).click()
      await main.getByText('Hello World!', { exact: true }).waitFor()
    }
    if (route === '/') {
      await main.getByPlaceholder('搜索视频').fill('Web Components')
      await main.getByText('1 个视频', { exact: true }).waitFor()
      await main.getByRole('tab', { name: 'pnpm', exact: true }).click()
      await main.locator('button[aria-label*="pnpm"]').waitFor()
    }
    if (route === '/examples/form-bindings') {
      assert.equal(await main.locator('select:not([multiple])').inputValue(), 'A')
      const multiple = main.locator('select[multiple]')
      await main.getByText('Checked: false', { exact: true }).waitFor()
      await main.getByText('Picked: Two', { exact: true }).waitFor()
      await main.getByText('Selected: A, C', { exact: true }).waitFor()
      await multiple.selectOption(['B', 'C'])
      assert.deepEqual(
        await multiple.evaluate(el => Array.from(el.selectedOptions, option => option.value)),
        ['B', 'C'],
      )
      await main.getByText('Selected: B, C', { exact: true }).waitFor()
    }
    if (route === '/settings') {
      assert.equal(await main.locator('select').inputValue(), 'luxury')
      await main.locator('select').selectOption('dark')
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
      await page.reload()
      await page.locator('#app[data-site-ready]').waitFor({ state: 'attached' })
      assert.equal(await main.locator('select').inputValue(), 'dark')
    }
    if (route === '/page/about/privacy') {
      assert.equal(await page.locator('head script[data-rue-theme-init]:not([src])').count(), 1)
      assert.equal(
        await page.locator('script:not([data-rue-theme-init]),link[rel=modulepreload]').count(),
        0,
      )
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'luxury')
      await page.evaluate(() => localStorage.setItem('rue.theme', 'dhb'))
      await page.reload()
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dhb')
      const trigger = page.getByRole('link', { name: '打开文档搜索' })
      assert.equal(await trigger.getAttribute('href'), '/search/')
      assert.equal(await trigger.locator('kbd').innerText(), '⌘ K')
      await trigger.click()
      await page.waitForURL('**/search/')
      await page.getByRole('heading', { name: '搜索文档' }).waitFor()
      assert.equal(await page.locator('aside, #doc-body').count(), 0)
      await page.locator('.site-header nav').waitFor()
      await page.locator('footer').waitFor()
      await page.getByRole('button', { name: '打开文档搜索' }).click()
      assert.equal(await page.locator('input[type=search]').count(), 1)
      assert(
        await page.locator('main input[type=search]').evaluate(el => el === document.activeElement),
      )
      await page.locator('input[type=search]').fill('隐私')
      await page.locator('[data-doc-search-result-index]').first().waitFor()
    }
    if (route === '/guide/guide/quick-start') {
      const tabs = main.locator('[data-rue-doc-code-tabs]').first()
      const second = tabs.getByRole('tab').nth(1)
      await second.click()
      assert.equal(await second.getAttribute('aria-selected'), 'true')
      assert(
        await second.evaluate(
          el =>
            document
              .getElementById(el.getAttribute('aria-controls'))
              ?.getAttribute('aria-hidden') === 'false',
        ),
      )
    }
    assert.deepEqual(errors, [])
  } catch (error) {
    failures.push(route)
    console.error(route, errors, error.message.slice(0, 280))
  } finally {
    release()
    await page.close()
  }
}

try {
  const routes = process.argv.slice(2)
  if (!routes.length) {
    for (const file of await readdir(staticDir, { recursive: true })) {
      if (path.basename(file) !== 'index.html') continue
      const html = await readFile(path.join(staticDir, file), 'utf8')
      assert(!/<script\s+setup\b/.test(html), file)
      routes.push(file === 'index.html' ? '/' : '/' + path.dirname(file))
      if (
        file.startsWith('page/') &&
        file !== 'page/index.html' &&
        !html.includes('data-rue-client-mode="app"')
      ) {
        assert.match(html, /<script data-rue-theme-init/)
        assert.doesNotMatch(html, /src="\/assets\/main-/)
      }
    }
    assert(
      routes.includes('/examples/use-state-counter') &&
        routes.includes('/examples/local-todo-list'),
    )
    await visit('/examples/use-state-counter', true)
  }
  let next = 0
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < routes.length) await visit(routes[next++])
    }),
  )
  console.log('Initial DOM reuse on routes with hydration boundaries', coverage)
  assert.deepEqual(failures, [])
  console.log('Passed browser checks for', routes.length, 'routes')
} finally {
  await browser.close()
  server.close()
}
