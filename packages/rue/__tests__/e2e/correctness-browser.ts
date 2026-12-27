import { existsSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright-core'

const startUrl = 'http://rue.test/'

export async function launchCorrectnessBrowser() {
  const executablePath = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(path => path && existsSync(path))
  if (!executablePath) throw new Error('Set CHROME_PATH to a local Chromium executable')
  return chromium.launch({ executablePath, headless: true, timeout: 170_000 })
}

export async function withCorrectnessPage<T>(browser: Browser, run: (page: Page) => Promise<T>) {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  const errors: Error[] = []
  const collect = (error: Error) => errors.push(error)
  try {
    context.setDefaultTimeout(5000)
    await context.route('**/*', route => {
      const request = route.request()
      if (
        request.url() !== startUrl ||
        request.method() !== 'GET' ||
        !request.isNavigationRequest()
      ) {
        return route.abort('blockedbyclient')
      }
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><body></body>',
      })
    })
    const page = await context.newPage()
    page.on('pageerror', collect)
    try {
      await page.goto(startUrl)
      const result = await run(page)
      if (errors.length)
        throw new AggregateError(errors, errors.map(error => error.message).join('\n'))
      return result
    } finally {
      page.off('pageerror', collect)
    }
  } finally {
    await context.close()
  }
}

export async function injectLocalScript(page: Page, content: string) {
  await page.addScriptTag({ content })
}

// Capture the traversed entry before a router guard can restore a different one.
export function historyGo(page: Page, delta: number, timeoutMs = 3000) {
  if (!Number.isInteger(delta) || delta === 0) throw new Error('Expected a non-zero history delta')
  return page.evaluate(
    async ({ delta, timeoutMs }) => {
      const controller = new AbortController()
      let timer: number | undefined
      try {
        return await new Promise<{ path: string; state: unknown }>((resolve, reject) => {
          window.addEventListener(
            'popstate',
            event => {
              if (event.isTrusted)
                resolve({
                  path: location.pathname + location.search + location.hash,
                  state: event.state,
                })
            },
            { capture: true, signal: controller.signal },
          )
          timer = window.setTimeout(
            () =>
              reject(new Error('Timed out waiting for popstate after history.go(' + delta + ')')),
            timeoutMs,
          )
          history.go(delta)
        })
      } finally {
        window.clearTimeout(timer)
        controller.abort()
      }
    },
    { delta, timeoutMs },
  )
}
