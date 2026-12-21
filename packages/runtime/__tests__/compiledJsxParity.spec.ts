// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { mountCompiledFixture } from './compiled-component-test-utils'
import { setReactiveScheduling } from '../src/runtime-core/compiled'

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

// Every variant must follow the same observable contract, including row identity.
const bindings = [
  {
    name: 'direct',
    param: 'row',
    prefix: '',
    id: 'row.id',
    label: '(row.name === undefined ? row.id : row.name)',
    hidden: 'row.hidden',
  },
  {
    name: 'local pattern',
    param: 'row',
    prefix: 'const { id, name = id, hidden } = row',
    id: 'id',
    label: 'name',
    hidden: 'hidden',
  },
  {
    name: 'parameter',
    param: '{ id, name = id, hidden }',
    prefix: '',
    id: 'id',
    label: 'name',
    hidden: 'hidden',
  },
  {
    name: 'renamed parameter',
    param: '{ id, name: title = id, hidden }',
    prefix: '',
    id: 'id',
    label: 'title',
    hidden: 'hidden',
  },
]
const variants = bindings.flatMap(({ name, param, prefix, id, label, hidden }) => {
  const derive = 'const text = ' + label + " + ':' + index"
  const card = `<Card key={${id}} text={text} select={() => clicks.push([${id}, text, index])} />`
  return [
    ['ternary', `${derive}; return ${hidden} ? null : ${card}`],
    ['logical', `${derive}; return !${hidden} && ${card}`],
    ['early return', `${derive}; if (${hidden}) return null; return ${card}`],
    ['braced guard', `if (${hidden}) { return null } ${derive}; return ${card}`],
    ['guard first', `if (${hidden}) return null; ${derive}; return ${card}`],
  ].map(([branch, body]) => ({
    name,
    branch,
    callback: `(${param}, index) => { ${prefix}\n${body} }`,
  }))
})
it.each(variants)(
  '$name / $branch keeps row data, state and events aligned',
  async ({ callback }) => {
    const {
      exports: app,
      host,
      flush,
      dispose,
    } = mountCompiledFixture(
      `
    import { signal, onScopeDispose } from '@rue-js/rue'
    export const rows = signal([{id:'a',name:'Alpha'}, {id:'b',name:'Beta'}])
    export const clicks = []
    export const released = []
    function Card({ text, select }) {
      const edits = signal(0)
      onScopeDispose(() => released.push('card'))
      return <button data-text={text} onClick={() => { edits.update(n => n + 1); select() }}>{text}/{edits.get()}</button>
    }
    export function View() {
      return <main>{rows.get().map(${callback})}</main>
    }
  `,
      { scheduling: 'microtask' },
    )
    const buttons = () => Array.from(host.querySelectorAll('button'))
    const update = async (rows: unknown[]) => {
      app.rows.set(rows)
      await flush()
    }
    try {
      expect(host.textContent).toBe('Alpha:0/0Beta:1/0')
      const [a, b] = buttons()
      b.click()
      await flush()
      await update([{ id: 'b', name: 'New' }, { id: 'a' }])
      expect(host.textContent).toBe('New:0/1a:1/0')
      expect(buttons()[0]).toBe(b)
      expect(buttons()[1]).toBe(a)
      expect(b.dataset.text).toBe('New:0')
      b.click()
      expect(app.clicks).toEqual([
        ['b', 'Beta:1', 1],
        ['b', 'New:0', 0],
      ])
      expect(app.released).toEqual([])
      await update([
        { id: 'b', hidden: true },
        { id: 'a', name: '' },
      ])
      expect(host.textContent).toBe(':1/0')
      expect(buttons()[0]).toBe(a)
      expect(app.released).toHaveLength(1)
      await update([{ id: 'b' }, { id: 'a', name: 'Last' }])
      expect(host.textContent).toBe('b:0/0Last:1/0')
      expect(buttons()[0]).not.toBe(b)
      expect(buttons()[1]).toBe(a)
      dispose()
      expect(app.released).toHaveLength(3)
    } finally {
      dispose()
      app.rows.dispose()
    }
  },
)

