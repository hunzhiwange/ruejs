# Breadcrumbs · 面包屑

展示从上级页面到当前页面的路径。

## 常用参数与事件

- `separator` 内容
- `params` `BreadcrumbsParams`，默认 `{}`
- `itemRender` 自定义路径项渲染函数
- `dropdownIcon` 内容

## 接入要点

- 每级用 Breadcrumbs.Item，链接设 href，当前项设 current。separator 改分隔符，批量传 items。
- 仅上级项提供可跳转地址，最后一项标记 current，避免点击后重复导航。

## 示例

```tsx
import { Breadcrumbs } from '@rue-js/design'

export const Demo = () => (
  <Breadcrumbs>
    <Breadcrumbs.Item href="/">首页</Breadcrumbs.Item>
    <Breadcrumbs.Item current>订单</Breadcrumbs.Item>
  </Breadcrumbs>
)
```
