# Layout · 布局

组合后台页面的顶部、侧栏、主区和底部。

## 常用参数与事件

- `hasSider` `boolean`
- `Sider.width` `number|string`
- `Sider.collapsedWidth` `number|string`
- `Sider.breakpoint` `'xs'|'sm'|'md'|'lg'|'xl'|'xxl'`
- `Sider.onCollapse` `(collapsed: boolean, type: LayoutCollapseType)`

## 接入要点

- 用 Layout.Header、Layout.Sider、Layout.Content、Layout.Footer 组合。hasSider 指示包含侧栏。
- 侧栏折叠状态用 Layout.Sider 的 collapsed 和 onCollapse 控制。折叠到零宽时保留外部展开入口。

## 示例

```tsx
import { Layout } from '@rue-js/design'

export const Demo = () => (
  <Layout>
    <Layout.Header>顶栏</Layout.Header>
    <Layout.Content>正文</Layout.Content>
  </Layout>
)
```
