import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  historyGo,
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

it('B01 waits for native popstate across multiple entries and identical URLs', async () => {
  await withCorrectnessPage(browser, async page => {
    await injectLocalScript(
      page,
      `
      history.replaceState(0, '', '/list')
      history.pushState(1, '', '/list')
      history.pushState(2, '', '/detail?q=2')
    `,
    )
    expect(new URL(page.url()).pathname).toBe('/detail')
    expect(await historyGo(page, -2)).toEqual({ path: '/list', state: 0 })
    expect(await historyGo(page, 1)).toEqual({ path: '/list', state: 1 })
    expect(await historyGo(page, 1)).toEqual({ path: '/detail?q=2', state: 2 })
  })
})

it('B02 rejects page errors and isolates URL, storage, form and timer state', async () => {
  await expect(
    withCorrectnessPage(browser, async page => {
      await page.clock.install()
      await injectLocalScript(
        page,
        `
      history.pushState({}, '', '/edited')
      localStorage.edited = 'yes'
      document.body.innerHTML = '<input value="initial">'
      setInterval(() => localStorage.tick = 'yes', 1000)
    `,
      )
      await page.fill('input', 'edited')
      await page.clock.fastForward(1000)
      expect(await page.inputValue('input')).toBe('edited')
      expect(await page.evaluate(() => localStorage.tick)).toBe('yes')
      await injectLocalScript(page, 'throw new Error("B02 script failed")')
    }),
  ).rejects.toThrow('B02 script failed')
  expect(browser.contexts()).toHaveLength(0)
  await withCorrectnessPage(browser, async page => {
    expect(page.url()).toBe('http://rue.test/')
    await page.clock.install()
    await page.clock.fastForward(2000)
    expect(await page.evaluate(() => localStorage.length)).toBe(0)
    expect(await page.locator('input').count()).toBe(0)
  })
  expect(browser.contexts()).toHaveLength(0)
})

it('B03 blocks external requests and unserved local resources', async () => {
  await withCorrectnessPage(browser, async page => {
    for (const url of ['https://outside.invalid/', '/missing.js']) {
      expect(
        await page.evaluate(async url => {
          try {
            await fetch(url, { mode: 'no-cors' })
            return 'loaded'
          } catch (error) {
            return (error as Error).name
          }
        }, url),
      ).toBe('TypeError')
    }
  })
})

it('B04 bounds missing popstate and closes the failed scenario', async () => {
  await expect(withCorrectnessPage(browser, page => historyGo(page, -99, 100))).rejects.toThrow(
    'popstate',
  )
  expect(browser.contexts()).toHaveLength(0)
})
