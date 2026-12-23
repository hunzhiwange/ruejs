# Hover3D · 悬浮 3D 卡片

给一张卡片增加悬浮立体反馈。

## 常用参数与事件

- `href` `string`
- `target` `string`
- `surfaceAs` `'div'|'figure'|'article'|'section'`
- `overlays` `boolean`，默认 `true`
- `surfaceClassName` `string`

## 接入要点

- 子元素提供卡面。href 让卡面可跳转，surfaceClassName 改表面样式，overlayClassName 改覆盖层。
- 用 href 让整个表面成为入口时，避免在内部再嵌套链接。触屏设备仍需可直接点击。

## 示例

```tsx
import { Hover3D } from '@rue-js/design'

export const Demo = () => (
  <Hover3D>
    <img src="/cover.jpg" alt="封面" />
  </Hover3D>
)
```
