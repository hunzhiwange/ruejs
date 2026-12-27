import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { capabilities, catalog } from './catalog.mjs'

const root = realpathSync(process.cwd())
const rsc = 'packages/rue-rsc'
const projects = ['unit', 'e2e', 'rsc']

function requireValid(condition, message) {
  if (!condition) throw new Error(message)
}

function readJson(path, context) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(context + ' 无法读取 JSON ' + path + ' ' + error.message)
  }
}

// Mirror vite.config.ts and the separate payload run. Reject aliases and
// symlinks so a filter cannot select this verifier or leave the repository.
function owner(file) {
  if (
    typeof file !== 'string' ||
    file.includes('\\') ||
    file.split('/').some(p => ['', '.', '..', 'node_modules', '.git'].includes(p))
  )
    return
  if (file === rsc + '/src/core/payload.test.ts') return 'rsc'
  if (/^packages\/rue\/__tests__\/e2e\/[^/]+\.spec\.ts$/.test(file)) return 'e2e'
  if (
    file.includes('/e2e/') ||
    file.startsWith('packages/text/') ||
    file === 'scripts/__tests__/correctness-verifier.spec.ts'
  )
    return
  if (!/\.(test|spec)\.(js|ts|jsx|tsx|mjs|cjs)$/.test(file)) return
  if (
    /^packages\/(rue|runtime)\//.test(file) ||
    /^(scripts|packages(?:\/[^/]+)*)\/__tests__\/[^/]+$/.test(file)
  )
    return 'unit'
}

function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function checkFile(files, project, file, context, modified) {
  requireValid(
    projects.includes(project) && owner(file) === project,
    context + ' 项目或测试路径错误',
  )
  if (!files.has(file)) {
    const stat = statSync(file, { throwIfNoEntry: false })
    requireValid(
      stat?.isFile() && realpathSync(file) === resolve(root, file),
      context + ' 测试文件不存在或路径不规范',
    )
    files.set(file, stat.mtimeMs)
  }

  return Math.max(files.get(file), modified)
}

function requiredChecks(mappings) {
  const path = new URL('./required.json', import.meta.url)
  const { history, groups } = readJson(path, '必测能力')
  const modified = statSync(path).mtimeMs
  const sources = new Set(mappings.map(c => c.source))
  const legacy = [...sources].filter(source => /^r[12]:/.test(source)).length
  const audit = sources.size - legacy
  requireValid(
    history?.direction === '历史用例常规化' &&
      history.legacy === 51 &&
      legacy === history.legacy &&
      history.audit === 368 &&
      audit === history.audit,
    '历史用例常规化 来源数量错误 ' + legacy + ' / ' + audit,
  )
  requireValid(
    Array.isArray(history.projects) &&
      history.projects.length === projects.length &&
      projects.every(
        project => history.projects.includes(project) && mappings.some(c => c.project === project),
      ),
    '历史用例常规化 项目缺失',
  )
  requireValid(Array.isArray(groups), '缺少必测能力')
  const files = new Map()
  const checks = []
  for (const { direction, project, file, fullNames } of groups) {
    const label = direction + ' ' + project + ' ' + file
    requireValid(
      Object.hasOwn(capabilities, file) && capabilities[file][0] === direction && !files.has(file),
      label + ' 未知或重复能力',
    )
    const mtime = checkFile(files, project, file, label, modified)
    requireValid(Array.isArray(fullNames), label + ' 缺完整标题')
    const titles = new Set(fullNames)
    if (direction === '响应式随机操作') {
      for (const mode of ['sync', 'frame'])
        for (const seed of [1227, 2601, 6006]) {
          const title = 'reactive sequence ' + mode + ' seed ' + seed
          requireValid(titles.has(title), label + ' 缺 ' + title)
        }
    }
    requireValid(titles.size >= capabilities[file][1], label + ' 必测标题不足')
    requireValid(
      titles.size === fullNames.length && fullNames.every(nonempty),
      label + ' 空标题或重复标题',
    )
    for (const fullName of titles)
      checks.push({ project, file, fullName, context: label + ' ' + fullName, mtime })
  }
  for (const file of Object.keys(capabilities)) requireValid(files.has(file), '缺必测文件 ' + file)
  return checks
}

