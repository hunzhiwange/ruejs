# Link · 链接

表达导航意图，提交、删除等命令交给 Button。

## 常用参数与事件

- `href` `string`，默认 `'#'`
- `to` `string`
- `target` `string`
- `replace` `boolean`
- `disabled` `boolean`
- `underline` `boolean`
- `onClick` `(e: MouseEvent)`

## 接入要点

- 普通跳转用 href，Rue Router 内部导航用 to，replace 替换历史。disabled 禁用跳转。
- 跳转到站外使用 href。仅在当前项目已安装 Rue Router 时使用 to，并按需设置 replace。

## 示例

```tsx
import { Link } from '@rue-js/design'

export const Demo = () => <Link href="/orders">订单</Link>
```
