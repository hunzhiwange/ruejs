export type RouterViewTransitionsOptions = {
  skipWhenReducedMotion?: boolean
}

export type RouterViewTransitionsConfig = boolean | RouterViewTransitionsOptions

const prefersReducedMotion = () => {
  const matchMedia = (
    globalThis as typeof globalThis & {
      matchMedia?: (query: string) => MediaQueryList
    }
  ).matchMedia
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export const createRouterViewTransitionRunner = (config?: RouterViewTransitionsConfig) => {
  const enabled = config === true || (typeof config === 'object' && config != null)
  const skipWhenReducedMotion =
    typeof config === 'object' ? config.skipWhenReducedMotion !== false : true

  return <T = void>(update: () => T, shouldSkip?: () => boolean): Promise<T> => {
    const startViewTransition =
      typeof document === 'undefined'
        ? undefined
        : (
            document as Document & {
              startViewTransition?: (callback: () => void) => {
                updateCallbackDone?: Promise<unknown>
              }
            }
          ).startViewTransition

    if (
      !enabled ||
      typeof startViewTransition !== 'function' ||
      (skipWhenReducedMotion && prefersReducedMotion()) ||
      shouldSkip?.()
    ) {
      return Promise.resolve(update())
    }

    return new Promise<T>(resolve => {
      let committed = false
      const commitOnce = () => {
        if (committed) {
          return
        }
        committed = true
        resolve(update())
      }

      try {
        const transition = startViewTransition.call(document, commitOnce)
        void transition?.updateCallbackDone?.catch(commitOnce)
      } catch {
        commitOnce()
      }
    })
  }
}
