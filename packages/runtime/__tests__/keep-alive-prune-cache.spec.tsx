import { afterEach, describe, expect, it } from 'vitest'
import { evaluateComponent } from './compiled-component-test-utils'
import { _$compiledRoot } from '../src/compiler-runtime/block'
import { _$compiledValueFactory } from '../src/compiler-runtime/block-factory'
import {
  _$keepAlive,
  type CompiledKeepAliveProps,
} from '../src/compiler-runtime/builtins/keep-alive'
import { appendChild } from '../src/compiler-runtime/dom.browser'
import {
  batch,
  onOwnerCleanup,
  registerOwnerLifecycle,
  setReactiveScheduling,
  signal,
} from '../src/runtime-core/compiled'

const createDirectTabFactory = (
  tabName: string,
  events: string[],
  instances: Map<string, number>,
) =>
  _$compiledValueFactory(
    _$compiledRoot(parent => {
      if (!parent) throw new Error('expected parent')
      const id = (instances.get(tabName) ?? 0) + 1
      instances.set(tabName, id)
      const input = document.createElement('input')
      input.dataset.tab = tabName
      input.dataset.instance = String(id)
      appendChild(parent, input)
      registerOwnerLifecycle('activated', () => events.push(`${tabName}#${id}:activated`))
      registerOwnerLifecycle('deactivated', () => events.push(`${tabName}#${id}:deactivated`))
      registerOwnerLifecycle('unmounted', () => events.push(`${tabName}#${id}:unmounted`))
      onOwnerCleanup(() => events.push(`${tabName}#${id}:cleanup`))
      return [input, input]
    }),
  )

afterEach(() => {
  document.body.innerHTML = ''
  setReactiveScheduling('frame')
})

