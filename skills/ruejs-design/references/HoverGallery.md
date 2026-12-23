# HoverGallery · 悬浮画廊

在同一位置快速预览多张商品图。

## 常用参数与事件

- `items` `ReadonlyArray<HoverGalleryItem|string|any>`
- `fit` `'cover'|'contain'|'fill'|'none'|'scale-down'`
- `showGuide` `boolean`
- `guideLabels` `ReadonlyArray<any>`
- `imageClassName` `string`

## 接入要点

- 按顺序放图片或传 items。fit 控制裁切，showGuide 显示指引，guideLabels 设置分段文案。
- 图片按展示顺序排列并提供 alt。若需要手动切页和移动端明确的切换控件，可选 Carousel。

## 示例

```tsx
import { HoverGallery } from '@rue-js/design'

export const Demo = () => (
  <HoverGallery>
    <img src="/a.jpg" alt="正面" />
    <img src="/b.jpg" alt="背面" />
  </HoverGallery>
)
```
