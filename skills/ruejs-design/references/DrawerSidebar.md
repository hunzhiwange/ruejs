# DrawerSidebar · 抽屉侧边栏

从页面边缘展开侧栏，保留主页面上下文。

## 常用参数与事件

- `open` `boolean`
- `placement` `'left'|'right'|'top'|'bottom'`
- `width` `number|string`
- `height` `number|string`
- `maskClosable` `boolean`
- `destroyOnHidden` `boolean`
- `onClose` `(event?: MouseEvent|KeyboardEvent)`
- `onOpenChange` `(open: boolean)`

## 接入要点

- 子路径是 drawer-sidebar。Toggle.id、打开标签和 Overlay 的 for 须一致，多个抽屉使用不同 id。
- 受控时传 open 并在 onOpenChange(boolean) 写回。placement 决定弹出方向，maskClosable 控制遮罩关闭。
- 示例采用标签联动。业务由按钮控制时改用 open 和 onOpenChange。切换记录时留意隐藏后是否保留旧表单。

## 示例

```tsx
import { DrawerSidebar } from '@rue-js/design'

export const Demo = () => (
  <DrawerSidebar>
    <DrawerSidebar.Toggle id="nav" />
    <DrawerSidebar.Content>
      <label for="nav">菜单</label>
    </DrawerSidebar.Content>
    <DrawerSidebar.Side>
      <DrawerSidebar.Overlay for="nav" />
      导航
    </DrawerSidebar.Side>
  </DrawerSidebar>
)
```
