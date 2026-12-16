import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

// Fresh browser and preview server for every round. Reports are never merged.
function fingerprint() {
  const hash = createHash('sha256')
  const files = readdirSync('dist_static', { recursive: true, withFileTypes: true })
    .filter(f => f.isFile())
    .map(f => path.join(f.parentPath, f.name))
    .sort()
  assert(files.length)
  for (const file of [
    ...files,
    'scripts/test-app-controls.mjs',
    'scripts/control-expectations.json',
    'scripts/control-outcomes.mjs',
  ]) {
    const body = readFileSync(file)
    hash.update(JSON.stringify([file, body.length])).update(body)
  }
  return hash.digest('hex')
}
mkdirSync('temp', { recursive: true })
const dir = mkdtempSync('temp/control-rounds-')
const summary = { fingerprint: fingerprint(), rounds: [], passed: false }
console.log(dir)
let inventory
for (let i = 1; i <= 3; i++) {
  const report = path.join(dir, 'round-' + i + '.jsonl')
  const start = Date.now()
  const run = spawnSync(process.execPath, ['scripts/test-app-controls.mjs'], {
    stdio: 'inherit',
    env: { ...process.env, RUE_CONTROL_REPORT: report },
  })
  const round = { report, seconds: (Date.now() - start) / 1000, exit: run.status, passed: false }
  summary.rounds.push(round)
  try {
    if (run.error) throw run.error
    const rows = readFileSync(report, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
    round.total = rows.length
    round.unique = new Set(rows.map(r => JSON.stringify([r.route, r.i]))).size
    round.failed = rows.filter(r => r.ok !== true || r.error || r.isolated || !r.status).length
    round.setups = rows.filter(r => r.setup).length
    assert.equal(run.status, 0)
    assert.equal(round.total, 9369)
    assert.equal(round.unique, 9369)
    assert.equal(round.failed, 0)
    const keys = rows
      .map(({ route, i, type, key, name }) => JSON.stringify([route, i, type, key, name]))
      .sort()
    round.inventory = createHash('sha256').update(JSON.stringify(keys)).digest('hex')
    inventory ??= round.inventory
    assert.equal(round.inventory, inventory, 'control inventory changed')
    assert.equal(fingerprint(), summary.fingerprint, 'build, runner or expectations changed')
    round.passed = true
    summary.passed = i === 3
  } finally {
    writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  }
}
