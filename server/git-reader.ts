import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildSparkline8w,
  evaluateHealthState,
  formatLocalDateKey,
  parseGitLogNumstat,
  shiftDateKey,
} from "../src/lib/git-analytics.ts";
import type {
  HealthLedgerData,
  LastHealthMarker,
  RemoteSyncState,
  RepoCommit,
  RepoDetailSnapshot,
  RepoRemoteStatus,
  RepoSummaryItem,
  TodoLedgerData,
} from "../src/lib/types.ts";
import {
  emptyHealthLedger,
  emptyTodoLedger,
  parseCodeHealthMarkdown,
  parseTodoMarkdown,
} from "./doc-parsers.ts";

const execFileAsync = promisify(execFile);

export const DEFAULT_HISTORY_LIMIT = 500;
const GIT_LOG_FORMAT = "%x1e%H%x1f%h%x1f%aI%x1f%s%x1f%b%x1d";
const MAX_DOC_BYTES = 2 * 1024 * 1024;

export const ICLOUD_FORBIDDEN = path.normalize(
  path.join(os.homedir(), "Library", "Mobile Documents", "com~apple~CloudDocs"),
);

export function isUnderForbiddenPath(candidate: string): boolean {
  const norm = path.normalize(candidate);
  return norm === ICLOUD_FORBIDDEN || norm.startsWith(`${ICLOUD_FORBIDDEN}${path.sep}`);
}

interface ResolvedGitDirs {
  gitDir: string;
  commonDir: string;
}

export interface RepoFingerprint {
  branch: string;
  headHash: string;
  unborn: boolean;
  lastFetchAt: string | null;
  digest: string;
}

export interface ParsedGitStatusV2 {
  dirtyCount: number;
  dirty: boolean;
  unborn: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  hasAb: boolean;
}

export function emptyRemoteStatus(): RepoRemoteStatus {
  return {
    state: "no-remote",
    hasRemote: false,
    remotes: [],
    upstream: null,
    ahead: 0,
    behind: 0,
    lastFetchAt: null,
  };
}

export function parseGitStatusPorcelainV2(raw: string): ParsedGitStatusV2 {
  let dirtyCount = 0;
  let unborn = false;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  let hasAb = false;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trimEnd();
    if (!trimmed) continue;
    if (trimmed.startsWith("# ")) {
      if (trimmed === "# branch.oid (initial)") {
        unborn = true;
      } else if (trimmed.startsWith("# branch.upstream ")) {
        upstream = trimmed.slice("# branch.upstream ".length).trim() || null;
      } else if (trimmed.startsWith("# branch.ab ")) {
        const match = /^\+(\d+)\s+-(\d+)$/.exec(trimmed.slice("# branch.ab ".length).trim());
        if (match) {
          ahead = Number.parseInt(match[1], 10);
          behind = Number.parseInt(match[2], 10);
          hasAb = true;
        }
      }
      continue;
    }
    dirtyCount += 1;
  }

  return {
    dirtyCount,
    dirty: dirtyCount > 0,
    unborn,
    upstream,
    ahead,
    behind,
    hasAb,
  };
}

export function buildRemoteStatus(params: {
  status: ParsedGitStatusV2;
  remotes: string[];
  unborn: boolean;
  lastFetchAt: string | null;
}): RepoRemoteStatus {
  const { status, remotes, lastFetchAt } = params;
  const isUnborn = params.unborn || status.unborn;
  const hasRemote = remotes.length > 0;
  const upstream = status.upstream;

  let state: RemoteSyncState;
  if (upstream && status.hasAb) {
    if (status.ahead > 0 && status.behind > 0) state = "diverged";
    else if (status.behind > 0) state = "behind";
    else if (status.ahead > 0) state = "ahead";
    else state = "synced";
  } else if (upstream && !isUnborn) {
    state = "gone";
  } else if (hasRemote) {
    state = "no-upstream";
  } else {
    state = "no-remote";
  }

  return {
    state,
    hasRemote,
    remotes,
    upstream,
    ahead: status.hasAb ? status.ahead : 0,
    behind: status.hasAb ? status.behind : 0,
    lastFetchAt,
  };
}

