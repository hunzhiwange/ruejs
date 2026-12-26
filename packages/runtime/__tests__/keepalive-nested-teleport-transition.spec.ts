// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { compileComponent } from './compiled-component-test-utils'
import {
  createMountedCompiledTestComponent,
  resolveCompilerCapability,
} from './compiler-capability-test-runtime'

const flush = async (turns = 10) => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

function mountFixture(source: string) {
  setReactiveScheduling('sync')
  const code = compileComponent(source)
  const app: Record<string, any> = {}
  new Function('require', 'exports', code)((id: string) => {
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

describe('KeepAlive exception recovery, key filtering, nested activation, Teleport & TransitionGroup', () => {
  describe('BUG-BI-01: KeepAlive exception rollback on failed tab switch', () => {
    it('restores cached tab and its DOM/state immediately when target tab throws, without leaking on dispose', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { app, host, dispose } = mountFixture(`
        import { KeepAlive, signal, onUnmounted } from '@rue-js/rue';
        export const tab = signal('a');
        export const shouldThrow = signal(true);
        export const log = [];
        export let setupsA = 0;
        const A = () => {
          setupsA += 1;
          onUnmounted(() => log.push('A!'));
          return <section><input class="a-input" /><p>a</p></section>;
        };
        const B = () => {
          if (shouldThrow.get()) throw new Error('boom');
          onUnmounted(() => log.push('B!'));
          return <p>b</p>;
        };
        export const View = () => <KeepAlive>{tab.get() === 'a' ? <A /> : <B />}</KeepAlive>;
      `)

      const inputA = host.querySelector('.a-input') as HTMLInputElement
      inputA.value = 'draft'
      expect(host.textContent).toBe('a')

      try {
        app.tab.set('b')
      } catch {}

      // Active tab A must be rolled back immediately rather than leaving an empty host.
      expect(host.textContent).toBe('a')
      expect(host.querySelector('.a-input')).toBe(inputA)
      expect(inputA.value).toBe('draft')

      // Switching back to A keeps the same cached instance.
      app.tab.set('a')
      expect(host.textContent).toBe('a')
      expect(app.setupsA).toBe(1)

      // Once B stops throwing, switching to B succeeds normally.
      app.shouldThrow.set(false)
      app.tab.set('b')
      expect(host.textContent).toBe('b')

      dispose()
      expect(app.log).toEqual(['A!', 'B!'])
    })

    it('preserves an uncached foreground tab and restores its Teleport when switching to a throwing tab', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const target = document.createElement('div')
      target.id = 'ka-rollback-target'
      document.body.appendChild(target)

      const { app, host, dispose } = mountFixture(`
        import { KeepAlive, Teleport, signal, onUnmounted } from '@rue-js/rue';
        export const tab = signal('a');
        export const log = [];
        const A = () => {
          onUnmounted(() => log.push('A!'));
          return (
            <section>
              <p>a</p>
              <Teleport to="#ka-rollback-target"><span class="portal">portal-a</span></Teleport>
            </section>
          );
        };
        const B = () => { throw new Error('boom-b'); };
        export const View = () => (
          <KeepAlive max={0}>{tab.get() === 'a' ? <A /> : <B />}</KeepAlive>
        );
      `)

      expect(host.textContent).toBe('a')
      expect(target.textContent).toBe('portal-a')

      try {
        app.tab.set('b')
      } catch {}

      expect(host.textContent).toBe('a')
      expect(target.textContent).toBe('portal-a')
      expect(app.log).toEqual([])

      dispose()
      expect(app.log).toEqual(['A!'])
      expect(target.textContent).toBe('')
    })
  })

  describe('BUG-BI-05: KeepAlive & Teleport coordination', () => {
    it('hides teleported DOM on deactivation, preserves state on reactivation, and cleans up on dispose', () => {
      const target = document.createElement('div')
      target.id = 'ka-teleport-target'
      document.body.appendChild(target)

      const { app, host, dispose } = mountFixture(`
        import { KeepAlive, Teleport, signal, onUnmounted } from '@rue-js/rue';
        export const tab = signal('a');
        export let modalSetups = 0;
        export const unmounted = [];
        const Modal = () => {
          modalSetups += 1;
          onUnmounted(() => unmounted.push('modal'));
          return <div class="modal"><input class="modal-input" />modal-a</div>;
        };
        const A = () => <section><Teleport to="#ka-teleport-target"><Modal /></Teleport></section>;
        const B = () => <p>b</p>;
        export const View = () => <KeepAlive>{tab.get() === 'a' ? <A /> : <B />}</KeepAlive>;
      `)

      const modalInput = target.querySelector('.modal-input') as HTMLInputElement
      expect(modalInput).not.toBeNull()
      modalInput.value = 'kept-state'

      app.tab.set('b')
      expect(host.textContent).toBe('b')
      expect(target.textContent).toBe('')
      expect(target.childNodes).toHaveLength(0)
      expect(app.unmounted).toEqual([])

      app.tab.set('a')
      expect(target.textContent).toBe('modal-a')
      expect(target.querySelector('.modal-input')).toBe(modalInput)
      expect(modalInput.value).toBe('kept-state')
      expect(app.modalSetups).toBe(1)

      // Dispose while parked must still unmount and clean up teleported content.
      app.tab.set('b')
      expect(target.textContent).toBe('')
      dispose()
      expect(target.textContent).toBe('')
      expect(app.unmounted).toEqual(['modal'])
    })

    it('hides dynamically mounted Teleport and applies target changes only after reactivation', () => {
      const targetA = document.createElement('div')
      targetA.id = 'ka-dyn-a'
      const targetB = document.createElement('div')
      targetB.id = 'ka-dyn-b'
      document.body.append(targetA, targetB)

      const { app, dispose } = mountFixture(`
        import { KeepAlive, Teleport, signal } from '@rue-js/rue';
        export const tab = signal('a');
        export const showPortal = signal(false);
        export const dest = signal('#ka-dyn-a');
        const A = () => (
          <section>
            {showPortal.get() && <Teleport to={dest.get()}><span class="dyn">dyn</span></Teleport>}
          </section>
        );
        const B = () => <p>b</p>;
        export const View = () => <KeepAlive>{tab.get() === 'a' ? <A /> : <B />}</KeepAlive>;
      `)

      expect(targetA.textContent).toBe('')
      app.showPortal.set(true)
      expect(targetA.textContent).toBe('dyn')

      app.tab.set('b')
      expect(targetA.textContent).toBe('')

      // Retarget while parked: must remain hidden until tab A is reactivated.
      app.dest.set('#ka-dyn-b')
      expect(targetA.textContent).toBe('')
      expect(targetB.textContent).toBe('')

      app.tab.set('a')
      expect(targetA.textContent).toBe('')
      expect(targetB.textContent).toBe('dyn')

      dispose()
      expect(targetB.textContent).toBe('')
    })
  })

  describe('BUG-BI-06: nested KeepAlive lifecycle propagation boundaries', () => {
    it('activates visible inner branch once and never broadcasts to parked inner caches', () => {
      const { app, dispose } = mountFixture(`
        import { KeepAlive, signal, onActivated, onDeactivated } from '@rue-js/rue';
        export const outer = signal('x');
        export const inner = signal('1');
        export const trace = [];
        const Leaf1 = () => {
          onActivated(() => trace.push('1+'));
          onDeactivated(() => trace.push('1-'));
          return <p>1</p>;
        };
        const Leaf2 = () => {
          onActivated(() => trace.push('2+'));
          onDeactivated(() => trace.push('2-'));
          return <p>2</p>;
        };
        const X = () => {
          onActivated(() => trace.push('X+'));
          onDeactivated(() => trace.push('X-'));
          return <section><KeepAlive>{inner.get() === '1' ? <Leaf1 /> : <Leaf2 />}</KeepAlive></section>;
        };
        const Y = () => <p>y</p>;
        export const View = () => <KeepAlive>{outer.get() === 'x' ? <X /> : <Y />}</KeepAlive>;
      `)

      expect(app.trace).toEqual(['X+', '1+'])

      app.inner.set('2')
      expect(app.trace).toEqual(['X+', '1+', '1-', '2+'])

      app.outer.set('y')
      expect(app.trace).toEqual(['X+', '1+', '1-', '2+', 'X-', '2-'])

      app.outer.set('x')
      expect(app.trace).toEqual(['X+', '1+', '1-', '2+', 'X-', '2-', 'X+', '2+'])

      dispose()
      expect(app.trace).toEqual(['X+', '1+', '1-', '2+', 'X-', '2-', 'X+', '2+', 'X-', '2-'])
    })

    it('does not activate an inner branch switched while the outer KeepAlive is parked', () => {
      const { app, dispose } = mountFixture(`
        import { KeepAlive, signal, onActivated, onDeactivated } from '@rue-js/rue';
        export const outer = signal('x');
        export const inner = signal('1');
        export const trace = [];
        const Leaf1 = () => {
          onActivated(() => trace.push('1+'));
          onDeactivated(() => trace.push('1-'));
          return <p>1</p>;
        };
        const Leaf2 = () => {
          onActivated(() => trace.push('2+'));
          onDeactivated(() => trace.push('2-'));
          return <p>2</p>;
        };
        const X = () => <section><KeepAlive>{inner.get() === '1' ? <Leaf1 /> : <Leaf2 />}</KeepAlive></section>;
        const Y = () => <p>y</p>;
        export const View = () => <KeepAlive>{outer.get() === 'x' ? <X /> : <Y />}</KeepAlive>;
      `)

      expect(app.trace).toEqual(['1+'])

      app.outer.set('y')
      expect(app.trace).toEqual(['1+', '1-'])

      // Switching inner while outer is parked must not emit activation/deactivation hooks.
      app.inner.set('2')
      expect(app.trace).toEqual(['1+', '1-'])

      // Returning outer to X activates the newly selected inner branch once.
      app.outer.set('x')
      expect(app.trace).toEqual(['1+', '1-', '2+'])

      dispose()
      expect(app.trace).toEqual(['1+', '1-', '2+', '2-'])
    })
  })

  describe('BUG-BI-07: TransitionGroup inside KeepAlive leaves no ghost clones', () => {
    it('parks tagless TransitionGroup cleanly, ignores parked updates, and resumes animations on return', async () => {
      vi.useFakeTimers()
      const { app, host, dispose } = mountFixture(`
        import { KeepAlive, TransitionGroup, signal } from '@rue-js/rue';
        export const tab = signal('a');
        export const items = signal([1, 2, 3]);
        const List = () => (
          <TransitionGroup name="row" duration={200}>
            {items.get().map(i => <li key={i}>{i}</li>)}
          </TransitionGroup>
        );
        const B = () => <p>b</p>;
        export const View = () => <ul><KeepAlive>{tab.get() === 'a' ? <List /> : <B />}</KeepAlive></ul>;
      `)

      await flush()
      expect(host.querySelectorAll('li')).toHaveLength(3)

      // Start a leave transition, then switch tabs mid-leave: in-flight clone must be removed immediately.
      app.items.set([1, 2])
      await flush()
      expect(host.querySelectorAll('.row-leave-active')).toHaveLength(1)

      app.tab.set('b')
      await flush()
      expect(host.querySelectorAll('li')).toHaveLength(0)
      expect(host.querySelectorAll('.row-leave-active')).toHaveLength(0)
      expect(host.textContent).toBe('b')

      // Mutate items while parked: must not inject ghost leave-clones into <ul>.
      app.items.set([1])
      await flush()
      expect(host.querySelectorAll('li')).toHaveLength(0)
      expect(host.textContent).toBe('b')

      // Reactivate List: shows updated [1] and still animates subsequent removals.
      app.tab.set('a')
      await flush()
      expect(Array.from(host.querySelectorAll('li')).map(li => li.textContent)).toEqual(['1'])

      app.items.set([])
      await flush()
      expect(host.querySelectorAll('.row-leave-active')).toHaveLength(1)

      vi.advanceTimersByTime(250)
      await flush()
      expect(host.querySelectorAll('li')).toHaveLength(0)

      dispose()
    })
  })

  describe('BUG-BI-11: KeepAlive include/exclude matches explicit string keys', () => {
    it('matches explicit string keys on conditional direct children for include, exclude, and dynamic pruning', () => {
      const { app, dispose } = mountFixture(`
        import { KeepAlive, signal, onUnmounted } from '@rue-js/rue';
        export const view = signal('a');
        export const include = signal('a');
        export const exclude = signal(undefined);
        export let setupsA = 0;
        export let setupsB = 0;
        export const unmounted = [];
        const A = () => {
          setupsA += 1;
          onUnmounted(() => unmounted.push('A#' + setupsA));
          return <p>a</p>;
        };
        const B = () => {
          setupsB += 1;
          onUnmounted(() => unmounted.push('B#' + setupsB));
          return <p>b</p>;
        };
        export const View = () => (
          <KeepAlive include={include.get()} exclude={exclude.get()}>
            {view.get() === 'a' ? <A key="a" /> : <B key="b" />}
          </KeepAlive>
        );
      `)

      expect(app.setupsA).toBe(1)
      app.view.set('b')
      expect(app.setupsB).toBe(1)
      app.view.set('a')
      expect(app.setupsA).toBe(1)
      expect(app.unmounted).toEqual(['B#1'])

      // Returning to B mounts fresh because 'b' is not in include="a".
      app.view.set('b')
      expect(app.setupsB).toBe(2)

      // Excluding 'a' while A is parked prunes parked A immediately.
      app.exclude.set([/^a$/])
      expect(app.unmounted).toEqual(['B#1', 'A#1'])

      app.view.set('a')
      expect(app.setupsA).toBe(2)

      dispose()
    })

    it('matches explicit dynamic string key on a single direct child component', () => {
      const { app, dispose } = mountFixture(`
        import { KeepAlive, signal } from '@rue-js/rue';
        export const view = signal('a');
        export const setups = [];
        const Panel = () => {
          setups.push(view.get());
          return <p>{view.get()}</p>;
        };
        export const View = () => (
          <KeepAlive include="a"><Panel key={view.get()} /></KeepAlive>
        );
      `)

      app.view.set('b')
      app.view.set('a')
      app.view.set('b')
      // 'a' was cached and reused (1 setup), while 'b' was not matched by include="a" (2 setups).
      expect(app.setups).toEqual(['a', 'b', 'b'])
      dispose()
    })
  })
})
