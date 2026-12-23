# Filter · 筛选器

用同组筛选按钮控制列表条件。

## 常用参数与事件

- `name` `string`
- `multiple` `boolean`
- `value` `FilterValue|ReadonlyArray<FilterValue>`
- `reset` `boolean|FilterResetProps`
- `onChange` `(value: FilterValue|FilterValue[]|undefined, event: Event, meta: FilterChangeMeta)`

## 接入要点

- 同组 Filter.Item 共用 name。multiple 启用多选，onChange(value,event,meta) 首参可能为单值、数组或 undefined。
- 需要提交接口值时为选项设置稳定 value。重置后同时清空外部筛选参数并回到第一页。

## 示例

```tsx
import { Filter } from '@rue-js/design'

export const Demo = () => (
  <Filter>
    <Filter.Reset mode="form" value="×" />
    <Filter.Item name="state" aria-label="已付" />
  </Filter>
)
```
