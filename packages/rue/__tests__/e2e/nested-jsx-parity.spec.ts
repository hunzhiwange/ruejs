import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import swc from '@swc/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chromium, type Browser } from 'playwright-core'

const hookTimeout = 180_000
let browser: Browser
beforeAll(async () => {
  const executablePath = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(path => path && existsSync(path))
  if (!executablePath) throw new Error('Set CHROME_PATH to a local Chromium executable')
  // Give Playwright time to report launch errors before Vitest aborts the hook.
  browser = await chromium.launch({ executablePath, headless: true, timeout: hookTimeout - 10_000 })
}, hookTimeout)
afterAll(async () => {
  await browser?.close()
})

function bundle(early: boolean) {
  const id = early ? 'id' : 'row.id'
  const options = early ? 'options' : '(row.details?.options ?? [])'
  const title = early ? 'title' : 'read(row.details)?.title'
  const list = `<ul key={${id}}>{${options}.map((option,i) =>
    <li key={option}><Forward
      path={[group.id,g,${id},r,option,i].join('/')}
      title={${title} + '-' + option} send={group.send}/>
    </li>
  )}</ul>`
  const row = early
    ? `({id, visible, details},r) => {
        if (!visible) return null
        const {title, options} = read(details)
        return ${list}
      }`
    : `(row,r) => { return row.visible ? ${list} : null }`

  const source = `
    import {signal, useComponent, onScopeDispose} from '@rue-js/rue'
    export const groups = signal([])
    export const trace = {invalid:0, opened:[], closed:[], calls:[], requests:[]}
    function read(details) {
      if (!details) trace.invalid++
      return details
    }
    function track(kind) {
      const token = kind + trace.opened.length
      trace.opened.push(token)
      onScopeDispose(() => trace.closed.push(token))
    }
    function Pending() { track('pending'); return <span>pending</span> }
    export function Detail(props) { track('detail'); return <strong>{props.title}</strong> }
    const Lazy = useComponent({
      loader: () => new Promise(resolve => trace.requests.push(resolve)),
      delay:0, loadingComponent:Pending
    })
    function Forward(props) {
      track('editor')
      return <div>
        <input title={props.title}/>
        <button onClick={() => props.send(props.path, props.title)}>{props.path}</button>
        <Lazy {...props}/>
      </div>
    }
    export function View() {
      return <main>{groups.get().map((group,g) =>
        <section key={group.id} data-group={group.id}>{group.rows.map(${row})}</section>
      )}</main>
    }
  `
  const { code } = swc.transformSync(source, {
    filename: 'nested-jsx-parity.tsx',
    jsc: {
      parser: { syntax: 'typescript', tsx: true },
      target: 'es2022',
      experimental: { plugins: [[resolve('packages/swc-plugin-rue/swc-plugin-rue.wasm'), {}]] },
    },
    module: { type: 'es6' },
  })
  // Run esbuild outside jsdom so TextEncoder and Uint8Array share a realm.
  return execFileSync(
    'esbuild',
    [
      '--bundle',
      '--alias:@rue-js/rue/internal=./packages/runtime/src/compiler-runtime/entries',
      '--alias:@rue-js/rue=./packages/runtime/src/hooks/useComponent.ts',
    ],
    {
      encoding: 'utf8',
      input: `${code}
      import {createMountedCompiledTestComponent} from './packages/runtime/__tests__/compiler-capability-test-runtime'
      const {dispose} = createMountedCompiledTestComponent(View, document.body)
      function write(version, hide = false) {
        const send = (...args) => trace.calls.push([version,...args])
        groups.set((version ? ['B','A'] : ['A','B']).map(id => ({
          id, send, rows:(version ? ['2','1'] : ['1','2']).map(n => {
            const visible = !(hide && id === 'A' && n === '1')
            return {id:n, visible, details:visible ? {
              title:id+n+version, options:version ? ['y','x'] : ['x','y']
            } : null}
          })
        })))
      }
      window.fixture = {trace, write, resolve:()=>trace.requests[0](Detail),
        dispose, release:()=>groups.dispose()}
      write(0)
    `,
    },
  )
}

