import { installOutcomes, verifyOutcome } from './control-outcomes.mjs'
import { appendFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { createStaticPreviewServer } from '@rue-js/server-renderer/static'

// Expectations are versioned independently of the run. Never learn expected
// values from the page under test. Rows are keyed by route and pre-entry DOM
// index, then checked against the original control type and accessible label.
const expectations = JSON.parse(
  readFileSync(new URL('./control-expectations.json', import.meta.url), 'utf8'),
)
// Fixture times are local wall-clock values, including time picker "now".
const display = {
  viewport: { width: 1440, height: 960 },
  timezoneId: 'Asia/Shanghai',
  locale: 'en-US',
}
const staticDir = path.resolve('dist_static')
const server = createStaticPreviewServer({ staticDir })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
const report = process.env.RUE_CONTROL_REPORT || 'temp/static-controls.jsonl'
mkdirSync(path.dirname(report), { recursive: true })
writeFileSync(report, '')
const args = process.argv.slice(2)
const routes = args.length
  ? args
  : (await readdir(staticDir, { recursive: true }))
      .filter(f => path.basename(f) === 'index.html')
      .map(f => (f === 'index.html' ? '/' : '/' + path.dirname(f)))
// Start the longest interaction sequences early.
routes.sort((a, b) => Number(b === '/design/time-picker') - Number(a === '/design/time-picker'))
let next = 0,
  total = 0,
  failed = 0
// Capture identities before the entry module runs. A newly created control at
// the same selector is not a valid substitute.
function instrument() {
  window.localStorage.clear()
  let seed = 47
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const events = new WeakMap()
  const add = EventTarget.prototype.addEventListener
  const remove = EventTarget.prototype.removeEventListener
  const wrapped = new WeakMap()
  const observeHandler = fn => {
    if (!wrapped.has(fn))
      wrapped.set(fn, function (event, ...args) {
        if (window.active === this && event?.type) window.calls.push(event.type)
        return fn.call(this, event, ...args)
      })
    return wrapped.get(fn)
  }
  EventTarget.prototype.removeEventListener = function (t, fn, ...rest) {
    return remove.call(this, t, wrapped.get(fn) ?? fn, ...rest)
  }
  EventTarget.prototype.addEventListener = function (type, ...rest) {
    if (this instanceof Element) {
      if (!events.has(this)) events.set(this, new Set())
      events.get(this).add(type)
      if (typeof rest[0] === 'function') rest[0] = observeHandler(rest[0])
    }
    return add.call(this, type, ...rest)
  }
  const observe = ['click', 'input', 'change', 'keydown', 'pointerdown', 'focus', 'submit']
  window.trace = []
  for (const type of observe)
    add.call(
      document,
      type,
      event => {
        if (event.isTrusted && event.composedPath().includes(window.active)) trace.push(type)
      },
      true,
    )
  // Keep the test isolated from the host clipboard.
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: async text => {
        window.copied = text
      },
    },
  })
  window.bindings = el => {
    const types = new Set(events.get(el))
    for (const key of Object.getOwnPropertySymbols(el)) {
      if (key.description !== 'rue.compiledDelegatedHandlers') continue
      for (let item = el[key]; item; item = item.next) {
        types.add(item.type)
        const read = item.read
        item.read = () => {
          const fn = read()
          if (window.active === el && typeof fn === 'function') window.calls.push(item.type)
          return fn
        }
      }
    }
    return [...types].sort().join(',')
  }
  window.pos = el => {
    if (!el?.isConnected) return null
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    for (const node of [el, ...(el.labels || [])]) {
      const b = node.getBoundingClientRect()
      for (const u of [0.5, 0.25, 0.75]) {
        const x = b.x + b.width * u,
          y = b.y + b.height / 2
        if (node.contains(document.elementFromPoint(x, y))) return { x, y }
      }
    }
    return null
  }
  window.describeTarget = i => {
    const el = controls[i]
    const type = el.type
    return {
      i,
      type,
      cls: el.classList[0],
      name: (el.textContent.trim() || el.ariaLabel || el.placeholder || '').slice(0, 36),
      disabled: el.matches(':disabled'),
      readOnly: !!el.readOnly,
      events: bindings(el),
      key: el.getAttribute('data-rb'),
      timeNow:
        !!el.closest('[data-rue-time-picker-popup]') &&
        !el.matches('[data-rue-time-option],[data-rue-time-confirm]'),
      timePanel: !!el.closest('[data-rue-time-picker-popup]'),
      firstColorField:
        !!el.closest('[data-rue-color-picker-popup-host]') && !!controls[i - 1]?.matches('.tab'),
      colorInput: type === 'text' && !!el.closest('[data-rue-color-picker-popup-host]'),
      timeOption: el.matches('[data-rue-time-option]'),
      deferred: !!el.closest('[data-rue-async=pending]'),
    }
  }
  window.state = el =>
    [
      el.value,
      el.checked,
      el.selectedIndex,
      el.className,
      el.ariaExpanded,
      el.ariaSelected,
      el.ariaChecked,
      el.ariaPressed,
      el.textContent,
      el.parentElement?.className,
      el.getAttribute('aria-current'),
    ].join('|')
  window.start = i => {
    const el = controls[i]
    if (!el.isConnected) return { error: 'detached' }
    const visibleOption =
      el.matches(':enabled') && !!el.closest('[data-rue-time-picker-popup]') && el.checkVisibility()
    const point = visibleOption ? null : pos(el)
    if (el.matches('[data-rue-segmented-hidden]')) {
      const peer = [...el.parentElement.querySelectorAll('[data-rue-segmented-value]')].find(
        x => x.dataset.rueSegmentedValue !== 'string:' + el.value,
      )
      return { proxy: pos(peer), expected: peer.dataset.rueSegmentedValue.slice(7) }
    }
    if (el.matches('select.pointer-events-none')) {
      const root = el.closest('[data-rue-select-root]')
      return {
        proxy: pos(root.querySelector('[data-rue-select-trigger]')),
        multiple: true,
        expected: Array.from(el.options)
          .filter((option, index) => (index === 0 ? !option.selected : option.selected))
          .map(option => option.value),
      }
    }
    if (
      el.matches('[data-rue-time-clear]') &&
      !el.checkVisibility() &&
      el.parentElement.querySelector('input').value
    )
      return { inactive: true }

    if (!point && el.matches('[data-rue-filter-role=reset]'))
      return {
        open: pos(el.parentElement.querySelector('[data-rue-filter-role=item]:not(:checked)')),
        error: 'reset',
      }
    if (
      !point &&
      el.matches('[data-rue-color-picker-preset]') &&
      el.closest('[data-rue-color-picker-popup-host]')?.ariaHidden === 'false'
    ) {
      const buttons = el.closest('section').parentElement.querySelectorAll('button.rounded-full')
      return { open: pos(buttons[Number(el.dataset.rueColorPickerPresetGroup)]), error: 'preset' }
    }
    if (!point && !visibleOption && !el.matches(':disabled') && !el.closest('.drawer')) {
      const popup = el.closest(
        '[data-rue-time-picker-popup],[data-rue-tree-select-popup],[data-rue-color-picker-popup-host]',
      )
      const host = popup?.parentElement
      const row = el.closest('[data-todo-edit-row]')
      const panelTab = el.closest('.hidden')?.parentElement?.querySelector('.tab:not(.tab-active)')
      const opener =
        el.closest('details')?.querySelector('summary') ||
        el
          .closest('[data-rue-modal-root]')
          ?.closest('.component-preview')
          ?.querySelector('button:not(.tab)') ||
        el.closest('.dropdown')?.querySelector('[aria-haspopup] button') ||
        (row &&
          [...el.closest('.card').querySelectorAll('button')].find(
            b => b.textContent.trim() === '重命名',
          )) ||
        el.closest('[data-rue-select-root]')?.querySelector('[data-rue-select-trigger]') ||
        el.closest('.fab')?.querySelector('[tabindex]') ||
        el.closest('.drawer')?.querySelector('label.btn[for]') ||
        (el.matches('[data-rue-time-clear]') && el.parentElement.querySelector('input')) ||
        popup
          ?.closest('[data-rue-tree-select-root]')
          ?.querySelector('[data-rue-tree-select-selector]') ||
        (popup?.id && document.querySelector('[aria-controls="' + CSS.escape(popup.id) + '"]')) ||
        host?.querySelector(
          '[data-rue-time-picker] input,[data-rue-tree-select-selector],[data-rue-color-picker-trigger]',
        ) ||
        el.closest('.dropdown')?.querySelector('summary,[tabindex]') ||
        panelTab
      if (opener && (opener === panelTab || popup?.matches('[data-rue-time-picker-popup]'))) {
        window.panelTrigger = opener
        return { open: true, error: 'panel' }
      }
      if (opener && !el.matches('[type=checkbox]'))
        return { open: pos(opener), error: 'hidden', clear: el.matches('[data-rue-time-clear]') }
      if (!el.checkVisibility() && !el.labels?.length) return { error: 'hidden' }
    }
    if (window.contract) beginOutcome(el)
    window.calls = []
    window.active = el
    window.trace = []
    window.copied = null
    window.prev = state(el)
    window.tabGroup = el.closest('.component-preview') || el.closest('[role=tablist],.tabs')
    window.wasOpen = el.closest('.collapse')?.classList.contains('collapse-open')
    window.matchesBefore = document.querySelectorAll('main [data-rue-sidebar-href]').length
    if (!point && !visibleOption && !el.matches(':disabled')) el.focus({ preventScroll: true })
    return {
      point,
      focused: document.activeElement === el,
      disabled: el.matches(':disabled'),
      value: el.value,
      selected: el.selectedIndex,
      checked: el.checked,
    }
  }
  window.finish = i => {
    const el = controls[i]
    const changedState = state(el) !== prev
    const result = { trace, calls, changed: changedState }
    if (el.matches('[data-rue-segmented-value]'))
      result.ok = el.ariaDisabled === 'true' ? !changedState : el.ariaChecked === 'true'
    if (el.closest('[data-rue-async]') && el.hasAttribute('aria-expanded'))
      result.ok = el.ariaExpanded === 'true'
    if (el.classList.contains('collapse-title'))
      result.ok = el.closest('.collapse')?.classList.contains('collapse-open') !== wasOpen
    if (el.matches('[data-rue-time-option]')) result.ok = el.ariaSelected === 'true'
    if (el.matches('.copy-code-btn,[aria-label="复制代码"]')) result.ok = !!window.copied
    if (el.matches('button.tab') && el.getAttribute('role') === 'tab')
      result.ok =
        el.matches('.tab-active,[aria-selected=true],[data-state=active]') ||
        [...(window.tabGroup?.querySelectorAll('button.tab[aria-selected=true]') ?? [])].some(
          n => n.textContent === el.textContent,
        )
    if (el.placeholder?.startsWith('搜索条目 /'))
      result.ok =
        matchesBefore > 0 && document.querySelectorAll('main [data-rue-sidebar-href]').length === 0
    return result
  }
}
async function load(page, route, cold = false) {
  let release
  const gate = new Promise(r => (release = r))
  await page.route(
    '**/assets/main-*.js',
    async request => {
      await gate
      await request.continue()
    },
    { times: 1 },
  )
  try {
    await page.goto(base + route, { waitUntil: 'commit' })
    await page
      .waitForFunction(() => document.readyState !== 'loading')
      .catch(error => {
        throw new Error('HTML parsing before module release: ' + error.message)
      })
    const marked = await page.evaluate(() => {
      window.controls = [
        ...document.querySelectorAll('main button,main input,main select,main textarea'),
      ]
      return !!document.querySelector('[data-rb]')
    })
    if (!marked) return []
    if (cold)
      await page.evaluate(() => {
        // Independent client render: no serialized nodes are available to claim.
        const article = document.querySelector('#doc-body[data-site-markdown]')
        if (article)
          window.__RUE_STATIC_DOC_HTML_BY_ROUTE__ = { [location.pathname]: article.innerHTML }
        document.querySelector('#app').replaceChildren()
        window.__RUE_RECORD_BLOCKS__ = true
      })
  } finally {
    release()
  }
  await page.addStyleTag({
    content:
      '*{transition-duration:0s!important;animation-duration:0s!important;scroll-behavior:auto!important}',
  })
  if (cold) {
    await page.waitForFunction(
      () => document.querySelector('main') && document.querySelector('[data-rb]'),
    )
    await page.waitForFunction(() => !document.querySelector('[data-rue-async=pending]'))
    await page.waitForTimeout(200)
    return page.evaluate(() => {
      window.controls = [
        ...document.querySelectorAll('main button,main input,main select,main textarea'),
      ]
      return controls
        .filter(e => !e.closest('rue-light-signal'))
        .map(e => describeTarget(controls.indexOf(e)))
    })
  }
  await page
    .waitForFunction(() => document.querySelector('[data-site-ready]'))
    .catch(error => {
      throw new Error('site ready after module release: ' + error.message)
    })
  await page.waitForFunction(
    () =>
      !document.querySelector('[data-rue-async=pending]') ||
      location.pathname === '/jsx/async-hydration',
  )
  if (route === '/design/carousel')
    await page.waitForFunction(() =>
      controls
        .filter(el => el.hasAttribute('data-rue-carousel-dot'))
        .every(el => bindings(el).includes('click')),
    )
  return page.evaluate(() =>
    controls.map((el, i) => {
      if (!el.isConnected) throw new Error('detached during hydration ' + i)
      return describeTarget(i)
    }),
  )
}
// ElementHandle pins the original node through scrolling and actionability
// checks. A locator could silently point to a replacement after a re-render.
async function clickOriginal(handle) {
  try {
    await handle.asElement().click({ timeout: 3000 })
  } finally {
    await handle.dispose()
  }
}
async function exercise(p, d) {
  if (d.cls === 'tab' && d.type === 'button') {
    await p.keyboard.press('Escape')
    await p.waitForTimeout(50)
  }
  const drawer = await p.evaluate(
    i =>
      (controls[i].closest('.drawer-side,.drawer-toggle')
        ? controls[i].closest('.drawer')
        : null
      )?.querySelector('.drawer-toggle')?.id,
    d.i,
  )
  if (drawer) {
    await p.setViewportSize({ width: 650, height: 850 })
    const toggle = p.locator('#' + drawer)
    if (!(await toggle.isChecked())) await p.locator('label.btn[for="' + drawer + '"]').click()
    await p.waitForFunction(id => document.getElementById(id).checked, drawer)
    await p.waitForTimeout(350)
    if (d.cls === 'drawer-toggle') {
      await p
        .locator('label.drawer-overlay[for="' + drawer + '"]')
        .click({ position: { x: 325, y: 380 } })
      return {
        status: 'indirect',
        ok: !(await toggle.isChecked()),
        error: (await toggle.isChecked()) ? 'drawer did not close' : undefined,
      }
    }
  }
  const contract = d.contract
  let dialog
  if (contract?.[2] === 'limit')
    p.once('dialog', event => {
      dialog = event.message()
    })
  if (contract) assert.deepEqual(contract.slice(0, 2), [d.type, d.name])
  const start = () =>
    p.evaluate(
      ({ i, contract }) => {
        window.contract = contract
        return start(i)
      },
      { i: d.i, contract },
    )
  let st = await start()
  if (st.proxy) {
    await p.mouse.click(st.proxy.x, st.proxy.y)
    if (st.multiple) {
      const pos = await p.evaluate(
        i =>
          pos(
            controls[i]
              .closest('[data-rue-select-root]')
              .querySelector('[data-rue-select-option]:not(:disabled)'),
          ),
        d.i,
      )
      await p.mouse.click(pos.x, pos.y)
    }
    await p.waitForFunction(
      ({ i, expected, initial, multiple }) => {
        const el = controls[i]
        return multiple
          ? JSON.stringify([...el.selectedOptions].map(o => o.value)) === JSON.stringify(expected)
          : new FormData(el.form).get(el.name) === expected
      },
      { i: d.i, ...st },
    )
    return { status: 'indirect', ok: true }
  }
  // A nested target can require distinct steps (open picker, expand preset).
  const steps = new Set()
  while (st.open) {
    assert(!steps.has(st.error), 'opener did not reveal target: ' + st.error)
    steps.add(st.error)
    if (st.error === 'panel') {
      await clickOriginal(await p.evaluateHandle(() => window.panelTrigger))
      await p.waitForFunction(i => controls[i].checkVisibility(), d.i, { timeout: 2500 })
    } else await p.mouse.click(st.open.x, st.open.y)
    if (st.clear) await p.keyboard.insertText('12:34:56')
    await p.waitForTimeout(65)
    st = await start()
  }
  if (contract?.[2] === 'todo' && !st.error) {
    const input = await p.evaluateHandle(
      i => controls[i].closest('[data-todo-edit-row]').querySelector('input'),
      d.i,
    )
    await input.asElement().fill('Edited by Rue')
    await input.dispose()
    st = await start()
  }
  if (st.inactive) {
    await p.evaluate(i => controls[i].parentElement.querySelector('input').focus(), d.i)
    await p.keyboard.press('Tab')
    const unavailable = await p.evaluate(i => {
      const e = controls[i]
      if (document.activeElement === e) return false
      e.focus()
      return document.activeElement !== e && !e.checkVisibility()
    }, d.i)
    return {
      status: 'unavailable',
      ok: unavailable,
      error: unavailable ? undefined : 'unexpected focus',
    }
  }
  if (st.error) return { error: st.error }
  if (d.disabled !== st.disabled) return { error: 'state drift' }
  const press = k => p.keyboard.press(k)
  const click = async () => {
    if (st.point) await p.mouse.click(st.point.x, st.point.y)
    else if (st.focused) await press('Space')
  }
  if (d.disabled) {
    await click()
    const blocked = await p.evaluate(i => {
      const e = controls[i]
      e.focus()
      return e.matches(':disabled') && document.activeElement !== e
    }, d.i)
    const r = await p.evaluate(i => finish(i), d.i)
    return {
      ...r,
      ok: blocked && !r.trace.includes('click') && !r.calls.includes('click'),
      error:
        !blocked || r.trace.includes('click') || r.calls.includes('click')
          ? 'disabled changed'
          : undefined,
      status: 'disabled',
    }
  }
  if (!st.point && !st.focused && !d.timePanel) return { error: 'obstructed' }
  if (d.type === 'radio' && st.checked && d.events.includes('change')) {
    const peer = await p.evaluate(i => {
      const el = controls[i]
      // A table selection can replace the entire row. Exercise the original
      // checked option directly instead of first replacing it via a peer.
      if (el.closest('table')) return -1
      return controls.findIndex(
        x =>
          x !== el &&
          el.name &&
          x.type === 'radio' &&
          x.name === el.name &&
          x.form === el.form &&
          !x.disabled &&
          x.checkVisibility(),
      )
    }, d.i)
    if (peer >= 0) {
      await p.evaluate(i => controls[i].focus(), peer)
      await press('Space')
      await p.evaluate(
        () =>
          new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
      // Native checked changes before the accordion's controlled classes.
      // Capture the baseline only once the peer selection has committed.
      await p.waitForFunction(
        ({ peer, i, accordion }) => {
          const selected = controls[peer],
            original = controls[i]
          return (
            selected.checked &&
            !original.checked &&
            (!accordion ||
              (selected.closest('.collapse')?.classList.contains('collapse-open') &&
                original.closest('.collapse')?.classList.contains('collapse-close')))
          )
        },
        {
          peer,
          i: d.i,
          accordion:
            contract?.[2] === 'update' &&
            contract[3].some(change => change[2] === 'collapse-close'),
        },
        { timeout: 2500 },
      )
      st = await start()
      if (st.error) return { error: st.error }
    }
  }
  if (d.timePanel) {
    // The picker restores input focus after internal blur. Use its pointer
    // path so that the user's selection is independent of that focus timer.
    await clickOriginal(await p.evaluateHandle(i => controls[i], d.i))
  } else if (d.type === 'button' && d.events.includes('mousemove')) await click()
  else if (d.type === 'color') {
    const h = await p.evaluateHandle(i => controls[i], d.i)
    await h.asElement().fill('#13a4c2')
    await h.dispose()
  } else if (d.type === 'button' && ['清除颜色', '选择素材', '追加文件', '×'].includes(d.name))
    await click()
  else if (
    ((d.type === 'button' || d.type === 'submit' || d.type === 'reset') &&
      !d.events.includes('pointerdown')) ||
    d.type === 'radio' ||
    d.type === 'checkbox'
  ) {
    await p.evaluate(i => controls[i].focus({ preventScroll: true }), d.i)
    if (d.type === 'radio' && st.checked) {
      await clickOriginal(await p.evaluateHandle(i => controls[i], d.i))
    } else if (await p.evaluate(i => document.activeElement === controls[i], d.i))
      await press(d.type === 'radio' || d.type === 'checkbox' ? 'Space' : 'Enter')
    else await click()
  } else if (d.type === 'file') {
    const h = await p.evaluateHandle(i => controls[i], d.i)
    await h
      .asElement()
      .setInputFiles({ name: 'rue-test.txt', mimeType: 'text/plain', buffer: Buffer.from('rue') })
    await h.dispose()
  } else if (
    ['text', 'textarea', 'email', 'password', 'search', 'number', 'url', 'tel'].includes(d.type)
  ) {
    if (st.point && !d.colorInput) await click()
    await p.evaluate(i => controls[i].focus(), d.i)
    if (d.colorInput || contract?.[2] === 'input') {
      const h = await p.evaluateHandle(i => controls[i], d.i)
      try {
        await h.asElement().fill('rue-test-842')
      } finally {
        await h.dispose()
      }
    } else {
      await press('ControlOrMeta+a')
      await p.keyboard.insertText(
        d.type === 'number' ? '7' : st.value === 'rue-test-842' ? 'rue-test-843' : 'rue-test-842',
      )
    }
    if (d.events === 'change') await press('Tab')
  } else if (d.type.startsWith('select') || ['range', 'date', 'color'].includes(d.type)) {
    await p.evaluate(i => controls[i].focus(), d.i)
    if (d.type.startsWith('select')) {
      const h = await p.evaluateHandle(i => controls[i], d.i)
      const index = await h.evaluate(e => [...e.options].findIndex(o => !o.selected && !o.disabled))
      if (index >= 0) await h.asElement().selectOption({ index })
      else await press('ArrowDown')
      await h.dispose()
    } else await press(st.value === '0' ? 'ArrowUp' : 'ArrowDown')
    if (d.type === 'date' || d.type === 'color') await press('ArrowUp')
  } else await click()
  if (contract?.[2] === 'level') await press('Enter')
  if (contract)
    await p.waitForTimeout(
      ['list', 'sort'].includes(contract[2])
        ? 550
        : contract[0] === 'text' || contract[0] === 'textarea'
          ? 290
          : 150,
    )
  else if (d.events.includes('pointerdown') || d.cls === 'copy-code-btn') await p.waitForTimeout(3)
  else if (d.name.startsWith('搜索条目')) await p.waitForTimeout(200)
  else await p.waitForTimeout(38)
  if (drawer) {
    await p
      .locator('label.drawer-overlay[for="' + drawer + '"]')
      .click({ position: { x: 325, y: 380 } })
    await p.setViewportSize({ width: 1440, height: 960 })
  }
  if (d.deferred) {
    await p.waitForFunction(
      i =>
        controls[i].closest('[data-rue-async]').dataset.rueAsync === 'ready' &&
        controls[i].ariaExpanded === 'true',
      d.i,
    )
    d.events = await p.evaluate(i => bindings(controls[i]), d.i)
  }
  if (!d.timeOption && d.events.includes('pointerdown'))
    await p.evaluate(
      () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    )
  // Read the observable postcondition, allowing a busy rendering thread
  // to flush a delayed reactive update. An event alone never satisfies it.
  let r = await p.evaluate(i => finish(i), d.i)
  if (r.ok === false) {
    await p
      .waitForFunction(i => finish(i).ok === true, d.i, { timeout: 2000 })
      .catch(error => {
        if (error.name !== 'TimeoutError') throw error
      })
    r = await p.evaluate(i => finish(i), d.i)
  }
  if (d.readOnly)
    return {
      ...r,
      ok:
        !r.trace.includes('input') &&
        (await p.evaluate(({ i, value }) => controls[i].value === value, {
          i: d.i,
          value: st.value,
        })),
      status: 'readonly',
      error: r.trace.includes('input') ? 'readonly edited' : undefined,
    }
  if (d.type === 'radio' && !r.trace.includes('click')) return { ...r, error: 'radio missed click' }
  const delivered =
    ((d.type === 'file' || d.type === 'color' || d.type.startsWith('select')) &&
      (r.changed || r.calls.length)) ||
    r.trace.some(t => ['click', 'input', 'change', 'keydown'].includes(t))
  const missing =
    ['button', 'submit', 'reset'].includes(d.type) &&
    d.events.split(',').includes('click') &&
    !r.calls.includes('click') &&
    !(d.deferred && r.ok)
  if (contract && delivered && !missing) {
    // Overlay arrows and deferred validation may commit after their content.
    // Poll the same postcondition without repeating the action or rebasing it.
    const deadline = Date.now() + 2000
    for (;;) {
      const observed = await p.evaluate(() => endOutcome())
      const verdict = verifyOutcome(contract, { ...observed, dialog })
      if (verdict.ok || contract[2] === 'stable' || Date.now() >= deadline)
        return { ...r, ...verdict, status: contract[2] }
      await p.waitForTimeout(50)
    }
  }
  const status = 'asserted'
  return {
    ...r,
    status,
    error: missing
      ? 'missing click'
      : !delivered
        ? 'miss'
        : r.ok === false
          ? 'assertion'
          : undefined,
  }
}
async function visit(route) {
  const p = await browser.newPage({
    ...display,
    reducedMotion: 'reduce',
  })
  const errors = []
  let cold
  p.setDefaultTimeout(30000)
  p.on('pageerror', e => errors.push(e.message))
  p.on('dialog', d => d.dismiss())
  await p.addInitScript(installOutcomes)
  await p.addInitScript(instrument)
  await p.clock.setFixedTime(new Date('2026-12-16T04:00:00Z'))
  await p.route('**/*', r =>
    r
      .request()
      .url()
      .startsWith(base + '/')
      ? r.continue()
      : r.abort(),
  )
  try {
    if (
      ['/examples/fetching-data', '/examples/resources', '/examples/resources-jsx'].includes(route)
    ) {
      await p.route('https://api.github.com/repos/rust-lang/rust/commits**', async request => {
        const branch = new URL(request.request().url()).searchParams.get('sha')
        await request.fulfill({
          json: [
            {
              sha: 'abc1234',
              html_url: 'https://example.org/',
              author: null,
              commit: {
                message: 'result-' + branch,
                author: { name: 'Rue', date: '2026-01-01T00:00:00Z' },
              },
            },
          ],
        })
      })
    }
    const list = await load(p, route)
    if (!list.length) return
    // Detect a missing binding even if a native default or a focus style
    // made the control look functional.
    cold = await browser.newPage(display)
    cold.setDefaultTimeout(30000)
    let reference
    cold.on('dialog', d => d.dismiss())
    {
      await cold.addInitScript(instrument)
      await cold.route('**/*', r =>
        r
          .request()
          .url()
          .startsWith(base + '/')
          ? r.continue()
          : r.abort(),
      )
      reference = await load(cold, route, true)
    }
    for (const d of list) {
      d.contract = expectations[route]?.[d.i]
      const other = d.key ? reference.find(x => x.key === d.key) : reference[d.i]
      if (other && other.type === d.type) {
        d.expectedEvents = other.events
        d.referenceIndex = reference.indexOf(other)
      } else if (d.cls !== 'copy-code-btn')
        throw new Error('Missing client control ' + JSON.stringify(d))
    }
    // Exercise each inactive tab first so its active partner has a real transition.
    for (let i = 1; i < list.length; i++)
      if (
        list[i].cls === 'tab' &&
        ['JSX代码', '代码'].includes(list[i].name) &&
        list[i - 1].cls === 'tab'
      )
        [list[i - 1], list[i]] = [list[i], list[i - 1]]
    // Keep controls visible until exercised, and reset counters while nonzero.
    const priority = d => {
      if (d.name.startsWith('搜索条目 /')) return 5
      if (d.cls === 'tab') return 4
      if (route === '/examples/todo-app' && d.i < 14) return 3
      if (d.timeOption) return 2
      if (route === '/examples/conditionals-and-loops' && d.name === 'Toggle List') return 1
      if (route === '/examples/web-components-lab' && d.i < 11) return 1
      if (
        [
          '/examples/use-state-counter',
          '/examples/render-counter',
          '/examples/reactive-counter',
          '/examples/context',
        ].includes(route) &&
        d.i === 7
      )
        return 1
      return 0
    }
    list.sort((a, b) => priority(a) - priority(b))
    const attempted = new Set()
    let actions = 0,
      lastOption = -2
    for (const d of list) {
      let result
      try {
        // A prior successful action (delete, close, switch tab, change page)
        // may have destroyed a later target. Prepare the initial state BEFORE
        // the action. Never replay a failed assertion or a failed input.
        const firstOption = d.timeOption && d.i !== lastOption + 1
        if (d.timeOption) lastOption = d.i
        const independent =
          firstOption ||
          d.timeNow ||
          d.firstColorField ||
          (route === '/design/modal' && d.i === 44) ||
          (route === '/design/select' && d.i === 55) ||
          (route === '/design/table' && d.i === 52) ||
          (route === '/examples/todo-app' && d.i >= 14) ||
          (route === '/design/drawer' && d.i > 10)
        const setup = independent
          ? 'scenario'
          : actions &&
            (await p.evaluate(
              ({ i, disabled }) => {
                const el = controls[i]
                if (!el.isConnected) return 'prior removal'
                if (el.matches(':disabled') !== disabled) return 'prior state change'
              },
              { i: d.i, disabled: d.disabled },
            ))
        if (setup) {
          d.setup = setup
          await p.setViewportSize(display.viewport)
          const fresh = await load(p, route)
          const original = fresh[d.i]
          for (const field of ['type', 'key', 'disabled', 'readOnly', 'name', 'events'])
            assert.equal(original[field], d[field], field)
          actions = 0
        }
        if (route === '/design/countdown' && expectations[route][d.i]) {
          await p.clock.setFixedTime(new Date(Date.parse('2026-12-16T04:00:00Z') + d.i * 1000))
          await p.waitForTimeout(1150)
        }
        assert(!attempted.has(d.i), 'duplicate control attempt')
        attempted.add(d.i)
        actions++
        result = await exercise(p, d)
        if (!result.error && result.ok !== true) result.error = 'no explicit outcome'
      } catch (e) {
        result = {
          error: e.message.slice(0, 1100),
          stack: e.stack?.split('\n').find(line => line.includes('test-app-controls')),
        }
      }
      if (!result.error && d.expectedEvents !== undefined && d.expectedEvents !== d.events) {
        console.log('binding difference', route, d.i, d.name, d.events, d.expectedEvents)
        result.error = 'binding difference'
      }
      appendFileSync(report, JSON.stringify({ route, ...d, contract: undefined, ...result }) + '\n')
      total++
      if (result.error) failed++
    }
    assert.deepEqual(errors, [])
  } catch (e) {
    failed++
    console.error(route, e.message.slice(0, 250))
  } finally {
    await cold?.close()
    await p.close()
  }
}
try {
  await Promise.all(
    Array.from({ length: 7 }, async () => {
      while (next < routes.length) await visit(routes[next++])
    }),
  )
  console.log({ total, failed, report })
  if (!args.length) assert.equal(total, 9369)
  assert.equal(failed, 0)
} finally {
  await browser.close()
  server.close()
}
