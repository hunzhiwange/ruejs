type FormControlNodeLike = {
  firstChild?: FormControlNodeLike | null
}

const RUE_PENDING_SELECT_VALUE = Symbol('rue.pendingSelectValue')
const RUE_CONTROLLED_SELECT_VALUE = Symbol('rue.controlledSelectValue')
const RUE_CONTROLLED_MULTI_SELECT_TOGGLE = Symbol('rue.controlledMultiSelectToggle')
const RUE_CONTROLLED_TEXT_VALUE = Symbol('rue.controlledTextValue')
const RUE_CONTROLLED_TEXT_LISTENERS = Symbol('rue.controlledTextListeners')
const RUE_LAST_CONTROLLED_TEXT_VALUE = Symbol('rue.lastControlledTextValue')
const RUE_PENDING_COMPOSITION_SYNC = Symbol('rue.pendingCompositionSync')
const RUE_TEXT_CONTROL_COMPOSING_KEY = '__rue_is_composing__'
const formControlEventTrackerKey = /* @__PURE__ */ Symbol.for('rue.fcEvt')
const formControlEventTrackerHolder = globalThis as typeof globalThis & {
  [formControlEventTrackerKey]?: (event: Event) => void
}
const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

type TextControl = {
  tagName?: unknown
  type?: unknown
  ownerDocument?: Document | null
}

let trackedTextControl: TextControl | null = null
const trackedDocuments = new WeakSet<Document>()
let textControlRestoreSuppressedByPointer = false
let trackedTextControlIdentity: {
  dataTestId?: string
  id?: string
  name?: string
  placeholder?: string
  tagName: string
  type?: string
} | null = null

const isTextControlElement = (value: unknown): value is TextControl => {
  if (!value || typeof value !== 'object') return false

  const tagName =
    typeof (value as { tagName?: unknown }).tagName === 'string'
      ? ((value as { tagName: string }).tagName as string).toUpperCase()
      : ''
  if (tagName === 'TEXTAREA') return true
  if (tagName !== 'INPUT') return false

  const inputType =
    typeof (value as { type?: unknown }).type === 'string'
      ? ((value as { type: string }).type as string).toLowerCase()
      : 'text'
  return !NON_TEXT_INPUT_TYPES.has(inputType)
}

const getEventTarget = (event: Event): EventTarget | null => {
  if (typeof event.composedPath === 'function') {
    const path = event.composedPath()
    if (path.length > 0) return path[0]
  }
  return event.target
}

const rememberTrackedTextControl = (event: Event) => {
  const eventTarget = getEventTarget(event)
  if (!isTextControlElement(eventTarget)) return

  textControlRestoreSuppressedByPointer = false
  trackedTextControl = eventTarget
  const target = eventTarget as {
    getAttribute?: (name: string) => string | null
    id?: string
    name?: string
    placeholder?: string
    tagName?: string
    type?: string
  }
  trackedTextControlIdentity = {
    dataTestId: target.getAttribute?.('data-testid') ?? undefined,
    id: typeof target.id === 'string' && target.id ? target.id : undefined,
    name: typeof target.name === 'string' && target.name ? target.name : undefined,
    placeholder:
      typeof target.placeholder === 'string' && target.placeholder ? target.placeholder : undefined,
    tagName: typeof target.tagName === 'string' ? target.tagName.toUpperCase() : 'INPUT',
    type: typeof target.type === 'string' && target.type ? target.type.toLowerCase() : undefined,
  }
}

const scheduleControlledTextValueSync = (target: TextControl) => {
  const record = target as unknown as Record<PropertyKey, unknown> & { value?: unknown }
  if (record[RUE_CONTROLLED_TEXT_VALUE] !== true) return
  if (record[RUE_PENDING_COMPOSITION_SYNC] === true) return
  record[RUE_PENDING_COMPOSITION_SYNC] = true
  queueMicrotask(() => {
    record[RUE_PENDING_COMPOSITION_SYNC] = false
    if (
      record[RUE_CONTROLLED_TEXT_VALUE] !== true ||
      record[RUE_TEXT_CONTROL_COMPOSING_KEY] === true
    ) {
      return
    }
    const expected = record[RUE_LAST_CONTROLLED_TEXT_VALUE]
    if (typeof expected === 'string' && String(record.value ?? '') !== expected) {
      record.value = expected
    }
  })
}

const setTrackedTextControlComposing = (event: Event, composing: boolean) => {
  const target = getEventTarget(event)
  if (!isTextControlElement(target)) return
  rememberTrackedTextControl(event)
  ;(target as unknown as Record<string, unknown>)[RUE_TEXT_CONTROL_COMPOSING_KEY] = composing
  if (!composing) {
    scheduleControlledTextValueSync(target)
  }
}

