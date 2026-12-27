// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it('restores progressive action state and claims it without resetting before interactive submissions', async () => {
  const client = `import {useActionState} from '@rue-js/runtime/internal/reactive';
    const action = Object.assign(async (state, data) => ({count: state.count + Number(data.get('step'))}), {$$id: 'counter#increment'});
    export const View = () => {const [state, submit, pending] = useActionState(action, {count: 0});
      return <form action={submit}><p>{state.count}</p><button name="step" value="1" disabled={pending}>add</button></form>};`
  const server = compileNodePlan(
    `import Client from './reference.js'; export {View as Counter} from './counter.js'; export {renderServerFrame} from '@rue-js/runtime/internal/ssr'; export const View=()=> <Client/>`,
    'server',
    false,
    {
      './counter.js': client,
      './reference.js': `import {createClientReference} from '@rue-js/rsc/core/rsc'; export default createClientReference(null,'counter','View')`,
    },
  )
  const initial = await server.renderServerFrame(server.View, { resolve: () => server.Counter })
  const container = document.createElement('div')
  document.body.append(container)
  container.innerHTML = initial.html
  const submitted = JSON.parse(
    (container.querySelector('[name="$RUE_ACTION_STATE"]') as HTMLInputElement).value,
  )
  expect(submitted).toMatchObject({
    version: 1,
    actionId: 'counter#increment',
    state: { count: 0 },
  })
  const frame = await server.renderServerFrame(server.View, {
    resolve: () => server.Counter,
    formState: { ...submitted, state: { count: 1 } },
  })
  container.innerHTML = frame.html
  expect(container.querySelector('p')!.textContent).toBe('1')
  const browser = compileNodePlan(
    client + `export {hydrateServerFrame} from '@rue-js/runtime/internal/hydrate'`,
    'hydrate',
  )
  const root = await browser.hydrateServerFrame(container, frame, () => browser.View)
  try {
    container.querySelector('form')!.dispatchEvent(
      new SubmitEvent('submit', {
        bubbles: true,
        cancelable: true,
        submitter: container.querySelector('button'),
      }),
    )
    await expect.poll(() => container.querySelector('p')!.textContent).toBe('2')
    container.querySelector('form')!.dispatchEvent(
      new SubmitEvent('submit', {
        bubbles: true,
        cancelable: true,
        submitter: container.querySelector('button'),
      }),
    )
    await expect.poll(() => container.querySelector('p')!.textContent).toBe('3')
  } finally {
    root.unmount()
    container.remove()
  }
})

function rowFixture(keyed = true, twin = false) {
  const client = `import {useActionState} from '@rue-js/runtime/internal/reactive'
    const action = Object.assign(async n => n + 1, {$$id:'rows#add'})
    const Row = p => {
      const [a, first, pending] = useActionState(action, 0)
      const [b, second, busy] = useActionState(action, 0)
      return <article><form action={first}><p>{p.id}:{a}</p></form><form action={second}><p>{p.id}:{b}</p></form></article>
    }
    export const View = p => <section>{p.ids.map(id => <Row ${keyed ? 'key={id}' : ''} id={id}/>)}</section>`
  const server = compileNodePlan(
    `import {createCompiledClientReference} from '@rue-js/runtime/server'
     const Client = createCompiledClientReference('rows','View')
     export {renderServerFrame} from '@rue-js/runtime/internal/ssr'
     export {View as Rows} from './rows.js'
     export const View = p => <main><Client ids={p.ids}/>${twin ? '<Client ids={p.ids}/>' : ''}</main>`,
    'server',
    false,
    { './rows.js': client },
  )
  const browser = compileNodePlan(
    client + `\nexport {hydrateServerFrame} from '@rue-js/runtime/internal/hydrate'`,
    'hydrate',
  )
  return async (ids: (number | string)[], formState?: unknown) => {
    const frame = await server.renderServerFrame(server.View, {
      props: { ids },
      resolve: () => server.Rows,
      formState,
    })
    const host = document.createElement('div')
    host.innerHTML = frame.html
    const fields = (): { version: number; key: string; actionId: string; state: number }[] =>
      Array.from(host.querySelectorAll('form'), form =>
        JSON.parse(String(new FormData(form).get('$RUE_ACTION_STATE'))),
      )
    const submitted = fields()
    const labels = () => Array.from(host.querySelectorAll('p'), p => p.textContent)
    const displayed = labels()
    const root = await browser.hydrateServerFrame(host, frame, () => browser.View)
    try {
      expect(fields()).toEqual(submitted)
      expect(labels()).toEqual(displayed)
      return { submitted, displayed }
    } finally {
      root.unmount()
    }
  }
}

