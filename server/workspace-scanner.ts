import { createHash } from "node:crypto";
import { lstat, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import {
  activityLevelForCount,
  formatLocalDateKey,
  parseDateKeyUtc,
  resolveReferenceDateKey,
  shiftDateKey,
} from "../src/lib/git-analytics.ts";
import type {
  HeatmapMonthLabel,
  RepoCommit,
  RepoDetailSnapshot,
  RepoSource,
  RepoSummaryItem,
  UserPreferences,
  WorkspaceHeatmap,
  WorkspaceHeatmapCell,
  WorkspaceOverviewSnapshot,
  WorkspaceRepoTodoItem,
  WorkspaceTodosSnapshot,
} from "../src/lib/types.ts";
import { emptyHealthLedger, emptyTodoLedger } from "./doc-parsers.ts";
import {
  buildRepoSummary,
  DEFAULT_HISTORY_LIMIT,
  emptyRemoteStatus,
  isUnderForbiddenPath,
  loadCachedRepoRecord,
  readRepoDetail,
  resolveGitDirs,
} from "./git-reader.ts";
import { normalizeRepoPathInput } from "./preferences.ts";

export interface DiscoveredRepo {
  id: string;
  name: string;
  path: string;
  source: RepoSource;
  discoveryError?: string;
}

export class ExtraRepoValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ExtraRepoValidationError";
    this.status = status;
  }
}

const SCAN_CONCURRENCY = 6;

export async function discoverWorkspaceRepos(workspaceRoot: string): Promise<DiscoveredRepo[]> {
  const realWorkspace = await realpath(workspaceRoot);
  if (isUnderForbiddenPath(realWorkspace)) {
    throw new Error("禁止扫描受限路径。");
  }

  const entries = await readdir(realWorkspace, { withFileTypes: true });
  const discovered: DiscoveredRepo[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;

    const fullPath = path.join(realWorkspace, entry.name);
    let realPath: string;
    try {
      realPath = await realpath(fullPath);
    } catch {
      continue;
    }
    if (isUnderForbiddenPath(realPath)) continue;

    try {
      const gitStat = await lstat(path.join(realPath, ".git"));
      if (gitStat.isSymbolicLink()) continue;
      if (!gitStat.isDirectory() && !gitStat.isFile()) continue;
    } catch {
      continue;
    }

    discovered.push({
      id: entry.name,
      name: entry.name,
      path: realPath,
      source: "workspace",
    });
  }

  discovered.sort((a, b) => a.name.localeCompare(b.name, "en"));
  return discovered;
}

