// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createIslandContainerHtml,
  deserializeIslandProps,
  mountRueIsland,
  registerRueIsland,
  serializeIslandProps,
  startRueIslandLoader,
} from '../../runtime/src/island'

const flush = async (times = 10) => {
  for (let i = 0; i < times; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

describe('Island lifecycle, named exports, DOM moves, and props protocol', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  describe('first interaction', () => {
    function setup(html: string, mount: (el: Element) => void, interaction = 'click') {
      const root = document.body.appendChild(document.createElement('main'))
      root.innerHTML = createIslandContainerHtml({
        id: 'control',
        entry: 'control.js',
        component: 'Control',
        hydrate: 'interaction',
        interaction,
        html,
      })
      const stop = startRueIslandLoader({ root, resolveModule: () => ({ mount }) })
      return { island: root.firstElementChild!, stop }
    }

    it('delivers the activated checkbox state and leaves subsequent clicks native', async () => {
      const seen: boolean[] = []
      const { island, stop } = setup('<input type="checkbox">', el => {
        const box = el.querySelector('input')!
        box.addEventListener('click', () => seen.push(box.checked))
      })
      const box = island.querySelector('input')!
      box.click()
      expect(box.checked).toBe(true)
      await flush()
      expect(box.checked).toBe(true)
      box.click()
      expect(seen).toEqual([true, false])
      stop()
    })

    it('delivers the click to the mounted listener and submits the form once', async () => {
      const click = vi.fn()
      const { island, stop } = setup('<form><button>Send</button></form>', el => {
        el.querySelector('button')!.addEventListener('click', click)
      })
      const submit = vi.fn((event: Event) => event.preventDefault())
      island.addEventListener('submit', submit)
      island.querySelector('button')!.click()
      await flush()
      expect(click).toHaveBeenCalledTimes(1)
      expect(submit).toHaveBeenCalledTimes(1)
      stop()
    })

    it('preserves keyboard fields and the initial target across hydration', async () => {
      const seen: unknown[] = []
      const { island, stop } = setup(
        '<button>Open</button><input>',
        el => {
          el.querySelector('button')!.addEventListener('keydown', e => {
            seen.push([e.target, e.key, e.code, e.shiftKey, e.altKey])
          })
        },
        'keydown',
      )
      const button = island.querySelector('button')!
      const key = new KeyboardEvent('keydown', {
        bubbles: true,
        key: 'Enter',
        code: 'Enter',
        shiftKey: true,
        altKey: true,
      })
      button.dispatchEvent(key)
      island.querySelector('input')!.dispatchEvent(key)
      await flush()
      expect(seen).toEqual([[button, 'Enter', 'Enter', true, true]])
      stop()
    })

    it('captures focus on a child and delivers the non-bubbling focus event', async () => {
      const focus = vi.fn()
      const { island, stop } = setup(
        '<input>',
        el => {
          el.querySelector('input')!.addEventListener('focus', focus)
        },
        'focus',
      )
      const input = island.querySelector('input')!
      input.focus()
      await flush()
      expect(document.activeElement).toBe(input)
      expect(focus).toHaveBeenCalledTimes(1)
      stop()
    })

    it.each(['move target', 'detach target', 'move island', 'stop'])(
      'discards pending replay after %s during hydration notification',
      async action => {
        const { island, stop } = setup('<button>Open</button>', () => {})
        const button = island.querySelector('button')!
        const click = vi.fn()
        document.body.addEventListener('click', click)
        island.addEventListener('rue:hydrate', () => {
          if (action === 'move target') document.body.append(button)
          else if (action === 'detach target') button.remove()
          else if (action === 'move island') document.body.append(island)
          else stop()
        })
        try {
          button.click()
          await flush()
          expect(click).toHaveBeenCalledTimes(1)
        } finally {
          document.body.removeEventListener('click', click)
          stop()
        }
      },
    )
  })

  describe('BUG-SSR-05: unmount handles on removal and loader stop', () => {
    it('unmounts an island removed during pending async hydration exactly once', async () => {
      const root = document.createElement('div')
      document.body.appendChild(root)
      root.innerHTML = createIslandContainerHtml({
        id: 'async-remove',
        component: 'AsyncWidget',
        entry: 'async-widget.js',
        props: {},
        html: '',
      })

      const island = root.querySelector('rue-island')!
      let hydratedEvents = 0
      island.addEventListener('rue:hydrate', () => {
        hydratedEvents += 1
      })

      let release!: () => void
      const ready = new Promise<void>(resolve => {
        release = resolve
      })
      let unmounted = 0

      const stop = startRueIslandLoader({
        root,
        resolveModule: () => ({ default: (() => () => {}) as any }),
        hydrateRoot: () => ({
          ready,
          unmount: () => {
            unmounted += 1
          },
        }),
      })

      await flush()
      island.remove()
      await flush()
      expect(unmounted).toBe(1)

      release()
      await flush()
      stop()

      expect(unmounted).toBe(1)
      expect(hydratedEvents).toBe(0)
      expect(island.getAttribute('data-rue-status')).not.toBe('hydrated')
    })

    it('unmounts pending and completed islands when stop() is called', async () => {
      const root = document.createElement('div')
      document.body.appendChild(root)
      root.innerHTML =
        createIslandContainerHtml({
          id: 'pending-stop',
          component: 'PendingWidget',
          entry: 'pending.js',
          props: {},
          html: '',
        }) +
        createIslandContainerHtml({
          id: 'ready-stop',
          component: 'ReadyWidget',
          entry: 'ready.js',
          props: {},
          html: '',
        })

      let releasePending!: () => void
      const pendingReady = new Promise<void>(resolve => {
        releasePending = resolve
      })
      const unmounted: string[] = []

      const stop = startRueIslandLoader({
        root,
        resolveModule: () => ({ default: (() => () => {}) as any }),
        hydrateRoot: container => {
          const id = container.getAttribute('data-rue-id')!
          return {
            ready: id === 'pending-stop' ? pendingReady : Promise.resolve(),
            unmount: () => {
              unmounted.push(id)
            },
          }
        },
      })

      await flush()
      stop()
      releasePending()
      await flush()

      expect(unmounted.sort()).toEqual(['pending-stop', 'ready-stop'])
    })

    it('unmounts a late async custom mount() handle if the island was removed in flight', async () => {
      const root = document.createElement('div')
      document.body.appendChild(root)
      root.innerHTML = createIslandContainerHtml({
        id: 'late-mount',
        component: 'CustomMount',
        entry: 'custom.js',
        props: {},
        html: '',
      })

      let resolveMount!: (handle: { unmount: () => void }) => void
      const unmount = vi.fn()

      const stop = startRueIslandLoader({
        root,
        resolveModule: () => ({
          mount: () =>
            new Promise<{ unmount: () => void }>(resolve => {
              resolveMount = resolve
            }),
        }),
      })

      await flush()
      root.querySelector('rue-island')!.remove()
      await flush()
      resolveMount({ unmount })
      await flush()
      stop()

      expect(unmount).toHaveBeenCalledTimes(1)
    })
  })

  describe('BUG-SSR-06: resolve named exports via exportName / data-rue-export', () => {
    it('hydrates the named export from data-rue-export even when default exists', async () => {
      const root = document.createElement('div')
      document.body.appendChild(root)
      root.innerHTML = createIslandContainerHtml({
        id: 'named-attr',
        component: 'Counter',
        entry: 'counter.js',
        exportName: 'Counter',
        props: { count: 1 },
        html: '<span>1</span>',
      })

      const DefaultComp = (() => () => {}) as any
      const Counter = (() => () => {}) as any
      const mounted: unknown[] = []
      const errors: unknown[] = []

      const stop = startRueIslandLoader({
        root,
        resolveModule: () => ({ default: DefaultComp, Counter }),
        hydrateRoot: (_el, comp) => {
          mounted.push(comp)
          return { ready: Promise.resolve(), unmount() {} }
        },
        onError: error => errors.push(error),
      })

      await flush()
      stop()

      expect(errors).toEqual([])
      expect(mounted).toEqual([Counter])
    })

    it('prefers manifest.exportName over data-rue-export and supports default exportName', async () => {
      const root = document.createElement('div')
      document.body.appendChild(root)
      root.innerHTML =
        createIslandContainerHtml({
          id: 'named-manifest',
          component: 'Panel',
          entry: 'panel.js',
          exportName: 'AttrPanel',
          props: {},
          html: '',
        }) +
        createIslandContainerHtml({
          id: 'default-explicit',
          component: 'DefaultPanel',
          entry: 'default.js',
          exportName: 'default',
          props: {},
          html: '',
        })

      const AttrPanel = (() => () => {}) as any
      const ManifestPanel = (() => () => {}) as any
      const DefaultPanel = (() => () => {}) as any
      const mounted: Record<string, unknown> = {}
      const errors: unknown[] = []

      const stop = startRueIslandLoader({
        root,
        manifest: {
          'named-manifest': {
            id: 'named-manifest',
            component: 'Panel',
            entry: 'panel.js',
            exportName: 'ManifestPanel',
          },
        },
        resolveModule: specifier =>
          specifier === 'panel.js' ? { AttrPanel, ManifestPanel } : { default: DefaultPanel },
        hydrateRoot: (el, comp) => {
          mounted[el.getAttribute('data-rue-id')!] = comp
          return { ready: Promise.resolve(), unmount() {} }
        },
        onError: error => errors.push(error),
      })

      await flush()
      stop()

      expect(errors).toEqual([])
      expect(mounted).toEqual({
        'named-manifest': ManifestPanel,
        'default-explicit': DefaultPanel,
      })
    })

    it('rejects missing named exports and inherited prototype properties', async () => {
      const island = document.createElement('rue-island')
      island.setAttribute('data-rue-export', 'Missing')
      const DefaultComp = (() => () => {}) as any

      await expect(
        mountRueIsland(island, { default: DefaultComp }, { island, props: {}, strategy: 'load' }),
      ).rejects.toThrow(TypeError)

      island.setAttribute('data-rue-export', 'toString')
      await expect(
        mountRueIsland(island, { default: DefaultComp }, { island, props: {}, strategy: 'load' }),
      ).rejects.toThrow(TypeError)
    })
  })

  describe('BUG-SSR-08: prevent duplicate hydration when moving islands in DOM', () => {
    it('does not unmount or re-hydrate a hydrated island moved within the same root', async () => {
      const root = document.createElement('div')
      document.body.appendChild(root)
      root.innerHTML =
        createIslandContainerHtml({
          id: 'move-direct',
          component: 'Card',
          entry: 'card.js',
          props: { a: 1 },
          html: '<b>x</b>',
        }) + '<section></section>'

      let hydrations = 0
      let unmounts = 0
      const stop = startRueIslandLoader({
        root,
        resolveModule: () => ({ default: (() => () => {}) as any }),
        hydrateRoot: () => {
          hydrations += 1
          return {
            ready: Promise.resolve(),
            unmount: () => {
              unmounts += 1
            },
          }
        },
      })

      await flush()
      expect(hydrations).toBe(1)
      expect(unmounts).toBe(0)

      const island = root.querySelector('rue-island')!
      root.querySelector('section')!.appendChild(island)
      await flush()

      expect(hydrations).toBe(1)
      expect(unmounts).toBe(0)

      stop()
      expect(unmounts).toBe(1)
    })

    it('does not re-hydrate when moving a wrapper or moving an in-flight island', async () => {
      const root = document.createElement('div')
      document.body.appendChild(root)
      root.innerHTML = `<div class="wrap">${createIslandContainerHtml({
        id: 'move-wrap',
        component: 'WrapCard',
        entry: 'wrap.js',
        props: {},
        html: '<i>w</i>',
      })}</div><aside></aside>`

      let release!: () => void
      const ready = new Promise<void>(resolve => {
        release = resolve
      })
      let hydrations = 0
      let unmounts = 0

      const stop = startRueIslandLoader({
        root,
        resolveModule: () => ({ default: (() => () => {}) as any }),
        hydrateRoot: () => {
          hydrations += 1
          return {
            ready,
            unmount: () => {
              unmounts += 1
            },
          }
        },
      })

      await flush()
      root.querySelector('aside')!.appendChild(root.querySelector('.wrap')!)
      await flush()
      release()
      await flush()

      expect(hydrations).toBe(1)
      expect(unmounts).toBe(0)
      expect(root.querySelector('rue-island')?.getAttribute('data-rue-status')).toBe('hydrated')

      stop()
      expect(unmounts).toBe(1)
    })

    it('does not re-hydrate an already-hydrated island detached and reinserted across ticks', async () => {
      const root = document.createElement('div')
      document.body.appendChild(root)
      root.innerHTML =
        createIslandContainerHtml({
          id: 'reinsert',
          component: 'Once',
          entry: 'once.js',
          props: {},
          html: '<span>once</span>',
        }) + '<section></section>'

      let hydrations = 0
      let unmounts = 0
      const stop = startRueIslandLoader({
        root,
        resolveModule: () => ({ default: (() => () => {}) as any }),
        hydrateRoot: () => {
          hydrations += 1
          return {
            ready: Promise.resolve(),
            unmount: () => {
              unmounts += 1
            },
          }
        },
      })

      await flush()
      const island = root.querySelector('rue-island')!
      island.remove()
      await flush()
      expect(unmounts).toBe(1)

      root.querySelector('section')!.appendChild(island)
      await flush()
      expect(registerRueIsland(island, { root })).toBeUndefined()
      expect(hydrations).toBe(1)

      stop()
    })
  })

  describe('BUG-SSR-10: preserve own __proto__ keys and reject sparse arrays', () => {
    it('preserves own __proto__ keys without mutating object prototypes', () => {
      const input = JSON.parse('{"__proto__":{"x":1},"y":2,"nested":{"__proto__":{"z":3}}}')
      const typedOwnProto: Record<string, unknown> = { label: 'typed' }
      Object.defineProperty(typedOwnProto, '__proto__', {
        value: new Date('2026-06-22T00:00:00.000Z'),
        enumerable: true,
        writable: true,
        configurable: true,
      })

      const round = deserializeIslandProps(serializeIslandProps(input))
      expect(Object.prototype.hasOwnProperty.call(round, '__proto__')).toBe(true)
      expect(Object.getPrototypeOf(round)).toBe(Object.prototype)
      expect(Object.getOwnPropertyDescriptor(round, '__proto__')?.value).toEqual({ x: 1 })
      expect(round.y).toBe(2)
      expect(Object.prototype.hasOwnProperty.call(round.nested, '__proto__')).toBe(true)
      expect(Object.getPrototypeOf(round.nested)).toBe(Object.prototype)
      expect(Object.getOwnPropertyDescriptor(round.nested, '__proto__')?.value).toEqual({ z: 3 })

      const typedRound = deserializeIslandProps(serializeIslandProps(typedOwnProto))
      expect(Object.prototype.hasOwnProperty.call(typedRound, '__proto__')).toBe(true)
      expect(Object.getPrototypeOf(typedRound)).toBe(Object.prototype)
      const protoValue = Object.getOwnPropertyDescriptor(typedRound, '__proto__')?.value
      expect(protoValue).toBeInstanceOf(Date)
      expect((protoValue as Date).toISOString()).toBe('2026-06-22T00:00:00.000Z')
    })

    it('throws TypeError when serializing sparse arrays instead of coercing holes to null', () => {
      // eslint-disable-next-line no-sparse-arrays
      expect(() => serializeIslandProps({ list: [1, , 3] })).toThrow(/sparse array hole/i)
      // eslint-disable-next-line no-sparse-arrays
      expect(() => serializeIslandProps([,])).toThrow(/sparse array hole/i)
      const empty: unknown[] = []
      empty.length = 2
      expect(() => serializeIslandProps({ empty })).toThrow(/sparse array hole/i)

      const deleted = [1, 2, 3]
      delete deleted[1]
      expect(() => serializeIslandProps({ deleted })).toThrow(/sparse array hole/i)

      // eslint-disable-next-line no-sparse-arrays
      expect(() => serializeIslandProps({ map: new Map([['k', [1, , 2]]]) })).toThrow(
        /sparse array hole/i,
      )
    })
  })
})
