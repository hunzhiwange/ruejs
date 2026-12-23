# QRCode · 二维码

从链接或字符串生成二维码。

## 常用参数与事件

- `value` `string`
- `type` `'canvas'|'svg'`，默认 `'canvas'`
- `size` `number`，默认 `160`
- `errorLevel` `QRCodeErrorCorrectionLevel`，默认 `'M'`
- `status` `'active'|'expired'|'loading'|'scanned'`，默认 `'active'`
- `bordered` `boolean`，默认 `true`
- `onRefresh` ()

## 接入要点

- value 为编码内容，默认 type 为 canvas、size 为 160、bordered 开启。icon 放中心图，onRefresh 处理刷新。
- 内容过期时由 onRefresh 取新值并更新 value。不要仅刷新外观却继续使用过期的值。

## 示例

```tsx
import { QRCode } from '@rue-js/design'

export const Demo = () => <QRCode value="https://example.com" size={160} />
```