const updateTextControlRestoreSuppressionFromPointer = (event: Event) => {
  textControlRestoreSuppressedByPointer = !isTextControlElement(getEventTarget(event))
}

const clearTrackedTextControl = (event: Event) => {
  const target = getEventTarget(event)
  if (!trackedTextControl || target !== trackedTextControl) return
  if (trackedTextControl.ownerDocument?.activeElement !== trackedTextControl) {
    trackedTextControl = null
  }
}

/** Keep form state current before delegated handlers can trigger reactive DOM writes. */
export const trackFormControlEvent = (event: Event) => {
  switch (event.type) {
    case 'pointerdown':
    case 'mousedown':
      updateTextControlRestoreSuppressionFromPointer(event)
      break
    case 'focusin':
    case 'input':
      rememberTrackedTextControl(event)
      break
    case 'compositionstart':
    case 'compositionupdate':
      setTrackedTextControlComposing(event, true)
      break
    case 'compositionend':
      setTrackedTextControlComposing(event, false)
      break
    case 'focusout':
      clearTrackedTextControl(event)
      break
  }
}

const ensureTextControlTracking = (doc?: Document | null) => {
  formControlEventTrackerHolder[formControlEventTrackerKey] = trackFormControlEvent
  const ownerDocument = doc ?? globalThis.document
  if (!ownerDocument || trackedDocuments.has(ownerDocument)) return

  trackedDocuments.add(ownerDocument)
  for (const type of [
    'pointerdown',
    'mousedown',
    'focusin',
    'input',
    'compositionstart',
    'compositionupdate',
    'compositionend',
    'focusout',
  ]) {
    ownerDocument.addEventListener(type, trackFormControlEvent, true)
  }
}

const compositionEvents = ['compositionstart', 'compositionupdate', 'compositionend'] as const

const ensureControlledTextControlListeners = (element: any) => {
  if (element[RUE_CONTROLLED_TEXT_LISTENERS] === true) return
  if (typeof element.addEventListener !== 'function') return
  element[RUE_CONTROLLED_TEXT_LISTENERS] = true
  for (const type of compositionEvents) {
    element.addEventListener(type, trackFormControlEvent, true)
  }
}

const escapeSelectorValue = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const resolveTrackedTextControlWithin = (parent: FormControlNodeLike | null | undefined) => {
  if (!parent) return null
  const contains = (parent as { contains?: (node: unknown) => boolean }).contains
  if (
    isTextControlElement(trackedTextControl) &&
    typeof contains === 'function' &&
    contains.call(parent, trackedTextControl)
  ) {
    return trackedTextControl
  }

  const querySelector = (parent as { querySelector?: (selector: string) => Element | null })
    .querySelector
  if (typeof querySelector !== 'function' || !trackedTextControlIdentity) return null

  const { dataTestId, id, name, placeholder, tagName, type } = trackedTextControlIdentity
  const selectors = [
    dataTestId ? `[data-testid="${escapeSelectorValue(dataTestId)}"]` : null,
    id ? `#${escapeSelectorValue(id)}` : null,
    name ? `${tagName.toLowerCase()}[name="${escapeSelectorValue(name)}"]` : null,
    placeholder
      ? `${tagName.toLowerCase()}[placeholder="${escapeSelectorValue(placeholder)}"]`
      : null,
    type ? `${tagName.toLowerCase()}[type="${escapeSelectorValue(type)}"]` : tagName.toLowerCase(),
  ]
  for (const selector of selectors) {
    if (!selector) continue
    const matched = querySelector.call(parent, selector)
    if (isTextControlElement(matched)) {
      trackedTextControl = matched
      return matched
    }
  }
  return null
}

const isConnectedNodeLike = (value: unknown) => {
  if (!value || typeof value !== 'object') return false
  const isConnected = (value as { isConnected?: unknown }).isConnected
  if (typeof isConnected === 'boolean') return isConnected
  const ownerDocument = (value as { ownerDocument?: Document | null }).ownerDocument
  return typeof ownerDocument?.contains === 'function'
    ? ownerDocument.contains(value as Node)
    : true
}

export const hasActiveTextControlWithin = (parent: FormControlNodeLike | null | undefined) => {
  ensureTextControlTracking()
  if (!parent || textControlRestoreSuppressedByPointer) return false
  const contains = (parent as { contains?: (node: unknown) => boolean }).contains
  if (typeof contains !== 'function') return false

  const active = globalThis.document?.activeElement
  if (isTextControlElement(active) && contains.call(parent, active)) return true
  const tracked = resolveTrackedTextControlWithin(parent)
  if (!isTextControlElement(tracked)) return false
  const currentActive = tracked.ownerDocument?.activeElement
  if (currentActive && currentActive !== tracked && currentActive !== tracked.ownerDocument?.body) {
    return false
  }
  return contains.call(parent, tracked)
}

