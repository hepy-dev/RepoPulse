import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildHealthCommitsColumnCopy,
  buildRepoHealthCommitsCopy,
} from "../../src/lib/health-commits-copy.ts";

describe("health commits tooltip copy", () => {
  it("explains column left/right metrics and dynamic cooldown threshold", () => {
    const copy = buildHealthCommitsColumnCopy(8);
    assert.equal(copy.heading, "体检后代码提交 / 总提交");
    assert.match(copy.detail, /生产源码/);
    assert.match(copy.footnote, /8 次阈值/);
  });

  it("explains mixed prod and non-prod commits for a due repository", () => {
    const copy = buildRepoHealthCommitsCopy({
      prodCommitsSinceHealth: 11,
      totalCommitsSinceHealth: 16,
      healthState: "due",
      lastHealthDate: "2026-12-10",
      referenceDate: "2026-12-14",
      cooldownThreshold: 8,
    });
    assert.equal(copy.heading, "上次体检（12-10）后共 16 次提交");
    assert.equal(copy.detail, "其中 11 次改动生产源码，5 次仅改文档/样式/配置/测试");
    assert.equal(copy.footnote, "已达提醒阈值（8 次源码提交），建议安排代码体检");
  });

  it("explains zero prod commits with non-prod commits during cooldown", () => {
    const copy = buildRepoHealthCommitsCopy({
      prodCommitsSinceHealth: 0,
      totalCommitsSinceHealth: 3,
      healthState: "cooldown",
      lastHealthDate: "2026-12-12",
      referenceDate: "2026-12-14",
      cooldownThreshold: 5,
    });
    assert.equal(copy.detail, "全部 3 次仅改文档/样式/配置/测试，不计源码变更");
    assert.equal(copy.footnote, "冷却中，距提醒阈值（5 次）还差 5 次源码提交");
  });

  it("explains never-checked stale repositories whose count meets threshold", () => {
    const copy = buildRepoHealthCommitsCopy({
      prodCommitsSinceHealth: 5,
      totalCommitsSinceHealth: 7,
      healthState: "never",
      lastHealthDate: null,
      cooldownThreshold: 5,
    });
    assert.equal(copy.heading, "尚未体检 · 已扫描共 7 次提交");
    assert.equal(copy.detail, "其中 5 次改动生产源码，2 次仅改文档/样式/配置/测试");
    assert.equal(copy.footnote, "超 60 天未活跃，暂不自动催检");
  });

  it("explains streak and zero-commit repositories cleanly", () => {
    const streak = buildRepoHealthCommitsCopy({
      prodCommitsSinceHealth: 0,
      totalCommitsSinceHealth: 0,
      healthState: "streak",
      lastHealthDate: "2026-12-14",
      cooldownThreshold: 5,
    });
    assert.equal(streak.heading, "上次体检（2026-12-14）后共 0 次提交");
    assert.equal(streak.detail, "自上次体检以来暂无新提交");
    assert.equal(streak.footnote, "近期连续体检中，暂不重复提醒");
  });
});
