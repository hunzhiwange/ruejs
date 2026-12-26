// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it('updates collapsed parent client boundary without throwing missing boundary for unmounted nested child and mounts latest child frame when reopened', async () => {
  const collapsibleSource = `import { signal } from '@rue-js/rue'
export const Collapsible = props => {
  const open = signal(true)
  return (
    <section data-collapsible>
      <input data-editor />
      <button data-toggle onClick={() => open.set(!open.get())}>
        {props.title}:{open.get() ? 'open' : 'closed'}
      </button>
      {open.get() ? <div data-panel>{props.children}</div> : null}
    </section>
  )
}`
  const counterSource = `import { signal } from '@rue-js/rue'
export const ClientCounter = props => {
  const count = signal(0)
  return (
    <button data-counter onClick={() => count.set(count.get() + 1)}>
      {props.label}:{count.get()}
    </button>
  )
}`
  const modules = {
    './collapsible.js': collapsibleSource,
    './counter.js': counterSource,
  }
  const server = compileNodePlan(
    `import { createClientReference } from '@rue-js/rsc/core/rsc'
const Collapsible = createClientReference(null, 'collapsible', 'Collapsible')
const ClientCounter = createClientReference(null, 'counter', 'ClientCounter')
export { Collapsible as ServerCollapsible } from './collapsible.js'
export { ClientCounter as ServerCounter } from './counter.js'
export { renderServerFrame } from '@rue-js/runtime/internal/ssr'
export const View = props => (
  <main>
    <Collapsible title={props.title}>
      <p data-slot-text>{props.note}</p>
      <ClientCounter label={props.counterLabel} />
    </Collapsible>
  </main>
)`,
    'server',
    false,
    modules,
  )
  const browser = compileNodePlan(
    `export { Collapsible } from './collapsible.js'
export { ClientCounter } from './counter.js'
export { hydrateServerFrame } from '@rue-js/runtime/internal/hydrate'`,
    'hydrate',
    false,
    modules,
  )

  const serverResolve = (key: string) =>
    key === 'collapsible' ? server.ServerCollapsible : server.ServerCounter
  const browserResolve = (key: string) =>
    key === 'collapsible' ? browser.Collapsible : browser.ClientCounter

  const frame1 = await server.renderServerFrame(server.View, {
    props: { title: 'Panel v1', note: 'Server note v1', counterLabel: 'Hits v1' },
    resolve: serverResolve,
  })
  const container = document.createElement('div')
  container.innerHTML = frame1.html
  document.body.append(container)

  const root = await browser.hydrateServerFrame(container, frame1, browserResolve)
  try {
    const section = container.querySelector('[data-collapsible]')!
    const toggle = container.querySelector<HTMLButtonElement>('[data-toggle]')!
    const initialCounter = container.querySelector<HTMLButtonElement>('[data-counter]')!
    expect(toggle.textContent).toBe('Panel v1:open')
    expect(container.querySelector('[data-slot-text]')?.textContent).toBe('Server note v1')
    expect(initialCounter.textContent).toBe('Hits v1:0')

    initialCounter.click()
    await expect.poll(() => initialCounter.textContent).toBe('Hits v1:1')

    // Collapse parent so nested child client boundary is unmounted on the client.
    toggle.click()
    await expect.poll(() => toggle.textContent).toBe('Panel v1:closed')
    expect(container.querySelector('[data-panel]')).toBeNull()
    expect(container.querySelector('[data-counter]')).toBeNull()

    // Server frame updates both parent props and the hidden child slot frame.
    const frame2 = await server.renderServerFrame(server.View, {
      props: { title: 'Panel v2', note: 'Server note v2', counterLabel: 'Hits v2' },
      resolve: serverResolve,
    })
    toggle.focus()
    await root.update(frame2)
    expect(document.activeElement).toBe(toggle)

    expect(container.querySelector('[data-collapsible]')).toBe(section)
    expect(container.querySelector('[data-toggle]')).toBe(toggle)
    expect(toggle.textContent).toBe('Panel v2:closed')
    expect(container.querySelector('[data-panel]')).toBeNull()

    // Reopen parent: child should mount using the latest frame2 HTML and props.
    toggle.click()
    await expect.poll(() => toggle.textContent).toBe('Panel v2:open')
    await expect
      .poll(() => container.querySelector('[data-slot-text]')?.textContent)
      .toBe('Server note v2')
    await expect
      .poll(() => container.querySelector('[data-counter]')?.textContent)
      .toBe('Hits v2:0')

    const reopenedCounter = container.querySelector<HTMLButtonElement>('[data-counter]')!
    reopenedCounter.click()
    await expect.poll(() => reopenedCounter.textContent).toBe('Hits v2:1')

    // Subsequent update while open preserves the reopened child's live state and DOM.
    const frame3 = await server.renderServerFrame(server.View, {
      props: { title: 'Panel v3', note: 'Server note v3', counterLabel: 'Hits v3' },
      resolve: serverResolve,
    })
    const editor = section.querySelector<HTMLInputElement>('[data-editor]')!
    editor.value = 'edited locally'
    editor.focus()
    editor.setSelectionRange(2, 7, 'backward')
    await root.update(frame3)
    expect(section.querySelector('[data-editor]')).toBe(editor)
    expect(document.activeElement).toBe(editor)
    expect([editor.selectionStart, editor.selectionEnd, editor.selectionDirection]).toEqual([
      2,
      7,
      'backward',
    ])
    expect(container.querySelector('[data-counter]')).toBe(reopenedCounter)
    expect(reopenedCounter.textContent).toBe('Hits v3:1')
    expect(container.querySelector('[data-slot-text]')?.textContent).toBe('Server note v3')
  } finally {
    root.unmount()
    container.remove()
  }
})