export async function validateExtraRepoCandidate(params: {
  workspaceRoot: string;
  existingExtraRepos: readonly string[];
  rawPath: unknown;
}): Promise<DiscoveredRepo> {
  if (typeof params.rawPath !== "string" || !params.rawPath.trim()) {
    throw new ExtraRepoValidationError("请输入项目目录路径。", 400);
  }

  const normalized = normalizeRepoPathInput(params.rawPath);
  if (!normalized) {
    throw new ExtraRepoValidationError("请输入有效的绝对路径（以 / 或 ~ 开头）。", 400);
  }
  if (isUnderForbiddenPath(normalized)) {
    throw new ExtraRepoValidationError("禁止添加受限目录（iCloud 云盘）下的项目。", 400);
  }

  let st;
  try {
    st = await lstat(normalized);
  } catch {
    throw new ExtraRepoValidationError("目录不存在或无法访问。", 400);
  }
  if (st.isSymbolicLink()) {
    throw new ExtraRepoValidationError("不支持添加符号链接目录，请直接指定实际项目路径。", 400);
  }
  if (!st.isDirectory()) {
    throw new ExtraRepoValidationError("指定路径不是文件夹。", 400);
  }

  let realPath: string;
  try {
    realPath = await realpath(normalized);
  } catch {
    throw new ExtraRepoValidationError("无法解析该项目目录的真实路径。", 400);
  }
  if (isUnderForbiddenPath(realPath)) {
    throw new ExtraRepoValidationError("禁止添加受限目录（iCloud 云盘）下的项目。", 400);
  }

  const name = path.basename(realPath);
  if (!name || name === "." || name === "..") {
    throw new ExtraRepoValidationError("无法识别该项目目录名称。", 400);
  }

  try {
    await resolveGitDirs(realPath);
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : "";
    if (rawMsg.includes("符号链接") || rawMsg.includes("受限")) {
      throw new ExtraRepoValidationError(rawMsg, 400);
    }
    throw new ExtraRepoValidationError(
      "该目录不是有效的 Git 仓库（请选择包含 .git 的项目根目录）。",
      400,
    );
  }

  const workspaceRepos = await discoverWorkspaceRepos(params.workspaceRoot);
  if (workspaceRepos.some((repo) => repo.path === realPath)) {
    throw new ExtraRepoValidationError("该项目已在当前工作区扫描范围内，无需重复添加。", 409);
  }
  if (workspaceRepos.some((repo) => repo.id === name)) {
    throw new ExtraRepoValidationError(
      `工作区中已存在同名项目「${name}」，暂不支持添加同名外部项目。`,
      409,
    );
  }

  for (const existing of params.existingExtraRepos) {
    let existingReal = existing;
    try {
      existingReal = await realpath(existing);
    } catch {
      // Keep stored normalized path when an older external folder was moved/deleted
    }
    if (existing === realPath || existingReal === realPath) {
      throw new ExtraRepoValidationError("该外部项目已添加过。", 409);
    }
    if (path.basename(existing) === name || path.basename(existingReal) === name) {
      throw new ExtraRepoValidationError(`已添加过同名外部项目「${name}」。`, 409);
    }
  }

  return {
    id: name,
    name,
    path: realPath,
    source: "manual",
  };
}

export async function discoverAllRepos(
  workspaceRoot: string,
  extraRepoPaths: readonly string[] = [],
): Promise<DiscoveredRepo[]> {
  const workspaceRepos = await discoverWorkspaceRepos(workspaceRoot);
  if (extraRepoPaths.length === 0) return workspaceRepos;

  const seenIds = new Set(workspaceRepos.map((repo) => repo.id));
  const seenPaths = new Set(workspaceRepos.map((repo) => repo.path));
  const manualRepos: DiscoveredRepo[] = [];

  for (const rawPath of extraRepoPaths) {
    const normalized = normalizeRepoPathInput(rawPath);
    if (!normalized || isUnderForbiddenPath(normalized)) continue;

    const fallbackName = path.basename(normalized);
    if (!fallbackName || seenIds.has(fallbackName) || seenPaths.has(normalized)) continue;

    let st;
    try {
      st = await lstat(normalized);
    } catch {
      seenIds.add(fallbackName);
      seenPaths.add(normalized);
      manualRepos.push({
        id: fallbackName,
        name: fallbackName,
        path: normalized,
        source: "manual",
        discoveryError: "外部项目目录不存在或无法访问",
      });
      continue;
    }

    if (st.isSymbolicLink()) {
      seenIds.add(fallbackName);
      seenPaths.add(normalized);
      manualRepos.push({
        id: fallbackName,
        name: fallbackName,
        path: normalized,
        source: "manual",
        discoveryError: "拒绝读取符号链接目录",
      });
      continue;
    }

    if (!st.isDirectory()) {
      seenIds.add(fallbackName);
      seenPaths.add(normalized);
      manualRepos.push({
        id: fallbackName,
        name: fallbackName,
        path: normalized,
        source: "manual",
        discoveryError: "指定路径不是目录",
      });
      continue;
    }

    let realPath: string;
    try {
      realPath = await realpath(normalized);
    } catch {
      seenIds.add(fallbackName);
      seenPaths.add(normalized);
      manualRepos.push({
        id: fallbackName,
        name: fallbackName,
        path: normalized,
        source: "manual",
        discoveryError: "无法解析外部项目真实路径",
      });
      continue;
    }

    if (isUnderForbiddenPath(realPath)) continue;

    const realName = path.basename(realPath);
    if (!realName || seenPaths.has(realPath) || seenIds.has(realName)) continue;

    try {
      await resolveGitDirs(realPath);
    } catch (error) {
      seenIds.add(realName);
      seenPaths.add(realPath);
      manualRepos.push({
        id: realName,
        name: realName,
        path: realPath,
        source: "manual",
        discoveryError: error instanceof Error ? error.message : "未找到有效的 .git 目录",
      });
      continue;
    }

    seenIds.add(realName);
    seenPaths.add(realPath);
    manualRepos.push({
      id: realName,
      name: realName,
      path: realPath,
      source: "manual",
    });
  }

  return [...workspaceRepos, ...manualRepos];
}

