# Footer · 页脚

组织站点页脚、品牌信息和帮助链接。

## 常用参数与事件

- `direction` `'vertical'|'horizontal'`
- `center` `boolean`
- `wrap` `boolean`
- `bordered` `boolean`

## 接入要点

- 用 Footer.Brand 放品牌，Footer.Section 分组，Footer.Link 放链接。direction 控制排列，wrap 允许换行。
- 多列内容按 Footer.Section 拆组，链接地址放 Footer.Link。页面布局底部的结构容器可直接用 Layout.Footer。

## 示例

```tsx
import { Footer } from '@rue-js/design'

export const Demo = () => (
  <Footer>
    <Footer.Section>
      <Footer.Link href="/help">帮助</Footer.Link>
    </Footer.Section>
  </Footer>
)
```
