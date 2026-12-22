// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import FragmentRefsDemo from '../../../app/pages/examples/home-demos/FragmentRefsDemo'
import { createMountedCompiledTestComponent } from './compiler-capability-test-runtime'
import { click, mountContainer, waitForContent } from './page-test-utils'
import type { BlockRecord } from '../src/compiler-runtime/block'

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
})

function mountDemo() {
  const host = mountContainer()
  dispose = createMountedCompiledTestComponent(
    FragmentRefsDemo as unknown as () => BlockRecord,
    host,
  ).dispose
  const inputs = () => Array.from(host.querySelectorAll('input'))
  const button = (text: string, index = 0) =>
    Array.from(host.querySelectorAll('button')).filter(el => el.textContent?.trim() === text)[index]
  return { host, inputs, button }
}

it('checks the first invalid email in current DOM order and keeps edits on moved rows', async () => {
  const { host, inputs, button } = mountDemo()
  const [, malformed, blank] = inputs()
  await click(button('上移', 2))
  await waitForContent(() => expect(inputs()[1]).toBe(blank))
  await click(button('检查邮箱'))
  expect(document.activeElement).toBe(blank)
  expect(host.querySelectorAll('[aria-invalid="true"]')).toHaveLength(2)
  for (const input of [blank, malformed]) {
    input.value = 'member@example.com'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await click(button('上移', 2))
  await waitForContent(() => expect(inputs()[1]).toBe(malformed))
  expect(malformed.value).toBe('member@example.com')
  await click(button('检查邮箱'))
  await waitForContent(() => expect(host.textContent).toContain('全部 3 个邮箱格式正确'))
})

it('disables checks on an empty list and focuses a newly added email', async () => {
  const { inputs, button } = mountDemo()
  for (const remaining of [2, 1, 0]) {
    await click(button('移除'))
    await waitForContent(() => expect(inputs()).toHaveLength(remaining))
  }
  await waitForContent(() => expect(button('检查邮箱').disabled).toBe(true))
  await click(button('添加邮箱'))
  await waitForContent(() => {
    expect(inputs()).toHaveLength(1)
    expect(document.activeElement).toBe(inputs()[0])
    expect(button('检查邮箱').disabled).toBe(false)
  })
})