function buildErrorRepoSummary(params: {
  repo: DiscoveredRepo;
  pinned: boolean;
  hidden: boolean;
  error: string | null;
}): RepoSummaryItem {
  const { repo, pinned, hidden, error } = params;
  return {
    id: repo.id,
    name: repo.name,
    path: repo.path,
    source: repo.source,
    branch: "unknown",
    remote: emptyRemoteStatus(),
    dirty: false,
    dirtyCount: 0,
    totalCommits: 0,
    latestCommitAt: null,
    latestCommitDate: null,
    latestCommitSubject: null,
    commits7d: 0,
    commits30d: 0,
    sparkline8w: [0, 0, 0, 0, 0, 0, 0, 0],
    hasHealthLedger: false,
    healthState: "never",
    lastHealthDate: null,
    lastHealthLabel: null,
    lastHealthTone: "neutral",
    lastHealthSummary: null,
    lastHealthCommit: null,
    healthCommitCount: 0,
    prodCommitsSinceHealth: 0,
    totalCommitsSinceHealth: 0,
    additionsSinceHealth: 0,
    deletionsSinceHealth: 0,
    tailHealthStreak: 0,
    todoExists: false,
    todoOpenCount: 0,
    pinned,
    hidden,
    readError: error,
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx]);
    }
  }

  const pool = Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker());
  await Promise.all(pool);
  return results;
}

