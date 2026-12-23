# Steps · 步骤

表示流程进度或允许用户返回某个步骤。

## 常用参数与事件

- `current` `number`
- `status` `'wait'|'process'|'finish'|'error'`
- `orientation` `'vertical'|'horizontal'`
- `progressDot` `boolean 或自定义渲染函数`
- `onChange` `(current: number)`

## 接入要点

- 每步用 Steps.Step 或传 items。current 表示当前步骤下标，onChange(current) 响应切换，status 标记状态。
- current 使用步骤下标。需要校验时先验证当前步骤，通过后再写回新的下标。

## 示例

```tsx
import { Steps } from '@rue-js/design'

export const Demo = () => (
  <Steps>
    <Steps.Step color="primary">下单</Steps.Step>
    <Steps.Step>发货</Steps.Step>
  </Steps>
)
```
