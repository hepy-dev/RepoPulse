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
  RepoSummaryItem,
  UserPreferences,
  WorkspaceHeatmap,
  WorkspaceHeatmapCell,
  WorkspaceOverviewSnapshot,
} from "../src/lib/types.ts";
import {
  buildRepoSummary,
  DEFAULT_HISTORY_LIMIT,
  emptyRemoteStatus,
  isUnderForbiddenPath,
  loadCachedRepoRecord,
  readRepoDetail,
} from "./git-reader.ts";

export interface DiscoveredRepo {
  id: string;
  name: string;
  path: string;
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
    });
  }

  discovered.sort((a, b) => a.name.localeCompare(b.name, "en"));
  return discovered;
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
  const discovered = await discoverWorkspaceRepos(workspaceRoot);
  const pinnedSet = new Set(preferences.pinnedRepos);
  const hiddenSet = new Set(preferences.hiddenRepos);

  const loaded = await mapWithConcurrency(discovered, SCAN_CONCURRENCY, async (repo) => {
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
    hashBuilder.update(`${item.repo.id}:${item.digest}\n`);
    const pinned = pinnedSet.has(item.repo.id);
    const hidden = hiddenSet.has(item.repo.id);

    if (item.record) {
      const summary = buildRepoSummary({
        id: item.repo.id,
        name: item.repo.name,
        repoPath: item.repo.path,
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
      repos.push({
        id: item.repo.id,
        name: item.repo.name,
        path: item.repo.path,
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
        readError: item.error,
      });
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

export async function resolveAndReadRepoDetail(params: {
  workspaceRoot: string;
  repoId: string;
  preferences: UserPreferences;
  forceRefresh?: boolean;
  todayKey?: string;
}) {
  const { workspaceRoot, repoId, preferences, forceRefresh, todayKey } = params;
  if (!repoId || repoId.includes("/") || repoId.includes("\\") || repoId === "." || repoId === "..") {
    return null;
  }
  const discovered = await discoverWorkspaceRepos(workspaceRoot);
  const found = discovered.find((item) => item.id === repoId);
  if (!found) return null;

  return readRepoDetail({
    id: found.id,
    name: found.name,
    repoPath: found.path,
    cooldownThreshold: preferences.cooldownThreshold,
    pinned: preferences.pinnedRepos.includes(found.id),
    hidden: preferences.hiddenRepos.includes(found.id),
    forceRefresh,
    todayKey,
  });
}
