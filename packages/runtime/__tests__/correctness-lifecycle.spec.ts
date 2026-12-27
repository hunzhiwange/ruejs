import { afterEach, describe, expect, it } from 'vitest'
import {
  createOwner,
  disposeOwner,
  effect,
  onOwnerCleanup,
  setReactiveScheduling,
  signal,
  withOwnerContext,
} from '../src/runtime-core/compiled'
import { nextTick } from '../src/runtime-core/reactive.browser'
import { mountCompiledFixture } from './compiled-component-test-utils'
import { assertObservation, observeDOM } from './correctness-observations'

afterEach(() => setReactiveScheduling('frame'))

const source = `
  import { createResource, signal, watch, onErrorCaptured, onMounted, onUnmounted } from '@rue-js/rue'
  export const events = []
  export const requests = {}
  export const external = signal(0)
  export const navigation = signal(0)
  const replace = signal(false)
  export const errors = []
  const Page = props => {
    const id = props.id
    const resource = createResource(signal(id), (key, { signal }) => {
      events.push('start:' + key)
      // Deliberately ignore cancellation so the original work can still settle.
      const job = Promise.withResolvers()
      requests[key] = { ...job, signal, resource }
      return job.promise
    })
    onMounted(() => events.push('mount:' + id))
    onUnmounted(() => events.push('release:' + id))
    onErrorCaptured(error => {
      errors.push(error)
      events.push('error:' + id)
      return false
    })
    watch(external, value => events.push(id + ':' + value), { flush: 'sync' })
    const Result = () => {
      if (resource.error.get()) throw resource.error.get()
      events.push('commit:' + id)
      return <span>{resource.data.get()}</span>
    }
    return <section>
      <button onClick={() => events.push('click:' + id)}>{id}</button>
      {resource.loading.get() ? <b>pending</b> : <Result />}
    </section>
  }
  export const View = () => {
    const handle = watch(navigation, value => {
      events.push('navigate:' + value)
      handle.dispose()
      navigation.set(value + 1)
      replace.set(true)
    }, { flush: 'sync' })
    onErrorCaptured(error => {
      errors.push(error)
      events.push('outer')
      return false
    })
    return <main>{replace.get() ? <Page id="B" /> : <Page id="A" />}</main>
  }
`

describe('lifecycle ordering', () => {
  it.each([
    ['L08-01', 'resolve', 'success'],
    ['L08-02', 'reject', 'success'],
    ['L08-03', 'reject', 'failure'],
    ['L08-04', 'resolve', 'unmount'],
    ['L08-05', 'reject', 'unmount'],
  ] as const)('%s stale %s after replacement %s', async (scenario, late, current) => {
    const host = document.body.appendChild(document.createElement('div'))
    const fixture = mountCompiledFixture(source, { host })
    const { events, requests, external, navigation, errors } = fixture.exports
    const expected: string[] = []
    const failure = new Error('B failed')
    let step = 0
    function check(phase: string, text: string, original?: HTMLButtonElement) {
      assertObservation(
        { scenario, mode: 'client', scheduler: 'sync', step: ++step, phase },
        { text, events: expected, ...(original && { reused: true }) },
        { ...observeDOM(host, { element: 'button', original }), events },
      )
      expect(errors, phase).toEqual(expected.includes('error:B') ? [failure] : [])
    }
    try {
      await Promise.resolve()
      expected.push('mount:A', 'start:A')
      check('first pending', 'Apending')
      const first = host.querySelector('button')!
      first.click()
      navigation.set(1)
      expect(navigation.get()).toBe(2)
      navigation.set(3)
      await Promise.resolve()
      expected.push('click:A', 'navigate:1', 'release:A', 'mount:B', 'start:B')
      check('replacement pending', 'Bpending')
      expect(requests.A.signal.aborted).toBe(true)
      expect(requests.B.signal.aborted).toBe(false)
      const second = host.querySelector('button')!
      expect(second).not.toBe(first)
      external.set(1)
      second.click()
      expected.push('B:1', 'click:B')
      const text = current === 'failure' ? 'B' : current === 'success' ? 'Bfresh' : 'Bpending'
      if (current !== 'unmount') {
        if (current === 'failure') {
          requests.B.reject(failure)
          expected.push('error:B')
        } else {
          requests.B.resolve('fresh')
          expected.push('commit:B')
        }
        await Promise.allSettled([requests.B.promise])
        await nextTick()
      }
      check('current branch', text, second)
      const unmount = () => {
        fixture.root.dispose()
        fixture.root.dispose()
        expected.push('release:B')
        check('disposed', '')
      }
      if (current === 'unmount') {
        unmount()
        expect(requests.B.signal.aborted).toBe(true)
        requests.B[late](late === 'resolve' ? 'late B' : failure)
      }
      requests.A[late](late === 'resolve' ? 'late A' : new Error('A failed'))
      await Promise.allSettled([requests.A.promise, requests.B.promise])
      await nextTick()
      expect(requests.A.resource.data.get()).toBeUndefined()
      expect(requests.A.resource.error.get()).toBeUndefined()
      if (current !== 'unmount') {
        external.set(2)
        second.click()
        expected.push('B:2', 'click:B')
        check('obsolete settled', text, second)
        if (current === 'failure') expect(errors[0]).toBe(failure)
        unmount()
      } else {
        expect(requests.B.resource.data.get()).toBeUndefined()
        expect(requests.B.resource.error.get()).toBeUndefined()
      }
      external.set(3)
      await nextTick()
      check('silent after disposal', '')
    } finally {
      fixture.dispose()
      host.remove()
      await Promise.resolve()
      await Promise.allSettled(
        Object.values<{ resolve: (value: string) => void; promise: Promise<string> }>(requests).map(
          job => {
            job.resolve('drained')
            return job.promise
          },
        ),
      )
      await nextTick()
    }
  })
})

it.each(['sync', 'frame'] as const)(
  'L08-06 releases remaining resources after reentrant cleanup throws (%s)',
  async scheduler => {
    setReactiveScheduling(scheduler)
    const owner = createOwner()
    const button = document.body.appendChild(document.createElement('button'))
    const external = signal(0)
    const events: string[] = []
    const failure = new Error('cleanup failed')
    const click = () => external.set(external.get() + 1)
    const check = (step: number, phase: string, expected: string[]) =>
      assertObservation(
        { scenario: 'L08-06', mode: 'client', scheduler, step, phase },
        { events: expected },
        { events },
      )
    try {
      withOwnerContext(owner, () => {
        effect(() => {
          events.push('value:' + external.get())
        })
        onOwnerCleanup(() => {
          events.push('nested:' + disposeOwner(owner))
          throw failure
        })
        button.addEventListener('click', click)
        onOwnerCleanup(() => {
          button.removeEventListener('click', click)
          events.push('removed')
        })
      })
      await nextTick()
      button.click()
      await nextTick()
      const active = ['value:0', 'value:1']
      check(1, 'active', active)
      let caught: unknown
      try {
        disposeOwner(owner)
      } catch (error) {
        caught = error
      }
      expect(caught).toBe(failure)
      const released = [...active, 'nested:false', 'removed']
      check(2, 'released', released)
      expect(disposeOwner(owner)).toBe(false)
      button.click()
      expect(external.get()).toBe(1)
      external.set(2)
      await nextTick()
      check(3, 'silent', released)
    } finally {
      button.removeEventListener('click', click)
      button.remove()
      disposeOwner(owner)
    }
  },
)
