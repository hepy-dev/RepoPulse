import type {
  CommitFileChange,
  CommitKind,
  DiffScaleBlock,
  HealthBadgeTone,
  HeatmapMonthLabel,
  HistoryRange,
  RepoCommit,
  RepoHealthState,
} from "./types.ts";

export interface CommitKindMeta {
  id: CommitKind;
  label: string;
  shortLabel: string;
}

export const COMMIT_KIND_META: readonly CommitKindMeta[] = [
  { id: "feat", label: "新功能", shortLabel: "新功能" },
  { id: "fix", label: "修复", shortLabel: "修复" },
  { id: "refactor", label: "重构", shortLabel: "重构" },
  { id: "perf", label: "优化", shortLabel: "优化" },
  { id: "chore", label: "文档与工程", shortLabel: "工程" },
] as const;

const KIND_LABELS = new Map(COMMIT_KIND_META.map((item) => [item.id, item]));

export function commitKindMeta(kind: CommitKind): CommitKindMeta {
  return KIND_LABELS.get(kind) ?? COMMIT_KIND_META[COMMIT_KIND_META.length - 1];
}

// Matches conventional (health) and bracketed [health] checkup commit conventions (excluding feat(health)).
const HEALTH_COMMIT_RE =
  /(?:^(?!feat\b)[a-z]+\(health\)!?\s*[:：]|^\(health\)(?:\s+|[:：])|(?:\[health\]|【health】))/i;

const CONVENTIONAL_HEADER = /^([a-zA-Z]+)(?:\(([^)]+)\))?(!)?[:：]\s*(.+)$/;

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".next-dev",
  ".nuxt",
  ".svelte-kit",
  ".venv",
  "venv",
  "env",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".cache",
  ".turbo",
  "dist",
  "build",
  "out",
  "coverage",
  "target",
  "vendor",
  "Pods",
  ".gradle",
]);

const ROOT_ONLY_SKIP_DIRS = new Set(["data", "scratch", "archive", "资料", "public"]);

const LOCK_FILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
]);

const SKIP_SUFFIXES = [
  ".min.js",
  ".min.css",
  ".d.ts",
  ".generated.ts",
  ".generated.tsx",
  ".generated.js",
  ".gen.ts",
  ".gen.go",
  "_pb2.py",
  "_pb2_grpc.py",
  ".pb.go",
  ".g.dart",
];

const LOGIC_CODE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".swift",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".rb",
  ".php",
  ".vue",
  ".svelte",
  ".sql",
  ".sh",
]);

export function isHealthCommit(subject: string): boolean {
  return Boolean(subject && HEALTH_COMMIT_RE.test(subject.trim()));
}

export function isTestFilePath(relPath: string): boolean {
  const norm = "/" + relPath.replace(/\\/g, "/");
  const filename = norm.slice(norm.lastIndexOf("/") + 1);
  return (
    filename.includes(".test.") ||
    filename.includes(".spec.") ||
    filename.includes("_test.") ||
    filename.startsWith("test_") ||
    norm.includes("/tests/") ||
    norm.includes("/__tests__/") ||
    norm.includes("/test/") ||
    norm.includes("/spec/")
  );
}

export function isProdCodePath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, "/");
  const parts = norm.split("/").filter(Boolean);
  if (parts.length === 0) return false;
  if (parts.length > 1 && ROOT_ONLY_SKIP_DIRS.has(parts[0])) return false;
  if (parts.slice(0, -1).some((part) => SKIP_DIRS.has(part))) return false;
  const filename = parts[parts.length - 1];
  if (LOCK_FILES.has(filename)) return false;
  if (SKIP_SUFFIXES.some((suffix) => filename.endsWith(suffix))) return false;
  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx <= 0) return false;
  const ext = filename.slice(dotIdx).toLowerCase();
  if (!LOGIC_CODE_EXTS.has(ext)) return false;
  return !isTestFilePath(norm);
}

export function normalizeCommitKind(rawType: string | null): CommitKind {
  switch ((rawType || "").toLowerCase()) {
    case "feat":
    case "feature":
      return "feat";
    case "fix":
    case "bugfix":
    case "hotfix":
      return "fix";
    case "refactor":
      return "refactor";
    case "perf":
    case "style":
    case "polish":
      return "perf";
    default:
      return "chore";
  }
}

