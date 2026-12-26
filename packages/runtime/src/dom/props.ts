import { isClaiming } from '../compiler-runtime/block-position'
import { CUSTOM_ELEMENT_SYNC_PROPS_KEY } from '../custom-elements.shared'
import {
  setFormControlProperty,
  setFormControlValue,
  syncFormControlAfterMutation,
} from '../compiler-runtime/form-controls'
import { installFormControlMutationSync } from '../compiler-runtime/dom.browser'

export type DOMProps = Record<string, unknown> | null | undefined

export type DOMEventOperations = {
  addEventListener?: (
    element: Element,
    event: string,
    listener: EventListener,
    options?: boolean | AddEventListenerOptions,
  ) => void
  removeEventListener?: (
    element: Element,
    event: string,
    listener: EventListener,
    options?: boolean | EventListenerOptions,
  ) => void
}

const isEventPropName = (name: string) =>
  name.length > 2 && name.startsWith('on') && /[A-Z]/.test(name[2] ?? '')

export const parseEventProp = (name: string): { name: string; capture: boolean } => {
  const native = name.startsWith('on:')
  const raw = name.slice(native ? 3 : 2)
  let base = raw
  let capture = false
  if (
    raw !== 'GotPointerCapture' &&
    raw !== 'LostPointerCapture' &&
    raw.length > 7 &&
    raw.endsWith('Capture')
  ) {
    base = raw.slice(0, -7)
    capture = true
  }
  const event = base.toLowerCase()
  if (native) return { name: event, capture }
  if (event === 'doubleclick') return { name: 'dblclick', capture }
  // JSX focus handlers are expected to observe focus changes from descendants.
  // Native focus/blur do not bubble, while focusin/focusout preserve that semantic.
  // Capture listeners observe the native focus/blur events directly in capture phase.
  if (!capture) {
    if (event === 'focus') return { name: 'focusin', capture: false }
    if (event === 'blur') return { name: 'focusout', capture: false }
  }
  return { name: event, capture }
}

const applyEnumeratedBooleanProp = (element: Element, name: string, value: unknown): boolean => {
  if (name === 'contentEditable' || name === 'contenteditable') {
    if (value == null) {
      if ('contentEditable' in element) (element as HTMLElement).contentEditable = 'inherit'
      element.removeAttribute('contenteditable')
    } else if (typeof value === 'boolean') {
      const next = value ? 'true' : 'false'
      if ('contentEditable' in element) (element as HTMLElement).contentEditable = next
      if (element.getAttribute('contenteditable') !== next) {
        element.setAttribute('contenteditable', next)
      }
    } else {
      const next = String(value)
      if (next === 'inherit') {
        if ('contentEditable' in element) (element as HTMLElement).contentEditable = 'inherit'
        element.removeAttribute('contenteditable')
      } else if (next === '') {
        element.setAttribute('contenteditable', '')
      } else {
        if ('contentEditable' in element) (element as HTMLElement).contentEditable = next
        if (element.getAttribute('contenteditable') !== next) {
          element.setAttribute('contenteditable', next)
        }
      }
    }
    return true
  }

  if (name === 'draggable' || name === 'spellcheck' || name === 'spellCheck') {
    const attribute = name === 'spellCheck' ? 'spellcheck' : name
    if (value == null) element.removeAttribute(attribute)
    else {
      element.setAttribute(
        attribute,
        typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value),
      )
    }
    return true
  }

  return false
}

const normalizeAttributeName = (name: string) =>
  name === 'className' ? 'class' : name === 'htmlFor' ? 'for' : name

const isStringBooleanAttribute = (name: string) =>
  name.startsWith('aria-') || name.startsWith('data-')

const extractInnerHTML = (value: unknown) =>
  value && typeof value === 'object' && '__html' in (value as Record<string, unknown>)
    ? (value as Record<string, unknown>).__html
    : undefined

const isCustomElement = (element: Element) => element.tagName.includes('-')

const isObjectOrFunction = (value: unknown) =>
  value != null && (typeof value === 'object' || typeof value === 'function')

