# Flex · 弹性布局

控制单行或多行元素的排列。

## 常用参数与事件

- `vertical` `boolean`
- `wrap` `boolean|'nowrap'|'wrap'|'wrap-reverse'`
- `justify` `主轴分布，如 center、space-between`
- `align` `交叉轴对齐，如 center、stretch`
- `gap` `FlexGapPreset|number|string`

## 接入要点

- vertical 切换主轴，justify 控制主轴分布，align 控制交叉轴对齐。gap 设置间距，wrap 允许换行。
- vertical 切换后主轴和交叉轴也随之交换。固定比例的多列布局用 Grid。

## 示例

```tsx
import { Flex, Button } from '@rue-js/design'

export const Demo = () => (
  <Flex gap={12} wrap>
    <Button>保存</Button>
    <Button>取消</Button>
  </Flex>
)
```
