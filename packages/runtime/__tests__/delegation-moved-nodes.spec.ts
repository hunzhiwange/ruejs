// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { _$compiledDelegateEvent } from '../src/compiler-runtime/compact-events'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'

afterEach(() => {
  document.body.replaceChildren()
  setReactiveScheduling('frame')
})

it('reads the current handler once per dispatch across late insertion and repeated moves', async () => {
  const root = document.createElement('div')
  const other = document.createElement('div')
  const button = document.createElement('button')
  const original = vi.fn()
  const replacement = vi.fn()
  const removeRoot = vi.spyOn(root, 'removeEventListener')
  const addOther = vi.spyOn(other, 'addEventListener')
  const removeButton = vi.spyOn(button, 'removeEventListener')
  let handler = original
  const dispose = _$compiledDelegateEvent(root, button, 'click', () => handler)
  await Promise.resolve()
  const event = new MouseEvent('click', { bubbles: true })
  root.append(button)
  button.dispatchEvent(event)
  expect(original).toHaveBeenCalledTimes(1)
  handler = replacement
  for (const [i, container] of [other, root, other, root].entries()) {
    container.append(button)
    button.dispatchEvent(event)
    expect(replacement).toHaveBeenCalledTimes(i + 1)
  }
  dispose()
  dispose()
  button.dispatchEvent(event)
  expect(original).toHaveBeenCalledTimes(1)
  expect(replacement).toHaveBeenCalledTimes(4)
  expect(removeRoot).toHaveBeenCalledTimes(1)
  expect(removeButton).toHaveBeenCalledTimes(1)
  expect(addOther).not.toHaveBeenCalled()
})

it('keeps the same compiled Teleport button interactive on each return trip', async () => {
  document.body.innerHTML = '<main></main><aside id="one"></aside><aside id="two"></aside>'
  const app = mountCompiledFixture(
    `
    import { signal, Teleport } from '@rue-js/rue'
    export const to = signal('#one')
    export let clicks = 0
    export const View = () => <Teleport to={to.get()}><button onClick={() => { clicks++ }}>press</button></Teleport>
  `,
    { host: document.querySelector('main')! },
  )
  try {
    const button = document.querySelector<HTMLButtonElement>('#one button')!
    for (const [i, to] of ['#one', '#two', '#one', '#two', '#one'].entries()) {
      app.exports.to.set(to)
      await app.flush()
      expect(document.querySelector(to + ' button')).toBe(button)
      button.click()
      expect(app.exports.clicks).toBe(i + 1)
    }
  } finally {
    app.dispose()
  }
})

it('dispatches once after compiled Suspense commits its staged button', async () => {
  const app = mountCompiledFixture(`
    import { createResource, signal, Suspense } from '@rue-js/rue'
    export let clicks = 0, finish
    const source = signal('key')
    const Child = () => {
      const resource = createResource(source, () => new Promise(resolve => { finish = resolve }))
      return <button onClick={() => { clicks++ }}>{resource.data.get()}</button>
    }
    export const View = () => <Suspense fallback={<b>pending</b>}><Child/></Suspense>
  `)
  try {
    await app.flush()
    expect(app.host.textContent).toBe('pending')
    app.exports.finish('ready')
    await vi.waitFor(() => expect(app.host.textContent).toBe('ready'))
    const button = app.host.querySelector('button')!
    button.click()
    expect(app.exports.clicks).toBe(1)
    button.click()
    expect(app.exports.clicks).toBe(2)
  } finally {
    app.dispose()
  }
})

it('keeps a shared root listener until its last registration is disposed', async () => {
  const root = document.createElement('main')
  const first = document.createElement('button')
  const second = document.createElement('button')
  const handler = vi.fn()
  const removeRoot = vi.spyOn(root, 'removeEventListener')
  const addFirst = vi.spyOn(first, 'addEventListener')
  const disposeFirst = _$compiledDelegateEvent(root, first, 'click', () => handler)
  const disposeSecond = _$compiledDelegateEvent(root, second, 'click', () => handler)
  root.append(first, second)
  disposeFirst()
  disposeFirst()
  await Promise.resolve()
  first.click()
  second.click()
  expect(handler).toHaveBeenCalledTimes(1)
  expect(addFirst).not.toHaveBeenCalled()
  expect(removeRoot).not.toHaveBeenCalled()
  disposeSecond()
  expect(removeRoot).toHaveBeenCalledTimes(1)
})

it('preserves the later spread handler on a moved compiled button', async () => {
  const host = document.createElement('main')
  const other = document.createElement('aside')
  const app = mountCompiledFixture(
    `
    export const log = []
    const attrs = { onClick: () => log.push('spread') }
    export const View = () => <button onClick={() => log.push('explicit')} {...attrs}/>
  `,
    { host },
  )
  try {
    await app.flush()
    const button = host.querySelector('button')!
    button.click()
    other.append(button)
    button.click()
    expect(app.exports.log).toEqual(['spread', 'spread'])
  } finally {
    app.dispose()
  }
})
