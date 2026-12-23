# Rating · 评分

采集或展示评分。

## 常用参数与事件

- `value` `number`
- `count` `number`
- `allowHalf` `boolean`
- `allowClear` `boolean`，默认 `true`
- `readOnly` `boolean`
- `onChange` `(value: number)`

## 接入要点

- count 定义星数，allowHalf 开启半星，allowClear 默认开启。value 配 onChange，readOnly 用于纯展示。
- 半星评分按小数保存。allowClear 默认开启，业务必填时可关闭清空并在提交前校验。

## 示例

```tsx
import { Rating } from '@rue-js/design'

export const Demo = () => <Rating count={5} defaultValue={3} />
```