export function parseCommitHeader(rawSubject: string): {
  kind: CommitKind;
  rawType: string | null;
  scope: string | null;
  title: string;
} {
  const trimmed = rawSubject.trim();
  const match = CONVENTIONAL_HEADER.exec(trimmed);
  if (!match) {
    return { kind: "chore", rawType: null, scope: null, title: trimmed };
  }
  const rawType = match[1].toLowerCase();
  const scope = match[2]?.trim() || null;
  const title = match[4].trim() || trimmed;
  return { kind: normalizeCommitKind(rawType), rawType, scope, title };
}

function moduleFromPath(filePath: string): string {
  const norm = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = norm.split("/").filter(Boolean);
  if (parts.length <= 1) return "根目录";
  const top = parts[0];
  if ((top === "src" || top === "app" || top === "packages" || top === "apps") && parts.length >= 3) {
    return `${top}/${parts[1]}`;
  }
  return top;
}

export function inferCommitModule(
  scope: string | null,
  files: readonly CommitFileChange[],
  isHealth: boolean,
): string {
  if (isHealth) return "代码体检";
  if (scope) {
    const clean = scope.trim();
    if (clean) return clean;
  }
  if (files.length === 0) return "工程配置";
  const counts = new Map<string, number>();
  for (const file of files) {
    const mod = moduleFromPath(file.path);
    counts.set(mod, (counts.get(mod) ?? 0) + 1);
  }
  let best = "根目录";
  let bestCount = -1;
  for (const [mod, count] of counts) {
    if (count > bestCount) {
      best = mod;
      bestCount = count;
    }
  }
  return best;
}

export function parseGitLogNumstat(raw: string): RepoCommit[] {
  if (!raw.trim()) return [];
  const records = raw.split("\x1e");
  const commits: RepoCommit[] = [];

  for (const record of records) {
    if (!record.trim()) continue;
    const endOfHeader = record.indexOf("\x1d");
    if (endOfHeader < 0) continue;

    const headerPart = record.slice(0, endOfHeader);
    const statPart = record.slice(endOfHeader + 1);
    const fields = headerPart.split("\x1f");
    if (fields.length < 4) continue;

    const hash = fields[0].trim();
    const shortHash = fields[1].trim();
    const authoredAt = fields[2].trim();
    const rawSubject = fields[3].trim();
    const body = (fields[4] ?? "").trim();
    if (!hash || !shortHash || !authoredAt) continue;

    const date = authoredAt.slice(0, 10);
    const header = parseCommitHeader(rawSubject);
    const files: CommitFileChange[] = [];
    let additions = 0;
    let deletions = 0;
    let hasProdCode = false;

    for (const line of statPart.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      if (parts.length < 3) continue;
      const addRaw = parts[0].trim();
      const delRaw = parts[1].trim();
      const filePath = parts.slice(2).join("\t").trim();
      if (!filePath) continue;
      const binary = addRaw === "-" || delRaw === "-";
      const fileAdd = binary ? 0 : Math.max(0, Number.parseInt(addRaw, 10) || 0);
      const fileDel = binary ? 0 : Math.max(0, Number.parseInt(delRaw, 10) || 0);
      additions += fileAdd;
      deletions += fileDel;
      if (isProdCodePath(filePath)) hasProdCode = true;
      files.push({ path: filePath, additions: fileAdd, deletions: fileDel, binary });
    }

    const health = isHealthCommit(rawSubject);
    const module = inferCommitModule(header.scope, files, health);

    commits.push({
      hash,
      shortHash,
      authoredAt,
      date,
      rawSubject,
      title: header.title,
      body,
      kind: header.kind,
      rawType: header.rawType,
      scope: header.scope,
      module,
      isHealth: health,
      hasProdCode,
      files,
      filesChanged: files.length,
      additions,
      deletions,
    });
  }

  return commits;
}

export function classifyHealthTone(label: string | null): HealthBadgeTone {
  if (!label) return "neutral";
  if (label.includes("整体健康")) return "healthy";
  if (label.includes("增量健康")) return "incremental";
  if (label.includes("瓶颈") || label.includes("高危")) return "danger";
  if (label.includes("积重") || label.includes("风险")) return "warning";
  return "neutral";
}

