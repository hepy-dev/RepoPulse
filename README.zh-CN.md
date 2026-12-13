# RepoPulse

[English](./README.md) | 简体中文

[![CI](https://github.com/hepy-dev/RepoPulse/actions/workflows/ci.yml/badge.svg)](https://github.com/hepy-dev/RepoPulse/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/macOS-14%2B%20%7C%20Node%2022.18%2B-111827)
[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](./LICENSE)

轻量、严格只读的 macOS 工作区 Git 演进与代码体检统筹看板——把跨仓库提交节奏、代码体检台账与项目待办收拢进一个约 1.2 MB 的原生 Swift `WKWebView` 桌面壳。

**浅色模式**

![RepoPulse 浅色模式](./docs/preview-light.png)

**深色模式**

![RepoPulse 深色模式](./docs/preview-dark.png)

## 核心特性

- **工作区总览**：自动发现工作区一级子目录里的 Git 仓库，聚合近 24 周提交脉搏热力图（高亮标出体检里程碑日）、近 30 天主力仓库分布、未提交改动提示与体检冷却状态。
- **自适应密度与筛选**：支持 **混合**（顶部突出待体检项目卡片 + 下方紧凑列表）、**紧凑** 与 **卡片** 三种视图；支持置顶关键仓库、一键隐藏参考/归档仓库并带即时撤销。
- **单项目下钻（三标签）**：
  - **迭代记录**：16 周单仓热力图、提交类型构成、基于 scope/顶层目录的自动模块归类、按天分组时间轴与文件级增删统计。
  - **体检台账**：宽解析根目录 `CODE_HEALTH.md` 的历次记录与已豁免清单，支持一键切换 Markdown 原文与复制体检口令。
  - **项目待办**：只读查看根目录 `TODO.md` 的待办项与完成记录，支持切换 Markdown 原文。
- **原生极薄桌面壳**：内置 Swift `WKWebView` macOS 应用打包脚本（整包约 1.2 MB），双击自动拉起随机本地回环端口的只读服务，关闭窗口干净回收子进程。

## 快速开始

### 环境要求

- **Node.js `>= 22.18`**（推荐 Node 24 LTS，本地服务端直接利用 Node 原生 TypeScript 运行，零外部运行时依赖）
- 系统 `PATH` 可用 **Git**
- 如需打包安装 `/Applications/RepoPulse.app`：**macOS 14+** 与 Xcode Command Line Tools（`xcode-select --install`）

### 1. 克隆并安装依赖

```bash
git clone https://github.com/hepy-dev/RepoPulse.git
cd RepoPulse
npm install
```

### 2. 浏览器运行（开发 / 本地模式）

默认扫描仓库所在上级目录（`..`）的一级子目录 Git 仓库，可通过 `REPOPULSE_WORKSPACE` 指定任意工作区路径：

```bash
REPOPULSE_WORKSPACE=/path/to/your/workspace npm run dev
```

或构建后直接运行静态服务：

```bash
npm run build
node server/index.ts --workspace /path/to/your/workspace --port 4318
```

### 3. 一键编译并安装 macOS 原生应用（可选）

```bash
# 默认扫描上级目录，也可通过 REPOPULSE_WORKSPACE 显式指定目标工作区
REPOPULSE_WORKSPACE=/path/to/your/workspace npm run build:app
```

脚本会自动构建前端静态资源、生成 `AppIcon.icns`、编译 Swift `WKWebView` 原生壳、完成本地签名并安装到 `/Applications/RepoPulse.app`。若只想在仓库内构建产物而不安装到系统目录，可运行 `./scripts/build-app.sh --no-install`。

## 可选约定（松耦合，零强绑定）

即使目录下只有普通 Git 仓库，RepoPulse 也能开箱即用。若项目同时配合只读代码体检技能 **[code-health-check](https://github.com/hepy-dev/code-health-check)** 做定期体检或维护根目录待办，会自动识别并汇总：

- **体检提交标记**：包含 `(health)` 作用域的约定式提交（如 `refactor(health): ...`、`chore(health): ...`、`docs(health): ...`，刻意排除 `feat(health)`）或 `[health]` 标记，会被识别为体检里程碑并重置后续新增业务代码提交计数。
- **体检台账（`CODE_HEALTH.md`）**：根目录 Markdown 文件，记录历次体检快照与已豁免清单；即使自定义了书写格式，也会优雅降级展示 Markdown 原文。
- **项目待办（`TODO.md`）**：根目录 Markdown 文件，展示当前待办与已完成记录。

## 设计取舍（Design Decisions）

1. **极薄 Swift `WKWebView` 壳（~1.2 MB）+ 零依赖本地 Node 服务**：相比 Electron 动辄上百 MB 的运行时和内存开销，也相比浏览器常驻标签页每次记端口、管进程的繁琐，用 ~345 行 Swift 原生壳拉起纯 `node:http` 本地只读服务，既保留完整的 React/Tailwind 交互质感，又能按需启停、关闭窗口即干净退出。
2. **严格只读扫描与零数据库架构**：所有 Git 调用统一附带 `--no-optional-locks`，绝不与 IDE 或终端的 Git 操作抢锁；严格跳过符号链接与受限云盘路径；通过汇总 `.git/HEAD`、`.git/index` 与 Markdown 文件的 mtime 生成 `ETag / 304` 指纹缓存，无需数据库即可实现毫秒级增量刷新。
3. **松耦合文档解析 + Markdown 原文兜底**：台账文档格式可能随个人工作流演进，因此 `server/doc-parsers.ts` 采用宽解析策略，遇到非标准写法自动降级为原文视图；即使仓库尚未建立 `CODE_HEALTH.md`，也会自动依据 Git 中的 `(health)` 提交计算体检日期与后续提交增量。
4. **偏好外置隔离，不污染业务仓库**：置顶/隐藏列表、体检冷却阈值与布局密度全部原子写入 `~/Library/Application Support/RepoPulse/preferences.json`（测试或自定义可通过 `REPOPULSE_DATA_DIR` 覆写），绝不向任何被扫描仓库写入额外文件。

## 常用校验命令

```bash
npm run typecheck                   # 前后端 TypeScript 严格检查
npm test                            # 单测与集成测试（临时 Git 仓、ETag/304、解析降级）
npm run build                       # 前端生产构建
./scripts/build-app.sh --no-install # 仅本地构建并校验 macOS 应用包签名
```

## 卸载与重置

```bash
rm -rf /Applications/RepoPulse.app
# 可选：清除本地保存的偏好设置（置顶/隐藏仓库、冷却阈值等）
rm -rf ~/Library/Application\ Support/RepoPulse
```

## 开源协议

[MIT](./LICENSE)
