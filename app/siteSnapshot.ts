const pendingEdits = (host: Element) => {
  const edits: Array<() => void> = []
  const controls = host.querySelectorAll<
    HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  >('input,textarea,select')
  controls.forEach((input, index) => {
    const remember = (update: (target: typeof input) => void) => {
      edits.push(() => {
        const target = host.contains(input)
          ? input
          : host.querySelectorAll<typeof input>('input,textarea,select')[index]
        if (target?.type === input.type && target.name === input.name && target.id === input.id)
          update(target)
      })
    }
    if (input instanceof HTMLSelectElement) {
      const options = Array.from(input.options)
      const implicit = !input.multiple && !options.some(option => option.defaultSelected)
      if (
        options.some(
          (option, i) => option.selected !== (implicit ? i === 0 : option.defaultSelected),
        )
      ) {
        const selected = new Set(Array.from(input.selectedOptions, option => option.value))
        remember(target => {
          for (const option of (target as HTMLSelectElement).options)
            option.selected = selected.has(option.value)
          target.dispatchEvent(new Event('change', { bubbles: true }))
        })
      }
    } else if (input instanceof HTMLInputElement && /^(checkbox|radio)$/.test(input.type)) {
      const checked = input.checked
      if (checked !== input.defaultChecked && (checked || input.type !== 'radio')) {
        remember(target => {
          ;(target as HTMLInputElement).checked = checked
          target.dispatchEvent(new Event('change', { bubbles: true }))
        })
      }
    } else if (input.type !== 'file' && input.value !== input.defaultValue) {
      if (input instanceof HTMLInputElement && ['range', 'color'].includes(input.type)) {
        const baseline = input.cloneNode() as HTMLInputElement
        baseline.value = input.defaultValue
        if (input.value === baseline.value) return
      }
      const value = input.value
      remember(target => {
        if (target.value !== value) target.value = value
        target.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
  })
  return edits
}

import { hydrateBlocks } from '../packages/runtime/src/compiler-runtime/block-hydration'
let hydrating = false
export const isSiteHydrating = () => hydrating
let article: HTMLElement | null = null
export const snapshotArticle = () => article
export const withSiteSnapshot = (root: Element, mount: () => void) => {
  const edits = pendingEdits(root)
  const focus = document.activeElement
  const selection =
    focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement
      ? ([focus.selectionStart, focus.selectionEnd] as const)
      : null
  article = root.querySelector('[data-site-route] #doc-body[data-site-markdown]')
  hydrating = true
  try {
    hydrateBlocks(root, mount)
  } finally {
    hydrating = false
    article = null
  }
  for (const edit of edits) edit()
  if (focus instanceof HTMLElement && focus.isConnected && root.contains(focus)) {
    focus.focus({ preventScroll: true })
    if (selection && selection[0] != null)
      (focus as HTMLInputElement).setSelectionRange(...selection)
  }
  root.setAttribute('data-site-ready', '')
}
