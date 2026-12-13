# RepoPulse

English | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/hepy-dev/RepoPulse/actions/workflows/ci.yml/badge.svg)](https://github.com/hepy-dev/RepoPulse/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/macOS-14%2B%20%7C%20Node%2022.18%2B-111827)
[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](./LICENSE)

A lightweight, strictly read-only workspace dashboard for macOS that unifies multi-repo Git activity, code health checkup tracking, and project TODOs inside a ~1.2 MB native Swift `WKWebView` shell.

**Light Mode**

![RepoPulse Light Mode](./docs/preview-light.png)

**Dark Mode**

![RepoPulse Dark Mode](./docs/preview-dark.png)

## Key Features

- **Workspace Overview**: Automatically discovers first-level Git repositories in a workspace directory and aggregates a 24-week commit heatmap (highlighting checkup milestone days), top active repos over the last 30 days, dirty working-tree indicators, and checkup cooldown status.
- **Adaptive Layout & Curation**: Switch between **Hybrid** (due-for-checkup cards on top + compact table below), **Dense**, and **Editorial Card** layouts; pin key repos or hide reference/archived repos with instant undo.
- **Single-Repo Drill-Down**:
  - **Commit Timeline**: Per-repo 16-week heatmap, commit type breakdown, automatic scope/module classification, daily grouped timeline, and file-level diff stats.
  - **Code Health Ledger**: Leniently parses root `CODE_HEALTH.md` (checkup history + exemption list) with a one-click toggle to raw Markdown and copyable checkup prompt.
  - **Project TODOs**: Read-only view of root `TODO.md` open tasks and completion history, with raw Markdown toggle.
- **Native macOS Desktop Wrapper**: Minimal Swift `WKWebView` app (~1.2 MB) that spawns the local read-only Node server on an ephemeral loopback port and shuts it down cleanly when the window closes.

## Quick Start

### Prerequisites

- **Node.js `>= 22.18`** (or Node 24 LTS — uses native TypeScript execution for the zero-dependency local server)
- **Git** available in `PATH`
- **macOS 14+** with Xcode Command Line Tools (`xcode-select --install`) if building `/Applications/RepoPulse.app`

### 1. Clone & Install

```bash
git clone https://github.com/hepy-dev/RepoPulse.git
cd RepoPulse
npm install
```

### 2. Run in Browser (Dev Mode)

By default, RepoPulse scans first-level Git repositories in its parent directory (`..`). Override the target workspace with `REPOPULSE_WORKSPACE`:

```bash
REPOPULSE_WORKSPACE=/path/to/your/workspace npm run dev
```

Or run the built-in static server directly after `npm run build`:

```bash
npm run build
node server/index.ts --workspace /path/to/your/workspace --port 4318
```

### 3. Build & Install Native macOS App (Optional)

```bash
# Uses parent directory as default workspace, or override via REPOPULSE_WORKSPACE
REPOPULSE_WORKSPACE=/path/to/your/workspace npm run build:app
```

This compiles the Vite bundle, generates `AppIcon.icns`, compiles the Swift `WKWebView` binary, applies ad-hoc code signing, and installs `/Applications/RepoPulse.app`. Use `./scripts/build-app.sh --no-install` to build into `native/build/RepoPulse.app` without touching `/Applications`.

## Conventions (Optional & Loose-Coupled)

RepoPulse works out of the box on any folder of plain Git repositories. If your repos also maintain periodic code health audits—for example using the companion read-only Agent Skill **[code-health-check](https://github.com/hepy-dev/code-health-check)**—or root task lists, RepoPulse recognizes them automatically:

- **Checkup commits**: Conventional commits scoped to `(health)` (e.g., `refactor(health): ...`, `chore(health): ...`, `docs(health): ...`, excluding `feat(health)`) or bracketed `[health]` markers are detected as health checkup milestones and reset the cooldown counter.
- **Health ledger (`CODE_HEALTH.md`)**: Root Markdown file containing checkup history entries (date, status, metrics, landed/deferred summary) and an optional exemption list. Custom or evolving formats gracefully fall back to raw Markdown rendering.
- **Project backlog (`TODO.md`)**: Root Markdown file with open tasks and completed records.

## Design Decisions

1. **Thin Swift `WKWebView` Shell (~1.2 MB) + Zero-Dependency Node Server**: Electron ships a full Chromium runtime (~150 MB+) and running a persistent web tab forces manual port/process management. Pairing a ~345-line Swift `WKWebView` wrapper with a pure `node:http` server keeps the full React/Tailwind UI quality while launching in milliseconds on a random `127.0.0.1` port and reclaiming the child process on exit.
2. **Strictly Read-Only Scanning & Zero Database**: Every Git invocation passes `--no-optional-locks` so RepoPulse never contends with IDE or terminal Git operations. Symlinks and restricted cloud-drive paths are skipped, and workspace refreshes hash `.git/HEAD`, `.git/index`, and Markdown mtimes into `ETag / 304` fingerprints—delivering near-instant reloads with zero SQLite or cache files to maintain.
3. **Loose-Coupled Document Parsing with Raw Fallback**: Markdown ledgers evolve over time. Rather than coupling to rigid schemas, `server/doc-parsers.ts` uses tolerant extraction, automatically degrades to raw Markdown view when formatting diverges, and computes checkup recency from Git `(health)` commits even if `CODE_HEALTH.md` is absent.
4. **Out-of-Repo Preference Isolation**: Pinned/hidden repos, cooldown thresholds, and layout density are stored in `~/Library/Application Support/RepoPulse/preferences.json` (overridable via `REPOPULSE_DATA_DIR`), ensuring RepoPulse never writes state into scanned repositories.

## Verification & Scripts

```bash
npm run typecheck                  # Strict TypeScript check (client + server)
npm test                           # Unit & integration tests (temp Git repos, ETag/304, parsers)
npm run build                      # Production Vite frontend build
./scripts/build-app.sh --no-install # Build & sign macOS app bundle locally
```

## Uninstall & Reset

```bash
rm -rf /Applications/RepoPulse.app
# Optional: remove saved preferences (pinned/hidden repos, cooldown threshold)
rm -rf ~/Library/Application\ Support/RepoPulse
```

## License

[MIT](./LICENSE)
