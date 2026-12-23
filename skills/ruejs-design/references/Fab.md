# Fab · 悬浮操作按钮

将高频创建动作固定在视口或局部容器。

## 常用参数与事件

- `placement` `'top'|'bottom'|'left'|'right'`，默认 `'top'`
- `flower` `boolean`
- `trigger` `'click'|'hover'`
- `defaultOpen` `boolean`，默认 `false`
- `open` `boolean`
- `onOpenChange` `(open: boolean)`

## 接入要点

- trigger 控制触发方式，placement 定位，flower 切换扇形。组合 Fab.Trigger、Fab.MainAction 和 Fab.Close。
- 只保留一个主操作。受控时绑定 open 和 onOpenChange，执行菜单动作后同步收起。

## 示例

```tsx
import { Fab, Button } from '@rue-js/design'

export const Demo = () => (
  <Fab>
    <Fab.Trigger>+</Fab.Trigger>
    <Button>新建</Button>
  </Fab>
)
```
