# Countdown · 倒计时

选择展示剩余数值，或由组件按目标时刻自行倒计时。

## 常用参数与事件

- `value` `number|string|Date`
- `format` `string`
- `interval` `number`
- `onChange` `(remaining?: number)`
- `onFinish` ()

## 接入要点

- 根组件 value 传时间戳时使用毫秒，内部会减去 Date.now()。只有剩余秒数时用示例中的 Value。

## 示例

```tsx
import { Countdown } from '@rue-js/design'

export const Remaining = ({ seconds }: { seconds: number }) => (
  <Countdown>
    <Countdown.Value value={seconds} ariaLabel={seconds + ' 秒'} />
  </Countdown>
)
```
