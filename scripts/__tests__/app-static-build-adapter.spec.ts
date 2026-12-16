// @vitest-environment jsdom

import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  classifyDocRoute,
  collectClientRuntimeAssets,
  createAppStaticRouteProgressReporter,
  createAppStaticRouteRenderers,
  createDocRouteSourceMap,
  createRouteHtml,
  cleanupAppStaticBuildTempDirs,
  extractStaticAppRouteInfo,
  isProcessAlive,
  prerenderAppRoute,
  runAppStaticRouteStage,
} from '../app-static-build.mjs'
import { findDocSources } from '../doc-source-utils.mjs'
import { resolveStaticPreviewFile } from '@rue-js/server-renderer/static'

const tempDirs: string[] = []

const createTempDir = async (prefix: string) => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const writeTempFile = async (root: string, relativePath: string, content: string) => {
  const file = path.join(root, relativePath)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content)
  return file
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('app static build adapter', () => {
  it('extracts only concrete absolute application routes for client snapshots', () => {
    const result = extractStaticAppRouteInfo(`
      const routes = [
        { path: '/', component: Home },
        { path: '/design/button', component: Button },
        { path: '/guide/:path(.*)', component: Guide },
        { path: 'child', component: Child },
      ]
    `)

    expect(result.staticRoutes).toEqual(['/', '/design/button'])
    expect([...result.appClientRoutes]).toEqual(['/', '/design/button'])
  })

  it('reports the route-stage start and every completed route', () => {
    const lines: string[] = []
    const reportProgress = createAppStaticRouteProgressReporter({
      concurrency: 2,
      totalRoutes: 3,
      writeLine: line => lines.push(line),
    })

    reportProgress({ completedRoutes: 1, totalRoutes: 3, kind: 'static', route: '/guide' })
    reportProgress({ completedRoutes: 2, totalRoutes: 3, kind: 'ssr', route: '/examples' })
    reportProgress({ completedRoutes: 3, totalRoutes: 3, kind: 'failed', route: '/broken' })

    expect(lines).toEqual([
      '[app-static-build] Rendering 3 static route(s) with 2 SSR worker(s)...',
      '[app-static-build] [1/3] static /guide',
      '[app-static-build] [2/3] ssr /examples',
      '[app-static-build] [3/3] failed /broken',
    ])
  })

  it('uses the SSR pool for server rendering while keeping client snapshots one-shot', async () => {
    const renderOutDir = await createTempDir('rue-app-static-renderers-')
    const pool = {
      render: vi.fn(async ({ route }: { route: string }) => `<main>${route}</main>`),
    }
    const snapshotRoute = vi.fn(async () => '<main>snapshot</main>')
    const renderers = createAppStaticRouteRenderers({ pool, renderOutDir, snapshotRoute })

    await expect(renderers.renderRoute('/ssr', 1)).resolves.toBe('<main>/ssr</main>')
    await expect(renderers.snapshotRoute('/fallback', 3)).resolves.toBe('<main>snapshot</main>')

    expect(pool.render).toHaveBeenCalledTimes(1)
    expect(pool.render).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ label: 'SSR', route: '/ssr' }),
    )
    expect(snapshotRoute).toHaveBeenCalledOnce()
    expect(snapshotRoute).toHaveBeenCalledWith('/fallback', 3)
  })

  it('always closes the route-stage worker pool', async () => {
    const close = vi.fn(async () => undefined)
    const createPool = vi.fn(() => ({ close }))

    await expect(runAppStaticRouteStage({ createPool, run: async pool => pool })).resolves.toEqual({
      close,
    })
    expect(createPool).toHaveBeenCalledWith(
      expect.objectContaining({ maxTaskRetries: 1, maxTasksPerWorker: 16 }),
    )
    expect(close).toHaveBeenCalledOnce()

    close.mockClear()
    await expect(
      runAppStaticRouteStage({
        createPool,
        run: async () => {
          throw new Error('route stage failed')
        },
      }),
    ).rejects.toThrow('route stage failed')
    expect(close).toHaveBeenCalledOnce()
  })

  it('detects whether a static build lock owner process is still alive', () => {
    expect(
      isProcessAlive(42, (pid, signal) => {
        expect(pid).toBe(42)
        expect(signal).toBe(0)
      }),
    ).toBe(true)

    expect(
      isProcessAlive(42, () => {
        throw Object.assign(new Error('missing process'), { code: 'ESRCH' })
      }),
    ).toBe(false)

    expect(
      isProcessAlive(42, () => {
        throw Object.assign(new Error('permission denied'), { code: 'EPERM' })
      }),
    ).toBe(true)
    expect(isProcessAlive(0)).toBe(false)
  })

  it('cleans stale app static build directories before a new build', async () => {
    const tempRootDir = await createTempDir('rue-app-static-cleanup-')
    const staleDir = path.join(tempRootDir, 'app-static-build-123-stale')
    const secondStaleDir = path.join(tempRootDir, 'app-static-build-456-stale')
    const keepDir = path.join(tempRootDir, 'app-static-build-789-current')
    const unrelatedDir = path.join(tempRootDir, 'other-task')
    await Promise.all([staleDir, secondStaleDir, keepDir, unrelatedDir].map(dir => mkdir(dir)))

    await cleanupAppStaticBuildTempDirs({ tempRootDir, keepDir })

    await expect(stat(staleDir)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(secondStaleDir)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(keepDir)).resolves.toBeDefined()
    await expect(stat(unrelatedDir)).resolves.toBeDefined()
  })

  it('collects independent named client entry closures using the resolved base URL', () => {
    const entryFile = path.resolve('/project/app/app.tsx')
    const bundle = {
      'assets/main.js': {
        type: 'chunk',
        fileName: 'assets/main.js',
        facadeModuleId: path.resolve('/project/index.html'),
        moduleIds: [path.resolve('/project/index.html'), `${entryFile}?rue-entry`],
        imports: ['assets/runtime.js'],
        dynamicImports: ['assets/lazy.js'],
      },
      'assets/runtime.js': {
        type: 'chunk',
        fileName: 'assets/runtime.js',
        facadeModuleId: null,
        imports: ['assets/shared.js'],
        dynamicImports: [],
      },
      'assets/shared.js': {
        type: 'chunk',
        fileName: 'assets/shared.js',
        facadeModuleId: null,
        imports: [],
        dynamicImports: [],
      },
      'assets/lazy.js': {
        type: 'chunk',
        fileName: 'assets/lazy.js',
        facadeModuleId: null,
        imports: [],
        dynamicImports: [],
      },
      'assets/islands.js': {
        type: 'chunk',
        fileName: 'assets/islands.js',
        facadeModuleId: '\0virtual:rue-island-client',
        moduleIds: ['\0virtual:rue-island-client'],
        imports: ['assets/island-runtime.js', 'assets/shared.js'],
        dynamicImports: [],
      },
      'assets/island-runtime.js': {
        type: 'chunk',
        fileName: 'assets/island-runtime.js',
        facadeModuleId: null,
        imports: [],
        dynamicImports: [],
      },
      'assets/main.css': {
        type: 'asset',
        fileName: 'assets/main.css',
      },
    }

    const graphs = collectClientRuntimeAssets(
      bundle,
      { app: entryFile, islands: 'virtual:rue-island-client' },
      '/docs/',
    )

    expect(graphs.app.entry).toBe('/docs/assets/main.js')
    expect([...graphs.app.assets].sort()).toEqual([
      '/docs/assets/main.js',
      '/docs/assets/runtime.js',
      '/docs/assets/shared.js',
    ])
    expect(graphs.islands.entry).toBe('/docs/assets/islands.js')
    expect([...graphs.islands.assets].sort()).toEqual([
      '/docs/assets/island-runtime.js',
      '/docs/assets/islands.js',
      '/docs/assets/shared.js',
    ])
    expect(() => collectClientRuntimeAssets(bundle, '/project/app/missing.tsx', '/')).toThrow(
      /client entry chunk/i,
    )
  })

  it('classifies docs routes from a real docs source map', async () => {
    const docsDir = await createTempDir('rue-app-static-docs-')
    await writeTempFile(docsDir, 'guide/static-doc.md', '# Static document\n')
    await writeTempFile(docsDir, 'guide/interactive-doc.mdx', '# Interactive document\n')

    const sourceMap = createDocRouteSourceMap(await findDocSources(docsDir))

    expect(classifyDocRoute('/guide/guide/static-doc?tab=pnpm#install', sourceMap)).toEqual(
      expect.objectContaining({
        docId: 'guide/static-doc',
        extension: '.md',
        renderKind: 'static-snapshot',
      }),
    )
    expect(classifyDocRoute('/guide/guide/interactive-doc', sourceMap)).toEqual(
      expect.objectContaining({
        docId: 'guide/interactive-doc',
        extension: '.mdx',
        renderKind: 'static-snapshot',
      }),
    )
    expect(classifyDocRoute('/guide/guide/missing-doc', sourceMap)).toBeNull()
    expect(classifyDocRoute('/guide/%2Fescaped', sourceMap)).toBeNull()
    expect(classifyDocRoute('/guide/bad%00doc', sourceMap)).toBeNull()
  })

  it('preserves the existing fallback for an empty application snapshot', async () => {
    await expect(
      prerenderAppRoute({
        route: '/settings',
        routeIndex: 0,
        appClientRoutes: new Set(['/settings']),
        docSourcesByDocId: new Map(),
        renderers: { snapshotRoute: async () => '' },
      }),
    ).resolves.toBeNull()
  })

  it('renders the complete route for markdown and MDX documents, including their layouts', async () => {
    const docsDir = await createTempDir('rue-app-static-doc-layout-')
    await writeTempFile(
      docsDir,
      'guide/plain.md',
      '# Plain document\n\n```ts\nconst answer = 42\n```',
    )
    await writeTempFile(docsDir, 'guide/components.mdx', '# MDX document')
    const docSourcesByDocId = createDocRouteSourceMap(await findDocSources(docsDir))
    const html = '<aside data-rue-client-mode="app">Search</aside><article>Document</article>'
    const renderers = {
      snapshotRoute: vi.fn(async (_route: string, _routeIndex: number, _docHtml?: string) => html),
    }

    for (const [routeIndex, route] of ['/guide/guide/plain', '/guide/guide/components'].entries()) {
      await expect(
        prerenderAppRoute({
          route,
          routeIndex,
          docSourcesByDocId,
          appClientRoutes: new Set(),
          renderers,
        }),
      ).resolves.toEqual({ html, renderKind: 'static-snapshot' })
      if (route.endsWith('/plain')) {
        expect(renderers.snapshotRoute).toHaveBeenLastCalledWith(
          route,
          routeIndex,
          expect.stringContaining('Plain document'),
        )
        const docHtml = renderers.snapshotRoute.mock.calls.at(-1)![2]
        expect(docHtml).toContain('copy-code-btn')
        expect(docHtml).toContain('pre class="shiki')
      } else {
        expect(renderers.snapshotRoute).toHaveBeenLastCalledWith(route, routeIndex)
      }
    }
    await expect(
      prerenderAppRoute({
        route: '/unmatched',
        routeIndex: 2,
        docSourcesByDocId,
        appClientRoutes: new Set(),
        renderers,
      }),
    ).resolves.toBeNull()

    renderers.snapshotRoute.mockRejectedValueOnce(new Error('layout failed'))
    await expect(
      prerenderAppRoute({
        route: '/guide/guide/plain',
        routeIndex: 3,
        docSourcesByDocId,
        appClientRoutes: new Set(),
        renderers,
      }),
    ).rejects.toThrow('layout failed')

    renderers.snapshotRoute.mockResolvedValueOnce('')
    await expect(
      prerenderAppRoute({
        route: '/guide/guide/plain',
        routeIndex: 4,
        docSourcesByDocId,
        appClientRoutes: new Set(),
        renderers,
      }),
    ).rejects.toThrow('snapshot was empty')
  })

  it('keeps the inline theme script without loading the app on static articles', () => {
    const template = `<html lang="zh-CN"><head>
      <script data-rue-theme-init>initTheme()</script>
      <link rel="stylesheet" href="/site.css">
      <link rel="modulepreload" href="/runtime.js">
      <script type="module" src="/app.js"></script>
    </head><body><div id="app"></div></body></html>`
    const render = (body: string) =>
      createRouteHtml(template, body, 'static-snapshot', '/page/about/privacy', new Set(), {
        app: { entry: '/app.js', assets: new Set(['/app.js', '/runtime.js']) },
        copy: { entry: '/copy.js', assets: new Set(['/copy.js']) },
        docs: { entry: '/tabs.js', assets: new Set(['/tabs.js']) },
      })

    const plain = render('<!--rue:component--><article>Policy</article><!--/rue:component-->')
    expect(plain).toContain('<article>Policy</article>')
    expect(plain).toContain('data-theme="luxury"')
    expect(plain).toContain('/site.css')
    expect(plain).toContain('<script data-rue-theme-init>initTheme()</script>')
    expect(plain).not.toMatch(/<script[^>]*src=|modulepreload|rue:component/)

    const code = render('<button class="copy-code-btn absolute">Copy</button>')
    expect(code).toContain('/copy.js')
    expect(code).toContain('initTheme()')
    expect(code).not.toMatch(/app\.js|runtime\.js/)

    expect(code).not.toContain('/tabs.js')
    const both = render('<div data-rue-doc-code-tabs><button class="copy-code-btn"></button></div>')
    expect(both).toContain('/copy.js')
    expect(both).toContain('/tabs.js')

    const interactive = render('<article data-rue-client-mode="app">MDX</article>')
    expect(interactive).toContain('initTheme()')
    expect(interactive).toContain('/app.js')
    expect(interactive).not.toContain('/copy.js')
  })

  it('injects exact none/islands/docs/app graphs while preserving user-owned head assets', () => {
    const clientEntries = {
      app: {
        entry: '/assets/app.js',
        assets: new Set(['/assets/app.js', '/assets/runtime.js', '/assets/shared.js']),
      },
      islands: {
        entry: '/assets/islands.js',
        assets: new Set(['/assets/islands.js', '/assets/island-runtime.js', '/assets/shared.js']),
      },
      docs: {
        entry: '/assets/docs.js',
        assets: new Set(['/assets/docs.js', '/assets/docs-runtime.js', '/assets/shared.js']),
      },
    }
    const template = `<!doctype html>
<html lang="en">
  <head>
    <link rel="modulepreload" crossorigin href="/assets/runtime.js">
    <link rel="modulepreload" crossorigin href="/assets/shared.js">
    <link rel="modulepreload" href="/assets/user-module.js">
    <link rel="stylesheet" href="/assets/app.css">
    <script>localStorage.getItem("rue.theme")</script>
    <script type="module" crossorigin src="/assets/app.js"></script>
    <script type="module" src="/assets/user-module.js"></script>
  </head>
  <body>
    <div id="app"></div>
    <script nomodule src="/legacy.js"></script>
  </body>
</html>`

    const noneHtml = createRouteHtml(
      template,
      '<main>Static markdown</main>',
      'static-doc',
      '/guide/guide/static-doc',
      new Set(),
      clientEntries,
    )
    const islandsHtml = createRouteHtml(
      template,
      '<main><rue-island data-rue-id="counter"></rue-island></main>',
      'ssr-prerender',
      '/guide/guide/interactive-doc?tab=pnpm',
      new Set(),
      clientEntries,
    )
    const appHtml = createRouteHtml(
      template,
      '<main>Interactive SSR</main>',
      'ssr-prerender',
      '/guide/guide/interactive-doc',
      new Set(['/guide/guide/interactive-doc']),
      clientEntries,
    )
    const docsHtml = createRouteHtml(
      template,
      '<main><div data-rue-doc-code-tabs>Tabs</div></main>',
      'ssr-prerender',
      '/guide/guide/quick-start',
      new Set(),
      clientEntries,
    )
    const composedHtml = createRouteHtml(
      template,
      '<main><rue-island></rue-island><div data-rue-doc-code-tabs>Tabs</div></main>',
      'ssr-prerender',
      '/guide/guide/islands-and-tabs',
      new Set(),
      clientEntries,
    )

    for (const html of [noneHtml, islandsHtml, docsHtml, composedHtml, appHtml]) {
      expect(html).toContain('<html lang="en">')
      expect(html).toContain('<link rel="stylesheet" href="/assets/app.css">')
      expect(html).toContain('<script nomodule src="/legacy.js"></script>')
      expect(html).toContain('rue.theme')
      expect(html).toContain('/assets/user-module.js')
    }

    expect(noneHtml).toContain('<div id="app"><main>Static markdown</main></div>')
    expect(noneHtml).not.toContain('/assets/app.js')
    expect(noneHtml).not.toContain('/assets/runtime.js')
    expect(noneHtml).not.toContain('/assets/islands.js')
    expect(noneHtml).not.toContain('/assets/shared.js')
    expect(noneHtml).not.toContain('/assets/docs.js')

    expect(islandsHtml).toContain('<rue-island data-rue-id="counter">')
    expect(islandsHtml).not.toContain('/assets/app.js')
    expect(islandsHtml).not.toContain('/assets/runtime.js')
    expect(islandsHtml).toContain('/assets/islands.js')
    expect(islandsHtml).toContain('/assets/island-runtime.js')
    expect(islandsHtml).toContain('/assets/shared.js')
    expect(islandsHtml).not.toContain('/assets/docs.js')

    expect(docsHtml).toContain('data-rue-doc-code-tabs')
    expect(docsHtml).toContain('/assets/docs.js')
    expect(docsHtml).toContain('/assets/docs-runtime.js')
    expect(docsHtml).toContain('/assets/shared.js')
    expect(docsHtml).not.toContain('/assets/app.js')
    expect(docsHtml).not.toContain('/assets/islands.js')

    expect(composedHtml).toContain('/assets/islands.js')
    expect(composedHtml).toContain('/assets/island-runtime.js')
    expect(composedHtml).toContain('/assets/docs.js')
    expect(composedHtml).toContain('/assets/docs-runtime.js')
    expect(composedHtml.match(/href="\/assets\/shared\.js"/g)).toHaveLength(1)
    expect(composedHtml).not.toContain('/assets/app.js')

    expect(appHtml).toContain('<main>Interactive SSR</main>')
    expect(appHtml).toContain('/assets/app.js')
    expect(appHtml).toContain('/assets/runtime.js')
    expect(appHtml).toContain('/assets/shared.js')
    expect(appHtml).not.toContain('/assets/islands.js')
    expect(appHtml).not.toContain('/assets/island-runtime.js')
    expect(appHtml).not.toContain('/assets/docs.js')
    expect(appHtml).not.toContain('/assets/docs-runtime.js')

    // An interactive ancestor, sidebar, or document body needs the app runtime even
    // when the route is not a concrete path in the router source.
    for (const appHtml of [
      '<header data-rue-client-mode="app"><button>Search</button></header><article>Static</article>',
      '<aside data-rue-client-mode="app"><input><button>Collapse</button></aside><article>Static</article>',
      '<article data-rue-client-mode="app"><button class="copy-code-btn">Copy</button></article>',
      '<main data-rue-client-mode="app"><rue-island></rue-island><div data-rue-doc-code-tabs></div></main>',
    ]) {
      const html = createRouteHtml(
        template,
        appHtml,
        'static-snapshot',
        '/guide/guide/plain',
        new Set(),
        clientEntries,
      )
      expect(html).toContain('/assets/app.js')
      expect(html).toContain('/assets/runtime.js')
      expect(html).not.toContain('/assets/islands.js')
      expect(html).not.toContain('/assets/docs.js')
    }
  })

  it('resolves preview files without escaping the static output directory', async () => {
    const root = await createTempDir('rue-app-static-preview-')
    const staticDir = path.join(root, 'dist_static')
    const siblingDir = path.join(root, 'dist_static-sibling')

    await writeTempFile(staticDir, 'index.html', '<main>home</main>')
    await writeTempFile(staticDir, 'docs/index.html', '<main>docs</main>')
    await writeTempFile(staticDir, 'assets/app.js', 'console.log("ok")')
    await writeTempFile(root, 'secret.html', '<main>secret</main>')
    await writeTempFile(siblingDir, 'index.html', '<main>sibling</main>')

    await expect(resolveStaticPreviewFile(staticDir, '/docs')).resolves.toBe(
      path.join(staticDir, 'docs/index.html'),
    )
    await expect(resolveStaticPreviewFile(staticDir, '/assets/app.js')).resolves.toBe(
      path.join(staticDir, 'assets/app.js'),
    )
    await expect(resolveStaticPreviewFile(staticDir, '/missing-route')).resolves.toBe(
      path.join(staticDir, 'index.html'),
    )
    await expect(resolveStaticPreviewFile(staticDir, '/..%2Fsecret.html')).resolves.toBeNull()
    await expect(
      resolveStaticPreviewFile(staticDir, '/..%2Fdist_static-sibling%2Findex.html'),
    ).resolves.toBeNull()
  })
})
