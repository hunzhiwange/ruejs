// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { compileComponent, mountCompiledFixture } from './compiled-component-test-utils'

const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  document.body.innerHTML = ''
})

describe('compiled state path codegen', () => {
  const source = `
    import { useState } from '@rue-js/rue';
    export let replace;
    export const hits = { name: 0, age: 0 };
    const counted = (key, value) => ({ toString() { hits[key]++; return value; } });
    export function View() { const [state, setState] = useState({ user: { name: counted('name', 'one'), age: counted('age', '1') } }); replace = setState; return <div><span>{state.user?.name}</span><b>{state.user.age}</b></div>; }
  `

  it('emits path reads and keeps an unchanged sibling DOM subscription cold', () => {
    const output = compileComponent(source)
    expect(output).toContain('_$compiledReadPath')
    expect(output).not.toContain('.get().user')
    expect(output).not.toContain('new Proxy')
    const fixture = mountCompiledFixture(source)
    disposals.push(fixture.dispose)
    expect(document.body.textContent).toBe('one1')
    const before = { ...fixture.exports.hits }
    fixture.exports.replace((previous: { user: Record<string, unknown> }) => ({
      ...previous,
      user: {
        ...previous.user,
        age: {
          toString() {
            fixture.exports.hits.age++
            return '2'
          },
        },
      },
    }))
    expect(document.body.textContent).toBe('one2')
    expect(fixture.exports.hits.name).toBe(before.name)
    expect(fixture.exports.hits.age).toBe(before.age + 1)
  })
})

it('updates computed paths and structural reads while preserving method receivers', () => {
  const fixture = mountCompiledFixture(`
    import { useState } from '@rue-js/rue'
    export let change, call
    export function View() {
      const [state] = useState({items: ['A'], obj: {value: 'x'}, value: {value: 'first'}, '1e-7': 'a',
        tool: { tag: 'ok', push(arg) { return this.tag + arg }, reverse() { return this.tag } }})
      const index = () => 0
      call = () => [state.tool.push('!'), state.tool.reverse()]
      change = () => {
        state.items[index()] = 'B'
        state.items['push']('C')
        state.value.value = 'second'
        state.obj.extra = 1
        delete state.obj.value
        state[1e-7] = 'b'
        state.tool = { ...state.tool, tag: 'next' }
      }
      return <div><i>{state.items[index()]}</i><i>{state.items.join('-')}</i><i>{state.items.length}</i>
        <i>{Object.keys(state.obj).join(',')}</i><i>{String('value' in state.obj)}</i>
        <i>{state.obj?.value ?? '-'}</i><i>{state[1e-7]}</i><i>{state.tool.reverse()}</i><i>{state.value.value}</i></div>
    }`)
  disposals.push(fixture.dispose)
  const values = () => Array.from(fixture.host.querySelectorAll('i'), node => node.textContent)
  expect(values()).toEqual(['A', 'A', '1', 'value', 'true', 'x', 'a', 'ok', 'first'])
  expect(fixture.exports.call()).toEqual(['ok!', 'ok'])
  fixture.exports.change()
  expect(values()).toEqual(['B', 'B-C', '2', 'extra', 'false', '-', 'b', 'next', 'second'])
  expect(fixture.exports.call()).toEqual(['next!', 'next'])
})

it('evaluates destructuring, loop targets and optional delete keys in JavaScript order', () => {
  const fixture = mountCompiledFixture(`
    import { useState } from '@rue-js/rue'
    export let assign, loop, remove, clear
    export const trace = []
    function mark(name, value) { trace.push(name); return value }
    export function View() {
      const [s] = useState({obj: {n: 'A'}})
      assign = () => { [s.obj[mark('target', 'n')]] = mark('source', ['B']) }
      loop = () => { for (s.obj[mark('loop', 'n')] of ['C', 'D']) trace.push(s.obj.n) }
      remove = () => delete s.obj?.[mark('delete', 'n')]
      clear = () => { s.obj = null }
      return <i>{s.obj?.n ?? 'gone'}</i>
    }`)
  disposals.push(fixture.dispose)
  const { assign, loop, remove, clear, trace } = fixture.exports
  assign()
  expect(fixture.host.textContent).toBe('B')
  loop()
  expect(fixture.host.textContent).toBe('D')
  expect(remove()).toBe(true)
  expect(fixture.host.textContent).toBe('gone')
  clear()
  expect(remove()).toBe(true)
  expect(trace).toEqual(['source', 'target', 'loop', 'C', 'loop', 'D', 'delete'])
})

