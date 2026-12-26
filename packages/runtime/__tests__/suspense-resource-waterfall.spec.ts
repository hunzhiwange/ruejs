// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useComponent } from '../src/hooks/useComponent'
import { createResource } from '../src/reactivity/resource'
import {
  createOwner,
  disposeOwner,
  effect,
  setReactiveScheduling,
  signal,
  withOwnerContext,
} from '../src/runtime-core/compiled'
import { compileComponent } from './compiled-component-test-utils'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'

const flush = async (turns = 10) => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function mountFixture(source: string, extra: Record<string, unknown> = {}) {
  setReactiveScheduling('sync')
  const code = compileComponent(source)
  const app: Record<string, any> = {}
  new Function('require', 'exports', code)((id: string) => {
    if (id === '@rue-js/rue') return { useComponent, createResource, ...extra }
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

describe('Suspense initial pending, dynamic async switching, waterfall & createResource coordination', () => {
  it('BUG-HK-10: cancels scheduled createResource load before fetcher runs when owner is disposed', async () => {
    setReactiveScheduling('sync')
    const src = signal(1)
    let fetcherCalls = 0
    const owner = createOwner()
    const resource = withOwnerContext(owner, () =>
      createResource(src, async id => {
        fetcherCalls += 1
        return `data-${id}`
      }),
    )!

    disposeOwner(owner)
    await tick()

    expect(fetcherCalls).toBe(0)
    expect(resource.data.peek()).toBeUndefined()
  })

  it('BUG-HK-10: aborts in-flight createResource fetch and ignores late settlement after owner disposal', async () => {
    setReactiveScheduling('sync')
    const src = signal('a')
    let resolveFetch!: (value: string) => void
    let capturedSignal: AbortSignal | undefined
    const observed: Array<string | undefined> = []

    const owner = createOwner()
    const resource = withOwnerContext(owner, () => {
      const res = createResource(src, (_value, info) => {
        capturedSignal = info?.signal
        return new Promise<string>(resolve => {
          resolveFetch = resolve
        })
      })
      effect(() => {
        observed.push(res.data.get())
      })
      return res
    })!

    await flush(4)
    expect(capturedSignal).toBeDefined()
    expect(capturedSignal!.aborted).toBe(false)
    expect(observed).toEqual([undefined])

    disposeOwner(owner)
    expect(capturedSignal!.aborted).toBe(true)

    resolveFetch('late-payload')
    await flush(6)
    expect(resource.data.peek()).toBeUndefined()
    expect(observed).toEqual([undefined])
  })

  it('BUG-HK-10: aborts superseded createResource request when source changes', async () => {
    setReactiveScheduling('sync')
    const src = signal('first')
    const signals = new Map<string, AbortSignal | undefined>()
    const resolvers = new Map<string, (value: string) => void>()

    const owner = createOwner()
    const resource = withOwnerContext(owner, () =>
      createResource(src, (value, info) => {
        signals.set(value, info?.signal)
        return new Promise<string>(resolve => {
          resolvers.set(value, resolve)
        })
      }),
    )!

    await flush(4)
    expect(signals.get('first')?.aborted).toBe(false)

    src.set('second')
    await flush(4)
    expect(signals.get('first')?.aborted).toBe(true)
    expect(signals.get('second')?.aborted).toBe(false)

    resolvers.get('second')!('SECOND')
    await flush(4)
    resolvers.get('first')!('STALE')
    await flush(4)

    expect(resource.data.peek()).toBe('SECOND')
    expect(resource.loading.peek()).toBe(false)
    disposeOwner(owner)
  })

  it('BUG-BI-02: shows fallback immediately on initial pending even with timeout, while delaying fallback on subsequent updates', async () => {
    vi.useFakeTimers()
    const { app, host, dispose } = mountFixture(`
      import { Suspense, signal } from '@rue-js/rue';
      export const phase = signal(0);
      export const events = [];
      let pending;
      let resolveCurrent;
      let ready = false;
      pending = new Promise(r => { resolveCurrent = r; });
      export const resolveNow = () => { ready = true; resolveCurrent(); };
      export const triggerUpdate = () => {
        ready = false;
        pending = new Promise(r => { resolveCurrent = r; });
        phase.set(phase.get() + 1);
      };
      const Child = () => {
        if (!ready) throw pending;
        const label = 'content-' + phase.peek();
        return <span>{label}</span>;
      };
      export const View = () => (
        <Suspense
          timeout={phase.get() >= 0 ? 200 : 200}
          fallback={<b>loading</b>}
          onPending={() => events.push('pending')}
          onFallback={() => events.push('fallback')}
          onResolve={() => events.push('resolve')}
        >
          <Child />
        </Suspense>
      );
    `)

    // Initial pending must show fallback immediately despite timeout={200}.
    expect(host.textContent).toBe('loading')
    expect(app.events).toEqual(['pending', 'fallback'])

    app.resolveNow()
    await flush()
    expect(host.textContent).toBe('content-0')
    expect(app.events).toEqual(['pending', 'fallback', 'resolve'])

    // Subsequent update retains committed content until timeout elapses.
    app.triggerUpdate()
    expect(host.textContent).toBe('content-0')
    expect(app.events).toEqual(['pending', 'fallback', 'resolve', 'pending'])

    await vi.advanceTimersByTimeAsync(199)
    expect(host.textContent).toBe('content-0')

    await vi.advanceTimersByTimeAsync(1)
    expect(host.textContent).toBe('loading')
    expect(app.events).toEqual(['pending', 'fallback', 'resolve', 'pending', 'fallback'])

    app.resolveNow()
    await flush()
    expect(host.textContent).toBe('content-1')
    expect(app.events).toEqual(['pending', 'fallback', 'resolve', 'pending', 'fallback', 'resolve'])
    dispose()
  })

  it('BUG-BI-03: re-enters pending synchronously when a resolved Suspense root child switches to an async component', async () => {
    let resolveLoader!: () => void
    const { app, host, dispose } = mountFixture(
      `
      import { Suspense, signal, useComponent, loadInner } from '@rue-js/rue';
      export const show = signal(false);
      export const events = [];
      const Inner = () => <span>content</span>;
      const Lazy = useComponent(() => loadInner().then(() => Inner));
      export const View = () => (
        <Suspense
          timeout={0}
          fallback={<b>loading</b>}
          onPending={() => events.push('pending')}
          onFallback={() => events.push('fallback')}
          onResolve={() => events.push('resolve')}
        >
          {show.get() ? <Lazy /> : <i>idle</i>}
        </Suspense>
      );
    `,
      { loadInner: () => new Promise<void>(resolve => (resolveLoader = resolve)) },
    )

    expect(host.textContent).toBe('idle')
    app.show.set(true)
    expect(host.textContent).toBe('loading')
    expect(app.events).toEqual(['resolve', 'pending', 'fallback'])

    resolveLoader()
    await flush(20)
    expect(host.textContent).toBe('content')
    expect(app.events).toEqual(['resolve', 'pending', 'fallback', 'resolve'])
    dispose()
  })

  it('BUG-BI-03: handles dynamic async child wrapped in elements and respects timeout on dynamic switch', async () => {
    vi.useFakeTimers()
    let resolveLoader!: () => void
    const { app, host, dispose } = mountFixture(
      `
      import { Suspense, signal, useComponent, loadInner } from '@rue-js/rue';
      export const show = signal(false);
      export const events = [];
      const Inner = () => <span>wrapped-content</span>;
      const Lazy = useComponent(() => loadInner().then(() => Inner));
      export const View = () => (
        <Suspense
          timeout={100}
          fallback={<b>loading</b>}
          onPending={() => events.push('pending')}
          onFallback={() => events.push('fallback')}
          onResolve={() => events.push('resolve')}
        >
          {show.get() ? <div class="wrap"><Lazy /></div> : <i>idle</i>}
        </Suspense>
      );
    `,
      { loadInner: () => new Promise<void>(resolve => (resolveLoader = resolve)) },
    )

    expect(host.textContent).toBe('idle')
    app.show.set(true)
    expect(app.events).toEqual(['resolve', 'pending'])
    expect(host.textContent).not.toBe('loading')

    await vi.advanceTimersByTimeAsync(100)
    expect(host.textContent).toBe('loading')
    expect(app.events).toEqual(['resolve', 'pending', 'fallback'])

    resolveLoader()
    await flush(20)
    expect(host.textContent).toBe('wrapped-content')
    expect(app.events).toEqual(['resolve', 'pending', 'fallback', 'resolve'])
    dispose()
  })

  it('BUG-BI-04: preserves a single fallback instance across multi-stage throw waterfalls', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense } from '@rue-js/rue';
      export const trace = [];
      let step = 0;
      const resolvers = [];
      const waits = [0, 1, 2].map(i => new Promise(r => { resolvers[i] = r; }));
      export const next = () => { resolvers[step](); step += 1; };
      let fallbacks = 0;
      const Fallback = () => {
        fallbacks += 1;
        trace.push('fallback#' + fallbacks);
        return <b>loading</b>;
      };
      const Child = () => {
        if (step < 3) throw waits[step];
        return <span>done</span>;
      };
      export const View = () => (
        <Suspense
          fallback={<Fallback />}
          onPending={() => trace.push('pending')}
          onFallback={() => trace.push('onFallback')}
          onResolve={() => trace.push('onResolve')}
        >
          <Child />
        </Suspense>
      );
    `)

    expect(host.textContent).toBe('loading')
    app.next()
    await flush()
    expect(host.textContent).toBe('loading')
    app.next()
    await flush()
    expect(host.textContent).toBe('loading')
    app.next()
    await flush()
    expect(host.textContent).toBe('done')
    expect(app.trace).toEqual(['pending', 'fallback#1', 'onFallback', 'onResolve'])
    dispose()
  })

  it('BUG-BI-04: preserves a single fallback instance across nested async component waterfalls', async () => {
    let resolveOuter!: () => void
    let resolveInner!: () => void
    const { app, host, dispose } = mountFixture(
      `
      import { Suspense, useComponent, loadOuter, loadInner } from '@rue-js/rue';
      export const trace = [];
      let fallbacks = 0;
      const Fallback = () => {
        fallbacks += 1;
        trace.push('fallback#' + fallbacks);
        return <b>loading</b>;
      };
      const Inner = () => <span>nested-done</span>;
      const LazyInner = useComponent(() => loadInner().then(() => Inner));
      const Outer = () => <LazyInner />;
      const LazyOuter = useComponent(() => loadOuter().then(() => Outer));
      export const View = () => (
        <Suspense
          fallback={<Fallback />}
          onPending={() => trace.push('pending')}
          onFallback={() => trace.push('onFallback')}
          onResolve={() => trace.push('onResolve')}
        >
          <LazyOuter />
        </Suspense>
      );
    `,
      {
        loadOuter: () => new Promise<void>(resolve => (resolveOuter = resolve)),
        loadInner: () => new Promise<void>(resolve => (resolveInner = resolve)),
      },
    )

    expect(host.textContent).toBe('loading')
    expect(app.trace).toEqual(['pending', 'fallback#1', 'onFallback'])

    resolveOuter()
    await flush(15)
    expect(host.textContent).toBe('loading')
    expect(app.trace).toEqual(['pending', 'fallback#1', 'onFallback'])

    resolveInner()
    await flush(15)
    expect(host.textContent).toBe('nested-done')
    expect(app.trace).toEqual(['pending', 'fallback#1', 'onFallback', 'onResolve'])
    dispose()
  })

  it('BUG-BI-12: createResource inside a suspended child fetches once and updates cleanly on source change', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense, createResource, signal } from '@rue-js/rue';
      export let fetches = 0;
      export const source = signal('x');
      export const events = [];
      const Child = () => {
        const resource = createResource(source, value => {
          fetches += 1;
          return Promise.resolve('data:' + value);
        });
        return <span>{resource.data.get()}</span>;
      };
      export const View = () => (
        <Suspense
          fallback={<b>loading</b>}
          onPending={() => events.push('pending')}
          onFallback={() => events.push('fallback')}
          onResolve={() => events.push('resolve')}
        >
          <Child />
        </Suspense>
      );
    `)

    expect(host.textContent).toBe('loading')
    await flush(40)
    expect({ fetches: app.fetches, text: host.textContent }).toEqual({
      fetches: 1,
      text: 'data:x',
    })

    app.source.set('y')
    expect(host.textContent).toBe('loading')
    await flush(40)
    expect({ fetches: app.fetches, text: host.textContent }).toEqual({
      fetches: 2,
      text: 'data:y',
    })
    expect(app.events).toEqual(['pending', 'fallback', 'resolve', 'pending', 'fallback', 'resolve'])
    dispose()
  })

  it('keeps an independent resource pending across source changes and exposes its current error', async () => {
    const { app, host, dispose } = mountFixture(`
      import { Suspense, createResource, signal } from '@rue-js/rue';
      export const source = signal('old');
      export const requests = {};
      export const events = [];
      const fetch = (key, { signal }) => new Promise((resolve, reject) => {
        requests[key] = { resolve, reject, signal };
      });
      export let other;
      const Child = () => {
        const first = createResource(source, fetch);
        other = createResource(signal('other'), fetch);
        return <span>{first.data.get()}{other.data.get()}{other.error.get()?.message}</span>;
      };
      export const View = () => <Suspense fallback={<b>wait</b>} onResolve={() => events.push('resolved')}><Child /></Suspense>;
    `)
    try {
      await flush()
      app.source.set('middle')
      await flush()
      app.source.set('new')
      await flush()
      expect(app.requests.old.signal.aborted).toBe(true)
      expect(app.requests.middle.signal.aborted).toBe(true)
      app.requests.new.resolve('fresh')
      app.requests.middle.reject(new Error('obsolete'))
      await flush()
      expect(host.textContent).toBe('wait')
      expect(app.events).toEqual([])
      const error = new Error('unavailable')
      app.requests.other.reject(error)
      await flush()
      expect(app.other.error.get()).toBe(error)
      expect(app.other.loading.get()).toBe(false)
      expect(host.textContent).toBe('freshunavailable')
      expect(app.events).toEqual(['resolved'])
    } finally {
      dispose()
    }
    app.requests.old.reject(new Error('after unmount'))
    await flush()
    expect(host.textContent).toBe('')
    expect(app.events).toEqual(['resolved'])
  })

  it('releases a live boundary when the resource owner is disposed during a fetch', async () => {
    const owner = createOwner()
    let rejectFetch!: (reason: Error) => void
    const resource = withOwnerContext(owner, () =>
      createResource(
        signal('old'),
        () =>
          new Promise<string>((_, reject) => {
            rejectFetch = reject
          }),
      ),
    )!
    const { host, dispose } = mountFixture(
      `
      import { Suspense, resource } from '@rue-js/rue';
      const Child = () => <span>{resource.data.get() ?? 'idle'}</span>;
      export const View = () => <Suspense fallback={<b>wait</b>}><Child /></Suspense>;
    `,
      { resource },
    )
    try {
      await flush()
      expect(host.textContent).toBe('wait')
      disposeOwner(owner)
      await flush()
      expect(host.textContent).toBe('idle')
      rejectFetch(new Error('after disposal'))
      await flush()
      expect(resource.error.get()).toBeUndefined()
      expect(host.textContent).toBe('idle')
    } finally {
      dispose()
    }
  })

  it('BUG-BI-12 + BUG-HK-10: disposing Suspense cancels pending createResource created inside suspended child', async () => {
    let aborted = false
    let resolveFetch!: (value: string) => void
    const { app, host, dispose } = mountFixture(
      `
      import { Suspense, createResource, signal, startFetch } from '@rue-js/rue';
      export let fetches = 0;
      const Child = () => {
        const source = signal('x');
        const resource = createResource(source, (_val, info) => {
          fetches += 1;
          return startFetch(info?.signal);
        });
        return <span>{resource.data.get()}</span>;
      };
      export const View = () => <Suspense fallback={<b>loading</b>}><Child /></Suspense>;
    `,
      {
        startFetch: (sig?: AbortSignal) => {
          sig?.addEventListener('abort', () => {
            aborted = true
          })
          return new Promise<string>(resolve => {
            resolveFetch = resolve
          })
        },
      },
    )

    expect(host.textContent).toBe('loading')
    await flush(4)
    expect(app.fetches).toBe(1)
    expect(aborted).toBe(false)

    dispose()
    expect(aborted).toBe(true)
    resolveFetch('ignored')
    await flush(10)
    expect(host.textContent).toBe('')
  })
})
