import type { NavigationLifecycleType } from './navigation-lifecycle'
import type { Route } from './index'

export type RouterScrollPosition = {
  left: number
  top: number
  behavior?: ScrollBehavior
}

export type RouterScrollResult = false | void | RouterScrollPosition | string | Element

export type RouterScrollBehavior = (
  to: Route,
  from: Route,
  savedPosition: RouterScrollPosition | null,
) => RouterScrollResult | Promise<RouterScrollResult>

type ScrollNavigation = {
  to: Route
  from: Route
  type: NavigationLifecycleType
  href: string
  savedPosition: RouterScrollPosition | null
  isCurrent: () => boolean
}

const getWindowScrollPosition = (): RouterScrollPosition => ({
  left: typeof window === 'undefined' ? 0 : window.scrollX,
  top: typeof window === 'undefined' ? 0 : window.scrollY,
})

const findHashTarget = (href: string) => {
  if (typeof document === 'undefined') {
    return null
  }
  const hashIndex = href.indexOf('#')
  if (hashIndex < 0 || hashIndex === href.length - 1) {
    return null
  }
  let targetName: string
  try {
    targetName = decodeURIComponent(href.slice(hashIndex + 1))
  } catch {
    return null
  }
  if (!targetName) {
    return null
  }
  return (
    document.getElementById(targetName) ||
    Array.from(document.getElementsByName(targetName)).find(
      (element): element is HTMLElement => element instanceof HTMLElement,
    ) ||
    null
  )
}

const resolveSelector = (selector: string) => {
  if (typeof document === 'undefined') {
    return null
  }
  try {
    return document.querySelector(selector)
  } catch {
    return null
  }
}

const applyScrollResult = (result: RouterScrollResult) => {
  if (result === false || result == null || typeof window === 'undefined') {
    return
  }
  if (typeof result === 'string') {
    resolveSelector(result)?.scrollIntoView()
    return
  }
  if (typeof (result as Element).scrollIntoView === 'function') {
    ;(result as Element).scrollIntoView()
    return
  }
  const position = result as RouterScrollPosition
  const options: ScrollToOptions = { left: position.left, top: position.top }
  if (position.behavior) {
    options.behavior = position.behavior
  }
  window.scrollTo(options)
}

type ScrollEntry = {
  href: string
  position: number
  scroll: RouterScrollPosition | null
}

export const createRouterScrollManager = (
  initialHref: string,
  scrollBehavior?: RouterScrollBehavior,
) => {
  let current: ScrollEntry = { href: initialHref, position: 0, scroll: null }
  let committed = current
  const entries = new Map([[0, current]])
  let lastPosition = 0

  return {
    // History can move again while guards for the previous entry are still pending.
    move(type: NavigationLifecycleType, href: string, delta?: number) {
      if (type === 'replace') {
        current.href = href
        return
      }
      if (type === 'pop') {
        const position = delta == null ? undefined : current.position + delta
        // Custom histories may omit deltas. Reuse a known matching entry when possible.
        const known =
          position === undefined
            ? current.href === href
              ? current
              : Array.from(entries.values()).find(entry => entry.href === href)
            : entries.get(position)
        if (known?.href === href) {
          current = known
          return
        }
        current = { href, position: position ?? lastPosition + 1, scroll: null }
      } else {
        if (current.position < lastPosition) {
          for (const position of entries.keys()) {
            if (position > current.position) entries.delete(position)
          }
          lastPosition = current.position
        }
        current = { href, position: current.position + 1, scroll: null }
      }
      entries.set(current.position, current)
      lastPosition = Math.max(lastPosition, current.position)
    },
    // 查询写入已生效，直接保存离开条目的滚动位置，不触发页面滚动。
    commitQuery(method: 'push' | 'replace', href: string) {
      this.move(method, href)
      this.commit()
    },
    isCommitted: () => current === committed,
    deltaFromCommit: () => current.position - committed.position,
    rollback() {
      current = committed
    },
    commit() {
      if (typeof window !== 'undefined' && committed !== current) {
        committed.scroll = getWindowScrollPosition()
      }
      committed = current
      return current.scroll
    },
    async scroll(navigation: ScrollNavigation) {
      if (typeof window === 'undefined') return
      const savedPosition = navigation.type === 'pop' ? navigation.savedPosition : null
      const result = scrollBehavior
        ? await scrollBehavior(navigation.to, navigation.from, savedPosition)
        : (savedPosition ?? findHashTarget(navigation.href) ?? { left: 0, top: 0 })
      if (navigation.isCurrent()) applyScrollResult(result)
    },
  }
}
