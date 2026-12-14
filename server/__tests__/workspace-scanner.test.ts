import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  buildRemoteStatus,
  clearRepoCache,
  ICLOUD_FORBIDDEN,
  isUnderForbiddenPath,
  loadCachedRepoRecord,
  parseGitStatusPorcelainV2,
} from "../git-reader.ts";
import { DEFAULT_PREFERENCES } from "../preferences.ts";
import {
  discoverAllRepos,
  discoverWorkspaceRepos,
  ExtraRepoValidationError,
  resolveAndReadRepoDetail,
  scanWorkspaceOverview,
  scanWorkspaceTodos,
  validateExtraRepoCandidate,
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
      assert.equal(unbornSummary.remote.state, "no-remote");
    } finally {
      await rm(edgeWs, { recursive: true, force: true });
    }
  });

  it("parses porcelain v2 remote tracking status and invalidates cache after push/fetch", async () => {
    // Pure parser checks
    const divergedParsed = parseGitStatusPorcelainV2(
      [
        "# branch.oid 0123456789abcdef0123456789abcdef01234567",
        "# branch.head main",
        "# branch.upstream origin/main",
        "# branch.ab +2 -3",
        "1 .M N... 100644 100644 100644 a b src/app.ts",
        "? src/untracked.ts",
      ].join("\n"),
    );
    assert.equal(divergedParsed.dirtyCount, 2);
    assert.equal(divergedParsed.upstream, "origin/main");
    assert.equal(divergedParsed.ahead, 2);
    assert.equal(divergedParsed.behind, 3);
    assert.equal(
      buildRemoteStatus({
        status: divergedParsed,
        remotes: ["origin"],
        unborn: false,
        lastFetchAt: "2026-12-13T08:00:00.000Z",
      }).state,
      "diverged",
    );

    const goneParsed = parseGitStatusPorcelainV2(
      [
        "# branch.oid 0123456789abcdef0123456789abcdef01234567",
        "# branch.head feat/old",
        "# branch.upstream origin/feat/old",
      ].join("\n"),
    );
    assert.equal(
      buildRemoteStatus({
        status: goneParsed,
        remotes: ["origin"],
        unborn: false,
        lastFetchAt: null,
      }).state,
      "gone",
    );

    // Real temporary bare remote + workspace repos
    const remoteRoot = await mkdtemp(path.join(os.tmpdir(), "repopulse-remote-"));
    const bareDir = path.join(remoteRoot, "origin.git");
    const wsDir = path.join(remoteRoot, "workspace");
    const peerDir = path.join(remoteRoot, "peer-clone");
    await mkdir(bareDir, { recursive: true });
    await mkdir(wsDir, { recursive: true });

    try {
      runGit(bareDir, ["init", "--bare", "-b", "main"]);

      // Seed repo and push initial commit to bare remote
      const repoSynced = path.join(wsDir, "repo-tracked");
      runGit(wsDir, ["clone", bareDir, repoSynced]);
      await mkdir(path.join(repoSynced, "src"), { recursive: true });
      await writeFile(path.join(repoSynced, "src/index.ts"), "export const v = 1;\n");
      commitAt(repoSynced, "2026-12-10T10:00:00+08:00", "feat: initial");
      runGit(repoSynced, ["push", "-u", "origin", "main"]);

      // 1) Synced state
      const scan1 = await scanWorkspaceOverview({
        workspaceRoot: wsDir,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      const r1 = scan1.snapshot.repos[0];
      assert.equal(r1.remote.state, "synced");
      assert.equal(r1.remote.upstream, "origin/main");
      assert.equal(r1.remote.ahead, 0);
      assert.equal(r1.remote.behind, 0);
      assert.equal(scan1.snapshot.stats.aheadRepos, 0);
      assert.equal(scan1.snapshot.stats.behindRepos, 0);

      // 2) Local commit -> ahead 1
      await writeFile(path.join(repoSynced, "src/index.ts"), "export const v = 2;\n");
      commitAt(repoSynced, "2026-12-11T10:00:00+08:00", "feat: local unpushed");
      const scan2 = await scanWorkspaceOverview({
        workspaceRoot: wsDir,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      const r2 = scan2.snapshot.repos[0];
      assert.equal(r2.remote.state, "ahead");
      assert.equal(r2.remote.ahead, 1);
      assert.equal(r2.remote.behind, 0);
      assert.equal(scan2.snapshot.stats.aheadRepos, 1);

      // 3) Push without changing HEAD/index -> fingerprint must invalidate cache back to synced
      runGit(repoSynced, ["push"]);
      const scan3 = await scanWorkspaceOverview({
        workspaceRoot: wsDir,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.notEqual(scan3.etag, scan2.etag);
      assert.equal(scan3.snapshot.repos[0].remote.state, "synced");
      assert.equal(scan3.snapshot.repos[0].remote.ahead, 0);

      // 4) Peer pushes 2 commits, local runs fetch (HEAD/index unchanged) -> cache invalidates to behind 2
      runGit(remoteRoot, ["clone", bareDir, peerDir]);
      await writeFile(path.join(peerDir, "src/peer.ts"), "export const p = 1;\n");
      commitAt(peerDir, "2026-12-12T10:00:00+08:00", "feat: peer 1");
      await writeFile(path.join(peerDir, "src/peer.ts"), "export const p = 2;\n");
      commitAt(peerDir, "2026-12-12T11:00:00+08:00", "feat: peer 2");
      runGit(peerDir, ["push"]);

      runGit(repoSynced, ["fetch"]);
      const scan4 = await scanWorkspaceOverview({
        workspaceRoot: wsDir,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.notEqual(scan4.etag, scan3.etag);
      assert.equal(scan4.snapshot.repos[0].remote.state, "behind");
      assert.equal(scan4.snapshot.repos[0].remote.behind, 2);
      assert.ok(scan4.snapshot.repos[0].remote.lastFetchAt);
      assert.equal(scan4.snapshot.stats.behindRepos, 1);

      // 5) Local commit while behind -> diverged +1 -2
      await writeFile(path.join(repoSynced, "src/local.ts"), "export const l = 1;\n");
      commitAt(repoSynced, "2026-12-12T12:00:00+08:00", "feat: diverge locally");
      const scan5 = await scanWorkspaceOverview({
        workspaceRoot: wsDir,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.equal(scan5.snapshot.repos[0].remote.state, "diverged");
      assert.equal(scan5.snapshot.repos[0].remote.ahead, 1);
      assert.equal(scan5.snapshot.repos[0].remote.behind, 2);
      assert.equal(scan5.snapshot.stats.aheadRepos, 1);
      assert.equal(scan5.snapshot.stats.behindRepos, 1);

      // 6) Branch without upstream (has remote) -> no-upstream
      runGit(repoSynced, ["checkout", "-b", "feat/local-only"]);
      const scan6 = await scanWorkspaceOverview({
        workspaceRoot: wsDir,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.equal(scan6.snapshot.repos[0].remote.state, "no-upstream");
      assert.equal(scan6.snapshot.repos[0].remote.hasRemote, true);
      assert.deepEqual(scan6.snapshot.repos[0].remote.remotes, ["origin"]);

      // 7) Push branch, delete on remote, fetch --prune -> gone
      runGit(repoSynced, ["push", "-u", "origin", "feat/local-only"]);
      runGit(bareDir, ["branch", "-D", "feat/local-only"]);
      runGit(repoSynced, ["fetch", "--prune"]);
      const scan7 = await scanWorkspaceOverview({
        workspaceRoot: wsDir,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.equal(scan7.snapshot.repos[0].remote.state, "gone");
      assert.equal(scan7.snapshot.repos[0].remote.upstream, "origin/feat/local-only");
    } finally {
      await rm(remoteRoot, { recursive: true, force: true });
    }
  });

  it("resets cooldown when local untracked CODE_HEALTH.md records a date newer than last (health) commit", async () => {
    const localWs = await mkdtemp(path.join(os.tmpdir(), "repopulse-ledger-anchor-"));
    try {
      const repoDir = path.join(localWs, "public-oss");
      await mkdir(path.join(repoDir, "src"), { recursive: true });
      runGit(repoDir, ["init", "-b", "main"]);
      await writeFile(path.join(repoDir, ".git/info/exclude"), "/CODE_HEALTH.md\n");

      // Initial health commit + local excluded ledger on 2026-12-01
      await writeFile(path.join(repoDir, "src/core.ts"), "export const n = 0;\n");
      commitAt(repoDir, "2026-12-01T10:00:00+08:00", "fix(health): initial hardening");
      await writeFile(
        path.join(repoDir, "CODE_HEALTH.md"),
        `# 代码体检台账\n\n## 历次记录\n- **2026-12-01** | \`整体健康\` | 业务 100L | 落地：初检 | 延后：无\n`,
      );

      // 6 prod commits -> due
      for (let i = 1; i <= 6; i += 1) {
        await writeFile(path.join(repoDir, "src/core.ts"), `export const n = ${i};\n`);
        commitAt(repoDir, `2026-12-0${i + 1}T10:00:00+08:00`, `feat: step ${i}`);
      }

      const beforeArchive = await scanWorkspaceOverview({
        workspaceRoot: localWs,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.equal(beforeArchive.snapshot.repos[0].healthState, "due");
      assert.equal(beforeArchive.snapshot.repos[0].prodCommitsSinceHealth, 6);

      // Archive healthy checkup locally on 2026-12-08 without creating an empty commit
      await writeFile(
        path.join(repoDir, "CODE_HEALTH.md"),
        `# 代码体检台账\n\n## 历次记录\n- **2026-12-08** | \`整体健康\` | 业务 120L | 落地：无（仅本地存档） | 延后：无\n- **2026-12-01** | \`整体健康\` | 业务 100L | 落地：初检 | 延后：无\n`,
      );

      const afterArchive = await scanWorkspaceOverview({
        workspaceRoot: localWs,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.notEqual(afterArchive.etag, beforeArchive.etag);
      assert.equal(afterArchive.snapshot.repos[0].lastHealthDate, "2026-12-08");
      assert.equal(afterArchive.snapshot.repos[0].prodCommitsSinceHealth, 0);
      assert.equal(afterArchive.snapshot.repos[0].totalCommitsSinceHealth, 0);
      assert.equal(afterArchive.snapshot.repos[0].healthState, "cooldown");
      assert.equal(afterArchive.snapshot.repos[0].dirty, false);

      // Subsequent commit after 2026-12-08 starts counting fresh from 1
      await writeFile(path.join(repoDir, "src/core.ts"), "export const n = 7;\n");
      commitAt(repoDir, "2026-12-10T10:00:00+08:00", "feat: step 7");
      const afterNextCommit = await scanWorkspaceOverview({
        workspaceRoot: localWs,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.equal(afterNextCommit.snapshot.repos[0].prodCommitsSinceHealth, 1);
      assert.equal(afterNextCommit.snapshot.repos[0].totalCommitsSinceHealth, 1);
      assert.equal(afterNextCommit.snapshot.repos[0].healthState, "cooldown");
    } finally {
      await rm(localWs, { recursive: true, force: true });
    }
  });

  it("scans manually added external repos individually without scanning siblings and degrades cleanly when missing", async () => {
    const extParent = await mkdtemp(path.join(os.tmpdir(), "repopulse-ext-parent-"));
    try {
      // Target external repo + untouched sibling repo under the same parent directory
      const targetRepo = path.join(extParent, "solo-external");
      const siblingRepo = path.join(extParent, "ignored-sibling");
      const plainDir = path.join(extParent, "not-a-repo");
      const symlinkDir = path.join(extParent, "linked-external");
      const clashRepo = path.join(extParent, "alpha-app");

      await mkdir(path.join(targetRepo, "src"), { recursive: true });
      runGit(targetRepo, ["init", "-b", "main"]);
      await writeFile(path.join(targetRepo, "src/main.ts"), "export const solo = 1;\n");
      commitAt(targetRepo, "2026-12-11T10:00:00+08:00", "feat(core): solo init");

      await mkdir(path.join(siblingRepo, "src"), { recursive: true });
      runGit(siblingRepo, ["init", "-b", "main"]);
      await writeFile(path.join(siblingRepo, "src/index.ts"), "export const sib = 1;\n");
      commitAt(siblingRepo, "2026-12-11T10:00:00+08:00", "feat: sibling init");

      await mkdir(plainDir, { recursive: true });
      await symlink(targetRepo, symlinkDir);

      await mkdir(clashRepo, { recursive: true });
      runGit(clashRepo, ["init", "-b", "main"]);

      // Validation checks
      await assert.rejects(
        () =>
          validateExtraRepoCandidate({
            workspaceRoot: tmpRoot,
            existingExtraRepos: [],
            rawPath: "relative/path",
          }),
        (err: unknown) => err instanceof ExtraRepoValidationError && err.status === 400,
      );
      await assert.rejects(
        () =>
          validateExtraRepoCandidate({
            workspaceRoot: tmpRoot,
            existingExtraRepos: [],
            rawPath: path.join(ICLOUD_FORBIDDEN, "secret-repo"),
          }),
        (err: unknown) => err instanceof ExtraRepoValidationError && err.status === 400,
      );
      await assert.rejects(
        () =>
          validateExtraRepoCandidate({
            workspaceRoot: tmpRoot,
            existingExtraRepos: [],
            rawPath: plainDir,
          }),
        (err: unknown) => err instanceof ExtraRepoValidationError && err.status === 400,
      );
      await assert.rejects(
        () =>
          validateExtraRepoCandidate({
            workspaceRoot: tmpRoot,
            existingExtraRepos: [],
            rawPath: symlinkDir,
          }),
        (err: unknown) => err instanceof ExtraRepoValidationError && err.status === 400,
      );
      await assert.rejects(
        () =>
          validateExtraRepoCandidate({
            workspaceRoot: tmpRoot,
            existingExtraRepos: [],
            rawPath: path.join(tmpRoot, "alpha-app"),
          }),
        (err: unknown) => err instanceof ExtraRepoValidationError && err.status === 409,
      );
      await assert.rejects(
        () =>
          validateExtraRepoCandidate({
            workspaceRoot: tmpRoot,
            existingExtraRepos: [],
            rawPath: clashRepo,
          }),
        (err: unknown) => err instanceof ExtraRepoValidationError && err.status === 409,
      );

      // Quoted absolute path should normalize cleanly
      const validated = await validateExtraRepoCandidate({
        workspaceRoot: tmpRoot,
        existingExtraRepos: [],
        rawPath: `"${targetRepo}"`,
      });
      assert.equal(validated.id, "solo-external");
      assert.equal(validated.source, "manual");

      // Duplicate extra repo rejected
      await assert.rejects(
        () =>
          validateExtraRepoCandidate({
            workspaceRoot: tmpRoot,
            existingExtraRepos: [validated.path],
            rawPath: targetRepo,
          }),
        (err: unknown) => err instanceof ExtraRepoValidationError && err.status === 409,
      );

      // Only the specified external repo is included; sibling is NOT scanned
      const allDiscovered = await discoverAllRepos(tmpRoot, [validated.path, clashRepo]);
      assert.deepEqual(
        allDiscovered.map((r) => `${r.source}:${r.id}`),
        ["workspace:alpha-app", "workspace:beta-tool", "manual:solo-external"],
      );

      const prefsWithExtra = {
        ...DEFAULT_PREFERENCES,
        extraRepos: [validated.path],
      };
      const { snapshot } = await scanWorkspaceOverview({
        workspaceRoot: tmpRoot,
        preferences: prefsWithExtra,
        todayKey: "2026-12-13",
      });
      assert.equal(snapshot.stats.totalRepos, 3);
      const extItem = snapshot.repos.find((r) => r.id === "solo-external");
      assert.ok(extItem);
      assert.equal(extItem.source, "manual");
      assert.equal(extItem.totalCommits, 1);
      assert.equal(extItem.readError, null);
      assert.equal(
        snapshot.repos.find((r) => r.id === "ignored-sibling"),
        undefined,
      );

      const extDetail = await resolveAndReadRepoDetail({
        workspaceRoot: tmpRoot,
        repoId: "solo-external",
        preferences: prefsWithExtra,
        todayKey: "2026-12-13",
      });
      assert.ok(extDetail);
      assert.equal(extDetail.detail.summary.source, "manual");
      assert.equal(extDetail.detail.commits.length, 1);

      // Delete the external directory to verify graceful degradation on overview & detail
      await rm(targetRepo, { recursive: true, force: true });
      const afterDelete = await scanWorkspaceOverview({
        workspaceRoot: tmpRoot,
        preferences: prefsWithExtra,
        todayKey: "2026-12-13",
      });
      const missingItem = afterDelete.snapshot.repos.find((r) => r.id === "solo-external");
      assert.ok(missingItem);
      assert.equal(missingItem.source, "manual");
      assert.ok(missingItem.readError);

      const missingDetail = await resolveAndReadRepoDetail({
        workspaceRoot: tmpRoot,
        repoId: "solo-external",
        preferences: prefsWithExtra,
        todayKey: "2026-12-13",
      });
      assert.ok(missingDetail);
      assert.ok(missingDetail.detail.summary.readError);
      assert.equal(missingDetail.detail.commits.length, 0);
    } finally {
      await rm(extParent, { recursive: true, force: true });
    }
  });

  it("aggregates workspace TODO.md ledgers with sorting, hidden filtering, and cache invalidation", async () => {
    const betaTodoPath = path.join(tmpRoot, "beta-tool", "TODO.md");
    try {
      const first = await scanWorkspaceTodos({
        workspaceRoot: tmpRoot,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.ok(first.etag.startsWith('"rp-todos-'));
      assert.equal(first.snapshot.stats.visibleRepos, 2);
      assert.equal(first.snapshot.stats.reposWithLedger, 1);
      assert.equal(first.snapshot.stats.reposWithOpenTodos, 1);
      assert.equal(first.snapshot.stats.totalOpenTodos, 2);
      assert.equal(first.snapshot.stats.totalCompletedTodos, 1);
      assert.deepEqual(
        first.snapshot.items.map((item) => item.repoId),
        ["alpha-app"],
      );

      // Hidden repos are excluded from aggregated todos
      const hiddenAlpha = await scanWorkspaceTodos({
        workspaceRoot: tmpRoot,
        preferences: { ...DEFAULT_PREFERENCES, hiddenRepos: ["alpha-app"] },
        todayKey: "2026-12-13",
      });
      assert.equal(hiddenAlpha.snapshot.stats.visibleRepos, 1);
      assert.equal(hiddenAlpha.snapshot.stats.reposWithLedger, 0);
      assert.equal(hiddenAlpha.snapshot.items.length, 0);

      // Adding a cleared TODO.md in beta-tool puts active alpha-app first unless beta-tool is pinned
      await writeFile(
        betaTodoPath,
        `# beta-tool 待办\n更新：2026-12-13。\n\n## 待办\n\n## 完成记录\n- 2026-12-12 清理旧参数\n`,
      );
      const second = await scanWorkspaceTodos({
        workspaceRoot: tmpRoot,
        preferences: DEFAULT_PREFERENCES,
        todayKey: "2026-12-13",
      });
      assert.notEqual(second.etag, first.etag);
      assert.equal(second.snapshot.stats.reposWithLedger, 2);
      assert.equal(second.snapshot.stats.reposWithOpenTodos, 1);
      assert.equal(second.snapshot.stats.totalCompletedTodos, 2);
      assert.deepEqual(
        second.snapshot.items.map((item) => item.repoId),
        ["alpha-app", "beta-tool"],
      );

      const pinnedBeta = await scanWorkspaceTodos({
        workspaceRoot: tmpRoot,
        preferences: { ...DEFAULT_PREFERENCES, pinnedRepos: ["beta-tool"] },
        todayKey: "2026-12-13",
      });
      assert.deepEqual(
        pinnedBeta.snapshot.items.map((item) => item.repoId),
        ["beta-tool", "alpha-app"],
      );
    } finally {
      await rm(betaTodoPath, { force: true });
    }
  });
});