interface CachedRepoRecord {
  digest: string;
  branch: string;
  remote: RepoRemoteStatus;
  totalCommits: number;
  truncated: boolean;
  dirty: boolean;
  dirtyCount: number;
  commits: RepoCommit[];
  healthLedger: HealthLedgerData;
  todoLedger: TodoLedgerData;
  readError: string | null;
}

const repoCache = new Map<string, CachedRepoRecord>();

export function clearRepoCache(): void {
  repoCache.clear();
}

async function resolveGitDirs(repoRoot: string): Promise<ResolvedGitDirs> {
  const dotGitPath = path.join(repoRoot, ".git");
  const info = await lstat(dotGitPath);
  if (info.isSymbolicLink()) {
    throw new Error("拒绝符号链接 .git 目录。");
  }

  let gitDir = dotGitPath;
  if (info.isFile()) {
    const raw = (await readFile(dotGitPath, "utf8")).trim();
    const match = /^gitdir:\s*(.+)$/i.exec(raw);
    if (!match) throw new Error("无法解析 .git 目录指针。");
    const target = match[1].trim();
    gitDir = path.isAbsolute(target) ? target : path.resolve(repoRoot, target);
  } else if (!info.isDirectory()) {
    throw new Error("未找到有效的 .git 目录。");
  }

  const realGitDir = await realpath(gitDir);
  if (isUnderForbiddenPath(realGitDir)) {
    throw new Error("禁止访问受限目录中的仓库。");
  }

  let commonDir = realGitDir;
  try {
    const commonRaw = (await readFile(path.join(realGitDir, "commondir"), "utf8")).trim();
    if (commonRaw) {
      const candidate = path.isAbsolute(commonRaw)
        ? commonRaw
        : path.resolve(realGitDir, commonRaw);
      const realCommon = await realpath(candidate);
      if (!isUnderForbiddenPath(realCommon)) {
        commonDir = realCommon;
      }
    }
  } catch {
    // Normal repos have no commondir file.
  }

  return { gitDir: realGitDir, commonDir };
}

async function readRefHash(dirs: ResolvedGitDirs, refName: string): Promise<string | null> {
  for (const base of [dirs.gitDir, dirs.commonDir]) {
    try {
      const refContent = (await readFile(path.join(base, ...refName.split("/")), "utf8")).trim();
      if (/^[0-9a-f]{40,}$/i.test(refContent)) return refContent;
    } catch {
      // Fallback to packed-refs
    }
  }

  try {
    const packed = await readFile(path.join(dirs.commonDir, "packed-refs"), "utf8");
    for (const line of packed.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("^")) continue;
      const spaceIdx = trimmed.indexOf(" ");
      if (spaceIdx <= 0) continue;
      const hash = trimmed.slice(0, spaceIdx).trim();
      const name = trimmed.slice(spaceIdx + 1).trim();
      if (name === refName && /^[0-9a-f]{40,}$/i.test(hash)) return hash;
    }
  } catch {
    // Optional packed-refs
  }
  return null;
}

async function statFileMeta(filePath: string): Promise<{ stamp: string; mtimeMs: number | null }> {
  try {
    const st = await lstat(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return { stamp: "missing", mtimeMs: null };
    return { stamp: `${st.size}:${Math.round(st.mtimeMs)}`, mtimeMs: st.mtimeMs };
  } catch {
    return { stamp: "missing", mtimeMs: null };
  }
}

async function statStamp(filePath: string): Promise<string> {
  return (await statFileMeta(filePath)).stamp;
}

function parseBranchTrackingRefFromConfig(configRaw: string, branch: string): string | null {
  if (!branch || branch === "detached") return null;
  let inTargetSection = false;
  let remote: string | null = null;
  let merge: string | null = null;

  for (const rawLine of configRaw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;

    if (line.startsWith("[")) {
      const sectionMatch = /^\[\s*branch\s+"((?:\\.|[^"\\])*)"\s*\]$/i.exec(line);
      if (sectionMatch) {
        const sectionBranch = sectionMatch[1].replace(/\\(.)/g, "$1");
        inTargetSection = sectionBranch === branch;
      } else {
        inTargetSection = false;
      }
      continue;
    }

    if (!inTargetSection) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim().toLowerCase();
    let value = line.slice(eqIdx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1).replace(/\\(.)/g, "$1");
    } else {
      const commentIdx = value.search(/\s+[#;]/);
      if (commentIdx >= 0) value = value.slice(0, commentIdx).trim();
    }

    if (key === "remote") remote = value;
    else if (key === "merge") merge = value;
  }

  if (!remote || !merge) return null;
  if (remote === ".") {
    return merge.startsWith("refs/") ? merge : `refs/heads/${merge}`;
  }
  const shortMerge = merge.startsWith("refs/heads/")
    ? merge.slice("refs/heads/".length)
    : merge;
  return `refs/remotes/${remote}/${shortMerge}`;
}