function load(names) {
  const mappings = []
  const seen = new Set()
  const files = new Map()
  for (const name of names) {
    requireValid(Object.hasOwn(catalog, name), '未知清单 ' + name)
    const path = new URL('./history/' + name + '.json', import.meta.url)
    const rows = readJson(path, name)
    requireValid(Array.isArray(rows), name + ' 需要来源数组')
    const modified = statSync(path).mtimeMs
    const missing = new Set(catalog[name])
    for (const row of rows) {
      const source = row?.source
      const label = name + ' ' + source
      requireValid(!seen.has(source), label + ' 重复来源')
      requireValid(missing.delete(source), label + ' 来源不属于清单')
      seen.add(source)
      if (name.startsWith('legacy')) requireValid(nonempty(row.title), label + ' 缺原任务标题')
      requireValid(Array.isArray(row.checks) && row.checks.length, label + ' 缺少断言')
      const distinct = new Set()
      for (const check of row.checks) {
        const { behavior, assertion, project, file, fullName } = check ?? {}
        const context = source + ' ' + project + ' ' + file + ' ' + fullName
        requireValid(
          nonempty(behavior) &&
            /\p{Script=Han}/u.test(behavior) &&
            nonempty(assertion) &&
            nonempty(fullName),
          context + ' 需要中文行为、断言依据和完整标题',
        )
        const mtime = checkFile(files, project, file, context, modified)
        const key = JSON.stringify([file, fullName, behavior, assertion])
        requireValid(!distinct.has(key), context + ' 重复断言')
        distinct.add(key)
        mappings.push({
          source,
          project,
          file,
          fullName,
          context,
          mtime,
        })
      }
    }
    requireValid(!missing.size, name + ' 缺来源 ' + [...missing].join(', '))
  }
  return mappings
}

function verify(checks, path) {
  const context = checks[0].context
  const data = readJson(path, context)
  requireValid(Array.isArray(data?.testResults) && data.testResults.length, context + ' 空报告')
  const results = new Map()
  for (const suite of data.testResults) {
    requireValid(
      nonempty(suite?.name) && isAbsolute(suite.name) && Array.isArray(suite.assertionResults),
      context + ' 报告格式错误',
    )
    const file = relative(root, suite.name).split(sep).join('/')
    const project = owner(file)
    requireValid(
      !project || project === checks[0].project,
      context + ' 报告项目错误 ' + project + ' ' + file,
    )
    if (!results.has(file)) results.set(file, new Map())
    const tests = results.get(file)
    for (const test of suite.assertionResults) {
      const title = test?.fullName
      tests.set(
        title,
        tests.has(title) ? '重复标题' : suite.status === 'passed' ? test?.status : suite.status,
      )
    }
  }
  for (const { file, fullName, context, mtime } of checks) {
    requireValid(
      Number.isFinite(data.startTime) && data.startTime >= Math.floor(mtime),
      context + ' 报告过期或缺少开始时间',
    )
    const tests = results.get(file)
    requireValid(tests, context + ' 缺测试文件')
    const status = tests.get(fullName)
    requireValid(status === 'passed', context + ' ' + (status ?? '缺测试标题或状态'))
  }
  requireValid(data.success === true, context + ' Vitest 未成功')
}

function run(project, checks, dir) {
  const files = [...new Set(checks.map(check => check.file))]
  requireValid(files.length, project + ' 没有测试文件')
  const args =
    project === 'rsc'
      ? ['--dir', rsc, 'exec', 'vitest', 'run', ...files.map(file => relative(rsc, file))]
      : ['exec', 'vitest', 'run', '--project', project === 'unit' ? 'unit*' : project, ...files]
  const output = join(dir, project + '.json')
  const result = spawnSync('pnpm', [...args, '--reporter=json', '--outputFile', output], {
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  verify(checks, output)
  requireValid(result.status === 0, checks[0].context + ' Vitest 退出码 ' + result.status)
}

function main(args) {
  const [mode, value, path] = args
  requireValid(
    (mode === 'index' && args.length === 1) ||
      (mode === 'part' && args.length === 2) ||
      (mode === 'report' && projects.includes(value) && args.length === 3),
    '用法: index | part <清单名> | report <unit|e2e|rsc> <报告路径>',
  )
  const all = load(mode === 'part' ? [value] : Object.keys(catalog))
  const required = mode === 'part' ? [] : requiredChecks(all)
  const select = rows => (mode === 'report' ? rows.filter(c => c.project === value) : rows)
  const history = select(all)
  const core = select(required)
  const checks = [...history, ...core]
  requireValid(checks.length, value + ' 没有映射')
  if (mode === 'report') verify(checks, path)
  if (mode === 'part') {
    const dir = mkdtempSync(join(tmpdir(), 'rue-verify-'))
    try {
      for (const project of new Set(checks.map(c => c.project)))
        run(
          project,
          checks.filter(c => c.project === project),
          dir,
        )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const sources = new Set(history.map(c => c.source))
  const tests = new Set(checks.map(c => JSON.stringify([c.project, c.file, c.fullName])))
  console.log(
    `${sources.size} 来源，${history.length} 命中，${tests.size} 测试，含 ${core.length} 项必测能力标题`,
  )
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
