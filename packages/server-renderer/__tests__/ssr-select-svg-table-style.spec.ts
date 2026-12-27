// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
// @ts-expect-error jsdom has no @types/jsdom installed in this workspace
import { JSDOM } from 'jsdom'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const SVG_NS = 'http://www.w3.org/2000/svg'

async function readStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    text += decoder.decode(part.value, { stream: true })
  }
  return text + decoder.decode()
}

const flush = async () => {
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 40))
}

describe('BUG-SSR-01: <select value> SSR 与水合选中同步', () => {
  it('selects matching option during SSR, hydration, and reactive updates', async () => {
    const source = `
      export const View = props => (
        <select value={props.value}>
          <option value="a">A</option>
          <option value="b">B</option>
          <option value="c">C</option>
        </select>
      )
    `
    const server = compileNodePlan(source, 'server')
    const browser = compileNodePlan(source, 'hydrate')

    const html = await server.renderToString(server.View, { props: { value: 'b' } })
    expect(html).not.toContain('<select value=')
    expect(html).toContain('<option value="b" selected>')

    const host = document.createElement('div')
    host.innerHTML = html
    const select = host.querySelector('select')!
    expect(select.value).toBe('b')

    const handle = browser.hydrateRoot(host, browser.View, { props: { value: 'b' } })
    await handle.ready
    expect(select.value).toBe('b')
    expect(select.hasAttribute('value')).toBe(false)

    handle.updateProps({ value: 'c' })
    await flush()
    expect(select.value).toBe('c')
    handle.unmount()
  })

  it('supports multiple select, optgroup, text-only options, and preserves pre-hydration user edits', async () => {
    const multiSource = `
      export const View = props => (
        <select multiple value={props.value}>
          <optgroup label="Group">
            <option value="a">A</option>
            <option>B</option>
            <option value="c">C</option>
          </optgroup>
        </select>
      )
    `
    const server = compileNodePlan(multiSource, 'server')
    const browser = compileNodePlan(multiSource, 'hydrate')

    const html = await server.renderToString(server.View, { props: { value: ['B', 'c'] } })
    const host = document.createElement('div')
    host.innerHTML = html
    const select = host.querySelector('select')!
    expect(Array.from(select.selectedOptions).map(o => o.value)).toEqual(['B', 'c'])

    const handle = browser.hydrateRoot(host, browser.View, { props: { value: ['B', 'c'] } })
    await handle.ready
    expect(Array.from(select.selectedOptions).map(o => o.value)).toEqual(['B', 'c'])

    handle.updateProps({ value: ['a'] })
    await flush()
    expect(Array.from(select.selectedOptions).map(o => o.value)).toEqual(['a'])
    handle.unmount()

    // Preserve pre-hydration user edit when server already serialized matching default selection
    const singleSource = `
      export const View = props => (
        <select value={props.value}>
          <option value="a">A</option>
          <option value="b">B</option>
          <option value="c">C</option>
        </select>
      )
    `
    const sServer = compileNodePlan(singleSource, 'server')
    const sBrowser = compileNodePlan(singleSource, 'hydrate')
    const singleHost = document.createElement('div')
    singleHost.innerHTML = await sServer.renderToString(sServer.View, { props: { value: 'b' } })
    const singleSelect = singleHost.querySelector('select')!
    expect(singleSelect.value).toBe('b')
    singleSelect.value = 'a'

    const singleHandle = sBrowser.hydrateRoot(singleHost, sBrowser.View, { props: { value: 'b' } })
    await singleHandle.ready
    expect(singleSelect.value).toBe('a')

    singleHandle.updateProps({ value: 'c' })
    await flush()
    expect(singleSelect.value).toBe('c')
    singleHandle.unmount()
  })

  it('preserves literal and encoded NBSP while collapsing surrounding HTML whitespace', async () => {
    const server = compileNodePlan(
      `
      export const View = props => (
        <select multiple value={[props.value]}>
          <option>B C</option>
          <option>{props.text()}</option>
          <option dangerouslySetInnerHTML={{ __html: ' &nbsp;B   C&#160; ' }} />
          <option value="other" dangerouslySetInnerHTML={{ __html: '&nbsp;B C&nbsp;' }} />
        </select>
      )
    `,
      'server',
    )
    const value = '\u00a0B C\u00a0'
    let reads = 0
    const html = await server.renderToString(server.View, {
      props: {
        value,
        text: () => {
          reads++
          return ' \t\u00a0B\n\f C\u00a0\r '
        },
      },
    })
    expect(reads).toBe(1)
    expect(html.match(/<option selected>/g)).toHaveLength(2)
    const host = document.createElement('div')
    host.innerHTML = html
    const select = host.querySelector('select')!
    expect(Array.from(select.selectedOptions, option => [option.index, option.value])).toEqual([
      [1, value],
      [2, value],
    ])
  })

  it('selects the first single match and all multiple matches across groups per render', async () => {
    const server = compileNodePlan(
      `
      const Options = () => <><option>other</option><optgroup><option value="x">first</option></optgroup><option>x</option></>
      export const View = () => <div>
        <select value="x"><Options /></select>
        <select defaultValue="x"><Options /></select>
        <select multiple defaultValue={['x']}><Options /></select>
      </div>
    `,
      'server',
    )
    const renders = await Promise.all([
      server.renderToString(server.View),
      server.renderToString(server.View),
    ])
    for (const html of renders) {
      expect(html.match(/<option value="x" selected>/g)).toHaveLength(3)
      expect(html.match(/<option selected>/g)).toHaveLength(1)
      const host = document.createElement('div')
      host.innerHTML = html
      expect(
        Array.from(host.querySelectorAll('select'), select =>
          Array.from(select.selectedOptions, option => option.index),
        ),
      ).toEqual([[1], [1], [1, 2]])
    }
  })

  it('applies controlled select value on mountClaimRoot without SSR markup', async () => {
    const source = `
      export const View = props => (
        <select value={props.value}>
          <option value="a">A</option>
          <option value="b">B</option>
        </select>
      )
    `
    const browser = compileNodePlan(source, 'hydrate')
    const host = document.createElement('div')
    const handle = browser.mountClaimRoot(host, browser.View, { props: { value: 'b' } })
    await handle.ready
    expect(host.querySelector('select')!.value).toBe('b')
    handle.unmount()
  })
})

