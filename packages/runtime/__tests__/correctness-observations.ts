export interface ObservationContext {
  scenario: string
  mode: string
  scheduler: string
  phase: string
  step: number | string
  seed?: number
}

type Scalar = string | number | boolean | null
export type Observation = Record<string, Scalar | readonly Scalar[]>

interface DOMSelection {
  element?: string
  attributes?: readonly string[]
  original?: Element
  input?: string
  /** Selector for rows whose data-key values are read in DOM order. */
  keys?: string
}

export function observeDOM(root: Element, selection: DOMSelection = {}): Observation {
  const result: Observation = { text: root.textContent }
  const element = selection.element ? root.querySelector(selection.element) : root
  result.namespace = element?.namespaceURI ?? null
  if (selection.original) result.reused = element === selection.original
  for (const name of selection.attributes ?? []) {
    result[`attr:${name}`] = element?.getAttribute(name) ?? null
  }
  if (selection.input) {
    const input = root.querySelector<HTMLInputElement>(selection.input)
    result.value = input?.value ?? null
    result.defaultValue = input?.defaultValue ?? null
    result.checked = input?.checked ?? null
    result.defaultChecked = input?.defaultChecked ?? null
  }
  if (selection.keys) {
    result.keys = Array.from(root.querySelectorAll(selection.keys), row =>
      row.getAttribute('data-key'),
    )
  }
  return result
}

// Only the explicit expectations apply to this phase. Compare lists in their original order.
export function assertObservation(
  context: ObservationContext,
  expected: Observation,
  actual: Observation,
) {
  for (const [field, value] of Object.entries(expected)) {
    const measured = actual[field]
    if (Object.is(value, measured)) continue
    if (
      Array.isArray(value) &&
      Array.isArray(measured) &&
      value.length === measured.length &&
      value.every((item, index) => Object.is(item, measured[index]))
    )
      continue
    throw new Error(
      JSON.stringify({
        ...context,
        field,
        expected: value,
        actual: Object.hasOwn(actual, field) ? measured : { missing: true },
      }),
    )
  }
}
