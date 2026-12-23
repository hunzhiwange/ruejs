# Affix · 固钉

滚动时将工具栏或侧栏保持在可见区域。

## 常用参数与事件

- `offsetTop` `number`
- `offsetBottom` `number`
- `target` `() => AffixTarget`
- `onChange` `(affixed?: boolean)`

## 接入要点

- 用 offsetTop 或 offsetBottom 指定距离。滚动容器由 target 函数返回，onChange 监听吸附状态。
- 页面和局部面板分别滚动时，target 应指向局部滚动容器。已有固定顶栏时把其高度计入 offsetTop。

## 示例

```tsx
import { Affix, Button } from '@rue-js/design'

export const Demo = () => (
  <Affix offsetTop={64}>
    <Button>保存</Button>
  </Affix>
)
```
