# Textarea · 文本域

多行描述或备注。

## 常用参数与事件

- `value` `string|number`
- `autoSize` `boolean|TextareaAutoSizeConfig`
- `resize` `'none'|'vertical'|'horizontal'|'both'`
- `showCount` `boolean|TextareaShowCountConfig`
- `allowClear` `boolean|TextareaAllowClearConfig`
- `onInput` `(event: Event)`

## 接入要点

- rows 设初始行数，autoSize 自适应，showCount 显示字数。onInput 收到 Event，从 HTMLTextAreaElement 读取 value。
- 固定高度用 rows，需要内容变化时增长用 autoSize。受控时在 onInput 同步字符串。

## 示例

```tsx
import { Textarea } from '@rue-js/design'

export const Demo = () => <Textarea rows={3} placeholder="备注" />
```
