# 框架底层缺陷二轮修复 计划

目标：基于第二轮全景审计确认的 97 个独立底层缺陷（对应 8 个审计测试文件中的 98 个失败复现用例），按模块与文件边界分 4 个批次系统性修复 Rue 框架在响应式内核、Hooks/组件/Context、DOM 块/列表/表单、内置组件/自定义元素、SSR/水合/RSC/Islands、SWC 编译器、Router、Store 与 i18n 的全部缺陷，并完成 Wasm 同步构建与跨层联调验收。

范围：覆盖 `packages/runtime`（响应式内核、作用域栈、Selector、标量响应式、组件生命周期与错误边界、Provider、公开 watch 导出、事件委托、受控表单与 IME、DOM 属性/样式、条件分支与键值列表、Suspense/KeepAlive/Transition/TransitionGroup/Teleport、自定义元素、SSR 写入/水合认领、Island 加载与协议）、`packages/rue`、`packages/server-renderer`、`packages/rue-rsc`、`packages/swc-plugin-rue`、`packages/router`、`packages/store` 与 `packages/i18n`。

范围外：不新增公开业务特性或语法糖，不重构 `packages/rue-design` 组件库与 `packages/text` 文档框架，不改动与本次 97 项底层缺陷无关的站点样式或基准测试基线。

假设：基于仓库现有配置：Node.js >= 22.22.0 与 pnpm 可用，Vitest 通过 `vite.config.ts` 源码别名直接验证 TypeScript 包变更；Rust 工具链具备 `wasm32-wasip1` 目标供最终 Wasm 同步构建；批次 1 的 Rust 任务仅用原生 Cargo 测试验证 AST 与代码生成输出，不写入共享二进制 `packages/swc-plugin-rue/swc-plugin-rue.wasm`，由批次 4 任务 25 统一构建同步。

## 设计决策与架构约束

- **工作区既有审计复现文件只读约定**：当前工作区中 8 个未跟踪复现测试文件（`packages/runtime/__tests__/audit-{reactive,hooks,dom,builtins,swc}.spec.ts`、`packages/server-renderer/__tests__/audit-ssr.spec.ts`、`packages/router/__tests__/audit-router.spec.tsx`、`packages/store/__tests__/audit-store.spec.ts`）在批次 1–3 期间**保持只读，各任务不得修改或删除**，避免跨任务写入冲突。每个任务在自身专属定向测试文件中固化回归测试，并可用 `pnpm exec vitest run <对应audit文件> -t "<BUG编号>"` 对照验证原复现用例转绿；最终由批次 4 任务 25 统一运行全部 8 个文件（98/98 转绿）后清理这些临时审计文件。
- **共享文件归属与顺序约定**：
  - `packages/runtime/src/runtime-core/compiled.ts`：批次 1 任务 3 先完成作用域栈、Selector owner 归属与无主生命周期修复；批次 2 任务 21 再在其上修改嵌套 KeepAlive 激活广播逻辑。
  - `packages/runtime/src/hooks/useComponent.ts`：批次 2 任务 20 先完成多包装器配置隔离、默认错误组件与无 Suspense 错误冒泡；批次 3 任务 24 再协同处理 Suspense 动态切换与 `createResource` 交互。
  - `packages/swc-plugin-rue/src/attrs.rs`：由批次 1 任务 17 独占修改（同时负责编译侧对命名空间属性、静态空值、HTML 实体、spread 优先级、以及 `<input value>`/`<option value>`/`className` 走运行时 helper 的配合）；批次 1 任务 9、任务 10 仅修改各自 TS 运行时文件。
  - `packages/swc-plugin-rue/swc-plugin-rue.wasm`：仅由批次 4 任务 25 统一构建并写入，消除并行二进制冲突。
- **保持编译器与运行时契约**：保持 SWC 编译器与 `compiler-runtime` 的紧凑句柄及锚点范围契约，不破坏树摇边界；不新增推测性配置项或向后兼容旧缺陷的开关。

## 公共执行约定

- **执行入口与只读约束**：使用执行技能 `$do-task-plans`（`/Users/xiangmin/.agents/skills/do-task-plans/SKILL.md`）。每个任务开始前先读本文件及对应编号任务文件，确认批次与依赖已满足；本文件生成后只读，不修改、清理或记录进度。
- **工作区与分支**：除非用户明确要求，严禁创建或切换 Git 分支、创建或使用额外 Git worktree；所有实现、验证和提交均在当前工作目录的当前分支完成。
- **任务自闭环**：每个任务会话负责本任务的实现、必要公共接线、验证、提交与任务文件清理；共享文件写入及 Git 暂存、提交由任务会话按序自行完成，不转交主调度会话。
- **无人值守与自主决策**：常规、可逆、低风险事项按仓库约定自主推进并记录选择依据，不逐项请示。遇问题先查根因，在授权内修复完成原目标所必需的相邻依赖或走等效路径，不扩展无关功能或削弱验收标准；局部受阻时继续不受影响的工作，仅在关键歧义无法消除或确需新增授权时集中提问，不将未回复视为批准。
- **行为变更与测试**：对会改变行为的代码，优先采用“失败验证 → 最小实现 → 通过验证 → 重构”并测试真实行为，不验证模拟对象或实现细节。

