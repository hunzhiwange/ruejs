// @vitest-environment jsdom
import { compileComponent } from './compiled-component-test-utils'
import { schedulerDrain } from '../src/runtime-core/reactive-kernel/scheduler-core'
import { getSharedReactiveStorage } from '../src/runtime-core/reactive-kernel/shared-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as runtime from '../src'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'
import type { BlockRecord } from '../src/compiler-runtime/block'

function compile(body: string) {
  const code = compileComponent(
    `import { Fragment, useRef, ref, onMounted, signal, Teleport, KeepAlive, Suspense, Transition } from '@rue-js/rue'
     export const state = { calls: [] }
     export function Example() { ${body} }`,
    'fragment-ref.tsx',
  )
  const exports = {} as {
    Example(): BlockRecord
    state: {
      group: { current: readonly Element[] | null }
      calls: (readonly Element[] | null)[]
      set(ids: number[]): void
      ready(): void
    }
  }
  new Function('require', 'exports', code)(
    (id: string) => (id === '@rue-js/rue' ? runtime : resolveCompilerCapability(id)),
    exports,
  )
  const host = document.createElement('main')
  return {
    host,
    state: exports.state,
    dispose: createMountedCompiledTestComponent(exports.Example, host).dispose,
  }
}

describe('compiled Fragment ref', () => {
  it('keeps the same collection across keyed inserts, moves, removals and disposal', async () => {
    const { host, state, dispose } = compile(`
      const group = useRef(null)
      state.group = group
      const ids = ref([])
      state.set = values => { ids.value = values }
      return <Fragment ref={group}>
        {ids.value.map(id => <article key={id}>{id}</article>)}
      </Fragment>
    `)
    const elements = state.group.current!
    expect(elements).toEqual([])
    for (const ids of [[1, 2], [2, 3, 1], [3], [], [4]]) {
      const previous = new Map(elements.map(el => [el.textContent, el]))
      state.set(ids)
      await runtime.nextTick()
      expect(state.group.current).toBe(elements)
      expect(elements.map(el => el.textContent)).toEqual(ids.map(String))
      expect(elements).toEqual(Array.from(host.children))
      for (const el of elements) {
        if (previous.has(el.textContent)) expect(el).toBe(previous.get(el.textContent))
      }
    }
    dispose()
    expect(state.group.current).toBeNull()
    expect(elements).toEqual([])
    expect(host.childNodes).toHaveLength(0)
  })

  it('limits callback refs to top-level elements and releases them on unmount', () => {
    const { host, state, dispose } = compile(`
      return <section><i/><Fragment ref={els => state.calls.push(els)}>
        text<div><input /></div><Fragment><button/><span/></Fragment>
      </Fragment><em/></section>
    `)
    expect(state.calls).toHaveLength(1)
    const elements = state.calls[0]!
    expect(elements.map(el => el.localName)).toEqual(['div', 'button', 'span'])
    expect(elements[0].parentNode).toBe(host.firstElementChild)
    dispose()
    expect(state.calls).toEqual([[], null])
  })

  it('tracks multi-root children, conditional branches and nested fragments', async () => {
    const { state, dispose } = compile(`
      const show = ref(true)
      state.set = ids => { show.value = !!ids.length }
      const group = useRef(null)
      state.group = group
      function Pair() { return <><b/><strong/></> }
      return <Fragment ref={group}>
        <Pair/>
        {show.value ? <Fragment ref={els => state.calls.push(els)}><span/></Fragment> : <small/>}
      </Fragment>
    `)
    const nodes = state.group.current!
    expect(nodes.map(el => el.localName)).toEqual(['b', 'strong', 'span'])
    expect(state.calls[0]).toEqual([nodes[2]])
    state.set([])
    await runtime.nextTick()
    expect(nodes.map(el => el.localName)).toEqual(['b', 'strong', 'small'])
    expect(state.calls).toEqual([[], null])
    state.set([1])
    await runtime.nextTick()
    expect(state.calls[2]).toEqual([nodes[2]])
    dispose()
    expect(state.calls).toEqual([[], null, [], null])
  })

  it('exposes an initially populated list alongside an ordinary DOM ref on mount', () => {
    const { state, host, dispose } = compile(`
      const input = useRef(null)
      const group = useRef(null)
      const messages = [{ id: 1, text: 'hello' }]
      onMounted(() => state.calls.push([input.current, ...group.current]))
      return <Fragment ref={group}>
        <input ref={input}/>
        {messages.map(msg => <article key={msg.id}>{msg.text}</article>)}
      </Fragment>
    `)
    const [input, article] = Array.from(host.children)
    expect(article.textContent).toBe('hello')
    expect(state.calls).toEqual([[input, input, article]])
    dispose()
  })

  it('binds an empty fragment', () => {
    const { state, dispose } = compile('return <Fragment ref={els => state.calls.push(els)} />')
    expect(state.calls).toEqual([[]])
    dispose()
    expect(state.calls).toEqual([[], null])
  })
})