const shouldUseDOMProperty = (element: Element, key: string, value: unknown) => {
  if (key === 'list' || key === 'form') return false
  if (!isCustomElement(element)) return key in element
  if (key === 'props' || key === '__rue_slots' || key.startsWith('__rue_context_')) return true
  return key in element || isObjectOrFunction(value)
}

const notifyCustomElementPropertyChanged = (element: Element) => {
  const sync = (element as unknown as Record<string, unknown>)[CUSTOM_ELEMENT_SYNC_PROPS_KEY]
  if (typeof sync === 'function') sync.call(element)
}

export const applyDOMRef = (ref: unknown, value: Element | null): void => {
  if (typeof ref === 'function') ref(value)
  else if (ref && typeof ref === 'object') {
    if ('current' in ref) (ref as { current: unknown }).current = value
    else if ('value' in ref) (ref as { value: unknown }).value = value
  }
}

// HTML pattern values are compiled with the `v` flag by modern browsers. Under
// those rules a literal hyphen at either edge of a character class must be
// escaped, even though the same spelling was accepted by the former `u`-flag
// behavior. Keep ranges such as A-Z intact while accepting legacy edge literals.
export const normalizeHTMLPattern = (value: string): string => {
  let normalized = ''
  let inClass = false
  let firstClassToken = false

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]
    if (character === '\\') {
      normalized += character
      if (index + 1 < value.length) normalized += value[++index]
      firstClassToken = false
      continue
    }
    if (!inClass && character === '[') {
      inClass = true
      firstClassToken = true
      normalized += character
      continue
    }
    if (inClass && character === '^' && firstClassToken) {
      normalized += character
      continue
    }
    if (inClass && character === ']') {
      inClass = false
      firstClassToken = false
      normalized += character
      continue
    }
    if (inClass && character === '-' && (firstClassToken || value[index + 1] === ']')) {
      normalized += '\\-'
    } else {
      normalized += character
    }
    firstClassToken = false
  }

  return normalized
}

export const setDOMAttribute = (element: Element, name: string, value: unknown): void => {
  const stringValue = String(value)
  element.setAttribute(name, name === 'pattern' ? normalizeHTMLPattern(stringValue) : stringValue)
  // Inline list rows assign static option attributes after inserting the option.
  if (name === 'value' && element.tagName === 'OPTION') {
    syncFormControlAfterMutation(element.parentElement, element)
  }
}

const appendNormalizedClass = (value: unknown, parts: string[]): void => {
  if (value == null || typeof value === 'boolean') return
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed) parts.push(trimmed)
    return
  }
  if (typeof value === 'number') {
    if (value) parts.push(String(value))
    return
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      appendNormalizedClass(value[index], parts)
    }
    return
  }
  if (typeof value === 'object') {
    for (const [key, enabled] of Object.entries(value)) {
      if (enabled) {
        const trimmed = key.trim()
        if (trimmed) parts.push(trimmed)
      }
    }
    return
  }
  const str = String(value).trim()
  if (str) parts.push(str)
}

export const normalizeDOMClassName = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (value == null || typeof value === 'boolean') return ''
  const parts: string[] = []
  appendNormalizedClass(value, parts)
  return parts.join(' ')
}

export const setDOMClassName = (element: Element, value: unknown): void => {
  const className = normalizeDOMClassName(value)
  if (element instanceof SVGElement) element.setAttribute('class', className)
  else (element as HTMLElement).className = className
}

const IMPORTANT_STYLE_RE = /\s*!important\s*$/i

const toCssPropertyName = (key: string): string => {
  if (key.startsWith('--') || key.includes('-')) return key
  if (key === 'cssFloat') return 'float'
  return key.replace(/[A-Z]/g, char => `-${char.toLowerCase()}`)
}

