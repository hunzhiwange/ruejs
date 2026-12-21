// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { useComponent } from '../src/hooks/useComponent'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { compileComponent } from './compiled-component-test-utils'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'

afterEach(() => {
  vi.useRealTimers()
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

function mount(scheduling: 'sync' | 'microtask', extracted: boolean) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setReactiveScheduling(scheduling)
  const code = compileComponent(`
    import { signal, onScopeDispose, useComponent } from '@rue-js/rue'
    export const rows = signal([{id:'a', name:'one'}, {id:'b', name:'two'}])
    export const requests = []
    export const errors = []
    export const renders = []
    export const releases = []
    export const clicks = []
    function Loading() {
      onScopeDispose(() => releases.push('loading'))
      return <span>pending</span>
    }
    export function Ready(props) {
      renders.push(props.title)
      onScopeDispose(() => releases.push(props.id))
      return <button onClick={() => props.select(props.title)}>{props.title}</button>
    }
    export function Stale() {
      renders.push('stale')
      return <b>stale</b>
    }
    const Lazy = useComponent({
      loader: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
      delay: 0, timeout: 50, loadingComponent: Loading,
      onError(error, retry, fail, attempt) {
        errors.push([attempt, error.message])
        attempt === 1 && error.message.includes('timed out') ? retry() : fail()
      }
    })
    function Row(props) {
      return <section>{props.show ? <Lazy id={props.id} title={props.title} select={props.select}/> : null}</section>
    }
    export function View() {
      return <main>{rows.get().map((row, index) => {
        const title = row.name + ':' + index
        const select = value => clicks.push([row.id, index, value])
        ${
          extracted
            ? 'return <Row key={row.id} show={!row.hidden} id={row.id} title={title} select={select}/>'
            : 'return <section key={row.id}>{!row.hidden ? <Lazy id={row.id} title={title} select={select}/> : null}</section>'
        }
      })}</main>
    }
  `)
  const app: Record<string, any> = {}
  new Function('require', 'exports', code)(
    (id: string) => (id === '@rue-js/rue' ? { useComponent } : resolveCompilerCapability(id)),
    app,
  )
  const host = document.body
  const mounted = createMountedCompiledTestComponent(app.View, host)
  onTestFinished(() => {
    mounted.dispose()
    app.rows.dispose()
  })
  expect(host.textContent).toBe('pendingpending')
  expect(app.requests).toHaveLength(1)
  return { app, host, dispose: mounted.dispose }
}

async function flush() {
  await vi.advanceTimersByTimeAsync(0)
}

describe.each(['sync', 'microtask'] as const)('shared loader (%s)', scheduling => {
  describe.each([false, true])('extracted row = %s', extracted => {
    it('keeps the pending subscriber and delivers its latest props after removing the initiator', async () => {
      const { app, host, dispose } = mount(scheduling, extracted)
      const pending = host.querySelectorAll('span')[1]
      app.rows.set([{ id: 'b', name: 'two' }])
      await flush()
      expect.soft(host.querySelector('span')).toBe(pending)
      expect.soft(app.releases).toEqual(['loading'])
      app.rows.set([{ id: 'b', name: 'updated' }])
      await flush()
      expect(host.textContent).toBe('pending')
      expect.soft(host.querySelector('span')).toBe(pending)
      app.requests[0].resolve(app.Ready)
      await flush()
      expect(app.requests).toHaveLength(1)
      expect(app.errors).toEqual([])
      expect(app.renders).toEqual(['updated:0'])
      expect(host.textContent).toBe('updated:0')
      host.querySelector('button')!.click()
      expect(app.clicks).toEqual([['b', 0, 'updated:0']])
      dispose()
      expect(app.releases).toEqual(['loading', 'loading', 'b'])
    })

    it.each(['resolve', 'reject'])(
      'ignores late %s after a shared timeout retry succeeds',
      async outcome => {
        const { app, host, dispose } = mount(scheduling, extracted)
        await vi.advanceTimersByTimeAsync(50)
        expect(app.requests).toHaveLength(2)
        expect(host.textContent).toBe('pendingpending')
        app.requests[1].resolve(app.Ready)
        await flush()
        expect(host.textContent).toBe('one:0two:1')
        const [a, b] = host.querySelectorAll('button')
        if (outcome === 'resolve') app.requests[0].resolve(app.Stale)
        else app.requests[0].reject(new Error('late'))
        await flush()
        expect(app.errors).toEqual([[1, 'Async component timed out after 50ms.']])
        expect(app.requests).toHaveLength(2)
        expect(app.renders).toEqual(['one:0', 'two:1'])
        expect(host.textContent).toBe('one:0two:1')
        expect(host.querySelectorAll('button')[0]).toBe(a)
        expect(host.querySelectorAll('button')[1]).toBe(b)
        a.click()
        b.click()
        expect(app.clicks).toEqual([
          ['a', 0, 'one:0'],
          ['b', 1, 'two:1'],
        ])
        expect(app.releases).toEqual(['loading', 'loading'])
        dispose()
        expect(app.releases.slice(2).sort()).toEqual(['a', 'b'])
      },
    )

    it.each(['resolve', 'reject'])(
      'does not render or clean up again on %s after all owners leave',
      async outcome => {
        const { app, host, dispose } = mount(scheduling, extracted)
        dispose()
        expect(app.releases).toEqual(['loading', 'loading'])
        if (outcome === 'resolve') app.requests[0].resolve(app.Ready)
        else app.requests[0].reject(new Error('offline'))
        await flush()
        expect(host.childNodes).toHaveLength(0)
        expect(app.errors).toEqual(outcome === 'resolve' ? [] : [[1, 'offline']])
        expect(app.renders).toEqual([])
        expect(app.releases).toEqual(['loading', 'loading'])
        expect(app.requests).toHaveLength(1)
      },
    )
  })
})
