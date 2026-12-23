# Hero · 主视觉区

用于首屏标题、说明和主操作。

## 常用参数与事件

- `tone` `HeroTone`，默认 `'default'`
- `fullHeight` `boolean`
- `backgroundImage` `string`
- `overlay` `boolean|HeroOverlayProps`

## 接入要点

- backgroundImage 放背景，overlay 控制遮罩，fullHeight 撑满高度。Hero.Actions 放主操作。
- 有背景图时通过 overlay 保证文字对比度。高密度表单页通常只需 Typography.Title。

## 示例

```tsx
import { Hero } from '@rue-js/design'

export const Demo = () => (
  <Hero>
    <Hero.Content>
      <Hero.Title>新品</Hero.Title>
    </Hero.Content>
  </Hero>
)
```
