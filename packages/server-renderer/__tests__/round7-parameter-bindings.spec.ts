// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it('U11 U13 U25 share defaults and rest within each SSR and hydration instance', async () => {
  const source = `
    export let calls = 0
    export const seen = []
    export const supplied = {}
    const Count = ({ value: n = ++calls }) => <b>{n}:{({n}).n}</b>
    function Item({ value: item = {}, ...rest }) {
      const inner = item => ({item})
      seen.push({item, rest})
      return <p>{item === ({item}).item && inner(7).item === 7 ? 'same' : 'different'}:{rest === ({rest}).rest ? 'yes' : 'no'}</p>
    }
    export const View = () => <main><Count/><Count value={0}/><Item record={{children:5}} zero={0}/><Item/><Item value={supplied}/></main>
  `
  const host = document.createElement('div')
  function check(app: ReturnType<typeof compileNodePlan>) {
    expect(host.textContent).toBe('1:10:0same:yessame:yessame:yes')
    expect(app.calls).toBe(1)
    const [first, second, third] = app.seen
    expect(first.item).not.toBe(second.item)
    expect(third.item).toBe(app.supplied)
    expect(first.rest).not.toBe(second.rest)
    expect(Reflect.ownKeys(first.rest).sort()).toEqual(['record', 'zero'])
    expect(first.rest).toEqual({ record: { children: 5 }, zero: 0 })
    expect(third.rest).toEqual({})
  }
  const server = compileNodePlan(source, 'server')
  host.innerHTML = await server.renderToString(server.View)
  check(server)
  const first = host.firstChild
  const client = compileNodePlan(source, 'hydrate')
  const root = client.hydrateRoot(host, client.View)
  try {
    await root.ready
    expect(host.firstChild).toBe(first)
    check(client)
  } finally {
    root.unmount()
  }
})

it('U15 U20 rebind earlier inputs, withdrawn props and rest independently under providers', async () => {
  const source = `
    import {ref,createContext,useContext} from '@rue-js/rue'
    const Theme = createContext('none')
    export const input = ref({seed:'old',value:{name:'given'},extra:1})
    export const calls = []
    function make(name) {calls.push(name);return {name}}
    const Child = () => <i>{useContext(Theme)}</i>
    function Item({seed:first, value:item=make(first), ...rest}) {
      return <section><p>{first}:{item.name}</p><b>{Object.keys(rest).join(',')}:{rest.extra ?? rest.other}</b><Theme.Provider value="deep"><Child/></Theme.Provider></section>
    }
    export const View = () => <Theme.Provider value="outer"><Item {...input.value}/></Theme.Provider>
  `
  const host = document.createElement('div')
  const server = compileNodePlan(source, 'server')
  host.innerHTML = await server.renderToString(server.View)
  expect(host.textContent).toBe('old:givenextra:1deep')
  expect(server.calls).toEqual([])
  const client = compileNodePlan(source, 'hydrate')
  const root = client.hydrateRoot(host, client.View)
  try {
    await root.ready
    expect(client.calls).toEqual([])
    client.input.value = { seed: 'new', other: 2 }
    await vi.waitFor(() => expect(host.textContent).toBe('new:newother:2deep'))
    client.input.value = { seed: 'new', extra: 3 }
    await vi.waitFor(() => expect(host.textContent).toBe('new:newextra:3deep'))
    expect(client.calls).toEqual(['new'])
    client.input.value = { seed: 'next' }
    await vi.waitFor(() => expect(host.textContent).toBe('next:next:deep'))
    expect(client.calls).toEqual(['new', 'next'])
  } finally {
    root.unmount()
  }
})

it('binds aliases in order before setup and keeps defaulted children as slots', async () => {
  const source = `
    export const trace = []
    function mark(name) { trace.push(name); return name }
    function Box({v:a=mark('a'), v:b=mark(a+'b'), children:content=null}) {
      trace.push('setup')
      return <div>{b}:{a}{content}</div>
    }
    export const View = () => <Box><i>inside</i></Box>
  `
  const host = document.createElement('div')
  const server = compileNodePlan(source, 'server')
  host.innerHTML = await server.renderToString(server.View)
  expect(server.trace).toEqual(['a', 'ab', 'setup'])
  expect(host.textContent).toBe('ab:ainside')
  const child = host.querySelector('i')
  expect(child).toBeTruthy()
  const client = compileNodePlan(source, 'hydrate')
  const root = client.hydrateRoot(host, client.View)
  try {
    await root.ready
    expect(client.trace).toEqual(['a', 'ab', 'setup'])
    expect(host.querySelector('i')).toBe(child)
  } finally {
    root.unmount()
  }
})
