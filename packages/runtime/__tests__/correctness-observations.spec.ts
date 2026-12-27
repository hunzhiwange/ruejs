import { describe, expect, it } from 'vitest'
import { assertObservation, observeDOM } from './correctness-observations'

const context = {
  scenario: 'DOM-01',
  mode: 'hydrate',
  scheduler: 'sync',
  phase: 'update',
  step: 2,
  seed: 1227,
}

describe('correctness observations', () => {
  it('reads only the selected root and keeps whitespace, namespaces and live form state', () => {
    const host = document.createElement('div')
    host.innerHTML =
      '<input value="outside"><section> a<!--rue--> b <input value="start" title=""><svg><use/></svg></section>'
    const root = host.querySelector('section')!
    const input = root.querySelector('input')!
    let calls = 0
    input.addEventListener('input', () => calls++)
    input.value = 'edited'
    input.dispatchEvent(new Event('input'))
    const actual = {
      ...observeDOM(root, {
        input: 'input',
        element: 'input',
        attributes: ['title', 'hidden'],
        original: input,
      }),
      svg: observeDOM(root, { element: 'use' }).namespace,
      calls,
    }
    const expected = {
      text: ' a b ',
      value: 'edited',
      defaultValue: 'start',
      checked: false,
      defaultChecked: false,
      'attr:title': '',
      'attr:hidden': null,
      namespace: 'http://www.w3.org/1999/xhtml',
      svg: 'http://www.w3.org/2000/svg',
      reused: true,
      calls: 1,
    }
    expect(actual).toEqual(expected)
    assertObservation(context, expected, actual)
  })

  it.each([
    ['attr:title', '', null],
    ['checked', false, 'false'],
    ['text', ' a ', 'a'],
    ['namespace', 'http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xhtml'],
    ['calls', 1, 2],
    ['value', 'edited', 'start'],
  ] as const)('reports the first mismatch in %s with replay context', (field, expected, actual) => {
    expect(() =>
      assertObservation(context, { [field]: expected, later: 1 }, { [field]: actual, later: 2 }),
    ).toThrow(new Error(JSON.stringify({ ...context, field, expected, actual })))
  })

  it('distinguishes an unobserved field from an absent attribute', () => {
    const phase = { scenario: 'DOM-02', mode: 'server', scheduler: 'sync', phase: 'parse', step: 0 }
    expect(() => assertObservation(phase, { 'attr:title': null }, {})).toThrow(
      new Error(
        JSON.stringify({
          ...phase,
          field: 'attr:title',
          expected: null,
          actual: { missing: true },
        }),
      ),
    )
  })

  it('detects replacement even with identical text', () => {
    const root = document.createElement('div')
    root.innerHTML = '<b>same</b>'
    const original = root.firstElementChild!
    original.replaceWith(original.cloneNode(true))
    const actual = observeDOM(root, { element: 'b', original })
    expect(actual.text).toBe('same')
    expect(() => assertObservation(context, { text: 'same', reused: true }, actual)).toThrow(
      new Error(JSON.stringify({ ...context, field: 'reused', expected: true, actual: false })),
    )
  })

  it('preserves the key sequence across moves and removals', () => {
    const root = document.createElement('div')
    root.innerHTML = '<i data-key="a"></i><i data-key="b"></i>'
    const read = () => observeDOM(root, { keys: 'i' })
    const initial = read()
    root.prepend(root.lastElementChild!)
    const moved = read()
    root.lastElementChild!.remove()
    const removed = read()
    assertObservation(context, { keys: ['a', 'b'] }, initial)
    expect(initial.keys).toEqual(['a', 'b'])
    expect(moved.keys).toEqual(['b', 'a'])
    expect(removed.keys).toEqual(['b'])
    for (const [before, after] of [
      [initial, moved],
      [moved, removed],
    ] as const) {
      expect(() => assertObservation(context, before, after)).toThrow(
        new Error(
          JSON.stringify({ ...context, field: 'keys', expected: before.keys, actual: after.keys }),
        ),
      )
    }
  })
})
