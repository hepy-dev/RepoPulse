import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  clearRepoCache,
  ICLOUD_FORBIDDEN,
  isUnderForbiddenPath,
  loadCachedRepoRecord,
} from "../git-reader.ts";
import { DEFAULT_PREFERENCES } from "../preferences.ts";
import {
  discoverWorkspaceRepos,
  resolveAndReadRepoDetail,
  scanWorkspaceOverview,
} from "../workspace-scanner.ts";

function runGit(cwd: string, args: string[], env?: Record<string, string>) {
  execFileSync("git", args, {
    cwd,
    stdio: "pipe",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Tester",
      GIT_AUTHOR_EMAIL: "tester@local.test",
      GIT_COMMITTER_NAME: "Tester",
      GIT_COMMITTER_EMAIL: "tester@local.test",
      ...env,
    },
  });
}

function commitAt(cwd: string, isoDate: string, subject: string) {
  runGit(cwd, ["add", "-A"]);
  runGit(cwd, ["commit", "-m", subject], {
    GIT_AUTHOR_DATE: isoDate,
    GIT_COMMITTER_DATE: isoDate,
  });
}

describe("workspace-scanner (real temporary git repos)", () => {
  let tmpRoot = "";

  before(async () => {
    clearRepoCache();
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "repopulse-ws-"));

    // Repo A: has health check, then 6 business commits -> "due"
    const repoA = path.join(tmpRoot, "alpha-app");
    await mkdir(path.join(repoA, "src"), { recursive: true });
    runGit(repoA, ["init", "-b", "main"]);
    await writeFile(
      path.join(repoA, "CODE_HEALTH.md"),
      `# 代码体检台账\n\n## 历次记录\n- **2026-12-01** | \`整体健康\` | 业务 1,200 行 · 静检通过 | 落地：清理死代码 | 延后：无\n`,
    );
    await writeFile(path.join(repoA, "src/index.ts"), "export const v = 0;\n");
    commitAt(repoA, "2026-12-01T10:00:00+08:00", "docs(health): 记录代码体检（整体健康）");

    for (let i = 1; i <= 6; i += 1) {
      await writeFile(path.join(repoA, "src/index.ts"), `export const v = ${i};\n`);
      commitAt(repoA, `2026-12-0${i + 1}T10:00:00+08:00`, `feat(core): iteration ${i}`);
    }
    await writeFile(
      path.join(repoA, "TODO.md"),
      `# alpha-app 待办\n更新：2026-12-10。\n\n## 待办\n- 补齐日志压缩\n- 优化启动耗时\n\n## 完成记录\n- 2026-12-01 初版完成\n`,
    );
    // Leave an uncommitted file to verify dirty detection
    await writeFile(path.join(repoA, "src/draft.ts"), "export const draft = true;\n");

    // Repo B: recently checked with only 1 prod commit -> "cooldown"
    const repoB = path.join(tmpRoot, "beta-tool");
    await mkdir(path.join(repoB, "src"), { recursive: true });
    runGit(repoB, ["init", "-b", "main"]);
    await writeFile(path.join(repoB, "src/main.ts"), "console.log(1);\n");
    commitAt(repoB, "2026-12-09T11:00:00+08:00", "feat: initial commit");
    await writeFile(
      path.join(repoB, "CODE_HEALTH.md"),
      `# 代码体检台账\n\n## 历次记录\n- **2026-12-10** | \`增量健康\` | 业务 400 行 · 静检通过 | 落地：无 | 延后：无\n`,
    );
    commitAt(repoB, "2026-12-10T12:00:00+08:00", "docs(health): 记录代码体检（增量健康）");
    await writeFile(path.join(repoB, "src/main.ts"), "console.log(2);\n");
    commitAt(repoB, "2026-12-12T12:00:00+08:00", "fix(cli): tweak log output");

    // Non-git folder and symlinked repo should both be ignored
    await mkdir(path.join(tmpRoot, "plain-notes"), { recursive: true });
    await symlink(repoB, path.join(tmpRoot, "symlinked-beta"));
  });

  after(async () => {
    clearRepoCache();
    if (tmpRoot) await rm(tmpRoot, { recursive: true, force: true });
  });

  it("discovers only real 1st-level git repos and skips symlinks and plain dirs", async () => {
    const repos = await discoverWorkspaceRepos(tmpRoot);
    assert.deepEqual(
      repos.map((r) => r.name),
      ["alpha-app", "beta-tool"],
    );
  });

  it("computes overview metrics, due status, dirty status, and workspace heatmap", async () => {
    const { snapshot, etag } = await scanWorkspaceOverview({
      workspaceRoot: tmpRoot,
      preferences: DEFAULT_PREFERENCES,
      todayKey: "2026-12-13",
    });

    assert.ok(etag.startsWith('"rp-overview-'));
    assert.equal(snapshot.stats.totalRepos, 2);
    assert.equal(snapshot.stats.dueRepos, 1);

    const alpha = snapshot.repos.find((r) => r.id === "alpha-app");
    const beta = snapshot.repos.find((r) => r.id === "beta-tool");
    assert.ok(alpha && beta);

    assert.equal(alpha.healthState, "due");
    assert.equal(alpha.prodCommitsSinceHealth, 6);
    assert.equal(alpha.dirty, true);
    assert.equal(alpha.todoOpenCount, 2);
    assert.equal(alpha.lastHealthLabel, "整体健康");

    assert.equal(beta.healthState, "cooldown");
    assert.equal(beta.prodCommitsSinceHealth, 1);
    assert.equal(beta.dirty, false);
    assert.equal(beta.lastHealthLabel, "增量健康");

    // Due repo should sort ahead of cooldown repo by default attention score
    assert.equal(snapshot.repos[0].id, "alpha-app");

    // Detail lookup blocks path traversal and returns complete ledgers for valid id
    const blocked = await resolveAndReadRepoDetail({
      workspaceRoot: tmpRoot,
      repoId: "../etc",
      preferences: DEFAULT_PREFERENCES,
    });
    assert.equal(blocked, null);

    const detail = await resolveAndReadRepoDetail({
      workspaceRoot: tmpRoot,
      repoId: "alpha-app",
      preferences: DEFAULT_PREFERENCES,
      todayKey: "2026-12-13",
    });
    assert.ok(detail);
    assert.equal(detail.detail.commits.length, 7);
    assert.equal(detail.detail.healthLedger.entries.length, 1);
    assert.equal(detail.detail.todoLedger.openCount, 2);
  });

  it("enforces iCloud forbidden path guard, skips symlink .git, and reads unborn & worktree repos", async () => {
    // Pure path check for iCloud Drive isolation (never touches the real directory)
    assert.equal(isUnderForbiddenPath(ICLOUD_FORBIDDEN), true);
    assert.equal(isUnderForbiddenPath(path.join(ICLOUD_FORBIDDEN, "nested-repo")), true);
    assert.equal(isUnderForbiddenPath(`${ICLOUD_FORBIDDEN}-backup`), false);
    assert.equal(isUnderForbiddenPath(tmpRoot), false);

    const edgeWs = await mkdtemp(path.join(os.tmpdir(), "repopulse-edge-"));
    try {
      // 1. Base repo + real git worktree (.git file pointer + commondir)
      const baseRepo = path.join(edgeWs, "base-repo");
      await mkdir(path.join(baseRepo, "src"), { recursive: true });
      runGit(baseRepo, ["init", "-b", "main"]);
      await writeFile(path.join(baseRepo, "src/index.ts"), "export const base = 1;\n");
      commitAt(baseRepo, "2026-12-10T10:00:00+08:00", "feat(core): initial commit");

      const worktreeRepo = path.join(edgeWs, "feature-wt");
      runGit(baseRepo, ["worktree", "add", worktreeRepo, "-b", "feat-wt"]);

      // 2. Unborn repo (0 commits, dirty working tree)
      const unbornRepo = path.join(edgeWs, "unborn-repo");
      await mkdir(unbornRepo, { recursive: true });
      runGit(unbornRepo, ["init", "-b", "main"]);
      await writeFile(path.join(unbornRepo, "draft.ts"), "export const wip = true;\n");

      // 3. Repo with symlinked .git must be skipped on discovery and rejected on direct read
      const symlinkGitRepo = path.join(edgeWs, "symlink-git-repo");
      await mkdir(symlinkGitRepo, { recursive: true });
      await symlink(path.join(baseRepo, ".git"), path.join(symlinkGitRepo, ".git"));

      const discovered = await discoverWorkspaceRepos(edgeWs);
      assert.deepEqual(
        discovered.map((r) => r.name),
        ["base-repo", "feature-wt", "unborn-repo"],
      );

      await assert.rejects(
        () => loadCachedRepoRecord(symlinkGitRepo),
        /符号链接/,
      );

      const { snapshot } = await scanWorkspaceOverview({
        workspaceRoot: edgeWs,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      const wtSummary = snapshot.repos.find((r) => r.id === "feature-wt");
      const unbornSummary = snapshot.repos.find((r) => r.id === "unborn-repo");
      assert.ok(wtSummary && unbornSummary);

      assert.equal(wtSummary.branch, "feat-wt");
      assert.equal(wtSummary.totalCommits, 1);

      assert.equal(unbornSummary.branch, "main");
      assert.equal(unbornSummary.totalCommits, 0);
      assert.equal(unbornSummary.dirty, true);
      assert.equal(unbornSummary.dirtyCount, 1);
      assert.equal(unbornSummary.healthState, "never");
    } finally {
      await rm(edgeWs, { recursive: true, force: true });
    }
  });
});