describe('round 6 mounted state writes', () => {
  it.each([
    ['K01', 's.items.push(arg())'],
    ['K02', "s.items['push'](arg())"],
    ['K03', 's.items?.push(arg())'],
    ['K04', 's.items.push?.(arg())'],
    ['K05', '(s.items.push)(arg())'],
    ['K06', 's.items[method](arg())'],
    ['K07', 's.items!.push(arg())'],
    ['K08', "s.items?.['push'](arg())"],
    ['K09', 's?.items.push(arg())'],
    ['K10', 's.items.splice(1, 0, arg())'],
  ])('%s %s', async (id, write) => {
    const fixture = mountCompiledFixture(`
      import { useState } from '@rue-js/rue'
      export const trace = []
      export let change, read
      export function View() {
        const items = ['A']
        const key = '${id === 'K10' ? 'splice' : 'push'}'
        Object.defineProperty(items, key, {
          get() { trace.push('get'); return Array.prototype[key] }
        })
        const [s] = useState({ items })
        const method = 'push'
        const arg = () => { trace.push('arg'); return 'B' }
        change = () => ${write}
        read = () => items.join(',')
        return <p>{s.items.join(',')}</p>
      }`)
    disposals.push(fixture.dispose)
    const { change, read, trace } = fixture.exports
    expect([read(), fixture.host.textContent]).toEqual(['A', 'A'])
    expect(change()).toEqual(id === 'K10' ? [] : 2)
    await fixture.flush()
    expect(trace).toEqual(['get', 'arg'])
    expect([read(), fixture.host.textContent]).toEqual(['A,B', 'A,B'])
  })

  it.each([
    ['K11', 's.record.n = 2', '2:2'],
    ['K12', '(s.record.n) = 2', '2:2'],
    ['K13', '(s.record.n) += 1', '2:2'],
    ['K14', '(s.record.n)++', '2:2'],
    ['K15', 's.record!.n = 2', '2:2'],
    ['K16', '(s.record as {n:number}).n = 2', '2:2'],
    ['K17', '(s.record.n as number) = 2', '2:2'],
    ['K18', 's.record.n &&= 2', '2:2'],
    ['K19', 's.record.n ??= 2', '1:2'],
    ['K20', 's.record.n = s.other.n++', '2:3'],
  ])('%s %s', async (_, write, expected) => {
    const fixture = mountCompiledFixture(`
      import { useState } from '@rue-js/rue'
      export let change, read
      export function View() {
        const [s] = useState({ record: { n: 1 }, other: { n: 2 } })
        change = () => { ${write} }
        read = () => s.record.n + ':' + s.other.n
        return <p>{s.record.n + ':' + s.other.n}</p>
      }`)
    disposals.push(fixture.dispose)
    const { change, read } = fixture.exports
    expect([read(), fixture.host.textContent]).toEqual(['1:2', '1:2'])
    change()
    await fixture.flush()
    expect([read(), fixture.host.textContent]).toEqual([expected, expected])
  })

  it('K31 skips arguments for a null receiver', () => {
    const fixture = mountCompiledFixture(`
      import { useState } from '@rue-js/rue'
      export const calls = []
      export let change
      export function View() {
        const [s] = useState({ items: null })
        change = () => s.items?.push(calls.push(1))
        return <p>{s.items?.length ?? 0}</p>
      }`)
    disposals.push(fixture.dispose)
    expect(fixture.host.textContent).toBe('0')
    expect(fixture.exports.change()).toBeUndefined()
    expect(fixture.exports.calls).toEqual([])
    expect(fixture.host.textContent).toBe('0')
  })

  it('K32 preserves the receiver and evaluates a custom method and argument once', () => {
    const fixture = mountCompiledFixture(`
      import { useState } from '@rue-js/rue'
      export const trace = []
      export let change
      export function View() {
        const [s] = useState({ tool: {
          name: 'R',
          get push() {
            trace.push('get')
            return function(value) { trace.push(this.name + value); return this.name }
          }
        } })
        const arg = () => { trace.push('arg'); return '1' }
        change = () => (s.tool.push)(arg())
        return <p>{s.tool.name}</p>
      }`)
    disposals.push(fixture.dispose)
    expect(fixture.exports.change()).toBe('R')
    expect(fixture.exports.trace).toEqual(['get', 'arg', 'R1'])
    expect(fixture.host.textContent).toBe('R')
  })
})
