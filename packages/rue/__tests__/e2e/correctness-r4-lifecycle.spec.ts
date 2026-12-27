import { execFileSync } from 'node:child_process'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  injectLocalScript,
  launchCorrectnessBrowser,
  withCorrectnessPage,
} from './correctness-browser'

let browser: Browser
let script: string
beforeAll(async () => {
  script = execFileSync('esbuild', ['--bundle', '--conditions=development'], {
    encoding: 'utf8',
    input: `
    import {createIslandContainerHtml, startRueIslandLoader} from './packages/runtime/src/island'
    const box = location.hash === '#checkbox'
    document.body.innerHTML = createIslandContainerHtml({
      id:'control', entry:'local', component:'Control', hydrate:'interaction', interaction:'click',
      html: box ? '<input type="checkbox">' : '<form><button>Send</button></form>'
    })
    const island = document.querySelector('rue-island')
    const target = island.querySelector('input,button')
    const events = [], clicks = []
    island.addEventListener('submit', event => {
      event.preventDefault()
      events.push(event.submitter === target ? 'submit' : 'wrong submitter')
    })
    target.addEventListener('change', () => events.push('change'))
    const stop = startRueIslandLoader({root:document.body,resolveModule:()=>({
      mount(){target.addEventListener('click',()=>clicks.push(box ? target.checked : 'click'))}
    })})
    window.result = new Promise(resolve => island.addEventListener('rue:hydrate', () => {
      // Read after the replay microtask and the native dispatch have both completed.
      requestAnimationFrame(() => {
        stop()
        resolve({events, clicks, checked:target.checked ?? null})
      })
    }, {once:true}))
    `,
  })
  browser = await launchCorrectnessBrowser()
}, 180_000)
afterAll(async () => {
  await browser?.close()
})

it.each(['checkbox', 'submit'])(
  'activates an interaction island %s exactly once in Chromium',
  async kind => {
    await withCorrectnessPage(browser, async page => {
      await page.evaluate(kind => {
        location.hash = kind
      }, kind)
      await injectLocalScript(page, script)
      await page.locator('input,button').click()
      const result = await page.evaluate('window.result')
      expect(result).toEqual(
        kind === 'checkbox'
          ? { events: ['change'], clicks: [true], checked: true }
          : { events: ['submit'], clicks: ['click'], checked: null },
      )
    })
  },
)
