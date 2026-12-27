// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { mountCompiledFixture } from '../../runtime/__tests__/compiled-component-test-utils'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { setReactiveScheduling } from '../../runtime/src/runtime-core/compiled'

afterEach(() => {
  document.body.replaceChildren()
  setReactiveScheduling('frame')
})

it.each([5, 0])(
  'U01 U02 U05 with U03 U04 U06 U22 controls: record children starting at %i',
  async initial => {
    const source = `
    import {ref} from '@rue-js/rue'
    export const value = ref(${initial})
    const RecordView = p => <div><i>{p.record.children}</i><i>{p.record['children']}</i></div>
    function Outer(p) { return <section>{p.children}</section> }
    const Inner = ({children: content}) => <article>{content}</article>
    export const View = () => <main>
      <RecordView record={{children:value.value}}/>
      <Outer><Inner><b>{value.value}</b></Inner></Outer>
    </main>
  `
    const host = document.body
    function check(value: number) {
      expect(Array.from(host.querySelectorAll('i'), node => node.textContent)).toEqual([
        String(value),
        String(value),
      ])
      expect(host.querySelector('section article b')?.textContent).toBe(String(value))
    }
    const mounted = mountCompiledFixture(source)
    try {
      check(initial)
      mounted.exports.value.value = 9
      await vi.waitFor(() => check(9))
    } finally {
      mounted.dispose()
    }
    const server = compileNodePlan(source, 'server')
    host.innerHTML = await server.renderToString(server.View)
    check(initial)
    const first = host.querySelector('i')
    const client = compileNodePlan(source, 'hydrate')
    const root = client.hydrateRoot(host, client.View)
    try {
      await root.ready
      check(initial)
      expect(host.querySelector('i')).toBe(first)
      client.value.value = 9
      await vi.waitFor(() => check(9))
    } finally {
      root.unmount()
    }
  },
)
