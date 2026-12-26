import type { BuiltinProps } from './shared'
import type { CompiledBlock } from '../types'

type TransitionDuration = number | { enter?: number; leave?: number }
type TransitionType = 'transition' | 'animation'

export interface CompiledTransitionProps extends BuiltinProps {
  childKey?: unknown
  name?: string
  type?: TransitionType
  css?: boolean
  appear?: boolean
  mode?: 'default' | 'out-in' | 'in-out'
  duration?: TransitionDuration
  enterFromClass?: string
  enterActiveClass?: string
  enterToClass?: string
  leaveFromClass?: string
  leaveActiveClass?: string
  leaveToClass?: string
  appearFromClass?: string
  appearActiveClass?: string
  appearToClass?: string
  onBeforeEnter?: (element: HTMLElement) => void
  onEnter?: (element: HTMLElement, done: () => void) => void
  onAfterEnter?: (element: HTMLElement) => void
  onEnterCancelled?: (element: HTMLElement) => void
  onBeforeLeave?: (element: HTMLElement) => void
  onLeave?: (element: HTMLElement, done: () => void) => void
  onAfterLeave?: (element: HTMLElement) => void
  onLeaveCancelled?: (element: HTMLElement) => void
  onBeforeAppear?: (element: HTMLElement) => void
  onAppear?: (element: HTMLElement, done: () => void) => void
  onAfterAppear?: (element: HTMLElement) => void
  onAppearCancelled?: (element: HTMLElement) => void
}

export type ActiveTransition = { cancel(): void }

const CSS_TIME_TOKEN_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))(ms|s)$/i
const CSS_END_FALLBACK_BUFFER_MS = 50

const splitClasses = (value: string | undefined): string[] =>
  value == null ? [] : value.trim().split(/\s+/).filter(Boolean)

const addClasses = (element: HTMLElement, tokens: readonly string[]): void => {
  if (tokens.length > 0 && element.classList) element.classList.add(...tokens)
}

const removeClasses = (element: HTMLElement, tokens: readonly string[]): void => {
  if (tokens.length > 0 && element.classList) element.classList.remove(...tokens)
}

const parseTimeMs = (token: string): number => {
  const match = CSS_TIME_TOKEN_RE.exec(token.trim())
  if (!match) return 0
  const value = Number(match[1])
  if (!Number.isFinite(value)) return 0
  return match[2].toLowerCase() === 'ms' ? value : value * 1000
}

const splitTopLevelComma = (value: string): string[] => {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '(') depth++
    else if (ch === ')' && depth > 0) depth--
    else if (ch === ',' && depth === 0) {
      parts.push(value.slice(start, i))
      start = i + 1
    }
  }
  parts.push(value.slice(start))
  return parts
}

const resolveLonghandTimeout = (
  durationsRaw: string | undefined,
  delaysRaw: string | undefined,
): number => {
  if (!durationsRaw) return 0
  const durations = durationsRaw.split(',').map(parseTimeMs)
  const delays = delaysRaw ? delaysRaw.split(',').map(parseTimeMs) : [0]
  let max = 0
  for (let i = 0; i < durations.length; i++) {
    const duration = Math.max(0, durations[i] ?? 0)
    const delay = delays[i % delays.length] ?? 0
    const total = duration + delay
    if (total > max) max = total
  }
  return max
}

const parseShorthandTimeout = (shorthand: string | undefined): number => {
  if (!shorthand) return 0
  let max = 0
  for (const part of splitTopLevelComma(shorthand)) {
    const tokens = part.trim().split(/\s+/)
    let duration: number | undefined
    let delay = 0
    for (const token of tokens) {
      if (!CSS_TIME_TOKEN_RE.test(token)) continue
      const ms = parseTimeMs(token)
      if (duration === undefined) duration = Math.max(0, ms)
      else {
        delay = ms
        break
      }
    }
    if (duration !== undefined) {
      const total = duration + delay
      if (total > max) max = total
    }
  }
  return max
}

const getComputedStyles = (element: HTMLElement): CSSStyleDeclaration | undefined => {
  const view =
    element.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : undefined)
  if (view == null || typeof view.getComputedStyle !== 'function') return undefined
  return view.getComputedStyle(element)
}

const resolveCssTransitionInfo = (
  element: HTMLElement,
  expectedType?: TransitionType,
): { type: TransitionType | null; timeout: number } => {
  const styles = getComputedStyles(element)
  const transitionLonghand = resolveLonghandTimeout(
    styles?.transitionDuration,
    styles?.transitionDelay,
  )
  const transitionTimeout =
    transitionLonghand > 0
      ? transitionLonghand
      : parseShorthandTimeout(styles?.transition || element.style?.transition)
  const animationLonghand = resolveLonghandTimeout(
    styles?.animationDuration,
    styles?.animationDelay,
  )
  const animationTimeout =
    animationLonghand > 0
      ? animationLonghand
      : parseShorthandTimeout(styles?.animation || element.style?.animation)

  if (expectedType === 'transition') {
    return transitionTimeout > 0
      ? { type: 'transition', timeout: transitionTimeout }
      : { type: null, timeout: 0 }
  }
  if (expectedType === 'animation') {
    return animationTimeout > 0
      ? { type: 'animation', timeout: animationTimeout }
      : { type: null, timeout: 0 }
  }
  if (transitionTimeout === 0 && animationTimeout === 0) {
    return { type: null, timeout: 0 }
  }
  return transitionTimeout >= animationTimeout
    ? { type: 'transition', timeout: transitionTimeout }
    : { type: 'animation', timeout: animationTimeout }
}