describe('BUG-SSR-02: 流式 Suspense 在 SVG Shell 结束后输出恢复片段', () => {
  it('buffers SVG Suspense resume scripts until after the main shell closes', async () => {
    const source = `
      import { Suspense } from '@rue-js/rue'
      export { renderToReadableStream } from '@rue-js/runtime/server'
      const Fast = () => <circle cx="10" cy="10" r="5" />
      const Slow = async () => {
        await new Promise(resolve => setTimeout(resolve, 20))
        return <line x1="0" y1="0" x2="1" y2="1" />
      }
      export const View = () => (
        <svg viewBox="0 0 20 20">
          <Suspense fallback={<rect width="4" height="4" />}>
            <Fast />
          </Suspense>
          <Slow />
        </svg>
      )
    `
    const server = compileNodePlan(source, 'server')
    const stream = await server.renderToReadableStream(server.View)
    const wire = await readStreamText(stream)

    const svgCloseIndex = wire.indexOf('</svg>')
    const resumeIndex = wire.indexOf('data-rue-resume="0"')
    expect(svgCloseIndex).toBeGreaterThan(-1)
    expect(resumeIndex).toBeGreaterThan(svgCloseIndex)

    const dom = new JSDOM(`<!doctype html><body>${wire}</body>`, {
      runScripts: 'dangerously',
      url: 'http://localhost/',
    })
    try {
      const doc = dom.window.document
      const circle = doc.querySelector('circle')
      const line = doc.querySelector('line')
      expect(circle?.namespaceURI).toBe(SVG_NS)
      expect(line?.namespaceURI).toBe(SVG_NS)
      expect(doc.querySelector('rect')).toBeNull()
      expect(doc.querySelector('template')).toBeNull()
      expect(doc.querySelector('script')).toBeNull()
    } finally {
      dom.window.close()
    }

    const snapshot = await stream.html
    expect(snapshot).toContain('<circle')
    expect(snapshot).toContain('<line')
    expect(snapshot).not.toContain('data-rue-resume')
    expect(snapshot).not.toContain('<script')
  })

  it('buffers SVG Suspense client-render error templates until after the main shell closes', async () => {
    const source = `
      import { Suspense } from '@rue-js/rue'
      export { renderToReadableStream } from '@rue-js/runtime/server'
      const Broken = () => {
        throw new Error('svg suspense boom')
      }
      const Slow = async () => {
        await new Promise(resolve => setTimeout(resolve, 15))
        return <line x1="0" y1="0" x2="1" y2="1" />
      }
      export const View = () => (
        <svg viewBox="0 0 20 20">
          <Suspense fallback={<rect width="4" height="4" />}>
            <Broken />
          </Suspense>
          <Slow />
        </svg>
      )
    `
    const server = compileNodePlan(source, 'server')
    const stream = await server.renderToReadableStream(server.View, {
      onError: () => 'SVG_ERR',
    })
    const wire = await readStreamText(stream)

    const svgCloseIndex = wire.indexOf('</svg>')
    const errTemplateIndex = wire.indexOf('data-rue-client-render="0"')
    expect(svgCloseIndex).toBeGreaterThan(-1)
    expect(errTemplateIndex).toBeGreaterThan(svgCloseIndex)
  })
})

