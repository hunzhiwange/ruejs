# Rue

Rue 通过 SWC 将 JSX/TSX 编译为原生 DOM 操作，由 JavaScript 运行时负责细粒度响应式更新。

## 工作流

1. 搜索与理解
   - 代码导航优先使用 rustcodegraph 技能；未索引、文档/配置或图未覆盖时使用 `rg` 与文件读取。
   - 实现前用代码搜索验证假设。
2. 定义范围
   - 明确当前任务的修改边界，不顺手改无关模块。
3. 最小实现
   - 沿用现有模式；当复制小段局部逻辑更清晰时允许复制。
4. 风险匹配验证
   - 文档变更做轻量检查。
   - 代码或高风险变更执行相关检查与聚焦场景。

## 代码定位

- 编写 Rue 组件、页面或从 Vue 3 / React 迁移时，参考 [Rue TSX 与组件指南](skills/ruejs-design/SKILL.md)。
- 框架入口、运行时与共享工具分别在 `packages/rue`、`packages/runtime`、`packages/shared`。
- JSX 转换看 `packages/swc-plugin-rue`，Vite 集成看 `packages/vite-plugin-rue`，包构建看 `scripts/build.js`。
- 路由、状态管理和组件库分别在 `packages/router`、`packages/store`、`packages/rue-design`。
- 文档内容在 `docs/`，站点与示例在 `app/`。

## 常用命令

- 使用 Node.js 和 pnpm。用 `pnpm install` 安装依赖，`pnpm run dev` 启动开发，`pnpm run build` 构建。
- `pnpm run check` 检查类型及编译器与运行时的边界。
- `pnpm run test` 运行测试，按需用 `pnpm run test-unit` 或 `pnpm run test-e2e` 聚焦单元或端到端测试。
- `pnpm run release-check` 执行发布前检查，会自动修复 lint 问题并格式化文件。
