// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { mountCompiledFixture } from './compiled-component-test-utils'
import { setReactiveScheduling } from '../src/runtime-core/compiled'

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

const cases = [
  {
    name: 'explicit',
    params: 'props',
    attrs: 'base={props.base} alias={props.alias} value={props.value} select={props.select}',
  },
  { name: 'spread', params: 'props', attrs: '{...props}' },
  {
    name: 'destructured',
    params: '{base, alias, value, select}',
    attrs: 'base={base} alias={alias} value={value} select={select}',
  },
  {
    name: 'renamed',
    params: '{base, alias, value: label, select: send}',
    attrs: 'base={base} alias={alias} value={label} select={send}',
  },
  {
    name: 'body',
    params: 'props',
    setup: 'const {base, alias, value: label, select: send} = props',
    attrs: 'base={base} alias={alias} value={label} select={send}',
  },
  { name: 'before spread', params: 'props', attrs: 'value="before" {...props}' },
  { name: 'after spread', params: 'props', attrs: '{...props} value={props.base}' },
  {
    name: 'chained defaults',
    params: '{base, alias = base, value: label = alias, select}',
    attrs: 'value={label} select={select}',
  },
]

it.each(cases)(
  '$name keeps forwarded values and click handlers current',
  async ({ name, params, setup, attrs }) => {
    const {
      exports: app,
      host,
      flush,
      dispose,
    } = mountCompiledFixture(
      `
    import {signal} from '@rue-js/rue'
    export const rows = signal([])
    export const mounts = []
    function Leaf(props) {
      mounts.push('leaf')
      const {base, alias = base, value: label = alias} = props
      return <button data-label={String(label)}
        onClick={() => props.select(props.value, label, 'value' in props, ((label) => label)('local'))}>
        <span>{label}</span><b>{String(label)}</b>
      </button>
    }
    function Relay(${params}) {
      mounts.push('relay')
      ${setup ?? ''}
      return <Leaf ${attrs} />
    }
    export function View() {
      return <main>{rows.get().map(row => <Relay key={row.id} {...row} />)}</main>
    }
  `,
      { scheduling: 'microtask' },
    )
    const clicks: unknown[] = []
    let button: HTMLButtonElement | null = null
    try {
      const steps = [
        [{ base: 'A' }, 'A'],
        [{ base: 'B', value: undefined, alias: 'second' }, 'second'],
        [{ base: 'C', value: null }, null],
        [{ base: 'D', value: false }, false],
        [{ base: 'E', value: 0 }, 0],
        [{ base: 'F', value: '' }, ''],
        [{ base: 'G', value: 'normal' }, 'normal'],
        // Only the callback changes before the value is removed.
        [{ base: 'G', value: 'normal' }, 'normal'],
        [{ base: 'H' }, 'H'],
      ] as const
      for (const [index, [record, resolved]] of steps.entries()) {
        const { base } = record
        const present = 'value' in record
        let forwarded: unknown = present ? record.value : undefined
        if (name === 'before spread' && !present) forwarded = 'before'
        if (name === 'after spread') forwarded = base
        if (name === 'chained defaults') forwarded = resolved
        const label = forwarded === undefined ? resolved : forwarded
        const select = (...args: unknown[]) => clicks.push([index, ...args])
        app.rows.set([{ id: 'fixed', ...record, select }])
        await flush()
        button ??= host.querySelector('button')!
        expect(host.querySelector('button')).toBe(button)
        expect(app.mounts).toEqual(['relay', 'leaf'])
        button.click()
        expect(clicks.splice(0)).toStrictEqual([
          [index, forwarded, label, name !== 'spread' || present, 'local'],
        ])
        expect(button.dataset.label).toBe(String(label))
        expect(button.querySelector('b')!.textContent).toBe(String(label))
        expect(button.querySelector('span')!.textContent).toBe(
          label == null || typeof label === 'boolean' ? '' : String(label),
        )
      }
    } finally {
      dispose()
      app.rows.dispose()
    }
  },
)