async function readUpstreamRefHashFromConfig(
  dirs: ResolvedGitDirs,
  branch: string,
): Promise<string> {
  if (!branch || branch === "detached") return "none";
  try {
    const configPath = path.join(dirs.commonDir, "config");
    const st = await lstat(configPath);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_DOC_BYTES) return "none";
    const configRaw = await readFile(configPath, "utf8");
    const trackingRef = parseBranchTrackingRefFromConfig(configRaw, branch);
    if (!trackingRef) return "none";
    const hash = await readRefHash(dirs, trackingRef);
    return `${trackingRef}:${hash ?? "missing"}`;
  } catch {
    return "none";
  }
}

async function readSafeMarkdownFile(
  repoRoot: string,
  filename: string,
): Promise<{ content: string; updatedAt: string } | null> {
  const fullPath = path.join(repoRoot, filename);
  try {
    const st = await lstat(fullPath);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_DOC_BYTES) return null;
    const real = await realpath(fullPath);
    if (isUnderForbiddenPath(real)) return null;
    const content = await readFile(real, "utf8");
    return { content, updatedAt: new Date(st.mtimeMs).toISOString() };
  } catch {
    return null;
  }
}

export async function peekRepoFingerprint(repoRoot: string): Promise<RepoFingerprint> {
  const dirs = await resolveGitDirs(repoRoot);
  const headRaw = (await readFile(path.join(dirs.gitDir, "HEAD"), "utf8")).trim();

  let branch = "detached";
  let headHash = "";
  let unborn = false;

  if (headRaw.startsWith("ref:")) {
    const refName = headRaw.slice(4).trim();
    branch = refName.startsWith("refs/heads/")
      ? refName.slice("refs/heads/".length)
      : refName;
    const refHash = await readRefHash(dirs, refName);
    if (!refHash) {
      unborn = true;
      headHash = `unborn-${branch}`;
    } else {
      headHash = refHash;
    }
  } else if (/^[0-9a-f]{40,}$/i.test(headRaw)) {
    headHash = headRaw;
  } else {
    throw new Error("无法识别当前 Git HEAD 状态。");
  }

  const [
    indexStamp,
    configStamp,
    packedRefsStamp,
    gitFetchMeta,
    commonFetchMeta,
    upstreamRefStamp,
    healthStamp,
    todoStamp,
  ] = await Promise.all([
    statStamp(path.join(dirs.gitDir, "index")),
    statStamp(path.join(dirs.commonDir, "config")),
    statStamp(path.join(dirs.commonDir, "packed-refs")),
    statFileMeta(path.join(dirs.gitDir, "FETCH_HEAD")),
    dirs.commonDir !== dirs.gitDir
      ? statFileMeta(path.join(dirs.commonDir, "FETCH_HEAD"))
      : Promise.resolve({ stamp: "same", mtimeMs: null }),
    readUpstreamRefHashFromConfig(dirs, branch),
    statStamp(path.join(repoRoot, "CODE_HEALTH.md")),
    statStamp(path.join(repoRoot, "TODO.md")),
  ]);

  const latestFetchMs =
    gitFetchMeta.mtimeMs !== null && commonFetchMeta.mtimeMs !== null
      ? Math.max(gitFetchMeta.mtimeMs, commonFetchMeta.mtimeMs)
      : (gitFetchMeta.mtimeMs ?? commonFetchMeta.mtimeMs);
  const lastFetchAt = latestFetchMs !== null ? new Date(latestFetchMs).toISOString() : null;

  const digest = createHash("sha1")
    .update(
      `${branch}\0${headHash}\0${indexStamp}\0${configStamp}\0${packedRefsStamp}\0${gitFetchMeta.stamp}\0${commonFetchMeta.stamp}\0${upstreamRefStamp}\0${healthStamp}\0${todoStamp}`,
    )
    .digest("hex")
    .slice(0, 16);

  return { branch, headHash, unborn, lastFetchAt, digest };
}

