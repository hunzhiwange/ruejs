// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const source = `export { nextTick } from '@rue-js/rue'
export const View = props => <ul>{props.rows.map((row, index) =>
  <li key={row.id} data-index={index}><input/>{row.label}{props.suffix}</li>
)}</ul>`

it('keeps the claimed input and selection through keyed updates and stops removed rows', async () => {
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const a = { id: 1, label: 'A' }
  const b = { id: 2, label: 'B' }
  const c = { id: 3, label: 'C' }
  const props = { rows: [a], suffix: '' }
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, { props })
  document.body.append(host)
  const first = host.querySelector('li')!
  const input = first.querySelector('input')!
  const root = client.hydrateRoot(host, client.View, { props })
  try {
    await root.ready
    input.focus()
    input.value = 'unsaved draft'
    input.setSelectionRange(2, 7, 'backward')
    const blur = vi.fn()
    input.addEventListener('blur', blur)
    const update = async (rows: typeof props.rows, suffix = '') => {
      root.updateProps({ rows, suffix })
      await client.nextTick()
      const nodes = [...host.querySelectorAll('li')]
      expect(nodes.map(node => node.textContent)).toEqual(rows.map(row => row.label + suffix))
      expect(nodes.map(node => node.dataset.index)).toEqual(rows.map((_, index) => String(index)))
      expect(nodes[rows.findIndex(row => row.id === a.id)]).toBe(first)
      expect(first.querySelector('input')).toBe(input)
      expect(document.activeElement).toBe(input)
      expect([
        input.value,
        input.selectionStart,
        input.selectionEnd,
        input.selectionDirection,
      ]).toEqual(['unsaved draft', 2, 7, 'backward'])
      expect(blur).not.toHaveBeenCalled()
    }
    await update([a, b])
    const removed = host.querySelectorAll('li')[1]
    const renamed = { ...a, label: 'B' }
    await update([renamed, b])
    await update([renamed, c, b])
    await update([c, b, renamed])
    await update([c, renamed])
    await update([c, renamed], '!')
    expect(removed.isConnected).toBe(false)
    expect(removed.textContent).toBe('B')
  } finally {
    root.unmount()
    host.remove()
  }
})