describe('BUG-SSR-07: <table><tr> 省略 <tbody> 的水合认领', () => {
  it('hydrates table without explicit tbody for single row, multiple rows, thead/tfoot, and keyed list', async () => {
    const simpleSource = `
      export const View = props => (
        <table>
          <thead>
            <tr><th>Head</th></tr>
          </thead>
          <tr><td>{props.first}</td></tr>
          <tr><td>{props.second}</td></tr>
          <tfoot>
            <tr><td>Foot</td></tr>
          </tfoot>
        </table>
      )
    `
    const server = compileNodePlan(simpleSource, 'server')
    const browser = compileNodePlan(simpleSource, 'hydrate')

    const html = await server.renderToString(server.View, {
      props: { first: 'row-1', second: 'row-2' },
    })
    const host = document.createElement('div')
    host.innerHTML = html
    const existingRows = Array.from(host.querySelectorAll('tbody > tr'))
    expect(existingRows).toHaveLength(2)

    const handle = browser.hydrateRoot(host, browser.View, {
      props: { first: 'row-1', second: 'row-2' },
    })
    await handle.ready
    expect(Array.from(host.querySelectorAll('tbody > tr'))).toEqual(existingRows)
    expect(host.querySelectorAll('td')[0].textContent).toBe('row-1')
    expect(host.querySelectorAll('td')[1].textContent).toBe('row-2')
    expect(host.querySelector('tfoot td')?.textContent).toBe('Foot')

    handle.updateProps({ first: 'updated-1', second: 'updated-2' })
    await flush()
    expect(host.querySelectorAll('td')[0].textContent).toBe('updated-1')
    expect(host.querySelectorAll('td')[1].textContent).toBe('updated-2')
    handle.unmount()

    // Keyed list directly inside <table> without <tbody>
    const listSource = `
      export const View = props => (
        <table>
          {props.rows.map(row => (
            <tr key={row.id}><td>{row.name}</td></tr>
          ))}
        </table>
      )
    `
    const listServer = compileNodePlan(listSource, 'server')
    const listBrowser = compileNodePlan(listSource, 'hydrate')
    const listHost = document.createElement('div')
    listHost.innerHTML = await listServer.renderToString(listServer.View, {
      props: {
        rows: [
          { id: 1, name: 'A' },
          { id: 2, name: 'B' },
        ],
      },
    })
    const firstRow = listHost.querySelector('tbody > tr')
    const listHandle = listBrowser.hydrateRoot(listHost, listBrowser.View, {
      props: {
        rows: [
          { id: 1, name: 'A' },
          { id: 2, name: 'B' },
        ],
      },
    })
    await listHandle.ready
    expect(listHost.querySelector('tbody > tr')).toBe(firstRow)

    listHandle.updateProps({
      rows: [
        { id: 2, name: 'B' },
        { id: 3, name: 'C' },
      ],
    })
    await flush()
    expect(
      Array.from(listHost.querySelectorAll('tbody > tr > td')).map(td => td.textContent),
    ).toEqual(['B', 'C'])
    listHandle.unmount()
  })

  it('keeps explicit tbody and rawHTML tbody intact while still detecting genuine mismatches', async () => {
    const explicitSource = `
      export const View = () => (
        <table>
          <tbody dangerouslySetInnerHTML={{ __html: '<tr><td>raw</td></tr>' }} />
        </table>
      )
    `
    const server = compileNodePlan(explicitSource, 'server')
    const browser = compileNodePlan(explicitSource, 'hydrate')
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View)
    const tbody = host.querySelector('tbody')
    const handle = browser.hydrateRoot(host, browser.View)
    await handle.ready
    expect(host.querySelector('tbody')).toBe(tbody)
    expect(host.querySelector('td')?.textContent).toBe('raw')
    handle.unmount()

    const mismatchServer = compileNodePlan(
      `export const View = () => <table><tr><td>A</td></tr><tr><td>B</td></tr></table>`,
      'server',
    )
    const mismatchBrowser = compileNodePlan(
      `export const View = () => <table><tr><td>A</td></tr></table>`,
      'hydrate',
    )
    const mismatchHost = document.createElement('div')
    mismatchHost.innerHTML = await mismatchServer.renderToString(mismatchServer.View)
    expect(() => mismatchBrowser.hydrateRoot(mismatchHost, mismatchBrowser.View)).toThrow(
      /Rue hydration mismatch/,
    )
  })
})

