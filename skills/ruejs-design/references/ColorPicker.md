# ColorPicker · 颜色选择器

编辑颜色并输出可直接用于样式的 CSS 字符串。

## 常用参数与事件

- `value` `string|Color|ColorPickerGradientStop[]|null`
- `mode` `ColorPickerMode|ColorPickerMode[]`
- `format` `'hex'|'rgb'|'hsb'`
- `trigger` `'click'|'hover'`，默认 `'click'`
- `allowClear` `boolean|ColorPickerAllowClearConfig`
- `showText` `boolean|((color: Color|GradientColor) => string)`
- `onChange` `(value: Color|GradientColor|null, css: string)`
- `onChangeComplete` `(value: Color|GradientColor)`

## 接入要点

- onChange(color,css) 第二参可直接写进样式。首参为 Color、GradientColor 或 null。onChangeComplete 在选择完成时触发。
- 单色和渐变的对象类型不同。只需要预览时使用第二参 css，清空后还要清除已保存的颜色值。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { ColorPicker } from '@rue-js/design'

export const Demo = () => {
  const color = ref('#FF6B40')
  return (
    <div>
      <ColorPicker defaultValue="#FF6B40" onChange={(_, css) => (color.value = css)} />
      <span style={{ color: color.value }}>{color.value}</span>
    </div>
  )
}
```
