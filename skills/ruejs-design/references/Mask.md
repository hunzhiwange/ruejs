# Mask · 蒙版

把图片裁切成指定轮廓。

## 常用参数与事件

- `shape` `如 circle、square、squircle、heart`，默认 `'squircle'`
- `src` `string`
- `half` `'1'|'2'|'start'|'end'`
- `size` `MaskSize`
- `fit` `'cover'|'contain'|'fill'|'none'|'scale-down'`，默认 `'cover'`
- `ring` `boolean`

## 接入要点

- shape 选裁切轮廓，size 控制尺寸，fit 和 position 控制图片填充及位置，ring 加外圈。
- 头像需要加载失败回退时优先 Avatar。商品图用 fit 控制裁切，并始终提供 alt。

## 示例

```tsx
import { Mask } from '@rue-js/design'

export const Demo = () => <Mask shape="circle" src="/user.png" alt="头像" />
```
