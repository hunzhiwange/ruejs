// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountCompiledFixture } from './compiled-component-test-utils'

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ''
})

describe('compiled JSX events', () => {
  it('runs a compiled click handler from a real DOM event and updates text', async () => {
    const mounted = mountCompiledFixture(`
      import { signal } from '@rue-js/rue';
      export const count = signal(0);
      export const View = () => <button onClick={() => count.set(count.get() + 1)}>{count.get()}</button>;
    `)
    dispose = mounted.dispose
    expect(document.querySelector('button')?.textContent).toBe('0')
    document.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await mounted.flush()
    expect(document.querySelector('button')?.textContent).toBe('1')
  })

  it('removes the capture listener when the button is disposed', () => {
    const onClick = vi.fn()
    const mounted = mountCompiledFixture(
      'export const View = props => <button onClickCapture={props.onClick}>Save</button>',
      { props: { onClick } },
    )
    dispose = mounted.dispose
    const button = mounted.host.querySelector('button')!
    button.click()
    button.click()
    expect(onClick).toHaveBeenCalledTimes(2)
    expect(onClick.mock.calls[0][0]).toBeInstanceOf(MouseEvent)
    dispose()
    dispose = undefined
    button.click()
    expect(onClick).toHaveBeenCalledTimes(2)
    expect(button.isConnected).toBe(false)
  })
})
