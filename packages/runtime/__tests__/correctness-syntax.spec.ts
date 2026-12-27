// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'
import { assertObservation } from './correctness-observations'

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

function model() {
  const effects: string[] = []
  const tool = {
    get push() {
      effects.push('get')
      return function (this: unknown, value: string) {
        effects.push(this === tool ? 'receiver' : 'lost')
        return 'tool:' + value
      }
    },
  }
  return {
    items: ['A'],
    record: { n: 1 },
    other: 0,
    effects,
    tool,
    absent: null as string[] | null,
    arg<T>(value: T) {
      effects.push('arg:' + value)
      return value
    },
  }
}

type State = ReturnType<typeof model>
type Operation = (state: State) => unknown

function outcome(run: () => unknown) {
  try {
    const value = run()
    return typeof value + ':' + String(value)
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    return 'throw:' + error.name
  }
}

function compare(scenario: string, expression: string, run: Operation) {
  const expected = model()
  const actual = model()
  const fixture = mountCompiledFixture(
    `
    import { useState, watch } from '@rue-js/rue'
    export let act, same, unrelated, read
    export const notifications = []
    export function View(props) {
      const [s] = useState(props.initial)
      const method = 'push'
      const arg = props.initial.arg
      watch(() => s.items.join(','), v => notifications.push('items:' + v))
      watch(() => s.record.n, v => notifications.push('n:' + v))
      watch(() => s.other, v => notifications.push('other:' + v))
      act = () => { return ${expression} }
      same = () => { s.record.n = s.record.n }
      unrelated = () => { s.other++ }
      read = () => [s.items.join(','), s.record.n, s.other]
      return <div><i>{s.items.join(',')}</i><i>{s.record.n}</i><i>{s.record.n}</i><i>{s.other}</i></div>
    }
  `,
    { props: { initial: actual } },
  )
  const api = fixture.exports
  const notifications: string[] = []
  const values = () => [expected.items.join(','), expected.record.n, expected.other] as const
  function step(name: string, reference: Operation, compiled: () => unknown) {
    const before = values()
    const result = outcome(() => reference(expected))
    const [items, n, other] = values()
    if (items !== before[0]) notifications.push('items:' + items)
    if (n !== before[1]) notifications.push('n:' + n)
    if (other !== before[2]) notifications.push('other:' + other)
    const measured = outcome(compiled)
    assertObservation(
      { scenario, mode: 'mount', scheduler: 'sync', step: name, phase: 'after' },
      {
        result,
        effects: expected.effects,
        memory: values(),
        dom: [items, n, n, other].map(String),
        notifications,
      },
      {
        result: measured,
        effects: actual.effects,
        memory: api.read(),
        dom: Array.from(fixture.host.querySelectorAll('i'), node => node.textContent),
        notifications: api.notifications,
      },
    )
  }
  try {
    step(
      'initial',
      () => undefined,
      () => undefined,
    )
    step('first', run, api.act)
    step('same', () => undefined, api.same)
    step(
      'unrelated',
      s => {
        s.other++
      },
      api.unrelated,
    )
    step('repeat', run, api.act)
  } finally {
    fixture.dispose()
  }
}

const push: Operation = s => s.items.push(s.arg('B'))
const assign: Operation = s => (s.record.n = s.arg(2))
const add: Operation = s => (s.record.n += s.arg(1))
const cases: [string, string, Operation][] = [
  ['push direct', "s.items.push(arg('B'))", push],
  ['push captured constant', "s.items[method](arg('B'))", push],
  ['push parenthesized', "(s.items.push)(arg('B'))", push],
  ['push asserted', "(s.items as string[]).push(arg('B'))", push],
  ['push optional receiver', "s.items?.push(arg('B'))", push],
  ['push optional method', "s.items.push?.(arg('B'))", push],
  ['push literal', "s.items['push'](arg('B'))", push],
  ['push asserted literal', "s.items?.['push' as const](arg('B'))", push],
  ['assign direct', 's.record.n = arg(2)', assign],
  ['assign parenthesized', '(s.record.n) = arg(2)', assign],
  ['assign asserted', '(s.record.n as number) = arg(2)', assign],
  ['add direct', 's.record.n += arg(1)', add],
  ['add parenthesized', '(s.record.n) += arg(1)', add],
  ['add asserted', '(s.record.n as number) += arg(1)', add],
  ['null receiver', "s.absent?.push(arg('B'))", s => s.absent?.push(s.arg('B'))],
  [
    'null grouped callee',
    "(s.absent?.push)(arg('B'))",
    s => {
      const method = s.absent?.push
      const arg = s.arg('B')
      if (!method) throw new TypeError()
      return method.call(s.absent, arg)
    },
  ],
  [
    'shadowed state',
    '((s) => { (s.record.n) = arg(9); return s.record.n })({ record: { n: 0 } })',
    s => {
      const local = { record: { n: 0 } }
      local.record.n = s.arg(9)
      return local.record.n
    },
  ],
  ['null optional method', "s.absent?.push?.(arg('B'))", s => s.absent?.push?.(s.arg('B'))],
  ['logical direct', 's.record.n ??= arg(2)', s => (s.record.n ??= s.arg(2))],
  ['logical asserted', '(s.record.n as number) ??= arg(2)', s => (s.record.n ??= s.arg(2))],
  ['custom direct', "s.tool.push(arg('B'))", s => s.tool.push(s.arg('B'))],
  ['custom optional', "(s.tool.push)?.(arg('B'))", s => s.tool.push(s.arg('B'))],
]

it.each(cases)('syntax %s', compare)

it('syntax reports the first stale DOM step', () => {
  const context = {
    scenario: 'push',
    mode: 'mount',
    scheduler: 'sync',
    step: 'first',
    phase: 'after',
  }
  expect(() => assertObservation(context, { dom: ['A,B'] }, { dom: ['A'] })).toThrow(
    JSON.stringify({ ...context, field: 'dom', expected: ['A,B'], actual: ['A'] }),
  )
})