async function runGitReadOnly(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(
    "git",
    ["--no-optional-locks", "-c", "core.quotepath=false", ...args],
    {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 24 * 1024 * 1024,
      timeout: 10_000,
    },
  );
  return stdout;
}

export async function loadCachedRepoRecord(
  repoRoot: string,
  options?: { limit?: number; forceRefresh?: boolean },
): Promise<{ digest: string; record: CachedRepoRecord }> {
  const limit = Math.max(1, options?.limit ?? DEFAULT_HISTORY_LIMIT);
  const resolvedRoot = await realpath(repoRoot);
  if (isUnderForbiddenPath(resolvedRoot)) {
    throw new Error("禁止读取受限路径下的仓库。");
  }

  const fp = await peekRepoFingerprint(resolvedRoot);
  const cacheKey = `${resolvedRoot}\0${limit}`;
  const cached = !options?.forceRefresh ? repoCache.get(cacheKey) : undefined;
  if (cached && cached.digest === fp.digest) {
    return { digest: fp.digest, record: cached };
  }

  const [healthFile, todoFile] = await Promise.all([
    readSafeMarkdownFile(resolvedRoot, "CODE_HEALTH.md"),
    readSafeMarkdownFile(resolvedRoot, "TODO.md"),
  ]);

  const healthLedger = healthFile
    ? parseCodeHealthMarkdown(healthFile.content, healthFile.updatedAt)
    : emptyHealthLedger();
  const todoLedger = todoFile ? parseTodoMarkdown(todoFile.content) : emptyTodoLedger();

  let commits: RepoCommit[] = [];
  let totalCommits = 0;
  let dirty = false;
  let dirtyCount = 0;
  let remote: RepoRemoteStatus = emptyRemoteStatus();
  let readError: string | null = null;

  if (!fp.unborn) {
    try {
      const [logOutput, countOutput, statusOutput, remoteOutput] = await Promise.all([
        runGitReadOnly(resolvedRoot, [
          "log",
          "--no-merges",
          "--no-renames",
          "--numstat",
          "--date=iso-strict",
          "-n",
          String(limit),
          `--format=${GIT_LOG_FORMAT}`,
        ]),
        runGitReadOnly(resolvedRoot, ["rev-list", "--count", "--no-merges", "HEAD"]),
        runGitReadOnly(resolvedRoot, [
          "status",
          "--porcelain=v2",
          "--branch",
          "--untracked-files=normal",
        ]).catch(() => ""),
        runGitReadOnly(resolvedRoot, ["remote"]).catch(() => ""),
      ]);

      commits = parseGitLogNumstat(logOutput);
      const parsedCount = Number.parseInt(countOutput.trim(), 10);
      totalCommits =
        Number.isFinite(parsedCount) && parsedCount >= commits.length
          ? parsedCount
          : commits.length;

      const parsedStatus = parseGitStatusPorcelainV2(statusOutput);
      const remotes = remoteOutput
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      dirtyCount = parsedStatus.dirtyCount;
      dirty = parsedStatus.dirty;
      remote = buildRemoteStatus({
        status: parsedStatus,
        remotes,
        unborn: false,
        lastFetchAt: fp.lastFetchAt,
      });
    } catch (error) {
      readError = error instanceof Error ? error.message : "读取 Git 历史失败";
    }
  } else {
    try {
      const [statusOutput, remoteOutput] = await Promise.all([
        runGitReadOnly(resolvedRoot, [
          "status",
          "--porcelain=v2",
          "--branch",
          "--untracked-files=normal",
        ]),
        runGitReadOnly(resolvedRoot, ["remote"]).catch(() => ""),
      ]);
      const parsedStatus = parseGitStatusPorcelainV2(statusOutput);
      const remotes = remoteOutput
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      dirtyCount = parsedStatus.dirtyCount;
      dirty = parsedStatus.dirty;
      remote = buildRemoteStatus({
        status: parsedStatus,
        remotes,
        unborn: true,
        lastFetchAt: fp.lastFetchAt,
      });
    } catch {
      // Ignore unborn status errors
    }
  }

  const record: CachedRepoRecord = {
    digest: fp.digest,
    branch: fp.branch,
    remote,
    totalCommits,
    truncated: totalCommits > commits.length,
    dirty,
    dirtyCount,
    commits,
    healthLedger,
    todoLedger,
    readError,
  };

  repoCache.set(cacheKey, record);
  return { digest: fp.digest, record };
}