const setStyleField = (style: CSSStyleDeclaration, key: string, value: unknown): void => {
  const cssProp = toCssPropertyName(key)
  if (value == null || value === false || value === '') {
    style.removeProperty(cssProp)
    return
  }
  const stringValue = typeof value === 'string' ? value : String(value)
  if (IMPORTANT_STYLE_RE.test(stringValue)) {
    const rawValue = stringValue.replace(IMPORTANT_STYLE_RE, '').trim()
    if (rawValue) style.setProperty(cssProp, rawValue, 'important')
    else style.removeProperty(cssProp)
    return
  }
  if (key.startsWith('--') || key.includes('-')) {
    style.setProperty(key, stringValue)
    return
  }
  // Overwrite any previous !important priority cleanly when updating to a normal value.
  if (style.getPropertyPriority(cssProp)) {
    style.setProperty(cssProp, stringValue)
    return
  }
  Reflect.set(style, key, value)
}

export const setDOMStyle = (element: Element, value: unknown): void => {
  const style = (element as HTMLElement).style
  style.cssText = ''
  if (value && typeof value === 'object') {
    for (const [key, field] of Object.entries(value)) setStyleField(style, key, field)
  } else if (value != null && value !== false) {
    style.cssText = String(value)
  }
}

export const patchDOMStyle = (element: Element, previous: unknown, value: unknown): void => {
  if (previous && value && typeof previous === 'object' && typeof value === 'object') {
    const style = (element as HTMLElement).style
    for (const key of Object.keys(previous)) {
      if (!(key in value)) setStyleField(style, key, '')
    }
    for (const [key, field] of Object.entries(value)) setStyleField(style, key, field)
    return
  }
  setDOMStyle(element, value)
}

export const setDOMInnerHTML = (element: Element, value: unknown): void => {
  const html = value == null ? '' : String(value)
  if (isClaiming(element) && element.hasChildNodes()) return
  if (element.innerHTML !== html) {
    if (element.hasChildNodes()) {
      const template = document.createElement('template')
      template.innerHTML = html
      if (template.innerHTML === element.innerHTML) return
    }
    element.innerHTML = html
  }
}

export const setDOMValue = (element: Element, value: unknown): void => {
  installFormControlMutationSync(syncFormControlAfterMutation)
  setFormControlValue(element, value)
}

export const setDOMChecked = (element: Element, value: boolean): void => {
  const target = element as Element & { checked?: boolean }
  if (target.checked !== undefined) target.checked = value
  else if (value) element.setAttribute('checked', '')
  else element.removeAttribute('checked')
}

export const setDOMDisabled = (element: Element, value: boolean): void => {
  const target = element as Element & { disabled?: boolean }
  if (target.disabled !== undefined) target.disabled = value
  else if (value) element.setAttribute('disabled', '')
  else element.removeAttribute('disabled')
}

export const setDOMProperty = (element: Element, name: string, value: unknown): void => {
  installFormControlMutationSync(syncFormControlAfterMutation)
  if (setFormControlProperty(element, name, value)) return
  if (!isCustomElement(element) && applyEnumeratedBooleanProp(element, name, value)) return

  const target = element as unknown as Record<string, unknown>
  if (
    name === 'defaultValue' &&
    element.localName === 'textarea' &&
    target[name] === String(value ?? '')
  )
    return
  if (name === 'pattern' && typeof value === 'string') value = normalizeHTMLPattern(value)
  if (isCustomElement(element)) {
    if (value == null || value === false) {
      try {
        delete target[name]
      } catch {
        target[name] = undefined
      }
    } else {
      target[name] = value
    }
    notifyCustomElementPropertyChanged(element)
    return
  }

  if (value == null || value === false) {
    const current = target[name]
    if (typeof current === 'number') {
      element.removeAttribute(normalizeAttributeName(name))
      return
    }
    target[name] =
      typeof current === 'boolean' ? false : typeof current === 'string' ? '' : undefined
  } else {
    target[name] = value
  }
}

const addEvent = (
  operations: DOMEventOperations,
  element: Element,
  event: string,
  listener: EventListener,
  capture: boolean,
) => {
  if (capture) {
    if (operations.addEventListener && operations.addEventListener.length >= 4) {
      operations.addEventListener(element, event, listener, { capture: true })
    } else {
      element.addEventListener(event, listener, { capture: true })
    }
    return
  }
  ;(
    operations.addEventListener ??
    ((target, name, handler) => target.addEventListener(name, handler))
  )(element, event, listener)
}