export const hasActiveUncontrolledTextControlWithin = (
  parent: FormControlNodeLike | null | undefined,
) => {
  if (!hasActiveTextControlWithin(parent) || !parent) return false
  const contains = (parent as { contains?: (node: unknown) => boolean }).contains
  if (typeof contains !== 'function') return false
  const active = globalThis.document?.activeElement
  const candidate =
    isTextControlElement(active) && contains.call(parent, active)
      ? active
      : resolveTrackedTextControlWithin(parent)
  return (
    isTextControlElement(candidate) &&
    (candidate as Record<PropertyKey, unknown>)[RUE_CONTROLLED_TEXT_VALUE] !== true
  )
}

export const restoreTrackedTextControlWithin = (parent: FormControlNodeLike | null | undefined) => {
  ensureTextControlTracking()
  if (textControlRestoreSuppressedByPointer) return false
  const tracked = resolveTrackedTextControlWithin(parent)
  if (!parent || !isTextControlElement(tracked)) return false
  if (!isConnectedNodeLike(parent) || !isConnectedNodeLike(tracked)) {
    trackedTextControl = null
    return false
  }
  const contains = (parent as { contains?: (node: unknown) => boolean }).contains
  if (typeof contains !== 'function' || !contains.call(parent, tracked)) return false
  const activeElement = tracked.ownerDocument?.activeElement
  if (activeElement && activeElement !== tracked && activeElement !== tracked.ownerDocument?.body) {
    return false
  }
  if (activeElement === tracked) return true
  const focus = (tracked as { focus?: () => void }).focus
  if (typeof focus === 'function') focus.call(tracked)
  return tracked.ownerDocument?.activeElement === tracked
}

const getSelectOwner = (node: any): HTMLSelectElement | null => {
  let current = node?.parentElement ?? node?.parentNode ?? null
  while (current && typeof current.tagName === 'string') {
    const tag = current.tagName.toUpperCase()
    if (tag === 'SELECT') return current as HTMLSelectElement
    if (tag !== 'OPTGROUP' && tag !== 'OPTION') return null
    current = current.parentElement ?? current.parentNode ?? null
  }
  return null
}

const clearSelectSelection = (select: any) => {
  const options = select.options as HTMLOptionsCollection | undefined
  if (options) {
    for (const option of options) {
      option.selected = false
    }
  }
  select.selectedIndex = -1
}

const syncPendingSelectValue = (select: any) => {
  if (select?.tagName?.toUpperCase() !== 'SELECT') return
  if (!select[RUE_CONTROLLED_SELECT_VALUE]) return
  const pendingValue = select[RUE_PENDING_SELECT_VALUE]

  if (select.multiple) {
    const values = new Set(
      (Array.isArray(pendingValue) ? pendingValue : pendingValue == null ? [] : [pendingValue]).map(
        String,
      ),
    )
    if (select[RUE_CONTROLLED_SELECT_VALUE] === 'mounted')
      installControlledMultiSelectToggle(select)
    for (const option of select.options as HTMLOptionsCollection) {
      option.selected = values.has(option.value)
    }
    if (values.size === 0) select.selectedIndex = -1
  } else {
    const value = Array.isArray(pendingValue) ? pendingValue[0] : pendingValue
    if (value == null) {
      clearSelectSelection(select)
    } else {
      const nextValue = String(value)
      select.value = nextValue
      if (select.value !== nextValue) {
        clearSelectSelection(select)
      }
    }
  }
}

