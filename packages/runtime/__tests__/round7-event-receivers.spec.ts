// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { _$compiledDelegateEvent } from '../src/compiler-runtime/compact-events'
import { mountCompiledFixture } from './compiled-component-test-utils'
import { compileNodePlan } from './node-plan-test-utils'

const phases = [
  ['onClick', 'click'],
  ['onClickCapture', 'click'],
  ['onFocus', 'focusin'],
  ['onFocusCapture', 'focus'],
] as const

for (const mode of ['mount', 'hydrate', 'delegate']) {
  it.each(mode === 'delegate' ? [phases[0]] : phases)(
    'round 7 E01–E08 ' + mode + ' %s preserves receiver and native event',
    async (prop, type) => {
      // Only zero-argument arrows delegate automatically. Exercise that runtime directly.
      const host = document.createElement('div')
      const record = vi.fn(function (this: unknown, event: Event) {
        return { receiver: this, event, target: event.currentTarget }
      })
      const object = { handleEvent: record }
      const bound = {}
      const lexical = {}
      function arrow(this: unknown) {
        return (event: Event) => record.call(this, event)
      }
      for (const [handler, receiver] of [
        [record, null],
        [object, object],
        [record.bind(bound), bound],
        [arrow.call(lexical), lexical],
      ] as const) {
        const source = 'export const View = props => <button ' + prop + '={props.handler} />'
        const props = { handler }
        let dispose: () => void
        if (mode === 'hydrate') {
          const server = compileNodePlan(source, 'server')
          const client = compileNodePlan(source, 'hydrate')
          host.innerHTML = await server.renderToString(server.View, { props })
          const original = host.firstChild
          const root = client.hydrateRoot(host, client.View, { props })
          await root.ready
          expect(host.firstChild).toBe(original)
          dispose = () => root.unmount()
        } else if (mode === 'delegate') {
          host.innerHTML = '<button></button>'
          dispose = _$compiledDelegateEvent(host, host.firstChild!, type, () => handler)
        } else {
          const mounted = mountCompiledFixture(source, { host, props })
          expect(mounted.code).toContain('.addEventListener(')
          expect(mounted.code).not.toContain('_$compiledDelegateEvent')
          dispose = mounted.dispose
        }
        const button = host.querySelector('button')!
        try {
          const event = new Event(type, { bubbles: type !== 'focus' })
          button.dispatchEvent(event)
          expect(record).toHaveBeenCalledTimes(1)
          const result = record.mock.results[0]!.value
          expect(result.target).toBe(button)
          expect(result.event).toBe(event)
          expect(result.receiver).toBe(receiver ?? button)
        } finally {
          dispose()
          record.mockClear()
        }
        button.dispatchEvent(new Event(type))
        expect(record).not.toHaveBeenCalled()
      }
    },
  )
}

it('restores currentTarget when a delegated object throws', () => {
  const root = document.createElement('div')
  const target = document.createElement('button')
  root.append(target)
  const event = new Event('click', { bubbles: true })
  const previous = { configurable: true, value: root }
  Object.defineProperty(event, 'currentTarget', previous)
  const error = new Error('handler')
  const report = vi.fn((e: ErrorEvent) => e.preventDefault())
  const read = vi.fn(() => ({
    handleEvent(e: Event) {
      expect(e.currentTarget).toBe(target)
      throw error
    },
  }))
  const dispose = _$compiledDelegateEvent(root, target, 'click', read)
  window.addEventListener('error', report)
  try {
    target.dispatchEvent(event)
    expect(read).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]?.[0].error).toBe(error)
    expect(event.currentTarget).toBe(root)
  } finally {
    window.removeEventListener('error', report)
    dispose()
  }
})

it('reads a direct handler and its method once, keeping its position across empty values', () => {
  const calls: string[] = []
  const method = vi.fn(
    () =>
      function (this: unknown) {
        expect(this).toBe(listener)
        calls.push('object')
      },
  )
  const listener = {
    get handleEvent() {
      return method()
    },
  }
  let current: unknown = () => calls.push('function')
  const read = vi.fn(() => current)
  const host = document.createElement('div')
  const mounted = mountCompiledFixture(
    'export const View = props => <button onClick={props.read()} />',
    { host, props: { read } },
  )
  const button = host.querySelector('button')!
  button.addEventListener('click', () => calls.push('native'))
  try {
    button.click()
    current = listener
    button.click()
    current = null
    button.click()
    current = listener
    button.click()
    expect(calls).toEqual(['function', 'native', 'object', 'native', 'native', 'object', 'native'])
    expect(read).toHaveBeenCalledTimes(4)
    expect(method).toHaveBeenCalledTimes(2)
  } finally {
    mounted.dispose()
  }
})