const resolveExplicitDuration = (
  duration: TransitionDuration | undefined,
  phase: 'enter' | 'leave',
): number | undefined => {
  if (duration == null) return undefined
  const value = typeof duration === 'number' ? duration : duration[phase]
  if (value == null) return undefined
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

export const firstElement = (block: CompiledBlock | undefined): HTMLElement | undefined => {
  if (block == null) return undefined
  let node: Node | null = block.first
  while (node != null) {
    if (node.nodeType === Node.ELEMENT_NODE) return node as HTMLElement
    if (node === block.last) return undefined
    node = node.nextSibling
  }
  return undefined
}

export const transitionTime = (
  duration: TransitionDuration | undefined,
  phase: 'enter' | 'leave',
): number => Math.max(0, typeof duration === 'number' ? duration : Number(duration?.[phase] ?? 0))

export const runTransitionPhase = (
  element: HTMLElement,
  props: CompiledTransitionProps,
  phase: 'enter' | 'appear' | 'leave',
  done: () => void,
): ActiveTransition => {
  const entering = phase !== 'leave'
  const name = props.name ?? 'rue'
  const fromTokens = splitClasses(
    phase === 'appear'
      ? (props.appearFromClass ?? props.enterFromClass ?? `${name}-enter-from`)
      : phase === 'enter'
        ? (props.enterFromClass ?? `${name}-enter-from`)
        : (props.leaveFromClass ?? `${name}-leave-from`),
  )
  const activeTokens = splitClasses(
    phase === 'appear'
      ? (props.appearActiveClass ?? props.enterActiveClass ?? `${name}-enter-active`)
      : phase === 'enter'
        ? (props.enterActiveClass ?? `${name}-enter-active`)
        : (props.leaveActiveClass ?? `${name}-leave-active`),
  )
  const toTokens = splitClasses(
    phase === 'appear'
      ? (props.appearToClass ?? props.enterToClass ?? `${name}-enter-to`)
      : phase === 'enter'
        ? (props.enterToClass ?? `${name}-enter-to`)
        : (props.leaveToClass ?? `${name}-leave-to`),
  )
  const before =
    phase === 'appear' ? props.onBeforeAppear : entering ? props.onBeforeEnter : props.onBeforeLeave
  const hook = phase === 'appear' ? props.onAppear : entering ? props.onEnter : props.onLeave
  const after =
    phase === 'appear' ? props.onAfterAppear : entering ? props.onAfterEnter : props.onAfterLeave
  const cancelled =
    phase === 'appear'
      ? props.onAppearCancelled
      : entering
        ? props.onEnterCancelled
        : props.onLeaveCancelled
  let settled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame: number | undefined
  let frameTimer: ReturnType<typeof setTimeout> | undefined
  let stopEndListener: (() => void) | undefined
  const cleanup = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (frame !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(frame)
      frame = undefined
    }
    if (frameTimer !== undefined) {
      clearTimeout(frameTimer)
      frameTimer = undefined
    }
    if (stopEndListener !== undefined) {
      stopEndListener()
      stopEndListener = undefined
    }
    if (props.css !== false) {
      removeClasses(element, fromTokens)
      removeClasses(element, activeTokens)
      removeClasses(element, toTokens)
    }
  }
  const finish = () => {
    if (settled) return
    settled = true
    cleanup()
    after?.(element)
    done()
  }
  before?.(element)
  if (props.css !== false) {
    addClasses(element, fromTokens)
    addClasses(element, activeTokens)
    const advance = () => {
      frame = undefined
      frameTimer = undefined
      if (settled) return
      removeClasses(element, fromTokens)
      addClasses(element, toTokens)
    }
    if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(advance)
    else frameTimer = setTimeout(advance, 0)
  }
  if (hook != null) {
    hook(element, finish)
  } else {
    const explicitDuration = resolveExplicitDuration(props.duration, entering ? 'enter' : 'leave')
    if (explicitDuration !== undefined) {
      timer = setTimeout(finish, explicitDuration)
    } else if (props.css !== false) {
      const info = resolveCssTransitionInfo(element, props.type)
      if (info.type !== null && info.timeout > 0) {
        const endEvent = info.type === 'transition' ? 'transitionend' : 'animationend'
        if (
          typeof element.addEventListener === 'function' &&
          typeof element.removeEventListener === 'function'
        ) {
          const onEnd = (event: Event) => {
            if (settled || event.target !== element) return
            finish()
          }
          element.addEventListener(endEvent, onEnd)
          stopEndListener = () => element.removeEventListener(endEvent, onEnd)
        }
        timer = setTimeout(finish, info.timeout + CSS_END_FALLBACK_BUFFER_MS)
      } else {
        timer = setTimeout(finish, 0)
      }
    } else {
      timer = setTimeout(finish, 0)
    }
  }
  return {
    cancel() {
      if (settled) return
      settled = true
      cleanup()
      cancelled?.(element)
    },
  }
}
