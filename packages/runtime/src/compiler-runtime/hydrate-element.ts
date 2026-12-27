import { applyHydratedAttribute } from './hydrate-attributes'
import { formActionDescriptor, formActionFields } from './form-action'
import { withComponentErrorScope } from './component-errors'
import {
  renderEffect as effect,
  getCurrentOwner,
  onOwnerCleanup,
  runWithOwner,
  untrack,
} from '../runtime-core/compiled'
import {
  setFormControlValue,
  setFormControlProperty,
  releaseClaimedControlValue,
  syncFormControlForMutationParent,
} from './form-controls'
import { computed } from './compact-reactivity'
import { parseEventProp } from './dom-bindings'
import { htmlNamespace, ignoredProp, rawHTML, svgNamespace, voidTags } from './node-plan'
import {
  type Props,
  type ClaimPlan,
  type ClaimContext,
  captureClaimError,
  mismatch,
  insert,
  advanceSkipped,
  take,
  claimMarker,
  finish,
  scoped,
  sync,
} from './hydrate-range'

const selectTargets = (options: HTMLOptionElement[], multiple: boolean, value: unknown) => {
  const values = Array.isArray(value) ? value : value == null ? [] : [value]
  if (multiple) {
    const expected = new Set(values.map(String))
    return options.map(option => expected.has(option.value))
  }
  const first =
    values[0] == null ? -1 : options.findIndex(option => option.value === String(values[0]))
  return options.map((_, index) => index === first)
}

const syncSelect = (select: HTMLSelectElement, props: Props, previous: Props, initial: boolean) => {
  const controlled = 'value' in props
  const defaults = 'defaultValue' in props || 'defaultValue' in previous
  let preserve = false
  if (defaults || (initial && controlled)) {
    const options = Array.from(select.options)
    // Compare against SSR before defaultSelected changes the serialized selection.
    const matches = (target: boolean[]) =>
      options.every((option, index) => option.defaultSelected === target[index])
    if (initial && controlled) {
      const target = selectTargets(options, select.multiple, props.value)
      preserve = (select.multiple || target.includes(true)) && matches(target)
    }
    if (defaults) {
      const target = selectTargets(options, select.multiple, props.defaultValue)
      if (!matches(target)) {
        // Changing a clean option's default can also move the live selection.
        const current = options.map(option => option.selected)
        const initialize =
          initial &&
          !controlled &&
          props.defaultValue != null &&
          (matches(current) ||
            (!select.multiple &&
              select.size <= 1 &&
              !options.some(option => option.defaultSelected) &&
              select.selectedIndex === options.findIndex(option => !option.matches(':disabled'))))
        const live = initialize ? target : current
        options.forEach((option, index) => {
          if (option.defaultSelected !== target[index]) option.defaultSelected = target[index]
        })
        if (select.multiple) {
          options.forEach((option, index) => {
            if (option.selected !== live[index]) option.selected = live[index]
          })
        } else {
          const index = live.indexOf(true)
          if (select.selectedIndex !== index) select.selectedIndex = index
        }
      }
    }
  }
  if (controlled) setFormControlValue(select, props.value, { preserve })
  else if ('value' in previous) releaseClaimedControlValue(select)
}

const isRueOpenComment = (node: Node | null): node is Comment =>
  node?.nodeType === 8 && (node as Comment).data.startsWith('r:')

const isRueCloseComment = (node: Node | null): node is Comment =>
  node?.nodeType === 8 && (node as Comment).data.startsWith('/r:')

const isImplicitTbody = (node: Node): node is Element =>
  node.nodeType === 1 &&
  (node as Element).localName === 'tbody' &&
  (node as Element).attributes.length === 0 &&
  node.firstChild?.nodeType === 1 &&
  (node.firstChild as Element).localName === 'tr'

const hoistTrailingOpenComments = (table: Element, tbody: Element): void => {
  const trailing: Node[] = []
  for (let tail = tbody.lastChild; tail; tail = tail.previousSibling) {
    if (isRueOpenComment(tail)) trailing.push(tail)
    else break
  }
  if (!trailing.length) return
  trailing.reverse()
  const after = tbody.nextSibling
  for (const node of trailing) table.insertBefore(node, after)
}

