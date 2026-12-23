# Navbar · 导航栏

组织品牌、导航和账户入口。

## 常用参数与事件

- `brand` 内容
- `start` 内容
- `center` 内容
- `end` 内容
- `sticky` `boolean`
- `wrap` `boolean`

## 接入要点

- 用 Navbar.Start、Navbar.Center、Navbar.End 划分区域。sticky 固定顶栏，wrap 控制换行。
- 长菜单放在 Center，窄屏将次要操作收入 Dropdown。需要路由选中态时在其中放 Menu。

## 示例

```tsx
import { Navbar } from '@rue-js/design'

export const Demo = () => (
  <Navbar>
    <Navbar.Start>商城</Navbar.Start>
    <Navbar.End>账户</Navbar.End>
  </Navbar>
)
```
