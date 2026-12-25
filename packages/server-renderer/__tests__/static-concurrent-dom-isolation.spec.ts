// @vitest-environment jsdom

import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as nativeDelay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { afterEach, describe, expect, it } from 'vitest'

import {
  renderServerEntryRoute,
  renderStaticRoutes,
  runWithStaticRenderDom,
} from '@rue-js/server-renderer/static'

const execFileAsync = promisify(execFile)
const tempDirs: string[] = []

const createTempDir = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rue-static-concurrent-dom-'))
  tempDirs.push(dir)
  return dir
}

const trackedGlobalKeys = [
  'window',
  'self',
  'document',
  'location',
  'history',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'CustomEvent',
  'matchMedia',
  'ResizeObserver',
  'IntersectionObserver',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  '__RUE_ROUTE_MARKER__',
] as const

const snapshotGlobalDescriptors = () =>
  Object.fromEntries(
    trackedGlobalKeys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key) ?? null]),
  )

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('@rue-js/server-renderer/static concurrent global DOM isolation', () => {
  it('isolates globalThis DOM across async routes in renderStaticRoutes and restores clean globalThis afterwards', async () => {
    const routeDelays: Record<string, number> = {
      '/alpha': 30,
      '/beta': 10,
      '/gamma': 25,
      '/delta': 5,
    }
    const routes = Object.keys(routeDelays)

    const runInProcessScenario = async (concurrency?: number) => {
      const beforeDescriptors = snapshotGlobalDescriptors()
      const root = await createTempDir()
      const outDir = path.join(root, 'dist')

      const result = await renderStaticRoutes({
        routes,
        outDir,
        ...(concurrency === undefined ? {} : { concurrency }),
        renderRoute: async ({ route }) => {
          const rendered = await renderServerEntryRoute({
            route,
            outputFile: path.join(root, 'entry-out', `${route.slice(1)}.html`),
            extraGlobals: {
              __RUE_ROUTE_MARKER__: `marker:${route}`,
            },
            render: async currentRoute => {
              const beforeWindowPath = window.location.pathname
              const beforeLocationPath = location.pathname
              const beforeDoc = document
              const beforeMarker = (globalThis as Record<string, unknown>).__RUE_ROUTE_MARKER__

              const wrapper = document.createElement('section')
              wrapper.setAttribute('data-before-path', beforeWindowPath)

              await nativeDelay(routeDelays[currentRoute])

              const afterWindowPath = window.location.pathname
              const afterLocationPath = location.pathname
              const afterDoc = document
              const afterMarker = (globalThis as Record<string, unknown>).__RUE_ROUTE_MARKER__

              const detail = document.createElement('span')
              detail.textContent = `${beforeWindowPath}|${beforeLocationPath}|${afterWindowPath}|${afterLocationPath}|${String(beforeMarker)}|${String(afterMarker)}|sameDoc=${String(beforeDoc === afterDoc && afterDoc === window.document)}`
              wrapper.appendChild(detail)

              return wrapper.outerHTML
            },
          })

          return rendered.html
        },
      })

      expect(result.summary).toMatchObject({
        totalRoutes: 4,
        ssrRendered: 4,
        ssrFailures: 0,
        fatalFailures: 0,
      })

      for (const route of routes) {
        const html = await readFile(path.join(outDir, route.slice(1), 'index.html'), 'utf-8')
        expect(html).toContain(`data-before-path="${route}"`)
        expect(html).toContain(
          `<span>${route}|${route}|${route}|${route}|marker:${route}|marker:${route}|sameDoc=true</span>`,
        )
      }

      expect(snapshotGlobalDescriptors()).toEqual(beforeDescriptors)
    }

    await runInProcessScenario(undefined)
    await runInProcessScenario(4)

    // Verify in a clean Node process (no pre-existing global window/document/location)
    // using both global setTimeout delays and default/explicit concurrency.
    const nodeRoot = await createTempDir()
    const staticModuleUrl = pathToFileURL(
      path.resolve(process.cwd(), 'packages/server-renderer/src/static.mjs'),
    ).href
    const nodeScript = `
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { renderServerEntryRoute, renderStaticRoutes } from ${JSON.stringify(staticModuleUrl)}

const routeDelays = { '/alpha': 30, '/beta': 10, '/gamma': 25, '/delta': 5 }
const routes = Object.keys(routeDelays)
const root = ${JSON.stringify(nodeRoot)}
const domKeys = ['window', 'self', 'document', 'location', 'history', 'HTMLElement', 'Node', '__RUE_ROUTE_MARKER__']
const originalCustomEvent = globalThis.CustomEvent
const originalSetTimeout = globalThis.setTimeout

const snapshotAbsent = () => Object.fromEntries(domKeys.map(key => [key, key in globalThis]))

const initialPresence = snapshotAbsent()
const scenarios = []

for (const concurrency of [undefined, 4]) {
  const outDir = path.join(root, concurrency === undefined ? 'default' : 'c4')
  const result = await renderStaticRoutes({
    routes,
    outDir,
    ...(concurrency === undefined ? {} : { concurrency }),
    renderRoute: async ({ route }) => {
      const rendered = await renderServerEntryRoute({
        route,
        outputFile: path.join(outDir, 'entry', route.slice(1) + '.html'),
        extraGlobals: { __RUE_ROUTE_MARKER__: 'marker:' + route },
        render: async currentRoute => {
          const beforePath = window.location.pathname
          const beforeDoc = document
          const wrapper = document.createElement('section')
          await new Promise(resolve => setTimeout(resolve, routeDelays[currentRoute]))
          const afterPath = window.location.pathname
          const afterDoc = document
          const marker = globalThis.__RUE_ROUTE_MARKER__
          const span = document.createElement('span')
          span.textContent = [beforePath, afterPath, marker, beforeDoc === afterDoc && afterDoc === window.document].join('|')
          wrapper.appendChild(span)
          return wrapper.outerHTML
        },
      })
      return rendered.html
    },
  })

  const outputs = {}
  for (const route of routes) {
    outputs[route] = await readFile(path.join(outDir, route.slice(1), 'index.html'), 'utf-8')
  }

  scenarios.push({
    concurrency: concurrency ?? 'default',
    summary: result.summary,
    outputs,
    afterPresence: snapshotAbsent(),
    restoredNativeGlobals:
      globalThis.CustomEvent === originalCustomEvent &&
      globalThis.setTimeout === originalSetTimeout,
  })
}

process.stdout.write(JSON.stringify({ initialPresence, scenarios }))
`

    const { stdout } = await execFileAsync(
      process.execPath,
      ['--input-type=module', '-e', nodeScript],
      { timeout: 8000 },
    )
    const report = JSON.parse(stdout) as {
      initialPresence: Record<string, boolean>
      scenarios: Array<{
        concurrency: string | number
        summary: Record<string, number>
        outputs: Record<string, string>
        afterPresence: Record<string, boolean>
        restoredNativeGlobals: boolean
      }>
    }

    for (const [key, present] of Object.entries(report.initialPresence)) {
      expect(present, `expected ${key} absent initially in Node`).toBe(false)
    }

    for (const scenario of report.scenarios) {
      expect(scenario.summary).toMatchObject({
        totalRoutes: 4,
        ssrRendered: 4,
        ssrFailures: 0,
        fatalFailures: 0,
      })
      for (const route of routes) {
        expect(scenario.outputs[route]).toBe(
          `<section><span>${route}|${route}|marker:${route}|true</span></section>`,
        )
      }
      expect(scenario.afterPresence).toEqual(report.initialPresence)
      expect(scenario.restoredNativeGlobals).toBe(true)
    }
  })

  it('keeps sibling DOM tasks isolated when one concurrent route fails mid-flight', async () => {
    const beforeDescriptors = snapshotGlobalDescriptors()
    const root = await createTempDir()
    const outDir = path.join(root, 'dist')

    const result = await renderStaticRoutes({
      routes: ['/ok-slow', '/boom-fast', '/ok-medium'],
      outDir,
      concurrency: 3,
      renderRoute: async ({ route }) =>
        runWithStaticRenderDom(
          route,
          async () => {
            const initialPath = window.location.pathname
            await new Promise(resolve =>
              setTimeout(resolve, route === '/boom-fast' ? 5 : route === '/ok-medium' ? 15 : 30),
            )

            if (route === '/boom-fast') {
              throw new Error('intentional async render failure')
            }

            const el = document.createElement('article')
            el.textContent = `${initialPath}=>${window.location.pathname}`
            return el.outerHTML
          },
          {
            extraGlobals: {
              __RUE_ROUTE_MARKER__: route,
            },
          },
        ),
    })

    expect(result.summary).toMatchObject({
      totalRoutes: 3,
      ssrRendered: 2,
      ssrFailures: 1,
      fatalFailures: 1,
    })

    await expect(readFile(path.join(outDir, 'ok-slow/index.html'), 'utf-8')).resolves.toBe(
      '<article>/ok-slow=&gt;/ok-slow</article>',
    )
    await expect(readFile(path.join(outDir, 'ok-medium/index.html'), 'utf-8')).resolves.toBe(
      '<article>/ok-medium=&gt;/ok-medium</article>',
    )
    expect(snapshotGlobalDescriptors()).toEqual(beforeDescriptors)
    expect('__RUE_ROUTE_MARKER__' in globalThis).toBe(false)
  })
})