export function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseDateKeyUtc(dateKey: string): Date {
  const [year, month, day] = dateKey.split("-").map((value) => Number.parseInt(value, 10));
  return new Date(Date.UTC(year || 1970, (month || 1) - 1, day || 1));
}

function formatDateKeyUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function shiftDateKey(dateKey: string, days: number): string {
  const d = parseDateKeyUtc(dateKey);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDateKeyUtc(d);
}

export function daysBetweenDateKeys(earlierKey: string, laterKey: string): number {
  const a = parseDateKeyUtc(earlierKey).getTime();
  const b = parseDateKeyUtc(laterKey).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function resolveReferenceDateKey(
  dates: readonly string[],
  todayKey = formatLocalDateKey(new Date()),
): string {
  let maxDate = todayKey;
  for (const d of dates) {
    if (d && d > maxDate) maxDate = d;
  }
  return maxDate;
}

export function filterCommitsByRange(
  commits: readonly RepoCommit[],
  range: HistoryRange,
  referenceDateKey: string,
): RepoCommit[] {
  if (range === "all") return [...commits];
  const spanDays = range === "7d" ? 6 : 29;
  const cutoff = shiftDateKey(referenceDateKey, -spanDays);
  return commits.filter((commit) => commit.date >= cutoff);
}

export function matchesRepoCommit(commit: RepoCommit, rawQuery: string): boolean {
  const terms = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const kindLabel = commitKindMeta(commit.kind).label;
  const haystack = [
    commit.rawSubject,
    commit.body,
    commit.shortHash,
    commit.hash,
    commit.scope ?? "",
    commit.module,
    kindLabel,
    commit.isHealth ? "health 代码体检 体检" : "",
    commit.date,
    ...commit.files.map((file) => file.path),
  ]
    .join("\n")
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export interface HistoryKindSegment {
  kind: CommitKind;
  label: string;
  shortLabel: string;
  count: number;
  percent: number;
  x: number;
  width: number;
}

export function summarizeCommitKinds(commits: readonly RepoCommit[]): HistoryKindSegment[] {
  const total = commits.length;
  const counts = new Map<CommitKind, number>();
  for (const commit of commits) {
    counts.set(commit.kind, (counts.get(commit.kind) ?? 0) + 1);
  }
  const active = COMMIT_KIND_META.map((meta) => ({
    meta,
    count: counts.get(meta.id) ?? 0,
  })).filter((item) => item.count > 0);
  if (total === 0 || active.length === 0) return [];

  const totalUnits = 1000;
  let cursor = 0;
  return active.map((item, index) => {
    const isLast = index === active.length - 1;
    const width = isLast
      ? Math.max(0, totalUnits - cursor)
      : Math.max(12, Math.round((item.count / total) * totalUnits));
    const segment: HistoryKindSegment = {
      kind: item.meta.id,
      label: item.meta.label,
      shortLabel: item.meta.shortLabel,
      count: item.count,
      percent: Math.round((item.count / total) * 100),
      x: cursor,
      width,
    };
    cursor += width;
    return segment;
  });
}

export interface ModuleSummary {
  module: string;
  count: number;
}

export function summarizeCommitModules(commits: readonly RepoCommit[], limit = 10): ModuleSummary[] {
  const counts = new Map<string, number>();
  for (const commit of commits) {
    counts.set(commit.module, (counts.get(commit.module) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([module, count]) => ({ module, count }))
    .sort((a, b) => b.count - a.count || a.module.localeCompare(b.module))
    .slice(0, limit);
}

export function activityLevelForCount(count: number, scale: "repo" | "workspace" = "repo"): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (scale === "workspace") {
    if (count <= 2) return 1;
    if (count <= 5) return 2;
    if (count <= 10) return 3;
    return 4;
  }
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

export interface RepoHeatmapCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  additions: number;
  deletions: number;
  topModule: string | null;
  hasHealthCheck: boolean;
  future: boolean;
}

export interface RepoActivityHeatmap {
  weeks: RepoHeatmapCell[][];
  monthLabels: HeatmapMonthLabel[];
  activeDays: number;
  totalCommits: number;
  maxDayCommits: number;
  startDate: string;
  endDate: string;
}

export function buildRepoHeatmap(
  commits: readonly RepoCommit[],
  referenceDateKey: string,
  weekCount = 16,
): RepoActivityHeatmap {
  const refDate = parseDateKeyUtc(referenceDateKey);
  const refWeekday = (refDate.getUTCDay() + 6) % 7;
  const endOfLastWeek = shiftDateKey(referenceDateKey, 6 - refWeekday);
  const startDate = shiftDateKey(endOfLastWeek, -(weekCount * 7 - 1));

  const dayMap = new Map<
    string,
    {
      count: number;
      additions: number;
      deletions: number;
      hasHealthCheck: boolean;
      modules: Map<string, number>;
    }
  >();

  for (const commit of commits) {
    if (commit.date < startDate || commit.date > referenceDateKey) continue;
    let entry = dayMap.get(commit.date);
    if (!entry) {
      entry = {
        count: 0,
        additions: 0,
        deletions: 0,
        hasHealthCheck: false,
        modules: new Map(),
      };
      dayMap.set(commit.date, entry);
    }
    entry.count += 1;
    entry.additions += commit.additions;
    entry.deletions += commit.deletions;
    if (commit.isHealth) entry.hasHealthCheck = true;
    entry.modules.set(commit.module, (entry.modules.get(commit.module) ?? 0) + 1);
  }

  const weeks: RepoHeatmapCell[][] = [];
  const monthLabels: HeatmapMonthLabel[] = [];
  let lastMonth = -1;
  let activeDays = 0;
  let totalCommits = 0;
  let maxDayCommits = 0;

  for (let week = 0; week < weekCount; week += 1) {
    const column: RepoHeatmapCell[] = [];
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
      let topModule: string | null = null;
      if (stats) {
        let topCount = 0;
        for (const [mod, modCount] of stats.modules) {
          if (modCount > topCount) {
            topModule = mod;
            topCount = modCount;
          }
        }
      }
      column.push({
        date,
        count,
        level: activityLevelForCount(count, "repo"),
        additions: stats?.additions ?? 0,
        deletions: stats?.deletions ?? 0,
        topModule,
        hasHealthCheck: stats?.hasHealthCheck ?? false,
        future,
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

export function buildSparkline8w(commits: readonly RepoCommit[], referenceDateKey: string): number[] {
  const buckets = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const commit of commits) {
    const age = daysBetweenDateKeys(commit.date, referenceDateKey);
    if (age < 0 || age >= 56) continue;
    const weekFromEnd = Math.floor(age / 7);
    const index = 7 - weekFromEnd;
    if (index >= 0 && index < 8) {
      buckets[index] += 1;
    }
  }
  return buckets;
}

export function selectCommitsSinceHealth(
  commits: readonly RepoCommit[],
  ledgerDate: string | null,
): RepoCommit[] {
  let lastHealthIndex = -1;
  let lastHealthCommitDate: string | null = null;
  for (let i = 0; i < commits.length; i += 1) {
    if (commits[i].isHealth) {
      lastHealthIndex = i;
      lastHealthCommitDate = commits[i].date;
      break;
    }
  }

  // Strictly newer local CODE_HEALTH.md archive (e.g., public repo no-commit checkup) advances the anchor;
  // same-day ledger + health commit keeps exact commit position so later same-day commits still count.
  const useLedgerAnchor = Boolean(
    ledgerDate && (!lastHealthCommitDate || ledgerDate > lastHealthCommitDate),
  );

  if (useLedgerAnchor && ledgerDate) {
    const upperBound = lastHealthIndex >= 0 ? lastHealthIndex : commits.length;
    const result: RepoCommit[] = [];
    for (let i = 0; i < upperBound; i += 1) {
      const commit = commits[i];
      if (!commit.isHealth && commit.date > ledgerDate) {
        result.push(commit);
      }
    }
    return result;
  }

  if (lastHealthIndex >= 0) {
    return commits.slice(0, lastHealthIndex);
  }

  return [...commits];
}

export function evaluateHealthState(params: {
  hasHealthRecord: boolean;
  prodCommitsSinceHealth: number;
  tailHealthStreak: number;
  latestCommitDate: string | null;
  referenceDate: string;
  cooldownThreshold: number;
}): RepoHealthState {
  const {
    hasHealthRecord,
    prodCommitsSinceHealth,
    tailHealthStreak,
    latestCommitDate,
    referenceDate,
    cooldownThreshold,
  } = params;

  if (tailHealthStreak >= 2) return "streak";

  const inactiveDays = latestCommitDate ? daysBetweenDateKeys(latestCommitDate, referenceDate) : 9999;

  if (!hasHealthRecord) {
    if (prodCommitsSinceHealth >= cooldownThreshold && inactiveDays <= 60) {
      return "due";
    }
    return "never";
  }

  if (prodCommitsSinceHealth >= cooldownThreshold) {
    return "due";
  }

  if (inactiveDays > 21) {
    return "quiet";
  }

  return "cooldown";
}

export function commitChangeScale(additions: number, deletions: number): DiffScaleBlock[] {
  const total = Math.max(0, additions) + Math.max(0, deletions);
  if (total === 0) return ["empty", "empty", "empty", "empty", "empty"];

  let filled = 1;
  if (total > 500) filled = 5;
  else if (total > 180) filled = 4;
  else if (total > 60) filled = 3;
  else if (total > 15) filled = 2;

  let addBlocks = Math.round((additions / total) * filled);
  if (additions > 0 && addBlocks === 0) addBlocks = 1;
  if (deletions > 0 && addBlocks === filled && filled > 1) addBlocks = filled - 1;
  const delBlocks = Math.max(0, filled - addBlocks);

  const blocks: DiffScaleBlock[] = [];
  for (let i = 0; i < addBlocks; i += 1) blocks.push("add");
  for (let i = 0; i < delBlocks; i += 1) blocks.push("del");
  while (blocks.length < 5) blocks.push("empty");
  return blocks;
}

const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function formatDayHeading(dateKey: string, referenceDateKey: string): string {
  const parsed = parseDateKeyUtc(dateKey);
  const year = parsed.getUTCFullYear();
  const refYear = Number.parseInt(referenceDateKey.slice(0, 4), 10);
  const month = parsed.getUTCMonth() + 1;
  const day = parsed.getUTCDate();
  const short = year === refYear ? `${month}月${day}日` : `${year}年${month}月${day}日`;

  if (dateKey === referenceDateKey) return `今天 · ${short}`;
  if (dateKey === shiftDateKey(referenceDateKey, -1)) return `昨天 · ${short}`;
  return `${short} · ${WEEKDAY_CN[parsed.getUTCDay()]}`;
}

export function formatShortDate(dateKey: string | null, referenceDateKey: string): string {
  if (!dateKey) return "暂无记录";
  const refYear = referenceDateKey.slice(0, 4);
  if (dateKey.startsWith(`${refYear}-`)) {
    return dateKey.slice(5);
  }
  return dateKey;
}

export function formatRelativeTime(isoDate: string | null, nowMs = Date.now()): string {
  if (!isoDate) return "暂无提交";
  const targetMs = Date.parse(isoDate);
  if (!Number.isFinite(targetMs)) return "";
  const diffSec = Math.max(0, Math.round((nowMs - targetMs) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return "昨天";
  if (diffDay < 30) return `${diffDay} 天前`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth} 个月前`;
  return `${Math.floor(diffMonth / 12)} 年前`;
}

export interface RepoDayGroup {
  date: string;
  heading: string;
  commits: RepoCommit[];
  additions: number;
  deletions: number;
  filesChanged: number;
  hasHealth: boolean;
  intense: boolean;
}

export function groupCommitsByDay(
  commits: readonly RepoCommit[],
  referenceDateKey: string,
): RepoDayGroup[] {
  const groups: RepoDayGroup[] = [];
  let current: RepoDayGroup | null = null;

  for (const commit of commits) {
    if (!current || current.date !== commit.date) {
      current = {
        date: commit.date,
        heading: formatDayHeading(commit.date, referenceDateKey),
        commits: [],
        additions: 0,
        deletions: 0,
        filesChanged: 0,
        hasHealth: false,
        intense: false,
      };
      groups.push(current);
    }
    current.commits.push(commit);
    current.additions += commit.additions;
    current.deletions += commit.deletions;
    current.filesChanged += commit.filesChanged;
    if (commit.isHealth) current.hasHealth = true;
  }

  for (const group of groups) {
    group.intense = group.commits.length >= 5;
  }

  return groups;
}
