// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { compileComponent } from './compiled-component-test-utils'
import { resolveCompilerCapability } from './compiler-capability-test-runtime'
import * as appEntry from '../src/compiler-runtime/entries/app'
import { _$createComponent } from '../src/compiled-component-call'
import { onError } from '../src/compiler-runtime/component-errors'
import { createResource } from '../src/reactivity/resource'
import {
  __rueGetCompiledReactiveDebugState,
  setReactiveScheduling,
} from '../src/runtime-core/compiled'

const disposals: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposals.splice(0).reverse()) {
    try {
      dispose()
    } catch {}
  }
  document.body.innerHTML = ''
  setReactiveScheduling('frame')
  vi.restoreAllMocks()
})

const flush = async (turns = 6) => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

const evaluateFixture = (source: string) => {
  const code = compileComponent(source)
  const module = { exports: {} as Record<string, any> }
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      if (id === '@rue-js/rue/internal/app') return appEntry
      if (id === '@rue-js/rue') return { createResource }
      const capability = resolveCompilerCapability(id)
      if (capability) return capability
      throw new Error(`Unexpected generated import: ${id}`)
    },
    module,
    module.exports,
  )
  return { code, exports: module.exports }
}

const mountFixture = (
  source: string,
  host: ParentNode = document.body,
  exportName = 'View',
  props: Record<string, unknown> = {},
) => {
  const { exports: app, code } = evaluateFixture(source)
  const root = _$createComponent(app[exportName], props)
  disposals.push(() => root.dispose())
  root.__rue_compiled_mount(host)
  return { app, root, code }
}

