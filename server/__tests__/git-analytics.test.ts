import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRepoHeatmap,
  buildSparkline8w,
  commitChangeScale,
  evaluateHealthState,
  isHealthCommit,
  isProdCodePath,
  parseGitLogNumstat,
} from "../../src/lib/git-analytics.ts";

describe("git-analytics", () => {
  it("detects (health) and [health] checkup commits while excluding feat(health)", () => {
    assert.equal(isHealthCommit("refactor(health): split oversized shell"), true);
    assert.equal(isHealthCommit("docs(health): 记录代码体检（整体健康）"), true);
    assert.equal(isHealthCommit("chore(health)!: clean dead files"), true);
    assert.equal(isHealthCommit("[health] 补齐单测并存档"), true);
    assert.equal(isHealthCommit("【health】记录增量健康"), true);
    assert.equal(isHealthCommit("(health): record snapshot"), true);
    // feat(health) is intentionally excluded to avoid false positives on feature work
    assert.equal(isHealthCommit("feat(health): add health check dashboard"), false);
    assert.equal(isHealthCommit("feat(studio): normal feature"), false);
  });

  it("distinguishes production logic code from tests, styles, docs, and lockfiles", () => {
    assert.equal(isProdCodePath("src/lib/router.ts"), true);
    assert.equal(isProdCodePath("server/index.ts"), true);
    assert.equal(isProdCodePath("engine/worker.py"), true);
    assert.equal(isProdCodePath("README.md"), false);
    assert.equal(isProdCodePath("CODE_HEALTH.md"), false);
    assert.equal(isProdCodePath("src/styles/tokens.css"), false);
    assert.equal(isProdCodePath("src/lib/__tests__/router.test.ts"), false);
    assert.equal(isProdCodePath("package-lock.json"), false);
    assert.equal(isProdCodePath("data/output.ts"), false);
    assert.equal(isProdCodePath("node_modules/pkg/index.js"), false);
  });

  it("parses git numstat logs, detects health markers, and infers modules automatically", () => {
    const raw = [
      "\x1eaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\x1faaaaaaa\x1f2026-12-12T10:00:00+08:00\x1ffeat(api): add overview endpoint\x1fbody text\x1d",
      "42\t5\tserver/router.ts",
      "12\t0\tserver/__tests__/api.test.ts",
      "\x1ebbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\x1fbbbbbbb\x1f2026-12-10T18:30:00+08:00\x1fdocs(health): 记录代码体检（增量健康）\x1f\x1d",
      "5\t1\tCODE_HEALTH.md",
      "\x1ecccccccccccccccccccccccccccccccccccccccc\x1fccccccc\x1f2026-12-09T09:15:00+08:00\x1ffix: adjust heatmap cell alignment\x1f\x1d",
      "10\t4\tsrc/components/heatmap.tsx",
    ].join("\n");

    const commits = parseGitLogNumstat(raw);
    assert.equal(commits.length, 3);
    assert.equal(commits[0].kind, "feat");
    assert.equal(commits[0].module, "api");
    assert.equal(commits[0].hasProdCode, true);
    assert.equal(commits[0].isHealth, false);
    assert.equal(commits[0].additions, 54);
    assert.equal(commits[0].deletions, 5);

    assert.equal(commits[1].isHealth, true);
    assert.equal(commits[1].module, "代码体检");
    assert.equal(commits[1].hasProdCode, false);

    assert.equal(commits[2].kind, "fix");
    assert.equal(commits[2].module, "src/components");
    assert.equal(commits[2].hasProdCode, true);
  });

  it("evaluates health state accurately across cooldown, due, streak, quiet, and never", () => {
    assert.equal(
      evaluateHealthState({
        hasHealthRecord: true,
        prodCommitsSinceHealth: 0,
        tailHealthStreak: 2,
        latestCommitDate: "2026-12-12",
        referenceDate: "2026-12-13",
        cooldownThreshold: 5,
      }),
      "streak",
    );

    assert.equal(
      evaluateHealthState({
        hasHealthRecord: true,
        prodCommitsSinceHealth: 5,
        tailHealthStreak: 0,
        latestCommitDate: "2026-12-12",
        referenceDate: "2026-12-13",
        cooldownThreshold: 5,
      }),
      "due",
    );

    assert.equal(
      evaluateHealthState({
        hasHealthRecord: true,
        prodCommitsSinceHealth: 2,
        tailHealthStreak: 0,
        latestCommitDate: "2026-12-10",
        referenceDate: "2026-12-13",
        cooldownThreshold: 5,
      }),
      "cooldown",
    );

    assert.equal(
      evaluateHealthState({
        hasHealthRecord: true,
        prodCommitsSinceHealth: 1,
        tailHealthStreak: 0,
        latestCommitDate: "2026-10-01",
        referenceDate: "2026-12-13",
        cooldownThreshold: 5,
      }),
      "quiet",
    );

    // Never checked but active recently with >= threshold business commits -> due
    assert.equal(
      evaluateHealthState({
        hasHealthRecord: false,
        prodCommitsSinceHealth: 8,
        tailHealthStreak: 0,
        latestCommitDate: "2026-12-11",
        referenceDate: "2026-12-13",
        cooldownThreshold: 5,
      }),
      "due",
    );

    // Never checked and dormant (> 60 days) -> never (avoid nagging archived repos)
    assert.equal(
      evaluateHealthState({
        hasHealthRecord: false,
        prodCommitsSinceHealth: 12,
        tailHealthStreak: 0,
        latestCommitDate: "2026-06-01",
        referenceDate: "2026-12-13",
        cooldownThreshold: 5,
      }),
      "never",
    );
  });

  it("builds heatmap with health milestone flags and 8-week sparkline", () => {
    const raw = [
      "\x1e1111111111111111111111111111111111111111\x1f1111111\x1f2026-12-13T10:00:00+08:00\x1frefactor(health): checkpoint\x1f\x1d",
      "2\t1\tCODE_HEALTH.md",
      "\x1e2222222222222222222222222222222222222222\x1f2222222\x1f2026-12-05T10:00:00+08:00\x1ffeat: init\x1f\x1d",
      "10\t0\tsrc/app.ts",
    ].join("\n");
    const commits = parseGitLogNumstat(raw);

    const heatmap = buildRepoHeatmap(commits, "2026-12-13", 16);
    assert.equal(heatmap.weeks.length, 16);
    assert.equal(heatmap.activeDays, 2);
    const todayCell = heatmap.weeks.flat().find((cell) => cell.date === "2026-12-13");
    assert.equal(todayCell?.hasHealthCheck, true);

    const spark = buildSparkline8w(commits, "2026-12-13");
    assert.equal(spark.length, 8);
    assert.equal(spark[7], 1);
    assert.equal(spark[6], 1);

    const scale = commitChangeScale(200, 100);
    assert.equal(scale.length, 5);
    assert.ok(scale.includes("add"));
    assert.ok(scale.includes("del"));
  });
});
