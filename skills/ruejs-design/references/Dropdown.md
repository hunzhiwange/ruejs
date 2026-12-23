# Dropdown · 下拉菜单

展示一组操作或自定义面板。选择表单值时优先 Select。

## 常用参数与事件

- `trigger` `'hover'|'click'|'contextMenu' 或对应数组`
- `placement` `DropdownPlacement`
- `popupStrategy` `'absolute'|'fixed'`，默认 `'absolute'`
- `closeOnClick` `boolean`
- `open` `boolean`
- `onOpenChange` `(open: boolean, info: DropdownOpenChangeInfo)`

## 接入要点

- Trigger 放触发器，Content 放浮层。placement 控制位置，closeOnClick 控制点选后收起。
- 受控传 open，在 onOpenChange(open, info) 写回首参。
- 浮层内有输入框时可关闭 closeOnClick，完成操作后主动把 open 设为 false。

## 示例

```tsx
import { Dropdown } from '@rue-js/design'

export const Demo = () => (
  <Dropdown trigger="click">
    <Dropdown.Trigger>操作</Dropdown.Trigger>
    <Dropdown.Content>复制</Dropdown.Content>
  </Dropdown>
)
```