export function buildRepoSummary(params: {
  id: string;
  name: string;
  repoPath: string;
  record: CachedRepoRecord;
  referenceDate: string;
  cooldownThreshold: number;
  pinned: boolean;
  hidden: boolean;
}): RepoSummaryItem {
  const {
    id,
    name,
    repoPath,
    record,
    referenceDate,
    cooldownThreshold,
    pinned,
    hidden,
  } = params;

  const { commits, healthLedger, todoLedger } = record;
  const cutoff7d = shiftDateKey(referenceDate, -6);
  const cutoff30d = shiftDateKey(referenceDate, -29);

  let commits7d = 0;
  let commits30d = 0;
  let healthCommitCount = 0;
  let lastHealthCommit: LastHealthMarker | null = null;
  let tailHealthStreak = 0;
  let seenNonHealthProd = false;

  let prodSinceHealthCommit = 0;
  let totalSinceHealthCommit = 0;
  let addSinceHealthCommit = 0;
  let delSinceHealthCommit = 0;

  for (const commit of commits) {
    if (commit.date >= cutoff7d) commits7d += 1;
    if (commit.date >= cutoff30d) commits30d += 1;

    if (commit.isHealth) {
      healthCommitCount += 1;
      if (!lastHealthCommit) {
        lastHealthCommit = {
          hash: commit.hash,
          shortHash: commit.shortHash,
          date: commit.date,
          authoredAt: commit.authoredAt,
          subject: commit.rawSubject,
        };
      }
    }

    if (!seenNonHealthProd) {
      if (commit.isHealth) {
        tailHealthStreak += 1;
      } else if (commit.hasProdCode) {
        seenNonHealthProd = true;
      }
    }

    if (!lastHealthCommit && !commit.isHealth) {
      totalSinceHealthCommit += 1;
      addSinceHealthCommit += commit.additions;
      delSinceHealthCommit += commit.deletions;
      if (commit.hasProdCode) prodSinceHealthCommit += 1;
    }
  }

  // Fallback when no (health) commit exists yet, but CODE_HEALTH.md records a checkup date.
  let prodCommitsSinceHealth = prodSinceHealthCommit;
  let totalCommitsSinceHealth = totalSinceHealthCommit;
  let additionsSinceHealth = addSinceHealthCommit;
  let deletionsSinceHealth = delSinceHealthCommit;

  const ledgerDate = healthLedger.latest?.date ?? null;
  if (!lastHealthCommit && ledgerDate) {
    prodCommitsSinceHealth = 0;
    totalCommitsSinceHealth = 0;
    additionsSinceHealth = 0;
    deletionsSinceHealth = 0;
    for (const commit of commits) {
      if (commit.date <= ledgerDate) break;
      if (commit.isHealth) continue;
      totalCommitsSinceHealth += 1;
      additionsSinceHealth += commit.additions;
      deletionsSinceHealth += commit.deletions;
      if (commit.hasProdCode) prodCommitsSinceHealth += 1;
    }
  }

  let lastHealthDate: string | null = null;
  if (lastHealthCommit && ledgerDate) {
    lastHealthDate = lastHealthCommit.date >= ledgerDate ? lastHealthCommit.date : ledgerDate;
  } else {
    lastHealthDate = lastHealthCommit?.date ?? ledgerDate;
  }

  const hasHealthRecord = Boolean(lastHealthCommit || healthLedger.latest);
  const latestCommit = commits[0] ?? null;

  const healthState = evaluateHealthState({
    hasHealthRecord,
    prodCommitsSinceHealth,
    tailHealthStreak,
    latestCommitDate: latestCommit?.date ?? null,
    referenceDate,
    cooldownThreshold,
  });

  const lastHealthLabel =
    healthLedger.latest?.statusLabel ?? (lastHealthCommit ? "已体检" : null);
  const lastHealthTone = healthLedger.latest?.statusTone ?? (lastHealthCommit ? "healthy" : "neutral");

  let lastHealthSummary: string | null = null;
  if (healthLedger.latest?.metricsSummary) {
    lastHealthSummary = healthLedger.latest.metricsSummary;
    if (healthLedger.latest.deferred && !/^无[。.]?$/.test(healthLedger.latest.deferred)) {
      lastHealthSummary = `${lastHealthSummary} · 延后：${healthLedger.latest.deferred}`;
    }
  } else if (lastHealthCommit) {
    lastHealthSummary = lastHealthCommit.subject;
  } else if (commits30d > 0) {
    lastHealthSummary = `尚未建立 CODE_HEALTH.md，近 30 天累计 ${commits30d} 次提交`;
  }

  return {
    id,
    name,
    path: repoPath,
    branch: record.branch,
    remote: record.remote,
    dirty: record.dirty,
    dirtyCount: record.dirtyCount,
    totalCommits: record.totalCommits,
    latestCommitAt: latestCommit?.authoredAt ?? null,
    latestCommitDate: latestCommit?.date ?? null,
    latestCommitSubject: latestCommit?.title ?? null,
    commits7d,
    commits30d,
    sparkline8w: buildSparkline8w(commits, referenceDate),
    hasHealthLedger: healthLedger.exists,
    healthState,
    lastHealthDate,
    lastHealthLabel,
    lastHealthTone,
    lastHealthSummary,
    lastHealthCommit,
    healthCommitCount,
    prodCommitsSinceHealth,
    totalCommitsSinceHealth,
    additionsSinceHealth,
    deletionsSinceHealth,
    tailHealthStreak,
    todoExists: todoLedger.exists,
    todoOpenCount: todoLedger.openCount,
    pinned,
    hidden,
    readError: record.readError,
  };
}

