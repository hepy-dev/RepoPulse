import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { isUnderForbiddenPath } from "./git-reader.ts";
import {
  addExtraRepoPreference,
  readPreferences,
  removeExtraRepoPreference,
  updatePreferences,
} from "./preferences.ts";
import {
  discoverAllRepos,
  ExtraRepoValidationError,
  resolveAndReadRepoDetail,
  scanWorkspaceOverview,
  scanWorkspaceTodos,
  validateExtraRepoCandidate,
} from "./workspace-scanner.ts";

const execFileAsync = promisify(execFile);

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

export interface RouterConfig {
  workspaceRoot: string;
  staticDir: string | null;
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function isSameLocalOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  } catch {
    return false;
  }
}

function matchesIfNoneMatch(req: IncomingMessage, etag: string): boolean {
  const header = req.headers["if-none-match"];
  if (!header) return false;
  return header
    .split(",")
    .map((item) => item.trim().replace(/^W\//, ""))
    .some((item) => item === etag || item === "*");
}

async function readJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("请求体过大。");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}

async function serveStatic(
  staticDir: string,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  const realBase = await realpath(staticDir);
  const cleanRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolved = path.resolve(realBase, cleanRel);
  if (resolved !== realBase && !resolved.startsWith(`${realBase}${path.sep}`)) {
    return false;
  }

  let target = resolved;
  try {
    const st = await lstat(target);
    if (st.isSymbolicLink() || !st.isFile()) {
      target = path.join(realBase, "index.html");
    }
  } catch {
    // SPA fallback for client routes without file extensions
    if (path.extname(cleanRel)) return false;
    target = path.join(realBase, "index.html");
  }

  try {
    const st = await lstat(target);
    if (!st.isFile() || st.isSymbolicLink()) return false;
    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    const isHashedAsset = target.includes(`${path.sep}assets${path.sep}`);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": isHashedAsset ? "public, max-age=31536000, immutable" : "no-store",
    });
    createReadStream(target).pipe(res);
    return true;
  } catch {
    return false;
  }
}

