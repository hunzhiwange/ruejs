// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { mountCompiledFixture } from './compiled-component-test-utils'
import { captureBlockFocus, restoreBlockFocus } from '../src/compiler-runtime/block'
import {
  _$mountCompiledKeyedSingleRowDirect,
  _$reconcileKeyed,
} from '../src/compiler-runtime/compact-keyed-list'
import { onError } from '../src/compiler-runtime/component-errors'
import {
  _$selectorCleanupRegistry,
  createSelectorSubscriptions,
  type SelectorKeyCleanup,
} from '../src/runtime-core/reactive-kernel/selector'
import {
  createOwner,
  createSelector,
  disposeOwner,
  onOwnerCleanup,
  runWithOwner,
  signal,
} from '../src/runtime-core/compiled'
import { nextTick } from '../src/runtime-core/reactive.browser'

const disposers: Array<() => void> = []

const track = <T extends { dispose: () => void }>(mounted: T): T => {
  disposers.push(mounted.dispose)
  return mounted
}

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) {
    try {
      dispose()
    } catch {
      // ignore
    }
  }
  document.body.innerHTML = ''
})

const mount = (source: string) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  return track(mountCompiledFixture(source, { host }))
}

describe('branch focus restoration across input types (BUG-DOM-08)', () => {
  it.each(['checkbox', 'radio', 'number', 'email'] as const)(
    'switches from focused text input to type=%s without throwing InvalidStateError or remounting on same-branch refresh',
    async targetType => {
      const errors: unknown[] = []
      disposers.push(
        onError(error => {
          errors.push(error)
        }),
      )

      const mounted = mount(`
        import { signal } from '@rue-js/rue';
        export const mode = signal('text');
        export const tick = signal(0);
        export const View = () => <div>
          {(tick.get(), mode.get() === 'text')
            ? <input type="text" value="hello" />
            : <input type="${targetType}" />}
        </div>;
      `)

      const textInput = mounted.host.querySelector<HTMLInputElement>('input[type="text"]')!
      textInput.focus()
      textInput.setSelectionRange(1, 4)

      mounted.exports.mode.set(targetType)
      await mounted.flush()

      const nextInput = mounted.host.querySelector<HTMLInputElement>(`input[type="${targetType}"]`)!
      expect(nextInput).not.toBeNull()
      expect(document.activeElement).toBe(nextInput)
      expect(errors).toEqual([])

      // Same-branch re-evaluation must keep the existing DOM node intact
      if (targetType === 'checkbox' || targetType === 'radio') {
        nextInput.checked = true
      } else {
        nextInput.value = targetType === 'number' ? '42' : 'a@b.c'
      }
      mounted.exports.tick.set(1)
      await mounted.flush()

      const afterTick = mounted.host.querySelector<HTMLInputElement>(`input[type="${targetType}"]`)!
      expect(afterTick).toBe(nextInput)
      if (targetType === 'checkbox' || targetType === 'radio') {
        expect(afterTick.checked).toBe(true)
      } else {
        expect(afterTick.value).toBe(targetType === 'number' ? '42' : 'a@b.c')
      }
    },
  )

  it('preserves focus and selection range when switching between text-selectable controls', async () => {
    const mounted = mount(`
      import { signal } from '@rue-js/rue';
      export const mode = signal('text');
      export const View = () => <div>
        {mode.get() === 'text'
          ? <input type="text" value="abcdef" />
          : <textarea value="abcdef" />}
      </div>;
    `)

    const textInput = mounted.host.querySelector<HTMLInputElement>('input[type="text"]')!
    textInput.focus()
    textInput.setSelectionRange(2, 5)

    mounted.exports.mode.set('textarea')
    await mounted.flush()

    const textarea = mounted.host.querySelector<HTMLTextAreaElement>('textarea')!
    expect(document.activeElement).toBe(textarea)
    expect(textarea.selectionStart).toBe(2)
    expect(textarea.selectionEnd).toBe(5)
  })

  it('tolerates throwing selection getters and setSelectionRange implementations', () => {
    const source = document.createElement('input')
    source.type = 'text'
    source.value = 'hello'
    document.body.appendChild(source)
    source.focus()
    Object.defineProperty(source, 'selectionStart', {
      configurable: true,
      get() {
        throw new DOMException('invalid state', 'InvalidStateError')
      },
    })

    const captured = captureBlockFocus({ first: source, last: source })
    expect(captured).toEqual({
      path: [0],
      start: null,
      end: null,
      direction: null,
    })

    const target = document.createElement('input')
    target.type = 'text'
    target.value = 'world'
    target.setSelectionRange = () => {
      throw new DOMException('invalid state', 'InvalidStateError')
    }
    document.body.appendChild(target)

    expect(() =>
      restoreBlockFocus(
        { first: target, last: target },
        { path: [0], start: 1, end: 3, direction: 'forward' },
      ),
    ).not.toThrow()
    expect(document.activeElement).toBe(target)
  })

  it('does not throw InvalidStateError when switching from focused text input to checkbox in an opaque slot', async () => {
    const errors: unknown[] = []
    disposers.push(
      onError(error => {
        errors.push(error)
      }),
    )

    const mounted = mount(`
      import { signal } from '@rue-js/rue';
      export const mode = signal('text');
      export const View = () => <div>
        {(() => mode.get() === 'text' ? <input type="text" value="hello" /> : <input type="checkbox" />)()}
      </div>;
    `)

    const textInput = mounted.host.querySelector<HTMLInputElement>('input[type="text"]')!
    textInput.focus()
    textInput.setSelectionRange(2, 4)

    mounted.exports.mode.set('checkbox')
    await mounted.flush()

    const checkbox = mounted.host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(checkbox).not.toBeNull()
    expect(document.activeElement).toBe(checkbox)
    expect(errors).toEqual([])
  })
})