const installControlledMultiSelectToggle = (select: any) => {
  if (select[RUE_CONTROLLED_MULTI_SELECT_TOGGLE]) return
  select[RUE_CONTROLLED_MULTI_SELECT_TOGGLE] = true
  let handledOption: HTMLOptionElement | null = null
  select.addEventListener('mousedown', (event: MouseEvent) => {
    handledOption = null
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || select.disabled) {
      return
    }
    const option = event.target as HTMLOptionElement | null
    if (
      !option ||
      option.tagName?.toUpperCase() !== 'OPTION' ||
      option.disabled ||
      getSelectOwner(option) !== select
    ) {
      return
    }
    const controlledValue = select[RUE_PENDING_SELECT_VALUE]
    if (!Array.isArray(controlledValue)) return

    event.preventDefault()
    handledOption = option
    const nextValues = new Set(controlledValue.map(String))
    if (nextValues.has(option.value)) nextValues.delete(option.value)
    else nextValues.add(option.value)
    select[RUE_PENDING_SELECT_VALUE] = Array.from(
      select.options as HTMLOptionsCollection,
      (item: HTMLOptionElement) => item.value,
    ).filter((value: string) => nextValues.has(value))
    syncPendingSelectValue(select)
    select.focus()
    select.dispatchEvent(new Event('input', { bubbles: true }))
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  select.addEventListener('click', (event: MouseEvent) => {
    if (!handledOption) return

    const option = handledOption
    handledOption = null
    if (event.target === option || event.target === select) {
      // Chromium can still run the native option click after a cancelled mousedown.
      // Cancel that second default toggle so the controlled value is not immediately undone.
      event.preventDefault()
    }
  })
}

export const syncFormControlForMutationParent = (parent: any) => {
  if (parent && typeof parent.tagName === 'string') {
    const parentTag = parent.tagName.toUpperCase()
    if (parentTag === 'SELECT') {
      syncPendingSelectValue(parent)
      return true
    }
    if (parentTag === 'OPTGROUP' || parentTag === 'OPTION') {
      const owner = getSelectOwner(parent)
      if (owner) syncPendingSelectValue(owner)
      return true
    }
  }
  return false
}

export const syncFormControlAfterMutation = (parent: any, child?: any) => {
  if (syncFormControlForMutationParent(parent)) return
  const owner = getSelectOwner(child)
  if (owner) syncPendingSelectValue(owner)
}

export const releaseClaimedControlValue = (element: any) => {
  if (element[RUE_CONTROLLED_TEXT_LISTENERS]) {
    for (const type of compositionEvents)
      element.removeEventListener(type, trackFormControlEvent, true)
    delete element[RUE_CONTROLLED_TEXT_LISTENERS]
    delete element[RUE_TEXT_CONTROL_COMPOSING_KEY]
    delete element[RUE_CONTROLLED_TEXT_VALUE]
    delete element[RUE_LAST_CONTROLLED_TEXT_VALUE]
    if (trackedTextControl === element) {
      trackedTextControl = null
      trackedTextControlIdentity = null
    }
  }
  delete element[RUE_CONTROLLED_SELECT_VALUE]
  delete element[RUE_PENDING_SELECT_VALUE]
}

export const setFormControlValue = (
  element: any,
  value: unknown,
  claim?: { preserve: boolean },
) => {
  const tag = (element.tagName || '').toUpperCase()
  if (tag === 'SELECT') {
    element[RUE_CONTROLLED_SELECT_VALUE] = claim ? 'claimed' : 'mounted'
    element[RUE_PENDING_SELECT_VALUE] = value
    if (!claim?.preserve) syncPendingSelectValue(element)
    return
  }
  const isCheckableInput =
    tag === 'INPUT' && (element.type === 'radio' || element.type === 'checkbox')
  if (tag === 'OPTION' || tag === 'PROGRESS' || isCheckableInput) {
    if (isCheckableInput && claim?.preserve) return
    if (value == null) element.removeAttribute('value')
    else element.setAttribute('value', String(value))
    if (tag === 'OPTION') {
      const owner = getSelectOwner(element)
      if (owner) syncPendingSelectValue(owner)
    }
    return
  }
  if (element.value !== undefined) {
    const nextValue = value == null ? '' : value
    // The first controlled input write also sets the browser's dirty value flag.
    // A later defaultValue must not replace an explicitly controlled empty string.
    const initializeInput =
      tag === 'INPUT' &&
      !claim &&
      !element[RUE_CONTROLLED_TEXT_VALUE] &&
      isTextControlElement(element)
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      ensureTextControlTracking(element.ownerDocument)
      ensureControlledTextControlListeners(element)
      element[RUE_CONTROLLED_TEXT_VALUE] = true
      element[RUE_LAST_CONTROLLED_TEXT_VALUE] = String(nextValue)
      if (claim?.preserve || element[RUE_TEXT_CONTROL_COMPOSING_KEY] === true) return
    }
    if (initializeInput || String(element.value ?? '') !== String(nextValue))
      element.value = nextValue
  } else {
    element.setAttribute('value', String(value))
  }
}

export const setFormControlProperty = (element: any, name: string, value: unknown) => {
  if (element.localName === 'input') {
    if (name === 'defaultValue') {
      if (value == null) element.removeAttribute('value')
      else element.defaultValue = String(value)
      return true
    }
    if (name === 'defaultChecked') {
      element.defaultChecked = !!value
      return true
    }
  }
  if (element?.tagName?.toUpperCase() !== 'SELECT' || name !== 'multiple') return false
  element.multiple = !!value
  syncPendingSelectValue(element)
  return true
}
