// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { Fragment } from '@rue-js/rue'
import { nextTick, setReactiveScheduling } from '../src'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'
import { compileComponent, mountCompiledFixture } from './compiled-component-test-utils'
import type { BlockRecord } from '../src/compiler-runtime/block'

type Row = { id: string; value: number; hot?: boolean }
let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
  setReactiveScheduling('frame')
})

function mountRows(callback: string, extra = '') {
  const code = compileComponent(
    `
    import { Fragment, Fragment as Group, signal, onUnmounted } from '@rue-js/rue'
    export const rows = signal([{ id: 'a', value: 1 }, { id: 'b', value: 2 }])
    export const events = []
    ${extra}
    export const View = () => <section>{rows.get().map(${callback})}</section>
  `,
    'list-block-scope.tsx',
  )
  const exports = {} as { View(): BlockRecord; rows: { set(value: Row[]): void }; events: string[] }
  new Function('require', 'exports', code)(
    (id: string) => (id === '@rue-js/rue' ? { Fragment } : resolveCompilerCapability(id)),
    exports,
  )
  setReactiveScheduling('sync')
  dispose = createMountedCompiledTestComponent(exports.View, document.body).dispose
  const host = document.querySelector('section')!
  return {
    events: exports.events,
    nodes: () => Array.from(host.children),
    text: () => Array.from(host.children, node => node.textContent),
    update: async (...rows: Row[]) => {
      exports.rows.set(rows)
      await nextTick()
    },
  }
}

const a = { id: 'a', value: 3 }
const b = { id: 'b', value: 4 }
const c = { id: 'c', value: 5 }

describe('keyed Fragment rows', () => {
  it.each([
    [
      'expression',
      'row => <Fragment key={row.id}><span>{row.id}</span><em>{row.value}</em></Fragment>',
    ],
    [
      'block',
      `row => {
      const base = row.value * 10
      const label = base.toFixed(0)
      return <Fragment key={row.id}><span>{label}</span><em>{base}</em></Fragment>
    }`,
    ],
    ['alias', 'row => <Group key={row.id}><span>{row.id}</span><em>{row.value}</em></Group>'],
  ])('moves the complete %s range and updates reused rows', async (kind, callback) => {
    const { nodes, text, update } = mountRows(callback)
    const expected = (...rows: Row[]) =>
      rows.flatMap(row =>
        kind === 'block'
          ? [String(row.value * 10), String(row.value * 10)]
          : [row.id, String(row.value)],
      )
    const original = nodes()
    expect(original.map(node => node.localName)).toEqual(['span', 'em', 'span', 'em'])
    expect(text()).toEqual(expected({ ...a, value: 1 }, { ...b, value: 2 }))
    await update(b, c, a)
    expect(text()).toEqual(expected(b, c, a))
    for (const i of [0, 1]) {
      expect(nodes()[i]).toBe(original[i + 2])
      expect(nodes()[i + 4]).toBe(original[i])
    }
    await update(a, b)
    expect(text()).toEqual(expected(a, b))
    original.forEach((node, index) => expect(nodes()[index]).toBe(node))
    await update(b)
    expect(original[0].isConnected).toBe(false)
    expect(original[1].isConnected).toBe(false)
    expect(nodes()[0]).toBe(original[2])
    await update()
    expect(nodes()).toEqual([])
    await update(a)
    expect(text()).toEqual(expected(a))
    expect(nodes()[0]).not.toBe(original[0])
    dispose!()
    expect(document.body.childNodes).toHaveLength(0)
  })

  it('retains the edited input in a single-child fragment when reordered', async () => {
    const { nodes, update } = mountRows('row => <Fragment key={row.id}><input/></Fragment>')
    const first = nodes()[0] as HTMLInputElement
    first.value = 'draft'
    await update(b, a)
    expect(nodes()[1]).toBe(first)
    expect(first.value).toBe('draft')
  })

  it('disposes each row child once, including after a move and repeated unmount', async () => {
    const { events, update } = mountRows(
      'row => <Fragment key={row.id}><Child id={row.id}/><i/></Fragment>',
      `function Child(props) {
        const id = props.id
        events.push('mount ' + id)
        onUnmounted(() => events.push('dispose ' + id))
        return <b>{id}</b>
      }`,
    )
    await update(b, a)
    expect(events).toEqual(['mount a', 'mount b'])
    await update(a)
    expect(events).toEqual(['mount a', 'mount b', 'dispose b'])
    dispose!()
    dispose!()
    expect(events).toEqual(['mount a', 'mount b', 'dispose b', 'dispose a'])
  })
})

