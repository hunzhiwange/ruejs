# Button · 按钮

独立保存按钮用 onClick。表单提交交给 Form.onFinish，避免两处重复请求。

## 常用参数与事件

- `href` 链接地址
- `danger` 危险操作标记
- `type` `'solid'|'filled'|'outlined'|'dashed'|'text'|'link'`
- `htmlType` `'button'|'submit'|'reset'`，默认 `'button'`
- `color` `'default'|'danger'|'neutral'|'primary'|'secondary'|'accent'|'info'|'success'|'warning'|'error'`
- `shape` `'default'|'square'|'circle'|'round'`，默认 `'default'`
- `size` `'xs'|'sm'|'md'|'lg'|'xl'|'small'|'medium'|'middle'|'large'`
- `loading` `boolean | { delay?: number, icon?: any }`
- `disabled` `boolean`
- `iconPlacement` `'start'|'end'`，默认 `'start'`
- `onClick` `(e: MouseEvent)`

## 接入要点

- type 控制外观，color 控制语义色，htmlType 控制原生表单行为。提交表单时用 htmlType="submit"。
- htmlType 默认 button。loading 激活时会禁止点击。href 存在时渲染链接，禁用时移除 href。

## 示例

```tsx
import { Button } from '@rue-js/design'

export const Save = ({ saving, save }: { saving: boolean; save: () => void }) => (
  <Button color="primary" loading={saving} onClick={save}>
    保存
  </Button>
)
```
