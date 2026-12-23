# Typography · 排版

需要统一标题层级、行内标记或段落时选它。

## 常用参数与事件

- `Title.level` 1|2|3|4|5
- `type` `'default'|'secondary'|'success'|'warning'|'danger'`
- `strong` `boolean`
- `mark` `boolean`
- `code` `boolean`
- `underline` `boolean`
- `delete` `boolean`

## 接入要点

- Title.level 取 1–5。行内用 Typography.Text，长文用 Typography.Paragraph，链接用 Typography.Link。
- 行内强调用 Text 的 strong、mark 等属性。页面标题层级用 Title.level，调整字号另用 className。

## 示例

```tsx
import { Typography } from '@rue-js/design'

export const Demo = () => <Typography.Title level={2}>订单</Typography.Title>
```
