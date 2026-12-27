import { expect, it } from 'vitest'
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
  export const Counter = () => {
    renders++
    const [count, submit, pending] = useActionState(increment, 0)
    return <form action={submit}><p>{count}</p></form>
  }
  const Slow = async () => { await gate; return <Counter/> }
  export const Deferred = () => <Suspense fallback={<i>waiting</i>}><Slow/></Suspense>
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
