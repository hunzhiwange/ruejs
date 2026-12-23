# Watermark · 水印

给包裹区域叠加文字或图片水印。

## 常用参数与事件

- `content` `string|string[]`
- `image` `string`
- `rotate` `number`，默认 `-22`
- `gap` `[number, number]`
- `opacity` `number`
- `zIndex` `number`

## 接入要点

- content 放文字，image 放图片。rotate 控角度，gap 控间距，opacity 控透明度，zIndex 控层级。
- 若对话框被挂载到页面其他容器，需在实际弹层内容区单独设置水印。避免遮挡文字和输入反馈。

## 示例

```tsx
import { Watermark } from '@rue-js/design'

export const Demo = () => (
  <Watermark content="内部">
    <article>报告</article>
  </Watermark>
)
```
