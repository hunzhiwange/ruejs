import { normalizeDOMClassName } from './class-value'
import { attributeName, booleanAttribute, htmlNamespace } from './node-plan'

const serializeStyleValue = (value: unknown): string => {
  if (value == null || typeof value === 'boolean') return ''
  if (typeof value === 'string') return value
  return Object.entries(value as Record<string, unknown>)
    .filter(([, field]) => field != null && field !== false)
    .map(
      ([key, field]) =>
        `${key.startsWith('--') ? key : key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}: ${String(field)}`,
    )
    .join('; ')
}

type AttributeUpdate = {
  value: unknown
  previousValue: unknown
  present: boolean
  initial: boolean
  reflect: boolean
}

export const applyHydratedAttribute = (
  node: Element,
  key: string,
  { value, previousValue, present, initial, reflect }: AttributeUpdate,
): void => {
  const name = attributeName(key)
  if (key === 'class' || key === 'className') {
    if (value == null || value === false) node.removeAttribute(name)
    else node.setAttribute(name, normalizeDOMClassName(value))
    return
  }
  if (key === 'style') {
    if (value == null || typeof value === 'boolean') node.removeAttribute(name)
    else {
      const serialized = serializeStyleValue(value)
      if (!serialized) node.removeAttribute(name)
      else node.setAttribute(name, serialized)
    }
    return
  }
  const isBoolean = booleanAttribute(name, value)
  const preserve =
    initial &&
    (key === 'value' || key === 'checked') &&
    (isBoolean
      ? node.hasAttribute(name) === !!value
      : node.getAttribute(name) === String(value ?? ''))
  const remove = !present || value == null || (isBoolean && !value)
  if (remove) node.removeAttribute(name)
  else if (name.startsWith('xlink:'))
    node.setAttributeNS('http://www.w3.org/1999/xlink', name, String(value))
  else node.setAttribute(name, isBoolean ? '' : String(value))

  if (!reflect || preserve) return
  if (
    name === 'muted' &&
    node.namespaceURI === htmlNamespace &&
    (node.localName === 'video' || node.localName === 'audio')
  ) {
    // Only binding transitions should override a user's live mute choice.
    const previous = initial || previousValue == null ? undefined : !!previousValue
    const next = !present || value == null ? undefined : !!value
    if (previous !== next) (node as HTMLMediaElement).muted = next ?? false
    return
  }
  // An empty string assigned to these numeric properties recreates value="0".
  if (remove && key === 'value' && (node.localName === 'li' || node.localName === 'progress'))
    return
  if (key === 'value' || key === 'checked' || key === 'selected') {
    ;(node as any)[key] = value ?? (key === 'value' ? '' : false)
  }
}
