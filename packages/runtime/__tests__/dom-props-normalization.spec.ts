// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  cleanupDOMPropLifecycle,
  normalizeDOMClassName,
  patchDOMProps,
  patchDOMStyle,
  setDOMClassName,
  setDOMStyle,
} from '../src/dom/props'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('DOM props normalization (BUG-DOM-03, BUG-DOM-05, BUG-DOM-06, BUG-DOM-12)', () => {
  it('maps onDoubleClick and onDoubleClickCapture to the native dblclick event and cleans them up', () => {
    const parent = document.createElement('div')
    const child = document.createElement('button')
    parent.appendChild(child)
    document.body.appendChild(parent)

    const order: string[] = []
    const onCapture = () => order.push('parent-capture')
    const onBubble = () => order.push('parent-bubble')
    const onChild = () => order.push('child')

    const prevParent = {
      onDoubleClickCapture: onCapture,
      onDoubleClick: onBubble,
    }
    patchDOMProps(parent, prevParent)
    patchDOMProps(child, { onDoubleClick: onChild })

    child.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(order).toEqual(['parent-capture', 'child', 'parent-bubble'])

    // Removing via patchDOMProps detaches both capture and bubble dblclick listeners
    order.length = 0
    patchDOMProps(parent, {}, prevParent)
    child.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(order).toEqual(['child'])

    // cleanupDOMPropLifecycle also detaches onDoubleClick
    order.length = 0
    cleanupDOMPropLifecycle(child, 'onDoubleClick', onChild)
    child.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(order).toEqual([])
  })

  it('preserves string "true"/"false" for aria-* and data-* boolean attributes and removes on null/undefined', () => {
    const el = document.createElement('button')

    patchDOMProps(el, {
      'aria-expanded': false,
      'aria-hidden': true,
      'aria-disabled': 'false',
      'data-active': false,
      'data-ready': true,
      'data-count': 0,
      hidden: false,
    })

    expect(el.getAttribute('aria-expanded')).toBe('false')
    expect(el.getAttribute('aria-hidden')).toBe('true')
    expect(el.getAttribute('aria-disabled')).toBe('false')
    expect(el.getAttribute('data-active')).toBe('false')
    expect(el.getAttribute('data-ready')).toBe('true')
    expect(el.getAttribute('data-count')).toBe('0')
    // Standard HTML boolean attributes still omit when false
    expect(el.hasAttribute('hidden')).toBe(false)

    // Updating to null / undefined removes aria-* and data-* attributes
    patchDOMProps(
      el,
      {
        'aria-expanded': null,
        'aria-hidden': undefined,
        'data-active': undefined,
        'data-ready': null,
      },
      {
        'aria-expanded': false,
        'aria-hidden': true,
        'data-active': false,
        'data-ready': true,
      },
    )
    expect(el.hasAttribute('aria-expanded')).toBe(false)
    expect(el.hasAttribute('aria-hidden')).toBe(false)
    expect(el.hasAttribute('data-active')).toBe(false)
    expect(el.hasAttribute('data-ready')).toBe(false)
  })

  it('normalizes string, object, array, and nested values for className, class, and SVG elements', () => {
    expect(normalizeDOMClassName('card')).toBe('card')
    expect(normalizeDOMClassName(null)).toBe('')
    expect(normalizeDOMClassName(false)).toBe('')
    expect(normalizeDOMClassName(true)).toBe('')
    expect(normalizeDOMClassName([0, Number.NaN, 'ok'])).toBe('ok')
    expect(normalizeDOMClassName({ active: true, off: false, primary: 1 })).toBe('active primary')
    expect(
      normalizeDOMClassName([
        'base',
        false,
        null,
        undefined,
        '',
        { active: true, hidden: false },
        ['nested', { deep: true }],
      ]),
    ).toBe('base active nested deep')

    const div = document.createElement('div')
    setDOMClassName(div, { active: true, off: false })
    expect(div.getAttribute('class')).toBe('active')

    setDOMClassName(div, ['btn', { 'btn-lg': true, disabled: false }])
    expect(div.getAttribute('class')).toBe('btn btn-lg')

    // patchDOMProps handles both className and class uniformly
    patchDOMProps(div, { className: { open: true, closed: false } })
    expect(div.getAttribute('class')).toBe('open')

    patchDOMProps(
      div,
      { class: ['panel', { visible: true, muted: false }] },
      { className: { open: true, closed: false } },
    )
    expect(div.getAttribute('class')).toBe('panel visible')

    patchDOMProps(div, { class: false }, { class: ['panel', { visible: true, muted: false }] })
    expect(div.hasAttribute('class')).toBe(false)

    // SVG elements also receive normalized class attribute
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    setDOMClassName(svg, ['icon', { spinning: true, paused: false }])
    expect(svg.getAttribute('class')).toBe('icon spinning')
  })

  it('clears style properties set to false/null/undefined and supports !important declarations', () => {
    const el = document.createElement('div')

    patchDOMProps(el, {
      style: {
        color: 'red',
        backgroundColor: 'blue',
        fontSize: '12px',
        '--tone': 'warm',
        'border-color': 'black',
      },
    })
    expect(el.style.color).toBe('red')
    expect(el.style.backgroundColor).toBe('blue')
    expect(el.style.fontSize).toBe('12px')
    expect(el.style.getPropertyValue('--tone')).toBe('warm')
    expect(el.style.getPropertyValue('border-color')).toBe('black')

    // false/null/undefined clear previous declarations, and !important sets priority properly
    const nextStyle = {
      color: 'green !important',
      backgroundColor: false,
      fontSize: '16px !IMPORTANT',
      '--tone': false,
      'border-color': null,
    }
    patchDOMProps(
      el,
      { style: nextStyle },
      {
        style: {
          color: 'red',
          backgroundColor: 'blue',
          fontSize: '12px',
          '--tone': 'warm',
          'border-color': 'black',
        },
      },
    )

    expect(el.style.backgroundColor).toBe('')
    expect(el.style.getPropertyValue('--tone')).toBe('')
    expect(el.style.getPropertyValue('border-color')).toBe('')
    expect(el.style.getPropertyValue('color')).toBe('green')
    expect(el.style.getPropertyPriority('color')).toBe('important')
    expect(el.style.getPropertyValue('font-size')).toBe('16px')
    expect(el.style.getPropertyPriority('font-size')).toBe('important')

    // Updating an !important property back to a normal value clears the important priority
    patchDOMStyle(el, nextStyle, {
      color: 'purple',
      fontSize: false,
    })
    expect(el.style.getPropertyValue('color')).toBe('purple')
    expect(el.style.getPropertyPriority('color')).toBe('')
    expect(el.style.getPropertyValue('font-size')).toBe('')
    expect(el.style.getPropertyPriority('font-size')).toBe('')

    // setDOMStyle also supports !important, preserves 0, and ignores false on initial set
    const fresh = document.createElement('div')
    setDOMStyle(fresh, {
      color: 'orange !important',
      '--accent': 'teal !important',
      opacity: 0,
      backgroundColor: false,
    })
    expect(fresh.style.getPropertyValue('color')).toBe('orange')
    expect(fresh.style.getPropertyPriority('color')).toBe('important')
    expect(fresh.style.getPropertyValue('--accent')).toBe('teal')
    expect(fresh.style.getPropertyPriority('--accent')).toBe('important')
    expect(fresh.style.opacity).toBe('0')
    expect(fresh.style.backgroundColor).toBe('')
  })

  it('still handles normal event props alongside onDoubleClick', () => {
    const el = document.createElement('button')
    const onDblClick = vi.fn()
    patchDOMProps(el, { onDblClick })
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(onDblClick).toHaveBeenCalledOnce()
  })
})
