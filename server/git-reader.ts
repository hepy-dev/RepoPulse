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
  RepoCommit,
  RepoDetailSnapshot,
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
  digest: string;
}

interface CachedRepoRecord {
  digest: string;
  branch: string;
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

async function statStamp(filePath: string): Promise<string> {
  try {
    const st = await lstat(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return "missing";
    return `${st.size}:${Math.round(st.mtimeMs)}`;
  } catch {
    return "missing";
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

  const [indexStamp, healthStamp, todoStamp] = await Promise.all([
    statStamp(path.join(dirs.gitDir, "index")),
    statStamp(path.join(repoRoot, "CODE_HEALTH.md")),
    statStamp(path.join(repoRoot, "TODO.md")),
  ]);

  const digest = createHash("sha1")
    .update(`${branch}\0${headHash}\0${indexStamp}\0${healthStamp}\0${todoStamp}`)
    .digest("hex")
    .slice(0, 16);

  return { branch, headHash, unborn, digest };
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
  let readError: string | null = null;

  if (!fp.unborn) {
    try {
      const [logOutput, countOutput, statusOutput] = await Promise.all([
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
        runGitReadOnly(resolvedRoot, ["status", "--porcelain", "--untracked-files=normal"]).catch(
          () => "",
        ),
      ]);

      commits = parseGitLogNumstat(logOutput);
      const parsedCount = Number.parseInt(countOutput.trim(), 10);
      totalCommits =
        Number.isFinite(parsedCount) && parsedCount >= commits.length
          ? parsedCount
          : commits.length;

      const statusLines = statusOutput
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter(Boolean);
      dirtyCount = statusLines.length;
      dirty = dirtyCount > 0;
    } catch (error) {
      readError = error instanceof Error ? error.message : "读取 Git 历史失败";
    }
  } else {
    try {
      const statusOutput = await runGitReadOnly(resolvedRoot, [
        "status",
        "--porcelain",
        "--untracked-files=normal",
      ]);
      const statusLines = statusOutput.split(/\r?\n/).filter((line) => line.trim());
      dirtyCount = statusLines.length;
      dirty = dirtyCount > 0;
    } catch {
      // Ignore unborn status errors
    }
  }

  const record: CachedRepoRecord = {
    digest: fp.digest,
    branch: fp.branch,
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
