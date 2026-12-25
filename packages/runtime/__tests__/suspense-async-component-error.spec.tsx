// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useComponent } from '../src/hooks/useComponent'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { compileComponent } from './compiled-component-test-utils'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'

const flushMicrotasks = async (turns = 10): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve()
  }
}

function mountFixture(source: string) {
  setReactiveScheduling('sync')
  const code = compileComponent(source)
  const app: Record<string, any> = {}
  new Function('require', 'exports', code)((id: string) => {
    if (id === '@rue-js/rue') return { useComponent }
    const capability = resolveCompilerCapability(id)
    if (capability) return capability
    throw new Error(`Unexpected generated import: ${id}`)
  }, app)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const mounted = createMountedCompiledTestComponent(app.View, host)
  return { app, host, dispose: mounted.dispose }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

describe('Suspense async component error convergence and timeout settlement', () => {
  it('does not enter infinite microtask retry loop when async component rejects inside Suspense', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const rejected = [];
      export const events = [];
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          if (loaderCalls > 5) return new Promise(() => {});
          return Promise.reject(new Error('load failed'));
        },
      });
      export function View() {
        return (
          <Suspense
            fallback={<span>Loading...</span>}
            onPending={() => events.push('pending')}
            onFallback={() => events.push('fallback')}
            onResolve={() => events.push('resolve')}
            onReject={error => rejected.push(error instanceof Error ? error.message : String(error))}
          >
            <Lazy />
          </Suspense>
        );
      }
    `)

    try {
      expect(host.textContent).toBe('Loading...')
      await flushMicrotasks(12)

      expect(app.loaderCalls).toBe(1)
      expect(app.rejected).toEqual(['load failed'])
      expect(app.events).toEqual(['pending', 'fallback'])
      expect(host.textContent).not.toContain('Loading...')
    } finally {
      dispose()
    }
  })

  it('propagates async component rejection to ancestor onErrorCaptured when Suspense has no onReject', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense, onErrorCaptured, signal, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const captured = [];
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          if (loaderCalls > 5) return new Promise(() => {});
          return Promise.reject(new Error('captured failure'));
        },
      });
      export function View() {
        const message = signal('');
        onErrorCaptured(error => {
          const text = error instanceof Error ? error.message : String(error);
          captured.push(text);
          message.set(text);
          return false;
        });
        return (
          <section>
            {message.get() ? (
              <p class="boundary">{message.get()}</p>
            ) : (
              <Suspense fallback={<span>Loading...</span>}>
                <Lazy />
              </Suspense>
            )}
          </section>
        );
      }
    `)

    try {
      expect(host.textContent).toBe('Loading...')
      await flushMicrotasks(12)

      expect(app.loaderCalls).toBe(1)
      expect(app.captured).toEqual(['captured failure'])
      expect(host.textContent).toBe('captured failure')
    } finally {
      dispose()
    }
  })

  it('renders async component errorComponent inside Suspense without retrying on rejection', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const rejected = [];
      export const events = [];
      function ErrorView(props) {
        return <p class="custom-error">{props.error.message}</p>;
      }
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          if (loaderCalls > 5) return new Promise(() => {});
          return Promise.reject(new Error('custom error ui'));
        },
        errorComponent: ErrorView,
      });
      export function View() {
        return (
          <Suspense
            fallback={<span>Loading...</span>}
            onResolve={() => events.push('resolve')}
            onReject={error => rejected.push(error instanceof Error ? error.message : String(error))}
          >
            <Lazy />
          </Suspense>
        );
      }
    `)

    try {
      expect(host.textContent).toBe('Loading...')
      await flushMicrotasks(12)

      expect(app.loaderCalls).toBe(1)
      expect(app.rejected).toEqual([])
      expect(app.events).toEqual(['resolve'])
      expect(host.textContent).toBe('custom error ui')
      expect(host.querySelector('.custom-error')?.textContent).toBe('custom error ui')
    } finally {
      dispose()
    }
  })

  it('keeps Suspense waiting while onError retries and resolves once retry succeeds', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const attempts = [];
      export const rejected = [];
      export const events = [];
      export let resolveSecond;
      function Loaded() {
        return <b>loaded-after-retry</b>;
      }
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          if (loaderCalls === 1) return Promise.reject(new Error('transient'));
          return new Promise(resolve => {
            resolveSecond = () => resolve(Loaded);
          });
        },
        onError(error, retry, fail, attempt) {
          attempts.push([attempt, error.message]);
          if (attempt === 1) retry();
          else fail();
        },
      });
      export function View() {
        return (
          <Suspense
            fallback={<span>Loading...</span>}
            onPending={() => events.push('pending')}
            onFallback={() => events.push('fallback')}
            onResolve={() => events.push('resolve')}
            onReject={error => rejected.push(error instanceof Error ? error.message : String(error))}
          >
            <Lazy />
          </Suspense>
        );
      }
    `)

    try {
      expect(host.textContent).toBe('Loading...')
      await flushMicrotasks(6)

      expect(app.loaderCalls).toBe(2)
      expect(app.attempts).toEqual([[1, 'transient']])
      expect(host.textContent).toBe('Loading...')
      expect(app.rejected).toEqual([])
      expect(app.events).toEqual(['pending', 'fallback'])

      app.resolveSecond()
      await flushMicrotasks(6)

      expect(app.loaderCalls).toBe(2)
      expect(host.textContent).toBe('loaded-after-retry')
      expect(app.events).toEqual(['pending', 'fallback', 'resolve'])
      expect(app.rejected).toEqual([])
    } finally {
      dispose()
    }
  })

  it('settles Suspense with final error when onError retries then calls fail', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const attempts = [];
      export const rejected = [];
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          if (loaderCalls > 5) return new Promise(() => {});
          return Promise.reject(new Error('attempt-' + loaderCalls));
        },
        onError(error, retry, fail, attempt) {
          attempts.push([attempt, error.message]);
          if (attempt === 1) retry();
          else fail();
        },
      });
      export function View() {
        return (
          <Suspense
            fallback={<span>Loading...</span>}
            onReject={error => rejected.push(error instanceof Error ? error.message : String(error))}
          >
            <Lazy />
          </Suspense>
        );
      }
    `)

    try {
      expect(host.textContent).toBe('Loading...')
      await flushMicrotasks(12)

      expect(app.loaderCalls).toBe(2)
      expect(app.attempts).toEqual([
        [1, 'attempt-1'],
        [2, 'attempt-2'],
      ])
      expect(app.rejected).toEqual(['attempt-2'])
      expect(host.textContent).not.toContain('Loading...')
    } finally {
      dispose()
    }
  })

  it('settles Suspense boundary when async component hits timeout', async () => {
    vi.useFakeTimers()
    const { app, host, dispose } = mountFixture(`
      import { Suspense, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const rejected = [];
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          return new Promise(() => {});
        },
        timeout: 50,
      });
      export function View() {
        return (
          <Suspense
            fallback={<span>Loading...</span>}
            onReject={error => rejected.push(error instanceof Error ? error.message : String(error))}
          >
            <Lazy />
          </Suspense>
        );
      }
    `)

    try {
      expect(host.textContent).toBe('Loading...')
      await vi.advanceTimersByTimeAsync(50)
      await flushMicrotasks(8)

      expect(app.loaderCalls).toBe(1)
      expect(app.rejected).toEqual(['Async component timed out after 50ms.'])
      expect(host.textContent).not.toContain('Loading...')
    } finally {
      dispose()
    }
  })

  it('renders errorComponent inside Suspense when async component hits timeout', async () => {
    vi.useFakeTimers()
    const { app, host, dispose } = mountFixture(`
      import { Suspense, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const rejected = [];
      function ErrorView(props) {
        return <b class="timeout-error">{props.error.message}</b>;
      }
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          return new Promise(() => {});
        },
        timeout: 50,
        errorComponent: ErrorView,
      });
      export function View() {
        return (
          <Suspense
            fallback={<span>Loading...</span>}
            onReject={error => rejected.push(error instanceof Error ? error.message : String(error))}
          >
            <Lazy />
          </Suspense>
        );
      }
    `)

    try {
      expect(host.textContent).toBe('Loading...')
      await vi.advanceTimersByTimeAsync(50)
      await flushMicrotasks(8)

      expect(app.loaderCalls).toBe(1)
      expect(app.rejected).toEqual([])
      expect(host.textContent).toBe('Async component timed out after 50ms.')
      expect(host.querySelector('.timeout-error')?.textContent).toBe(
        'Async component timed out after 50ms.',
      )
    } finally {
      dispose()
    }
  })

  it('keeps Suspense waiting through timeout retry until retry resolves', async () => {
    vi.useFakeTimers()
    const { app, host, dispose } = mountFixture(`
      import { Suspense, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const attempts = [];
      export const events = [];
      export const rejected = [];
      export const resolvers = [];
      function Loaded() {
        return <b>recovered-after-timeout</b>;
      }
      function Stale() {
        return <i>stale</i>;
      }
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          return new Promise(resolve => {
            resolvers.push(resolve);
          });
        },
        timeout: 50,
        onError(error, retry, fail, attempt) {
          attempts.push([attempt, error.message]);
          if (attempt === 1) retry();
          else fail();
        },
      });
      export function View() {
        return (
          <Suspense
            fallback={<span>Loading...</span>}
            onPending={() => events.push('pending')}
            onFallback={() => events.push('fallback')}
            onResolve={() => events.push('resolve')}
            onReject={error => rejected.push(error instanceof Error ? error.message : String(error))}
          >
            <Lazy />
          </Suspense>
        );
      }
      export { Loaded, Stale };
    `)

    try {
      expect(host.textContent).toBe('Loading...')
      await vi.advanceTimersByTimeAsync(50)
      await flushMicrotasks(6)

      expect(app.loaderCalls).toBe(2)
      expect(app.attempts).toEqual([[1, 'Async component timed out after 50ms.']])
      expect(host.textContent).toBe('Loading...')
      expect(app.events).toEqual(['pending', 'fallback'])

      app.resolvers[1](app.Loaded)
      await flushMicrotasks(6)

      expect(host.textContent).toBe('recovered-after-timeout')
      expect(app.events).toEqual(['pending', 'fallback', 'resolve'])
      expect(app.rejected).toEqual([])

      // Late settlement of timed-out attempt 1 must be ignored.
      app.resolvers[0](app.Stale)
      await flushMicrotasks(6)
      expect(host.textContent).toBe('recovered-after-timeout')
    } finally {
      dispose()
    }
  })

  it('handles synchronous throw in async component loader inside Suspense without infinite retry', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense, useComponent } from '@rue-js/rue';
      export let loaderCalls = 0;
      export const rejected = [];
      const Lazy = useComponent({
        loader: () => {
          loaderCalls += 1;
          if (loaderCalls > 5) return new Promise(() => {});
          throw new Error('sync boom');
        },
      });
      export function View() {
        return (
          <Suspense
            fallback={<span>Loading...</span>}
            onReject={error => rejected.push(error instanceof Error ? error.message : String(error))}
          >
            <Lazy />
          </Suspense>
        );
      }
    `)

    try {
      await flushMicrotasks(12)

      expect(app.loaderCalls).toBe(1)
      expect(app.rejected).toEqual(['sync boom'])
      expect(host.textContent).not.toContain('Loading...')
    } finally {
      dispose()
    }
  })
})
