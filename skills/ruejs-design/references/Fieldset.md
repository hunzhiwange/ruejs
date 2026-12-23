# Fieldset · 字段集

给相关输入项提供共同标题和说明。

## 常用参数与事件

- `legend` 内容
- `description` 内容
- `hint` 内容
- `bordered` `boolean`
- `invalid` `boolean`

## 接入要点

- Legend 定义组标题，Label 标注字段。description 解释用途，hint 显示提示，invalid 标记错误。
- 只需要视觉分组时使用 Fieldset。需要字段注册、校验与提交时组合 Form.Item。

## 示例

```tsx
import { Fieldset, Input } from '@rue-js/design'

export const Demo = () => (
  <Fieldset>
    <Fieldset.Legend>联系人</Fieldset.Legend>
    <Input />
  </Fieldset>
)
```
