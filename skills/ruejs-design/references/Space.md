# Space · 间距

对齐一组相关控件并维持统一间隔。

## 常用参数与事件

- `direction` `'horizontal'|'vertical'`，默认 `'horizontal'`
- `size` `SpaceSize|[SpaceSize, SpaceSize]`
- `align` `'start'|'end'|'center'|'baseline'|'stretch'`
- `wrap` `boolean`，默认 `false`
- `block` `boolean`，默认 `false`
- `separator` `any|(() => any)`

## 接入要点

- size 可传数值或 small、middle、large。direction 默认横排，wrap 允许换行，separator 设分隔符。
- 紧凑拼接用 Space.Compact。自定义单项可导入 SpaceItem，独立使用 SpaceCompactItem 时传 index 和 total。
- 普通操作区用 Space。要让输入和按钮无缝相邻用 Space.Compact，需要自由分配剩余宽度时用 Flex。

## 示例

```tsx
import { Space, Button } from '@rue-js/design'

export const Demo = () => (
  <Space>
    <Button>确定</Button>
    <Button>取消</Button>
  </Space>
)
```
