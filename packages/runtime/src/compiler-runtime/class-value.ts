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