it('resolves destructured key aliases and recomputes row locals', async () => {
  const { nodes, text, update } = mountRows(`({ id, value }) => {
    const rowKey = id
    const label = value * 2
    return <li key={rowKey}>{label}</li>
  }`)
  const first = nodes()[0]
  expect(text()).toEqual(['2', '4'])
  await update(b, a)
  expect(text()).toEqual(['8', '6'])
  expect(nodes()[1]).toBe(first)
})

it('switches conditional returns independently for each key', async () => {
  const { nodes, text, update } = mountRows(`row => {
    const label = row.value.toFixed(0)
    if (row.hot) return <li key={row.id}>hot {label}</li>
    return <li key={row.id}>{label}</li>
  }`)
  const [first, second] = nodes()
  await update(b, { ...a, hot: true })
  expect(text()).toEqual(['4', 'hot 3'])
  expect(nodes()[0]).toBe(second)
  expect(first.isConnected).toBe(false)
  await update(a)
  expect(text()).toEqual(['3'])
})

it('moves a conditional Fragment as one range and replaces only the changed branch', async () => {
  const { nodes, text, update } = mountRows(`row => {
    const label = row.value.toFixed(0)
    if (row.hot) return (<Fragment key={row.id}><strong>{label}</strong><i>hot</i></Fragment>)
    return <Fragment key={row.id}><span>{label}</span><i>normal</i></Fragment>
  }`)
  const original = nodes()
  expect(text()).toEqual(['1', 'normal', '2', 'normal'])
  await update(b, { ...a, hot: true })
  expect(text()).toEqual(['4', 'normal', '3', 'hot'])
  expect(nodes()[0]).toBe(original[2])
  expect(nodes()[1]).toBe(original[3])
  expect(original[0].isConnected).toBe(false)
  expect(original[1].isConnected).toBe(false)
  await update(a)
  expect(text()).toEqual(['3', 'normal'])
})

it('keeps an empty row in order as its first and last children appear or disappear', async () => {
  const { nodes, text, update } = mountRows(`row => <Fragment key={row.id}>
    {row.hot ? <b>{row.id}</b> : null}
    {row.hot ? <i>{row.value}</i> : null}
  </Fragment>`)
  expect(nodes()).toHaveLength(0)
  await update({ ...a, hot: true }, b)
  expect(text()).toEqual(['a', '3'])
  const first = nodes()[0]
  await update({ ...b, hot: true }, { ...a, hot: true })
  expect(text()).toEqual(['b', '4', 'a', '3'])
  expect(nodes()[2]).toBe(first)
  await update(a, b)
  expect(nodes()).toHaveLength(0)
  await update({ ...b, hot: true })
  expect(text()).toEqual(['b', '4'])
})

it('keeps SVG row coordinates in scope on keyed replacement and reorder', async () => {
  const fixture = mountCompiledFixture(`
    import { signal } from '@rue-js/rue'
    const cPad = { t: 20, l: 16, r: 16 }
    const plotH = 164
    export const rows = signal([{id:'a', step:0}, {id:'b', step:1}])
    export const View = () => <svg>{rows.get().map(row => {
      const y = cPad.t + plotH - row.step * plotH
      return <g key={row.id}>
        <line x1={cPad.l} x2={700 - cPad.r} y1={y} y2={y}/>
        <text y={y - 6}>{(80 * row.step).toFixed(0)}ms</text>
      </g>
    })}</svg>
  `)
  dispose = fixture.dispose
  const line = document.querySelector('line')!
  expect(line.namespaceURI).toBe('http://www.w3.org/2000/svg')
  expect(line.getAttribute('y1')).toBe('184')
  expect(line.getAttribute('x2')).toBe('684')
  fixture.exports.rows.set([
    { id: 'b', step: 1 },
    { id: 'a', step: 0.5 },
  ])
  await nextTick()
  expect(document.querySelectorAll('line')[1]).toBe(line)
  expect(line.getAttribute('y1')).toBe('102')
  expect(line.getAttribute('y2')).toBe('102')
  expect(line.nextElementSibling?.getAttribute('y')).toBe('96')
  expect(line.nextElementSibling?.textContent).toBe('40ms')
})

