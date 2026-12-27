import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import swc from '@swc/core'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, it } from 'vitest'
import {
  assertObservation,
  type Observation,
} from '../../../runtime/__tests__/correctness-observations'
import { compileNodePlan } from '../../../runtime/__tests__/node-plan-test-utils'
import { createRenderCase } from '../../../server-renderer/__tests__/correctness-render-cases'
import {
  injectLocalScript,
  launchCorrectnessBrowser,
  withCorrectnessPage,
} from './correctness-browser'

let browser: Browser
beforeAll(async () => {
  browser = await launchCorrectnessBrowser()
}, 180_000)
afterAll(async () => {
  await browser?.close()
})

type Mode = 'mount' | 'hydrate'

function bundle(source: string, mode: Mode) {
  const { code } = swc.transformSync(source, {
    filename: 'correctness-render.tsx',
    jsc: {
      parser: { syntax: 'typescript', tsx: true },
      target: 'es2022',
      experimental: {
        runPluginFirst: true,
        plugins: [
          [
            resolve('packages/swc-plugin-rue/swc-plugin-rue.wasm'),
            mode === 'mount' ? {} : { target: mode },
          ],
        ],
      },
    },
    module: { type: 'es6' },
  })
  const driver =
    mode === 'mount'
      ? `
    import { mountCompiledTestComponent } from './packages/runtime/__tests__/compiler-capability-test-runtime'
    import { _$createComponent } from './packages/runtime/src/compiler-runtime/component-call'
    import { signal } from '@rue-js/rue'
    function start(props) {
      const state = signal(props)
      const unmount = mountCompiledTestComponent({
        Example: () => _$createComponent(View, () => state.get())
      }, host)
      return { unmount, updateProps: next => state.set(next) }
    }`
      : `
    import { hydrateRoot } from '@rue-js/runtime/internal/hydrate'
    function start(props) { return hydrateRoot(host, View, { props }) }`
  return execFileSync(
    'esbuild',
    [
      '--bundle',
      '--conditions=development',
      '--alias:@rue-js/rue/internal=./packages/rue/src/compiler-runtime/entries',
    ],
    {
      encoding: 'utf8',
      input: `${code}
      ${driver}
      import { nextTick } from '@rue-js/rue'
      import { observeDOM } from './packages/runtime/__tests__/correctness-observations'
      const host = document.querySelector('main')
      let root, props, span, input, rows
      let events = 0
      window.fixture = {
        async start(initial) {
          props = {...initial, record: () => events++}
          root = start(props)
          await root.ready
          await nextTick()
        },
        capture() {
          span = host.querySelector('span')
          input = host.querySelector('input')
          rows = new Map(Array.from(host.querySelectorAll('li'), row => [row.dataset.key, row]))
        },
        update(patch) {
          props = {...props, ...patch}
          root.updateProps(props)
        },
        async read() {
          await nextTick()
          return {
            ...observeDOM(host, {element:'span', attributes:['title'], input:'input', keys:'li', original:span}),
            children: host.childElementCount,
            inputReused: host.querySelector('input') === input,
            rowsReused: Array.from(host.querySelectorAll('li')).every(row => rows?.get(row.dataset.key) === row),
            focused: document.activeElement === input,
            events
          }
        },
        unmount() { root.unmount() }
      }`,
    },
  )
}

const writes = `
  import { useState } from '@rue-js/rue'
  export function View(p) {
    const [s] = useState({items:['A'], record:{n:1}})
    return <section>
      <button onClick={() => { s.items?.push('B'); p.record() }}>push</button>
      <button onClick={() => { (s.record.n) = 2; p.record() }}>assign</button>
      <output>{s.items.join(',')}|{s.record.n}:{s.record.n}</output>
    </section>
  }
`

async function prepare(source: string, mode: Mode, initial: object) {
  let html = ''
  if (mode === 'hydrate') {
    const server = compileNodePlan(source, 'server')
    html = await server.renderToString(server.View, { props: { ...initial, record: () => {} } })
  }
  return { html, script: bundle(source, mode) }
}

