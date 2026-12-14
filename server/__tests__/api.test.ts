import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { clearRepoCache } from "../git-reader.ts";
import { createRequestHandler } from "../router.ts";

describe("HTTP API router", () => {
  let tmpWs = "";
  let tmpData = "";
  let server: Server;
  let baseUrl = "";
  const prevDataDir = process.env.REPOPULSE_DATA_DIR;

  before(async () => {
    clearRepoCache();
    tmpWs = await mkdtemp(path.join(os.tmpdir(), "repopulse-api-ws-"));
    tmpData = await mkdtemp(path.join(os.tmpdir(), "repopulse-api-data-"));
    process.env.REPOPULSE_DATA_DIR = tmpData;

    const repoDir = path.join(tmpWs, "sample-repo");
    await mkdir(path.join(repoDir, "src"), { recursive: true });
    execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "pipe" });
    await writeFile(path.join(repoDir, "src/app.ts"), "export const ok = true;\n");
    execFileSync("git", ["add", "-A"], { cwd: repoDir, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "feat(core): bootstrap"], {
      cwd: repoDir,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Tester",
        GIT_AUTHOR_EMAIL: "t@local.test",
        GIT_COMMITTER_NAME: "Tester",
        GIT_COMMITTER_EMAIL: "t@local.test",
      },
    });

    server = createServer(
      createRequestHandler({
        workspaceRoot: tmpWs,
        staticDir: null,
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    clearRepoCache();
    if (prevDataDir === undefined) delete process.env.REPOPULSE_DATA_DIR;
    else process.env.REPOPULSE_DATA_DIR = prevDataDir;
    if (tmpWs) await rm(tmpWs, { recursive: true, force: true });
    if (tmpData) await rm(tmpData, { recursive: true, force: true });
  });

  it("supports overview ETag/304, repo detail, and preference persistence with origin guard", async () => {
    const res1 = await fetch(`${baseUrl}/api/overview`);
    assert.equal(res1.status, 200);
    const etag = res1.headers.get("etag");
    assert.ok(etag);
    const body1 = (await res1.json()) as { stats: { totalRepos: number }; repos: Array<{ id: string }> };
    assert.equal(body1.stats.totalRepos, 1);
    assert.equal(body1.repos[0].id, "sample-repo");

    const res304 = await fetch(`${baseUrl}/api/overview`, {
      headers: { "If-None-Match": etag },
    });
    assert.equal(res304.status, 304);

    // Cross-origin PATCH is rejected
    const forbidden = await fetch(`${baseUrl}/api/preferences`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example.com",
      },
      body: JSON.stringify({ cooldownThreshold: 9 }),
    });
    assert.equal(forbidden.status, 403);

    // Local PATCH persists preferences
    const patchRes = await fetch(`${baseUrl}/api/preferences`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
      },
      body: JSON.stringify({ cooldownThreshold: 8, densityMode: "dense", hiddenRepos: ["sample-repo"] }),
    });
    assert.equal(patchRes.status, 200);
    const prefs = (await patchRes.json()) as {
      cooldownThreshold: number;
      densityMode: string;
      hiddenRepos: string[];
    };
    assert.equal(prefs.cooldownThreshold, 8);
    assert.equal(prefs.densityMode, "dense");
    assert.deepEqual(prefs.hiddenRepos, ["sample-repo"]);

    // Repo detail works and unknown repo returns 404
    const detailRes = await fetch(`${baseUrl}/api/repos/sample-repo`);
    assert.equal(detailRes.status, 200);
    const notFound = await fetch(`${baseUrl}/api/repos/non-existent`);
    assert.equal(notFound.status, 404);
  });

  it("serializes concurrent PATCH /api/preferences without lost updates or temp file collisions", async () => {
    const patches = [
      { cooldownThreshold: 6 },
      { densityMode: "editorial" },
      { pinnedRepos: ["sample-repo"] },
      { hiddenRepos: [] },
    ];
    const responses = await Promise.all(
      patches.map((patch) =>
        fetch(`${baseUrl}/api/preferences`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Origin: baseUrl,
          },
          body: JSON.stringify(patch),
        }),
      ),
    );
    for (const res of responses) {
      assert.equal(res.status, 200);
    }

    const finalRes = await fetch(`${baseUrl}/api/preferences`);
    assert.equal(finalRes.status, 200);
    const finalPrefs = (await finalRes.json()) as {
      cooldownThreshold: number;
      densityMode: string;
      pinnedRepos: string[];
      hiddenRepos: string[];
    };
    assert.equal(finalPrefs.cooldownThreshold, 6);
    assert.equal(finalPrefs.densityMode, "editorial");
    assert.deepEqual(finalPrefs.pinnedRepos, ["sample-repo"]);
    assert.deepEqual(finalPrefs.hiddenRepos, []);
  });

  it("supports adding, inspecting, protecting, and removing external repos via /api/extra-repos", async () => {
    const extParent = await mkdtemp(path.join(os.tmpdir(), "repopulse-api-ext-"));
    try {
      const extRepo = path.join(extParent, "external-proj");
      const extSibling = path.join(extParent, "external-sibling");
      const plainDir = path.join(extParent, "plain-dir");

      await mkdir(path.join(extRepo, "src"), { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: extRepo, stdio: "pipe" });
      await writeFile(path.join(extRepo, "src/index.ts"), "export const ext = 1;\n");
      execFileSync("git", ["add", "-A"], { cwd: extRepo, stdio: "pipe" });
      execFileSync("git", ["commit", "-m", "feat: init external"], {
        cwd: extRepo,
        stdio: "pipe",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Tester",
          GIT_AUTHOR_EMAIL: "t@local.test",
          GIT_COMMITTER_NAME: "Tester",
          GIT_COMMITTER_EMAIL: "t@local.test",
        },
      });

      await mkdir(extSibling, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: extSibling, stdio: "pipe" });
      await mkdir(plainDir, { recursive: true });

      // Cross-origin POST is rejected
      const crossOrigin = await fetch(`${baseUrl}/api/extra-repos`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example.com",
        },
        body: JSON.stringify({ path: extRepo }),
      });
      assert.equal(crossOrigin.status, 403);

      // Non-git folder returns 400
      const invalidRes = await fetch(`${baseUrl}/api/extra-repos`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: baseUrl },
        body: JSON.stringify({ path: plainDir }),
      });
      assert.equal(invalidRes.status, 400);

      // Valid external git repo succeeds
      const addRes = await fetch(`${baseUrl}/api/extra-repos`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: baseUrl },
        body: JSON.stringify({ path: extRepo }),
      });
      assert.equal(addRes.status, 201);
      const addBody = (await addRes.json()) as {
        repo: { id: string; source: string };
        preferences: { extraRepos: string[] };
      };
      assert.equal(addBody.repo.id, "external-proj");
      assert.equal(addBody.repo.source, "manual");
      assert.equal(addBody.preferences.extraRepos.length, 1);

      // Duplicate add returns 409
      const dupRes = await fetch(`${baseUrl}/api/extra-repos`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: baseUrl },
        body: JSON.stringify({ path: extRepo }),
      });
      assert.equal(dupRes.status, 409);

      // Overview includes external-proj only (not external-sibling)
      const overviewRes = await fetch(`${baseUrl}/api/overview`);
      assert.equal(overviewRes.status, 200);
      const overview = (await overviewRes.json()) as {
        repos: Array<{ id: string; source: string }>;
      };
      assert.deepEqual(
        overview.repos.map((r) => `${r.source}:${r.id}`).sort(),
        ["manual:external-proj", "workspace:sample-repo"],
      );

      // Detail endpoint serves external repo
      const detailRes = await fetch(`${baseUrl}/api/repos/external-proj`);
      assert.equal(detailRes.status, 200);
      const detail = (await detailRes.json()) as { summary: { id: string; source: string } };
      assert.equal(detail.summary.id, "external-proj");
      assert.equal(detail.summary.source, "manual");

      // PATCH /api/preferences cannot clobber extraRepos directly
      const patchRes = await fetch(`${baseUrl}/api/preferences`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: baseUrl },
        body: JSON.stringify({ pinnedRepos: ["external-proj"], extraRepos: [] }),
      });
      assert.equal(patchRes.status, 200);
      const patchedPrefs = (await patchRes.json()) as {
        pinnedRepos: string[];
        extraRepos: string[];
      };
      assert.deepEqual(patchedPrefs.pinnedRepos, ["external-proj"]);
      assert.equal(patchedPrefs.extraRepos.length, 1);

      // DELETE removes extra repo and cleans up pinnedRepos
      const delRes = await fetch(`${baseUrl}/api/extra-repos/external-proj`, {
        method: "DELETE",
        headers: { Origin: baseUrl },
      });
      assert.equal(delRes.status, 200);
      const delBody = (await delRes.json()) as {
        ok: boolean;
        preferences: { pinnedRepos: string[]; extraRepos: string[] };
      };
      assert.equal(delBody.ok, true);
      assert.deepEqual(delBody.preferences.extraRepos, []);
      assert.deepEqual(delBody.preferences.pinnedRepos, []);

      // Second delete returns 404
      const delAgain = await fetch(`${baseUrl}/api/extra-repos/external-proj`, {
        method: "DELETE",
        headers: { Origin: baseUrl },
      });
      assert.equal(delAgain.status, 404);
    } finally {
      await rm(extParent, { recursive: true, force: true });
    }
  });

  it("serves GET /api/todos with ETag/304 and protects reveal?target=todo boundaries", async () => {
    const repoDir = path.join(tmpWs, "sample-repo");
    const todoPath = path.join(repoDir, "TODO.md");
    const externalNote = path.join(tmpData, "outside.md");
    try {
      // Initially no TODO.md exists -> empty items, reveal?target=todo returns 404
      const emptyRes = await fetch(`${baseUrl}/api/todos`);
      assert.equal(emptyRes.status, 200);
      const etag1 = emptyRes.headers.get("etag");
      assert.ok(etag1);
      const emptyBody = (await emptyRes.json()) as {
        stats: { reposWithLedger: number; totalOpenTodos: number };
        items: unknown[];
      };
      assert.equal(emptyBody.stats.reposWithLedger, 0);
      assert.equal(emptyBody.stats.totalOpenTodos, 0);
      assert.equal(emptyBody.items.length, 0);

      const res304 = await fetch(`${baseUrl}/api/todos`, {
        headers: { "If-None-Match": etag1 },
      });
      assert.equal(res304.status, 304);

      const missingReveal = await fetch(`${baseUrl}/api/repos/sample-repo/reveal?target=todo`, {
        method: "POST",
        headers: { Origin: baseUrl },
      });
      assert.equal(missingReveal.status, 404);

      // Symlinked TODO.md must be rejected by reveal?target=todo
      await writeFile(externalNote, "# external\n");
      await symlink(externalNote, todoPath);
      const symlinkReveal = await fetch(`${baseUrl}/api/repos/sample-repo/reveal?target=todo`, {
        method: "POST",
        headers: { Origin: baseUrl },
      });
      assert.equal(symlinkReveal.status, 404);
      await rm(todoPath, { force: true });

      // Real TODO.md shows up immediately in GET /api/todos with fresh ETag
      await writeFile(
        todoPath,
        `# sample-repo 待办\n更新：2026-12-14。\n\n## 待办\n- 补齐聚合视图\n\n## 完成记录\n- 2026-12-13 完成初始化\n`,
      );
      const loadedRes = await fetch(`${baseUrl}/api/todos`, {
        headers: { "If-None-Match": etag1 },
      });
      assert.equal(loadedRes.status, 200);
      const etag2 = loadedRes.headers.get("etag");
      assert.ok(etag2 && etag2 !== etag1);
      const loadedBody = (await loadedRes.json()) as {
        stats: { reposWithLedger: number; reposWithOpenTodos: number; totalOpenTodos: number };
        items: Array<{ repoId: string; todoLedger: { openCount: number } }>;
      };
      assert.equal(loadedBody.stats.reposWithLedger, 1);
      assert.equal(loadedBody.stats.reposWithOpenTodos, 1);
      assert.equal(loadedBody.stats.totalOpenTodos, 1);
      assert.equal(loadedBody.items[0].repoId, "sample-repo");
      assert.equal(loadedBody.items[0].todoLedger.openCount, 1);

      // Cross-origin reveal is rejected
      const crossReveal = await fetch(`${baseUrl}/api/repos/sample-repo/reveal?target=todo`, {
        method: "POST",
        headers: { Origin: "https://evil.example.com" },
      });
      assert.equal(crossReveal.status, 403);
    } finally {
      await rm(todoPath, { force: true });
      await rm(externalNote, { force: true });
    }
  });
});
