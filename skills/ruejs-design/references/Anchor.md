# Anchor · 锚点

在长页面内按标题定位章节。

## 常用参数与事件

- `offsetTop` `number`
- `targetOffset` `number`
- `affix` `boolean`
- `direction` `'vertical'|'horizontal'`
- `getContainer` `() => AnchorContainer|undefined`
- `onChange` `(currentActiveLink: string)`

## 接入要点

- items 含 href 和 title。href 的片段对应目标 id。固定顶栏用 offsetTop、targetOffset，自定义滚动区用 getContainer。onChange 返回链接字符串。
- 目标元素的 id 与 href 去掉井号后的字符串相同。容器滚动时让 getContainer 返回真正滚动的元素。

## 示例

```tsx
import { Anchor } from '@rue-js/design'

export const Demo = () => <Anchor items={[{ key: 'api', href: '#api', title: '参数' }]} />
```
