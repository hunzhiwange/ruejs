# Label · 标签

给输入控件添加前后缀、字段说明或错误信息。

## 常用参数与事件

- `control` `'input'|'select'|'textarea'|'none'`，默认 `'input'`
- `layout` `'stacked'|'inline'`，默认 `'stacked'`
- `required` `boolean`
- `help` 内容
- `error` 内容

## 接入要点

- Label.Text 放前后缀，控件作为子节点。required 标记必填，help 和 error 放辅助及错误文案。
- 占位文本会在输入后消失。字段名称保留为可见标签，单位或协议前缀用 Label.Text。

## 示例

```tsx
import { Label, Input } from '@rue-js/design'

export const Demo = () => (
  <Label>
    <Label.Text>￥</Label.Text>
    <Input />
  </Label>
)
```
