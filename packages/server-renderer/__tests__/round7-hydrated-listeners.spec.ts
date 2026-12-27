// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

async function claim(source: string, props: Record<string, unknown>) {
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, { props })
  const button = host.querySelector('button')!
  const root = client.hydrateRoot(host, client.View, { props })
  await root.ready
  expect(host.querySelector('button')).toBe(button)
  return { host, button, root }
}

it.each([
  ['E15', '() => props.click()', false],
  ['E16', 'props.click', false],
  ['E17', '() => props.click()', true],
  ['E18', 'props.click', true],
] as const)('%s keeps the claimed listener in place for %s (stop=%s)', async (_, handler, stop) => {
  const calls: string[] = []
  const click = () => calls.push('jsx')
  const { host, button, root } = await claim(
    `export const View = props => <button title={props.title} onClick={${handler}} />`,
    { title: 'a', click },
  )
  try {
    button.addEventListener('click', event => {
      calls.push('native')
      if (stop) event.stopImmediatePropagation()
    })
    expect(button.title).toBe('a')
    button.click()
    root.updateProps({ title: 'b', click })
    await vi.waitFor(() => expect(button.title).toBe('b'))
    expect(host.querySelector('button')).toBe(button)
    button.click()
    expect(calls).toEqual(['jsx', 'native', 'jsx', 'native'])
  } finally {
    root.unmount()
  }
})

it('updates the receiver, removes and restores in registration order, then detaches on unmount', async () => {
  const calls: unknown[] = []
  function first(this: HTMLButtonElement) {
    calls.push(this)
  }
  const next = {
    handleEvent() {
      calls.push(this)
    },
  }
  const { button, root } = await claim(
    'export const View = props => <button title={props.title} onClick={props.click} />',
    { title: 'a', click: first },
  )
  button.addEventListener('click', () => calls.push('native'))
  const update = async (title: string, click: unknown) => {
    root.updateProps({ title, click })
    await vi.waitFor(() => expect(button.title).toBe(title))
    button.click()
  }
  try {
    button.click()
    expect(calls.splice(0)).toEqual([button, 'native'])
    await update('b', next)
    expect(calls.splice(0)).toEqual([next, 'native'])
    await update('c', null)
    expect(calls.splice(0)).toEqual(['native'])
    await update('d', first)
    expect(calls.splice(0)).toEqual(['native', button])
    await update('e', next)
    expect(calls.splice(0)).toEqual(['native', next])
  } finally {
    root.unmount()
  }
  button.click()
  expect(calls).toEqual(['native'])
})

it('routes updated sync and async handlers to the child owner’s error boundary', async () => {
  const errors: Error[] = []
  const capture = (error: Error) => {
    errors.push(error)
    return false
  }
  const { button, root } = await claim(
    `
    import { onErrorCaptured } from '@rue-js/rue'
    const Child = props => <button title={props.title} onClick={props.click} />
    export const View = props => {
      onErrorCaptured(props.capture)
      return <Child title={props.title} click={props.click} />
    }`,
    { title: 'initial', click: () => {}, capture },
  )
  try {
    for (const title of ['sync', 'async']) {
      const error = new Error(title)
      const click = () => {
        if (title === 'sync') throw error
        return Promise.reject(error)
      }
      root.updateProps({ title, click, capture })
      await vi.waitFor(() => expect(button.title).toBe(title))
      button.click()
      await vi.waitFor(() => expect(errors).toHaveLength(1))
      expect(errors.shift()).toBe(error)
    }
  } finally {
    root.unmount()
  }
})

it('finishes the active callback when it replaces itself or unmounts the root', async () => {
  const calls: string[] = []
  const replace = () => {
    calls.push('first')
    root.updateProps({ title: 'next', click: dispose })
    calls.push('replaced')
  }
  const dispose = () => {
    calls.push('next')
    root.unmount()
    calls.push('disposed')
  }
  const { button, root } = await claim(
    'export const View = props => <button title={props.title} onClick={props.click} />',
    { title: 'first', click: replace },
  )
  button.click()
  await vi.waitFor(() => expect(button.title).toBe('next'))
  button.click()
  button.click()
  expect(calls).toEqual(['first', 'replaced', 'next', 'disposed'])
})
