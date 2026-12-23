# Tour · 漫游引导

指向实际页面元素的分步说明。

## 常用参数与事件

- `steps` 步骤数组，每项可提供 title、description、target
- `current` `number`
- `defaultCurrent` `number`，默认 `0`
- `open` `boolean`
- `mask` `boolean|TourMask`，默认 `true`
- `placement` `TourPlacement`，默认 `'bottom'`
- `onChange` `(current: number)`
- `onOpenChange` `(open: boolean)`
- `onFinish` ()

## 接入要点

- steps 每项提供 title、target。target 用函数读取已挂载元素。open 配 onOpenChange，current 配 onChange，完成用 onFinish，关闭用 onClose。
- 目标位于折叠区或对话框内时，先显示目标再打开步骤。重新开始时将受控 current 复位为 0。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Button, Tour } from '@rue-js/design'

export const Guide = () => {
  const open = ref(false)
  return (
    <div>
      <Button id="guide-start" onClick={() => (open.value = true)}>
        查看引导
      </Button>
      <Tour
        open={open.value}
        onOpenChange={v => (open.value = v)}
        steps={[
          { title: '从这里重新查看引导', target: () => document.getElementById('guide-start') },
        ]}
      />
    </div>
  )
}
```