const normalizeImplicitTableBodies = (table: Element, implicitTbodies: WeakSet<Element>): void => {
  for (const child of Array.from(table.childNodes)) {
    if (!isImplicitTbody(child)) continue
    const tbody = child
    const stack: string[] = []
    const unmatchedClosers: Comment[] = []
    for (let node = tbody.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 8) {
        const comment = node as Comment
        if (comment.data.startsWith('r:b:')) stack.push(comment.data)
        else if (comment.data.startsWith('/r:b:')) {
          if (stack.length && comment.data === '/' + stack[stack.length - 1]) stack.pop()
          else unmatchedClosers.push(comment)
        }
      }
    }
    if (!unmatchedClosers.length) continue
    const prefix: Comment[] = []
    for (let prev = tbody.previousSibling; isRueOpenComment(prev); prev = prev.previousSibling) {
      prefix.push(prev)
    }
    prefix.reverse()
    const matchedClosers = new Set<Comment>()
    const prefixRangeOpeners = prefix.filter(comment => comment.data.startsWith('r:b:'))
    let firstMatchedOpener: Comment | null = null
    for (let i = prefixRangeOpeners.length - 1, j = 0; i >= 0 && j < unmatchedClosers.length; ) {
      if (unmatchedClosers[j].data === '/' + prefixRangeOpeners[i].data) {
        matchedClosers.add(unmatchedClosers[j])
        firstMatchedOpener = prefixRangeOpeners[i]
        i--
        j++
      } else {
        break
      }
    }
    if (firstMatchedOpener) {
      const startIndex = prefix.indexOf(firstMatchedOpener)
      const anchor = tbody.firstChild
      for (let k = startIndex; k < prefix.length; k++) {
        tbody.insertBefore(prefix[k], anchor)
      }
      implicitTbodies.add(tbody)
    }
    const trailing: Node[] = []
    for (let tail = tbody.lastChild; tail; tail = tail.previousSibling) {
      if (
        isRueOpenComment(tail) ||
        (isRueCloseComment(tail) && !matchedClosers.has(tail) && unmatchedClosers.includes(tail))
      ) {
        trailing.push(tail)
      } else {
        break
      }
    }
    if (trailing.length) {
      trailing.reverse()
      const after = tbody.nextSibling
      for (const node of trailing) table.insertBefore(node, after)
    }
  }
}
const submitActions = new WeakMap<Element, (data: FormData) => unknown>()
const bindProps = (
  node: Element,
  read: () => Props | null,
  onElement?: ClaimContext['onElement'],
  selectReady?: () => boolean,
) => {
  let previous: Props = Object.fromEntries(
    Array.from(node.attributes, attribute => [attribute.name, attribute.value]),
  )
  let initial = true
  let preserveValue = false
  let preserveChecked = false
  const events = new Map<
    string,
    { name: string; listener: EventListener; capture: boolean; current: Props[string] }
  >()
  const owner = getCurrentOwner()!
  let previousHTML: string | undefined
  let previousRef: unknown
  let releaseRef: (() => void) | undefined
  let disposed = false
  const detachRef = () => {
    const release = releaseRef
    releaseRef = undefined
    if (release) untrack(release)
  }
  onOwnerCleanup(() => {
    disposed = true
    if ('value' in previous && ['input', 'textarea', 'select'].includes(node.localName)) {
      releaseClaimedControlValue(node)
    }
    submitActions.delete(node)
    for (const { name, listener, capture } of events.values())
      node.removeEventListener(name, listener, capture)
    detachRef()
  })
  effect(() => {
    const props = { ...read() }
    onElement?.(node, props)
    const actionValue = node.localName === 'form' ? props.action : props.formAction
    const action = formActionDescriptor(actionValue)
    if (node.localName === 'form') {
      if (typeof actionValue === 'function') {
        props.action = action?.action ?? ''
        props.method = action?.method ?? 'POST'
        props.encType = action?.encType ?? 'multipart/form-data'
      }
      const onSubmit = props.onSubmit
      props.onSubmit = (event: SubmitEvent) => {
        onSubmit?.(event)
        if (event.defaultPrevented) return
        const override = event.submitter && submitActions.get(event.submitter)
        if (!override && event.submitter?.hasAttribute('formaction')) return
        const callback = override ?? actionValue
        if (typeof callback !== 'function') return
        event.preventDefault()
        const data = new FormData(node as HTMLFormElement, event.submitter)
        for (const name of Array.from(data.keys()))
          if (name.startsWith('$RUE_ACTION_')) data.delete(name)
        try {
          const result = callback(data)
          void Promise.resolve(result).catch(error => {
            if (!captureClaimError(error, owner)) throw error
          })
        } catch (error) {
          if (!captureClaimError(error, owner)) throw error
        }
      }
      for (const field of node.querySelectorAll(':scope > input[data-rue-action]')) field.remove()
      if (action) {
        const fields = [[action.name, ''], ...formActionFields(action)]
        for (const [name, value] of fields.reverse()) {
          const field = document.createElement('input')
          field.type = 'hidden'
          field.name = name
          field.value = value
          field.setAttribute('data-rue-action', '')
          node.prepend(field)
        }
      }
    } else if (typeof actionValue === 'function') {
      submitActions.set(node, actionValue)
      props.formAction = action?.action ?? ''
      if (action)
        Object.assign(props, {
          formMethod: action.method ?? 'POST',
          formEncType: action.encType ?? 'multipart/form-data',
          name: action.name,
          value: '',
        })
    } else submitActions.delete(node)
    // Capture edits before applying reset defaults, which can change the serialized baseline.
    if (node.localName === 'input' || node.localName === 'textarea') {
      const control = node as HTMLInputElement | HTMLTextAreaElement
      preserveValue =
        props.value != null &&
        (initial
          ? control.defaultValue === String(props.value) && control.value !== control.defaultValue
          : preserveValue && String(props.value) === String(previous.value))
      if (
        node.localName === 'textarea' &&
        ('defaultValue' in props || 'defaultValue' in previous)
      ) {
        const next = String(props.defaultValue ?? '')
        if (control.defaultValue !== next) {
          // Changing textarea text also changes a pristine value. Mark the live
          // value dirty first so a controlled selection survives the reset update.
          const current = control.value
          if (props.value != null && current === control.defaultValue) control.value = current
          control.defaultValue = next
        }
      }
      if (node.localName === 'input') {
        const input = node as HTMLInputElement
        preserveChecked =
          props.checked != null &&
          (initial
            ? input.defaultChecked === !!props.checked && input.checked !== input.defaultChecked
            : preserveChecked && !!props.checked === !!previous.checked)
      }
    }
    for (const key of new Set([...Object.keys(previous), ...Object.keys(props)])) {
      const value = props[key]
      if (/^on[:A-Z]/.test(key)) {
        if (previous[key] === value) continue
        const { name: event, capture } = parseEventProp(key)
        const old = events.get(key)
        if (old) {
          // Re-registering would move this listener behind later native listeners.
          if (value && old.name === event && old.capture === capture) {
            old.current = value
            continue
          }
          node.removeEventListener(old.name, old.listener, old.capture)
          events.delete(key)
        }
        if (value) {
          const entry = {
            name: event,
            capture,
            current: value,
            listener(event: Event) {
              const handler = entry.current
              withComponentErrorScope(() => {
                try {
                  const result = runWithOwner(owner, () =>
                    typeof handler === 'function'
                      ? handler.call(node, event)
                      : handler.handleEvent(event),
                  )
                  if (result && typeof result.then === 'function') {
                    void Promise.resolve(result).catch(error =>
                      withComponentErrorScope(() => {
                        if (!captureClaimError(error, owner)) throw error
                      }),
                    )
                  }
                } catch (error) {
                  if (!captureClaimError(error, owner)) throw error
                }
              })
            },
          }
          node.addEventListener(event, entry.listener, capture)
          events.set(key, entry)
        }
        continue
      }
      if (ignoredProp(key)) continue
      if (node.localName === 'textarea') {
        if (key === 'defaultValue') continue
        if (key === 'value') {
          if (value == null) releaseClaimedControlValue(node)
          else {
            const resetOnly =
              !initial && previous.value === value && previous.defaultValue !== props.defaultValue
            setFormControlValue(node, value, { preserve: preserveValue || resetOnly })
          }
          continue
        }
      }
      if (node.localName === 'input') {
        // A server value/checked attribute represents either a live binding or a reset default.
        if (key === 'value' || key === 'checked') {
          const fallback = key === 'value' ? 'defaultValue' : 'defaultChecked'
          if (fallback in props || (!(key in props) && fallback in previous)) continue
        }
        const input = node as HTMLInputElement
        if (key === 'defaultValue') {
          if (key in props || !('value' in props)) {
            const current = input.value
            setFormControlProperty(input, key, value)
            if ('value' in props) {
              if (preserveValue && input.value !== current) input.value = current
              setFormControlValue(input, props.value, { preserve: preserveValue })
            } else if (!initial && 'value' in previous) releaseClaimedControlValue(input)
          }
          continue
        }
        if (key === 'defaultChecked') {
          if (key in props || !('checked' in props)) {
            const current = input.checked
            setFormControlProperty(input, key, value)
            if ('checked' in props) input.checked = preserveChecked ? current : !!props.checked
          }
          continue
        }
      }
      // The select owns serialized option defaults. Removing these during
      // child claim resets selectedness before the parent can preserve edits.
      if (initial && node.localName === 'option' && key === 'selected' && !(key in props)) continue
      if (node.localName === 'select' && (key === 'value' || key === 'defaultValue')) {
        if (node.hasAttribute(key)) node.removeAttribute(key)
        continue
      }
      const optionValue = key === 'value' && node.localName === 'option'
      const previousOptionValue = optionValue ? (node as HTMLOptionElement).value : undefined
      const controlValue = key === 'value' && node.localName === 'input'
      applyHydratedAttribute(node, key, {
        value,
        previousValue: previous[key],
        present: key in props,
        initial,
        reflect: !optionValue && !controlValue && !(key === 'checked' && preserveChecked),
      })
      if (optionValue) {
        if ((node as HTMLOptionElement).value !== previousOptionValue)
          syncFormControlForMutationParent(node)
      } else if (controlValue) {
        setFormControlValue(node, value, { preserve: preserveValue })
        if (!(key in props)) releaseClaimedControlValue(node)
      }
    }
    if (node.localName === 'select' && (!selectReady || selectReady())) {
      syncSelect(node as HTMLSelectElement, props, previous, initial)
    }
    if (props.ref !== previousRef) {
      const target = props.ref
      previousRef = target
      detachRef()
      if (disposed) return
      untrack(() => {
        if (typeof target === 'function') {
          const cleanup = target(node)
          releaseRef = typeof cleanup === 'function' ? () => cleanup() : () => target(null)
        } else if (target && typeof target === 'object') {
          target.current = node
          releaseRef = () => {
            target.current = null
          }
        }
        if (disposed) detachRef()
      })
    }
    const html = rawHTML(props)
    const nextHTML = html == null ? undefined : String(html)
    if (nextHTML !== previousHTML) {
      const content = nextHTML ?? ''
      if (node.innerHTML !== content) node.innerHTML = content
      previousHTML = nextHTML
    }
    previous = { ...props }
    initial = false
  })
}
const mathNamespace = 'http://www.w3.org/1998/Math/MathML'
const mathTextElements = new Set(['mi', 'mo', 'mn', 'ms', 'mtext'])

