# Masonry · 瀑布流

不等高图片或卡片的分栏布局。

## 常用参数与事件

- `columns` `number|MasonryResponsiveValue<number>`
- `gap` `MasonryResponsiveSpace|[MasonryResponsiveSpace, MasonryResponsiveSpace]`
- `minColumnWidth` `MasonrySpace|MasonryResponsiveValue<MasonrySpace>`
- `itemKey` `keyof T|((item: T, index: number) => string|number)`
- `renderItem` `(item: T, index: number) => any`

## 接入要点

- columns 定列数，gap 调间距，minColumnWidth 指定最小列宽。MasonryItem 从根包具名导入。数据模式用 items、itemKey、renderItem。
- 明确列数用 columns，按可用宽度自适应时设 minColumnWidth。图片预留宽高比，减少载入时重新排布。

## 示例

```tsx
import { Masonry, MasonryItem } from '@rue-js/design'

export const Demo = () => (
  <Masonry columns={2}>
    <MasonryItem>甲</MasonryItem>
    <MasonryItem>乙</MasonryItem>
  </Masonry>
)
```