export async function readRepoDetail(params: {
  id: string;
  name: string;
  repoPath: string;
  cooldownThreshold: number;
  pinned: boolean;
  hidden: boolean;
  forceRefresh?: boolean;
  todayKey?: string;
}): Promise<{ etag: string; detail: RepoDetailSnapshot }> {
  const { digest, record } = await loadCachedRepoRecord(params.repoPath, {
    limit: DEFAULT_HISTORY_LIMIT,
    forceRefresh: params.forceRefresh,
  });

  const todayKey = params.todayKey ?? formatLocalDateKey(new Date());
  const latestDate = record.commits[0]?.date;
  const referenceDate = latestDate && latestDate > todayKey ? latestDate : todayKey;

  const summary = buildRepoSummary({
    id: params.id,
    name: params.name,
    repoPath: params.repoPath,
    record,
    referenceDate,
    cooldownThreshold: params.cooldownThreshold,
    pinned: params.pinned,
    hidden: params.hidden,
  });

  const etag = `"rp-repo-${digest}-${params.cooldownThreshold}-${params.pinned ? 1 : 0}-${params.hidden ? 1 : 0}"`;
  return {
    etag,
    detail: {
      summary,
      truncated: record.truncated,
      commits: record.commits,
      healthLedger: record.healthLedger,
      todoLedger: record.todoLedger,
    },
  };
}
