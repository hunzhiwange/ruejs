// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { compileNodePlan } from './node-plan-test-utils'
import { mountCompiledFixture } from './compiled-component-test-utils'
import {
  _$compiledDelegateEvent,
  _$compiledDelegateEventOwnerless,
} from '../src/compiler-runtime/compact-events'

const disposers: Array<() => void> = []

const trackDispose = (dispose: () => void) => {
  disposers.push(dispose)
  return dispose
}

const mount = (source: string) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const mounted = mountCompiledFixture(source, { host })
  disposers.push(mounted.dispose)
  return mounted
}

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) {
    try {
      dispose()
    } catch {
      // ignore
    }
  }
  document.body.innerHTML = ''
})

describe('delegated event order and currentTarget', () => {
  it.each([
    ['E09', false, false],
    ['E10', true, false],
    ['E12', false, true],
    ['E13', true, true],
  ] as const)('%s keeps JSX ahead of a later native listener', async (_, delay, stop) => {
    const mounted = mount(`
      export const log = [];
      export const View = () => <button onClick={() => log.push('jsx')}>press</button>;
    `)
    expect(mounted.code).toContain('_$compiledDelegateEvent')
    const button = mounted.host.querySelector('button')!
    const log = mounted.exports.log as string[]
    if (delay) await Promise.resolve()
    button.addEventListener('click', event => {
      log.push('native')
      if (stop) event.stopImmediatePropagation()
    })
    mounted.host.addEventListener('click', () => log.push('host'))
    await mounted.flush()
    button.click()
    expect(log).toEqual(stop ? ['jsx', 'native'] : ['jsx', 'native', 'host'])
  })

  it.each([
    ['E11', false],
    ['E14', true],
  ] as const)('%s preserves listener order on a hydrated button', async (_, stop) => {
    const source = `
      export const log = [];
      export const View = () => <button onClick={() => log.push('jsx')}>press</button>;
    `
    const server = compileNodePlan(source, 'server')
    const client = compileNodePlan(source, 'hydrate')
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View)
    const button = host.querySelector('button')!
    const root = client.hydrateRoot(host, client.View)
    try {
      await root.ready
      expect(host.querySelector('button')).toBe(button)
      button.addEventListener('click', event => {
        client.log.push('native')
        if (stop) event.stopImmediatePropagation()
      })
      button.click()
      expect(client.log).toEqual(['jsx', 'native'])
    } finally {
      root.unmount()
    }
    button.click()
    expect(client.log).toEqual(['jsx', 'native', 'native'])
  })

  it('keeps an earlier native listener first even when the button is the root', () => {
    const button = document.createElement('button')
    const log: string[] = []
    button.addEventListener('click', () => log.push('native'))
    trackDispose(_$compiledDelegateEvent(button, button, 'click', () => () => log.push('jsx')))
    button.click()
    expect(log).toEqual(['native', 'jsx'])
  })

  it('keeps ownerless handlers ordered and scoped to the row host', () => {
    const host = document.createElement('div')
    const button = document.createElement('button')
    const log: string[] = []
    _$compiledDelegateEventOwnerless(host, button, 'click', () => () => log.push('row'))
    button.addEventListener('click', () => log.push('native'))
    host.append(button)
    button.click()
    button.remove()
    button.click()
    host.append(button)
    button.click()
    expect(log).toEqual(['row', 'native', 'native', 'row', 'native'])
  })

  it('runs delegated child handler before ancestor native bubbling handler and survives ancestor stopPropagation', () => {
    const mounted = mount(`
      export const log = [];
      export const View = () => <div class="parent" onClick={e => { log.push('parent'); e.stopPropagation() }}>
        <button onClick={() => log.push('child')}>x</button>
      </div>;
    `)
    const log = mounted.exports.log as string[]
    mounted.host.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['child', 'parent'])
  })

  it('stops propagation from a delegated child handler before ancestor native and delegated handlers', () => {
    const host = document.createElement('div')
    const parent = document.createElement('div')
    const button = document.createElement('button')
    parent.appendChild(button)
    host.appendChild(parent)
    document.body.appendChild(host)

    const log: string[] = []
    parent.addEventListener('click', () => log.push('parent-native'))
    trackDispose(_$compiledDelegateEvent(host, host, 'click', () => () => log.push('host')))
    trackDispose(
      _$compiledDelegateEvent(host, button, 'click', () => event => {
        log.push('child')
        event.stopPropagation()
      }),
    )

    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['child'])
  })

  it('runs native child bubbling handler before delegated parent handler and respects child stopPropagation', () => {
    const mounted = mount(`
      export const log = [];
      export const View = () => <div class="parent" onClick={() => log.push('parent')}>
        <button onClick={e => { log.push('child'); e.stopPropagation() }}>x</button>
      </div>;
    `)
    const log = mounted.exports.log as string[]
    mounted.host.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['child'])
  })

  it('respects ancestor native capture listeners and their stopPropagation before delegated handlers', () => {
    const host = document.createElement('div')
    const parent = document.createElement('div')
    const button = document.createElement('button')
    parent.appendChild(button)
    host.appendChild(parent)
    document.body.appendChild(host)

    const log: string[] = []
    let blockInCapture = false
    parent.addEventListener(
      'click',
      event => {
        log.push('parent-capture')
        if (blockInCapture) event.stopPropagation()
      },
      true,
    )
    trackDispose(_$compiledDelegateEvent(host, button, 'click', () => () => log.push('child')))

    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['parent-capture', 'child'])

    log.length = 0
    blockInCapture = true
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['parent-capture'])
  })

  it('sets event.currentTarget to the bound element across nested delegated handlers', () => {
    const host = document.createElement('div')
    const section = document.createElement('section')
    const button = document.createElement('button')
    button.dataset.id = '42'
    const span = document.createElement('span')
    span.textContent = 'click'
    button.appendChild(span)
    section.appendChild(button)
    host.appendChild(section)
    document.body.appendChild(host)

    const seen: Array<{
      label: string
      currentTarget: EventTarget | null
      target: EventTarget | null
    }> = []
    trackDispose(
      _$compiledDelegateEvent(host, button, 'click', () => event => {
        seen.push({ label: 'button', currentTarget: event.currentTarget, target: event.target })
      }),
    )
    trackDispose(
      _$compiledDelegateEvent(host, section, 'click', () => event => {
        seen.push({ label: 'section', currentTarget: event.currentTarget, target: event.target })
      }),
    )
    trackDispose(
      _$compiledDelegateEvent(host, host, 'click', () => event => {
        seen.push({ label: 'host', currentTarget: event.currentTarget, target: event.target })
      }),
    )

    span.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(seen).toEqual([
      { label: 'button', currentTarget: button, target: span },
      { label: 'section', currentTarget: section, target: span },
      { label: 'host', currentTarget: host, target: span },
    ])
  })

  it('preserves exact bubbling order and currentTarget across interleaved native and delegated listeners', () => {
    const host = document.createElement('div')
    const outer = document.createElement('div')
    const mid = document.createElement('div')
    const inner = document.createElement('div')
    const leaf = document.createElement('button')
    inner.appendChild(leaf)
    mid.appendChild(inner)
    outer.appendChild(mid)
    host.appendChild(outer)
    document.body.appendChild(host)

    const log: Array<[string, EventTarget | null]> = []
    trackDispose(
      _$compiledDelegateEvent(host, host, 'click', () => e => log.push(['host', e.currentTarget])),
    )
    outer.addEventListener('click', e => log.push(['outer', e.currentTarget]))
    trackDispose(
      _$compiledDelegateEvent(host, mid, 'click', () => e => log.push(['mid', e.currentTarget])),
    )
    inner.addEventListener('click', e => log.push(['inner', e.currentTarget]))
    trackDispose(
      _$compiledDelegateEvent(host, leaf, 'click', () => e => log.push(['leaf', e.currentTarget])),
    )

    leaf.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual([
      ['leaf', leaf],
      ['inner', inner],
      ['mid', mid],
      ['outer', outer],
      ['host', host],
    ])
  })

  it('fires delegated handler on the root itself exactly once on direct and bubbled clicks', () => {
    const host = document.createElement('div')
    const child = document.createElement('button')
    host.appendChild(child)
    document.body.appendChild(host)

    const seen: Array<[EventTarget | null, EventTarget | null]> = []
    trackDispose(
      _$compiledDelegateEvent(host, host, 'click', () => event => {
        seen.push([event.target, event.currentTarget])
      }),
    )

    // Direct click before any child click
    host.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    // Child click bubbling to the host
    child.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    // Direct click after child click must still fire exactly once
    host.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(seen).toEqual([
      [host, host],
      [child, host],
      [host, host],
    ])
  })

  it('handles non-bubbling events only on the target and ignores detached targets even with reused events', () => {
    const host = document.createElement('div')
    const parent = document.createElement('div')
    const button = document.createElement('button')
    parent.appendChild(button)
    host.appendChild(parent)
    document.body.appendChild(host)

    const log: string[] = []
    trackDispose(_$compiledDelegateEvent(host, parent, 'click', () => () => log.push('parent')))
    trackDispose(_$compiledDelegateEvent(host, button, 'click', () => () => log.push('button')))

    button.dispatchEvent(new MouseEvent('click', { bubbles: false }))
    expect(log).toEqual(['button'])

    log.length = 0
    const reused = new MouseEvent('click', { bubbles: true })
    button.dispatchEvent(reused)
    expect(log).toEqual(['button', 'parent'])

    log.length = 0
    button.remove()
    button.dispatchEvent(reused)
    expect(log).toEqual([])
  })

  it('respects stopImmediatePropagation and cleans up target dispatchers across dispose/re-register', () => {
    const host = document.createElement('div')
    const parent = document.createElement('div')
    const button = document.createElement('button')
    parent.appendChild(button)
    host.appendChild(parent)
    document.body.appendChild(host)

    const log: string[] = []
    parent.addEventListener('click', () => log.push('parent'))
    const dispose = _$compiledDelegateEvent(host, button, 'click', () => event => {
      log.push('delegated-1')
      event.stopImmediatePropagation()
    })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['delegated-1'])

    dispose()
    log.length = 0
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['parent'])

    trackDispose(
      _$compiledDelegateEvent(host, button, 'click', () => () => log.push('delegated-2')),
    )
    log.length = 0
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(log).toEqual(['delegated-2', 'parent'])
  })
})
