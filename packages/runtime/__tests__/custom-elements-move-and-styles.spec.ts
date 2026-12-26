// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { useCustomElement, useHost } from '../src/custom-elements'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { compileComponent } from './compiled-component-test-utils'
import { resolveCompilerCapability } from './compiler-capability-test-runtime'

let tagCounter = 0
const uniqueTag = (prefix: string) => `${prefix}-${++tagCounter}`

const flush = async (turns = 10) => {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve()
  }
}

function evaluateFixture(source: string, extra: Record<string, unknown> = {}) {
  setReactiveScheduling('sync')
  const code = compileComponent(source)
  const mod: Record<string, any> = {}
  new Function('require', 'exports', code)((id: string) => {
    if (id === '@rue-js/rue') return extra
    const capability = resolveCompilerCapability(id)
    if (capability) return capability
    throw new Error(`Unexpected generated import: ${id}`)
  }, mod)
  return mod
}

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

describe('custom element initial props', () => {
  it('adopts props written before registration and accepts later assignments', async () => {
    const tag = uniqueTag('ce-early-props')
    const el = Object.assign(document.createElement(tag), {
      props: { label: 'early', enabled: false },
    })
    el.setAttribute('label', 'attribute')
    document.body.append(el)
    const mod = evaluateFixture(
      `export const View = props => <b>{props.label}:{typeof props.enabled}</b>`,
    )
    customElements.define(tag, useCustomElement(mod.View))
    await flush()
    const label = el.shadowRoot!.querySelector('b')!
    expect(label.textContent).toBe('early:boolean')
    el.props = { label: 'later', enabled: true }
    await flush()
    expect(label.textContent).toBe('later:boolean')
  })

  it.each([true, false])(
    'observes mount-time and later host writes with shadowRoot=%s',
    async shadowRoot => {
      const mod = evaluateFixture(
        `
      import { onMounted, useHost } from '@rue-js/rue'
      export const View = props => {
        const host = useHost()
        onMounted(() => host.setAttribute('label', 'mounted'))
        return <b>{props.label}</b>
      }
    `,
        { useHost },
      )
      const Element = useCustomElement(mod.View, { shadowRoot })
      customElements.define(uniqueTag('ce-mounted-label'), Element)
      const el = new Element()
      el.setAttribute('label', 'initial')
      await flush()
      document.body.append(el)
      await flush()
      const label = (el.shadowRoot ?? el).querySelector('b')!
      expect(label.textContent).toBe('mounted')
      el.setAttribute('label', 'later')
      await flush()
      expect(label.textContent).toBe('later')
    },
  )
})

