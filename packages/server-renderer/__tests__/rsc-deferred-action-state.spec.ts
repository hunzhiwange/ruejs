import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const components = `
  import { Suspense } from '@rue-js/rue'
  import { useActionState } from '@rue-js/runtime/internal/reactive'
  const increment = Object.assign(async n => n + 1, { $$id: 'counter#increment' })
  let gate = Promise.resolve()
  export let renders = 0
  export function hold() {
    let release
    gate = new Promise(resolve => { release = resolve })
    return release
  }
  export const Counter = (props) => {
    renders++
    const [count, submit, pending] = useActionState(increment, props.start ?? 0)
    return <form action={submit}><p>{count}</p></form>
  }
  const Slow = async () => { await gate; return <Counter/> }
  export const Deferred = () => <Suspense fallback={<i>waiting</i>}><Slow/></Suspense>
  let broken = false
  export function failOnServer() { broken = true }
  const Retry = async () => { if (broken) throw new Error('retry'); await gate; return <Counter start="real"/> }
  export const Recovery = () => <Suspense fallback={<Counter start="temporary"/>}><Retry/></Suspense>
  const Fail = () => { throw new Error('discard') }
  const LateFallback = async () => { await gate; return <Counter start="late"/> }
  export const Mixed = () => <div>
    <Suspense fallback={<Counter start="temporary"/>}><Slow/></Suspense>
    <Suspense fallback={<i>failed</i>}><Counter start="discard"/><Fail/></Suspense>
    <Suspense fallback={<i>wait</i>}><Counter start="second"/></Suspense>
    <Counter start="last"/>
  </div>
  export const Early = () => <Suspense fallback={<LateFallback/>}><Counter start="real"/></Suspense>
  export const Layout = props => <section>{props.children}</section>
`

function page(view: string) {
  const server = compileNodePlan(
    `
    import { createCompiledClientReference } from '@rue-js/runtime/server'
    export { renderServerFrame, renderServerFrameStream } from '@rue-js/runtime/internal/ssr'
    export * from './components.js'
    const Deferred = createCompiledClientReference('counter', 'Deferred')
    const Counter = createCompiledClientReference('counter', 'Counter')
    const Recovery = createCompiledClientReference('counter', 'Recovery')
    const Mixed = createCompiledClientReference('counter', 'Mixed')
    const Early = createCompiledClientReference('counter', 'Early')
    const Layout = createCompiledClientReference('counter', 'Layout')
    export const View = () => ${view}
  `,
    'server',
    false,
    { './components.js': components },
  )
  const resolve = (_key: string, name: string) => server[name]
  return { server, resolve }
}

function submission(html: string) {
  const host = document.createElement('main')
  host.innerHTML = html
  const field = host.querySelector<HTMLInputElement>('[name="$RUE_ACTION_STATE"]')!
  return { ...JSON.parse(field.value), state: 7 }
}

it('streams the fallback before collecting the restored state and hydrating the form', async () => {
  const { server, resolve } = page('<Deferred/>')
  const initial = await server.renderServerFrame(server.View, { resolve })
  const options = { resolve, formState: submission(initial.html) }
  const release = server.hold()
  const { stream, frame } = await server.renderServerFrameStream(server.View, options)
  const reader = stream.getReader()
  try {
    await stream.shellReady
    const decoder = new TextDecoder()
    let shell = ''
    while (!shell.includes('waiting')) {
      const chunk = await reader.read()
      expect(chunk.done).toBe(false)
      shell += decoder.decode(chunk.value)
    }
    expect(server.renders).toBe(1)
    expect(shell).not.toContain('<form')
  } finally {
    release()
  }
  while (!(await reader.read()).done) {
    // Drain the replacement chunks before inspecting the frame.
  }
  const result = await frame
  expect(result.references[0].actionStates).toEqual([7])
  const direct = await server.renderServerFrame(server.View, options)
  expect(direct).toEqual(result)

  const client = compileNodePlan(
    components + "export { hydrateServerFrame } from '@rue-js/runtime/internal/hydrate'",
    'hydrate',
  )
  const host = document.createElement('main')
  host.innerHTML = result.html
  expect(host.querySelector('p')?.textContent).toBe('7')
  const root = await client.hydrateServerFrame(host, result, () => client.Deferred)
  try {
    expect(host.querySelector('p')?.textContent).toBe('7')
  } finally {
    root.unmount()
  }
})