it('updates derived component props and releases DOM refs even with a cleanup-like local', async () => {
  const { events, text, nodes, update } = mountRows(
    `row => {
      const registerRefCleanup = row.id
      const label = '#' + row.value
      return <Fragment key={row.id}>
        <input ref={node => events.push(registerRefCleanup + (node ? ':set' : ':clear'))}/>
        <Label label={label}/>
      </Fragment>
    }`,
    'const Label = props => <span>{props.label}</span>',
  )
  const original = nodes()
  expect(events).toEqual(['a:set', 'b:set'])
  expect(text()).toEqual(['', '#1', '', '#2'])
  await update(b, a)
  expect(nodes()[0]).toBe(original[2])
  expect(nodes()[3]).toBe(original[1])
  expect(text()).toEqual(['', '#4', '', '#3'])
  expect(events).toEqual(['a:set', 'b:set'])
  await update(b)
  expect(events).toEqual(['a:set', 'b:set', 'a:clear'])
  dispose!()
  expect(events).toEqual(['a:set', 'b:set', 'a:clear', 'b:clear'])
})

describe('list key scope', () => {
  it('keeps guarded locals and skips render-only calls when computing keys', async () => {
    const { nodes, text, update, events } = mountRows(
      `({ id, value }) => {
      if (!value) return null
      const scope = 'outfit/' + id
      const label = record(scope)
      return <details key={scope}>{label}</details>
    }`,
      'function record(scope) { events.push(scope); return scope }',
    )
    const original = nodes()
    expect(events).toEqual(['outfit/a', 'outfit/b'])
    await update(b, { ...a, value: 0 })
    expect(text()).toEqual(['outfit/b'])
    expect(nodes()[0]).toBe(original[1])
    await update(a, b)
    expect(text()).toEqual(['outfit/a', 'outfit/b'])
    expect(nodes()[1]).toBe(original[1])
  })

  it('keeps local keys after a render-only statement without repeating it', () => {
    const { text, events } = mountRows(`row => {
      if (!row.value) return null
      events.push(row.id)
      const key = row.id + '/detail'
      return <li key={key}>{row.id}</li>
    }`)
    expect(text()).toEqual(['a', 'b'])
    expect(events).toEqual(['a', 'b'])
  })

  it('resolves keys in nested branches on reorder', async () => {
    const { nodes, update } = mountRows(`row => {
      if (row.value % 2) {
        const odd = row.id + '/odd'
        return <li key={odd}>{row.id}</li>
      }
      const even = row.id + '/even'
      return <li key={even}>{row.id}</li>
    }`)
    const original = nodes()
    await update(b, a)
    expect(nodes()[0]).toBe(original[1])
    expect(nodes()[1]).toBe(original[0])
  })

  it('does not read the key of a missing value', async () => {
    const { text, update } = mountRows(`row => {
      const detail = row.value ? row : null
      if (!detail) return null
      return <li key={detail.id}>{detail.id}</li>
    }`)
    await update({ ...a, value: 0 }, b)
    expect(text()).toEqual(['b'])
  })
})

describe('conditional list keys', () => {
  it.each([
    'row => row.value ? <li key={keyOf(row)}>{row.id}</li> : null',
    'row => !!row.value && <li key={keyOf(row)}>{row.id}</li>',
    'row => !row.value || <li key={keyOf(row)}>{row.id}</li>',
    `row => {
      switch (row.value) {
        case 0: return null
        default: {
          const key = row.id + '/item'
          return <li key={key}>{row.id}</li>
        }
      }
    }`,
  ])('handles nullable keys in %s', async callback => {
    const { text, update } = mountRows(
      callback,
      'function keyOf(row) { if (!row.value) throw Error("read hidden key"); return row.id }',
    )
    await update({ ...a, value: 0 }, b)
    expect(text()).toEqual(['b'])
  })
})

it('does not evaluate unrelated row declarations inside the key selector', () => {
  const { events, text } = mountRows(
    `row => {
      const key = makeKey(row)
      const label = record(row)
      return <li key={key}>{label}</li>
    }`,
    `function makeKey(row) { return 'item/' + row.id }
     function record(row) { events.push(row.id); return row.id }`,
  )
  expect(text()).toEqual(['a', 'b'])
  expect(events).toEqual(['a', 'b'])
})

it('does not confuse an empty row with a visible numeric key', async () => {
  const { nodes, update, text } = mountRows(
    'row => row.value > 0 ? <li key={row.value}>{row.id}</li> : null',
  )
  const first = nodes()[0]
  await update({ ...a, value: 1 }, { ...b, value: 0 })
  expect(text()).toEqual(['a'])
  expect(nodes()[0]).toBe(first)
  await update({ ...b, value: 0 }, { ...a, value: 1 })
  expect(text()).toEqual(['a'])
  expect(nodes()[0]).toBe(first)
})
