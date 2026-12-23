# Skeleton · 骨架屏

给首次加载的内容预留布局。

## 常用参数与事件

- `loading` `boolean`
- `title` `boolean|SkeletonTitleProps`
- `avatar` `boolean|SkeletonAvatarProps`
- `paragraph` `boolean|SkeletonParagraphProps`
- `round` `boolean`

## 接入要点

- 用 className 指定与内容一致的宽高，文本占位可用 as="span" 和 text。加载完成后换成实际内容。
- 列表占位按实际行高设置。已有数据刷新时保留原内容并使用局部 Loading。

## 示例

```tsx
import { Skeleton } from '@rue-js/design'

export const Demo = () => <Skeleton className="h-6 w-40" />
```
