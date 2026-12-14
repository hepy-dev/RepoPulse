import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCodeHealthMarkdown, parseTodoMarkdown } from "../doc-parsers.ts";

describe("doc-parsers (loose-coupled lenient parsing)", () => {
  it("parses standard CODE_HEALTH.md format including real-world wording variations", () => {
    const sample = `# 代码体检台账

## 已豁免 / 暂不动清单
- \`engine/clients.py\`（~1,283L）：存量多工坊客户端，当前运行稳定
- \`src/components/shell.tsx\`（~1,029L）：工作台主壳

## 历次记录
- **2026-12-10** | \`增量健康\` | 业务 65,191 行 · 测试／业务 43.2% · ≥500 行文件 24 个 | 落地：拆分大模块并补齐边界测试 | 延后：无（已登记豁免）。
- **2026-11-23** | \`整体稳但有局部积重\` | 业务 53,888 行 · 测试／业务 46.0% | 落地：修复轮询锁错误 | 延后：无。
`;

    const parsed = parseCodeHealthMarkdown(sample, "2026-12-10T14:51:00.000Z");
    assert.equal(parsed.exists, true);
    assert.equal(parsed.parseDegraded, false);
    assert.equal(parsed.exemptions.length, 2);
    assert.equal(parsed.entries.length, 2);
    assert.equal(parsed.latest?.date, "2026-12-10");
    assert.equal(parsed.latest?.statusLabel, "增量健康");
    assert.equal(parsed.latest?.statusTone, "incremental");
    assert.match(parsed.latest?.metricsSummary ?? "", /65,191/);
    assert.match(parsed.latest?.landed ?? "", /拆分大模块/);
    assert.equal(parsed.entries[1].statusTone, "warning");
  });

  it("degrades gracefully when CODE_HEALTH.md uses custom or future free-form format", () => {
    const custom = `# Health Notes
- 2026-12-01 整体健康，删掉了两个旧脚本
`;
    const parsed = parseCodeHealthMarkdown(custom);
    assert.equal(parsed.exists, true);
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.latest?.date, "2026-12-01");
    assert.equal(parsed.latest?.statusLabel, "整体健康");

    const completelyDifferent = `# Custom Checklist\nJust some unstructured notes without bullets or dates.`;
    const degraded = parseCodeHealthMarkdown(completelyDifferent);
    assert.equal(degraded.exists, true);
    assert.equal(degraded.parseDegraded, true);
    assert.equal(degraded.rawMarkdown, completelyDifferent);
  });

  it("parses TODO.md with both H3 subsections and plain bullet lists", () => {
    const h3Sample = `# Anime Remix Studio 待办

更新：2026-12-10。

## 待办

### 1. 视频超分对比
- 待选图实测

### 2. 增量扫描 — 暂缓
- 当前速度够用

## 完成记录

### 2026-12-09：超分模型定案
- 实测通过
`;
    const parsedH3 = parseTodoMarkdown(h3Sample);
    assert.equal(parsedH3.exists, true);
    assert.equal(parsedH3.updatedDate, "2026-12-10");
    assert.equal(parsedH3.openCount, 2);
    assert.equal(parsedH3.completedCount, 1);
    assert.equal(parsedH3.openItems[0].title, "1. 视频超分对比");

    const bulletSample = `# Simple TODO
更新：2026-12-11

## 待办
- 补齐搜索快捷键
- [ ] 优化暗黑模式对比度

## 完成记录
- 2026-12-10 初始化仓库
`;
    const parsedBullets = parseTodoMarkdown(bulletSample);
    assert.equal(parsedBullets.openCount, 2);
    assert.equal(parsedBullets.completedCount, 1);
    assert.equal(parsedBullets.openItems[1].title, "优化暗黑模式对比度");

    // Empty recognized sections are valid cleared ledgers, not degraded prose
    const emptyTemplate = `# Agent Accounts 待办\n更新：2026-12-07。\n\n## 待办\n\n## 完成记录\n`;
    const parsedEmpty = parseTodoMarkdown(emptyTemplate);
    assert.equal(parsedEmpty.exists, true);
    assert.equal(parsedEmpty.openCount, 0);
    assert.equal(parsedEmpty.completedCount, 0);
    assert.equal(parsedEmpty.parseDegraded, false);

    // Free-form markdown without recognized headings degrades cleanly to raw view
    const freeForm = `# Notes\nRemember to check deployment config before Friday.\n`;
    assert.equal(parseTodoMarkdown(freeForm).parseDegraded, true);

    // Non-list prose inside a recognized section also degrades cleanly instead of dropping content
    const proseInSection = `# Notes\n\n## 待办\nJust a paragraph without bullet markers.\n`;
    assert.equal(parseTodoMarkdown(proseInSection).parseDegraded, true);
  });
});