describe('custom elements DOM move preservation and light-DOM style isolation', () => {
  it('preserves component state and attribute reactivity when moved between containers', async () => {
    const mod = evaluateFixture(`
      import { signal, onMounted, onUnmounted } from '@rue-js/rue';
      export let setups = 0;
      export let mounts = 0;
      export let unmounts = 0;
      export const Counter = (props) => {
        setups += 1;
        const count = signal(0);
        onMounted(() => { mounts += 1; });
        onUnmounted(() => { unmounts += 1; });
        return (
          <div>
            <span class="label">{props.label ?? 'init'}</span>
            <button onClick={() => count.set(count.get() + 1)}>{String(count.get())}</button>
          </div>
        );
      };
    `)

    const tag = uniqueTag('ce-move-counter')
    customElements.define(tag, useCustomElement(mod.Counter, { styles: ['.label{color:green}'] }))

    const first = document.createElement('div')
    const second = document.createElement('div')
    document.body.append(first, second)

    const el = document.createElement(tag)
    el.setAttribute('label', 'before')
    first.appendChild(el)
    await flush()

    el.shadowRoot!.querySelector('button')!.click()
    await flush()
    expect(el.shadowRoot!.querySelector('button')!.textContent).toBe('1')
    expect(el.shadowRoot!.querySelector('.label')!.textContent).toBe('before')

    // Move element synchronously into another container
    second.appendChild(el)
    await flush()

    expect(mod.setups).toBe(1)
    expect(mod.mounts).toBe(1)
    expect(mod.unmounts).toBe(0)
    expect(el.shadowRoot!.querySelector('button')!.textContent).toBe('1')
    expect(el.shadowRoot!.querySelectorAll('style[data-rue-ce-style]')).toHaveLength(1)

    // Attribute observer remains active after moving
    el.setAttribute('label', 'after-move')
    await flush()
    expect(el.shadowRoot!.querySelector('.label')!.textContent).toBe('after-move')
    expect(el.shadowRoot!.querySelector('button')!.textContent).toBe('1')
    expect(mod.setups).toBe(1)
  })

  it('unmounts after microtask when truly disconnected and remounts cleanly when re-attached later', async () => {
    const mod = evaluateFixture(`
      import { signal, onMounted, onUnmounted } from '@rue-js/rue';
      export let setups = 0;
      export let unmounts = 0;
      export const Box = () => {
        setups += 1;
        const count = signal(0);
        onUnmounted(() => { unmounts += 1; });
        return <button onClick={() => count.set(count.get() + 1)}>{String(count.get())}</button>;
      };
    `)

    const tag = uniqueTag('ce-real-disconnect')
    customElements.define(
      tag,
      useCustomElement(mod.Box, { shadowRoot: false, styles: ['.box{color:black}'] }),
    )

    const container = document.createElement('div')
    document.body.appendChild(container)
    const el = document.createElement(tag)
    container.appendChild(el)
    await flush()

    el.querySelector('button')!.click()
    await flush()
    expect(el.querySelector('button')!.textContent).toBe('1')
    expect(el.querySelectorAll('style[data-rue-ce-style]')).toHaveLength(1)

    // True disconnect -> should unmount on microtask and remove injected style
    el.remove()
    await flush()
    expect(mod.unmounts).toBe(1)
    expect(el.querySelectorAll('style[data-rue-ce-style]')).toHaveLength(0)

    // Re-attach later -> mounts fresh instance with a single style tag
    container.appendChild(el)
    await flush()
    expect(mod.setups).toBe(2)
    expect(el.querySelector('button')!.textContent).toBe('0')
    expect(el.querySelectorAll('style[data-rue-ce-style]')).toHaveLength(1)
  })

  it('handles remove -> reconnect -> remove within the same turn without leaking mounted instances', async () => {
    const mod = evaluateFixture(`
      import { onUnmounted } from '@rue-js/rue';
      export let setups = 0;
      export let unmounts = 0;
      export const Ping = () => {
        setups += 1;
        onUnmounted(() => { unmounts += 1; });
        return <span>ping</span>;
      };
    `)

    const tag = uniqueTag('ce-bounce-disconnect')
    customElements.define(tag, useCustomElement(mod.Ping))

    const hostA = document.createElement('div')
    const hostB = document.createElement('div')
    document.body.append(hostA, hostB)

    const el = document.createElement(tag)
    hostA.appendChild(el)
    await flush()

    el.remove()
    hostB.appendChild(el)
    el.remove()
    await flush()

    expect(mod.setups).toBe(1)
    expect(mod.unmounts).toBe(1)
  })

  it('keeps nested light-DOM custom element styles isolated from outer style injection', async () => {
    const innerTag = uniqueTag('ce-light-inner')
    const outerTag = uniqueTag('ce-light-outer')
    const plainOuterTag = uniqueTag('ce-light-plain-outer')

    const mod = evaluateFixture(`
      export const Inner = () => <span class="inner">inner</span>;
      export const Outer = () => <div class="outer"><${innerTag}></${innerTag}></div>;
      export const PlainOuter = () => <div class="plain-outer"><${innerTag}></${innerTag}></div>;
    `)

    customElements.define(
      innerTag,
      useCustomElement(mod.Inner, { shadowRoot: false, styles: ['.inner{color:red}'] }),
    )
    customElements.define(
      outerTag,
      useCustomElement(mod.Outer, { shadowRoot: false, styles: ['.outer{color:blue}'] }),
    )
    customElements.define(plainOuterTag, useCustomElement(mod.PlainOuter, { shadowRoot: false }))

    const outer = document.createElement(outerTag)
    document.body.appendChild(outer)
    await flush()

    const inner = outer.querySelector(innerTag)!
    const innerStyles = Array.from(inner.querySelectorAll('style[data-rue-ce-style]')).map(
      style => style.textContent,
    )
    const outerDirectStyles = Array.from(outer.children)
      .filter(node => node.matches('style[data-rue-ce-style]'))
      .map(style => style.textContent)

    expect(innerStyles).toEqual(['.inner{color:red}'])
    expect(outerDirectStyles).toEqual(['.outer{color:blue}'])

    // Outer without styles must also not remove inner custom element styles
    const plainOuter = document.createElement(plainOuterTag)
    document.body.appendChild(plainOuter)
    await flush()

    const plainInner = plainOuter.querySelector(innerTag)!
    const plainInnerStyles = Array.from(
      plainInner.querySelectorAll('style[data-rue-ce-style]'),
    ).map(style => style.textContent)
    expect(plainInnerStyles).toEqual(['.inner{color:red}'])
  })

  it('preserves nested light-DOM state and styles across DOM moves and cleans up on removal', async () => {
    const innerTag = uniqueTag('ce-nested-move-inner')
    const outerTag = uniqueTag('ce-nested-move-outer')

    const mod = evaluateFixture(`
      import { signal } from '@rue-js/rue';
      export let innerSetups = 0;
      export let outerSetups = 0;
      export const Inner = () => {
        innerSetups += 1;
        const n = signal(0);
        return <button class="inner-btn" onClick={() => n.set(n.get() + 1)}>{String(n.get())}</button>;
      };
      export const Outer = () => {
        outerSetups += 1;
        return <section class="outer"><${innerTag}></${innerTag}></section>;
      };
    `)

    customElements.define(
      innerTag,
      useCustomElement(mod.Inner, { shadowRoot: false, styles: ['.inner-btn{color:red}'] }),
    )
    customElements.define(
      outerTag,
      useCustomElement(mod.Outer, { shadowRoot: false, styles: ['.outer{color:blue}'] }),
    )

    const first = document.createElement('div')
    const second = document.createElement('div')
    document.body.append(first, second)

    const outer = document.createElement(outerTag)
    first.appendChild(outer)
    await flush()

    const inner = outer.querySelector(innerTag)!
    inner.querySelector<HTMLButtonElement>('.inner-btn')!.click()
    await flush()
    expect(inner.querySelector('.inner-btn')!.textContent).toBe('1')

    // Move outer into second container
    second.appendChild(outer)
    await flush()

    expect(mod.outerSetups).toBe(1)
    expect(mod.innerSetups).toBe(1)
    expect(inner.querySelector('.inner-btn')!.textContent).toBe('1')
    expect(
      Array.from(inner.querySelectorAll('style[data-rue-ce-style]')).map(s => s.textContent),
    ).toEqual(['.inner-btn{color:red}'])
    expect(
      Array.from(outer.children)
        .filter(node => node.matches('style[data-rue-ce-style]'))
        .map(s => s.textContent),
    ).toEqual(['.outer{color:blue}'])

    // Remove outer and verify styles are cleaned up
    outer.remove()
    await flush()
    expect(outer.querySelectorAll('style[data-rue-ce-style]')).toHaveLength(0)
  })
})