for (const mode of ['mount', 'hydrate'] as const) {
  for (const edited of [false, true]) {
    const sample = createRenderCase(edited)
    it(sample.id + ' ' + mode, async () => {
      const ctx = { scenario: sample.id, mode, scheduler: 'nextTick', phase: 'compile', step: 0 }
      try {
        const { html, script } = await prepare(sample.source, mode, sample.initial)
        await withCorrectnessPage(browser, async page => {
          await page.setContent('<main>' + html + '</main>')
          await injectLocalScript(page, script)
          const check = async (expected: Observation) => {
            assertObservation(ctx, expected, await page.evaluate<Observation>('fixture.read()'))
          }
          const start = () => page.evaluate('fixture.start(' + JSON.stringify(sample.initial) + ')')
          ctx.phase = mode === 'mount' ? 'mount' : 'parse'
          if (mode === 'mount') await start()
          await check(mode === 'mount' ? sample.mounted : sample.parsed)
          await page.evaluate('fixture.capture()')
          ctx.phase = 'focus'
          const input = page.locator('input')
          await input.focus()
          if (sample.beforeClaim !== null) await input.fill(sample.beforeClaim)
          // Only an already mounted client sees the first native edit.
          const early = mode === 'mount' && edited ? 1 : 0
          if (mode === 'hydrate') {
            ctx.phase = 'before-claim'
            await check({
              ...sample.parsed,
              value: sample.beforeClaim ?? sample.parsed.value,
              focused: true,
            })
            ctx.phase = 'claim'
            await start()
          }
          await check({ ...sample.ready, focused: true, events: early })
          for (const step of sample.steps) {
            ctx.step++
            ctx.phase = step.action
            if (step.action === 'update')
              await page.evaluate('fixture.update(' + JSON.stringify(step.patch) + ')')
            else if (step.action === 'input') await input.fill(step.value)
            else await page.locator('form').evaluate(form => (form as HTMLFormElement).reset())
            await check({ ...step.expected, focused: true, events: early + step.expected.events })
          }
          ctx.phase = 'unmount'
          const old = await input.elementHandle()
          await page.evaluate('fixture.unmount()')
          await check({ children: 0, events: early + 1 })
          await old.evaluate(node => document.body.append(node))
          await old.fill('late')
          await check({ events: early + 1, text: '' })
        })
      } catch (error) {
        throw new Error(JSON.stringify(ctx), { cause: error })
      }
    })
  }

  it('render-03-writes ' + mode, async () => {
    const { html, script } = await prepare(writes, mode, {})
    await withCorrectnessPage(browser, async page => {
      await page.setContent('<main>' + html + '</main>')
      await injectLocalScript(page, script)
      const items = ['A']
      let n = 1
      const check = async (phase: string, step: number) => {
        assertObservation(
          { scenario: 'render-03-writes', mode, scheduler: 'nextTick', phase, step },
          { text: 'pushassign' + items.join(',') + '|' + n + ':' + n, events: step },
          await page.evaluate<Observation>('fixture.read()'),
        )
      }
      if (mode === 'hydrate') await check('parse', 0)
      await page.evaluate('fixture.start({})')
      await check('ready', 0)
      const buttons = await page.locator('button').elementHandles()
      items.push('B')
      await buttons[0].click()
      await check('optional push', 1)
      n = 2
      await buttons[1].click()
      await check('parenthesized write', 2)
      await page.evaluate('fixture.unmount()')
      assertObservation(
        { scenario: 'render-03-writes', mode, scheduler: 'nextTick', phase: 'unmount', step: 3 },
        { children: 0, events: 2 },
        await page.evaluate<Observation>('fixture.read()'),
      )
      for (const button of buttons) {
        await button.evaluate(node => document.body.append(node))
        await button.click()
      }
      assertObservation(
        {
          scenario: 'render-03-writes',
          mode,
          scheduler: 'nextTick',
          phase: 'late clicks',
          step: 4,
        },
        { text: '', events: 2 },
        await page.evaluate<Observation>('fixture.read()'),
      )
    })
  })
}
