// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { computed, setReactiveScheduling, watchEffect } from '@rue-js/rue'

import { createComposer } from '../src'

afterEach(() => {
  setReactiveScheduling('microtask')
})

describe('i18n concurrency, module namespace, prototype safety, and availableLocales', () => {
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
