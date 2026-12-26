// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { computed, setReactiveScheduling, watchEffect } from '@rue-js/rue'

import { createOwner, disposeOwner, runWithOwner } from '@rue-js/rue/internal/reactive'
import { renderToString } from '../../runtime/src/compiler-runtime/ssr-writer'
import { createComposer, createI18n, getActiveI18n, useI18n } from '../src'

afterEach(() => {
  setReactiveScheduling('microtask')
})

describe('i18n concurrency, module namespace, prototype safety, and availableLocales', () => {
  it('shares a load with a synchronous loading observer while another locale loads independently', async () => {
    setReactiveScheduling('sync')
    const calls: string[] = []
    const composer = createComposer({
      messageLoader: locale => {
        calls.push(locale)
        return { hello: locale }
      },
    })
    let nested: Promise<unknown> | undefined
    const effect = watchEffect(() => {
      if (composer.isLocaleLoading('fr') && !nested) nested = composer.loadLocaleMessages('fr')
    })
    try {
      const first = composer.loadLocaleMessages('fr')
      const other = composer.loadLocaleMessages('de')
      expect(calls).toEqual(['fr', 'de'])
      expect(composer.loadingLocales.value).toEqual(['fr', 'de'])
      expect(await Promise.all([first, nested, other])).toEqual([
        { hello: 'fr' },
        { hello: 'fr' },
        { hello: 'de' },
      ])
      expect(composer.loadingLocales.value).toEqual([])
    } finally {
      effect.dispose()
    }
  })

  it.each(['throw', 'reject'])('shares a loader reentry on %s and allows retry', async failure => {
    let calls = 0
    let nested: Promise<unknown> | undefined
    const error = new Error('loader failed')
    const composer = createComposer({
      messageLoader: () => {
        if (++calls === 1) {
          nested = composer.loadLocaleMessages('fr')
          if (failure === 'throw') throw error
          return Promise.reject(error)
        }
        return { hello: 'retry' }
      },
    })

    const first = composer.loadLocaleMessages('fr')
    expect(await Promise.allSettled([first, nested])).toEqual([
      { status: 'rejected', reason: error },
      { status: 'rejected', reason: error },
    ])
    expect(calls).toBe(1)
    expect(composer.isLocaleLoading('fr')).toBe(false)
    expect(await composer.loadLocaleMessages('fr')).toEqual({ hello: 'retry' })
    expect(calls).toBe(2)
  })

  it('BUG-ST-09: keeps loading state and pending dedupe active until the latest forced reload settles', async () => {
    const resolvers: Array<(value: Record<string, string>) => void> = []
    const composer = createComposer({
      locale: 'fr',
      messageLoader: () =>
        new Promise<Record<string, string>>(resolve => {
          resolvers.push(resolve)
        }),
    })

    const first = composer.loadLocaleMessages('fr')
    const second = composer.loadLocaleMessages('fr', { force: true })
    expect(resolvers.length).toBe(2)
    expect(composer.isLocaleLoading('fr')).toBe(true)

    resolvers[0]!({ hello: 'old' })
    await first

    expect(composer.isLocaleLoading('fr')).toBe(true)
    expect(composer.loadingLocales.value).toEqual(['fr'])

    // A non-forced load while the newer forced reload is still pending reuses the newer task.
    const deduped = composer.loadLocaleMessages('fr')
    expect(resolvers.length).toBe(2)

    resolvers[1]!({ hello: 'new' })
    await Promise.all([second, deduped])

    expect(composer.isLocaleLoading('fr')).toBe(false)
    expect(composer.loadingLocales.value).toEqual([])
    expect(composer._('hello')).toBe('new')
  })

  it('BUG-ST-09b: keeps loading active when an older superseded load rejects before the latest load finishes', async () => {
    const deferreds: Array<{
      resolve: (value: Record<string, string>) => void
      reject: (reason?: unknown) => void
    }> = []
    const composer = createComposer({
      locale: 'fr',
      messageLoader: () =>
        new Promise<Record<string, string>>((resolve, reject) => {
          deferreds.push({ resolve, reject })
        }),
    })

    const first = composer.loadLocaleMessages('fr')
    const second = composer.loadLocaleMessages('fr', { force: true })

    deferreds[0]!.reject(new Error('stale network failure'))
    await expect(first).rejects.toThrow('stale network failure')
    expect(composer.isLocaleLoading('fr')).toBe(true)

    deferreds[1]!.resolve({ hello: 'fresh' })
    await second

    expect(composer.isLocaleLoading('fr')).toBe(false)
    expect(composer._('hello')).toBe('fresh')
  })

  it('BUG-ST-10: ignores stale loader results that resolve after a newer forced reload', async () => {
    const resolvers: Array<(value: Record<string, string>) => void> = []
    const composer = createComposer({
      locale: 'fr',
      messageLoader: () =>
        new Promise<Record<string, string>>(resolve => {
          resolvers.push(resolve)
        }),
    })

    const first = composer.loadLocaleMessages('fr', { merge: false })
    const second = composer.loadLocaleMessages('fr', { force: true, merge: false })

    resolvers[1]!({ hello: 'new' })
    await second
    expect(composer._('hello')).toBe('new')

    resolvers[0]!({ hello: 'old', extra: 'stale' })
    await first

    expect(composer._('hello')).toBe('new')
    expect(composer.getLocaleMessage('fr')).toEqual({ hello: 'new' })
  })

  it('BUG-ST-10b: cleans up loading state when a loader throws synchronously', async () => {
    const composer = createComposer({
      locale: 'fr',
      messageLoader: () => {
        throw new Error('sync loader error')
      },
    })

    await expect(composer.loadLocaleMessages('fr')).rejects.toThrow('sync loader error')
    expect(composer.isLocaleLoading('fr')).toBe(false)
    expect(composer.loadingLocales.value).toEqual([])
  })

  it('BUG-ST-11: unwraps ES module namespaces and objects with default dictionary plus named exports', async () => {
    const defaultMessages = { Hello: 'Bonjour', 'Good morning': 'Bonjour (matin)' }
    const namespace = Object.freeze(
      Object.create(null, {
        default: { value: defaultMessages, enumerable: true },
        Hello: { value: 'Bonjour', enumerable: true },
        [Symbol.toStringTag]: { value: 'Module' },
      }),
    )

    const composer = createComposer({
      locale: 'fr',
      messageLoader: {
        fr: () => namespace,
        de: () => ({
          __esModule: true,
          default: { Hello: 'Hallo', 'Good morning': 'Guten Morgen' },
          Hello: 'Hallo',
        }),
        es: () => ({
          default: 'Valor predeterminado',
          Hello: 'Hola',
        }),
      },
    })

    await composer.loadLocaleMessages('fr')
    expect(composer._('Hello', undefined, 'fr')).toBe('Bonjour')
    expect(composer._('Good morning', undefined, 'fr')).toBe('Bonjour (matin)')
    expect(composer.getLocaleMessage('fr')).not.toHaveProperty('default')

    await composer.loadLocaleMessages('de')
    expect(composer._('Good morning', undefined, 'de')).toBe('Guten Morgen')
    expect(composer.getLocaleMessage('de')).not.toHaveProperty('default')
    expect(composer.getLocaleMessage('de')).not.toHaveProperty('__esModule')

    // A direct message dictionary with a string value under key "default" is preserved as a message.
    await composer.loadLocaleMessages('es')
    expect(composer._('default', undefined, 'es')).toBe('Valor predeterminado')
    expect(composer._('Hello', undefined, 'es')).toBe('Hola')
  })

  it('BUG-ST-12: isolates Object.prototype keys in messages, interpolation, named context, and formats', () => {
    const composer = createComposer({
      locale: 'en',
      fallbackLocale: 'de',
      messages: {
        en: {
          fnMsg: ctx => `named=${String(ctx.named('constructor'))}:${String(ctx.named('name'))}`,
        },
        de: {
          constructor: 'Konstruktor',
        },
      },
      datetimeFormats: {
        en: {},
        de: {
          constructor: { year: 'numeric' as const },
        },
      },
      numberFormats: {
        en: {},
        de: {
          toString: { style: 'percent' as const },
        },
      },
    })

    expect(() => composer._('valueOf')).not.toThrow()
    expect(composer._('valueOf')).toBe('valueOf')
    expect(composer._('toString')).toBe('toString')
    expect(composer._('hasOwnProperty')).toBe('hasOwnProperty')
    expect(composer._('constructor')).toBe('Konstruktor')
    expect(composer._('Hi {constructor}', { name: 'x' })).toBe('Hi {constructor}')
    expect(composer._('Hi {valueOf}', { name: 'x' })).toBe('Hi {valueOf}')
    expect(composer._('Hi {constructor}', { constructor: 'Alice' })).toBe('Hi Alice')
    expect(composer._('fnMsg', { name: 'Rue' })).toBe('named=undefined:Rue')
    expect(composer.d(new Date('2026-01-02T00:00:00Z'), 'constructor')).toBe('2026')
    expect(composer.n(0.5, 'toString')).toBe('50%')
  })

  it('BUG-ST-14: keeps availableLocales reactively derived from direct writes to messages', () => {
    setReactiveScheduling('sync')
    const composer = createComposer({
      locale: 'en',
      messages: { en: { a: 'A' } },
    })

    const snapshots: string[][] = []
    const count = computed(() => composer.availableLocales.value.length)
    const effect = watchEffect(() => {
      snapshots.push([...composer.availableLocales.value])
    })

    expect(composer.availableLocales.value).toEqual(['en'])
    expect(count.value).toBe(1)

    composer.messages.value = { en: { a: 'A' }, ja: { a: 'エー' } }
    expect(composer.availableLocales.value).toEqual(['en', 'ja'])
    expect(count.value).toBe(2)

    composer.setLocaleMessage('de', { a: 'A' })
    expect(composer.availableLocales.value).toEqual(['de', 'en', 'ja'])
    expect(count.value).toBe(3)

    composer.messages.value = { zh: { a: '甲' } }
    expect(composer.availableLocales.value).toEqual(['zh'])
    expect(count.value).toBe(1)
    expect(snapshots).toEqual([['en'], ['en', 'ja'], ['de', 'en', 'ja'], ['zh']])

    effect.dispose()
  })
})

