# Stack · 堆叠

表示多张卡片的堆叠关系。

## 常用参数与事件

- `placement` `StackPlacement`
- `reverse` `boolean`
- `vertical` `'center'|'top'|'bottom'`
- `horizontal` `'center'|'start'|'end'`

## 接入要点

- 子元素依次层叠，placement 设堆叠位置，reverse 反转顺序。批量内容可用 items。
- 把主要内容放在视觉最前层。需要用户翻看每一项时选 Carousel 或 List。

## 示例

```tsx
import { Stack, Card } from '@rue-js/design'

export const Demo = () => (
  <Stack>
    <Card>前</Card>
    <Card>后</Card>
  </Stack>
)
```
