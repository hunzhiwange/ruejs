// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as runtime from '../src'
import { compileComponent } from './compiled-component-test-utils'
import {
  compilerCapabilities,
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'
import type { BlockRecord } from '../src/compiler-runtime/block'

type MountedResult<TExports extends Record<string, any>> = {
  code: string
  exports: TExports
  host: HTMLElement
  dispose: () => void
}

const activeDisposers: Array<() => void> = []

afterEach(() => {
  while (activeDisposers.length > 0) {
    activeDisposers.pop()?.()
  }
  document.body.replaceChildren()
  runtime.setReactiveScheduling('frame')
})

function mountCompiledSource<TExports extends Record<string, any>>(
  source: string,
  options: {
    exportName?: string
    filename?: string
    props?: Record<string, unknown>
    scheduling?: 'sync' | 'microtask'
  } = {},
): MountedResult<TExports> {
  const {
    exportName = 'View',
    filename = 'cross-layer-regression.tsx',
    props = {},
    scheduling = 'sync',
  } = options

  compilerCapabilities.reactive.setReactiveScheduling(scheduling)
  const code = compileComponent(source, filename)
  const module = { exports: {} as TExports }

  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      if (id === '@rue-js/rue') return runtime
      const capability = resolveCompilerCapability(id)
      if (capability) return capability
      throw new Error(`Unexpected generated import: ${id}`)
    },
    module,
    module.exports,
  )

  const componentFactory = module.exports[exportName] as (
    componentProps: Record<string, unknown>,
  ) => BlockRecord
  if (typeof componentFactory !== 'function') {
    throw new Error(`Compiled fixture export is not a component factory: ${exportName}`)
  }

  const host = document.createElement('div')
  document.body.appendChild(host)
  const mounted = createMountedCompiledTestComponent(componentFactory, host, props)
  activeDisposers.push(mounted.dispose)

  return {
    code,
    exports: module.exports,
    host,
    dispose: mounted.dispose,
  }
}

