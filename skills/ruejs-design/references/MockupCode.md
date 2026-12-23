# MockupCode · 代码样机

展示终端命令或输出。

## 常用参数与事件

- `prefix` 内容
- `lineNumbers` `boolean`
- `start` `number`，默认 `1`
- `codeClassName` `string`

## 接入要点

- 每行用 MockupCode.Line，prefix 放提示符。lineNumbers 开启行号，start 设置起始行。
- 逐行设置 prefix 可区分输入与输出。若要求用户复制命令，复制原始文本并排除提示符。

## 示例

```tsx
import { MockupCode } from '@rue-js/design'

export const Demo = () => (
  <MockupCode>
    <MockupCode.Line prefix="$">pnpm dev</MockupCode.Line>
  </MockupCode>
)
```
