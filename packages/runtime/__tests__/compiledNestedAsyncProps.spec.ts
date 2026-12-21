// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'
import { useComponent } from '../src/hooks/useComponent'
import { compileComponent, mountCompiledFixture } from './compiled-component-test-utils'
import { setReactiveScheduling } from '../src/runtime-core/compiled'

afterEach(() => {
  vi.useRealTimers()
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

const fixture = `
  import { signal, onScopeDispose } from '@rue-js/rue'
  export const data = signal(null)
  export const open = signal(true)
  export const prefix = signal('A')
  export const calls = []
  export const releases = []
  function Detail({ item, caption = 'untitled', submit }) {
    const id = item.id
    const title = caption + ':' + item.name
    onScopeDispose(() => releases.push('detail'))
    return <button data-id={id} onClick={() => submit(id, title)}>{title}</button>
  }
  function Panel(props) {
    const selected = props.record
    if (!selected) return <i>loading</i>
    if (selected.error) return <b>{selected.error}</b>
    return <Detail item={selected} caption={props.caption} submit={props.submit} />
  }
  export function View() {
    const source = data.get()
    const label = prefix.get()
    return <main>{open.get() ? <Panel record={source} caption={label} submit={(id, text) => calls.push([label, id, text])} /> : <p>closed</p>}</main>
  }
`

it.each(['sync', 'microtask'] as const)(
  'updates nested details across async branches (%s)',
  async scheduling => {
    const { exports: app, host, flush, dispose } = mountCompiledFixture(fixture, { scheduling })
    try {
      expect(host.textContent).toBe('loading')
      const load = async (value: unknown) => {
        app.data.set(await Promise.resolve(value))
        await flush()
      }
      await load({ id: 1, name: 'one' })
      expect(host.textContent).toBe('A:one')
      const button = host.querySelector('button')!
      app.prefix.set('B')
      await load({ id: 2, name: 'two' })
      expect(host.textContent).toBe('B:two')
      expect(host.querySelector('button')).toBe(button)
      expect(button.dataset.id).toBe('2')
      button.click()
      expect(app.calls).toEqual([['B', 2, 'B:two']])
      await load({ error: 'offline' })
      expect(host.textContent).toBe('offline')
      expect(app.releases).toEqual(['detail'])
      await load({ id: 3, name: 'three' })
      expect(host.textContent).toBe('B:three')
      app.open.set(false)
      await flush()
      expect(app.releases).toHaveLength(2)
      app.prefix.set(undefined)
      await load({ id: 4, name: 'four' })
      expect(host.textContent).toBe('closed')
      app.open.set(true)
      await flush()
      expect(host.textContent).toBe('untitled:four')
      app.prefix.set('C')
      await flush()
      expect(host.textContent).toBe('C:four')
      await load(null)
      expect(host.textContent).toBe('loading')
      expect(app.releases).toHaveLength(3)
      dispose()
      await load({ id: 5, name: 'late' })
      expect(app.releases).toHaveLength(3)
      expect(host.childNodes).toHaveLength(0)
    } finally {
      dispose()
      app.data.dispose()
      app.prefix.dispose()
      app.open.dispose()
    }
  },
)

function mountEditor(timeout?: number, view = 'View') {
  setReactiveScheduling('sync')
  const code = compileComponent(`
    import { signal, onScopeDispose, useComponent } from '@rue-js/rue'
    export const settings = signal({ title: 'old' })
    export const visible = signal(true)
    export const log = []
    export const requests = []
    export const rows = signal([{id: 'a'}, {id: 'b'}])
    export const clicks = []
    export function Board() {
      return <main>{rows.get().map((row, index) => {
        const title = row.id + ':' + index
        return <Wrapper key={row.id} show={!row.hidden}
          settings={{ title, note: row.note, select: () => clicks.push([row.id, index, title]) }} />
      })}</main>
    }
    export function Stale() { return <b>obsolete</b> }
    function Loading() { return <span>loading</span> }
    const Lazy = useComponent({
      loader: () => new Promise(resolve => requests.push(resolve)),
      loadingComponent: Loading,
      delay: 0,
      timeout: ${timeout},
      onError: (error, retry, fail, attempt) => attempt === 1 ? retry() : fail(),
    })
    export function Editor(props) {
      const count = signal(0)
      onScopeDispose(() => log.push('disposed'))
      return <button onClick={() => { count.update(n => n + 1); props.select?.() }}>{props.title}/{props.note ?? '-'}/{count.get()}</button>
    }
    export function Wrapper(props) {
      return <section>{props.show ? <Lazy {...props.settings} /> : <i>hidden</i>}</section>
    }
    export function View() {
      return <Wrapper show={visible.get()} settings={settings.get()} />
    }
  `)
  const app: Record<string, any> = {}
  new Function('require', 'exports', code)(
    (id: string) => (id === '@rue-js/rue' ? { useComponent } : resolveCompilerCapability(id)),
    app,
  )
  const host = document.body
  const mounted = createMountedCompiledTestComponent(app[view], host)
  const finishLoading = async (attempt = 0, component = app.Editor) => {
    app.requests[attempt](component)
    await Promise.resolve()
    await Promise.resolve()
  }
  const dispose = () => {
    mounted.dispose()
    app.visible.dispose()
    app.settings.dispose()
    app.rows.dispose()
  }
  return { app, host, mounted, finishLoading, dispose }
}

it('forwards current props without resetting an asynchronously loaded editor', async () => {
  const { app, host, mounted, finishLoading, dispose } = mountEditor()
  try {
    app.settings.set({ title: 'pending' })
    await finishLoading()
    expect(host.textContent).toBe('pending/-/0')
    const button = host.querySelector('button')!
    button.click()
    expect(host.textContent).toBe('pending/-/1')
    app.settings.set({ title: 'pending', note: 'new' })
    expect(host.textContent).toBe('pending/new/1')
    app.settings.set({ title: 'done' })
    expect(host.textContent).toBe('done/-/1')
    expect(host.querySelector('button')).toBe(button)
    expect(app.log).toEqual([])
    app.visible.set(false)
    expect(host.textContent).toBe('hidden')
    expect(app.log).toEqual(['disposed'])
    app.visible.set(true)
    expect(host.textContent).toBe('done/-/0')
    mounted.dispose()
    expect(app.log).toHaveLength(2)
  } finally {
    dispose()
  }
})

it('ignores a late loader after the parent switches away, then mounts with the latest props', async () => {
  const { app, host, finishLoading, dispose } = mountEditor()
  try {
    app.visible.set(false)
    app.settings.set({ title: 'hidden', note: 'latest' })
    await finishLoading()
    expect(host.textContent).toBe('hidden')
    expect(app.log).toEqual([])
    app.visible.set(true)
    expect(host.textContent).toBe('hidden/latest/0')
    expect(host.querySelectorAll('button')).toHaveLength(1)
    app.settings.set({ title: 'current' })
    expect(host.textContent).toBe('current/-/0')
    expect(app.log).toEqual([])
  } finally {
    dispose()
  }
  expect(app.log).toEqual(['disposed'])
})

it('keeps a shared loader alive when the first owner leaves before resolution', async () => {
  const { app, mounted, finishLoading, dispose } = mountEditor()
  const other = document.createElement('aside')
  document.body.append(other)
  const sibling = createMountedCompiledTestComponent(app.Wrapper, other, {
    show: true,
    settings: { title: 'sibling' },
  })
  try {
    expect(app.requests).toHaveLength(1)
    expect(other.textContent).toBe('loading')
    mounted.dispose()
    await finishLoading()
    expect(other.textContent).toBe('sibling/-/0')
    expect(document.body.querySelectorAll('button')).toHaveLength(1)
    other.querySelector('button')!.click()
    expect(other.textContent).toBe('sibling/-/1')
    expect(app.log).toEqual([])
  } finally {
    sibling.dispose()
    dispose()
  }
  expect(app.log).toEqual(['disposed'])
})

it('ignores the first request when it settles after a successful retry', async () => {
  vi.useFakeTimers()
  const { app, host, finishLoading, dispose } = mountEditor(20)
  try {
    expect(host.textContent).toBe('loading')
    await vi.advanceTimersByTimeAsync(20)
    expect(app.requests).toHaveLength(2)
    app.settings.set({ title: 'retry' })
    await finishLoading(1)
    const button = host.querySelector('button')!
    button.click()
    expect(host.textContent).toBe('retry/-/1')
    await finishLoading(0, app.Stale)
    expect(host.querySelector('button')).toBe(button)
    expect(host.textContent).toBe('retry/-/1')
    expect(app.log).toEqual([])
  } finally {
    dispose()
  }
})

it('keeps async row state and actions keyed when rows move, hide and return', async () => {
  const { app, host, finishLoading, dispose } = mountEditor(undefined, 'Board')
  try {
    expect(host.textContent).toBe('loadingloading')
    app.rows.set([{ id: 'b' }, { id: 'c' }])
    await Promise.resolve()
    await finishLoading()
    expect(host.textContent).toBe('b:0/-/0c:1/-/0')
    const [b, c] = Array.from(host.querySelectorAll('button'))
    b.click()
    app.rows.set([{ id: 'c' }, { id: 'b', note: 'edited' }])
    await Promise.resolve()
    expect(host.textContent).toBe('c:0/-/0b:1/edited/1')
    expect(host.querySelectorAll('button')[0]).toBe(c)
    expect(host.querySelectorAll('button')[1]).toBe(b)
    b.click()
    expect(app.clicks).toEqual([
      ['b', 0, 'b:0'],
      ['b', 1, 'b:1'],
    ])
    app.rows.set([{ id: 'b', hidden: true }, { id: 'c' }])
    await Promise.resolve()
    expect(host.textContent).toBe('hiddenc:1/-/0')
    expect(app.log).toEqual(['disposed'])
    app.rows.set([{ id: 'b' }, { id: 'c' }])
    await Promise.resolve()
    expect(host.textContent).toBe('b:0/-/0c:1/-/0')
    expect(host.querySelectorAll('button')[1]).toBe(c)
    app.rows.set([])
    await Promise.resolve()
    expect(host.textContent).toBe('')
    expect(app.log).toHaveLength(3)
  } finally {
    dispose()
  }
})

it('resolves each nested map parameter in its own scope after outer and inner moves', async () => {
  const {
    exports: app,
    host,
    flush,
    dispose,
  } = mountCompiledFixture(`
    import { signal } from '@rue-js/rue'
    export const groups = signal([{id: 'g', rows: [{id: 'a'}, {id: 'b'}]}])
    export const clicks = []
    export function View() {
      return <main>{groups.get().map((row, index) => {
        const heading = row.id + ':' + index
        return <section key={row.id}>
          <h2>{heading}</h2>
          {row.rows.map((row, index) => (
            <button key={row.id} onClick={() => clicks.push([heading, row.id, index])}>
              {row.id}:{index}
            </button>
          ))}
        </section>
      })}</main>
    }
`)
  try {
    expect(host.textContent).toBe('g:0a:0b:1')
    const [a, b] = Array.from(host.querySelectorAll('button'))
    app.groups.set([
      { id: 'h', rows: [{ id: 'a' }] },
      { id: 'g', rows: [{ id: 'b' }, { id: 'a' }] },
    ])
    await flush()
    expect(host.textContent).toBe('h:0a:0g:1b:0a:1')
    expect(host.querySelectorAll('button')[1]).toBe(b)
    expect(host.querySelectorAll('button')[2]).toBe(a)
    a.click()
    expect(app.clicks).toEqual([['g:1', 'a', 1]])
  } finally {
    dispose()
    app.groups.dispose()
  }
})

it.each([
  [
    'early return',
    'if (row.disabled) return <i key={row.id}>{caption}</i>; return <Card key={row.id} caption={caption} />',
  ],
  [
    'ternary',
    'return row.disabled ? <i key={row.id}>{caption}</i> : <Card key={row.id} caption={caption} />',
  ],
])('updates derived row props without remounting the same branch (%s)', async (_, render) => {
  const {
    exports: app,
    host,
    flush,
    dispose,
  } = mountCompiledFixture(`
    import { signal, onScopeDispose } from '@rue-js/rue'
    export const rows = signal([{id:'a',name:'one'}])
    export const log = []
    function Card(props) {
      const edits = signal(0)
      onScopeDispose(() => log.push('disposed'))
      return <button onClick={() => edits.update(n => n + 1)}>{props.caption}/{edits.get()}</button>
    }
    export function View() {
      return <main>{rows.get().map((row, index) => {
        const { name = 'unknown' } = row
        const caption = name + ':' + index
        ${render}
      })}</main>
    }
  `)
  try {
    const button = host.querySelector('button')!
    button.click()
    app.rows.set([{ id: 'a', name: 'two' }])
    await flush()
    expect(host.textContent).toBe('two:0/1')
    expect(host.querySelector('button')).toBe(button)
    app.rows.set([{ id: 'a', disabled: true }])
    await flush()
    expect(host.textContent).toBe('unknown:0')
    expect(app.log).toEqual(['disposed'])
    app.rows.set([{ id: 'a', disabled: true, name: 'three' }])
    await flush()
    expect(host.textContent).toBe('three:0')
    app.rows.set([{ id: 'a', name: 'four' }])
    await flush()
    expect(host.textContent).toBe('four:0/0')
  } finally {
    dispose()
    app.rows.dispose()
  }
})
