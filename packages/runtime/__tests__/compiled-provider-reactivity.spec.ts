// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { compileComponent } from './compiled-component-test-utils'
import { resolveCompilerCapability } from './compiler-capability-test-runtime'
import * as appEntry from '../src/compiler-runtime/entries/app'
import { _$createComponent } from '../src/compiled-component-call'
import {
  _$compiledValueFactory,
  _$mountCompiledSlotAt,
  type BlockFactory,
} from '../src/compiler-runtime/block-factory'
import { createContext, provideContext, useContext } from '../src/compiler-runtime/context'
import {
  createOwner,
  disposeOwner,
  runWithOwner,
  setReactiveScheduling,
  signal,
} from '../src/runtime-core/compiled'

const disposals: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposals.splice(0)) {
    try {
      dispose()
    } catch {}
  }
  document.body.innerHTML = ''
  setReactiveScheduling('frame')
})

const mountCompiled = (
  source: string,
  extraModules: Record<string, unknown> = {},
  exportName = 'View',
) => {
  const code = compileComponent(source)
  const module = { exports: {} as Record<string, any> }
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      if (id === '@rue-js/rue/internal/app') return appEntry
      if (Object.prototype.hasOwnProperty.call(extraModules, id)) return extraModules[id]
      const capability = resolveCompilerCapability(id)
      if (capability) return capability
      throw new Error(`Unexpected generated import: ${id}`)
    },
    module,
    module.exports,
  )
  const root = _$createComponent(module.exports[exportName], {})
  disposals.push(() => root.dispose())
  root.__rue_compiled_mount(document.body)
  return { exports: module.exports, root, code }
}

