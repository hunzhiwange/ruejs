import { createContext, useContext } from '@rue-js/rue'

export type StaticRenderContextValue = {
  url: string
}

// Live API examples start their requests in the browser. A build should not
// serialize stale third-party data or a transient rate-limit response.
export const recordingSiteSnapshot = () =>
  (globalThis as Record<string, unknown>).__RUE_RECORD_BLOCKS__ === true

export const isStaticMarkdownPage = () =>
  (globalThis as Record<string, unknown>).__RUE_STATIC_MARKDOWN_PAGE__ === true

export const staticRenderRouteKey = '__RUE_STATIC_RENDER_ROUTE__'
export const StaticRenderContext = createContext<StaticRenderContextValue | null>(null)

export const useStaticRenderContext = () => useContext(StaticRenderContext)

export const readStaticRenderRoute = () => {
  const route = (globalThis as Record<string, unknown>)[staticRenderRouteKey]
  return typeof route === 'string' ? route : ''
}

export const resolveStaticRenderPath = (url: string | null | undefined) => {
  if (!url) {
    return ''
  }

  try {
    const parsed = new URL(url, 'https://rue.local')
    const hashPath = parsed.hash.startsWith('#/') ? parsed.hash.slice(1) : ''
    return hashPath || parsed.pathname || '/'
  } catch {
    const path = url.split(/[?#]/, 1)[0]
    return path || '/'
  }
}
