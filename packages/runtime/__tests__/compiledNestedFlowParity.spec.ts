// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { useComponent } from '../src/hooks/useComponent'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { compileComponent, mountCompiledFixture } from './compiled-component-test-utils'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'

afterEach(() => {
  vi.useRealTimers()
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

function rowSource(binding: string, branch: string) {
  const direct = binding === 'direct'
  const param = direct ? 'row' : '{id, visible, details}'
  const id = direct ? 'row.id' : 'id'
  const show = direct ? 'row.visible' : 'visible'
  const details = direct ? 'row.details' : 'details'
  const early = branch === 'early' || branch === 'braced'
  const title = early ? 'title' : `read(${details})?.title`
  const options = early ? 'options' : `(${details}?.options ?? [])`
  const card = `<ul key={${id}}>{${options}.map((option,i) =>
    <li key={option}><Forward
      path={[group.id,g,${id},r,option,i].join('/')}
      title={${title} + '-' + option}
      send={group.send}
    /></li>
  )}</ul>`
  const guard = branch === 'braced' ? '{ return null }' : 'return null;'
  if (early)
    return `(${param},r) => {
    if (!${show}) ${guard}
    const {title, options} = read(${details})
    return ${card}
  }`
  return `(${param},r) => { return ${show} ${branch === 'ternary' ? `? ${card} : null` : `&& ${card}`} }`
}

function mount(row: string, forwarding: string) {
  const attrs =
    forwarding === 'spread'
      ? '{...props}'
      : 'path={props.path} title={props.title} send={props.send}'
  const code = compileComponent(`
    import {signal, useComponent, onScopeDispose} from '@rue-js/rue'
    export const groups = signal([])
    export const requests = [], invalid = [], opened = [], closed = []
    function read(details) {
      if (!details) invalid.push(details)
      return details
    }
    function track(kind) {
      const token = kind + opened.length
      opened.push(token)
      onScopeDispose(() => closed.push(token))
    }
    function Loading() { track('pending'); return <span>pending</span> }
    export function Stale() { track('stale'); return <strong>stale</strong> }
    export function Editor(props) {
      track('editor')
      return <label data-path={props.path}>{props.title}<input title={props.title}
        onInput={event => props.send(props.path, props.title, event.target.value)}/></label>
    }
    const Lazy = useComponent({loader: () => new Promise(resolve => requests.push(resolve)), delay:0, loadingComponent: Loading,
      timeout:50, onError(error,retry,fail,attempt) {
        if (attempt === 1 && error.message.includes('timed out')) retry()
        else fail()
      }})
    function Forward(props) { return <Lazy ${attrs}/> }
    export function View() {
      return <main>{groups.get().map((group,g) =>
        <section key={group.id} data-group={group.id}>{group.rows.map(${row})}</section>
      )}</main>
    }
  `)
  const app: Record<string, any> = {}
  new Function('require', 'exports', code)(
    (id: string) => (id === '@rue-js/rue' ? { useComponent } : resolveCompilerCapability(id)),
    app,
  )
  const host = document.body
  const { dispose } = createMountedCompiledTestComponent(app.View, host)
  onTestFinished(() => {
    dispose()
    app.groups.dispose()
  })
  return { app, host, dispose }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

describe.each(['sync', 'microtask'] as const)('%s', scheduling => {
  describe.each(['direct', 'destructured'])('%s', binding => {
    describe.each(['ternary', 'and', 'early', 'braced'])('%s', branch => {
      it.each(['explicit', 'spread'])(
        'keeps live editors through %s forwarding',
        async forwarding => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
          setReactiveScheduling(scheduling)
          const { app, host, dispose } = mount(rowSource(binding, branch), forwarding)
          const calls: unknown[] = []
          function write(version: number, hidden = false, remove = false) {
            const send = (...args: unknown[]) => calls.push([version, ...args])
            app.groups.set(
              (remove ? ['B'] : version ? ['B', 'A'] : ['A', 'B']).map(id => ({
                id,
                send,
                rows: (version ? ['2', '1'] : ['1', '2']).map(n => {
                  const visible = !(hidden && id === 'A' && n === '1')
                  return {
                    id: n,
                    visible,
                    details: visible
                      ? { title: id + n + version, options: version ? ['y', 'x'] : ['x', 'y'] }
                      : null,
                  }
                }),
              })),
            )
          }
          const nodes = new Map<string, Element>()
          const drafts = new Map<string, string>()
          const leavesByKey = new Map<string, Element>()
          function check(version: number, keys: string[], pending = false) {
            expect(app.invalid).toEqual([])
            expect(app.requests).toHaveLength(pending ? 1 : 2)
            expect([...host.querySelectorAll('section')].map(s => s.dataset.group)).toEqual([
              ...new Set(keys.map(k => k[0])),
            ])
            const leaves = [...host.querySelectorAll('li')]
            expect(leaves).toHaveLength(keys.length)
            for (const [index, key] of keys.entries()) {
              const [group, n, option] = key
              const path = [
                group,
                (version ? 'BA' : 'AB').indexOf(group),
                n,
                (version ? '21' : '12').indexOf(n),
                option,
                (version ? 'yx' : 'xy').indexOf(option),
              ].join('/')
              const leaf = leaves[index]
              if (leavesByKey.has(key)) expect(leaf).toBe(leavesByKey.get(key))
              leavesByKey.set(key, leaf)
              expect(leaf.closest('section')!.dataset.group).toBe(group)
              const node = leaf.querySelector(pending ? 'span' : 'input')!
              expect(node).toBeTruthy()
              if (nodes.has(key)) expect(node).toBe(nodes.get(key))
              nodes.set(key, node)
              const title = group + n + version + '-' + option
              expect(leaf.textContent).toBe(pending ? 'pending' : title)
              if (pending) continue
              const input = node as HTMLInputElement
              expect(input.parentElement!.dataset.path).toBe(path)
              expect(input.title).toBe(title)
              expect(input.value).toBe(drafts.get(key) ?? '')
              input.value = 'draft-' + key
              drafts.set(key, input.value)
              input.dispatchEvent(new Event('input', { bubbles: true }))
              expect(calls.splice(0)).toEqual([[version, path, title, input.value]])
            }
            expect(new Set(app.closed).size).toBe(app.closed.length)
            expect(app.opened.length - app.closed.length).toBe(keys.length)
          }
          const moved = 'B2y B2x B1y B1x A2y A2x A1y A1x'.split(' ')
          const visible = moved.slice(0, 6)
          write(0)
          await flush()
          check(0, 'A1x A1y A2x A2y B1x B1y B2x B2y'.split(' '), true)
          write(1)
          await flush()
          check(1, moved, true)
          write(2, true)
          await flush()
          check(2, visible, true)
          const hiddenLeaves = moved.slice(6).map(key => leavesByKey.get(key)!)
          for (const key of moved.slice(6)) {
            expect(leavesByKey.get(key)!.isConnected).toBe(false)
            leavesByKey.delete(key)
          }
          expect(app.closed).toHaveLength(2)
          await vi.advanceTimersByTimeAsync(50)
          expect(app.requests).toHaveLength(2)
          app.requests[1](app.Editor)
          await flush()
          nodes.clear()
          check(2, visible)
          expect(app.closed).toHaveLength(8)
          write(3, true)
          write(4, true)
          await flush()
          check(4, visible)
          write(5)
          await flush()
          check(5, moved)
          for (const leaf of hiddenLeaves) expect(leaf.isConnected).toBe(false)
          write(6, false, true)
          await flush()
          check(6, moved.slice(0, 4))
          for (const key of moved.slice(4)) expect(nodes.get(key)!.isConnected).toBe(false)
          const opened = [...app.opened]
          dispose()
          app.requests[0](app.Stale)
          await flush()
          expect(app.opened).toEqual(opened)
          expect(app.invalid).toEqual([])
          expect(host.childNodes).toHaveLength(0)
          expect([...app.closed].sort()).toEqual([...app.opened].sort())
        },
      )
    })
  })
})

it.each(['sync', 'microtask'] as const)(
  'updates the nested row before reading combined props (%s)',
  async scheduling => {
    const {
      exports: app,
      host,
      flush,
      dispose,
    } = mountCompiledFixture(
      `
    import { signal } from '@rue-js/rue'
    export const groups = signal([{id:'a',version:0,rows:[{id:'x',details:'old'}]}])
    export const invalid = []
    function title(details) {
      if (!details) invalid.push(details)
      return details
    }
    function Card(props) { return <b>{props.version}:{props.title}</b> }
    export function View() {
      return <main>{groups.get().map(group => <section key={group.id}>
        {group.rows.map(row => row.details ?
          <Card key={row.id} version={group.version} title={title(row.details)}/> : null)}
      </section>)}</main>
    }
  `,
      { scheduling },
    )
    try {
      expect(host.textContent).toBe('0:old')
      app.groups.set([{ id: 'a', version: 1, rows: [{ id: 'x', details: 'new' }] }])
      await flush()
      expect(host.textContent).toBe('1:new')
      app.groups.set([{ id: 'a', version: 2, rows: [{ id: 'x', details: null }] }])
      await flush()
      expect(host.textContent).toBe('')
      expect(app.invalid).toEqual([])
    } finally {
      dispose()
      app.groups.dispose()
    }
  },
)