describe('compiled Provider reactivity (BUG-HK-07)', () => {
  it('updates compiled slot consumers when Provider value changes without remounting the consumer', () => {
    setReactiveScheduling('sync')
    const Ctx = createContext<string | number | undefined>('default')

    const { exports } = mountCompiled(
      `
      import { computed, signal, useContext } from '@rue-js/rue';
      import { Ctx } from './ctx';
      export const mode = signal('light');
      export const metrics = { setups: 0 };
      const Consumer = () => {
        metrics.setups += 1;
        const local = signal(0);
        const upper = computed(() => String(useContext(Ctx) ?? '').toUpperCase());
        return (
          <section data-mode={useContext(Ctx)}>
            <button onClick={() => local.set(local.get() + 1)}>{local.get()}</button>
            <span class="direct">{useContext(Ctx)}</span>
            <span class="compound">{'mode:' + useContext(Ctx)}</span>
            <span class="computed">{upper.get()}</span>
          </section>
        );
      };
      export const View = () => <Ctx.Provider value={mode.get()}><Consumer /></Ctx.Provider>;
      `,
      { './ctx': { Ctx } },
    )

    const section = document.querySelector('section')!
    const button = document.querySelector('button')!
    button.click()

    expect(exports.metrics.setups).toBe(1)
    expect(button.textContent).toBe('1')
    expect(section.getAttribute('data-mode')).toBe('light')
    expect(document.querySelector('.direct')!.textContent).toBe('light')
    expect(document.querySelector('.compound')!.textContent).toBe('mode:light')
    expect(document.querySelector('.computed')!.textContent).toBe('LIGHT')

    exports.mode.set('dark')
    expect(exports.metrics.setups).toBe(1)
    expect(document.querySelector('section')).toBe(section)
    expect(document.querySelector('button')).toBe(button)
    expect(button.textContent).toBe('1')
    expect(section.getAttribute('data-mode')).toBe('dark')
    expect(document.querySelector('.direct')!.textContent).toBe('dark')
    expect(document.querySelector('.compound')!.textContent).toBe('mode:dark')
    expect(document.querySelector('.computed')!.textContent).toBe('DARK')

    exports.mode.set(0)
    expect(document.querySelector('.direct')!.textContent).toBe('0')

    exports.mode.set(undefined)
    expect(document.querySelector('.direct')!.textContent).toBe('')

    exports.mode.set('solarized')
    expect(document.querySelector('.direct')!.textContent).toBe('solarized')
  })

  it('keeps static Provider values, fallback default values, and nested Provider overrides isolated', () => {
    setReactiveScheduling('sync')
    const Ctx = createContext('fallback')

    const { exports } = mountCompiled(
      `
      import { signal, useContext } from '@rue-js/rue';
      import { Ctx } from './ctx';
      export const outer = signal('outer-1');
      export const inner = signal('inner-1');
      const OuterBefore = () => <span class="outer-before">{useContext(Ctx)}</span>;
      const Inner = () => <span class="inner">{useContext(Ctx)}</span>;
      const StaticInner = () => <span class="static">{useContext(Ctx)}</span>;
      const OuterAfter = () => <span class="outer-after">{useContext(Ctx)}</span>;
      const Outside = () => <span class="outside">{useContext(Ctx)}</span>;
      export const View = () => (
        <div>
          <Ctx.Provider value={outer.get()}>
            <OuterBefore />
            <Ctx.Provider value={inner.get()}>
              <Inner />
            </Ctx.Provider>
            <Ctx.Provider value="fixed">
              <StaticInner />
            </Ctx.Provider>
            <OuterAfter />
          </Ctx.Provider>
          <Outside />
        </div>
      );
      `,
      { './ctx': { Ctx } },
    )

    expect(document.querySelector('.outer-before')!.textContent).toBe('outer-1')
    expect(document.querySelector('.inner')!.textContent).toBe('inner-1')
    expect(document.querySelector('.static')!.textContent).toBe('fixed')
    expect(document.querySelector('.outer-after')!.textContent).toBe('outer-1')
    expect(document.querySelector('.outside')!.textContent).toBe('fallback')

    exports.outer.set('outer-2')
    expect(document.querySelector('.outer-before')!.textContent).toBe('outer-2')
    expect(document.querySelector('.inner')!.textContent).toBe('inner-1')
    expect(document.querySelector('.static')!.textContent).toBe('fixed')
    expect(document.querySelector('.outer-after')!.textContent).toBe('outer-2')
    expect(document.querySelector('.outside')!.textContent).toBe('fallback')

    exports.inner.set('inner-2')
    expect(document.querySelector('.outer-before')!.textContent).toBe('outer-2')
    expect(document.querySelector('.inner')!.textContent).toBe('inner-2')
    expect(document.querySelector('.static')!.textContent).toBe('fixed')
    expect(document.querySelector('.outer-after')!.textContent).toBe('outer-2')
    expect(document.querySelector('.outside')!.textContent).toBe('fallback')
  })

  it('tracks dynamically added and removed Provider value props via spread', () => {
    setReactiveScheduling('sync')
    const Ctx = createContext<string | undefined>('default')

    const { exports } = mountCompiled(
      `
      import { signal, useContext } from '@rue-js/rue';
      import { Ctx } from './ctx';
      export const providerProps = signal({});
      const Consumer = () => <span class="spread">{useContext(Ctx) ?? 'empty'}</span>;
      export const View = () => <Ctx.Provider {...providerProps.get()}><Consumer /></Ctx.Provider>;
      `,
      { './ctx': { Ctx } },
    )

    expect(document.querySelector('.spread')!.textContent).toBe('empty')

    exports.providerProps.set({ value: 'provided' })
    expect(document.querySelector('.spread')!.textContent).toBe('provided')

    exports.providerProps.set({ value: 'updated' })
    expect(document.querySelector('.spread')!.textContent).toBe('updated')

    exports.providerProps.set({})
    expect(document.querySelector('.spread')!.textContent).toBe('empty')
  })

  it('updates opaque helper calls reading multiple or conditional contexts and returning JSX blocks', () => {
    setReactiveScheduling('sync')
    const FlagCtx = createContext(true)
    const ACtx = createContext('A0')
    const BCtx = createContext('B0')

    const { exports } = mountCompiled(
      `
      import { signal, useContext } from '@rue-js/rue';
      import { FlagCtx, ACtx, BCtx } from './ctxs';
      export const flag = signal(true);
      export const a = signal('A1');
      export const b = signal('B1');
      const readActive = () => (useContext(FlagCtx) ? useContext(ACtx) : useContext(BCtx));
      const renderBadge = () => {
        const label = readActive();
        return <em class="badge">{label}</em>;
      };
      const Consumer = () => (
        <div>
          <span class="text">{readActive()}</span>
          <div class="box">{renderBadge()}</div>
        </div>
      );
      export const View = () => (
        <FlagCtx.Provider value={flag.get()}>
          <ACtx.Provider value={a.get()}>
            <BCtx.Provider value={b.get()}>
              <Consumer />
            </BCtx.Provider>
          </ACtx.Provider>
        </FlagCtx.Provider>
      );
      `,
      { './ctxs': { FlagCtx, ACtx, BCtx } },
    )

    expect(document.querySelector('.text')!.textContent).toBe('A1')
    expect(document.querySelector('.badge')!.textContent).toBe('A1')

    exports.a.set('A2')
    expect(document.querySelector('.text')!.textContent).toBe('A2')
    expect(document.querySelector('.badge')!.textContent).toBe('A2')

    exports.flag.set(false)
    expect(document.querySelector('.text')!.textContent).toBe('B1')
    expect(document.querySelector('.badge')!.textContent).toBe('B1')

    exports.b.set('B2')
    expect(document.querySelector('.text')!.textContent).toBe('B2')
    expect(document.querySelector('.badge')!.textContent).toBe('B2')
  })

  it('re-evaluates a stable BlockFactory when its read context changes and supports derived provideContext', () => {
    setReactiveScheduling('sync')
    const BaseCtx = createContext('base-0')
    const DerivedCtx = createContext('derived-0')
    const base = signal('base-1')
    const unrelated = signal(0)
    const host = document.createElement('div')
    document.body.appendChild(host)

    let renders = 0
    const stableFactory: BlockFactory = (target, _props, owner) => {
      renders += 1
      return _$compiledValueFactory(useContext(DerivedCtx))(target, {}, owner)
    }

    const rootOwner = createOwner()
    disposals.push(() => disposeOwner(rootOwner))

    runWithOwner(rootOwner, () => {
      provideContext(BaseCtx, () => base.get())
      const childOwner = createOwner()
      runWithOwner(childOwner, () => {
        provideContext(DerivedCtx, () => `${useContext(BaseCtx)}!`)
        _$mountCompiledSlotAt(
          { parent: host, before: null },
          () => {
            unrelated.get()
            return stableFactory
          },
          () => ({}),
        )
      })
    })

    expect(host.textContent).toBe('base-1!')
    expect(renders).toBe(1)

    unrelated.set(1)
    expect(host.textContent).toBe('base-1!')
    expect(renders).toBe(1)

    base.set('base-2')
    expect(host.textContent).toBe('base-2!')
    expect(renders).toBe(2)

    base.set('base-3')
    expect(host.textContent).toBe('base-3!')
    expect(renders).toBe(3)
  })
})
