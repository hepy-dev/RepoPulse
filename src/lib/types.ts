export type CommitKind = "feat" | "fix" | "refactor" | "perf" | "chore";

export type HistoryRange = "7d" | "30d" | "all";

export type DiffScaleBlock = "add" | "del" | "empty";

export type DensityMode = "hybrid" | "dense" | "editorial";

export type DetailTab = "history" | "health" | "todo";

export type RepoSource = "workspace" | "manual";

export type RepoHealthState = "due" | "streak" | "cooldown" | "quiet" | "never";

export type HealthBadgeTone = "healthy" | "incremental" | "warning" | "danger" | "neutral";

export type RemoteSyncState =
  | "synced"
  | "ahead"
  | "behind"
  | "diverged"
  | "no-upstream"
  | "no-remote"
  | "gone";

export interface RepoRemoteStatus {
  state: RemoteSyncState;
  hasRemote: boolean;
  remotes: string[];
  upstream: string | null;
  ahead: number;
  behind: number;
  lastFetchAt: string | null;
}

export interface CommitFileChange {
  path: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface RepoCommit {
  hash: string;
  shortHash: string;
  authoredAt: string;
  date: string;
  rawSubject: string;
  title: string;
  body: string;
  kind: CommitKind;
  rawType: string | null;
  scope: string | null;
  module: string;
  isHealth: boolean;
  hasProdCode: boolean;
  files: CommitFileChange[];
  filesChanged: number;
  additions: number;
  deletions: number;
}

export interface HealthLedgerEntry {
  date: string | null;
  statusLabel: string | null;
  statusTone: HealthBadgeTone;
  metricsSummary: string | null;
  landed: string | null;
  deferred: string | null;
  rawLine: string;
}

export interface HealthLedgerData {
  exists: boolean;
  updatedAt: string | null;
  rawMarkdown: string;
  exemptions: string[];
  entries: HealthLedgerEntry[];
  latest: HealthLedgerEntry | null;
  parseDegraded: boolean;
}

export interface TodoSectionItem {
  title: string;
  body: string;
}

export interface TodoLedgerData {
  exists: boolean;
  updatedDate: string | null;
  rawMarkdown: string;
  openCount: number;
  completedCount: number;
  openItems: TodoSectionItem[];
  completedItems: TodoSectionItem[];
  parseDegraded: boolean;
}

export interface LastHealthMarker {
  hash: string;
  shortHash: string;
  date: string;
  authoredAt: string;
  subject: string;
}

export interface RepoSummaryItem {
  id: string;
  name: string;
  path: string;
  source: RepoSource;
  branch: string;
  remote: RepoRemoteStatus;
  dirty: boolean;
  dirtyCount: number;
  totalCommits: number;
  latestCommitAt: string | null;
  latestCommitDate: string | null;
  latestCommitSubject: string | null;
  commits7d: number;
  commits30d: number;
  sparkline8w: number[];
  hasHealthLedger: boolean;
  healthState: RepoHealthState;
  lastHealthDate: string | null;
  lastHealthLabel: string | null;
  lastHealthTone: HealthBadgeTone;
  lastHealthSummary: string | null;
  lastHealthCommit: LastHealthMarker | null;
  healthCommitCount: number;
  prodCommitsSinceHealth: number;
  totalCommitsSinceHealth: number;
  additionsSinceHealth: number;
  deletionsSinceHealth: number;
  tailHealthStreak: number;
  todoExists: boolean;
  todoOpenCount: number;
  pinned: boolean;
  hidden: boolean;
  readError: string | null;
}

export interface WorkspaceHeatmapCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
  topRepos: Array<{ name: string; count: number }>;
  healthRepos: string[];
}

export interface HeatmapMonthLabel {
  weekIndex: number;
  label: string;
}

export interface WorkspaceHeatmap {
  weeks: WorkspaceHeatmapCell[][];
  monthLabels: HeatmapMonthLabel[];
  activeDays: number;
  totalCommits: number;
  maxDayCommits: number;
  startDate: string;
  endDate: string;
}

export interface UserPreferences {
  cooldownThreshold: number;
  densityMode: DensityMode;
  pinnedRepos: string[];
  hiddenRepos: string[];
  extraRepos: string[];
}

export interface WorkspaceOverviewSnapshot {
  workspaceRoot: string;
  scannedAt: string;
  referenceDate: string;
  preferences: UserPreferences;
  stats: {
    totalRepos: number;
    visibleRepos: number;
    hiddenRepos: number;
    dueRepos: number;
    behindRepos: number;
    aheadRepos: number;
    active7dRepos: number;
    commits7d: number;
    commits30d: number;
  };
  heatmap: WorkspaceHeatmap;
  repos: RepoSummaryItem[];
}

export interface RepoDetailSnapshot {
  summary: RepoSummaryItem;
  truncated: boolean;
  commits: RepoCommit[];
  healthLedger: HealthLedgerData;
  todoLedger: TodoLedgerData;
}

export interface WorkspaceRepoTodoItem {
  repoId: string;
  repoName: string;
  repoPath: string;
  source: RepoSource;
  branch: string;
  pinned: boolean;
  latestCommitAt: string | null;
  todoLedger: TodoLedgerData;
}

export interface WorkspaceTodosSnapshot {
  workspaceRoot: string;
  scannedAt: string;
  referenceDate: string;
  stats: {
    visibleRepos: number;
    reposWithLedger: number;
    reposWithOpenTodos: number;
    totalOpenTodos: number;
    totalCompletedTodos: number;
  };
  items: WorkspaceRepoTodoItem[];
}
