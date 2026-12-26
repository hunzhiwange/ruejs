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

type CssTrack = { name: string; timeout: number; activeTime: number }

const shorthandTracks = (shorthand: string, type: TransitionType): CssTrack[] =>
  splitTopLevelComma(shorthand).map(part => {
    // Some DOM implementations expose only the shorthand, including timing functions with spaces.
    const tokens = part.match(/(?:[^\s("']+|\([^)]*\)|"[^"]*"|'[^']*')+/g) ?? []
    const times = tokens.filter(token => CSS_TIME_TOKEN_RE.test(token)).map(parseTimeMs)
    let name = type === 'transition' ? 'all' : 'none'
    let iterations = 1
    for (const token of tokens) {
      if (
        CSS_TIME_TOKEN_RE.test(token) ||
        token.includes('(') ||
        /^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/.test(token)
      )
        continue
      if (type === 'animation') {
        if (token === 'infinite' || Number.isFinite(Number(token))) {
          iterations = token === 'infinite' ? Infinity : Number(token)
          continue
        }
        if (
          /^(normal|reverse|alternate|alternate-reverse|forwards|backwards|both|running|paused)$/.test(
            token,
          )
        )
          continue
      } else if (token === 'normal' || token === 'allow-discrete') continue
      name = token
    }
    const activeTime = (times[0] ?? 0) * iterations
    return { name, activeTime, timeout: activeTime + (times[1] ?? 0) }
  })

const resolveCssTracks = (styles: CSSStyleDeclaration, type: TransitionType): CssTrack[] => {
  const animation = type === 'animation'
  const durations = (animation ? styles.animationDuration : styles.transitionDuration)
    ?.split(',')
    .map(parseTimeMs) ?? [0]
  const shorthand = styles[type]
  if (shorthand && durations.every(value => value === 0)) return shorthandTracks(shorthand, type)
  const delays = (animation ? styles.animationDelay : styles.transitionDelay)
    ?.split(',')
    .map(parseTimeMs) ?? [0]
  const iterations = styles.animationIterationCount?.split(',').map(Number) ?? [1]
  const rawNames = animation ? styles.animationName : styles.transitionProperty
  const names = rawNames
    ? splitTopLevelComma(rawNames)
    : durations.map(() => (animation ? '' : 'all'))
  return names.map((rawName, i) => {
    const activeTime =
      durations[i % durations.length] * (animation ? iterations[i % iterations.length] : 1)
    return { name: rawName.trim(), activeTime, timeout: activeTime + delays[i % delays.length] }
  })
}

const getComputedStyles = (element: HTMLElement): CSSStyleDeclaration | undefined => {
  const view =
    element.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : undefined)
  if (view == null || typeof view.getComputedStyle !== 'function') return undefined
  return view.getComputedStyle(element)
}

const resolveCssTransitionInfo = (element: HTMLElement, expectedType?: TransitionType) => {
  const styles = getComputedStyles(element)
  const info = (type: TransitionType) => {
    const tracks = styles ? resolveCssTracks(styles, type) : []
    const pending = tracks.filter(
      (track, i) =>
        track.name !== 'none' &&
        Number.isFinite(track.timeout) &&
        track.timeout > 0 &&
        (type === 'animation' ||
          !tracks.slice(i + 1).some(later => later.name === track.name || later.name === 'all')),
    )
    return { type, pending, timeout: Math.max(0, ...pending.map(track => track.timeout)) }
  }
  if (expectedType) return info(expectedType)
  const transition = info('transition')
  const animation = info('animation')
  return transition.timeout >= animation.timeout ? transition : animation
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
      if (info.timeout > 0 || props.type !== undefined) {
        const endEvent = info.type === 'transition' ? 'transitionend' : 'animationend'
        if (
          typeof element.addEventListener === 'function' &&
          typeof element.removeEventListener === 'function'
        ) {
          const { pending } = info
          const single = pending.length === 1
          const onEnd = (event: Event) => {
            const end = event as TransitionEvent & AnimationEvent
            if (settled || end.target !== element || end.pseudoElement) return
            const name = info.type === 'transition' ? end.propertyName : end.animationName
            if (pending.length) {
              const index =
                !name && single
                  ? 0
                  : pending.findIndex(
                      track =>
                        // A wildcard can cover several changed properties. Its deadline
                        // remains authoritative when the property set is unknown.
                        track.name === name &&
                        (end.elapsedTime == null ||
                          Math.abs(track.activeTime - end.elapsedTime * 1000) < 1),
                    )
              if (index < 0) return
              pending.splice(index, 1)
              if (pending.length) return
            }
            finish()
          }
          element.addEventListener(endEvent, onEnd)
          stopEndListener = () => element.removeEventListener(endEvent, onEnd)
        }
        timer = setTimeout(finish, info.timeout > 0 ? info.timeout + CSS_END_FALLBACK_BUFFER_MS : 0)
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
