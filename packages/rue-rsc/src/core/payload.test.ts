import { describe, expect, test, vi } from 'vitest'
import {
  RUE_CLIENT_REFERENCE_SYMBOL,
  RUE_ELEMENT_SYMBOL,
  RUE_FRAGMENT_SYMBOL,
  RUE_SERVER_REFERENCE_SYMBOL,
  RUE_SUSPENSE_SYMBOL,
  RUE_TRANSITIONAL_ELEMENT_SYMBOL,
  decodeRuePayloadReadableStream,
  renderRuePayloadToReadableStream,
} from './payload'

type DecodedElement = {
  $$typeof: symbol
  props: {
    fallback: symbol
  }
  type: symbol
}

type DecodedServerReference = Function & {
  $$bound: unknown
  $$id: string
  $$typeof: symbol
}

describe('Rue RSC payload symbols', () => {
  test('round-trips Rue element and well-known Rue symbols', async () => {
    const payload = {
      $$typeof: RUE_ELEMENT_SYMBOL,
      type: RUE_FRAGMENT_SYMBOL,
      key: 'root',
      props: {
        fallback: RUE_SUSPENSE_SYMBOL,
        children: 'hello',
      },
    }

    const decoded = await decodeRuePayloadReadableStream<DecodedElement>(
      renderRuePayloadToReadableStream(payload),
    )

    expect(decoded.$$typeof).toBe(RUE_ELEMENT_SYMBOL)
    expect(decoded.type).toBe(RUE_FRAGMENT_SYMBOL)
    expect(decoded.props.fallback).toBe(RUE_SUSPENSE_SYMBOL)
  })

  test('accepts transitional Rue protocol elements', async () => {
    const payload = {
      $$typeof: RUE_TRANSITIONAL_ELEMENT_SYMBOL,
      type: RUE_FRAGMENT_SYMBOL,
      key: 'root',
      props: {
        children: 'hello',
      },
    }

    const decoded = await decodeRuePayloadReadableStream<DecodedElement>(
      renderRuePayloadToReadableStream(payload),
    )

    expect(decoded.$$typeof).toBe(RUE_ELEMENT_SYMBOL)
    expect(decoded.type).toBe(RUE_FRAGMENT_SYMBOL)
  })

  test('passes through Rue context provider children without executing the provider', async () => {
    function Provider() {
      throw new Error('provider should not execute while encoding RSC payloads')
    }
    Object.defineProperty(Provider, '__rue_context_provider__', { value: true })

    const decoded = await decodeRuePayloadReadableStream<string>(
      renderRuePayloadToReadableStream({
        $$typeof: RUE_ELEMENT_SYMBOL,
        type: Provider,
        key: null,
        props: {
          value: 'runtime',
          children: 'inside',
        },
      }),
    )

    expect(decoded).toBe('inside')
  })

  test('round-trips server references with Rue server symbol', async () => {
    function action() {}
    Object.defineProperties(action, {
      $$typeof: { value: RUE_SERVER_REFERENCE_SYMBOL },
      $$id: { value: '/actions.ts#save' },
      $$bound: { value: ['draft'] },
    })

    const decoded = await decodeRuePayloadReadableStream<[DecodedServerReference]>(
      renderRuePayloadToReadableStream([action]),
    )

    expect(decoded[0].$$typeof).toBe(RUE_SERVER_REFERENCE_SYMBOL)
    expect(decoded[0].$$id).toBe('/actions.ts#save')
    expect(decoded[0].$$bound).toEqual(['draft'])
  })

  test('preserves bound server actions in nested event fields', async () => {
    const action = Object.assign(vi.fn(), {
      $$typeof: RUE_SERVER_REFERENCE_SYMBOL,
      $$id: 'form#save',
      $$bound: ['draft'],
    })
    const fields = { save: action, onSave: action, onClick: vi.fn() }
    const decoded = await decodeRuePayloadReadableStream<{ fields: typeof fields }>(
      renderRuePayloadToReadableStream({ fields }),
    )

    for (const ref of [decoded.fields.save, decoded.fields.onSave]) {
      expect(ref.$$id).toBe('form#save')
      expect(ref.$$bound).toEqual(['draft'])
    }
    expect(decoded.fields).not.toHaveProperty('onClick')
    expect(fields.onClick).not.toHaveBeenCalled()
    expect(action).not.toHaveBeenCalled()
  })

  test('resolves client references under ordinary and event field names', async () => {
    const component = Object.assign(vi.fn(), {
      $$typeof: RUE_CLIENT_REFERENCE_SYMBOL,
      $$id: 'views#Card',
    })
    const Card = vi.fn()
    const requireClient = vi.fn(() => ({ Card }))
    vi.stubGlobal('__rue_rsc_client_require__', requireClient)
    try {
      const decoded = await decodeRuePayloadReadableStream<{
        component: unknown
        onRender: unknown
      }>(renderRuePayloadToReadableStream({ component, onRender: component }))
      expect(decoded.component).toBe(Card)
      expect(decoded.onRender).toBe(Card)
      expect(requireClient).toHaveBeenCalledWith('views')
      expect(component).not.toHaveBeenCalled()
      expect(Card).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('rejects non-Rue function values', async () => {
    function action() {}

    await expect(
      decodeRuePayloadReadableStream(renderRuePayloadToReadableStream(action)),
    ).rejects.toThrow('[rue-rsc] Cannot encode function values in a payload')

    const decoded = await decodeRuePayloadReadableStream<{ save: () => void }>(
      renderRuePayloadToReadableStream({ save: action }),
    )
    expect(decoded.save).toThrow('[rue-rsc] Cannot encode function values in a payload')
  })

  test('encodes redirect and notFound digest errors as Rue payload control frames', async () => {
    const redirectError = Object.assign(new Error('redirect'), {
      digest: 'NEXT_REDIRECT;replace;/login;307;',
    })
    const notFoundError = Object.assign(new Error('missing'), {
      digest: 'NEXT_NOT_FOUND',
    })

    const text = await new Response(
      renderRuePayloadToReadableStream(
        { redirect: redirectError, missing: notFoundError },
        {
          onError(error) {
            return error instanceof Error
              ? (error as Error & { digest?: string }).digest
              : undefined
          },
        },
      ),
    ).text()

    expect(text).toContain('"$rue":"redirect"')
    expect(text).toContain('"$rue":"notFound"')
    expect(text).toContain('NEXT_REDIRECT')
    expect(text).toContain('NEXT_NOT_FOUND')
  })
})

describe('Rue RSC payload structure', () => {
  test('keeps record keys in enumeration order while resolving client references in parallel', async () => {
    const reference = (id: string) =>
      Object.assign(vi.fn(), { $$typeof: RUE_CLIENT_REFERENCE_SYMBOL, $$id: id })
    const payload = {
      first: { nested: true },
      slow: reference('slow#Card'),
      value: 7,
      fast: reference('fast#Card'),
      ['__proto__']: 'own key',
    }
    const slow = Promise.withResolvers<{ Card: string }>()
    const requireClient = vi.fn((id: string) => {
      if (id === 'slow') return slow.promise
      slow.resolve({ Card: 'slow export' })
      return { Card: 'fast export' }
    })
    vi.stubGlobal('__rue_rsc_client_require__', requireClient)
    try {
      const decoded = await decodeRuePayloadReadableStream<Record<string, unknown>>(
        renderRuePayloadToReadableStream(payload),
      )
      expect(Object.keys(decoded)).toEqual(Object.keys(payload))
      expect(decoded).toEqual({ ...payload, slow: 'slow export', fast: 'fast export' })
      expect(requireClient).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('reads array holes as undefined alongside explicit undefined and null', async () => {
    const items: unknown[] = []
    items.length = 5
    items[1] = undefined
    items[2] = null
    items[3] = { nested: true }
    const decoded = await decodeRuePayloadReadableStream<unknown[]>(
      renderRuePayloadToReadableStream(items),
    )
    expect(decoded).toHaveLength(5)
    expect([...decoded]).toEqual([undefined, undefined, null, { nested: true }, undefined])
  })
})

describe('Rue RSC payload stream decoding', () => {
  async function splitPayload(text: string) {
    const bytes = new Uint8Array(
      await new Response(renderRuePayloadToReadableStream(text)).arrayBuffer(),
    )
    const firstByte = bytes.findIndex(byte => byte >= 0x80)
    expect(firstByte).toBeGreaterThanOrEqual(0)
    const boundary = firstByte + 1
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(source) {
        controller = source
        controller.enqueue(bytes.subarray(0, boundary))
      },
    })
    return {
      stream,
      finish() {
        controller.enqueue(bytes.subarray(boundary))
        controller.close()
      },
      fail(error: Error) {
        controller.error(error)
      },
    }
  }

  test('preserves split UTF-8 characters across consecutive reads', async () => {
    for (const text of ['山', '水']) {
      const payload = await splitPayload(text)
      payload.finish()
      await expect(decodeRuePayloadReadableStream(payload.stream)).resolves.toBe(text)
    }
  })

  test('isolates split UTF-8 characters in concurrent reads', async () => {
    const [mountain, water] = await Promise.all([splitPayload('山'), splitPayload('水')])
    const decoded = Promise.all([
      decodeRuePayloadReadableStream(mountain.stream),
      decodeRuePayloadReadableStream(water.stream),
    ])
    mountain.finish()
    water.finish()
    await expect(decoded).resolves.toEqual(['山', '水'])
  })

  test('continues a split UTF-8 read after another stream fails', async () => {
    const [mountain, water] = await Promise.all([splitPayload('山'), splitPayload('水')])
    const mountainRead = decodeRuePayloadReadableStream(mountain.stream)
    const waterRead = decodeRuePayloadReadableStream(water.stream)
    const error = new Error('stream failed')
    mountain.fail(error)
    await expect(mountainRead).rejects.toBe(error)
    expect(mountain.stream.locked).toBe(false)
    water.finish()
    await expect(waterRead).resolves.toBe('水')
    expect(water.stream.locked).toBe(false)
  })
})
