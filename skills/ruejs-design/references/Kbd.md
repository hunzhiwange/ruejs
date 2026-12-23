# Kbd · 键盘提示

展示一个按键或组合键。

## 常用参数与事件

- `size` `'xs'|'sm'|'md'|'lg'|'xl'|'small'|'middle'|'medium'|'large'`
- `separator` 内容
- `wrap` `boolean`
- `gap` `'xs'|'sm'|'md'|'lg'`

## 接入要点

- 单键放 children。组合键用 items，separator 指定分隔符，gap 调间隔。
- 这里只负责展示。实际快捷键应另行绑定键盘事件，并避开文本输入场景。

## 示例

```tsx
import { Kbd } from '@rue-js/design'

export const Demo = () => <Kbd>Enter</Kbd>
```