export function createRequestHandler(config: RouterConfig) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    try {
      if (pathname === "/api/health" && method === "GET") {
        sendJson(res, 200, { ok: true, workspaceRoot: config.workspaceRoot });
        return;
      }

      if (pathname === "/api/overview" && method === "GET") {
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const preferences = await readPreferences();
        const { etag, snapshot } = await scanWorkspaceOverview({
          workspaceRoot: config.workspaceRoot,
          preferences,
          forceRefresh,
        });
        if (!forceRefresh && matchesIfNoneMatch(req, etag)) {
          res.writeHead(304, { "Cache-Control": "no-store", ETag: etag });
          res.end();
          return;
        }
        sendJson(res, 200, snapshot, { ETag: etag });
        return;
      }

      if (pathname === "/api/todos" && method === "GET") {
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const preferences = await readPreferences();
        const { etag, snapshot } = await scanWorkspaceTodos({
          workspaceRoot: config.workspaceRoot,
          preferences,
          forceRefresh,
        });
        if (!forceRefresh && matchesIfNoneMatch(req, etag)) {
          res.writeHead(304, { "Cache-Control": "no-store", ETag: etag });
          res.end();
          return;
        }
        sendJson(res, 200, snapshot, { ETag: etag });
        return;
      }

      if (pathname === "/api/preferences" && method === "GET") {
        const preferences = await readPreferences();
        sendJson(res, 200, preferences);
        return;
      }

      if (pathname === "/api/preferences" && method === "PATCH") {
        if (!isSameLocalOrigin(req)) {
          sendJson(res, 403, { error: "仅允许本地同源修改偏好设置。" });
          return;
        }
        const body = await readJsonBody(req);
        const safePatch =
          body && typeof body === "object"
            ? (({ extraRepos: _ignored, ...rest }) => rest)(body as Record<string, unknown>)
            : body;
        const next = await updatePreferences(safePatch);
        sendJson(res, 200, next);
        return;
      }

      if (pathname === "/api/extra-repos" && method === "POST") {
        if (!isSameLocalOrigin(req)) {
          sendJson(res, 403, { error: "仅允许本地同源添加外部项目。" });
          return;
        }
        const body = await readJsonBody(req);
        const rawPath =
          body && typeof body === "object" ? (body as { path?: unknown }).path : undefined;
        const current = await readPreferences();
        const validated = await validateExtraRepoCandidate({
          workspaceRoot: config.workspaceRoot,
          existingExtraRepos: current.extraRepos,
          rawPath,
        });
        const next = await addExtraRepoPreference(validated.path);
        sendJson(res, 201, { repo: validated, preferences: next });
        return;
      }

      const extraRepoMatch = /^\/api\/extra-repos\/([^/]+)$/.exec(pathname);
      if (extraRepoMatch && method === "DELETE") {
        if (!isSameLocalOrigin(req)) {
          sendJson(res, 403, { error: "仅允许本地同源移除外部项目。" });
          return;
        }
        const repoId = decodeURIComponent(extraRepoMatch[1]);
        const result = await removeExtraRepoPreference(repoId);
        if (!result.removed) {
          sendJson(res, 404, { error: "未找到对应的外部项目。" });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          id: repoId,
          removedPath: result.removedPath,
          preferences: result.preferences,
        });
        return;
      }

      const revealMatch = /^\/api\/repos\/([^/]+)\/reveal$/.exec(pathname);
      if (revealMatch && method === "POST") {
        if (!isSameLocalOrigin(req)) {
          sendJson(res, 403, { error: "仅允许本地同源触发此操作。" });
          return;
        }
        const repoId = decodeURIComponent(revealMatch[1]);
        const target = url.searchParams.get("target") === "todo" ? "todo" : "repo";
        const preferences = await readPreferences();
        const discovered = await discoverAllRepos(config.workspaceRoot, preferences.extraRepos);
        const found = discovered.find((item) => item.id === repoId);
        if (!found || found.discoveryError || isUnderForbiddenPath(found.path)) {
          sendJson(res, 404, { error: "未找到对应项目目录。" });
          return;
        }
        const realRepoRoot = await realpath(found.path);
        if (isUnderForbiddenPath(realRepoRoot)) {
          sendJson(res, 403, { error: "目标路径位于受限目录。" });
          return;
        }
        let revealPath = realRepoRoot;
        if (target === "todo") {
          const todoCandidate = path.join(realRepoRoot, "TODO.md");
          let todoStat;
          try {
            todoStat = await lstat(todoCandidate);
          } catch {
            sendJson(res, 404, { error: "未找到该项目的 TODO.md 文件。" });
            return;
          }
          if (todoStat.isSymbolicLink() || !todoStat.isFile()) {
            sendJson(res, 404, { error: "未找到可定位的 TODO.md 文件。" });
            return;
          }
          const realTodoPath = await realpath(todoCandidate);
          if (
            !realTodoPath.startsWith(`${realRepoRoot}${path.sep}`) ||
            isUnderForbiddenPath(realTodoPath)
          ) {
            sendJson(res, 403, { error: "目标文件不在当前项目目录内。" });
            return;
          }
          revealPath = realTodoPath;
        }
        await execFileAsync("open", ["-R", revealPath], { timeout: 5_000 });
        sendJson(res, 200, { ok: true, path: revealPath });
        return;
      }

      const repoMatch = /^\/api\/repos\/([^/]+)$/.exec(pathname);
      if (repoMatch && method === "GET") {
        const repoId = decodeURIComponent(repoMatch[1]);
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const preferences = await readPreferences();
        const result = await resolveAndReadRepoDetail({
          workspaceRoot: config.workspaceRoot,
          repoId,
          preferences,
          forceRefresh,
        });
        if (!result) {
          sendJson(res, 404, { error: "未找到对应 Git 仓库。" });
          return;
        }
        if (!forceRefresh && matchesIfNoneMatch(req, result.etag)) {
          res.writeHead(304, { "Cache-Control": "no-store", ETag: result.etag });
          res.end();
          return;
        }
        sendJson(res, 200, result.detail, { ETag: result.etag });
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: "未找到接口路径。" });
        return;
      }

      if (config.staticDir && (method === "GET" || method === "HEAD")) {
        const served = await serveStatic(config.staticDir, pathname, res);
        if (served) return;
      }

      sendJson(res, 404, { error: "页面不存在。" });
    } catch (error) {
      if (error instanceof ExtraRepoValidationError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : "服务端读取失败";
      sendJson(res, 500, { error: message });
    }
  };
}
