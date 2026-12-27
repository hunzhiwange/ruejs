import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Browser } from 'playwright-core'
import { compileNodePlan } from '../../../runtime/__tests__/node-plan-test-utils'
import {
  injectLocalScript,
  launchCorrectnessBrowser,
  withCorrectnessPage,
} from './correctness-browser'

let browser: Browser
beforeAll(async () => {
  browser = await launchCorrectnessBrowser()
}, 180_000)
afterAll(async () => {
  await browser?.close()
})

function bundle(input: string) {
  return execFileSync(
    'esbuild',
    [
      '--bundle',
      '--conditions=development',
      '--alias:@rue-js/rue/internal=./packages/rue/src/compiler-runtime/entries',
    ],
    { input, encoding: 'utf8' },
  )
}

it('parks a hydrated Teleport and restores the same button in Chromium', async () => {
  const source = `
    import { KeepAlive, Teleport, signal, nextTick } from '@rue-js/rue'
    export const show = signal(true)
    export const View = () => <KeepAlive>{show.get()
      ? <section><Teleport to="aside"><button>open</button></Teleport></section>
      : <p>closed</p>}</KeepAlive>
    export { nextTick }
  `
  const server = compileNodePlan(source, 'server')
  const html = await server.renderToString(server.View)
  const client = compileNodePlan(source, 'hydrate')
  await withCorrectnessPage(browser, async page => {
    await page.setContent('<main>' + html + '</main><aside></aside>')
    await injectLocalScript(
      page,
      bundle(
        client.code +
          `
      import { hydrateRoot } from '@rue-js/runtime/internal/hydrate'
      window.checkCache = async () => {
        const host = document.querySelector('main'), target = document.querySelector('aside')
        const button = host.querySelector('button')
        const root = hydrateRoot(host,View)
        await root.ready
        const attached = !!button && target.querySelector('button') === button
        show.set(false)
        await nextTick()
        const parked = [host.textContent, target.childNodes.length, button.isConnected]
        show.set(true)
        await nextTick()
        const restored = target.querySelector('button') === button
        root.unmount()
        return [attached, parked, restored, target.childNodes.length]
      }
    `,
      ),
    )
    expect(await page.evaluate('window.checkCache()')).toEqual([
      true,
      ['closed', 0, false],
      true,
      0,
    ])
  })
})

it('uses computed CSS intervals and native end event types in Chromium', async () => {
  await withCorrectnessPage(browser, async page => {
    const startTime = new Date('2026-01-01T00:00:00Z')
    await page.clock.install({ time: startTime })
    await page.clock.pauseAt(new Date(startTime.getTime() + 60_000))
    await injectLocalScript(
      page,
      bundle(`
      import { runTransitionPhase } from './packages/runtime/src/compiler-runtime/builtins/transition-phase'
      window.done = []
      const start = (id, css) => {
        const el = document.body.appendChild(document.createElement('div'))
        el.style.cssText = css
        runTransitionPhase(el, {}, 'leave', () => window.done.push(id))
        return el
      }
      const pair = start('pair','transition: opacity 70ms, transform 600ms')
      start('repeat','animation: spin 100ms 4')
      const single = start('single','animation: zoom 1s')
      pair.dispatchEvent(new TransitionEvent('transitionend',{propertyName:'opacity',elapsedTime:0.07}))
      single.dispatchEvent(new AnimationEvent('animationend',{animationName:'zoom',elapsedTime:1}))
      window.finishPair = () => pair.dispatchEvent(new TransitionEvent('transitionend',{propertyName:'transform',elapsedTime:0.6}))
    `),
    )
    await page.clock.runFor(449)
    expect(await page.evaluate('window.done')).toEqual(['single'])
    await page.clock.runFor(1)
    expect(await page.evaluate('window.done')).toEqual(['single', 'repeat'])
    await page.evaluate('window.finishPair()')
    expect(await page.evaluate('window.done')).toEqual(['single', 'repeat', 'pair'])
    await page.clock.runFor(1000)
    expect(await page.evaluate('window.done')).toEqual(['single', 'repeat', 'pair'])
  })
})
