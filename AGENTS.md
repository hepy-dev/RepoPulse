# RepoPulse

本地工作区 Git 演进与代码体检统筹看板（默认纯只读扫描上级工作区目录或 `REPOPULSE_WORKSPACE` / `--workspace` 指定目录的一级子目录 Git 仓库）。

## 架构与边界

- **前端**：Vite + React 19 + TypeScript + Tailwind v4 + Base UI / shadcn 风格基础组件 + Lucide；语义主题变量在 `src/styles/tokens.css` 与 `src/styles/mapping.css`，通用基础控件在 `src/components/ui/`，业务模块在 `src/components/pulse/`。
- **后端**：`server/` 使用纯 Node 内置模块实现本地只读 HTTP API（零数据库、零外部运行时依赖），通过 `git --no-optional-locks` 与 `.git/HEAD` / `.git/index` / 文档 mtime 指纹缓存实现 `ETag / 304` 毫秒级刷新；严禁向任何被扫描仓库写入文件，严禁跟踪符号链接或访问受限云盘路径。
- **松耦合文档解析**：`CODE_HEALTH.md` 与 `TODO.md` 采用宽解析 + Markdown 原文兜底（见 `server/doc-parsers.ts`），无台账文件时可自动回退至 Git `(health)` / `[health]` 提交标记。
- **用户偏好**：置顶/隐藏仓库、冷却阈值与布局密度存储在 `~/Library/Application Support/RepoPulse/preferences.json`（可通过 `REPOPULSE_DATA_DIR` 覆写与隔离测试）。
- **桌面壳**：`native/RepoPulseApp.swift` 为极薄 Swift `WKWebView` 原生壳，启动时拉起本地只读 Node 服务并在退出时优雅回收；`server/` 新增引用 `src/lib/` 模块时须同步更新 `scripts/build-app.sh` 的打包拷贝清单，避免桌面应用启动缺模块。

## 常用命令

- 开发联调：`npm run dev`
- 类型检查：`npm run typecheck`
- 单元测试：`npm test`
- 构建前端：`npm run build`
- 编译并安装桌面应用（`/Applications/RepoPulse.app`）：`npm run build:app`
- 仅本地构建桌面应用不安装：`./scripts/build-app.sh --no-install`
