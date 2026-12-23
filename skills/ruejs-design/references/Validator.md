# Validator · 校验器

直接借助浏览器的表单约束显示校验状态。

## 常用参数与事件

- `as` `'input'|'select'|'textarea'`
- `appearance` `'input'|'select'|'textarea'|'checkbox'|'toggle'`
- `status` `'error'|'success'|'warning'`
- `Field.hint` 内容
- `Field.hideHintWhenValid` `boolean`

## 接入要点

- appearance 选控件外观，校验依赖原生 required、pattern、minLength 等约束。错误说明可用 Validator.Hint。
- pattern 用于格式约束，required 控制是否允许留空。跨字段和异步规则交给 Form。

## 示例

```tsx
import { Validator } from '@rue-js/design'

export const Demo = () => <Validator appearance="input" type="email" required />
```