function buildWorkspaceHeatmap(
  repoCommitsList: ReadonlyArray<{ name: string; commits: readonly RepoCommit[] }>,
  referenceDateKey: string,
  weekCount = 16,
): WorkspaceHeatmap {
  const refDate = parseDateKeyUtc(referenceDateKey);
  const refWeekday = (refDate.getUTCDay() + 6) % 7;
  const endOfLastWeek = shiftDateKey(referenceDateKey, 6 - refWeekday);
  const startDate = shiftDateKey(endOfLastWeek, -(weekCount * 7 - 1));

  const dayMap = new Map<
    string,
    { count: number; byRepo: Map<string, number>; healthRepos: Set<string> }
  >();

  for (const { name, commits } of repoCommitsList) {
    for (const commit of commits) {
      if (commit.date < startDate || commit.date > referenceDateKey) continue;
      let entry = dayMap.get(commit.date);
      if (!entry) {
        entry = { count: 0, byRepo: new Map(), healthRepos: new Set() };
        dayMap.set(commit.date, entry);
      }
      entry.count += 1;
      entry.byRepo.set(name, (entry.byRepo.get(name) ?? 0) + 1);
      if (commit.isHealth) entry.healthRepos.add(name);
    }
  }

  const weeks: WorkspaceHeatmapCell[][] = [];
  const monthLabels: HeatmapMonthLabel[] = [];
  let lastMonth = -1;
  let activeDays = 0;
  let totalCommits = 0;
  let maxDayCommits = 0;

  for (let week = 0; week < weekCount; week += 1) {
    const column: WorkspaceHeatmapCell[] = [];
    for (let day = 0; day < 7; day += 1) {
      const date = shiftDateKey(startDate, week * 7 + day);
      const future = date > referenceDateKey;
      const stats = future ? undefined : dayMap.get(date);
      const count = stats?.count ?? 0;
      if (count > 0) {
        activeDays += 1;
        totalCommits += count;
        if (count > maxDayCommits) maxDayCommits = count;
      }

      const topRepos = stats
        ? Array.from(stats.byRepo.entries())
            .map(([repoName, repoCount]) => ({ name: repoName, count: repoCount }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
            .slice(0, 4)
        : [];

      column.push({
        date,
        count,
        level: activityLevelForCount(count, "workspace"),
        future,
        topRepos,
        healthRepos: stats ? Array.from(stats.healthRepos).sort() : [],
      });
    }
    weeks.push(column);

    const firstOfMonth = column.find((cell) => !cell.future && cell.date.endsWith("-01"));
    const anchorDate =
      firstOfMonth?.date ?? column.find((cell) => !cell.future)?.date ?? column[0].date;
    const month = Number.parseInt(anchorDate.slice(5, 7), 10);
    if (month !== lastMonth) {
      if (monthLabels.length === 0 || week - monthLabels[monthLabels.length - 1].weekIndex >= 2) {
        monthLabels.push({ weekIndex: week, label: `${month}月` });
      }
      lastMonth = month;
    }
  }

  return {
    weeks,
    monthLabels,
    activeDays,
    totalCommits,
    maxDayCommits,
    startDate,
    endDate: referenceDateKey,
  };
}

function defaultAttentionScore(repo: RepoSummaryItem): number {
  let score = 0;
  if (repo.pinned) score += 1000;
  if (repo.healthState === "due") score += 400 + Math.min(200, repo.prodCommitsSinceHealth * 8);
  else if (repo.healthState === "streak") score += 220;
  else if (repo.healthState === "cooldown") score += 120;
  else if (repo.healthState === "never") score += 80;
  else score += 40;
  if (repo.remote.behind > 0) score += 30;
  else if (repo.remote.ahead > 0) score += 10;
  if (repo.dirty) score += 20;
  return score;
}

export async function scanWorkspaceOverview(params: {
  workspaceRoot: string;
  preferences: UserPreferences;
  forceRefresh?: boolean;
  todayKey?: string;
}): Promise<{ etag: string; snapshot: WorkspaceOverviewSnapshot }> {
  const { workspaceRoot, preferences, forceRefresh } = params;
  const discovered = await discoverAllRepos(workspaceRoot, preferences.extraRepos);
  const pinnedSet = new Set(preferences.pinnedRepos);
  const hiddenSet = new Set(preferences.hiddenRepos);

  const loaded = await mapWithConcurrency(discovered, SCAN_CONCURRENCY, async (repo) => {
    if (repo.discoveryError) {
      return {
        repo,
        digest: `err:${repo.discoveryError}`,
        record: null,
        error: repo.discoveryError,
      };
    }
    try {
      const { digest, record } = await loadCachedRepoRecord(repo.path, {
        limit: DEFAULT_HISTORY_LIMIT,
        forceRefresh,
      });
      return { repo, digest, record, error: null as string | null };
    } catch (error) {
      return {
        repo,
        digest: "err",
        record: null,
        error: error instanceof Error ? error.message : "读取仓库失败",
      };
    }
  });

  const todayKey = params.todayKey ?? formatLocalDateKey(new Date());
  const latestDates = loaded
    .map((item) => item.record?.commits[0]?.date ?? "")
    .filter(Boolean);
  const referenceDate = resolveReferenceDateKey(latestDates, todayKey);

  const repos: RepoSummaryItem[] = [];
  const visibleRepoCommits: Array<{ name: string; commits: readonly RepoCommit[] }> = [];
  const hashBuilder = createHash("sha1");
  hashBuilder.update(JSON.stringify(preferences));
  hashBuilder.update(referenceDate);

  for (const item of loaded) {
    hashBuilder.update(`${item.repo.source}:${item.repo.id}:${item.digest}\n`);
    const pinned = pinnedSet.has(item.repo.id);
    const hidden = hiddenSet.has(item.repo.id);

    if (item.record) {
      const summary = buildRepoSummary({
        id: item.repo.id,
        name: item.repo.name,
        repoPath: item.repo.path,
        source: item.repo.source,
        record: item.record,
        referenceDate,
        cooldownThreshold: preferences.cooldownThreshold,
        pinned,
        hidden,
      });
      repos.push(summary);
      if (!hidden) {
        visibleRepoCommits.push({ name: item.repo.name, commits: item.record.commits });
      }
    } else {
      repos.push(
        buildErrorRepoSummary({
          repo: item.repo,
          pinned,
          hidden,
          error: item.error,
        }),
      );
    }
  }

  repos.sort((a, b) => {
    const scoreDiff = defaultAttentionScore(b) - defaultAttentionScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    const dateA = a.latestCommitAt ?? "";
    const dateB = b.latestCommitAt ?? "";
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.name.localeCompare(b.name, "en");
  });

  const visibleRepos = repos.filter((repo) => !repo.hidden);
  const heatmap = buildWorkspaceHeatmap(visibleRepoCommits, referenceDate, 24);

  const snapshot: WorkspaceOverviewSnapshot = {
    workspaceRoot: await realpath(workspaceRoot),
    scannedAt: new Date().toISOString(),
    referenceDate,
    preferences,
    stats: {
      totalRepos: repos.length,
      visibleRepos: visibleRepos.length,
      hiddenRepos: repos.length - visibleRepos.length,
      dueRepos: visibleRepos.filter((repo) => repo.healthState === "due").length,
      behindRepos: visibleRepos.filter((repo) => repo.remote.behind > 0).length,
      aheadRepos: visibleRepos.filter((repo) => repo.remote.ahead > 0).length,
      active7dRepos: visibleRepos.filter((repo) => repo.commits7d > 0).length,
      commits7d: visibleRepos.reduce((sum, repo) => sum + repo.commits7d, 0),
      commits30d: visibleRepos.reduce((sum, repo) => sum + repo.commits30d, 0),
    },
    heatmap,
    repos,
  };

  const etag = `"rp-overview-${hashBuilder.digest("hex").slice(0, 16)}"`;
  return { etag, snapshot };
}

function todoActivityDateKey(item: WorkspaceRepoTodoItem): string {
  return item.todoLedger.updatedDate ?? item.latestCommitAt?.slice(0, 10) ?? "";
}

export async function scanWorkspaceTodos(params: {
  workspaceRoot: string;
  preferences: UserPreferences;
  forceRefresh?: boolean;
  todayKey?: string;
}): Promise<{ etag: string; snapshot: WorkspaceTodosSnapshot }> {
  const { workspaceRoot, preferences, forceRefresh } = params;
  const discovered = await discoverAllRepos(workspaceRoot, preferences.extraRepos);
  const pinnedSet = new Set(preferences.pinnedRepos);
  const hiddenSet = new Set(preferences.hiddenRepos);
  const visibleDiscovered = discovered.filter((repo) => !hiddenSet.has(repo.id));

  const loaded = await mapWithConcurrency(visibleDiscovered, SCAN_CONCURRENCY, async (repo) => {
    if (repo.discoveryError) {
      return { repo, digest: `err:${repo.discoveryError}`, record: null };
    }
    try {
      const { digest, record } = await loadCachedRepoRecord(repo.path, {
        limit: DEFAULT_HISTORY_LIMIT,
        forceRefresh,
      });
      return { repo, digest, record };
    } catch {
      return { repo, digest: "err", record: null };
    }
  });

  const todayKey = params.todayKey ?? formatLocalDateKey(new Date());
  const latestDates = loaded
    .map((item) => item.record?.commits[0]?.date ?? "")
    .filter(Boolean);
  const referenceDate = resolveReferenceDateKey(latestDates, todayKey);

  const hashBuilder = createHash("sha1");
  hashBuilder.update(
    JSON.stringify({
      pinnedRepos: preferences.pinnedRepos,
      hiddenRepos: preferences.hiddenRepos,
      extraRepos: preferences.extraRepos,
    }),
  );
  hashBuilder.update(referenceDate);

  const items: WorkspaceRepoTodoItem[] = [];
  for (const entry of loaded) {
    hashBuilder.update(`${entry.repo.source}:${entry.repo.id}:${entry.digest}\n`);
    const record = entry.record;
    if (!record || !record.todoLedger.exists) continue;
    items.push({
      repoId: entry.repo.id,
      repoName: entry.repo.name,
      repoPath: entry.repo.path,
      source: entry.repo.source,
      branch: record.branch,
      pinned: pinnedSet.has(entry.repo.id),
      latestCommitAt: record.commits[0]?.authoredAt ?? null,
      todoLedger: record.todoLedger,
    });
  }

  items.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const activeA = a.todoLedger.openCount > 0 || a.todoLedger.parseDegraded ? 1 : 0;
    const activeB = b.todoLedger.openCount > 0 || b.todoLedger.parseDegraded ? 1 : 0;
    if (activeA !== activeB) return activeB - activeA;
    const dateDiff = todoActivityDateKey(b).localeCompare(todoActivityDateKey(a));
    if (dateDiff !== 0) return dateDiff;
    if (a.todoLedger.openCount !== b.todoLedger.openCount) {
      return b.todoLedger.openCount - a.todoLedger.openCount;
    }
    return a.repoName.localeCompare(b.repoName, "en");
  });

  const snapshot: WorkspaceTodosSnapshot = {
    workspaceRoot: await realpath(workspaceRoot),
    scannedAt: new Date().toISOString(),
    referenceDate,
    stats: {
      visibleRepos: visibleDiscovered.length,
      reposWithLedger: items.length,
      reposWithOpenTodos: items.filter((item) => item.todoLedger.openCount > 0).length,
      totalOpenTodos: items.reduce((sum, item) => sum + item.todoLedger.openCount, 0),
      totalCompletedTodos: items.reduce((sum, item) => sum + item.todoLedger.completedCount, 0),
    },
    items,
  };

  const etag = `"rp-todos-${hashBuilder.digest("hex").slice(0, 16)}"`;
  return { etag, snapshot };
}

