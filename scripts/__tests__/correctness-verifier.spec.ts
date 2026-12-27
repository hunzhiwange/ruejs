import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import required from '../correctness/required.json'
import { catalog } from '../correctness/catalog.mjs'

const file = 'scripts/__tests__/control-outcomes.spec.ts'
const fullName = 'static control outcomes never accepts undeclared behaviour or an empty update'
const target = { project: 'unit', file, fullName, assertion: '空更新必须被拒绝' }
const entry = (source: string) => ({
  source,
  title: '控制结果',
  checks: [{ behavior: '拒绝空更新', ...target }],
})
let dir: string
function save(name: string, data: unknown) {
  const path = join(dir, name + '.json')
  writeFileSync(path, JSON.stringify(data))
  return path
}
function cli(...args: string[]) {
  const result = spawnSync(process.execPath, [join(dir, 'verify.mjs'), ...args], {
    encoding: 'utf8',
  })
  return { code: result.status, output: result.stdout + result.stderr }
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rue-history-'))
  mkdirSync(join(dir, 'history'))
  for (const name of ['catalog.mjs', 'verify.mjs'])
    copyFileSync('scripts/correctness/' + name, join(dir, name))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function populate() {
  save('required', required)
  for (const [name, keys] of Object.entries(catalog)) {
    if (name !== 'legacy1') save('history/' + name, keys.map(entry))
  }
  const rows = catalog.legacy1.map(entry)
  rows[0].checks.push({
    ...rows[0].checks[0],
    project: 'rsc',
    file: 'packages/rue-rsc/src/core/payload.test.ts',
  })
  const browser = required.groups.find(g => g.project === 'e2e')!
  rows[0].checks.push({
    ...target,
    behavior: '浏览器',
    project: 'e2e',
    file: browser.file,
    fullName: browser.fullNames[0],
  })
  save('history/legacy1', rows)
}

it('checks exact round membership even with unchanged counts', () => {
  populate()
  expect(cli('index')).toMatchObject({ code: 0, output: expect.stringContaining('419') })
  const rows = catalog['r5-kernel'].map(entry)
  rows[0].source = 'r3:main:N01'
  save('history/r5-kernel', rows)
  expect(cli('index')).toMatchObject({ code: 1, output: expect.stringContaining('r3:main:N01') })
  rows.shift()
  save('history/r5-kernel', rows)
  expect(cli('index')).toMatchObject({ code: 1, output: expect.stringContaining('r5:main:N01') })
})

it('runs one real file once for multiple checks without other shards', () => {
  const rows = catalog['r5-kernel'].map(entry)
  rows[0].checks.push({
    ...target,
    behavior: '拒绝未声明的行为',
    assertion: '额外行为导致验证失败',
  })
  save('history/r5-kernel', rows)
  expect(cli('part', 'r5-kernel')).toMatchObject({
    code: 0,
    output: expect.stringContaining('18 来源，19 命中，1 测试'),
  })
  expect(cli('index').code).toBe(1)
}, 30000)

it.each([
  { project: 'e2e' },
  { file: 'scripts/__tests__/correctness-verifier.spec.ts' },
  { file: '../' + file },
  { file: 'scripts/__tests__/absent.spec.ts' },
  { assertion: '' },
  { behavior: 'english' },
])('rejects invalid check %j before starting Vitest', patch => {
  const rows = catalog['r5-kernel'].map(entry)
  Object.assign(rows[0].checks[0], patch)
  save('history/r5-kernel', rows)
  expect(cli('part', 'r5-kernel')).toMatchObject({
    code: 1,
    output: expect.stringContaining('r5:main:N01'),
  })
})

it('rejects duplicate sources and empty checks', () => {
  const rows = catalog.legacy1.map(entry)
  save('history/legacy1', [...rows, rows[0]])
  expect(cli('part', 'legacy1').output).toContain('重复')
  rows[0].checks = []
  save('history/legacy1', rows)
  expect(cli('part', 'legacy1').code).toBe(1)
})

const pass = { fullName, status: 'passed' }
const suite = { name: resolve(file), status: 'passed', assertionResults: [pass] }

function suites(project: string) {
  return required.groups
    .filter(group => group.project === project)
    .map(group => ({
      ...suite,
      name: resolve(group.file),
      assertionResults: group.fullNames.map(fullName => ({ ...pass, fullName })),
    }))
}

it('requires every seed and browser result even when unrelated titles replace them', () => {
  populate()
  for (const [project, missing] of [
    ['unit', 'reactive sequence frame seed 2601'],
    ['e2e', 'render-03-writes hydrate'],
  ]) {
    const testResults = suites(project)
    if (project === 'unit') testResults.push(suite)
    const report = () =>
      cli('report', project, save('report', { startTime: Date.now(), success: true, testResults }))
    expect(report().code).toBe(0)
    const row = testResults.flatMap(s => s.assertionResults).find(t => t.fullName === missing)!
    row.fullName = 'unrelated'
    expect(report()).toMatchObject({ code: 1, output: expect.stringContaining(missing) })
    row.fullName = missing
    testResults[0].name = resolve('other', 'wrong-root.spec.ts')
    expect(report().code).toBe(1)
  }
})

it('rejects missing browser titles and wrong capability projects in the index', () => {
  populate()
  const data = structuredClone(required)
  const browser = data.groups.find(g => g.project === 'e2e')!
  browser.project = 'unit'
  save('required', data)
  expect(cli('index')).toMatchObject({ code: 1, output: expect.stringContaining(browser.file) })
  browser.project = 'e2e'
  browser.fullNames.pop()
  save('required', data)
  expect(cli('index')).toMatchObject({ code: 1, output: expect.stringContaining(browser.file) })
})

it('rejects a substituted default seed in the index', () => {
  populate()
  const data = structuredClone(required)
  const group = data.groups.find(g => g.direction === '响应式随机操作')!
  group.fullNames[0] = 'unrelated'
  save('required', data)
  expect(cli('index')).toMatchObject({ code: 1, output: expect.stringContaining('sync seed 1227') })
})

it('verifies only the requested project and counts shared targets once', () => {
  populate()
  const path = save('report', {
    startTime: Date.now(),
    success: true,
    testResults: [suite, ...suites('unit')],
  })
  expect(cli('report', 'unit', path)).toMatchObject({
    code: 0,
    output: expect.stringContaining(
      '419 来源，419 命中，' +
        (1 + suites('unit').flatMap(s => s.assertionResults).length) +
        ' 测试',
    ),
  })
  expect(cli('report', 'rsc', path)).toMatchObject({
    code: 1,
    output: expect.stringContaining('r1:main:1 rsc packages/rue-rsc/src/core/payload.test.ts'),
  })
  expect(cli('report', 'e2e', path).code).toBe(1)
})

it.each([
  { startTime: 1 },
  { testResults: [] },
  { success: false },
  ...[
    { name: resolve('other', file) },
    { assertionResults: [] },
    { assertionResults: [pass, pass] },
    { assertionResults: [{ ...pass, fullName: ' ' + fullName }] },
    ...['failed', 'skipped', 'pending', 'todo'].map(status => ({
      assertionResults: [{ fullName, status }],
    })),
  ].map(patch => ({ testResults: [{ ...suite, ...patch }, ...suites('unit')] })),
])('rejects invalid report %#', patch => {
  populate()
  const path = save('report', {
    startTime: Date.now(),
    success: true,
    testResults: [suite, ...suites('unit')],
    ...patch,
  })
  const result = cli('report', 'unit', path)
  expect(result.code, result.output).toBe(1)
  expect(result.output).toContain('r1:main:1 unit ' + file)
})
