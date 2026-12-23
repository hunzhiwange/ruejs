# Empty · 空状态

表达请求成功但没有数据。

## 常用参数与事件

- `description` 内容
- `image` 占位插图
- `imageAlt` `string`
- `size` `'sm'|'md'|'lg'|'small'|'default'|'large'`
- `align` `'center'|'start'`

## 接入要点

- description 给空态文案，image 和 imageAlt 自定义图片及替代文字。size 调整占用空间。
- 先区分加载、失败和空结果。筛选后无结果时，文案应提示调整筛选条件。

## 示例

```tsx
import { Empty } from '@rue-js/design'

export const Demo = () => <Empty description="暂无订单" />
```
