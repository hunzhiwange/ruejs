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

export const applyDOMRef = (ref: unknown, value: Element | null): unknown => {
  if (typeof ref === 'function') return ref(value)
  if (ref && typeof ref === 'object') {
    if ('current' in ref) (ref as { current: unknown }).current = value
    else if ('value' in ref) (ref as { value: unknown }).value = value
  }
  return undefined
}