it('restores only the submitted keyed row and hook after reorder, replacement and resubmission', async () => {
  const render = rowFixture()
  const { submitted } = await render(['a', 'b'])
  expect(new Set(submitted.map(field => field.key)).size).toBe(4)
  expect(submitted[0]).toMatchObject({ version: 1, actionId: 'rows#add', state: 0 })
  const result = { ...submitted[0], state: 7 }
  const moved = await render(['b', 'a'], result)
  expect(moved.displayed).toEqual(['b:0', 'b:0', 'a:7', 'a:0'])
  expect(moved.submitted).toEqual([submitted[2], submitted[3], result, submitted[1]])
  expect((await render(['b'], result)).submitted).toEqual(submitted.slice(2))
  expect((await render(['c', 'b'], result)).displayed).toEqual(['c:0', 'c:0', 'b:0', 'b:0'])
  expect((await render(['a', 'b'], { ...moved.submitted[2], state: 8 })).displayed).toEqual([
    'a:8',
    'a:0',
    'b:0',
    'b:0',
  ])
  expect((await render(['a'], { ...result, actionId: 'other' })).displayed).toEqual(['a:0', 'a:0'])
})

it('separates scalar key types, client boundaries and unkeyed positions', async () => {
  const paired = rowFixture(true, true)
  const { submitted } = await paired([0, '0', 'a:/b'])
  expect(new Set(submitted.map(field => field.key)).size).toBe(12)
  const moved = await paired(['0', 0], { ...submitted[7], state: 7 })
  expect(moved.submitted.map(field => field.state)).toEqual([0, 0, 0, 0, 0, 0, 0, 7])
  const positional = rowFixture(false)
  const initial = await positional(['a', 'b'])
  expect((await positional(['b', 'a'], { ...initial.submitted[0], state: 7 })).displayed).toEqual([
    'b:7',
    'b:0',
    'a:0',
    'a:0',
  ])
  expect((await positional(['b'], { ...submitted[0], state: 7 })).displayed).toEqual(['b:0', 'b:0'])
})

function siblings(delay: string, nested = false) {
  const ui = `
    import {signal} from '@rue-js/rue'
    import {useActionState} from '@rue-js/runtime/internal/reactive'
    export const order = []
    const action = Object.assign(async n => n + '!', {$$id:'edit'})
    const Counter = p => {
      const [value, send, pending] = useActionState(action, p.name)
      order.push(p.name)
      return <form action={send}><p>{String(value)}</p><button type="button" onClick={()=>send()}>edit</button></form>
    }
    const Slow = async p => { await Promise.resolve(); return <Counter name={p.name}/> }
    export const Item = () => <div><${delay === 'first' ? 'Slow' : 'Counter'} name="first"/><${delay === 'second' ? 'Slow' : 'Counter'} name="second"/></div>
    export const Panel = p => {
      const open = signal(true)
      return <section><button onClick={()=>open.set(!open.get())}>toggle</button>{open.get() ? <div>{p.children}</div> : null}</section>
    }`
  const server = compileNodePlan(
    `
    import {createCompiledClientReference} from '@rue-js/runtime/server'
    export {renderServerFrame} from '@rue-js/runtime/internal/ssr'
    export * from './ui.js'
    const Child = createCompiledClientReference('ui','Item')
    const Parent = createCompiledClientReference('ui','Panel')
    export const View = () => ${nested ? '<Parent><Child/></Parent>' : '<Child/>'}`,
    'server',
    false,
    { './ui.js': ui },
  )
  const browser = compileNodePlan(
    ui + "\nexport {hydrateServerFrame} from '@rue-js/runtime/internal/hydrate'",
    'hydrate',
  )
  const render = (formState?: unknown) =>
    server.renderServerFrame(server.View, {
      resolve: (_: string, name: string) => server[name],
      formState,
    })
  const host = document.createElement('main')
  const hydrate = (frame: Awaited<ReturnType<typeof render>>) => {
    host.innerHTML = frame.html
    return browser.hydrateServerFrame(host, frame, (_: string, name: string) => browser[name])
  }
  const labels = () => Array.from(host.querySelectorAll('p'), p => p.textContent)
  const fields = () =>
    Array.from(host.querySelectorAll('form'), form =>
      JSON.parse(String(new FormData(form).get('$RUE_ACTION_STATE'))),
    )
  return { server, browser, render, host, hydrate, labels, fields }
}

