# Dock · 底部导航

移动端底部主导航。

## 常用参数与事件

- `size` `'xs'|'sm'|'md'|'lg'|'xl'|'small'|'middle'|'medium'|'large'`
- `activeIndex` `number`
- `activeKey` `DockItemKey|null`
- `onChange` `(index: number, context: DockChangeContext)`
- `onSelect` `(key: DockItemKey|null, context: DockChangeContext)`

## 接入要点

- 子项用 Dock.Item 和 Dock.Label。可按 activeKey 或 activeIndex 控制，初值分别用 defaultActiveKey、defaultActiveIndex。
- 固定顺序可按下标控制，动态隐藏菜单时优先 activeKey。页面底部留出栏高以免遮住末行。

## 示例

```tsx
import { Dock } from '@rue-js/design'

export const Demo = () => (
  <Dock>
    <Dock.Item>
      <Dock.Label>首页</Dock.Label>
    </Dock.Item>
  </Dock>
)
```