describe('translation interpolation', () => {
  it.each([
    ['Ready', 'Ready', 0],
    ['', '', 0],
    ['Total {n}', 'Total 1', 1],
    [undefined, 'Count 1', 1],
  ] as const)(
    'reads only placeholders in the selected template (%s)',
    (translation, expected, reads) => {
      const composer = createComposer({
        locale: 'en',
        messages: { en: translation === undefined ? {} : { 'Count {n}': translation } },
      })
      let count = 0
      expect(
        composer._('Count {n}', {
          get n() {
            return ++count
          },
        }),
      ).toBe(expected)
      expect(count).toBe(reads)
    },
  )

  it('ignores an unused invalid date in fallback locale and missing handler results', () => {
    const composer = createComposer({
      locale: 'fr',
      fallbackLocale: 'en',
      messages: { en: { 'Due {date}': 'No deadline' } },
      missing: () => 'Status: {status}',
    })
    const values = { date: new Date(NaN), status: 'pending' }
    expect(composer._('Due {date}', values)).toBe('No deadline')
    expect(composer._('Scheduled {date}', values)).toBe('Status: pending')
  })
})

describe('SSR fallback composer', () => {
  it('isolates consecutive renders including a failed render on the same target', async () => {
    const options = { appTarget: {} }
    const read = (message?: string) =>
      renderToString(() => {
        const composer = useI18n()
        if (message) composer.setLocaleMessage('en', { headline: message })
        return writer => {
          writer.chunks.push(composer._('headline'))
        }
      }, options)
    expect(await read('request A')).toBe('request A')
    expect(await read()).toBe('headline')
    await expect(
      renderToString(() => {
        useI18n().setLocaleMessage('en', { headline: 'failed' })
        throw new Error('render failed')
      }, options),
    ).rejects.toThrow('render failed')
    expect(await read()).toBe('headline')
  })

  it('shares a root composer after its first child is disposed during overlapping renders', async () => {
    const run = (name: string) =>
      renderToString(() => {
        const child = createOwner()
        runWithOwner(child, () => {
          const composer = useI18n()
          expect(composer.availableLocales.value).toEqual([])
          composer.setLocaleMessage('en', { headline: name })
        })
        disposeOwner(child)
        return writer => {
          const composer = useI18n()
          composer.setLocaleMessage('fr', {})
          expect(composer.availableLocales.value).toEqual(['en', 'fr'])
          writer.chunks.push(composer._('headline'))
        }
      })
    expect(await Promise.all([run('left'), run('right')])).toEqual(['left', 'right'])
  })

  it('keeps client fallback and installed messages separate from ownerless SSR calls', async () => {
    expect(useI18n()).toBe(useI18n())
    const client = createI18n({ messages: { en: { headline: 'client' } } })
    client.install(null, [])
    expect(useI18n()).toBe(client.global)
    await renderToString(() => {
      expect(useI18n({ i18n: client })).toBe(client.global)
      expect(useI18n()._('headline')).toBe('headline')
      return async () => {
        await Promise.resolve()
        createI18n().install(null, [])
        expect(getActiveI18n()).toBeNull()
        useI18n().setLocaleMessage('en', { headline: 'detached' })
        expect(useI18n()._('headline')).toBe('headline')
      }
    })
    expect(useI18n()._('headline')).toBe('client')
  })
})