it.each(['sync', 'first', 'second'])(
  'pairs sibling keys with server values (delay mode %s)',
  async delay => {
    const { server, browser, render, host, hydrate, labels, fields } = siblings(delay)
    const frame = await render()
    host.innerHTML = frame.html
    const submitted = fields()
    expect(frame.references[0].actionKeys).toEqual(submitted.map(f => f.key))
    expect(new Set(frame.references[0].actionKeys).size).toBe(2)
    expect(frame.references[0].actionStates).toEqual(['first', 'second'])
    expect(labels()).toEqual(['first', 'second'])
    const root = await hydrate(frame)
    try {
      expect(server.order).toEqual(['first', 'second'])
      expect(browser.order).toEqual(delay === 'first' ? ['second', 'first'] : ['first', 'second'])
      expect(labels()).toEqual(['first', 'second'])
    } finally {
      root.unmount()
    }
  },
)

it('restores null on slot reset and preserves live edits across updates and failed claims', async () => {
  const { render, host, hydrate, labels, fields } = siblings('first', true)
  host.innerHTML = (await render()).html
  const frame = await render({ ...fields()[0], state: null })
  const child = frame.references[0].children.references[0]
  expect(child.actionStates).toEqual([null, 'second'])
  expect(child.actionKeys).toEqual(fields().map(f => f.key))
  const root = await hydrate({ version: 1, html: '', references: [] })
  try {
    await root.update(frame)
    expect(labels()).toEqual(['null', 'second'])
    const toggle = host.querySelector('button')!
    toggle.click()
    await expect.poll(labels).toEqual([])
    toggle.click()
    await expect.poll(labels).toEqual(['null', 'second'])
    const edit = host.querySelectorAll('form button')[1] as HTMLButtonElement
    edit.click()
    await expect.poll(labels).toEqual(['null', 'second!'])
    await root.update(frame)
    expect(host.querySelectorAll('form button')[1]).toBe(edit)
    expect(labels()).toEqual(['null', 'second!'])
    const bad = structuredClone(frame)
    const keys = bad.references[0].children.references[0].actionKeys
    keys[1] = keys[0]
    await expect(root.update(bad)).rejects.toThrow(/duplicate action key/)
    keys.pop()
    await expect(root.update(bad)).rejects.toThrow(/mismatched action keys/)
    edit.click()
    await expect.poll(labels).toEqual(['null', 'second!!'])
  } finally {
    root.unmount()
  }
})

it('uses the local initial value for an absent key without consuming its sibling state', async () => {
  const { render, host, hydrate, labels, fields } = siblings('second')
  host.innerHTML = (await render()).html
  const frame = await render({ ...fields()[1], state: 'restored' })
  frame.references[0].actionKeys.shift()
  frame.references[0].actionStates.shift()
  const root = await hydrate(frame)
  try {
    expect(labels()).toEqual(['first', 'restored'])
  } finally {
    root.unmount()
  }
})
