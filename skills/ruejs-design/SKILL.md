---
name: ruejs-design
description: 编写 RueJS 的 JSX/TSX 组件、Hook、页面和示例，比较或迁移 Vue 3 / React 代码，查询 Rue Design（@rue-js/design）组件的导入、属性、受控状态和事件签名。
---

# Rue TSX 与 Rue Design

## 编写 Rue 代码

- 用函数组件和 TSX，通过 props 接收数据，通过 `onSubmit` 等回调通知父组件。框架 API 从 `@rue-js/rue` 导入，路由从 `@rue-js/router` 导入。应用入口用 `useApp(App).mount('#app')`。
- 用 `ref` 或 `reactive` 保存状态，`computed` 表达派生值，`watch` 或 `watchEffect` 处理副作用。通过 `.value` 访问 ref 和计算结果，直接访问 reactive 对象的属性。
- 条件渲染用三元表达式或 `&&`，也可在 TSX 中写 `v-if={ready.value}` 和 `v-else`。列表用 `.map()`，为每项提供稳定的 `key`。
- 原生输入框用 `value` 配合 `onInput`，复选框用 `checked` 配合 `onChange`。

```tsx
import { computed, ref } from '@rue-js/rue'
import { Button } from '@rue-js/design'

export default function Counter() {
  const count = ref(0)
  const label = computed(() => `已点击 ${count.value} 次`)
  return <Button onClick={() => count.value++}>{label.value}</Button>
}
```

## 从其他框架迁移

- Vue 3 的单文件组件改为 TSX 函数组件。把 `:class`、`@click`、`{{ value }}` 分别改为 `className={...}`、`onClick={...}`、`{value}`，用 props 和回调替代 `defineProps`、`defineEmits`。
- React 项目迁移时可沿用 Rue 提供的 `useState`、`useEffect`、`useRef`。同一份状态只维护一次，避免在 `useState` 与 store、ref 或 reactive 之间重复包装。

## 查询 Rue Design 组件

- 已知组件名，直接读 `references/<英文组件名>.md`，例如 [Table](references/Table.md)。只读当前任务缺少的信息。
- 需要选型时看[组件索引](references/index.md)。多个组件先按名称确定所需文件，避免整目录加载。
- 仅需导入时直接用 `import { Button, Input } from '@rue-js/design'`。单组件也可从子路径默认导入，如 `import InputNumber from '@rue-js/design/input-number'`。
- 抽屉查 [DrawerSidebar](references/DrawerSidebar.md)，主题与 ConfigProvider 查 [ThemeController](references/ThemeController.md)，时间范围查 [TimePicker](references/TimePicker.md)。

组件示例是函数体内的片段。将 `save` 等占位函数换成业务逻辑。受控组件按对应回调签名写回状态，各组件的 `onChange` 参数可能不同。只设初值时按组件选用 `defaultValue`、`defaultChecked` 或 `defaultOpen`。

## 缺少细节时

优先核对项目安装版本的 `@rue-js/design/<子路径>` 类型，抽屉和主题分别用 `drawer-sidebar`、`theme`。仅当类型不能解释行为时，再定位 RueJS 仓库的 `packages/rue-design/src/components/<子路径>/index.tsx` 相关函数。样式沿用项目 Tailwind 和 daisyUI 配置。
