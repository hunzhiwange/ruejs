/*
应用入口概述
- 根组件：RootApp 组合站点布局与路由视图。
- 启动流程：useApp 创建应用，挂载到 #app，并安装路由插件。
*/
import { type FC, useApp } from '@rue-js/rue'
import { I18nProvider } from '@rue-js/i18n'
import { RouterView, type HistoryLike, useRoute } from '@rue-js/router'
import i18n from './i18n'
import { withSiteSnapshot } from './siteSnapshot'
import { createAppRouter } from './router'
import SiteLayout from './pages/site/components/Layout'

/** 根应用组件：提供布局与路由视图 */
export const RootApp: FC = () => {
  const route = useRoute()

  const isRustLayers = route.get()?.path === '/rust-layers'

  return (
    <I18nProvider i18n={i18n}>
      {isRustLayers ? (
        <RouterView />
      ) : (
        <SiteLayout>
          <RouterView />
        </SiteLayout>
      )}
    </I18nProvider>
  )
}

export const createRueSiteApp = (history?: HistoryLike) => {
  const router = createAppRouter(history)
  const app = useApp(RootApp)
  app.use(router).use(i18n)
  return { app, router }
}

export const mountRueSiteApp = async (history?: HistoryLike) => {
  const target = document.querySelector('#app')
  if (!target) throw new Error('[rue] site app target #app was not found')

  const site = createRueSiteApp(history)
  // Both passes must allocate repeated blocks in the same order, including
  // shared links in the header, current route and footer.
  await site.router.isReady()
  if (!target.hasChildNodes()) {
    site.app.mount(target)
    return site
  }
  if (target.querySelector('#doc-body:not([data-site-markdown])')) {
    const { prepareDocMdx } = await import('./pages/site/docMdxModules')
    await prepareDocMdx(location.pathname)
  }
  withSiteSnapshot(target, () => site.app.mount(target))
  return site
}

if (!import.meta.env.SSR) {
  if (/^\/page\/?$/.test(location.pathname) && new URLSearchParams(location.search).has('search')) {
    location.replace('/search/')
  } else {
    void mountRueSiteApp()
  }
}