describe('KeepAlive dynamic include/exclude/max cache pruning', () => {
  it('prunes and disposes parked cached blocks immediately when include or exclude changes', () => {
    setReactiveScheduling('sync')
    const { exports: app } = evaluateComponent(`
      import { KeepAlive, signal, onActivated, onDeactivated, onUnmounted } from '@rue-js/rue';
      export const tab = signal('TabA');
      export const include = signal('TabA,TabB');
      export const exclude = signal(undefined);
      export const trace = [];
      let nextId = 0;
      const Panel = () => {
        const id = ++nextId;
        const mountedName = tab.get();
        onActivated(() => trace.push(mountedName + '#' + id + '+'));
        onDeactivated(() => trace.push(mountedName + '#' + id + '-'));
        onUnmounted(() => trace.push(mountedName + '#' + id + '!'));
        return <input data-id={String(id)} />;
      };
      export const View = () => (
        <KeepAlive
          cacheKey={tab.get()}
          cacheName={tab.get()}
          include={include.get()}
          exclude={exclude.get()}
        >
          <Panel />
        </KeepAlive>
      );
    `)

    const root = app.View()
    root.__rue_compiled_mount(document.body)

    const tabAInput = document.querySelector('input')!
    tabAInput.value = 'draft-a'

    app.tab.set('TabB')
    expect(app.trace).toEqual(['TabA#1+', 'TabA#1-', 'TabB#2+'])

    // Shrinking include while TabB is active must immediately dispose parked TabA.
    app.include.set('TabB')
    expect(app.trace).toEqual(['TabA#1+', 'TabA#1-', 'TabB#2+', 'TabA#1!'])

    // Re-allow TabA and TabC, park TabB, then exclude TabB directly via onOwnerCleanup check.
    app.include.set('TabA,TabB,TabC')
    app.tab.set('TabC')
    expect(app.trace).toEqual(['TabA#1+', 'TabA#1-', 'TabB#2+', 'TabA#1!', 'TabB#2-', 'TabC#3+'])

    app.exclude.set('TabB')
    expect(app.trace).toEqual([
      'TabA#1+',
      'TabA#1-',
      'TabB#2+',
      'TabA#1!',
      'TabB#2-',
      'TabC#3+',
      'TabB#2!',
    ])

    root.dispose()
    expect(document.body.childNodes).toHaveLength(0)
  })

  it('mounts fresh instance instead of reviving stale cache when returning to an excluded key', () => {
    setReactiveScheduling('sync')
    const { exports: app } = evaluateComponent(`
      import { KeepAlive, signal, ref, onUnmounted } from '@rue-js/rue';
      export const tab = signal('TabA');
      export const include = signal('TabA,TabB');
      export const exclude = signal(undefined);
      export const unmounted = [];
      let nextId = 0;
      const TabPanel = () => {
        const id = ++nextId;
        const mountedName = tab.get();
        const count = ref(0);
        onUnmounted(() => unmounted.push(mountedName + '#' + id));
        return (
          <section data-id={String(id)}>
            <input />
            <button onClick={() => count.value++}>{count.value}</button>
          </section>
        );
      };
      export const View = () => (
        <KeepAlive
          cacheKey={tab.get()}
          cacheName={tab.get()}
          include={include.get()}
          exclude={exclude.get()}
        >
          <TabPanel />
        </KeepAlive>
      );
    `)

    const root = app.View()
    root.__rue_compiled_mount(document.body)

    const firstInput = document.querySelector('input')!
    firstInput.value = 'dirty-draft'
    document.querySelector('button')!.click()
    expect(document.querySelector('button')!.textContent).toBe('1')

    app.tab.set('TabB')
    app.include.set('TabB')

    // Returning to TabA must mount a fresh instance, not revive the excluded TabA#1.
    app.tab.set('TabA')
    const secondInput = document.querySelector('input')!
    expect(secondInput).not.toBe(firstInput)
    expect(secondInput.value).toBe('')
    expect(document.querySelector('button')!.textContent).toBe('0')
    expect(document.querySelector('section')!.getAttribute('data-id')).toBe('3')
    expect(app.unmounted).toEqual(['TabA#1'])

    // Also verify when exclude and cacheKey flip together in a single batch.
    app.include.set('TabA,TabB')
    const thirdInput = document.querySelector('input')!
    thirdInput.value = 'batch-dirty'
    app.tab.set('TabB')

    batch(() => {
      app.exclude.set('TabA')
      app.tab.set('TabA')
    })

    const fourthInput = document.querySelector('input')!
    expect(fourthInput).not.toBe(thirdInput)
    expect(fourthInput.value).toBe('')
    expect(app.unmounted).toContain('TabA#3')

    root.dispose()
    expect(document.body.childNodes).toHaveLength(0)
  })

  it('keeps active foreground instance alive when it becomes uncacheable and disposes it on switch-away', () => {
    setReactiveScheduling('sync')
    const events: string[] = []
    const instances = new Map<string, number>()
    const tab = signal<'TabA' | 'TabB'>('TabA')
    const include = signal<CompiledKeepAliveProps['include']>('TabA,TabB')
    const exclude = signal<CompiledKeepAliveProps['exclude']>(undefined)

    const host = document.createElement('div')
    document.body.appendChild(host)

    const keepAliveRoot = _$keepAlive(() => {
      const current = tab.get()
      return {
        cacheKey: current,
        cacheName: current,
        include: include.get(),
        exclude: exclude.get(),
        children: createDirectTabFactory(current, events, instances),
      }
    })
    keepAliveRoot.__rue_compiled_mount(host)

    const inputA = host.querySelector('input')!
    inputA.value = 'keep-a'

    tab.set('TabB')
    const inputB = host.querySelector('input')!
    inputB.value = 'foreground-b'

    // Excluding currently active TabB must NOT unmount it while it stays in foreground.
    exclude.set(/^TabB$/)
    expect(host.querySelector('input')).toBe(inputB)
    expect(inputB.value).toBe('foreground-b')
    expect(events).not.toContain('TabB#1:unmounted')
    expect(events).not.toContain('TabB#1:cleanup')

    // Switching away from TabB disposes it immediately instead of parking it, while restoring TabA.
    tab.set('TabA')
    expect(events).toContain('TabB#1:deactivated')
    expect(events).toContain('TabB#1:unmounted')
    expect(events).toContain('TabB#1:cleanup')
    expect(host.querySelector('input')).toBe(inputA)
    expect(inputA.value).toBe('keep-a')

    // Switching back to TabB creates a fresh instance (#2).
    tab.set('TabB')
    const freshInputB = host.querySelector('input')!
    expect(freshInputB).not.toBe(inputB)
    expect(freshInputB.value).toBe('')
    expect(freshInputB.dataset.instance).toBe('2')

    keepAliveRoot.dispose()
    expect(host.childNodes).toHaveLength(0)
  })

  it('supports string, RegExp, and array include/exclude rules when pruning parked caches', () => {
    setReactiveScheduling('sync')
    const events: string[] = []
    const instances = new Map<string, number>()
    const tab = signal<'TabA' | 'TabB' | 'TabC'>('TabA')
    const include = signal<CompiledKeepAliveProps['include']>([/^TabA$/, 'TabB', 'TabC'])
    const exclude = signal<CompiledKeepAliveProps['exclude']>(undefined)

    const host = document.createElement('div')
    document.body.appendChild(host)

    const keepAliveRoot = _$keepAlive(() => {
      const current = tab.get()
      return {
        cacheKey: current,
        cacheName: current,
        include: include.get(),
        exclude: exclude.get(),
        children: createDirectTabFactory(current, events, instances),
      }
    })
    keepAliveRoot.__rue_compiled_mount(host)

    tab.set('TabB')
    tab.set('TabC')
    events.length = 0

    // RegExp include prunes parked TabA immediately while keeping parked TabB and active TabC.
    include.set(/^Tab[BC]$/)
    expect(events).toEqual(['TabA#1:cleanup', 'TabA#1:unmounted'])

    // Array exclude prunes parked TabB immediately while keeping active TabC mounted.
    events.length = 0
    exclude.set(['TabB', /TabX/])
    expect(events).toEqual(['TabB#1:cleanup', 'TabB#1:unmounted'])
    expect(host.querySelector('input')?.dataset.tab).toBe('TabC')

    keepAliveRoot.dispose()
  })

  it('evicts and disposes the oldest parked entry immediately when max shrinks', () => {
    setReactiveScheduling('sync')
    const events: string[] = []
    const instances = new Map<string, number>()
    const tab = signal<'TabA' | 'TabB' | 'TabC'>('TabA')
    const max = signal<number>(3)

    const host = document.createElement('div')
    document.body.appendChild(host)

    const keepAliveRoot = _$keepAlive(() => {
      const current = tab.get()
      return {
        cacheKey: current,
        cacheName: current,
        max: max.get(),
        children: createDirectTabFactory(current, events, instances),
      }
    })
    keepAliveRoot.__rue_compiled_mount(host)

    tab.set('TabB')
    tab.set('TabC')
    events.length = 0

    // Shrinking max from 3 to 2 immediately evicts oldest parked TabA.
    max.set(2)
    expect(events).toEqual(['TabA#1:cleanup', 'TabA#1:unmounted'])

    // Shrinking max from 2 to 1 immediately evicts parked TabB.
    events.length = 0
    max.set(1)
    expect(events).toEqual(['TabB#1:cleanup', 'TabB#1:unmounted'])

    // Shrinking max to 0 keeps foreground TabC alive until switching away.
    events.length = 0
    const activeInputC = host.querySelector('input')!
    max.set(0)
    expect(events).toEqual([])
    expect(host.querySelector('input')).toBe(activeInputC)

    tab.set('TabA')
    expect(events).toContain('TabC#1:deactivated')
    expect(events).toContain('TabC#1:unmounted')
    expect(events).toContain('TabC#1:cleanup')

    keepAliveRoot.dispose()
  })
})