function elementNamespace(parent: Element, tag: string) {
  if (parent.namespaceURI === svgNamespace && parent.localName !== 'foreignObject') {
    return svgNamespace
  }
  // MathML text integration points parse ordinary children using HTML rules.
  if (
    parent.namespaceURI === mathNamespace &&
    (!mathTextElements.has(parent.localName) || tag === 'mglyph' || tag === 'malignmark')
  ) {
    return mathNamespace
  }
  if (tag === 'math') return mathNamespace
  return tag === 'svg' ? svgNamespace : htmlNamespace
}

export const _$claimElement = (
  context: ClaimContext,
  id: string,
  tag: string,
  read: () => Props | null,
  children: ClaimPlan,
) => {
  const current = scoped(context, id)
  claimMarker(current, `e:${id}`)
  const parent = current.parent as Element
  const ns = elementNamespace(parent, tag)
  if (current.claim && tag === 'tr' && parent.localName === 'table') {
    const candidate = advanceSkipped(current)
    if (candidate && candidate !== current.end && isImplicitTbody(candidate)) {
      current.root.implicitTbodies.add(candidate)
      hoistTrailingOpenComments(parent, candidate)
      current.next = candidate.firstChild
    }
  }
  const node = current.claim
    ? (take(current, 1, `<${tag}>`) as Element)
    : insert(current, document.createElementNS(ns, tag))
  if (node.localName !== tag || node.namespaceURI !== ns) {
    current.next = node
    mismatch(current, `<${tag}> in ${ns}`)
  }
  if (tag === 'table' && current.claim) {
    normalizeImplicitTableBodies(node, current.root.implicitTbodies)
  }
  if (tag === 'form' && current.claim) {
    // Drop progressive controls before positioning the cursor at the first authored child.
    for (const field of node.querySelectorAll(':scope > input[data-rue-action]')) field.remove()
  }
  const childParent =
    ns === htmlNamespace && tag === 'template' ? (node as HTMLTemplateElement).content : node
  const child: ClaimContext = {
    ...current,
    parent: childParent,
    next: childParent.firstChild,
    end: null,
  }
  const snapshot = computed(() => ({ ...read() }))
  const props = untrack(() => snapshot.get())
  const pendingBefore = current.root.pending.length
  if (
    !voidTags.has(tag) &&
    !(tag === 'textarea' && (props.value != null || props.defaultValue != null)) &&
    rawHTML(props) == null
  ) {
    children(child)
    finish(child)
  }
  const pendingSelect =
    tag === 'select' && current.root.pending.length > pendingBefore && !current.root.committed
  bindProps(
    node,
    () => snapshot.get(),
    current.onElement,
    pendingSelect ? () => current.root.committed : undefined,
  )
  if (pendingSelect) {
    const owner = getCurrentOwner()!
    let disposed = false
    onOwnerCleanup(() => {
      disposed = true
    })
    current.root.after.push(() => {
      if (disposed) return
      const latest = runWithOwner(owner, () => snapshot.get())
      if (!latest) return
      syncSelect(node as HTMLSelectElement, latest, props, true)
    })
  }
  sync(context, current)
}
