// history/<name>.json is an array of { source, title, checks }.
// title preserves the original task title for legacy1/2. Each check is
// { behavior, assertion, project, file, fullName }. Repeat a target for
// distinct assertions. file is repo-relative, fullName is exact Vitest JSON.
function sources(round, ranges) {
  return ranges.flatMap(([letter, first, last]) =>
    Array.from({ length: last - first + 1 }, (_, i) => {
      const id = letter ? letter + String(first + i).padStart(2, '0') : first + i
      return round + ':' + id
    }),
  )
}

export const catalog = {
  legacy1: sources('r1:main', [['', 1, 27]]),
  legacy2: sources('r2:main', [['', 1, 24]]),
  'r3-runtime': sources('r3:main', [
    ['C', 1, 28],
    ['R', 1, 18],
    ['B', 1, 7],
  ]),
  'r3-packages': sources('r3:main', [
    ['H', 1, 15],
    ['I', 1, 5],
    ['N', 1, 9],
    ['S', 1, 12],
  ]),
  'r4-render': sources('r4:main', [
    ['C', 41, 63],
    ['H', 41, 56],
    ['F', 41, 45],
  ]),
  'r4-services': sources('r4:main', [
    ['I', 41, 44],
    ['P', 1, 6],
    ['N', 41, 48],
    ['R', 41, 47],
    ['R', 49, 52],
    ['S', 41, 46],
    ['S', 48, 48],
  ]),
  'r4-components': sources('r4:supplement', [
    ['V', 1, 18],
    ['E', 1, 12],
  ]),
  'r4-lifecycle': sources('r4:supplement', [
    ['J', 1, 13],
    ['L', 1, 14],
  ]),
  'r5-server': sources('r5:main', [
    ['W', 1, 18],
    ['Q', 1, 24],
  ]),
  'r5-kernel': sources('r5:main', [['N', 1, 18]]),
  'r6-compiler': sources('r6:main', [['K', 1, 32]]),
  'r6-services': sources('r6:main', [
    ['G', 1, 22],
    ['T', 1, 20],
    ['X', 1, 3],
  ]),
}

// Each file has a fixed role. Every listed title is mandatory, including
// the complete default seed matrix even if required.json is edited.
export const capabilities = {
  'packages/runtime/__tests__/correctness-syntax.spec.ts': ['编译器等价语法', 23],
  'packages/server-renderer/__tests__/correctness-render.spec.ts': ['多渲染模式', 2],
  'packages/rue/__tests__/e2e/correctness-render.spec.ts': ['多渲染模式', 6],
  'packages/runtime/__tests__/correctness-sequences.spec.ts': ['响应式随机操作', 7],
  'packages/runtime/__tests__/correctness-lifecycle.spec.ts': ['生命周期与异常', 7],
  'packages/rue/__tests__/e2e/correctness-history.spec.ts': ['跨包一致性', 8],
}
