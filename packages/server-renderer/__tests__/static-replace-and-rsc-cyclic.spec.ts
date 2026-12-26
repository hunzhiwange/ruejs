// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createStaticRouteHtml } from '../src/static.mjs'
import {
  decodeRuePayloadReadableStream,
  renderRuePayloadToReadableStream,
} from '../../rue-rsc/src/core/payload'

describe('static prerender replace escaping and RSC cyclic array detection', () => {
  it("preserves $$, $', $&, and $` patterns verbatim in createStaticRouteHtml", () => {
    const appHtml = "<p>echo $$ and $' and $& and $` and $1</p>"
    const html = createStaticRouteHtml(
      '<!doctype html><html><head><title>App</title></head><body><div id="app"></div><footer>end</footer></body></html>',
      appHtml,
    )

    expect(html).toContain(`<div id="app">${appHtml}</div><footer>end</footer>`)
  })

  it('preserves $ replacement patterns in injected client entry asset URLs', () => {
    const html = createStaticRouteHtml(
      '<!doctype html><html><head><title>App</title></head><body><div id="app"></div></body></html>',
      '<main>ok</main>',
      {
        clientMode: 'app',
        clientEntries: {
          app: {
            entry: "/assets/app-$$-$'-$&.js",
            assets: ["/assets/app-$$-$'-$&.js", '/assets/chunk-$$-$&.js'],
          },
        },
      },
    )

    expect(html).toContain('href="/assets/chunk-$$-$&amp;.js"')
    expect(html).toContain('src="/assets/app-$$-$\'-$&amp;.js"')
    expect(html).toContain('</head><body><div id="app"><main>ok</main></div></body>')
  })

  it('rejects directly self-referential cyclic arrays without runaway recursion', async () => {
    let hits = 0
    const list: unknown[] = []
    Object.defineProperty(list, 0, {
      enumerable: true,
      configurable: true,
      get() {
        hits++
        if (hits > 5) {
          list.length = 0
          throw new Error('runaway recursion')
        }
        return list
      },
    })
    list.length = 1

    const text = new Response(renderRuePayloadToReadableStream(list)).text()
    await expect(text).rejects.toThrow(/cyclic/)
    expect(hits).toBe(1)
  })

  it('rejects nested mutually cyclic arrays', async () => {
    const a: unknown[] = []
    const b: unknown[] = [a]
    a.push(b)

    const text = new Response(renderRuePayloadToReadableStream(a)).text()
    await expect(text).rejects.toThrow(/cyclic/)
  })

  it('still encodes non-cyclic shared object references across array siblings', async () => {
    const shared = { label: 'same' }
    const decoded = await decodeRuePayloadReadableStream<Array<{ label: string }>>(
      renderRuePayloadToReadableStream([shared, shared]),
    )

    expect(decoded).toEqual([{ label: 'same' }, { label: 'same' }])
  })
})