describe('ownerless keyed list shared selector isolation (BUG-DOM-09)', () => {
  const createDirectSelectorRow = (
    isSelected: ReturnType<typeof createSelector<number>>,
    id: number,
    onNotify: (id: number, selected: boolean) => void,
    target: Parameters<typeof _$mountCompiledKeyedSingleRowDirect>[3],
  ) =>
    _$mountCompiledKeyedSingleRowDirect(
      () => {
        const li = document.createElement('li')
        onOwnerCleanup(
          isSelected.subscribeKeyUnique(id, () => {
            const active = isSelected(id)
            li.className = active ? 'selected' : ''
            onNotify(id, active)
          }),
        )
        return [li, li]
      },
      () => {},
      undefined,
      target,
    )

  it('keeps sibling list subscriptions alive on overlapping and disjoint keys after whole-parent clear', async () => {
    const selected = signal(1)
    const selectorOwner = createOwner()
    const isSelected = runWithOwner(selectorOwner, () => createSelector(() => selected.get()))!
    const ulA = document.createElement('ul')
    const ulB = document.createElement('ul')
    document.body.append(ulA, ulB)

    const logA: Array<[number, boolean]> = []
    const logB: Array<[number, boolean]> = []

    const rowsA = _$reconcileKeyed(
      ulA,
      null,
      [],
      [1, 2],
      id => id,
      (id, _index, target) =>
        createDirectSelectorRow(
          isSelected,
          id,
          (rowId, active) => logA.push([rowId, active]),
          target,
        ),
      false,
      true,
    )
    const rowsB = _$reconcileKeyed(
      ulB,
      null,
      [],
      [1, 2, 3],
      id => id,
      (id, _index, target) =>
        createDirectSelectorRow(
          isSelected,
          id,
          (rowId, active) => logB.push([rowId, active]),
          target,
        ),
      false,
      true,
    )
    disposers.push(() => {
      for (const row of rowsB) row.dispose()
      disposeOwner(selectorOwner)
    })

    logA.length = 0
    logB.length = 0

    // Clearing list A hits the whole-parent replaceChildren fast path
    _$reconcileKeyed(
      ulA,
      null,
      rowsA,
      [],
      id => id,
      (id, _index, target) =>
        createDirectSelectorRow(
          isSelected,
          id,
          (rowId, active) => logA.push([rowId, active]),
          target,
        ),
      false,
      true,
    )
    expect(ulA.childNodes).toHaveLength(0)

    // Overlapping key transition: 1 -> 2
    selected.set(2)
    await nextTick()
    expect(logA).toEqual([])
    expect((ulB.children[0] as HTMLElement).className).toBe('')
    expect((ulB.children[1] as HTMLElement).className).toBe('selected')
    expect((ulB.children[2] as HTMLElement).className).toBe('')

    // Disjoint key transition: 2 -> 3
    selected.set(3)
    await nextTick()
    expect(logA).toEqual([])
    expect((ulB.children[1] as HTMLElement).className).toBe('')
    expect((ulB.children[2] as HTMLElement).className).toBe('selected')
  })

  it('keeps sibling list subscriptions alive when clearing an ownerless list via range deletion', async () => {
    const selected = signal(1)
    const selectorOwner = createOwner()
    const isSelected = runWithOwner(selectorOwner, () => createSelector(() => selected.get()))!
    const ulA = document.createElement('ul')
    const header = document.createElement('li')
    header.textContent = 'header'
    const anchor = document.createComment('list-a-end')
    ulA.append(header, anchor)

    const ulB = document.createElement('ul')
    document.body.append(ulA, ulB)

    const logA: number[] = []
    const rowsA = _$reconcileKeyed(
      ulA,
      anchor,
      [],
      [1, 2],
      id => id,
      (id, _index, target) =>
        createDirectSelectorRow(isSelected, id, rowId => logA.push(rowId), target),
      false,
      true,
    )
    const rowsB = _$reconcileKeyed(
      ulB,
      null,
      [],
      [1, 2],
      id => id,
      (id, _index, target) => createDirectSelectorRow(isSelected, id, () => {}, target),
      false,
      true,
    )
    disposers.push(() => {
      for (const row of rowsB) row.dispose()
      disposeOwner(selectorOwner)
    })

    logA.length = 0

    // Because `header` precedes rowsA, clearing enters the Range deletion branch
    _$reconcileKeyed(
      ulA,
      anchor,
      rowsA,
      [],
      id => id,
      (id, _index, target) =>
        createDirectSelectorRow(isSelected, id, rowId => logA.push(rowId), target),
      false,
      true,
    )
    expect(ulA.children).toHaveLength(1)
    expect(ulA.firstChild).toBe(header)

    selected.set(2)
    await nextTick()
    expect(logA).toEqual([])
    expect((ulB.children[0] as HTMLElement).className).toBe('')
    expect((ulB.children[1] as HTMLElement).className).toBe('selected')
  })

  it('disposeHandles only unregisters passed handles belonging to the same registry', () => {
    const untrack = <T>(fn: () => T): T => fn()
    const subscriptions = createSelectorSubscriptions<number>(untrack)
    let runsA1 = 0
    let runsB1 = 0
    let runsB2 = 0

    const disposeA1 = subscriptions.subscribeKeyUnique(1, () => {
      runsA1 += 1
    }) as SelectorKeyCleanup
    const disposeB1 = subscriptions.subscribeKeyUnique(1, () => {
      runsB1 += 1
    }) as SelectorKeyCleanup
    const disposeB2 = subscriptions.subscribeKeyUnique(2, () => {
      runsB2 += 1
    }) as SelectorKeyCleanup

    const registry = disposeA1[_$selectorCleanupRegistry]!
    registry.disposeHandles!([disposeA1])

    subscriptions.notify(1, 2)
    expect(runsA1).toBe(1)
    expect(runsB1).toBe(2)
    expect(runsB2).toBe(2)

    // Remaining single subscriber on key 1 still cleans up cleanly
    disposeB1()
    disposeB2()
    subscriptions.notify(2, 1)
    expect(runsB1).toBe(2)
    expect(runsB2).toBe(2)
  })
})
