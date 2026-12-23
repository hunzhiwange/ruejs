# Indicator · 指示器

将小块内容定位到另一组件的边缘。

## 常用参数与事件

- `item` `string|number`
- `itemProps` `Omit<IndicatorItemProps, 'children'>`
- `items` `IndicatorItemConfig[]`

## 接入要点

- item 放角标，itemProps 调角标属性。多个角标传 items，子节点为被标记的内容。
- 需要自定义角标内容用 item，只需数字、上限和零值处理时使用 Badge。

## 示例

```tsx
import { Indicator, Button } from '@rue-js/design'

export const Demo = () => (
  <Indicator item="3">
    <Button>消息</Button>
  </Indicator>
)
```
