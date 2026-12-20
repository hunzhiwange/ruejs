import { type FC, ref } from '@rue-js/rue'
import {
  archetypesRef,
  lightingSignal,
  presetTagsRef,
  selectArchetype,
  studioRecipeRef,
  studioStoreBag,
  togglePartVisibility,
} from './TopLevelDerivedStore'

// 同文件模块顶层响应式状态
const viewportZoomRef = ref(100)

const PART_ITEMS = [
  { key: 'head' as const, label: '头部网格' },
  { key: 'outfit' as const, label: '主服装' },
  { key: 'weapon' as const, label: '战术装备' },
]

const TopLevelDerivedReactivityDemo: FC = () => {
  // 写法 1：组件顶层直接从跨模块 ref 派生普通 const 变量与链式查找
  const current = studioRecipeRef.value.archetype
  const currentMeta = archetypesRef.value.find(item => item.id === current)

  // 写法 2：对象解构 + 嵌套默认值 + 数组解构
  const {
    visibility: vis,
    meta: { badge = '标准工程预设' },
  } = studioStoreBag.recipeRef.value
  const [primaryTag, secondaryTag = '无副标签', ...restTags] = presetTagsRef.value

  // 写法 3：组件内辅助函数读取跨模块 signal 与同文件模块级 ref
  function buildSummary() {
    return `${currentMeta?.label ?? current} · ${currentMeta?.renderer ?? ''} · ${lightingSignal.get()} · 缩放 ${viewportZoomRef.value}%`
  }
  const summaryText = buildSummary()

  return (
    <div className="card bg-base-100 shadow">
      <div className="card-body gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-2xl font-semibold">组件顶层派生与解构响应式</h2>
          <span className="badge badge-primary">{badge}</span>
        </div>

        <p className="text-sm opacity-80" data-testid="derived-summary">
          {summaryText}
        </p>

        {/* 写法 4：.map 回调顶部通过顶层派生 const 计算高亮态 */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {archetypesRef.value.map(arch => {
            const active = arch.id === current
            return (
              <button
                key={arch.id}
                type="button"
                className={`btn justify-between ${active ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => selectArchetype(arch.id)}
              >
                <span>{arch.label}</span>
                <span className="text-xs opacity-75">{active ? '当前母版' : '切换'}</span>
              </button>
            )
          })}
        </div>

        {/* 写法 5：使用顶层解构出的 vis 对象在列表中渲染部件开关 */}
        <div className="flex flex-wrap gap-2">
          {PART_ITEMS.map(part => {
            const on = vis[part.key]
            return (
              <button
                key={part.key}
                type="button"
                className={`btn btn-sm ${on ? 'btn-secondary' : 'btn-ghost border-base-300'}`}
                onClick={() => togglePartVisibility(part.key)}
              >
                {part.label}：{on ? '显示' : '隐藏'}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-base-300 p-3 text-sm">
          <div>
            标签解构：<strong>{primaryTag}</strong> / <strong>{secondaryTag}</strong>（其余{' '}
            {restTags.length} 项）
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => {
                lightingSignal.set(
                  lightingSignal.get() === '三点柔光' ? '冷色轮廓光' : '三点柔光',
                )
              }}
            >
              切换布光
            </button>
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => {
                viewportZoomRef.value =
                  viewportZoomRef.value >= 150 ? 100 : viewportZoomRef.value + 25
              }}
            >
              镜头缩放 +25%
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default TopLevelDerivedReactivityDemo
