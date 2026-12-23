# Divider · 分隔线

分隔相邻内容，也可在中间显示短标题。

## 常用参数与事件

- `direction` `'vertical'|'horizontal'`
- `dashed` `boolean`
- `titlePlacement` `'start'|'end'|'center'`
- `orientationMargin` `string|number`
- `variant` `DividerTone|DividerLineVariant`

## 接入要点

- direction 指定方向，dashed 用虚线，titlePlacement 调整标题位置。无文字时可自闭合。
- 垂直分隔线放在有可用高度的行内布局中。只有留白需求时使用 Space。

## 示例

```tsx
import { Divider } from '@rue-js/design'

export const Demo = () => <Divider>更多</Divider>
```
