# Carousel · 轮播

展示一组可翻页的图片或内容。

## 常用参数与事件

- `direction` `'horizontal'|'vertical'`，默认 `'horizontal'`
- `effect` `'scrollx'|'fade'`，默认 `'scrollx'`
- `autoplay` `boolean|CarouselAutoplayConfig`，默认 `false`
- `autoplaySpeed` `number`
- `infinite` `boolean`
- `activeIndex` `number`
- `onIndexChange` `(index: number)`

## 接入要点

- 每页放一个 Carousel.Item。autoplay、autoplaySpeed、infinite 管自动播放。activeIndex 与 onIndexChange(index) 配对。
- 受控轮播在 onIndexChange 写回 activeIndex。异步替换列表时把越界下标重置到首项。

## 示例

```tsx
import { Carousel } from '@rue-js/design'

export const Demo = () => (
  <Carousel>
    <Carousel.Item>春</Carousel.Item>
    <Carousel.Item>夏</Carousel.Item>
  </Carousel>
)
```