const removeEvent = (
  operations: DOMEventOperations,
  element: Element,
  event: string,
  listener: EventListener,
  capture: boolean,
) => {
  if (capture) {
    if (operations.removeEventListener && operations.removeEventListener.length >= 4) {
      operations.removeEventListener(element, event, listener, { capture: true })
    } else {
      element.removeEventListener(event, listener, { capture: true })
    }
    return
  }
  ;(
    operations.removeEventListener ??
    ((target, name, handler) => target.removeEventListener(name, handler))
  )(element, event, listener)
}

export const cleanupDOMPropLifecycle = (
  element: Element,
  key: string,
  value: unknown,
  operations: DOMEventOperations = {},
): void => {
  if (key === 'ref') {
    if (value != null) applyDOMRef(value, null)
    return
  }
  if (isEventPropName(key) && typeof value === 'function') {
    const parsed = parseEventProp(key)
    removeEvent(operations, element, parsed.name, value as EventListener, parsed.capture)
  }
}

export const patchDOMProp = (
  element: Element,
  key: string,
  value: unknown,
  previous: unknown,
  operations: DOMEventOperations = {},
): boolean => {
  if (key === 'children' || key === 'key') return false

  if (key === 'ref') {
    if (!Object.is(previous, value)) {
      if (previous != null) applyDOMRef(previous, null)
      if (value != null) applyDOMRef(value, element)
    }
    return false
  }

  if (key === 'dangerouslySetInnerHTML') {
    setDOMInnerHTML(element, extractInnerHTML(value))
    return extractInnerHTML(value) != null
  }

  if (isEventPropName(key)) {
    const parsed = parseEventProp(key)
    if (typeof previous === 'function' && previous !== value) {
      removeEvent(operations, element, parsed.name, previous as EventListener, parsed.capture)
    }
    if (typeof value === 'function' && previous !== value) {
      addEvent(operations, element, parsed.name, value as EventListener, parsed.capture)
    }
    return false
  }

  if (key === 'className' || key === 'class') {
    if (value == null || value === false) element.removeAttribute('class')
    else setDOMClassName(element, value)
    return false
  }

  if (key === 'style') {
    patchDOMStyle(element, previous, value)
    return false
  }

  if (key === 'value') {
    setDOMValue(element, value)
    return false
  }

  if (key === 'checked') {
    setDOMChecked(element, !!value)
    return false
  }

  if (key === 'disabled') {
    setDOMDisabled(element, !!value)
    return false
  }

  if (key === 'tabIndex') {
    ;(element as HTMLElement).tabIndex = value == null || value === false ? -1 : Number(value)
    if (value == null || value === false) element.removeAttribute('tabindex')
    return false
  }

  if (!isCustomElement(element) && applyEnumeratedBooleanProp(element, key, value)) return false

  if (shouldUseDOMProperty(element, key, value) || shouldUseDOMProperty(element, key, previous)) {
    setDOMProperty(element, key, value)
    if (value == null || value === false) element.removeAttribute(normalizeAttributeName(key))
    return false
  }

  const attribute = normalizeAttributeName(key)
  if (isStringBooleanAttribute(attribute)) {
    if (value == null) element.removeAttribute(attribute)
    else setDOMAttribute(element, attribute, value)
    return false
  }
  if (value == null || value === false) element.removeAttribute(attribute)
  else setDOMAttribute(element, attribute, value === true ? '' : value)
  return false
}

export const patchDOMProps = (
  element: Element,
  next: DOMProps,
  previous: DOMProps = undefined,
  operations: DOMEventOperations = {},
): boolean => {
  const current = next && typeof next === 'object' ? next : {}
  const prior = previous && typeof previous === 'object' ? previous : {}
  let hasInnerHTML = false

  for (const key of Object.keys(prior)) {
    if (!(key in current)) patchDOMProp(element, key, undefined, prior[key], operations)
  }
  for (const key of Object.keys(current)) {
    if (!Object.is(current[key], prior[key]) || !(key in prior)) {
      hasInnerHTML =
        patchDOMProp(element, key, current[key], prior[key], operations) || hasInnerHTML
    }
  }
  return hasInnerHTML
}