## 公共验证与资源规则

- 必要定向单元测试在各任务内完成，覆盖本次修改及直接受影响行为；禁止默认逐任务运行 `pnpm run test`、`pnpm run test-unit`、`pnpm run build` 等全量命令。
- 统一回归在批次 4 任务 25 补跨任务集成及必要公共检查，重复公共命令合并执行一次，不机械重跑未受后续改动影响的已通过单测。
- 共用运行目录为仓库根目录 `/Users/xiangmin/worker/code/ruejs`。代码导航优先使用 `rustcodegraph` CLI（仓库已包含 `.rustcodegraph/` 索引），处理未索引新文件或已变更文件时结合 `rg` 与文件读取。
- **TypeScript / JavaScript 任务专用规则**：
  - `vite.config.ts` 已将 `@rue-js/*` 工作区包解析到 `packages/*/src` 源码，任务内验收直接运行定向 Vitest 命令：`pnpm exec vitest run <具体测试文件路径>`（可加 `-t "<过滤词>"`）。
  - 提交前仅对本次修改文件运行 `pnpm exec oxfmt <修改文件>` 与 `pnpm exec oxlint --fix <修改文件>`，不连带格式化无关文件。
- **Rust / Cargo 任务专用规则（仅适用于涉及 `packages/swc-plugin-rue` 的任务 17、18、25）**：
  - Cargo 清单位于 `packages/swc-plugin-rue/Cargo.toml`，直接使用原生 Cargo 命令并显式传入 `--manifest-path packages/swc-plugin-rue/Cargo.toml`。
  - **高内存编译串行与 10 个共享缓存槽位约定**：
    1. 同一仓库共用 `target/rust-slot-1` 至 `target/rust-slot-10`；通过原子 `mkdir -p target/rust-slot-locks && mkdir target/rust-slot-locks/slot-N.lock` 领取空闲槽位并在锁目录内写入持有 PID；`CARGO_TARGET_DIR` 与 `CARGO_BUILD_BUILD_DIR` 均设为同一槽位绝对路径。
    2. 单次 Cargo 调用使用 `-j 1`（如 `cargo test -j 1 --manifest-path packages/swc-plugin-rue/Cargo.toml ...`），高内存编译验证阶段串行排队。
    3. 正常、失败或取消时先结束自有 Cargo/rustc/链接器子进程，确认退出后再释放自有槽位锁并保留缓存；顺序检查使用 `&&` 连接；格式化仅限 `rustfmt --edition 2024 <本次修改的.rs文件>`。

## 公共收尾规则

- 仅使用状态：`未开始`、`已完成`、`已阻塞`、`待回归`（仅记录在对应编号任务文件中，不写进 `plan.md`）。
- **已完成**：取得本任务要求的当前有效验证证据后，先按下方提交规则提交变更，在最终回复报告证据并删除对应编号任务文件。
- **已阻塞**：合理排障后仍无法解除时，标记为 `已阻塞` 并保留任务文件，记录阻塞原因、已尝试路径、已跑/未跑检查和所需输入，不宣称完成。
- **待回归**：实现已完成，仅因与本次修改无关（如等待批次 4 Wasm 重建）的原因无法完成跨层验证时，可标记为 `待回归` 并保留任务文件，记录已有证据、未跑检查及后续回归命令，不伪造通过；回归通过后按 `已完成` 收尾。
- **提交要求**：无论以上述哪种状态收尾，只要存在本任务实际代码、测试、配置或文档变更，都必须先使用技能 `$git-commit`（`/Users/xiangmin/.agents/skills/git-commit/SKILL.md`）提交已有变更再结束或删除任务文件；提交标题须遵守仓库 `scripts/verify-commit.js` 校验规则（格式如 `fix(runtime): 中文简明摘要`，冒号后首行 1–50 字符）。仅暂存本任务变更，排除无关改动（含 `.plans/` 下的计划文件及批次 1–3 期间未跟踪的 `audit-*.spec.*` 文件）。若无实际变更或仅涉及编号任务文件自身更新/删除，不创建空提交或任务文件专用提交；提交失败时保留任务文件并记录证据。
