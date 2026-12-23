# TextRotate · 文本轮播

在固定区域轮换展示几段短文案。

## 常用参数与事件

- `items` `ReadonlyArray<TextRotateItem>`
- `innerClassName` `string`
- `itemClassName` `string`
- `itemStyle` 样式

## 接入要点

- 外层 span 包住多行 span，每行一个轮播词。也可传 items，用 itemClassName 控制每行样式。
- 各项高度保持一致，避免长文本换行后挤压相邻内容。重要操作不要只在轮换时出现。

## 示例

```tsx
import { TextRotate } from '@rue-js/design'

export const Demo = () => (
  <TextRotate>
    <span>
      <span>新品</span>
      <span>推荐</span>
    </span>
  </TextRotate>
)
```
