# Avatar · 头像

适合用户头像、名称缩写或头像组。

## 常用参数与事件

- `src` `string`
- `text` `string`
- `size` `数值或预设尺寸，如 sm、md、lg`
- `shape` `'circle'|'square'`
- `gap` `number`，默认 `4`
- `fit` `'cover'|'contain'`
- `onError` `(event: Event) => boolean|void`

## 接入要点

- src 放图片地址，alt 描述图片，text 或 icon 提供替代内容。size 控制大小，shape 控制形状。分组用 Avatar.Group。
- 图片加载失败时可通过 onError 切换到文本内容。列表中统一 size 防止图片加载引起行高变化。

## 示例

```tsx
import { Avatar } from '@rue-js/design'

export const Demo = () => <Avatar src="/user.png" alt="用户" />
```