describe('BUG-SSR-09: SSR 与水合阶段 className/style 过滤布尔 false', () => {
  it('omits false className and false style entries in SSR and hydration, and toggles reactively', async () => {
    const source = `
      export const View = props => (
        <div
          className={props.active && 'on'}
          style={{ display: props.hidden && 'none', color: props.color }}
        >
          x
        </div>
      )
    `
    const server = compileNodePlan(source, 'server')
    const browser = compileNodePlan(source, 'hydrate')

    const html = await server.renderToString(server.View, {
      props: { active: false, hidden: false, color: 'red' },
    })
    expect(html).not.toContain('false')
    expect(html).not.toContain('class=')
    expect(html).toContain('style="color: red"')

    const emptyStyleHtml = await server.renderToString(server.View, {
      props: { active: false, hidden: false, color: false },
    })
    expect(emptyStyleHtml).not.toContain('false')
    expect(emptyStyleHtml).not.toContain('class=')
    expect(emptyStyleHtml).not.toContain('style=')

    const host = document.createElement('div')
    host.innerHTML = html
    const div = host.querySelector('div')!

    const handle = browser.hydrateRoot(host, browser.View, {
      props: { active: false, hidden: false, color: 'red' },
    })
    await handle.ready
    expect(div.hasAttribute('class')).toBe(false)
    expect(div.getAttribute('style')).toBe('color: red')

    handle.updateProps({ active: true, hidden: true, color: 'blue' })
    await flush()
    expect(div.getAttribute('class')).toBe('on')
    expect(div.getAttribute('style')).toBe('display: none; color: blue')

    handle.updateProps({ active: false, hidden: false, color: false })
    await flush()
    expect(div.hasAttribute('class')).toBe(false)
    expect(div.hasAttribute('style')).toBe(false)
    handle.unmount()
  })
})

describe('HTML template hydration', () => {
  it('claims nested template contents and resumes at the outer sibling', async () => {
    const source = `export const View = () => <div>
      <template><template><span>saved</span></template></template>
      <svg><foreignObject><div><svg><circle /></svg></div></foreignObject></svg>
    </div>`
    const server = compileNodePlan(source, 'server')
    const browser = compileNodePlan(source, 'hydrate')
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View)
    const outer = host.querySelector('template')!
    const inner = outer.content.querySelector('template')!
    const span = inner.content.querySelector('span')!
    const svg = outer.nextElementSibling!
    const circle = svg.querySelector('circle')!
    expect(span.textContent).toBe('saved')

    const handle = browser.hydrateRoot(host, browser.View)
    await handle.ready
    expect(host.querySelector('template')).toBe(outer)
    expect(outer.content.querySelector('template')).toBe(inner)
    expect(inner.content.querySelector('span')).toBe(span)
    expect(host.querySelector('span')).toBeNull()
    expect(outer.nextElementSibling).toBe(svg)
    expect(svg.querySelector('circle')).toBe(circle)
    expect(circle.namespaceURI).toBe(SVG_NS)
    handle.unmount()
  })

  it('reports the path and tag of a mismatched template child', async () => {
    const source = `export const View = () => <template><span>saved</span></template>`
    const server = compileNodePlan(source, 'server')
    const browser = compileNodePlan(source, 'hydrate')
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View)
    const content = host.querySelector('template')!.content
    content.querySelector('span')!.replaceWith(document.createElement('em'))
    expect(() => browser.hydrateRoot(host, browser.View)).toThrow(
      'Rue hydration mismatch at root/0/1: expected <span> in http://www.w3.org/1999/xhtml, found EM',
    )
  })

  it('mounts template children in the content fragment', async () => {
    const browser = compileNodePlan(
      'export const View = () => <template><span>saved</span></template>',
      'hydrate',
    )
    const host = document.createElement('div')
    const handle = browser.mountClaimRoot(host, browser.View)
    await handle.ready
    expect(host.querySelector('template')!.content.querySelector('span')?.textContent).toBe('saved')
    expect(host.querySelector('span')).toBeNull()
    handle.unmount()
  })
})

