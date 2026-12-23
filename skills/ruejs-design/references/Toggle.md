# Toggle · 开关

立即生效的二态设置，如开启通知。

## 常用参数与事件

- `checked` `boolean`
- `loading` `boolean`
- `checkedChildren` 内容
- `unCheckedChildren` 内容
- `onChange` `(checked: boolean, event: Event)`
- `onNativeChange` `(event: Event)`

## 接入要点

- checked 是布尔状态，onChange(checked,event) 首参就是新状态。原生事件用 onNativeChange，loading 用于异步提交。
- 异步保存时用 loading 避免重复操作。若先更新本地值，请在请求失败时恢复原状态。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Toggle } from '@rue-js/design'

export const Demo = () => {
  const ok = ref(false)
  return <Toggle checked={ok.value} onChange={v => (ok.value = v)} />
}
```