describe('component lifecycle timing, error boundary bubbling, and Suspense thenable isolation', () => {
  describe('BUG-HK-01: local-state DOM updates trigger onBeforeUpdate and onUpdated', () => {
    it.each(['sync', 'microtask'] as const)(
      'fires onBeforeUpdate before DOM patch and onUpdated after DOM patch (%s)',
      async mode => {
        setReactiveScheduling(mode)
        const { app } = mountFixture(`
          import { ref, onBeforeUpdate, onUpdated } from '@rue-js/rue';
          export const events = [];
          export const View = () => {
            const count = ref(0);
            onBeforeUpdate(() => {
              events.push('before:' + document.querySelector('span')?.textContent);
            });
            onUpdated(() => {
              events.push('updated:' + document.querySelector('span')?.textContent);
            });
            return (
              <div>
                <button onClick={() => { count.value++; }}>+</button>
                <span>{count.value}</span>
                <b>{count.value * 2}</b>
              </div>
            );
          };
        `)

        expect(app.events).toEqual([])
        document.querySelector('button')!.click()
        await tick()

        expect(document.querySelector('span')!.textContent).toBe('1')
        expect(document.querySelector('b')!.textContent).toBe('2')
        expect(app.events).toEqual(['before:0', 'updated:1'])

        document.querySelector('button')!.click()
        await tick()

        expect(document.querySelector('span')!.textContent).toBe('2')
        expect(document.querySelector('b')!.textContent).toBe('4')
        expect(app.events).toEqual(['before:0', 'updated:1', 'before:1', 'updated:2'])
      },
    )

    it('isolates child local-state updates from parent update hooks and skips onUpdated after unmount', async () => {
      setReactiveScheduling('sync')
      const { app, root } = mountFixture(`
        import { ref, onBeforeUpdate, onUpdated } from '@rue-js/rue';
        export const log = [];
        const Child = () => {
          const n = ref(0);
          onBeforeUpdate(() => log.push('child:before'));
          onUpdated(() => log.push('child:updated:' + document.querySelector('em')?.textContent));
          return <div><button class="child-btn" onClick={() => { n.value++; }}>+</button><em>{n.value}</em></div>;
        };
        export const View = () => {
          onBeforeUpdate(() => log.push('parent:before'));
          onUpdated(() => log.push('parent:updated'));
          return <section><Child /></section>;
        };
      `)

      const btn = document.querySelector('.child-btn') as HTMLButtonElement
      btn.click()
      await flush()
      expect(app.log).toEqual(['child:before', 'child:updated:1'])

      // Unmount synchronously before the microtask onUpdated flush runs
      btn.click()
      root.dispose()
      await flush()
      expect(app.log).toEqual(['child:before', 'child:updated:1', 'child:before'])
    })
  })

  describe('BUG-HK-02: onMounted runs after DOM is connected to host', () => {
    it('sees connected DOM and focuses template ref via render() for root and nested children', () => {
      setReactiveScheduling('sync')
      const host = document.createElement('div')
      document.body.appendChild(host)
      const { exports: app } = evaluateFixture(`
        import { onMounted, useRef, render } from '@rue-js/rue';
        export const trace = [];
        const GrandChild = () => {
          const refEl = useRef();
          onMounted(() => {
            trace.push({ name: 'grandchild', connected: Boolean(refEl.current?.isConnected) });
          });
          return <span ref={refEl}>gc</span>;
        };
        const Child = () => {
          const inputRef = useRef();
          onMounted(() => {
            trace.push({ name: 'child', connected: Boolean(inputRef.current?.isConnected) });
            inputRef.current?.focus?.();
          });
          return <div><input class="child-input" ref={inputRef} /><GrandChild /></div>;
        };
        const View = () => {
          const rootRef = useRef();
          onMounted(() => {
            trace.push({ name: 'view', connected: Boolean(rootRef.current?.isConnected) });
          });
          return <section ref={rootRef}><Child /></section>;
        };
        export const start = target => render(<View />, target);
      `)

      const handle = app.start(host)
      disposals.push(() => handle.dispose())

      expect(app.trace).toEqual([
        { name: 'grandchild', connected: true },
        { name: 'child', connected: true },
        { name: 'view', connected: true },
      ])
      expect(document.activeElement).toBe(host.querySelector('.child-input'))
    })

    it('sees connected DOM when mounting dynamically inside a branch after initial mount', () => {
      setReactiveScheduling('sync')
      const { app } = mountFixture(`
        import { signal, onMounted, useRef } from '@rue-js/rue';
        export const show = signal(false);
        export const trace = { connected: null };
        const DynamicChild = () => {
          const inputRef = useRef();
          onMounted(() => {
            trace.connected = Boolean(inputRef.current?.isConnected);
            inputRef.current?.focus?.();
          });
          return <input class="dyn-input" ref={inputRef} />;
        };
        export const View = () => <main>{show.get() ? <DynamicChild /> : null}</main>;
      `)

      app.show.set(true)
      expect(app.trace.connected).toBe(true)
      expect(document.activeElement).toBe(document.querySelector('.dyn-input'))
    })
  })

  describe('BUG-HK-09: onErrorCaptured handler errors propagate to outer boundary and global onError', () => {
    it('bubbles both handler error and original child error to outer onErrorCaptured', () => {
      setReactiveScheduling('sync')
      const globalErrors: string[] = []
      const offGlobal = onError(err => {
        globalErrors.push(err instanceof Error ? err.message : String(err))
      })
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const { app } = mountFixture(`
          import { onErrorCaptured } from '@rue-js/rue';
          export const outerCaptured = [];
          const Boom = () => { throw new Error('child-boom'); };
          const Middle = () => {
            onErrorCaptured(() => { throw new Error('handler-boom'); });
            return <Boom />;
          };
          export const View = () => {
            onErrorCaptured(err => {
              outerCaptured.push(err instanceof Error ? err.message : String(err));
              return false;
            });
            return <Middle />;
          };
        `)

        expect(app.outerCaptured).toEqual(['handler-boom', 'child-boom'])
        expect(globalErrors).toEqual([])
        expect(consoleError).not.toHaveBeenCalled()
      } finally {
        offGlobal()
      }
    })

    it('reports both handler error and original error to global onError when no outer boundary captures', () => {
      setReactiveScheduling('sync')
      const globalErrors: string[] = []
      const offGlobal = onError(err => {
        globalErrors.push(err instanceof Error ? err.message : String(err))
      })
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const { exports: app } = evaluateFixture(`
          import { onErrorCaptured } from '@rue-js/rue';
          const Boom = () => { throw new Error('child-boom'); };
          export const View = () => {
            onErrorCaptured(() => { throw new Error('handler-boom'); });
            return <Boom />;
          };
        `)
        const root = _$createComponent(app.View, {})
        disposals.push(() => root.dispose())
        expect(() => root.__rue_compiled_mount(document.body)).toThrow('child-boom')
        expect(globalErrors).toEqual(['handler-boom', 'child-boom'])
        expect(consoleError).toHaveBeenCalledTimes(2)
      } finally {
        offGlobal()
      }
    })

    it('does not duplicate propagation when onErrorCaptured rethrows the same error instance', () => {
      setReactiveScheduling('sync')
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const { app } = mountFixture(`
        import { onErrorCaptured } from '@rue-js/rue';
        export const outerCaptured = [];
        const Boom = () => { throw new Error('same-boom'); };
        const Middle = () => {
          onErrorCaptured(err => { throw err; });
          return <Boom />;
        };
        export const View = () => {
          onErrorCaptured(err => {
            outerCaptured.push(err instanceof Error ? err.message : String(err));
            return false;
          });
          return <Middle />;
        };
      `)

      expect(app.outerCaptured).toEqual(['same-boom'])
      expect(consoleError).not.toHaveBeenCalled()
    })
  })

  describe('BUG-BI-13: Suspense thenables bypass onErrorCaptured, global onError, and console.error', () => {
    it('routes createResource suspension to Suspense without triggering error boundaries or console.error', async () => {
      setReactiveScheduling('sync')
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const globalErrors: unknown[] = []
      const offGlobal = onError(err => {
        globalErrors.push(err)
      })
      const baseline = __rueGetCompiledReactiveDebugState()
      try {
        const host = document.createElement('div')
        document.body.appendChild(host)
        const { app, root } = mountFixture(
          `
          import { Suspense, createResource, signal, onErrorCaptured } from '@rue-js/rue';
          export let resolveRequest;
          export const captured = [];
          export const View = () => {
            onErrorCaptured(error => {
              captured.push(typeof error?.then === 'function' ? 'thenable' : String(error));
              return false;
            });
            const source = signal('p');
            const resource = createResource(source, () => new Promise(resolve => { resolveRequest = resolve; }));
            const Child = () => <span>{resource.data.get()}</span>;
            return <Suspense fallback={<b>loading</b>}><Child /></Suspense>;
          };
        `,
          host,
        )

        expect(host.textContent).toBe('loading')
        await flush()
        app.resolveRequest('Alice')
        await flush(10)

        expect(host.textContent).toBe('Alice')
        expect(app.captured).toEqual([])
        expect(globalErrors).toEqual([])
        expect(consoleError).not.toHaveBeenCalled()

        root.dispose()
        expect(__rueGetCompiledReactiveDebugState()).toEqual(baseline)
      } finally {
        offGlobal()
      }
    })

    it('still routes real errors thrown inside Suspense children to ancestor onErrorCaptured', () => {
      setReactiveScheduling('sync')
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const host = document.createElement('div')
      document.body.appendChild(host)
      const { app } = mountFixture(
        `
        import { Suspense, onErrorCaptured } from '@rue-js/rue';
        export const captured = [];
        const Broken = () => { throw new Error('real-error'); };
        export const View = () => {
          onErrorCaptured(error => {
            captured.push(error instanceof Error ? error.message : String(error));
            return false;
          });
          return <Suspense fallback={<b>loading</b>}><Broken /></Suspense>;
        };
      `,
        host,
      )

      expect(app.captured).toEqual(['real-error'])
      expect(consoleError).not.toHaveBeenCalled()
    })
  })
})
