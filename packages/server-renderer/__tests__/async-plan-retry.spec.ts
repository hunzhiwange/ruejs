import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it('shares a failed import across requests and retries only that loader', async () => {
  const server = compileNodePlan(
    `
    import { useComponent } from '@rue-js/rue'
    export let calls = 0, stableCalls = 0
    export const failure = new Error('temporary')
    export let rejectLoad
    const Part = () => <p>ready</p>
    const Async = useComponent(async () => {
      if (++calls === 1) await new Promise((_, reject) => { rejectLoad = () => reject(failure) })
      return { default: Part }
    })
    const Stable = useComponent(async () => { stableCalls++; return { default: Part } })
    export const View = () => <div><Async /></div>
    export const StableView = () => <div><Stable /></div>
  `,
    'server',
  )

  await expect(server.renderToString(server.StableView)).resolves.toContain('ready')
  const first = server.renderToString(server.View)
  const second = server.renderToString(server.View)
  await vi.waitFor(() => expect(server.rejectLoad).toBeTypeOf('function'))
  server.rejectLoad()
  await Promise.all([
    expect(first).rejects.toBe(server.failure),
    expect(second).rejects.toBe(server.failure),
  ])
  expect(server.calls).toBe(1)
  await expect(server.renderToString(server.View)).resolves.toContain('ready')
  await expect(server.renderToString(server.View)).resolves.toContain('ready')
  await expect(server.renderToString(server.StableView)).resolves.toContain('ready')
  expect(server.calls).toBe(2)
  expect(server.stableCalls).toBe(1)
})

it('retains the successful import when the component throws during rendering', async () => {
  const server = compileNodePlan(
    `
    import { useComponent } from '@rue-js/rue'
    export let calls = 0
    function Part(props) {
      if (props.fail) throw new Error('render failed')
      return <p>ready</p>
    }
    const Async = useComponent(async () => { calls++; return { default: Part } })
    export const View = props => <div><Async fail={props.fail} /></div>
  `,
    'server',
  )

  await expect(server.renderToString(server.View, { props: { fail: true } })).rejects.toThrow(
    'render failed',
  )
  await expect(server.renderToString(server.View, { props: { fail: false } })).resolves.toContain(
    'ready',
  )
  expect(server.calls).toBe(1)
})