describe('format preset ownership', () => {
  it.each(['create', 'set', 'merge', 'get'])('isolates date and number options at %s', boundary => {
    setReactiveScheduling('sync')
    const locale = 'en-US'
    const date = Date.UTC(2026, 0, 1)
    const shortYear = new Intl.DateTimeFormat(locale, { year: '2-digit', timeZone: 'UTC' }).format(
      date,
    )
    const year: Intl.DateTimeFormatOptions = { year: 'numeric', timeZone: 'UTC' }
    const price = { minimumFractionDigits: 2 }
    const composer = createComposer({
      locale,
      datetimeFormats: { [locale]: { year, other: {} }, fr: { year } },
      numberFormats: { [locale]: { price, other: {} }, fr: { price } },
    })
    const read = () => [composer.d(date, 'year'), composer.n(1, 'price')]
    const observed: string[][] = []
    const effect = watchEffect(() => {
      observed.push(read())
    })
    try {
      let dateCopy = year
      let numberCopy: Intl.NumberFormatOptions = price
      if (boundary === 'set' || boundary === 'merge') {
        dateCopy = { year: '2-digit', timeZone: 'UTC' }
        numberCopy = { minimumFractionDigits: 1 }
        if (boundary === 'set') {
          composer.setDateTimeFormat(locale, { year: dateCopy })
          composer.setNumberFormat(locale, { price: numberCopy })
        } else {
          composer.mergeDateTimeFormat(locale, { year: dateCopy })
          composer.mergeNumberFormat(locale, { price: numberCopy })
        }
      } else if (boundary === 'get') {
        dateCopy = composer.getDateTimeFormat(locale).year
        numberCopy = composer.getNumberFormat(locale).price
      }

      const updated = boundary === 'set' || boundary === 'merge'
      dateCopy.year = updated ? 'numeric' : '2-digit'
      numberCopy.minimumFractionDigits = 0
      expect(composer.getDateTimeFormat(locale).year.year).toBe(updated ? '2-digit' : 'numeric')
      expect(composer.getNumberFormat(locale).price.minimumFractionDigits).toBe(updated ? 1 : 2)
      expect(read()).toEqual(updated ? [shortYear, '1.0'] : ['2026', '1.00'])
      expect(observed).toEqual(
        updated
          ? [
              ['2026', '1.00'],
              [shortYear, '1.00'],
              [shortYear, '1.0'],
            ]
          : [['2026', '1.00']],
      )
      expect(composer.getDateTimeFormat('fr').year.year).toBe('numeric')
      expect(composer.getNumberFormat('fr').price.minimumFractionDigits).toBe(2)
      expect('other' in composer.getDateTimeFormat(locale)).toBe(boundary !== 'set')
      expect('other' in composer.getNumberFormat(locale)).toBe(boundary !== 'set')
    } finally {
      effect.dispose()
    }
  })
})
