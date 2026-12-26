// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { appendChild } from '../src/compiler-runtime/dom.browser'
import { setFormControlValue } from '../src/compiler-runtime/form-controls'
import { _$compiledSelectValue } from '../src/compiler-runtime/select-value'
import { patchDOMProps, setDOMProperty, setDOMValue } from '../src/dom/props'
import { effect, setReactiveScheduling, signal } from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'

let disposers: Array<() => void> = []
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

describe('form controls: IME guard, option resync, and select clearing', () => {
  it('BUG-DOM-02: guards controlled <input> and <textarea> during IME composition and syncs on compositionend', async () => {
    setReactiveScheduling('sync')
    const text = signal('')
    const section = document.createElement('section')
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    section.append(input, textarea)
    document.body.appendChild(section)

    const stopInput = effect(() => {
      setDOMValue(input, text.get())
    })
    const stopTextarea = effect(() => {
      setDOMValue(textarea, text.get())
    })
    disposers.push(
      () => stopInput.dispose(),
      () => stopTextarea.dispose(),
    )

    input.addEventListener('input', event => {
      text.set((event.target as HTMLInputElement).value.toUpperCase())
    })
    textarea.addEventListener('input', event => {
      text.set((event.target as HTMLTextAreaElement).value.toUpperCase())
    })

    // Connected <input>: value must not be clobbered during IME composition
    input.focus()
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    input.value = 'ni'
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'ni' }))
    expect(input.value).toBe('ni')
    expect(text.get()).toBe('NI')

    // After compositionend without trailing input, deferred controlled value is synced
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'ni' }))
    await Promise.resolve()
    expect(input.value).toBe('NI')

    // Connected <textarea>: value must not be clobbered during IME composition
    textarea.focus()
    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    textarea.value = 'hao'
    textarea.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'hao' }))
    expect(textarea.value).toBe('hao')
    expect(text.get()).toBe('HAO')

    // Accepted IME commit with trailing input preserves committed value
    textarea.value = '好'
    textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '好' }))
    textarea.dispatchEvent(new InputEvent('input', { bubbles: true, data: '好' }))
    await Promise.resolve()
    expect(textarea.value).toBe('好')
    expect(text.get()).toBe('好')
  })

  it('BUG-DOM-02: guards detached and Shadow DOM controlled text inputs during IME composition', async () => {
    const detached = document.createElement('input')
    setFormControlValue(detached, '')
    detached.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    detached.value = 'pin'
    setFormControlValue(detached, 'PIN')
    expect(detached.value).toBe('pin')
    detached.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await Promise.resolve()
    expect(detached.value).toBe('PIN')

    const host = document.createElement('div')
    document.body.appendChild(host)
    const shadow = host.attachShadow({ mode: 'open' })
    const shadowInput = document.createElement('input')
    shadow.appendChild(shadowInput)

    setFormControlValue(shadowInput, '')
    shadowInput.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true, composed: true }),
    )
    shadowInput.value = 'zhong'
    setFormControlValue(shadowInput, 'ZHONG')
    expect(shadowInput.value).toBe('zhong')

    shadowInput.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, composed: true }),
    )
    await Promise.resolve()
    expect(shadowInput.value).toBe('ZHONG')
  })

  it('BUG-DOM-04: dynamic <option value> updates resync controlled parent <select> (single, optgroup, multiple)', () => {
    // 1. Single select
    const select = document.createElement('select')
    _$compiledSelectValue(select, 'b')

    const opt1 = document.createElement('option')
    setDOMValue(opt1, 'a')
    opt1.textContent = 'a'
    appendChild(select, opt1)

    const opt2 = document.createElement('option')
    setDOMValue(opt2, 'c')
    opt2.textContent = 'c'
    appendChild(select, opt2)

    expect(select.selectedIndex).toBe(-1)
    expect(select.value).toBe('')

    // Updating option value to match controlled select value immediately selects it
    setDOMValue(opt2, 'b')
    expect(select.options[1].value).toBe('b')
    expect(select.value).toBe('b')
    expect(select.selectedIndex).toBe(1)
    expect(opt2.selected).toBe(true)

    // Moving the selected option's value away from controlled value clears selection
    setDOMValue(opt2, 'd')
    expect(select.value).toBe('')
    expect(select.selectedIndex).toBe(-1)
    expect(opt2.selected).toBe(false)

    // 2. Option inside <optgroup>
    const groupedSelect = document.createElement('select')
    _$compiledSelectValue(groupedSelect, 'target')
    const group = document.createElement('optgroup')
    const groupedOption = document.createElement('option')
    setDOMValue(groupedOption, 'initial')
    appendChild(group, groupedOption)
    appendChild(groupedSelect, group)

    expect(groupedSelect.selectedIndex).toBe(-1)
    setDOMValue(groupedOption, 'target')
    expect(groupedSelect.value).toBe('target')
    expect(groupedOption.selected).toBe(true)

    // 3. Multiple select
    const multi = document.createElement('select')
    multi.multiple = true
    _$compiledSelectValue(multi, ['x', 'y'])

    const m1 = document.createElement('option')
    const m2 = document.createElement('option')
    setDOMValue(m1, 'x')
    setDOMValue(m2, 'z')
    appendChild(multi, m1)
    appendChild(multi, m2)
    expect(m1.selected).toBe(true)
    expect(m2.selected).toBe(false)

    setDOMValue(m2, 'y')
    expect(m2.selected).toBe(true)

    setDOMValue(m1, 'w')
    expect(m1.selected).toBe(false)
    expect(m2.selected).toBe(true)

    // 4. Uncontrolled select is not overwritten when option value updates
    const uncontrolled = document.createElement('select')
    const u1 = document.createElement('option')
    u1.value = 'first'
    const u2 = document.createElement('option')
    u2.value = 'second'
    u2.selected = true
    uncontrolled.append(u1, u2)
    expect(uncontrolled.selectedIndex).toBe(1)

    setDOMValue(u1, 'updated')
    expect(uncontrolled.selectedIndex).toBe(1)
    expect(u2.selected).toBe(true)
  })

  it('BUG-DOM-11: setting controlled <select value> to undefined or null clears selection', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const mounted = track(
      mountCompiledFixture(
        `
          import { signal } from '@rue-js/rue';
          export const sel = signal('b');
          export const View = () => <select value={sel.get()}>
            <option value="a">a</option>
            <option value="b">b</option>
          </select>;
        `,
        { host },
      ),
    )

    const select = host.querySelector('select')!
    expect(select.value).toBe('b')
    expect(select.selectedIndex).toBe(1)

    mounted.exports.sel.set(undefined)
    await mounted.flush()
    expect(select.value).toBe('')
    expect(select.selectedIndex).toBe(-1)
    expect(select.options[0].selected).toBe(false)
    expect(select.options[1].selected).toBe(false)

    mounted.exports.sel.set('a')
    await mounted.flush()
    expect(select.value).toBe('a')
    expect(select.selectedIndex).toBe(0)

    mounted.exports.sel.set(null)
    await mounted.flush()
    expect(select.value).toBe('')
    expect(select.selectedIndex).toBe(-1)
  })

  it('BUG-DOM-11: distinguishes empty string from undefined/null and clears multi-select on undefined', () => {
    const select = document.createElement('select')
    const emptyOpt = document.createElement('option')
    emptyOpt.value = ''
    emptyOpt.textContent = 'Empty'
    const optA = document.createElement('option')
    optA.value = 'a'
    optA.textContent = 'A'
    select.append(emptyOpt, optA)

    // Explicit empty string selects the empty option
    _$compiledSelectValue(select, '')
    expect(select.selectedIndex).toBe(0)
    expect(emptyOpt.selected).toBe(true)

    // undefined clears selection completely (does not select <option value="">)
    _$compiledSelectValue(select, undefined)
    expect(select.selectedIndex).toBe(-1)
    expect(emptyOpt.selected).toBe(false)
    expect(optA.selected).toBe(false)

    // null also clears selection completely
    _$compiledSelectValue(select, 'a')
    expect(select.selectedIndex).toBe(1)
    _$compiledSelectValue(select, null)
    expect(select.selectedIndex).toBe(-1)
    expect(optA.selected).toBe(false)

    // Multiple select clears all options when set to undefined or null
    const multi = document.createElement('select')
    multi.multiple = true
    const m1 = document.createElement('option')
    m1.value = 'a'
    const m2 = document.createElement('option')
    m2.value = 'b'
    multi.append(m1, m2)

    _$compiledSelectValue(multi, ['a', 'b'])
    expect(m1.selected).toBe(true)
    expect(m2.selected).toBe(true)

    _$compiledSelectValue(multi, undefined)
    expect(m1.selected).toBe(false)
    expect(m2.selected).toBe(false)
    expect(multi.selectedIndex).toBe(-1)

    _$compiledSelectValue(multi, ['b'])
    expect(m2.selected).toBe(true)
    _$compiledSelectValue(multi, null)
    expect(m2.selected).toBe(false)
    expect(multi.selectedIndex).toBe(-1)

    // Initially controlled with undefined stays unselected when options mount afterward
    const lateSelect = document.createElement('select')
    _$compiledSelectValue(lateSelect, undefined)
    const lateOpt = document.createElement('option')
    lateOpt.value = 'first'
    appendChild(lateSelect, lateOpt)
    expect(lateSelect.selectedIndex).toBe(-1)
    expect(lateOpt.selected).toBe(false)
  })
})

