import { isDeepStrictEqual as equal } from 'node:util'

// Runs in the browser, before Rue starts. Track observable values, not mutation counts.
export function installOutcomes() {
  const clean = text => text.replace(/\s+/g, ' ').trim()
  function read(node) {
    const out = {}
    if (
      node instanceof HTMLInputElement ||
      node instanceof HTMLTextAreaElement ||
      node instanceof HTMLSelectElement
    ) {
      out.value =
        node.type === 'file'
          ? Array.from(node.files, f => f.name).join(',')
          : node.multiple && node.options
            ? Array.from(node.selectedOptions, o => o.value).join(',')
            : node.value
      if (node.matches('input:is([type=checkbox],[type=radio])'))
        out.checked = node.indeterminate ? 'mixed' : node.checked
    }
    if ('disabled' in node) out.disabled = node.disabled
    if ('open' in node) out.open = node.open
    if (node.matches('button[aria-label^="Go to slide"]')) out['aria-current'] = 'false'
    if (node.tagName === 'PROGRESS') out.progress = node.value
    for (const attr of node.attributes) {
      const name = attr.name
      if (
        /^aria-(expanded|selected|pressed|checked|current|hidden|invalid|valuenow|disabled|label|busy)$|^data-(state|active|selected|theme|checked|open)$|^hidden$/.test(
          name,
        )
      )
        out[name] = attr.value
    }
    const tokens = [...node.classList].filter(c =>
      /^(hidden|active|selected|checked|invisible|collapse-open|collapse-close|.*-active|.*-selected|btn-primary|btn-secondary|btn-accent|btn-outline|bg-primary|text-primary|opacity-0|opacity-100|loading)$/.test(
        c,
      ),
    )
    if (tokens.length || node.matches('button, [role=tab], [role=option]'))
      out.classes = tokens.sort().join(' ')
    if (node.style)
      for (const k of [
        'display',
        'visibility',
        'backgroundColor',
        'color',
        'width',
        'height',
        'transform',
        'opacity',
      ])
        if (node.style[k]) out[k] = node.style[k]
    const text = clean(
      [...node.childNodes]
        .filter(n => n.nodeType === 3)
        .map(n => n.data)
        .join(''),
    )
    if (text) out.text = text
    return out
  }
  function snapshot(root) {
    const nodes = new Map()

    const walk = node => {
      if (node.matches('pre,script,style,aside,[data-rue-sidebar-href],.site-header,template'))
        return
      nodes.set(node, read(node))
      if (node.shadowRoot) for (const child of node.shadowRoot.children) walk(child)
      for (const child of node.children) walk(child)
    }
    walk(root)
    for (const n of document.body.children)
      if (!n.contains(root) && !n.matches('script,style,link')) walk(n)
    nodes.set(document.documentElement, read(document.documentElement))
    nodes.set(document.body, read(document.body))
    return nodes
  }

  // Use the ordered values within this example rather than SSR keys. A valid
  // post-interaction render can replace a row or create an overlay elsewhere.
  function facts(root) {
    const data = {}
    for (const [node, fields] of snapshot(root)) {
      for (const [name, value] of Object.entries(fields)) {
        // A textarea serializes its default as a child text node. The live value is authoritative.
        if (node.localName === 'textarea' && name === 'text') continue
        const key = node.localName + '.' + name
        ;(data[key] ??= []).push(value)
      }
    }
    return data
  }
  window.beginOutcome = el => {
    const root = el.closest('.component-preview') || document.querySelector('main')
    const timer = () =>
      [...root.querySelectorAll('[data-countdown-value]')].map(n => +n.dataset.countdownValue)
    const list = () => [...root.querySelectorAll('.list-shell li > span')].map(n => n.textContent)
    const oldList = list()
    const oldTimer = timer()
    const item = el.closest('li')?.querySelector('span')?.textContent
    const carousel = el.closest('[data-rue-carousel-current]')
    const previousSlide = Number(carousel?.dataset.rueCarouselCurrent)
    const edit = el.closest('[data-todo-edit-row]')
    const title = edit?.parentElement.querySelector('h3')
    const originalTitle = title?.textContent
    const panel = root.querySelector('.scoped-style-panel')
    const raised = panel?.classList.contains('is-raised')
    const before = facts(root)
    const initial = read(el)
    window.endOutcome = () => {
      const after = facts(root)
      const delta = []
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const a = before[key] || [],
          b = after[key] || []
        let i = 0
        while (i < a.length && a[i] === b[i]) i++
        if (i === a.length && i === b.length) continue
        if (a.length === b.length) {
          for (; i < a.length; i++) if (a[i] !== b[i]) delta.push([key, i, a[i], b[i]])
        } else {
          let j = a.length,
            k = b.length
          while (j > i && k > i && a[j - 1] === b[k - 1]) {
            j--
            k--
          }
          delta.push([key, i, a.slice(i, j), b.slice(i, k)])
        }
      }
      return {
        raised,
        isRaised: panel?.classList.contains('is-raised'),
        originalTitle,
        title: title?.textContent,
        editing: edit?.checkVisibility(),
        transfer: window.contract[2] === 'transfer' ? after['span.text'] : undefined,
        selectedKeys:
          window.contract[2] === 'tree'
            ? after['span.text'].filter(t => t.startsWith('["virtual-'))
            : undefined,
        rows:
          window.contract[2] === 'sort'
            ? after['span.text'].filter(t => window.contract[3].includes(t))
            : undefined,
        sort: window.contract[2] === 'sort' ? after['button.text'] : undefined,
        currentSlide: Number(carousel?.dataset.rueCarouselCurrent),
        previousSlide,
        slideCount: carousel?.querySelectorAll('[data-rue-carousel-dot]').length,
        editors: [...root.querySelectorAll('[data-rue-link-editor]')].map(e => e.value),
        previewText: ['level', 'branch'].includes(window.contract[2]) ? root.innerText : undefined,
        fields:
          window.contract[2] === 'fields'
            ? window.contract[3].map(([key, i]) => after[key]?.[i])
            : [],
        oldTimer,
        timer: timer(),
        oldList,
        list: list(),
        item,
        copied: window.copied,
        delta,
        initial,
        final: el.isConnected ? read(el) : null,
      }
    }
  }
}

