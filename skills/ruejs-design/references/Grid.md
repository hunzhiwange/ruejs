# Grid · 栅格

按比例分配一行宽度并在断点调整。

## 常用参数与事件

- `gutter` `GridResponsiveGutter|[GridResponsiveGutter, GridResponsiveGutter]`
- `wrap` `boolean`
- `align` `'top'|'middle'|'bottom'|'stretch'`
- `justify` `'start'|'end'|'center'|'space-around'|'space-between'|'space-evenly'`
- `Col.span` `number`
- `Col.offset` `number`
- `Col.xs` `number|GridColConfig`

## 接入要点

- 每行 24 份，Grid.Col.span 控宽。gutter 传数字或 [水平,垂直]。响应式列可设 xs、md、lg。
- 例如两列在小屏均设 xs={24}、中屏设 md={12}。一行不足 24 份时可用 offset 留空。

## 示例

```tsx
import { Grid } from '@rue-js/design'

export const Demo = () => (
  <Grid gutter={16}>
    <Grid.Col span={8}>左</Grid.Col>
    <Grid.Col span={16}>右</Grid.Col>
  </Grid>
)
```