describe.each(['direct ternary', 'destructured early return'])('%s', syntax => {
  it.each(['continuous', 'framed'])(
    '默认帧调度下重排、隐藏与迟到加载 (%s)',
    async mode => {
      const page = await browser.newPage()
      page.setDefaultTimeout(3000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', msg => {
        if (msg.type() === 'error') errors.push(msg.text())
      })
      try {
        await page.evaluate(() =>
          window.addEventListener('unhandledrejection', event => console.error(event.reason)),
        )
        await page.addScriptTag({ content: bundle(syntax === 'destructured early return') })
        const input = page.locator('input[title="B10-x"]')
        await input.fill('draft')
        const original = await input.elementHandle()
        const removed = await page.locator('input[title="A10-x"]').elementHandle()
        await page.locator('span').nth(7).waitFor()
        await page.locator('button').nth(4).click()
        await page.evaluate(framed => {
          const { write } = (window as any).fixture
          write(1)
          if (!framed) write(2, true)
        }, mode === 'framed')
        if (mode === 'framed') {
          await page.locator('input[title="B11-x"]').waitFor()
          expect(await page.locator('input').count()).toBe(8)
          await page.evaluate(() => (window as any).fixture.write(2, true))
        }
        await page.waitForFunction(
          () =>
            document.querySelectorAll('span').length === 6 &&
            document.querySelector('input[title="B12-x"]') !== null,
        )
        expect(await removed!.evaluate(el => el.isConnected)).toBe(false)
        expect(await page.evaluate(() => (window as any).fixture.trace.closed.length)).toBe(4)
        await page.evaluate(() => (window as any).fixture.resolve())
        await page.waitForFunction(() => document.querySelectorAll('strong').length === 6)
        expect(await page.locator('strong').allTextContents()).toEqual([
          'B22-y',
          'B22-x',
          'B12-y',
          'B12-x',
          'A22-y',
          'A22-x',
        ])
        expect(
          await page
            .locator('section')
            .evaluateAll(nodes => nodes.map(n => n.getAttribute('data-group'))),
        ).toEqual(['B', 'A'])
        const moved = page.locator('input').nth(3)
        expect(await moved.evaluate((el, old) => el === old, original)).toBe(true)
        expect(await moved.inputValue()).toBe('draft')
        await page.locator('button').nth(3).click()
        expect(await page.evaluate(() => (window as any).fixture.trace.calls)).toEqual([
          [0, 'B/1/1/0/x/0', 'B10-x'],
          [2, 'B/0/1/1/x/1', 'B12-x'],
        ])
        await page.evaluate(() => (window as any).fixture.write(3))
        await page.waitForFunction(() => document.querySelectorAll('strong').length === 8)
        expect(
          await page.locator('input[title="A13-x"]').evaluate((el, old) => el === old, removed),
        ).toBe(false)
        expect(await page.locator('input[title="B13-x"]').inputValue()).toBe('draft')
        const result = await page.evaluate(async () => {
          const { trace, dispose, write, release } = (window as any).fixture
          dispose()
          write(4)
          await new Promise<void>(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          )
          release()
          return {
            opened: trace.opened,
            closed: trace.closed,
            invalid: trace.invalid,
            requests: trace.requests.length,
            children: document.body.childElementCount,
          }
        })
        expect(errors).toEqual([])
        expect(result.invalid).toBe(0)
        expect(result.requests).toBe(1)
        expect(result.children).toBe(0)
        expect(result.opened.filter((s: string) => s.startsWith('detail'))).toHaveLength(8)
        expect(result.opened.filter((s: string) => s.startsWith('editor'))).toHaveLength(10)
        expect(result.closed.sort()).toEqual(result.opened.sort())
      } finally {
        await page.close()
      }
    },
    20000,
  )
})
