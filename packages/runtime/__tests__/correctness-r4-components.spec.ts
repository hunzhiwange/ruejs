// @vitest-environment jsdom
import { compileNodePlan } from './node-plan-test-utils'
import { useCustomElement } from '../src/custom-elements'
import { evaluateComponent } from './compiled-component-test-utils'
import { nextTick } from '../src/runtime-core/reactive.browser'
import { expect, it } from 'vitest'
import { _$compiledSpreadAttributes } from '../src/compiled-dom-bindings'
import { createOwner, disposeOwner, runWithOwner } from '../src/runtime-core/compiled'

it.each([true, false])('releases a spread ref once on disposal (cleanup=%s)', cleanup => {
  const input = document.createElement('input')
  const owner = createOwner()
  const calls: Array<Element | null | 'release'> = []
  const record = (node: Element | null) => {
    calls.push(node)
  }
  const ref = cleanup
    ? (node: Element | null) => {
        record(node)
        return () => {
          calls.push('release')
        }
      }
    : record
  runWithOwner(owner, () => _$compiledSpreadAttributes(input, () => ({ ref })))
  expect(calls).toEqual([input])
  disposeOwner(owner)
  disposeOwner(owner)
  expect(calls).toEqual([input, cleanup ? 'release' : null])
})

it('observes label and spread class changes after upgrading a connected host', async () => {
  const tag = 'r4-connected-host'
  const host = Object.assign(document.createElement(tag), { props: { enabled: false } })
  host.setAttribute('label', 'before')
  const owner = createOwner()
  let name = 'first'
  const apply = runWithOwner(owner, () => _$compiledSpreadAttributes(host, () => ({ class: name })))
  const {
    exports: { View },
  } = evaluateComponent(`
    export const View = p => <b>{p.label}|{p.enabled === false ? 'false boolean' : 'other'}</b>
  `)
  document.body.append(host)
  try {
    customElements.define(tag, useCustomElement(View))
    await nextTick()
    const output = host.shadowRoot!.querySelector('b')!
    expect(output.textContent).toBe('before|false boolean')
    expect(host.getAttribute('class')).toBe('first')
    host.setAttribute('label', 'after')
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await nextTick()
    expect(host.shadowRoot!.querySelector('b')).toBe(output)
    expect(output.textContent).toBe('after|false boolean')
    name = 'second'
    apply!()
    expect(host.getAttribute('class')).toBe('second')
  } finally {
    disposeOwner(owner)
    host.remove()
    await nextTick()
  }
})

it('keeps nested hydrated Suspense independent when suspensible is omitted', async () => {
  const source = `
    import { Suspense } from '@rue-js/rue'
    export const pending = []
    export let release
    const Child = async () => {
      if (isClient) await new Promise(resolve => release = resolve)
      return <b>ready</b>
    }
    export const View = () => <Suspense onPending={() => pending.push('outer')}>
      <div><Suspense onPending={() => pending.push('inner')}><Child/></Suspense></div>
    </Suspense>
  `
  const server = compileNodePlan(source.replace('isClient', 'false'), 'server')
  const client = compileNodePlan(source.replace('isClient', 'true'), 'hydrate')
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View)
  const root = client.hydrateRoot(host, client.View)
  try {
    expect(client.pending).toEqual(['inner'])
    client.release()
    await root.ready
    expect(client.pending).toEqual(['inner'])
  } finally {
    root.unmount()
  }
})
