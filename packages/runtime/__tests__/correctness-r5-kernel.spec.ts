import { expect, it, vi } from 'vitest'
import { createSelectorSubscriptions } from '../src/runtime-core/reactive-kernel/selector'
import { setReactiveScheduling } from '../src/runtime-core/reactive.browser'
import { mountCompiledFixture } from './compiled-component-test-utils'

it('skips a direct subscriber disposed by the previous key during notification', ({
  onTestFinished,
}) => {
  const subscriptions = createSelectorSubscriptions<number>(run => run())
  onTestFinished(() => subscriptions.dispose())
  let stopNext: (() => void) | undefined
  subscriptions.subscribe(() => {
    subscriptions.track(1)
    stopNext?.()
  })
  const next = vi.fn(() => {
    subscriptions.track(2)
  })
  stopNext = subscriptions.subscribe(next)
  expect(next).toHaveBeenCalledOnce()
  subscriptions.notify(1, 2)
  expect(next).toHaveBeenCalledOnce()
})

it('renders a public signal path before and after a compiled view receives a path write', ({
  onTestFinished,
}) => {
  onTestFinished(() => setReactiveScheduling('frame'))
  const app = mountCompiledFixture(
    `
    import { signal } from '@rue-js/rue'
    export const state = signal({ n: 1 })
    export function View() {
      return <p>{state.getPath('n')}</p>
    }
  `,
    { host: document.createElement('div') },
  )
  onTestFinished(() => {
    app.dispose()
    app.exports.state.dispose()
  })
  expect(app.host.textContent).toBe('1')
  app.exports.state.setPath('n', 2)
  expect(app.host.textContent).toBe('2')
})
