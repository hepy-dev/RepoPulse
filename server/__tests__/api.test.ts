import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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
});
