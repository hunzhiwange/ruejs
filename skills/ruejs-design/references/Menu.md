# Menu · 菜单

树形或横向的页面导航。

## 常用参数与事件

- `mode` `'vertical'|'horizontal'|'inline'`
- `direction` `'vertical'|'horizontal'`，默认 `'vertical'`
- `selectable` `boolean`，默认 `true`
- `multiple` `boolean`，默认 `false`
- `selectedKeys` `ReadonlyArray<MenuKey>`
- `openKeys` `ReadonlyArray<MenuKey>`
- `onSelect` `(info: MenuSelectInfo)`
- `onOpenChange` `(openKeys: MenuKey[])`

## 接入要点

- items 传菜单树。selectedKeys 管选中项，openKeys 管展开的子菜单。onSelect(info) 取选项，onOpenChange(keys) 同步展开。
- 根据当前路由计算 selectedKeys。展开父菜单只更新 openKeys，不应同时触发页面导航。

## 示例

```tsx
import { Menu } from '@rue-js/design'

export const Demo = () => (
  <Menu>
    <Menu.Item>
      <a href="/orders">订单</a>
    </Menu.Item>
  </Menu>
)
```