it('keeps deferred slot and synchronous sibling states on their own boundaries', async () => {
  const { server, resolve } = page('<main><Layout><Deferred/></Layout><Counter/></main>')
  const initial = await server.renderServerFrame(server.View, { resolve })
  const release = server.hold()
  const { stream, frame } = await server.renderServerFrameStream(server.View, {
    resolve,
    formState: submission(initial.html),
  })
  await stream.shellReady
  release()
  const [layout, sibling] = (await frame).references
  expect(layout).not.toHaveProperty('actionStates')
  expect(layout.children.references[0].actionStates).toEqual([7])
  expect(layout.children.html).toContain('<form')
  expect(sibling.actionStates).toEqual([0])
})

it('rejects a cancelled frame while the form is pending', async () => {
  const { server, resolve } = page('<Deferred/>')
  const release = server.hold()
  const { stream, frame } = await server.renderServerFrameStream(server.View, { resolve })
  await stream.shellReady
  await stream.cancel('stopped')
  release()
  await expect(frame).rejects.toBe('stopped')
})

it('rejects the frame when a later boundary cannot resolve', async () => {
  const { server, resolve } = page('<main><Counter/><Deferred/></main>')
  const { frame } = await server.renderServerFrameStream(server.View, {
    resolve(key: string, name: string) {
      if (name === 'Deferred') throw new Error('missing component')
      return resolve(key, name)
    },
  })
  await expect(frame).rejects.toThrow('missing component')
})

it('commits only successful forms in slot order when siblings finish first', async () => {
  const { server, resolve } = page('<Layout><Mixed/></Layout>')
  const release = server.hold()
  const errors: Error[] = []
  const { stream, frame } = await server.renderServerFrameStream(server.View, {
    resolve,
    onError: (error: Error) => {
      errors.push(error)
    },
  })
  await stream.shellReady
  expect(server.renders).toBe(4)
  release()
  const result = await frame
  expect(errors.map(e => e.message)).toEqual(['discard'])
  const slot = result.references[0].children
  expect(slot.references).toHaveLength(1)
  const [boundary] = slot.references
  const host = document.createElement('main')
  host.innerHTML = slot.html
  const fields = Array.from(
    host.querySelectorAll<HTMLInputElement>('[name="$RUE_ACTION_STATE"]'),
    el => JSON.parse(el.value),
  )
  expect(fields.map(f => f.state)).toEqual([0, 'second', 'last'])
  expect(boundary.actionStates).toEqual([0, 'second', 'last'])
  expect(boundary.actionKeys).toEqual(fields.map(f => f.key))
  expect(new Set(boundary.actionKeys).size).toBe(3)
  expect(host.querySelector('i')?.textContent).toBe('failed')
})

it('ignores a late fallback even when its own form key is submitted', async () => {
  const { server, resolve } = page('<Early/>')
  const render = async (formState?: unknown) => {
    const before = server.renders
    const release = server.hold()
    const { stream, frame } = await server.renderServerFrameStream(server.View, {
      resolve,
      formState,
    })
    await vi.waitFor(() => expect(server.renders).toBe(before + 1))
    release()
    return { html: await new Response(stream).text(), result: await frame }
  }
  const initial = await render()
  const { html, result } = await render(submission(initial.html))
  expect(html).toContain('>late<')
  expect(result.html).not.toContain('>late<')
  expect(result.references[0].actionStates).toEqual(['real'])
  expect(result.references[0].actionKeys).toEqual([submission(result.html).key])
})

it('disposes the temporary form when hydration retries a failed boundary', async () => {
  const { server, resolve } = page('<Recovery/>')
  server.failOnServer()
  const result = await server.renderServerFrame(server.View, { resolve })
  expect(result.references[0]).not.toHaveProperty('actionKeys')
  expect(result.references[0]).not.toHaveProperty('actionStates')
  const client = compileNodePlan(
    components + "export { hydrateServerFrame } from '@rue-js/runtime/internal/hydrate'",
    'hydrate',
  )
  const host = document.createElement('main')
  host.innerHTML = result.html
  expect(host.querySelector('p')?.textContent).toBe('temporary')
  const release = client.hold()
  const hydration = client.hydrateServerFrame(host, result, () => client.Recovery)
  await vi.waitFor(() => expect(client.renders).toBe(1))
  const fallback = host.querySelector('form')!
  expect(fallback.textContent).toBe('temporary')
  release()
  const root = await hydration
  try {
    expect(host.contains(fallback)).toBe(false)
    expect(host.querySelector('p')?.textContent).toBe('real')
  } finally {
    root.unmount()
  }
  expect(host.childNodes).toHaveLength(0)
})

it('rejects cancellation after a sibling has recorded a form', async () => {
  const { server, resolve } = page('<Mixed/>')
  const release = server.hold()
  const { stream, frame } = await server.renderServerFrameStream(server.View, { resolve })
  await stream.shellReady
  expect(server.renders).toBe(4)
  await stream.cancel('cancel mixed')
  release()
  await expect(frame).rejects.toBe('cancel mixed')
})
