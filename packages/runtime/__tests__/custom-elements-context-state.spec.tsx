// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  nextTick,
  onBeforeMount,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  onUpdated,
  ref,
  setReactiveScheduling,
  signal,
  useApp,
  useCustomElement,
  useHost,
  useShadowRoot,
  useState,
} from '@rue-js/rue'
import { _$compiledSpreadAttributes } from '../src/compiled-dom-bindings'

let tagCounter = 0
const uniqueTag = (prefix: string) => `${prefix}-${++tagCounter}`

const activeCleanups: Array<() => void> = []

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

afterEach(() => {
  for (const cleanup of activeCleanups.splice(0).reverse()) {
    cleanup()
  }
  document.body.innerHTML = ''
  setReactiveScheduling('frame')
})

describe('custom element host context isolation and lossless prop updates', () => {
  it('does not leak previous Custom Element host into ordinary Rue components via useHost or useShadowRoot', async () => {
    setReactiveScheduling('sync')

    const ceShadowTrace: {
      renderHost: HTMLElement | null
      renderShadow: ShadowRoot | null
      mountedHost: HTMLElement | null
      mountedShadow: ShadowRoot | null
      childHost: HTMLElement | null
      childShadow: ShadowRoot | null
      unmountedHost: HTMLElement | null
    } = {
      renderHost: null,
      renderShadow: null,
      mountedHost: null,
      mountedShadow: null,
      childHost: null,
      childShadow: null,
      unmountedHost: null,
    }

    const ShadowChild = () => {
      ceShadowTrace.childHost = useHost()
      ceShadowTrace.childShadow = useShadowRoot()
      return <span class="child">shadow-child</span>
    }

    const ShadowCeComp = () => {
      ceShadowTrace.renderHost = useHost()
      ceShadowTrace.renderShadow = useShadowRoot()
      onMounted(() => {
        ceShadowTrace.mountedHost = useHost()
        ceShadowTrace.mountedShadow = useShadowRoot()
      })
      onUnmounted(() => {
        ceShadowTrace.unmountedHost = useHost()
      })
      return (
        <div>
          <ShadowChild />
        </div>
      )
    }

    const ceLightTrace: {
      renderHost: HTMLElement | null
      renderShadow: ShadowRoot | null
      mountedHost: HTMLElement | null
      mountedShadow: ShadowRoot | null
    } = {
      renderHost: null,
      renderShadow: null,
      mountedHost: null,
      mountedShadow: null,
    }

    const LightCeComp = () => {
      ceLightTrace.renderHost = useHost()
      ceLightTrace.renderShadow = useShadowRoot()
      onMounted(() => {
        ceLightTrace.mountedHost = useHost()
        ceLightTrace.mountedShadow = useShadowRoot()
      })
      return <p>light-ce</p>
    }

    const shadowTag = uniqueTag('x-demo-shadow')
    const lightTag = uniqueTag('x-demo-light')
    customElements.define(shadowTag, useCustomElement(ShadowCeComp))
    customElements.define(lightTag, useCustomElement(LightCeComp, { shadowRoot: false }))

    const shadowEl = document.createElement(shadowTag)
    const lightEl = document.createElement(lightTag)
    document.body.appendChild(shadowEl)
    document.body.appendChild(lightEl)
    await flush()

    expect(ceShadowTrace.renderHost).toBe(shadowEl)
    expect(ceShadowTrace.renderShadow).toBe(shadowEl.shadowRoot)
    expect(ceShadowTrace.mountedHost).toBe(shadowEl)
    expect(ceShadowTrace.mountedShadow).toBe(shadowEl.shadowRoot)
    expect(ceShadowTrace.childHost).toBe(shadowEl)
    expect(ceShadowTrace.childShadow).toBe(shadowEl.shadowRoot)

    expect(ceLightTrace.renderHost).toBe(lightEl)
    expect(ceLightTrace.renderShadow).toBeNull()
    expect(ceLightTrace.mountedHost).toBe(lightEl)
    expect(ceLightTrace.mountedShadow).toBeNull()

    // Ordinary Rue app mounted while Custom Elements are active must not inherit their host/shadowRoot
    const ordinaryWhileMounted: {
      renderHost: HTMLElement | null
      renderShadow: ShadowRoot | null
      mountedHost: HTMLElement | null
      mountedShadow: ShadowRoot | null
    } = {
      renderHost: null,
      renderShadow: null,
      mountedHost: null,
      mountedShadow: null,
    }

    const OrdinaryApp = () => {
      ordinaryWhileMounted.renderHost = useHost()
      ordinaryWhileMounted.renderShadow = useShadowRoot()
      onMounted(() => {
        ordinaryWhileMounted.mountedHost = useHost()
        ordinaryWhileMounted.mountedShadow = useShadowRoot()
      })
      return <section class="ordinary">ordinary</section>
    }

    const ordinaryContainer = document.createElement('div')
    document.body.appendChild(ordinaryContainer)
    const app1 = useApp(OrdinaryApp)
    app1.mount(ordinaryContainer)
    activeCleanups.push(() => app1.unmount())
    await flush()

    expect(ordinaryWhileMounted.renderHost).toBeNull()
    expect(ordinaryWhileMounted.renderShadow).toBeNull()
    expect(ordinaryWhileMounted.mountedHost).toBeNull()
    expect(ordinaryWhileMounted.mountedShadow).toBeNull()
    expect(useHost()).toBeNull()
    expect(useShadowRoot()).toBeNull()

    // Unmount Custom Elements and mount another ordinary Rue app
    shadowEl.remove()
    lightEl.remove()
    await flush()

    expect(ceShadowTrace.unmountedHost).toBe(shadowEl)
    expect(useHost()).toBeNull()
    expect(useShadowRoot()).toBeNull()

    const ordinaryAfterUnmount: {
      renderHost: HTMLElement | null
      renderShadow: ShadowRoot | null
      mountedHost: HTMLElement | null
      mountedShadow: ShadowRoot | null
    } = {
      renderHost: null,
      renderShadow: null,
      mountedHost: null,
      mountedShadow: null,
    }

    const OrdinaryAppAfter = () => {
      ordinaryAfterUnmount.renderHost = useHost()
      ordinaryAfterUnmount.renderShadow = useShadowRoot()
      onMounted(() => {
        ordinaryAfterUnmount.mountedHost = useHost()
        ordinaryAfterUnmount.mountedShadow = useShadowRoot()
      })
      return <section class="ordinary-after">after</section>
    }

    const ordinaryContainer2 = document.createElement('div')
    document.body.appendChild(ordinaryContainer2)
    const app2 = useApp(OrdinaryAppAfter)
    app2.mount(ordinaryContainer2)
    activeCleanups.push(() => app2.unmount())
    await flush()

    expect(ordinaryAfterUnmount.renderHost).toBeNull()
    expect(ordinaryAfterUnmount.renderShadow).toBeNull()
    expect(ordinaryAfterUnmount.mountedHost).toBeNull()
    expect(ordinaryAfterUnmount.mountedShadow).toBeNull()
  })

  it('isolates host context across nested Custom Elements and all lifecycle hooks', async () => {
    setReactiveScheduling('sync')

    const innerTag = uniqueTag('x-nested-inner')
    const outerTag = uniqueTag('x-nested-outer')

    const innerTrace: Array<HTMLElement | null> = []
    const outerTrace: Array<HTMLElement | null> = []
    let innerShadowSeen: ShadowRoot | null = null
    let outerShadowSeen: ShadowRoot | null = null

    const InnerComp = () => {
      innerTrace.push(useHost())
      innerShadowSeen = useShadowRoot()
      onBeforeMount(() => innerTrace.push(useHost()))
      onMounted(() => innerTrace.push(useHost()))
      onBeforeUnmount(() => innerTrace.push(useHost()))
      onUnmounted(() => innerTrace.push(useHost()))
      return <span class="inner-node">inner</span>
    }

    const OuterChild = () => {
      outerTrace.push(useHost())
      onMounted(() => outerTrace.push(useHost()))
      return <span class="outer-child">outer-child</span>
    }

    const OuterComp = () => {
      outerTrace.push(useHost())
      outerShadowSeen = useShadowRoot()
      onMounted(() => outerTrace.push(useHost()))
      return (
        <div class="outer-box">
          <OuterChild />
        </div>
      )
    }

    customElements.define(innerTag, useCustomElement(InnerComp))
    customElements.define(outerTag, useCustomElement(OuterComp))

    const outerEl = document.createElement(outerTag)
    document.body.appendChild(outerEl)
    const innerEl = document.createElement(innerTag)
    outerEl.shadowRoot!.querySelector('.outer-box')!.appendChild(innerEl)
    await flush()

    expect(outerShadowSeen).toBe(outerEl.shadowRoot)
    expect(innerShadowSeen).toBe(innerEl.shadowRoot)
    expect(outerTrace).toEqual([outerEl, outerEl, outerEl, outerEl])
    expect(innerTrace).toEqual([innerEl, innerEl, innerEl])

    innerEl.remove()
    await flush()
    expect(innerTrace).toEqual([innerEl, innerEl, innerEl, innerEl, innerEl])

    outerEl.remove()
    await flush()
    expect(useHost()).toBeNull()
    expect(useShadowRoot()).toBeNull()
  })

  it('updates reactive props on Custom Element without destroying component instance or resetting local state', async () => {
    setReactiveScheduling('sync')

    let mountCount = 0
    let updateCount = 0
    let incrementLocal!: () => void
    let readLocalCount!: () => number
    let readSignalCount!: () => number
    let readHasLabel!: () => boolean

    const CounterCe = (props: { step?: string | number; label?: string }) => {
      const localCount = ref(0)
      const [stateCount, setStateCount] = useState(10)
      const extraSignal = signal(100)

      incrementLocal = () => {
        localCount.value += 1
        setStateCount(v => v + 1)
        extraSignal.set(extraSignal.get() + 1)
      }
      readLocalCount = () => localCount.value
      readSignalCount = () => extraSignal.get()
      readHasLabel = () => 'label' in props

      onMounted(() => {
        mountCount += 1
      })
      onUpdated(() => {
        updateCount += 1
      })

      return (
        <div class="counter-root">
          <span class="step">{props.step ?? '1'}</span>
          <span class="label">{props.label ?? 'default'}</span>
          <span class="local">{localCount.value}</span>
          <span class="state">{stateCount}</span>
          <span class="sig">{extraSignal.get()}</span>
          <input class="editor" type="text" />
        </div>
      )
    }

    const counterTag = uniqueTag('x-counter')
    customElements.define(counterTag, useCustomElement(CounterCe))

    const el = document.createElement(counterTag) as HTMLElement & {
      props: Record<string, unknown>
    }
    el.setAttribute('step', '1')
    el.setAttribute('label', 'initial')
    document.body.appendChild(el)
    await flush()

    const shadow = el.shadowRoot!
    const input = shadow.querySelector('input.editor') as HTMLInputElement
    expect(input).toBeInstanceOf(HTMLInputElement)
    expect(mountCount).toBe(1)
    expect(updateCount).toBe(0)
    expect(shadow.querySelector('.step')?.textContent).toBe('1')
    expect(shadow.querySelector('.label')?.textContent).toBe('initial')
    expect(readHasLabel()).toBe(true)

    // Mutate local state and focus input before external prop updates
    for (let i = 0; i < 5; i++) {
      incrementLocal()
    }
    input.value = 'user-typed'
    input.focus()
    await flush()

    expect(readLocalCount()).toBe(5)
    expect(readSignalCount()).toBe(105)
    expect(updateCount).toBe(1)
    expect(shadow.querySelector('.local')?.textContent).toBe('5')
    expect(shadow.querySelector('.state')?.textContent).toBe('15')
    expect(shadow.querySelector('.sig')?.textContent).toBe('105')
    expect(shadow.activeElement).toBe(input)

    // 1. Update HTML attributes
    el.setAttribute('step', '2')
    el.setAttribute('label', 'renamed')
    await flush()

    expect(mountCount).toBe(1)
    expect(updateCount).toBe(2)
    expect(readLocalCount()).toBe(5)
    expect(readSignalCount()).toBe(105)
    expect(shadow.querySelector('.step')?.textContent).toBe('2')
    expect(shadow.querySelector('.label')?.textContent).toBe('renamed')
    expect(shadow.querySelector('.local')?.textContent).toBe('5')
    expect(shadow.querySelector('.state')?.textContent).toBe('15')
    expect(shadow.querySelector('input.editor')).toBe(input)
    expect(input.value).toBe('user-typed')
    expect(shadow.activeElement).toBe(input)

    // 2. Remove HTML attribute
    el.removeAttribute('label')
    await flush()

    expect(mountCount).toBe(1)
    expect(updateCount).toBe(3)
    expect(readLocalCount()).toBe(5)
    expect(readHasLabel()).toBe(false)
    expect(shadow.querySelector('.label')?.textContent).toBe('default')
    expect(shadow.querySelector('input.editor')).toBe(input)
    expect(shadow.activeElement).toBe(input)

    // 3. Update via el.props bag
    el.props = { step: 7, label: 'bag-value' }
    await flush()

    expect(mountCount).toBe(1)
    expect(updateCount).toBe(4)
    expect(readLocalCount()).toBe(5)
    expect(readSignalCount()).toBe(105)
    expect(readHasLabel()).toBe(true)
    expect(shadow.querySelector('.step')?.textContent).toBe('7')
    expect(shadow.querySelector('.label')?.textContent).toBe('bag-value')
    expect(shadow.querySelector('input.editor')).toBe(input)
    expect(input.value).toBe('user-typed')
    expect(shadow.activeElement).toBe(input)
  })

  it('restores host inputs when a spread props bag is withdrawn', async () => {
    setReactiveScheduling('sync')
    const tag = uniqueTag('x-spread-host')
    const View = (p: { label?: string; extra?: string; class?: string; ok?: boolean }) => (
      <b>{[p.label, p.extra, p.class, String(p.ok)].join('|')}</b>
    )
    const Host = useCustomElement(View)
    customElements.define(tag, Host)
    const host = new Host()
    host.setAttribute('label', 'fallback')
    host.setAttribute('props', 'attribute')
    Object.assign(host, { extra: 'property' })
    const refs: Array<Element | null> = []
    const base = {
      class: 'host',
      ref: (node: Element | null) => {
        refs.push(node)
      },
    }
    const bag = { label: 'old', extra: 'override', class: 'bag', ok: false }
    let spread: Record<string, unknown> = { ...base, props: bag }
    const apply = _$compiledSpreadAttributes(host, () => spread)
    document.body.append(host)
    await flush()
    const output = host.shadowRoot!.querySelector('b')!
    expect(output.textContent).toBe('old|override|bag|false')

    let overlay: Record<string, unknown> = { props: { label: 'later' } }
    const applyOverlay = _$compiledSpreadAttributes(host, () => overlay)
    spread = base
    apply()
    await flush()
    expect(output.textContent).toBe('later|property|host|undefined')

    overlay = {}
    applyOverlay()
    for (const next of [base, { ...base, props: null }, { ...base, props: false }]) {
      spread = next
      apply()
      await flush()
      expect(output.textContent).toBe('fallback|property|host|undefined')
      expect(host.getAttribute('props')).toBe('attribute')
    }

    spread = { ...base, props: bag }
    apply()
    await flush()
    expect(output.textContent).toBe('old|override|bag|false')
    host.props = {}
    await flush()
    expect(output.textContent).toBe('fallback|property|host|undefined')
    expect(host.shadowRoot!.querySelector('b')).toBe(output)
    expect(refs).toEqual([host])
  })

  it('updates destructured props on Custom Element without remounting', async () => {
    setReactiveScheduling('sync')

    let mountCount = 0
    let bump!: () => void

    const DestructuredCe = ({
      title = 'untitled',
      count = '0',
    }: {
      title?: string
      count?: string
    }) => {
      const local = ref(0)
      bump = () => {
        local.value += 1
      }
      onMounted(() => {
        mountCount += 1
      })
      return (
        <div>
          <span class="title">{title}</span>
          <span class="count">{count}</span>
          <span class="local">{local.value}</span>
        </div>
      )
    }

    const tag = uniqueTag('x-destructured')
    customElements.define(tag, useCustomElement(DestructuredCe))

    const el = document.createElement(tag) as HTMLElement & { props: Record<string, unknown> }
    el.setAttribute('title', 'hello')
    document.body.appendChild(el)
    await flush()

    bump()
    bump()
    await flush()

    const shadow = el.shadowRoot!
    expect(mountCount).toBe(1)
    expect(shadow.querySelector('.title')?.textContent).toBe('hello')
    expect(shadow.querySelector('.count')?.textContent).toBe('0')
    expect(shadow.querySelector('.local')?.textContent).toBe('2')

    el.setAttribute('count', '42')
    await flush()
    expect(mountCount).toBe(1)
    expect(shadow.querySelector('.count')?.textContent).toBe('42')
    expect(shadow.querySelector('.local')?.textContent).toBe('2')

    el.removeAttribute('title')
    await flush()
    expect(mountCount).toBe(1)
    expect(shadow.querySelector('.title')?.textContent).toBe('untitled')
    expect(shadow.querySelector('.local')?.textContent).toBe('2')
  })

  it('does not leak host context into an ordinary app mounted synchronously during Custom Element render', async () => {
    setReactiveScheduling('sync')

    const externalHostSeen: Array<HTMLElement | null> = []
    const externalShadowSeen: Array<ShadowRoot | null> = []

    const ExternalOrdinaryApp = () => {
      externalHostSeen.push(useHost())
      externalShadowSeen.push(useShadowRoot())
      return <p>external</p>
    }

    const externalContainer = document.createElement('div')
    document.body.appendChild(externalContainer)

    let ceHostSeen: HTMLElement | null = null
    const SyncMountCe = () => {
      ceHostSeen = useHost()
      const externalApp = useApp(ExternalOrdinaryApp)
      externalApp.mount(externalContainer)
      activeCleanups.push(() => externalApp.unmount())
      return <span>ce</span>
    }

    const tag = uniqueTag('x-sync-external')
    customElements.define(tag, useCustomElement(SyncMountCe))
    const el = document.createElement(tag)
    document.body.appendChild(el)
    await flush()

    expect(ceHostSeen).toBe(el)
    expect(externalHostSeen).toEqual([null])
    expect(externalShadowSeen).toEqual([null])
  })

  it('keeps reactive prop updates working under default frame scheduling without remounting', async () => {
    setReactiveScheduling('frame')

    let mountCount = 0
    let bumpLocal!: () => void

    const FrameCe = (props: { label?: string }) => {
      const local = ref(0)
      bumpLocal = () => {
        local.value += 1
      }
      onMounted(() => {
        mountCount += 1
      })
      return (
        <div>
          <span class="label">{props.label ?? 'none'}</span>
          <span class="local">{local.value}</span>
        </div>
      )
    }

    const tag = uniqueTag('x-frame-ce')
    customElements.define(tag, useCustomElement(FrameCe))
    const el = document.createElement(tag) as HTMLElement & { props: Record<string, unknown> }
    el.setAttribute('label', 'first')
    document.body.appendChild(el)
    await new Promise(resolve => setTimeout(resolve, 40))

    bumpLocal()
    el.setAttribute('label', 'second')
    await new Promise(resolve => setTimeout(resolve, 40))

    expect(mountCount).toBe(1)
    expect(el.shadowRoot!.querySelector('.label')?.textContent).toBe('second')
    expect(el.shadowRoot!.querySelector('.local')?.textContent).toBe('1')
  })
})