describe('SWC + Runtime cross-layer compiled regressions', () => {
  it('refreshes pure createSelector className rows without crashing and syncs multiple selector bindings on the same row', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const pureSelectorFixture = mountCompiledSource<{
        View: () => BlockRecord
        rows: { value: Array<{ id: number; version: string }> }
        activeId: { value: number }
        clicked: string[]
      }>(
        `
      import { ref } from '@rue-js/rue'

      export const rows = ref([
        { id: 1, version: 'v1-a' },
        { id: 2, version: 'v1-b' },
      ])
      export const activeId = ref(1)
      export const clicked = []

      export function View() {
        return (
          <ul>
            {rows.value.map(row => (
              <li
                key={row.id}
                className={activeId.value === row.id ? 'dot active' : 'dot'}
                onClick={() => clicked.push(row.version)}
              >
                static
              </li>
            ))}
          </ul>
        )
      }
      `,
        { filename: 'selector-pure-row.tsx' },
      )

      const initialItems = Array.from(pureSelectorFixture.host.querySelectorAll('li'))
      expect(initialItems.map(li => li.className)).toEqual(['dot active', 'dot'])

      // Refresh row object references with the same keys; previously threw `_$rowPatchImpl is not a function`
      pureSelectorFixture.exports.rows.value = [
        { id: 1, version: 'v2-a' },
        { id: 2, version: 'v2-b' },
      ]
      await runtime.nextTick()
      expect(errorSpy).not.toHaveBeenCalled()

      const updatedItems = Array.from(pureSelectorFixture.host.querySelectorAll('li'))
      expect(updatedItems[0]).toBe(initialItems[0])
      expect(updatedItems[1]).toBe(initialItems[1])
      updatedItems[0].click()
      expect(pureSelectorFixture.exports.clicked).toEqual(['v2-a'])

      pureSelectorFixture.exports.activeId.value = 2
      await runtime.nextTick()
      expect(updatedItems.map(li => li.className)).toEqual(['dot', 'dot active'])

      const multiBindingFixture = mountCompiledSource<{
        View: () => BlockRecord
        rows: { value: Array<{ id: number; label: string }> }
        activeId: { value: number }
      }>(
        `
      import { ref } from '@rue-js/rue'

      export const rows = ref([
        { id: 1, label: 'Alpha' },
        { id: 2, label: 'Beta' },
      ])
      export const activeId = ref(1)

      export function View() {
        return (
          <ul role="listbox">
            {rows.value.map(row => (
              <li
                key={row.id}
                role="option"
                className={activeId.value === row.id ? 'item selected' : 'item'}
                aria-selected={activeId.value === row.id ? 'true' : 'false'}
              >
                {row.label}
              </li>
            ))}
          </ul>
        )
      }
      `,
        { filename: 'selector-multi-binding.tsx' },
      )

      const options = Array.from(multiBindingFixture.host.querySelectorAll('li'))
      expect(options.map(el => el.className)).toEqual(['item selected', 'item'])
      expect(options.map(el => el.getAttribute('aria-selected'))).toEqual(['true', 'false'])

      multiBindingFixture.exports.activeId.value = 2
      await runtime.nextTick()
      expect(options.map(el => el.className)).toEqual(['item', 'item selected'])
      expect(options.map(el => el.getAttribute('aria-selected'))).toEqual(['false', 'true'])

      multiBindingFixture.exports.activeId.value = 1
      await runtime.nextTick()
      expect(options.map(el => el.className)).toEqual(['item selected', 'item'])
      expect(options.map(el => el.getAttribute('aria-selected'))).toEqual(['true', 'false'])
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('handles array rest slice and object rest omission in list map without leaking destructured attributes', async () => {
    const fixture = mountCompiledSource<{
      View: () => BlockRecord
      tuples: { value: Array<[string, ...string[]]> }
      items: {
        value: Array<{
          id: string
          secret: string
          title: string
          'data-kind': string
        }>
      }
    }>(
      `
      import { ref } from '@rue-js/rue'

      export const tuples = ref([
        ['row-a', 'fast', 'safe'],
        ['row-b', 'tiny'],
      ])
      export const items = ref([
        { id: 'item-1', secret: 'hidden-1', title: 'First', 'data-kind': 'primary' },
        { id: 'item-2', secret: 'hidden-2', title: 'Second', 'data-kind': 'secondary' },
      ])

      export function View() {
        return (
          <section>
            <ul className="tuples">
              {tuples.value.map(([id, ...tags]) => (
                <li key={id}>{id}:{tags.join(',')}</li>
              ))}
            </ul>
            <div className="objects">
              {items.value.map(({ id, secret, ...attrs }) => (
                <article key={id} {...attrs}>
                  {id}:{secret}
                </article>
              ))}
            </div>
          </section>
        )
      }
      `,
      { filename: 'list-rest-destructure.tsx' },
    )

    const tupleItems = () =>
      Array.from(fixture.host.querySelectorAll('ul.tuples li'), el => el.textContent)
    const objectArticles = () => Array.from(fixture.host.querySelectorAll('div.objects article'))

    expect(tupleItems()).toEqual(['row-a:fast,safe', 'row-b:tiny'])
    expect(objectArticles().map(el => el.textContent)).toEqual([
      'item-1:hidden-1',
      'item-2:hidden-2',
    ])
    expect(objectArticles()[0].getAttribute('title')).toBe('First')
    expect(objectArticles()[0].getAttribute('data-kind')).toBe('primary')
    expect(objectArticles()[0].hasAttribute('id')).toBe(false)
    expect(objectArticles()[0].hasAttribute('secret')).toBe(false)

    fixture.exports.tuples.value = [
      ['row-b', 'tiny', 'clean'],
      ['row-a', 'fast'],
    ]
    fixture.exports.items.value = [
      { id: 'item-1', secret: 'updated-1', title: 'First Updated', 'data-kind': 'accent' },
    ]
    await runtime.nextTick()

    expect(tupleItems()).toEqual(['row-b:tiny,clean', 'row-a:fast'])
    expect(objectArticles()).toHaveLength(1)
    expect(objectArticles()[0].textContent).toBe('item-1:updated-1')
    expect(objectArticles()[0].getAttribute('title')).toBe('First Updated')
    expect(objectArticles()[0].getAttribute('data-kind')).toBe('accent')
    expect(objectArticles()[0].hasAttribute('id')).toBe(false)
    expect(objectArticles()[0].hasAttribute('secret')).toBe(false)
  })

  it('mounts and updates tbody-less multi-row tables and preformatted leading newlines accurately', async () => {
    const fixture = mountCompiledSource<{
      View: () => BlockRecord
      a: { value: string }
      b: { value: string }
      c: { value: string }
      code: { value: string }
    }>(
      `
      import { ref } from '@rue-js/rue'

      export const a = ref('A1')
      export const b = ref('B1')
      export const c = ref('C1')
      export const code = ref('const x = 1')

      export function View() {
        return (
          <div>
            <table>
              <tr>
                <td>{a.value}</td>
                <td>{b.value}</td>
              </tr>
              <tr>
                <td>{c.value}</td>
                <td>STATIC</td>
              </tr>
            </table>
            <pre>{"\\n"}{code.value}</pre>
          </div>
        )
      }
      `,
      { filename: 'html5-table-pre.tsx' },
    )

    const cells = () => Array.from(fixture.host.querySelectorAll('table td'), td => td.textContent)
    const pre = fixture.host.querySelector('pre')!

    expect(cells()).toEqual(['A1', 'B1', 'C1', 'STATIC'])
    expect(pre.textContent).toBe('\nconst x = 1')

    fixture.exports.a.value = 'A2'
    fixture.exports.b.value = 'B2'
    fixture.exports.c.value = 'C2'
    fixture.exports.code.value = 'const y = 2'
    await runtime.nextTick()

    expect(cells()).toEqual(['A2', 'B2', 'C2', 'STATIC'])
    expect(pre.textContent).toBe('\nconst y = 2')
  })

  it('supports rest-only component params, non-identifier prop keys, let destructuring, and for..of shadowing', async () => {
    const fixture = mountCompiledSource<{
      View: () => BlockRecord
      boxTitle: { value: string }
      btnLabel: { value: string }
      baseName: { value: string }
    }>(
      `
      import { ref } from '@rue-js/rue'

      export const boxTitle = ref('box-v1')
      export const btnLabel = ref('Save Draft')
      export const baseName = ref('Alice')

      function Box({ ...rest }) {
        return <div className="box" {...rest} />
      }

      function Btn({ 'aria-label': label, 'data-testid': testId }) {
        return (
          <button aria-label={label} data-testid={testId}>
            {label}
          </button>
        )
      }

      function BodyScope(props) {
        let { name } = props
        name = name + '!'
        const collected = []
        const entries = [{ tag: 'one' }, { tag: 'two' }]
        for (const props of entries) {
          const { tag } = props
          collected.push(tag)
        }
        return (
          <p className="body-scope">
            {name}|{props.name}|{collected.join(',')}
          </p>
        )
      }

      export function View() {
        return (
          <section>
            <Box title={boxTitle.value} data-state={boxTitle.value} />
            <Btn aria-label={btnLabel.value} data-testid="save-btn" />
            <BodyScope name={baseName.value} />
          </section>
        )
      }
      `,
      { filename: 'component-props-scope.tsx' },
    )

    const box = fixture.host.querySelector('.box')!
    const btn = fixture.host.querySelector('button')!
    const bodyScope = fixture.host.querySelector('.body-scope')!

    expect(box.getAttribute('title')).toBe('box-v1')
    expect(box.getAttribute('data-state')).toBe('box-v1')
    expect(btn.getAttribute('aria-label')).toBe('Save Draft')
    expect(btn.getAttribute('data-testid')).toBe('save-btn')
    expect(btn.textContent).toBe('Save Draft')
    expect(bodyScope.textContent).toBe('Alice!|Alice|one,two')

    fixture.exports.boxTitle.value = 'box-v2'
    fixture.exports.btnLabel.value = 'Publish Now'
    fixture.exports.baseName.value = 'Bob'
    await runtime.nextTick()

    expect(box.getAttribute('title')).toBe('box-v2')
    expect(box.getAttribute('data-state')).toBe('box-v2')
    expect(btn.getAttribute('aria-label')).toBe('Publish Now')
    expect(btn.textContent).toBe('Publish Now')
    expect(bodyScope.textContent).toBe('Alice!|Bob|one,two')
  })

  it('binds native Rue ref() on Fragment, normalizes htmlFor to for, and delegates clicks cleanly', async () => {
    const fixture = mountCompiledSource<{
      View: () => BlockRecord
      rueRef: { value: Element[] | null }
      fieldId: { value: string }
      count: { value: number }
    }>(
      `
      import { Fragment, ref } from '@rue-js/rue'

      export const rueRef = ref(null)
      export const fieldId = ref('username-input')
      export const count = ref(0)

      export function View() {
        return (
          <Fragment ref={rueRef}>
            <label htmlFor={fieldId.value}>Username</label>
            <label htmlFor="static-email">Email</label>
            <button onClick={() => { count.value += 1 }}>Count: {count.value}</button>
          </Fragment>
        )
      }
      `,
      { filename: 'fragment-ref-htmlfor-click.tsx' },
    )

    const labels = Array.from(fixture.host.querySelectorAll('label'))
    const button = fixture.host.querySelector('button')!

    expect(fixture.exports.rueRef.value).toEqual([labels[0], labels[1], button])
    expect(labels[0].getAttribute('for')).toBe('username-input')
    expect(labels[0].hasAttribute('htmlfor')).toBe(false)
    expect(labels[1].getAttribute('for')).toBe('static-email')
    expect(labels[1].hasAttribute('htmlfor')).toBe(false)
    expect(button.textContent).toBe('Count: 0')

    button.click()
    await runtime.nextTick()
    expect(fixture.exports.count.value).toBe(1)
    expect(button.textContent).toBe('Count: 1')

    fixture.exports.fieldId.value = 'nickname-input'
    await runtime.nextTick()
    expect(labels[0].getAttribute('for')).toBe('nickname-input')
    expect(labels[0].hasAttribute('htmlfor')).toBe(false)

    fixture.dispose()
    expect(fixture.exports.rueRef.value).toBeNull()
  })
})
