import { moveBlockRange } from '../src/compiler-runtime/block'
import { describe, expect, it, vi } from 'vitest'
import {
  hydrateBlocks,
  renderAsyncBlocks,
  resumeElement,
  resumeTemplate,
  resolvePosition,
  templateChildren,
  place,
} from '../src/compiler-runtime/block-hydration'

const create = (tag: string) => document.createElement(tag)

describe('compiled block hydration', () => {
  it('claims identical async sites in reverse completion order after the parent has finished', async () => {
    const host = create('main')
    document.body.append(host)
    const buttons: Element[] = []
    try {
      vi.stubGlobal('__RUE_RECORD_BLOCKS__', true)
      for (let i = 0; i < 2; i++) {
        const boundary = resumeElement('async', create, 'div')
        host.append(boundary)
        renderAsyncBlocks(boundary, false, () => {
          const button = resumeElement('button', create, 'button')
          boundary.append(button)
          buttons.push(button)
        })
      }
      vi.unstubAllGlobals()
      const boundaries: Element[] = []
      hydrateBlocks(host, () => {
        boundaries.push(
          resumeElement('async', create, 'div'),
          resumeElement('async', create, 'div'),
        )
      })
      const observer = new MutationObserver(() => {})
      observer.observe(host, { childList: true, subtree: true })
      for (const i of [1, 0]) {
        await Promise.resolve()
        renderAsyncBlocks(boundaries[i], true, () => {
          const live = resumeElement('button', create, 'button')
          expect(live).toBe(buttons[i])
          const fragment = document.createDocumentFragment()
          place(fragment, live)
          place(boundaries[i], fragment)
          expect(live.isConnected).toBe(true)
        })
      }
      expect(observer.takeRecords()).toEqual([])
      observer.disconnect()
    } finally {
      vi.unstubAllGlobals()
      host.remove()
    }
  })
  it('keeps a resumed component end before its next sibling despite an earlier slot', () => {
    const host = create('main')
    host.innerHTML = '<!--slot--><div data-rb="alert"></div><div data-rb="alert.1"></div>'
    document.body.append(host)
    const sibling = host.lastChild!
    try {
      hydrateBlocks(host, () => {
        const slot = host.firstChild
        const fragment = document.createDocumentFragment()
        const start = document.createComment('rue:component')
        const end = document.createComment('/rue:component')
        fragment.append(start)
        const first = resumeElement('alert', create, 'div')
        place(fragment, first)
        fragment.append(end)
        place(host, fragment, slot)
        expect(start.nextSibling).toBe(first)
        expect(first.nextSibling).toBe(end)
        expect(end.nextSibling).toBe(sibling)
      })
    } finally {
      host.remove()
    }
  })

  it('stops an inclusive range at the staged position of a live endpoint', () => {
    const root = create('div')
    root.innerHTML = '<ul data-rb="list"></ul>'
    document.body.append(root)
    const list = root.firstChild!
    const staging = document.createDocumentFragment()
    const target = document.createDocumentFragment()
    const start = document.createComment('start')
    const after = document.createComment('outside')
    try {
      hydrateBlocks(root, () => {
        staging.append(start)
        place(staging, resumeElement('list', create, 'ul'))
        staging.append(after)
        moveBlockRange(start, list, target, null)
        expect(staging.firstChild).toBe(after)
        expect(resolvePosition(target.lastChild!)).toBe(list)
        expect(list.isConnected).toBe(true)
        place(root, target)
        expect(start.nextSibling).toBe(list)
      })
    } finally {
      root.remove()
    }
  })
  it('claims repeated sites in allocation order even when a transient row disappeared', () => {
    const root = create('div')
    vi.stubGlobal('__RUE_RECORD_BLOCKS__', true)
    try {
      resumeElement('row', create, 'button')
      const second = resumeElement('row', create, 'button')
      const third = resumeElement('row', create, 'button')
      root.append(third, second)
    } finally {
      vi.unstubAllGlobals()
    }
    const [third, second] = Array.from(root.children)
    const factory = vi.fn(create)
    hydrateBlocks(root, () => {
      expect(resumeElement('row', factory, 'button')).not.toBe(second)
      expect(resumeElement('row', factory, 'button')).toBe(second)
      expect(resumeElement('row', factory, 'button')).toBe(third)
    })
    expect(factory).toHaveBeenCalledTimes(1)
    expect(resumeElement('row', factory, 'button')).not.toBe(third)
  })
  it('restores compiler offsets and reuses static and nested controls', () => {
    const root = create('div')
    root.innerHTML =
      '<section data-rb="box"><button data-rb="nested">old</button><!--rue:text-hole:0--><input></section>'
    document.body.appendChild(root)
    const observer = new MutationObserver(() => {})
    observer.observe(root, { subtree: true, childList: true })
    const box = root.firstChild
    const button = root.querySelector('button')
    const input = root.querySelector('input')!
    input.value = 'typed'
    const template = document.createElement('template')
    template.innerHTML = '<section><!--rue:text-hole:0--><input></section>'
    hydrateBlocks(root, () => {
      const fragment = resumeTemplate('box', template.content)
      const section = resolvePosition(fragment.firstChild!)
      expect(section).toBe(box)
      expect(templateChildren(section)[1]).toBe(input)
      place(root, fragment)
      expect(section.isConnected).toBe(true)
      expect(button?.isConnected).toBe(true)
      expect(input.value).toBe('typed')
      expect(resumeElement('nested', create, 'button')).toBe(button)
    })
    expect(observer.takeRecords().flatMap(entry => [...entry.removedNodes])).toEqual([])
    observer.disconnect()
    root.remove()
  })
  it('keeps custom elements connected and focus intact through nested staging', () => {
    const disconnected = vi.fn()
    const tag = 'rue-hydration-probe'
    customElements.define(
      tag,
      class extends HTMLElement {
        disconnectedCallback() {
          disconnected()
        }
      },
    )
    const root = create('div')
    root.innerHTML =
      '<rue-hydration-probe data-rb="host"><input data-rb="input"></rue-hydration-probe>'
    document.body.append(root)
    const input = root.querySelector('input')!
    input.focus()
    input.value = 'abcdef'
    input.setSelectionRange(1, 4)
    try {
      hydrateBlocks(root, () => {
        const outer = document.createDocumentFragment()
        const inner = document.createDocumentFragment()
        const el = resumeElement('host', create, tag)
        place(el, resumeElement('input', create, 'input'))
        place(inner, el)
        expect(root.firstChild).toBe(el)
        place(outer, inner)
        expect(input.isConnected).toBe(true)
        place(root, outer)
      })
      expect(disconnected).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(input)
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4])
      expect(root.childNodes).toHaveLength(1)
    } finally {
      root.remove()
    }
  })
  it('repairs a mismatched site without claiming a sibling or leaking a failed session', () => {
    const root = create('div')
    root.innerHTML = '<span data-rb="a"></span><input data-rb="b">'
    const sibling = root.lastChild
    expect(() =>
      hydrateBlocks(root, () => {
        expect(resumeElement('a', create, 'button').localName).toBe('button')
        expect(resumeElement('b', create, 'input')).toBe(sibling)
        throw Error('abort')
      }),
    ).toThrow('abort')
    expect(resumeElement('b', create, 'input')).not.toBe(sibling)
  })
})
