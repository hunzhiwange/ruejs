// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useComponent } from '../src/hooks/useComponent'
import { onError } from '../src/compiler-runtime/component-errors'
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

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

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

describe('useComponent wrapper isolation, default ErrorComp, and error bubbling', () => {
  it('BUG-HK-04: isolates errorComponent across wrappers sharing one loader while deduplicating the in-flight load', async () => {
    const { app, host, dispose } = mountFixture(`
      import { useComponent } from '@rue-js/rue';
      export let calls = 0;
      const loader = () => {
        calls += 1;
        return Promise.reject(new Error('boom'));
      };
      const A = useComponent(loader, { errorComponent: props => <i class="a">A:{props.error.message}</i> });
      const B = useComponent(loader, { errorComponent: props => <b class="b">B:{props.error.message}</b> });
      export const View = () => <div><A /><B /></div>;
    `)

    try {
      await flushMicrotasks()
      await tick()

      expect(app.calls).toBe(1)
      expect(host.querySelector('.a')?.textContent).toBe('A:boom')
      expect(host.querySelector('.b')?.textContent).toBe('B:boom')
    } finally {
      dispose()
    }
  })

  it('BUG-HK-04: isolates loadingComponent, delay, and timeout across wrappers sharing one loader', async () => {
    vi.useFakeTimers()
    const { app, host, dispose } = mountFixture(`
      import { useComponent } from '@rue-js/rue';
      export let calls = 0;
      export let resolveLoader;
      function Ready() {
        return <p class="ready">loaded</p>;
      }
      const loader = () => {
        calls += 1;
        return new Promise(resolve => {
          resolveLoader = () => resolve({ default: Ready });
        });
      };
      const FastTimeout = useComponent({
        loader,
        delay: 0,
        timeout: 50,
        loadingComponent: () => <span class="la">loading-a</span>,
        errorComponent: props => <em class="ea">{props.error.message}</em>,
      });
      const SlowTimeout = useComponent({
        loader,
        delay: 80,
        timeout: 200,
        loadingComponent: () => <span class="lb">loading-b</span>,
      });
      export const View = () => (
        <section>
          <div class="slot-a"><FastTimeout /></div>
          <div class="slot-b"><SlowTimeout /></div>
        </section>
      );
    `)

    try {
      expect(app.calls).toBe(1)
      expect(host.querySelector('.slot-a .la')?.textContent).toBe('loading-a')
      expect(host.querySelector('.slot-b .lb')).toBeNull()

      await vi.advanceTimersByTimeAsync(50)
      await flushMicrotasks()
      expect(host.querySelector('.slot-a .ea')?.textContent).toBe(
        'Async component timed out after 50ms.',
      )
      expect(host.querySelector('.slot-b .lb')).toBeNull()

      await vi.advanceTimersByTimeAsync(30)
      await flushMicrotasks()
      expect(host.querySelector('.slot-b .lb')?.textContent).toBe('loading-b')

      app.resolveLoader()
      await flushMicrotasks()
      expect(host.querySelector('.slot-a .ea')?.textContent).toBe(
        'Async component timed out after 50ms.',
      )
      expect(host.querySelector('.slot-b .ready')?.textContent).toBe('loaded')
      expect(app.calls).toBe(1)
    } finally {
      dispose()
    }
  })

  it('BUG-HK-04: reuses resolved loader result across subsequent wrappers without re-invoking loader', async () => {
    const { app, host, dispose } = mountFixture(`
      import { signal, useComponent } from '@rue-js/rue';
      export let calls = 0;
      export const showSecond = signal(false);
      function Ready(props) {
        return <span class={props.cls}>{props.label}</span>;
      }
      const loader = () => {
        calls += 1;
        return Promise.resolve({ default: Ready });
      };
      const First = useComponent(loader, { loadingComponent: () => <i>first-loading</i> });
      const Second = useComponent(loader, { loadingComponent: () => <i>second-loading</i> });
      export const View = () => (
        <div>
          <First cls="first" label="one" />
          {showSecond.get() ? <Second cls="second" label="two" /> : null}
        </div>
      );
    `)

    try {
      await flushMicrotasks()
      expect(app.calls).toBe(1)
      expect(host.querySelector('.first')?.textContent).toBe('one')

      app.showSecond.set(true)
      expect(app.calls).toBe(1)
      expect(host.querySelector('.second')?.textContent).toBe('two')
    } finally {
      dispose()
    }
  })

  it('BUG-HK-05: renders default ErrorComp text for Error, string, and fallback values and disposes cleanly', async () => {
    const globalErrors: string[] = []
    const offGlobal = onError(err => {
      globalErrors.push(err instanceof Error ? err.message : String(err))
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { host, dispose } = mountFixture(`
      import { useComponent } from '@rue-js/rue';
      const ErrObj = useComponent(() => Promise.reject(new Error('lazy failed')));
      const ErrStr = useComponent(() => Promise.reject('plain failure'));
      const ErrOther = useComponent(() => Promise.reject(404));
      export const View = () => (
        <div>
          <div class="err-obj"><ErrObj /></div>
          <div class="err-str"><ErrStr /></div>
          <div class="err-other"><ErrOther /></div>
        </div>
      );
    `)

    try {
      await flushMicrotasks()
      await tick()

      expect(host.querySelector('.err-obj')?.textContent).toBe('lazy failed')
      expect(host.querySelector('.err-str')?.textContent).toBe('plain failure')
      expect(host.querySelector('.err-other')?.textContent).toBe('Error')
      expect(globalErrors).toEqual(['lazy failed', 'plain failure', '404'])
      expect(errorSpy.mock.calls.flat().map(String).join('\n')).not.toContain('is not a function')

      expect(() => dispose()).not.toThrow()
      expect(host.textContent).toBe('')
    } finally {
      offGlobal()
      errorSpy.mockRestore()
    }
  })

  it('BUG-HK-06: routes async load failure without Suspense to ancestor onErrorCaptured and allows boundary fallback', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const globalSpy = vi.fn()
    const offGlobal = onError(globalSpy)

    const { app, host, dispose } = mountFixture(`
      import { onErrorCaptured, signal, useComponent } from '@rue-js/rue';
      export const captured = [];
      const Lazy = useComponent(() => Promise.reject(new Error('lazy failed')));
      export const View = () => {
        const fallback = signal('');
        onErrorCaptured(error => {
          const message = error instanceof Error ? error.message : String(error);
          captured.push(message);
          fallback.set(message);
          return false;
        });
        return (
          <section>
            {fallback.get() ? <p class="boundary">{fallback.get()}</p> : <Lazy />}
          </section>
        );
      };
    `)

    try {
      await flushMicrotasks()
      await tick()

      expect(app.captured).toEqual(['lazy failed'])
      expect(host.querySelector('.boundary')?.textContent).toBe('lazy failed')
      expect(globalSpy).not.toHaveBeenCalled()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      offGlobal()
      errorSpy.mockRestore()
      dispose()
    }
  })

  it('BUG-HK-06: routes synchronous throw and suspensible:false failures to ancestor onErrorCaptured, while custom errorComponent stays local', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { app, host, dispose } = mountFixture(`
      import { Suspense, onErrorCaptured, useComponent } from '@rue-js/rue';
      export const captured = [];
      const sharedReject = () => Promise.reject(new Error('shared boom'));
      const WithCustomError = useComponent(sharedReject, {
        errorComponent: props => <em class="custom">{props.error.message}</em>,
      });
      const WithoutCustomError = useComponent(sharedReject);
      const SyncThrow = useComponent(() => {
        throw new Error('sync boom');
      });
      const NonSuspensible = useComponent({
        loader: () => Promise.reject(new Error('no-suspense')),
        suspensible: false,
      });
      export const View = () => {
        onErrorCaptured(error => {
          captured.push(error instanceof Error ? error.message : String(error));
          return false;
        });
        return (
          <div>
            <WithCustomError />
            <WithoutCustomError />
            <SyncThrow />
            <Suspense fallback={<span>loading</span>}>
              <NonSuspensible />
            </Suspense>
          </div>
        );
      };
    `)

    try {
      await flushMicrotasks()
      await tick()

      expect(host.querySelector('.custom')?.textContent).toBe('shared boom')
      expect(app.captured).toEqual(['sync boom', 'shared boom', 'no-suspense'])
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
      dispose()
    }
  })
})