it('keeps live focus on failure and respects focus changes while a sibling boundary is pending', async () => {
  const counterSource = `import { signal } from '@rue-js/rue'
export const ClientCounter = props => {
  const count = signal(0)
  return (
    <button data-counter onClick={() => count.set(count.get() + 1)}>
      {props.label}:{count.get()}
    </button>
  )
}`
  const extraSource = `export const ExtraPanel = props => <aside data-extra>{props.text}</aside>`
  const brokenSource = `export const BrokenPanel = () => { throw new Error('broken client mount') }`
  const modules = {
    './counter.js': counterSource,
    './extra.js': extraSource,
    './broken.js': brokenSource,
  }
  const server = compileNodePlan(
    `import { createClientReference } from '@rue-js/rsc/core/rsc'
const ClientCounter = createClientReference(null, 'counter', 'ClientCounter')
const ExtraPanel = createClientReference(null, 'extra', 'ExtraPanel')
export { ClientCounter as ServerCounter } from './counter.js'
export { ExtraPanel as ServerExtra } from './extra.js'
export { renderServerFrame } from '@rue-js/runtime/internal/ssr'
export const View = props => (
  <main>
    <ClientCounter label={props.label} />
    {props.showExtra ? <ExtraPanel text={props.extraText} /> : null}
  </main>
)`,
    'server',
    false,
    modules,
  )
  const browser = compileNodePlan(
    `export { ClientCounter } from './counter.js'
export { ExtraPanel } from './extra.js'
export { BrokenPanel } from './broken.js'
export { hydrateServerFrame } from '@rue-js/runtime/internal/hydrate'`,
    'hydrate',
    false,
    modules,
  )

  const serverResolve = (key: string) =>
    key === 'counter' ? server.ServerCounter : server.ServerExtra

  const frame1 = await server.renderServerFrame(server.View, {
    props: { label: 'Count', showExtra: false },
    resolve: serverResolve,
  })
  const container = document.createElement('div')
  container.innerHTML = frame1.html
  document.body.append(container)

  let mode: 'reject-resolve' | 'broken-mount' | 'ok' = 'ok'
  let waitForExtra: Promise<void> | undefined
  let resolvingExtra: (() => void) | undefined
  const root = await browser.hydrateServerFrame(container, frame1, async (key: string) => {
    if (key === 'counter') return browser.ClientCounter
    if (mode === 'reject-resolve') throw new Error('failed to resolve extra client chunk')
    if (mode === 'broken-mount') return browser.BrokenPanel
    resolvingExtra?.()
    await waitForExtra
    return browser.ExtraPanel
  })
  try {
    const button = container.querySelector<HTMLButtonElement>('[data-counter]')!
    button.click()
    await expect.poll(() => button.textContent).toBe('Count:1')

    const frame2 = await server.renderServerFrame(server.View, {
      props: { label: 'Count', showExtra: true, extraText: 'hello' },
      resolve: serverResolve,
    })

    // Case 1: resolve() rejects for the new client boundary.
    button.focus()
    mode = 'reject-resolve'
    await expect(root.update(frame2)).rejects.toThrow('failed to resolve extra client chunk')
    expect(container.querySelector('[data-counter]')).toBe(button)
    expect(button.textContent).toBe('Count:1')
    expect(document.activeElement).toBe(button)

    // Case 2: new sibling client boundary throws during mount after earlier live boundary was moved.
    mode = 'broken-mount'
    await expect(root.update(frame2)).rejects.toThrow('broken client mount')
    expect(container.querySelector('[data-counter]')).toBe(button)
    expect(button.textContent).toBe('Count:1')
    expect(document.activeElement).toBe(button)

    // Live button remains mounted and interactive after failed updates.
    button.click()
    await expect.poll(() => button.textContent).toBe('Count:2')

    mode = 'ok'
    let release!: () => void
    waitForExtra = new Promise<void>(resolve => {
      release = resolve
    })
    const started = new Promise<void>(resolve => {
      resolvingExtra = resolve
    })
    const outside = document.createElement('button')
    document.body.append(outside)
    try {
      const pending = root.update(frame2)
      await started
      outside.focus()
      release()
      await pending
      expect(container.querySelector('[data-counter]')).toBe(button)
      expect(container.querySelector('[data-extra]')?.textContent).toBe('hello')
      expect(document.activeElement).toBe(outside)

      const extra = container.querySelector<HTMLElement>('[data-extra]')!
      extra.tabIndex = 0
      extra.focus()
      expect(document.activeElement).toBe(extra)
      const focus = vi.spyOn(extra, 'focus')
      await root.update(frame1)
      expect(extra.isConnected).toBe(false)
      expect(focus).not.toHaveBeenCalled()
    } finally {
      outside.remove()
    }
  } finally {
    root.unmount()
    container.remove()
  }
})