const readers = [
  ['direct', '(props)', 'const text = props.name === undefined ? props.id : props.name'],
  ['parameter', '({ id, name: text = id })', ''],
  ['body', '(props)', 'const { id, name: text = id } = props'],
  ['body shorthand', '(props)', 'const { id, name = id } = props; const text = name'],
  ['chained defaults', '({ id: key, alias = key, name: text = alias })', ''],
]
const senders = [
  ['explicit', 'id={item.id} name={item.name}'],
  ['spread', '{...item}'],
]
it.each(
  readers.flatMap(([reader, params, setup]) =>
    senders.map(([sender, attrs]) => ({ reader, params, setup, sender, attrs })),
  ),
)(
  '$sender props / $reader distinguishes missing, null and falsy values',
  async ({ params, setup, attrs }) => {
    const {
      exports: app,
      host,
      flush,
      dispose,
    } = mountCompiledFixture(`
    import { signal } from '@rue-js/rue'
    export const current = signal({id:'A', name:'start'})
    export const clicks = []
    function Label${params} {
      ${setup}
      return <button onClick={() => clicks.push({text})}>{String(text)}</button>
    }
    export function View() {
      const item = current.get()
      return <Label ${attrs} />
    }
  `)
    try {
      const button = host.querySelector('button')!
      expect(button.textContent).toBe('start')
      for (const [record, expected] of [
        [{ id: 'B', name: null }, null],
        [{ id: 'C', name: false }, false],
        [{ id: 'D', name: 0 }, 0],
        [{ id: 'E', name: '' }, ''],
        [{ id: 'F' }, 'F'],
        [{ id: 'G', name: undefined }, 'G'],
        [{ id: 'H', name: 'end' }, 'end'],
      ] as const) {
        app.current.set(record)
        await flush()
        expect(host.querySelector('button')).toBe(button)
        expect(button.textContent).toBe(String(expected))
        button.click()
        expect(app.clicks.splice(0)).toEqual([{ text: expected }])
      }
    } finally {
      dispose()
      app.current.dispose()
    }
  },
)

it('keeps raw children separate from explicit String while preserving JSX slots', async () => {
  const {
    exports: app,
    host,
    flush,
    dispose,
  } = mountCompiledFixture(`
    import { signal } from '@rue-js/rue'
    export const value = signal(false)
    function Label(props) {
      return <div><i>{props.label}</i><b>{String(props.label)}</b></div>
    }
    export function View() {
      return <main><Label label={value.get()} /><Label label={<em>slot</em>} /></main>
    }
  `)
  try {
    for (const value of [false, true, null, undefined, 0, 'next']) {
      app.value.set(value)
      await flush()
      expect(host.querySelector('i')!.textContent).toBe(
        value == null || typeof value === 'boolean' ? '' : String(value),
      )
      expect(host.querySelector('b')!.textContent).toBe(String(value))
      expect(host.querySelectorAll('em')).toHaveLength(2)
    }
  } finally {
    dispose()
    app.value.dispose()
  }
})

const guarded = [
  'const title = titleOf(row.details)',
  'const { name } = row.details; const title = titleOf({ name })',
]
it.each(
  guarded.flatMap(setup =>
    (['sync', 'microtask'] as const).map(scheduling => ({ setup, scheduling })),
  ),
)(
  '$scheduling / $setup only reads visible data and refreshes the retained row',
  async ({ setup, scheduling }) => {
    const {
      exports: app,
      host,
      flush,
      dispose,
    } = mountCompiledFixture(
      `
    import { signal } from '@rue-js/rue'
    export const rows = signal([{ id: 'a', details: null }])
    export const reads = []
    function titleOf(details) { reads.push(details); return details.name.toUpperCase() }
    function Card({ title }) {
      return <span>{title}</span>
    }
    export function View() {
      return <main>{rows.get().map(row => {
        if (!row.details) { return null }
        ${setup}
        return <Card key={row.id} title={title} />
      })}</main>
    }
  `,
      { scheduling },
    )
    try {
      expect(host.textContent).toBe('')
      for (const name of ['first', 'second', null, 'last']) {
        app.rows.set([{ id: 'a', details: name ? { name } : null }])
        await flush()
        expect(app.reads).not.toContain(null)
        expect(host.textContent).toBe(name?.toUpperCase() ?? '')
      }
    } finally {
      dispose()
      app.rows.dispose()
    }
  },
)