describe('Fragment refs at synchronous DOM commit', () => {
  afterEach(() => vi.unstubAllGlobals())

  // Drain Rue's own render queue without yielding to any browser microtasks.
  const flushDOM = () => schedulerDrain(getSharedReactiveStorage().scheduler)

  const list = `
    const ids = signal([])
    state.set = value => ids.set(value)
    const group = useRef(null)
    state.group = group
    return <Fragment ref={group}>{ids.get().map(id => <b key={id}>{id}</b>)}</Fragment>
  `

  it('works without browser mutation observers', () => {
    vi.stubGlobal('MutationObserver', undefined)
    const { state, dispose } = compile(list)
    state.set([1])
    flushDOM()
    expect(state.group.current?.[0].textContent).toBe('1')
    dispose()
  })

  it('keeps retained arrays current through consecutive list patches without waiting a tick', () => {
    const { state, host, dispose } = compile(list)
    const nodes = state.group.current!
    for (const ids of [[1], [1, 2, 3], [1, 2], [2, 1], [4, 2, 5, 1], [4, 5, 1], [], [6]]) {
      state.set(ids)
      flushDOM()
      expect(nodes.map(node => node.textContent)).toEqual(ids.map(String))
      expect(nodes).toEqual(Array.from(host.children))
    }
    dispose()
    expect(nodes).toEqual([])
  })

  it('synchronizes inner and outer refs without crossing sibling boundaries', () => {
    const { state, dispose } = compile(`
      const ids = signal([1])
      state.set = value => ids.set(value)
      const group = useRef(null)
      state.group = group
      return <section>
        <Fragment ref={group}>
          <i/>
          <Fragment ref={els => state.calls.push(els)}>
            {ids.get().map(id => <b key={id}>{id}</b>)}
          </Fragment>
          <u/>
        </Fragment>
        <Fragment ref={els => state.calls.push(els)}><strong/></Fragment>
      </section>
    `)
    const outer = state.group.current!
    const [inner, sibling] = state.calls
    for (const ids of [[1, 2], [2, 1], [], [3]]) {
      state.set(ids)
      flushDOM()
      expect(inner!.map(el => el.textContent)).toEqual(ids.map(String))
      expect(outer.slice(1, -1)).toEqual(inner)
      expect(outer[0].localName).toBe('i')
      expect(outer.at(-1)?.localName).toBe('u')
      expect(sibling!.map(el => el.localName)).toEqual(['strong'])
    }
    expect(state.calls).toHaveLength(2)
    dispose()
    expect([outer, inner, sibling]).toEqual([[], [], []])
  })

  it('tracks branch replacement, empty output and re-mounted list anchors', () => {
    const { state, dispose } = compile(`
      const ids = signal([])
      state.set = value => ids.set(value)
      const group = useRef(null)
      state.group = group
      return <Fragment ref={group}>
        {ids.get().length ? <>{ids.get().map(id => <b key={id}>{id}</b>)}</> : null}
      </Fragment>
    `)
    const nodes = state.group.current!
    for (const ids of [[1], [2, 3], [], [4], [5, 4]]) {
      state.set(ids)
      flushDOM()
      expect(nodes.map(el => el.textContent)).toEqual(ids.map(String))
    }
    dispose()
  })

  it('replaces opaque slot values between text siblings with arrays and null', () => {
    const { state, dispose } = compile(`
      const value = signal(null)
      state.set = ids => value.set(ids.length ? ids.map(id => {
        const el = document.createElement('i')
        el.textContent = String(id)
        return el
      }) : null)
      const group = useRef(null)
      state.group = group
      return <Fragment ref={group}>before{value.get()}after</Fragment>
    `)
    const nodes = state.group.current!
    for (const ids of [[1, 2], [3], [], [4]]) {
      state.set(ids)
      flushDOM()
      expect(nodes.map(el => el.textContent)).toEqual(ids.map(String))
    }
    dispose()
  })

  it('preserves exact DOM identity over repeated deterministic edits and swaps', () => {
    const { state, host, dispose } = compile(list)
    const nodes = state.group.current!
    let seed = 73
    const next = () => (seed = (seed * 16807) % 2147483647)
    const ids: number[] = []
    for (let step = 1; step <= 150; step++) {
      const previous = new Map(nodes.map(el => [el.textContent, el]))
      const index = next() % (ids.length || 1)
      switch (next() % 5) {
        case 0:
          ids.reverse()
          break
        case 1:
          ids.splice(index, 1)
          break
        case 2:
          ids.splice(index, 0, step)
          break
        default:
          ids.push(step)
      }
      state.set(ids.slice())
      flushDOM()
      expect(nodes.map(el => el.textContent)).toEqual(ids.map(String))
      expect(host.children.length).toBe(ids.length)
      nodes.forEach((el, i) => {
        expect(el).toBe(host.children[i])
        if (previous.has(el.textContent)) expect(el).toBe(previous.get(el.textContent))
      })
    }
    dispose()
  })

  it('isolates two lists separated by static siblings and skips descendant updates', () => {
    const { state, host, dispose } = compile(`
      const ids = signal([1])
      state.set = value => ids.set(value)
      const group = useRef(null)
      state.group = group
      return <Fragment ref={group}>
        {ids.get().map(id => <i key={id}>{id}</i>)}
        <div>{ids.get().map(id => <em key={id}>{id}</em>)}</div>
        {ids.get().map(id => <b key={id}>{id}</b>)}
      </Fragment>
    `)
    const nodes = state.group.current!
    for (const ids of [[1, 2, 3], [3, 2], [], [1]]) {
      state.set(ids)
      flushDOM()
      expect(nodes.map(el => el.localName)).toEqual([
        ...ids.map(() => 'i'),
        'div',
        ...ids.map(() => 'b'),
      ])
      expect(nodes).toEqual(Array.from(host.children))
    }
    dispose()
  })

  it('does not recreate a ref when work is queued before disposal', async () => {
    const { state, host, dispose } = compile(list)
    const nodes = state.group.current!
    state.set([1, 2, 3])
    dispose()
    dispose()
    await runtime.nextTick()
    expect(state.group.current).toBeNull()
    expect(nodes).toEqual([])
    expect(host.childNodes.length).toBe(0)
  })

  it('moves multi-root rows and clears removed callback refs exactly once', () => {
    const { state, host, dispose } = compile(`
      const ids = signal([1, 2])
      state.set = value => ids.set(value)
      const group = useRef(null)
      state.group = group
      return <Fragment ref={group}>
        {ids.get().map(id => <Fragment key={id} ref={els => state.calls.push(els)}>
          <b>{id}</b><i/>
        </Fragment>)}
      </Fragment>
    `)
    const nodes = state.group.current!
    expect(nodes.map(n => n.localName)).toEqual(['b', 'i', 'b', 'i'])
    const [first, second] = state.calls
    expect(first).toEqual(nodes.slice(0, 2))
    expect(second).toEqual(nodes.slice(2))
    state.set([2, 1])
    flushDOM()
    expect(nodes[0]).toBe(second![0])
    expect(nodes[2]).toBe(first![0])
    state.set([2])
    flushDOM()
    expect(first).toEqual([])
    expect(state.calls).toEqual([first, second, null])
    expect(nodes).toEqual(Array.from(host.children))
    dispose()
    expect(state.calls).toEqual([[], [], null, null])
  })

  it('skips the existing prefix on append and tail removal', () => {
    const { state, dispose } = compile(list)
    state.set([1, 2])
    flushDOM()
    const nodes = state.group.current!
    const start = nodes[0].previousSibling!
    const scan = vi.spyOn(start, 'nextSibling', 'get')
    try {
      state.set([1, 2, 3])
      flushDOM()
      expect(nodes.map(el => el.textContent)).toEqual(['1', '2', '3'])
      state.set([1, 2])
      flushDOM()
      expect(nodes.map(el => el.textContent)).toEqual(['1', '2'])
      expect(scan).not.toHaveBeenCalled()
    } finally {
      scan.mockRestore()
      dispose()
    }
  })

  it('ignores unrelated native sibling insertions', async () => {
    const { host, state, dispose } = compile(list)
    const external = document.createElement('aside')
    host.insertBefore(external, host.firstChild)
    await Promise.resolve()
    expect(state.group.current).toEqual([])
    dispose()
    expect(host.firstElementChild).toBe(external)
  })

  it('tracks elements as Teleport moves them in and out of a local range', () => {
    const { state, dispose } = compile(`
      const local = signal(false)
      const target = document.createElement('aside')
      state.set = ids => local.set(!!ids.length)
      const group = useRef(null)
      state.group = group
      return <Fragment ref={group}>
        <Teleport to={target} disabled={local.get()}><span/></Teleport>
      </Fragment>
    `)
    const nodes = state.group.current!
    expect(nodes).toEqual([])
    state.set([1])
    flushDOM()
    const first = nodes[0]
    expect(first.localName).toBe('span')
    state.set([])
    flushDOM()
    expect(nodes).toEqual([])
    state.set([1])
    flushDOM()
    expect(nodes[0]).toBe(first)
    dispose()
  })

  it('retains the active KeepAlive elements and restores parked DOM identity', () => {
    const { state, dispose } = compile(`
      const key = signal(1)
      state.set = ids => key.set(ids[0])
      const group = useRef(null)
      state.group = group
      return <Fragment ref={group}>
        <KeepAlive cacheKey={key.get()}><input/></KeepAlive>
      </Fragment>
    `)
    const nodes = state.group.current!
    const original = nodes[0]
    expect(original.localName).toBe('input')
    state.set([2])
    flushDOM()
    expect(nodes).toHaveLength(1)
    expect(nodes[0]).not.toBe(original)
    state.set([1])
    flushDOM()
    expect(nodes[0]).toBe(original)
    dispose()
  })

  it('drops the leaving snapshot when a transition finishes', () => {
    const { state, host, dispose } = compile(`
      const key = signal(1)
      state.set = ids => key.set(ids[0])
      const group = useRef(null)
      state.group = group
      return <Fragment ref={group}>
        <Transition css={false} childKey={key.get()} onLeave={(el, done) => { state.ready = done }}>
          <span/>
        </Transition>
      </Fragment>
    `)
    const nodes = state.group.current!
    const original = nodes[0]
    state.set([2])
    flushDOM()
    expect(nodes).toHaveLength(2)
    expect(nodes).toEqual(Array.from(host.children))
    state.ready()
    expect(nodes).toHaveLength(1)
    expect(nodes[0]).not.toBe(original)
    expect(nodes[0]).toBe(host.firstElementChild)
    dispose()
  })

  it('refreshes on Suspense resolution before the resolve callback reads the ref', async () => {
    const { state, dispose } = compile(`
      const group = useRef(null)
      state.group = group
      let pending = true
      const request = new Promise(resolve => { state.ready = () => { pending = false; resolve() } })
      function Child() { if (pending) throw request; return <strong/> }
      return <Fragment ref={group}>
        <Suspense fallback={<small/>} onResolve={() => state.calls.push(group.current.slice())}>
          <Child/>
        </Suspense>
      </Fragment>
    `)
    const nodes = state.group.current!
    expect(nodes[0].localName).toBe('small')
    state.ready()
    await Promise.resolve()
    await Promise.resolve()
    expect(nodes[0].localName).toBe('strong')
    expect(state.calls[0]?.[0]).toBe(nodes[0])
    dispose()
  })
})
