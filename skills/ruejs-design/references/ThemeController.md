# ThemeController · 主题控制器

全局切换已注册的 daisyUI 主题，局部预览用 ThemeProvider 包裹。示例需启用 dark 主题。

## 常用参数与事件

- `value` 目标主题名，theme 与 value 同时传入时优先使用 theme
- `type` `'checkbox'|'radio'`，默认 `'checkbox'`
- `theme` `string`
- `ThemeProvider.inherit` `boolean`
- `ThemeProvider.token` `ThemeTokenOverride`
- `ThemeProvider.cssVar` `boolean|ThemeCssVarConfig`

## 接入要点

- 同名单选用 radio。value 填已加载的主题名。
- 局部包裹用 ThemeProvider 的 theme 属性。ConfigProvider 是其别名，useThemeRuntime() 读取主题。
- 要在刷新后恢复主题，将选择保存为主题名，初始化时写入根节点 data-theme。避免多个全局开关同时改主题。
- 自定义订货宝主题用 data-theme="dhb" 或 ThemeProvider，示例中局部按钮保持订货宝配色。

## 示例

```tsx
import { ThemeProvider, ThemeController, Button } from '@rue-js/design'
import '@rue-js/design/themes/dhb.css'

export const ThemeDemo = () => (
  <div>
    <label>
      深色模式 <ThemeController type="checkbox" value="dark" className="toggle" />
    </label>
    <ThemeProvider theme="dhb">
      <Button color="primary">订货宝主题</Button>
    </ThemeProvider>
  </div>
)
```