export async function resolveAndReadRepoDetail(params: {
  workspaceRoot: string;
  repoId: string;
  preferences: UserPreferences;
  forceRefresh?: boolean;
  todayKey?: string;
}): Promise<{ etag: string; detail: RepoDetailSnapshot } | null> {
  const { workspaceRoot, repoId, preferences, forceRefresh, todayKey } = params;
  if (!repoId || repoId.includes("/") || repoId.includes("\\") || repoId === "." || repoId === "..") {
    return null;
  }
  const discovered = await discoverAllRepos(workspaceRoot, preferences.extraRepos);
  const found = discovered.find((item) => item.id === repoId);
  if (!found) return null;

  const pinned = preferences.pinnedRepos.includes(found.id);
  const hidden = preferences.hiddenRepos.includes(found.id);

  if (found.discoveryError) {
    const errHash = createHash("sha1")
      .update(`${found.path}\0${found.discoveryError}`)
      .digest("hex")
      .slice(0, 12);
    return {
      etag: `"rp-repo-err-${errHash}-${pinned ? 1 : 0}-${hidden ? 1 : 0}"`,
      detail: {
        summary: buildErrorRepoSummary({
          repo: found,
          pinned,
          hidden,
          error: found.discoveryError,
        }),
        truncated: false,
        commits: [],
        healthLedger: emptyHealthLedger(),
        todoLedger: emptyTodoLedger(),
      },
    };
  }

  return readRepoDetail({
    id: found.id,
    name: found.name,
    repoPath: found.path,
    source: found.source,
    cooldownThreshold: preferences.cooldownThreshold,
    pinned,
    hidden,
    forceRefresh,
    todayKey,
  });
}
