// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'

import { RUE_SUSPENSE_BOUNDARY_KEY, type SuspenseBoundary } from '../src/components/suspenseContext'
import { createResource } from '../src/reactivity/resource'
import { withCurrentContainer } from '../src/runtime-context'
import { nextTick } from '../src/runtime-core/reactive.browser'
import {
  createOwner,
  disposeOwner,
  effect,
  setReactiveScheduling,
  signal,
  withOwnerContext,
} from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'

const flushMicrotasks = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve()
  }
}

afterEach(() => {
  document.body.innerHTML = ''
  setReactiveScheduling('frame')
})

describe('createResource Suspense microtask race and pending dependency tracking', () => {
  it('resolves Suspense child in a single pass without re-throwing settled pending promise', async () => {
    const fixture = mountCompiledFixture(`
      import { Suspense, createResource, signal } from '@rue-js/rue';

      export let resolveRequest;
      export const events = [];

      export const View = () => {
        const source = signal('profile');
        const resource = createResource(
          source,
          () =>
            new Promise(resolve => {
              resolveRequest = resolve;
            }),
        );

        const Child = () => {
          const value = resource.data.get();
          events.push('child:' + String(value));
          return <span>{value}</span>;
        };

        return (
          <Suspense
            fallback={<b>loading</b>}
            onPending={() => events.push('pending')}
            onFallback={() => events.push('fallback')}
            onResolve={() => events.push('resolve')}
          >
            <Child />
          </Suspense>
        );
      };
    `)

    try {
      expect(document.body.textContent).toBe('loading')
      expect(fixture.exports.events).toEqual(['pending', 'fallback'])

      await flushMicrotasks(2)
      expect(typeof fixture.exports.resolveRequest).toBe('function')

      fixture.exports.resolveRequest('Alice')
      await flushMicrotasks(6)

      expect(document.body.textContent).toBe('Alice')
      expect(fixture.exports.events).toEqual(['pending', 'fallback', 'child:Alice', 'resolve'])
    } finally {
      fixture.dispose()
    }
  })

  it.each(['resolve', 'reject'] as const)(
    'retries suspended content before an obsolete request can %s',
    async settle => {
      const fixture = mountCompiledFixture(`
      import { Suspense, createResource, signal } from '@rue-js/rue';
      export const source = signal('old');
      export const requests = {};
      export let resource;
      export const View = () => {
        resource = createResource(source, (value, { signal }) => new Promise((resolve, reject) => {
          requests[value] = { resolve, reject, signal };
        }));
        const Child = () => <span>{resource.data.get()}</span>;
        return <Suspense fallback={<b>wait</b>}><Child /></Suspense>;
      };
    `)
      const { source, requests, resource } = fixture.exports
      try {
        await flushMicrotasks()
        expect(document.body.textContent).toBe('wait')
        source.set('new')
        await flushMicrotasks()
        expect(requests.old.signal.aborted).toBe(true)
        requests.new.resolve('fresh')
        await flushMicrotasks(12)
        expect(resource.data.get()).toBe('fresh')
        expect(resource.loading.get()).toBe(false)
        expect(document.body.textContent).toBe('fresh')
        expect(document.querySelector('b')).toBeNull()
        requests.old[settle](settle === 'reject' ? new Error('obsolete') : 'obsolete')
        await flushMicrotasks()
        expect(resource.error.get()).toBeUndefined()
        expect(document.body.textContent).toBe('fresh')
      } finally {
        fixture.dispose()
      }
    },
  )

  describe.each(['sync', 'frame'] as const)('%s scheduling', scheduling => {
    it.each(['resolve', 'reject', 'abort'] as const)(
      'keeps the replacement request pending after %s triggers a source switch',
      async trigger => {
        setReactiveScheduling(scheduling)
        const owner = createOwner()
        const source = signal('A')
        const requests = new Map<
          string,
          {
            resolve: (value: string) => void
            reject: (reason: Error) => void
            signal: AbortSignal
          }
        >()
        const waits: PromiseLike<unknown>[] = []
        const container = document.createElement('div')
        Object.assign(container, {
          [RUE_SUSPENSE_BOUNDARY_KEY]: {
            id: Symbol(),
            register: (pending: PromiseLike<unknown>) => waits.push(pending),
          },
        })
        try {
          const resource = withOwnerContext(owner, () => {
            const res = createResource(
              source,
              (key, info) =>
                new Promise<string>((resolve, reject) => {
                  requests.set(key, { resolve, reject, signal: info!.signal })
                  if (key === 'A' && trigger === 'abort') {
                    info!.signal.addEventListener('abort', () => source.set('C'))
                  }
                }),
            )
            effect(() => {
              if (res.data.get() === 'first' || res.error.get()) source.set('C')
            })
            return res
          })!
          withCurrentContainer(container, () => resource.data.get())
          await flushMicrotasks()
          const first = requests.get('A')!
          if (trigger === 'abort') source.set('B')
          else if (trigger === 'resolve') first.resolve('first')
          else first.reject(new Error('first failed'))
          await flushMicrotasks()
          await nextTick()
          await flushMicrotasks()

          expect(source.get()).toBe('C')
          expect([...requests.keys()].at(-1)).toBe('C')
          expect(first.signal.aborted).toBe(trigger === 'abort')
          expect(resource.loading.get()).toBe(true)
          expect(resource.error.get()).toBeUndefined()
          const latest = requests.get('C')!
          expect(latest.signal.aborted).toBe(false)
          expect(waits.length).toBeGreaterThan(1)
          let latestSettled = false
          waits.at(-1)!.then(() => {
            latestSettled = true
          })
          await waits[0]
          if (trigger === 'abort') first.reject(new Error('obsolete'))
          await flushMicrotasks()
          expect(latestSettled).toBe(false)
          latest.resolve('fresh')
          await waits.at(-1)
          await nextTick()
          expect(resource.data.get()).toBe('fresh')
          expect(resource.error.get()).toBeUndefined()
          expect(resource.loading.get()).toBe(false)
        } finally {
          disposeOwner(owner)
        }
      },
    )
  })

  it('tracks resource.data dependency inside effect when read while pending under a Suspense container', async () => {
    setReactiveScheduling('sync')

    const container = document.createElement('div')
    const registered: Array<PromiseLike<unknown>> = []
    const boundary: SuspenseBoundary = {
      id: Symbol('container-suspense'),
      register(promise) {
        registered.push(promise)
      },
    }
    ;(container as unknown as Record<string, unknown>)[RUE_SUSPENSE_BOUNDARY_KEY] = boundary

    let resolveRequest: ((value: string) => void) | undefined
    const source = signal('init')
    const resource = createResource(
      source,
      () =>
        new Promise<string>(resolve => {
          resolveRequest = resolve
        }),
    )

    const observedData: Array<string | undefined> = []
    const observedOnSettled: Array<string | undefined> = []

    const dataEffect = withCurrentContainer(container, () =>
      effect(() => {
        observedData.push(resource.data.get())
      }),
    )
    const loadingEffect = withCurrentContainer(container, () =>
      effect(() => {
        if (!resource.loading.get()) {
          observedOnSettled.push(withCurrentContainer(container, () => resource.data.get()))
        }
      }),
    )

    try {
      expect(observedData).toEqual([undefined])
      expect(observedOnSettled).toEqual([])

      await flushMicrotasks(2)
      expect(registered).toHaveLength(1)
      expect(typeof resolveRequest).toBe('function')

      resolveRequest!('resolved-payload')
      await flushMicrotasks(6)

      expect(observedData).toEqual([undefined, 'resolved-payload'])
      expect(observedOnSettled).toEqual(['resolved-payload'])
      expect(resource.loading.get()).toBe(false)
      expect(resource.data.get()).toBe('resolved-payload')
    } finally {
      dataEffect.dispose()
      loadingEffect.dispose()
    }
  })
})
