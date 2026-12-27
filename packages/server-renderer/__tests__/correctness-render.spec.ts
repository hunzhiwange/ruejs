// @vitest-environment jsdom
import { nextTick } from '../../runtime/src/runtime-core/reactive.browser'
import { expect, it } from 'vitest'
import { evaluateComponent } from '../../runtime/__tests__/compiled-component-test-utils'
import { _$createComponent } from '../../runtime/src/compiler-runtime/component-call'
import {
  compilerCapabilities,
  mountCompiledTestComponent,
} from '../../runtime/__tests__/compiler-capability-test-runtime'
import {
  assertObservation,
  observeDOM,
  type Observation,
} from '../../runtime/__tests__/correctness-observations'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { createRenderCase } from './correctness-render-cases'

function edit(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

for (const edited of [false, true]) {
  const sample = createRenderCase(edited)
  it(sample.id, async () => {
    const shared: Observation[] = []
    for (const mode of ['mount', 'hydrate'] as const) {
      const host = document.createElement('div')
      document.body.append(host)
      let events = 0
      const record = () => {
        events++
      }
      let props = { ...structuredClone(sample.initial), record }
      const ctx = {
        scenario: sample.id,
        mode,
        scheduler: 'nextTick',
        phase: 'mount',
        step: 0,
      }
      const read = () => ({
        ...observeDOM(host, { element: 'span', attributes: ['title'], input: 'input', keys: 'li' }),
        events,
      })
      let dispose: (() => void) | undefined
      try {
        let update: (next: typeof props) => void
        let flush: () => Promise<void>
        function capture() {
          const span = host.querySelector('span')!
          const input = host.querySelector('input')!
          const rows = new Map(
            Array.from(host.querySelectorAll('li'), row => [row.dataset.key, row]),
          )
          if (sample.beforeClaim !== null) input.value = sample.beforeClaim
          return { span, input, rows }
        }
        let original: ReturnType<typeof capture>
        if (mode === 'mount') {
          const state = compilerCapabilities.reactive.signal(props)
          const { exports } = evaluateComponent(sample.source)
          dispose = mountCompiledTestComponent(
            { Example: () => _$createComponent(exports.View, () => state.get()) },
            host,
          )
          flush = () => nextTick()
          update = next => state.set(next)
          await flush()
          assertObservation(ctx, sample.mounted, read())
          original = capture()
        } else {
          Object.assign(ctx, { mode: 'server', scheduler: 'static', phase: 'generate' })
          const server = compileNodePlan(sample.source, 'server')
          const html = await server.renderToString(server.View, {
            props: { ...structuredClone(sample.initial), record },
          })
          expect(html).toContain('A &amp; B ')
          expect(html).toContain('value="live"')
          ctx.phase = 'parse'
          host.innerHTML = html
          assertObservation(ctx, sample.parsed, read())
          ctx.phase = 'pre-edit'
          original = capture()
          Object.assign(ctx, { mode, scheduler: 'nextTick', phase: 'claim' })
          const client = compileNodePlan(
            sample.source + "\nexport {nextTick} from '@rue-js/rue'",
            'hydrate',
          )
          const root = client.hydrateRoot(host, client.View, { props })
          dispose = () => root.unmount()
          await root.ready
          update = next => root.updateProps(next)
          flush = () => client.nextTick()
        }
        const { span, input, rows } = original
        function check(expected: Observation) {
          const actual = {
            ...read(),
            reused: host.querySelector('span') === span,
            inputReused: host.querySelector('input') === input,
            rowsReused: Array.from(host.querySelectorAll('li')).every(
              row => rows.get(row.dataset.key) === row,
            ),
          }
          assertObservation(ctx, expected, actual)
          if (mode === 'mount') shared.push(actual)
          else assertObservation(ctx, shared[ctx.step], actual)
        }
        check(sample.ready)
        for (const step of sample.steps) {
          ctx.step++
          ctx.phase = step.action
          if (step.action === 'update') {
            props = { ...props, ...step.patch }
            update(props)
          } else if (step.action === 'input') edit(input, step.value)
          else input.form!.reset()
          await flush()
          check(step.expected)
        }
        ctx.phase = 'unmount'
        dispose()
        dispose = undefined
        edit(input, 'late')
        await flush()
        assertObservation(ctx, { events: 1 }, { events })
      } catch (error) {
        throw new Error(JSON.stringify(ctx), { cause: error })
      } finally {
        dispose?.()
        host.remove()
      }
    }
  })
}
