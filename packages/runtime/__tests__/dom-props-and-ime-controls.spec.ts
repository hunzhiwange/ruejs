// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'

import {
  cleanupDOMPropLifecycle,
  patchDOMProp,
  patchDOMProps,
  setDOMProperty,
  setDOMValue,
} from '../src/dom/props'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('DOM props null/enumerated safety, Capture events, and IME controlled sync', () => {
  it('handles contentEditable false, nullable numeric DOM props and enumerated boolean attributes safely', () => {
    // 1. contentEditable with spec-compliant setter (throws SyntaxError on empty string)
    const editableHost = document.createElement('div')
    let rawEditable = 'inherit'
    Object.defineProperty(editableHost, 'contentEditable', {
      configurable: true,
      get: () => rawEditable,
      set: (next: string) => {
        if (
          next !== 'true' &&
          next !== 'false' &&
          next !== 'plaintext-only' &&
          next !== 'inherit'
        ) {
          throw new DOMException(
            `The value provided ('${next}') is not one of 'true', 'false', 'plaintext-only', or 'inherit'.`,
            'SyntaxError',
          )
        }
        rawEditable = next
        if (next === 'inherit') editableHost.removeAttribute('contenteditable')
        else editableHost.setAttribute('contenteditable', next)
      },
    })

    expect(() => patchDOMProp(editableHost, 'contentEditable', false, undefined)).not.toThrow()
    expect(editableHost.contentEditable).toBe('false')
    expect(editableHost.getAttribute('contenteditable')).toBe('false')

    patchDOMProp(editableHost, 'contentEditable', true, false)
    expect(editableHost.contentEditable).toBe('true')
    expect(editableHost.getAttribute('contenteditable')).toBe('true')

    patchDOMProp(editableHost, 'contentEditable', undefined, true)
    expect(editableHost.contentEditable).toBe('inherit')
    expect(editableHost.getAttribute('contenteditable')).toBeNull()

    expect(() => setDOMProperty(editableHost, 'contentEditable', false)).not.toThrow()
    expect(editableHost.contentEditable).toBe('false')
    expect(editableHost.getAttribute('contenteditable')).toBe('false')

    // Standard JSDOM div without contentEditable IDL property
    const plainDiv = document.createElement('div')
    patchDOMProp(plainDiv, 'contentEditable', false, undefined)
    expect(plainDiv.getAttribute('contenteditable')).toBe('false')
    patchDOMProp(plainDiv, 'contentEditable', null, false)
    expect(plainDiv.getAttribute('contenteditable')).toBeNull()

    // 2. Nullable numeric DOM props: size, maxLength, colSpan, start
    const input = document.createElement('input')
    patchDOMProps(input, { size: 12, maxLength: 8 })
    expect(input.size).toBe(12)
    expect(input.maxLength).toBe(8)

    expect(() =>
      patchDOMProps(input, { size: undefined, maxLength: undefined }, { size: 12, maxLength: 8 }),
    ).not.toThrow()
    expect(input.getAttribute('size')).toBeNull()
    expect(input.size).toBe(20)
    expect(input.getAttribute('maxlength')).toBeNull()
    expect(input.maxLength).toBe(-1)

    input.size = 15
    input.maxLength = 6
    expect(() => setDOMProperty(input, 'size', null)).not.toThrow()
    expect(() => setDOMProperty(input, 'maxLength', undefined)).not.toThrow()
    expect(input.size).toBe(20)
    expect(input.maxLength).toBe(-1)

    const cell = document.createElement('td')
    patchDOMProps(cell, { colSpan: 3 })
    expect(cell.colSpan).toBe(3)
    patchDOMProps(cell, { colSpan: undefined }, { colSpan: 3 })
    expect(cell.getAttribute('colspan')).toBeNull()
    expect(cell.colSpan).toBe(1)

    const list = document.createElement('ol')
    patchDOMProps(list, { start: 5 })
    expect(list.start).toBe(5)
    patchDOMProps(list, { start: undefined }, { start: 5 })
    expect(list.getAttribute('start')).toBeNull()
    expect(list.start).toBe(1)

    // 3. Enumerated boolean attributes: draggable & spellcheck
    const img = document.createElement('img')
    patchDOMProps(img, { draggable: false })
    expect(img.getAttribute('draggable')).toBe('false')
    expect(img.draggable).toBe(false)

    patchDOMProps(img, { draggable: true }, { draggable: false })
    expect(img.getAttribute('draggable')).toBe('true')
    expect(img.draggable).toBe(true)

    patchDOMProps(img, { draggable: undefined }, { draggable: true })
    expect(img.getAttribute('draggable')).toBeNull()
    expect(img.draggable).toBe(true)

    const textarea = document.createElement('textarea')
    patchDOMProps(textarea, { spellcheck: false })
    expect(textarea.getAttribute('spellcheck')).toBe('false')

    patchDOMProps(textarea, { spellcheck: true }, { spellcheck: false })
    expect(textarea.getAttribute('spellcheck')).toBe('true')

    patchDOMProps(textarea, { spellcheck: undefined }, { spellcheck: true })
    expect(textarea.getAttribute('spellcheck')).toBeNull()

    patchDOMProps(textarea, { spellCheck: false })
    expect(textarea.getAttribute('spellcheck')).toBe('false')
  })

  it('registers and cleans up Capture suffix event listeners in patchDOMProps', () => {
    const section = document.createElement('section')
    const button = document.createElement('button')
    const input = document.createElement('input')
    section.append(button, input)
    document.body.appendChild(section)

    const order: string[] = []
    const onParentClickCapture = () => order.push('parent-capture')
    const onParentClickBubble = () => order.push('parent-bubble')
    const onButtonClick = () => order.push('button-target')

    const prevParentProps = {
      onClickCapture: onParentClickCapture,
      onClick: onParentClickBubble,
    }
    patchDOMProps(section, prevParentProps)
    patchDOMProps(button, { onClick: onButtonClick })

    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(order).toEqual(['parent-capture', 'button-target', 'parent-bubble'])

    // Remove onClickCapture via patchDOMProps
    order.length = 0
    patchDOMProps(section, { onClick: onParentClickBubble }, prevParentProps)
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(order).toEqual(['button-target', 'parent-bubble'])

    // onFocusCapture observes non-bubbling native focus in capture phase and cleans up via cleanupDOMPropLifecycle
    const focusLog: string[] = []
    const onFocusCapture = () => focusLog.push('focus-capture')
    patchDOMProps(section, { onFocusCapture })
    input.dispatchEvent(new FocusEvent('focus', { bubbles: false }))
    expect(focusLog).toEqual(['focus-capture'])

    cleanupDOMPropLifecycle(section, 'onFocusCapture', onFocusCapture)
    input.dispatchEvent(new FocusEvent('focus', { bubbles: false }))
    expect(focusLog).toEqual(['focus-capture'])

    // 3-arg DOMEventOperations still preserves capture phase
    const threeArgOrder: string[] = []
    const host = document.createElement('div')
    const inner = document.createElement('button')
    host.appendChild(inner)
    document.body.appendChild(host)
    const threeArgOps = {
      addEventListener: (el: Element, event: string, listener: EventListener) =>
        el.addEventListener(event, listener),
      removeEventListener: (el: Element, event: string, listener: EventListener) =>
        el.removeEventListener(event, listener),
    }
    const hostCapture = () => threeArgOrder.push('host-capture')
    patchDOMProps(host, { onClickCapture: hostCapture }, undefined, threeArgOps)
    patchDOMProps(inner, { onClick: () => threeArgOrder.push('inner') }, undefined, threeArgOps)
    inner.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(threeArgOrder).toEqual(['host-capture', 'inner'])

    threeArgOrder.length = 0
    patchDOMProps(host, {}, { onClickCapture: hostCapture }, threeArgOps)
    inner.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(threeArgOrder).toEqual(['inner'])
  })

  it('reconciles controlled input DOM value on compositionend when input was filtered during IME composition', async () => {
    // 1. Controlled <input> rejecting non-digit IME input
    const input = document.createElement('input')
    input.type = 'text'
    document.body.appendChild(input)

    let state = '123'
    setDOMValue(input, state)
    expect(input.value).toBe('123')

    input.addEventListener('input', event => {
      const target = event.target as HTMLInputElement
      const next = target.value.replace(/\D+/g, '')
      if (next !== state) {
        state = next
        setDOMValue(input, state)
      }
    })

    input.focus()
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    input.value = '123你好'
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: '你好' }))
    // Must not clobber active composition
    expect(input.value).toBe('123你好')

    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你好' }))
    await Promise.resolve()
    expect(input.value).toBe('123')

    // 2. Controlled value updated programmatically while composing syncs after compositionend
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    input.value = '123拼音'
    state = '999'
    setDOMValue(input, state)
    expect(input.value).toBe('123拼音')

    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '拼音' }))
    await Promise.resolve()
    expect(input.value).toBe('999')

    // 3. Accepted IME commit (trailing input updates controlled state) keeps committed value
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    input.value = '999456'
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '456' }))
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: '456' }))
    await Promise.resolve()
    expect(state).toBe('999456')
    expect(input.value).toBe('999456')

    // 4. Controlled <textarea> rejecting non-digit IME input
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)

    let note = '42'
    setDOMValue(textarea, note)
    textarea.addEventListener('input', event => {
      const target = event.target as HTMLTextAreaElement
      const next = target.value.replace(/\D+/g, '')
      if (next !== note) {
        note = next
        setDOMValue(textarea, note)
      }
    })

    textarea.focus()
    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    textarea.value = '42中文'
    textarea.dispatchEvent(new InputEvent('input', { bubbles: true, data: '中文' }))
    expect(textarea.value).toBe('42中文')

    textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' }))
    await Promise.resolve()
    expect(textarea.value).toBe('42')
  })
})
