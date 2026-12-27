// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

it('preserves hidden until-found through parsing, hydration and spread updates', async () => {
  const source = 'export const View = p => <button {...p.attrs} aria-hidden={false}>match</button>'
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const props = { attrs: { hidden: 'until-found', disabled: 'until-found', title: 'a"&b' } }
  const html = await server.renderToString(server.View, { props })
  expect(html).toContain(' hidden="until-found"')
  expect(html).toContain(' disabled ')
  expect(html).toContain(' title="a&quot;&amp;b"')
  expect(html).toContain(' aria-hidden="false"')
  const host = document.createElement('div')
  host.innerHTML = html
  const button = host.querySelector('button')!
  const check = (hidden: string | null) => {
    expect(host.firstElementChild).toBe(button)
    expect(button.getAttribute('hidden')).toBe(hidden)
    expect(button.getAttribute('aria-hidden')).toBe('false')
  }
  check('until-found')
  const root = client.hydrateRoot(host, client.View, { props })
  await root.ready
  check('until-found')
  expect(button.getAttribute('disabled')).toBe('')
  expect(button.title).toBe('a"&b')
  const update = async (attrs: Record<string, unknown>, expected: string | null) => {
    root.updateProps({ attrs })
    await vi.waitFor(() => check(expected))
  }
  await update({ hidden: true }, '')
  await update({ hidden: false }, null)
  await update({ hidden: 'until-found' }, 'until-found')
  await update({ hidden: null }, null)
  await update({ HIDDEN: 'until-found' }, 'until-found')
  await update({}, null)
  root.unmount()
})

it('keeps boolean hidden serialization for values other than until-found', async () => {
  const server = compileNodePlan('export const View = p => <div hidden={p.hide}/>', 'server')
  const render = (hide: unknown) => server.renderToString(server.View, { props: { hide } })
  expect(await render(true)).toContain('<div hidden>')
  expect(await render('other')).toContain('<div hidden>')
  expect(await render(false)).toContain('<div>')
  expect(await render(null)).toContain('<div>')
})