describe('MathML hydration', () => {
  const mathNS = 'http://www.w3.org/1998/Math/MathML'
  const htmlNS = 'http://www.w3.org/1999/xhtml'

  it('reuses parsed nodes and creates new branches with the same namespaces', async () => {
    const source = `
      const Formula = props => <section>
        <math><mrow><mi>{props.name}</mi><mi><mglyph /><i>x</i></mi><mtext><span>unit</span></mtext><mn>2</mn></mrow></math>
        <p>after</p>
        <svg><foreignObject><div><math><mi>x</mi></math></div></foreignObject><circle /></svg>
        <template><math><mi>y</mi></math><b>end</b></template>
      </section>
      export const View = props => <main>
        <Formula name={props.name} />
        {props.more ? <Formula name="z" /> : null}
      </main>
    `
    const server = compileNodePlan(source, 'server')
    const browser = compileNodePlan(source, 'hydrate')
    const props = { name: 'x', more: false }
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View, { props })

    function checkNamespaces(section: Element) {
      const content = section.querySelector('template')!.content
      const mathNodes = section.querySelectorAll('math, mrow, mi, mglyph, mtext, mn')
      expect(mathNodes).toHaveLength(9)
      for (const node of mathNodes) {
        expect(node.namespaceURI).toBe(mathNS)
      }
      for (const tag of ['i', 'span', 'p', 'div', 'template']) {
        expect(section.querySelector(tag)!.namespaceURI).toBe(htmlNS)
      }
      for (const tag of ['svg', 'foreignObject', 'circle']) {
        expect(section.querySelector(tag)!.namespaceURI).toBe(SVG_NS)
      }
      expect(content.querySelector('math')!.namespaceURI).toBe(mathNS)
      expect(content.querySelector('mi')!.namespaceURI).toBe(mathNS)
      expect(content.querySelector('b')!.namespaceURI).toBe(htmlNS)
    }
    const original = host.querySelector('section')!
    checkNamespaces(original)
    const math = original.querySelector('math')!
    const mi = math.querySelector('mi')!
    const text = Array.from(mi.childNodes).find(node => node instanceof Text)!
    expect(text.data).toBe('x')
    const handle = browser.hydrateRoot(host, browser.View, { props })
    await handle.ready
    expect(host.querySelector('math')).toBe(math)
    expect(host.querySelector('mi')).toBe(mi)
    expect(mi.contains(text)).toBe(true)

    handle.updateProps({ name: 'a', more: true })
    await flush()
    expect(host.querySelector('mi')).toBe(mi)
    expect(mi.contains(text)).toBe(true)
    expect(text.data).toBe('a')
    checkNamespaces(original)
    const added = host.querySelectorAll('section')[1]
    checkNamespaces(added)
    expect(added.querySelector('mi')!.textContent).toBe('z')
    handle.unmount()
  })

  it('rejects a same-name HTML element inside MathML', async () => {
    const source = 'export const View = () => <math><mi>x</mi></math>'
    const server = compileNodePlan(source, 'server')
    const browser = compileNodePlan(source, 'hydrate')
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View)
    host.querySelector('mi')!.replaceWith(document.createElement('mi'))
    expect(() => browser.hydrateRoot(host, browser.View)).toThrow(`expected <mi> in ${mathNS}`)
  })
})