it('updates native input reset defaults without replacing live edits', () => {
  const form = document.createElement('form')
  const text = document.createElement('input')
  const box = document.createElement('input')
  box.type = 'checkbox'
  form.append(text, box)
  setDOMProperty(text, 'defaultValue', 'hello')
  setDOMProperty(box, 'defaultChecked', true)
  expect([text.value, box.checked]).toEqual(['hello', true])
  text.value = 'pinyin'
  text.dispatchEvent(new CompositionEvent('compositionstart'))
  box.checked = false
  setDOMProperty(text, 'defaultValue', 'next')
  expect([text.value, box.checked]).toEqual(['pinyin', false])
  form.reset()
  expect([text.value, box.checked]).toEqual(['next', true])
  setDOMProperty(text, 'defaultValue', null)
  setDOMProperty(box, 'defaultChecked', false)
  expect([text.hasAttribute('value'), box.hasAttribute('checked')]).toEqual([false, false])
})

it('gives an explicitly empty controlled input priority over spread defaults', () => {
  const form = document.createElement('form')
  const input = document.createElement('input')
  form.append(input)
  patchDOMProps(input, { value: '', defaultValue: 'reset' })
  expect(input.value).toBe('')
  form.reset()
  expect(input.value).toBe('reset')
})

it.each(['direct', 'spread'])('restores native values after %s binding removal', async mode => {
  const host = document.createElement('div')
  const binding = mode === 'direct' ? 'value={props.get().value}' : '{...props.get()}'
  const mounted = track(
    mountCompiledFixture(
      `
        import { signal } from '@rue-js/rue'
        export const props = signal({ value: 0.5 })
        const selection = signal('Label')
        export const View = () => <form>
          <progress ${binding}/>
          <select value={selection.get()}><option ${binding}>Label</option></select>
          <input type="radio" checked name="kind" ${binding}/>
          <input type="checkbox" name="flag"/>
          <input type="text" ${binding}/>
        </form>
      `,
      { host },
    ),
  )
  const form = host.querySelector('form')!
  const progress = form.querySelector('progress')!
  const option = form.querySelector('option')!
  const radio = form.querySelector<HTMLInputElement>('[type=radio]')!
  const checkbox = form.querySelector<HTMLInputElement>('[type=checkbox]')!
  const text = form.querySelector<HTMLInputElement>('[type=text]')!
  for (const props of [
    { value: 0.5 },
    { value: null },
    { value: '' },
    {},
    { value: undefined },
    { value: 0 },
    { value: 0.5 },
  ]) {
    mounted.exports.props.set(props)
    await mounted.flush()
    const value = props.value
    const attribute = value == null ? null : String(value)
    expect([progress, option, radio].map(el => el.getAttribute('value'))).toEqual([
      attribute,
      attribute,
      attribute,
    ])
    expect(progress.position).toBe(value == null ? -1 : Number(value))
    expect(option.value).toBe(attribute ?? 'Label')
    expect(option.selected).toBe(value == null)
    const data = new FormData(form)
    expect(data.get('kind')).toBe(attribute ?? 'on')
    expect(checkbox.value).toBe('on')
    expect(data.has('flag')).toBe(false)
    expect(text.value).toBe(attribute ?? '')
  }
})
