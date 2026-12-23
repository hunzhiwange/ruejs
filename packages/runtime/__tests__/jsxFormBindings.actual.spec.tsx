// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { mountCompiledFixture } from './compiled-component-test-utils'

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ''
})

describe('JSX form bindings', () => {
  it('synchronizes text and checkbox state on input and change', async () => {
    const mounted = mountCompiledFixture(`
      import { signal } from '@rue-js/rue';
      export const text = signal('Rue model');
      export const accepted = signal(false);
      export const View = () => <section>
        <input data-text value={text.get()} onInput={event => text.set(event.target.value)} />
        <input data-check type="checkbox" checked={accepted.get()} onChange={event => accepted.set(event.target.checked)} />
        <p>{text.get()}:{String(accepted.get())}</p>
      </section>;
    `)
    dispose = mounted.dispose
    expect(document.querySelector('p')?.textContent).toBe('Rue model:false')
    const text = document.querySelector<HTMLInputElement>('[data-text]')!
    text.value = 'Rue next'
    text.dispatchEvent(new Event('input', { bubbles: true }))
    const check = document.querySelector<HTMLInputElement>('[data-check]')!
    check.checked = true
    check.dispatchEvent(new Event('change', { bubbles: true }))
    await mounted.flush()
    expect(document.querySelector('p')?.textContent).toBe('Rue next:true')
  })
})

function mountDemo(name: string) {
  const filename = name + 'Demo.tsx'
  const source = readFileSync('app/pages/examples/home-demos/' + filename, 'utf8')
  dispose = mountCompiledFixture(source, { exportName: 'default', filename }).dispose
  return document.querySelectorAll('input')
}

function edit(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

it('applies explicit conversions and waits for change on the note field', () => {
  const [message, trimmed, age, note, accepted] = mountDemo('FormInputs')
  edit(message, 'hello')
  edit(trimmed, '  Rue  ')
  edit(age, '42')
  edit(note, 'later')
  expect(document.body.textContent).toContain('消息：hello')
  expect(document.body.textContent).toContain('处理结果：Rue')
  expect(document.body.textContent).toContain('年龄：42')
  expect(document.body.textContent).toContain('备注：blur to sync')
  edit(age, '')
  expect(document.querySelectorAll('p')[2].textContent).toBe('年龄：')
  note.dispatchEvent(new Event('change', { bubbles: true }))
  accepted.click()
  expect(document.body.textContent).toContain('备注：later')
  expect(document.body.textContent).toContain('已同意：true')
})

it('passes strings and booleans through controlled component callbacks', () => {
  const [name, agree] = mountDemo('ControlledComponent')
  edit(name, 'Rue')
  agree.click()
  expect(document.body.textContent).toContain('姓名：Rue')
  expect(document.body.textContent).toContain('同意状态：是')
})

it('trims only the title in the multi-field example', () => {
  const [plain, title, enabled] = mountDemo('MultipleFields')
  edit(plain, 'A')
  edit(title, ' B ')
  edit(document.querySelector('textarea')!, ' C ')
  enabled.click()
  expect(Array.from(document.querySelectorAll('p'), p => p.textContent)).toEqual([
    '默认值：A',
    '标题：B',
    '内容： C ',
    '启用状态：是',
  ])
})