// Each control-expectations.json entry is [type, label, kind, expected].
// "update" pins the complete set of semantic changes as [field, offset,
// previous, next]. Insertions and removals use arrays at the first differing
// offset. "stable" explicitly requires the original control and unchanged
// values, e.g. a presentation-only button or an already selected radio.
// Timers, virtual rows and other variable layouts assert domain values below.
// Never update the fixture automatically when a comparison fails.
export function verifyOutcome([, , kind, expected], actual) {
  const { delta, initial, final, list, oldList, item, timer, oldTimer } = actual
  const changes = delta.filter(
    ([key, ...values]) =>
      !(key === 'button.text' && values[1] === '已复制' && values[2] === '复制') &&
      !['transform', 'width', 'height', 'opacity', 'visibility', 'display'].includes(
        key.split('.')[1],
      ) &&
      !/enter-active|leave-active/.test(JSON.stringify(values)),
  )
  let ok = false
  if (kind === 'dispose') {
    const logs = changes.find(([key]) => key === 'p.text')
    if (logs) {
      const [, , before, after] = logs
      const tick = before[before.indexOf('Tick') + 1]
      const start = before[before.indexOf('Started') + 1]
      ok =
        final?.text === expected &&
        /^\d+$/.test(tick) &&
        after.some(line => line.endsWith('清理 timer：运行 ' + tick + ' 次，开始于 ' + start))
    }
  }
  if (kind === 'level') ok = actual.previewText.includes(expected)
  if (kind === 'raised') ok = actual.raised === true && actual.isRaised === expected
  if (kind === 'limit') ok = actual.dialog === expected && !changes.length
  if (kind === 'todo')
    ok =
      actual.editing === false &&
      actual.originalTitle &&
      actual.title === (expected ? 'Edited by Rue' : actual.originalTitle)
  if (kind === 'transfer') {
    const titles = actual.transfer
    const split = titles.indexOf('当前方案')
    ok =
      split > 0 &&
      titles.indexOf(expected[0]) >= 0 &&
      titles.indexOf(expected[0]) < split &&
      titles.indexOf(expected[1]) > split &&
      changes.some(
        ([key, , old, next]) => key === 'input.checked' && old === true && next === false,
      )
  }
  if (kind === 'step')
    ok =
      actual.slideCount > 1 &&
      actual.currentSlide ===
        (actual.previousSlide + expected + actual.slideCount) % actual.slideCount
  if (kind === 'expanded')
    ok = expected === null ? !final : final?.text === expected && final['aria-label'] === '收起全文'
  if (kind === 'editor') ok = actual.editors.some(value => value.startsWith(expected))
  if (kind === 'label') ok = final?.['aria-label'] === expected
  if (kind === 'input') ok = final?.value === expected
  if (kind === 'fields')
    ok = equal(
      actual.fields,
      expected.map(v => v[2]),
    )
  if (kind === 'branch')
    ok =
      final?.checked &&
      actual.previewText.includes('rust@' + expected) &&
      actual.previewText.includes('result-' + expected)
  if (kind === 'tree')
    ok =
      final?.classes.includes('selected') &&
      final.classes.includes('text-primary') &&
      equal(actual.selectedKeys, [JSON.stringify([expected])])
  if (kind === 'sort') ok = equal(actual.rows, expected) && actual.sort.includes('数学升序')
  if (kind === 'stable') ok = equal(initial, expected) && equal(final, expected) && !changes.length
  if (kind === 'update')
    ok =
      changes.length === expected.length &&
      expected.every(v => changes.some(actual => equal(v, actual)))
  if (kind === 'slide')
    ok = final?.['aria-current'] === 'true' && final['aria-label'] === 'Go to slide ' + expected
  if (kind === 'list') {
    if (expected === 6)
      ok =
        list.includes('6') &&
        equal(
          list.filter(x => x !== '6'),
          oldList,
        )
    else if (expected === 7) ok = equal(list, ['1', '2', '3', '4', '5'])
    else if (expected === 8)
      ok = !equal(list, oldList) && equal([...list].sort(), [...oldList].sort())
    else
      ok =
        oldList.includes(item) &&
        equal(
          list,
          oldList.filter(x => x !== item),
        )
  }
  if (kind === 'timer') {
    const values = { 12: [10, 24, 59], 15: [0, 0, 10, 0], 18: [2, 3, 0, 45], 21: [10, 0] }
    ok = equal(timer, values[expected]) && !equal(timer, oldTimer)
  }
  if (kind === 'copy') ok = actual.copied === expected
  return ok ? { ok: true } : { ok: false, mismatch: true, error: 'unexpected ' + kind, actual }
}
