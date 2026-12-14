import { useMemo, useRef, useState } from "react";
import { EyeOff, Pin, PinOff, Search, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { formatRelativeTime, formatShortDate } from "@/lib/git-analytics";
import type {
  DensityMode,
  DetailTab,
  RepoHealthState,
  RepoSummaryItem,
  WorkspaceOverviewSnapshot,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { WorkspaceActivityHeatmap } from "./activity-heatmap";
import {
  HealthCommitsHeader,
  HealthCommitsHelpButton,
  HealthCommitsValue,
} from "./health-commits-metric";
import {
  isRemoteAttention,
  RemoteSyncBadge,
  remoteSearchKeywords,
} from "./remote-sync-badge";
import { Sparkline } from "./sparkline";

type FilterMode = "all" | "due" | "unsynced" | "active";
type SortMode = "attention" | "recent" | "name";

const COMPACT_GRID_COLS =
  "grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1.35fr)_140px_132px_56px_40px_52px] md:grid-cols-[minmax(0,1.35fr)_96px_140px_132px_56px_40px_52px]";

const DENSITY_OPTIONS = [
  { value: "hybrid" as const, label: "混合" },
  { value: "dense" as const, label: "紧凑" },
  { value: "editorial" as const, label: "卡片" },
];

const SORT_OPTIONS = [
  { value: "attention" as const, label: "关注度" },
  { value: "recent" as const, label: "最近活跃" },
  { value: "name" as const, label: "名称" },
];

function stateMeta(state: RepoHealthState) {
  switch (state) {
    case "due":
      return { text: "建议体检", isWarn: true };
    case "streak":
      return { text: "连续体检", isWarn: false };
    case "cooldown":
      return { text: "冷却中", isWarn: false };
    case "quiet":
      return { text: "低活跃", isWarn: false };
    default:
      return { text: "未曾体检", isWarn: false };
  }
}

function StatusDot({ warn }: { warn: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full",
        warn ? "bg-warning" : "bg-muted-foreground/45",
      )}
    />
  );
}

function RepoQuickActions({
  repo,
  onTogglePin,
  onHide,
  onRemove,
}: {
  repo: RepoSummaryItem;
  onTogglePin: (id: string) => void;
  onHide: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity duration-[var(--ui-dur-fast)] sm:opacity-0 sm:group-hover/repo:opacity-100 sm:group-focus-within/repo:opacity-100">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={repo.pinned ? `取消置顶 ${repo.name}` : `置顶 ${repo.name}`}
        onClick={() => onTogglePin(repo.id)}
      >
        {repo.pinned ? (
          <PinOff aria-hidden="true" className="size-3 text-foreground" />
        ) : (
          <Pin aria-hidden="true" className="size-3 text-muted-foreground" />
        )}
      </Button>
      {repo.source === "manual" ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`移除外部项目 ${repo.name}`}
          onClick={() => onRemove(repo.id)}
        >
          <Trash2 aria-hidden="true" className="size-3 text-muted-foreground" />
        </Button>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`在总览中隐藏 ${repo.name}`}
          onClick={() => onHide(repo.id)}
        >
          <EyeOff aria-hidden="true" className="size-3 text-muted-foreground" />
        </Button>
      )}
    </div>
  );
}

function DueFocusCard({
  repo,
  referenceDate,
  cooldownThreshold,
  onSelect,
  onTogglePin,
  onHide,
  onRemove,
}: {
  repo: RepoSummaryItem;
  referenceDate: string;
  cooldownThreshold: number;
  onSelect: (id: string, tab?: DetailTab) => void;
  onTogglePin: (id: string) => void;
  onHide: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const healthDateShort = formatShortDate(repo.lastHealthDate, referenceDate);

  return (
    <article className="group/repo rp-surface-hover flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <StatusDot warn />
          <Button
            type="button"
            variant="link"
            size="xs"
            onClick={() => onSelect(repo.id)}
            className="h-auto min-w-0 justify-start px-0 text-sm font-semibold text-foreground hover:no-underline"
          >
            <span className="truncate">{repo.name}</span>
          </Button>
          {repo.source === "manual" && (
            <span
              title={repo.path}
              className="shrink-0 whitespace-nowrap rounded bg-surface-sunken px-1 py-0.5 text-xs text-muted-foreground"
            >
              外部
            </span>
          )}
          {repo.pinned && (
            <Pin aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
          )}
          <code className="hidden truncate font-mono text-xs text-muted-foreground sm:inline">
            {repo.branch}
            {repo.dirty ? " · 未提交" : ""}
          </code>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <HealthCommitsValue
            repo={repo}
            cooldownThreshold={cooldownThreshold}
            referenceDate={referenceDate}
            mode="due"
          />
          <RepoQuickActions
            repo={repo}
            onTogglePin={onTogglePin}
            onHide={onHide}
            onRemove={onRemove}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <div className="flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap">
          <span className="truncate">
            {repo.lastHealthDate
              ? `${healthDateShort}${repo.lastHealthLabel ? ` · ${shortHealthLabel(repo.lastHealthLabel)}` : ""}`
              : "未曾体检"}
          </span>
          <span className="shrink-0">· {formatRelativeTime(repo.latestCommitAt)}</span>
          <RemoteSyncBadge remote={repo.remote} mode="compact" className="shrink-0" />
          {repo.todoOpenCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1">
              <span aria-hidden="true">·</span>
              <Button
                type="button"
                variant="link"
                size="xs"
                onClick={() => onSelect(repo.id, "todo")}
                className="h-auto px-0 text-xs font-normal text-muted-foreground hover:text-foreground"
              >
                待办 {repo.todoOpenCount}
              </Button>
            </span>
          )}
        </div>
        <Sparkline bars={repo.sparkline8w} highlight className="hidden shrink-0 sm:block" />
      </div>

      {repo.lastHealthSummary && (
        <p className="truncate text-xs text-muted-foreground">{repo.lastHealthSummary}</p>
      )}
    </article>
  );
}

function EditorialCard({
  repo,
  referenceDate,
  cooldownThreshold,
  onSelect,
  onTogglePin,
  onHide,
  onRemove,
}: {
  repo: RepoSummaryItem;
  referenceDate: string;
  cooldownThreshold: number;
  onSelect: (id: string, tab?: DetailTab) => void;
  onTogglePin: (id: string) => void;
  onHide: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const meta = stateMeta(repo.healthState);
  const healthDateShort = formatShortDate(repo.lastHealthDate, referenceDate);

  return (
    <article className="group/repo rp-surface-hover flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="link"
            size="xs"
            onClick={() => onSelect(repo.id)}
            className="h-auto min-w-0 justify-start px-0 text-sm font-semibold text-foreground hover:no-underline"
          >
            <span className="truncate">{repo.name}</span>
          </Button>
          {repo.source === "manual" && (
            <Badge variant="outline" title={repo.path}>
              外部
            </Badge>
          )}
          {repo.pinned && (
            <Pin aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
          )}
          <code className="truncate font-mono text-xs text-muted-foreground">
            {repo.branch}
            {repo.dirty ? ` · 未提交 ${repo.dirtyCount}` : ""}
          </code>
          <RemoteSyncBadge remote={repo.remote} mode="pill" />
        </div>

        <div className="flex items-center gap-2.5 text-xs whitespace-nowrap tabular-nums">
          <span
            className={cn(
              "inline-flex items-center gap-1.5",
              meta.isWarn ? "font-medium text-warning" : "text-muted-foreground",
            )}
          >
            <StatusDot warn={meta.isWarn} />
            <span>{meta.text}</span>
          </span>
          <span className="text-muted-foreground">
            {formatRelativeTime(repo.latestCommitAt)}
          </span>
          <RepoQuickActions
            repo={repo}
            onTogglePin={onTogglePin}
            onHide={onHide}
            onRemove={onRemove}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            上次体检：
            {repo.lastHealthDate
              ? `${healthDateShort}${repo.lastHealthLabel ? ` · ${repo.lastHealthLabel}` : ""}`
              : "暂无记录"}
          </span>
          <HealthCommitsValue
            repo={repo}
            cooldownThreshold={cooldownThreshold}
            referenceDate={referenceDate}
            mode="inline"
            className={meta.isWarn ? "text-foreground" : undefined}
          />
          {repo.todoOpenCount > 0 && (
            <Button
              type="button"
              variant="link"
              size="xs"
              onClick={() => onSelect(repo.id, "todo")}
              className="h-auto px-0 text-xs font-normal text-muted-foreground hover:text-foreground"
            >
              待办 {repo.todoOpenCount} 项
            </Button>
          )}
        </div>
        <Sparkline bars={repo.sparkline8w} highlight={meta.isWarn} className="hidden sm:block" />
      </div>

      {repo.readError ? (
        <p className="truncate text-xs text-destructive">{repo.readError}</p>
      ) : (repo.lastHealthSummary || repo.latestCommitSubject) && (
        <p className="truncate text-xs text-muted-foreground">
          {repo.lastHealthSummary ?? `最近提交：${repo.latestCommitSubject}`}
        </p>
      )}
    </article>
  );
}

function shortHealthLabel(label: string | null): string | null {
  if (!label) return null;
  if (label.includes("局部积重")) return "局部积重";
  if (label.includes("维护瓶颈")) return "维护瓶颈";
  return label;
}

function CompactRepoRow({
  repo,
  referenceDate,
  cooldownThreshold,
  onSelect,
  onTogglePin,
  onHide,
  onRemove,
}: {
  repo: RepoSummaryItem;
  referenceDate: string;
  cooldownThreshold: number;
  onSelect: (id: string, tab?: DetailTab) => void;
  onTogglePin: (id: string) => void;
  onHide: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const meta = stateMeta(repo.healthState);
  const healthDateShort = formatShortDate(repo.lastHealthDate, referenceDate);
  const compactLabel = shortHealthLabel(repo.lastHealthLabel);

  return (
    <div className={cn("group/repo rp-row-hover px-3 py-2 text-xs", COMPACT_GRID_COLS)}>
      <div className="flex min-w-0 items-center gap-1.5 overflow-hidden sm:gap-2">
        <StatusDot warn={meta.isWarn} />
        <Button
          type="button"
          variant="link"
          size="xs"
          onClick={() => onSelect(repo.id)}
          className="h-auto min-w-0 shrink justify-start px-0 text-xs font-medium text-foreground hover:no-underline"
        >
          <span className="truncate">{repo.name}</span>
        </Button>
        {repo.source === "manual" && (
          <span
            title={repo.path}
            className="shrink-0 whitespace-nowrap rounded bg-surface-sunken px-1 py-0.5 text-xs text-muted-foreground"
          >
            外部
          </span>
        )}
        {repo.pinned && (
          <Pin aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        )}
        <span className="hidden truncate text-muted-foreground sm:inline">
          {formatRelativeTime(repo.latestCommitAt)}
        </span>
        {isRemoteAttention(repo.remote) && (
          <RemoteSyncBadge remote={repo.remote} mode="compact" className="shrink-0 md:hidden" />
        )}
        {repo.dirty && (
          <span className="hidden shrink-0 whitespace-nowrap rounded bg-surface-sunken px-1 py-0.5 text-xs text-muted-foreground lg:inline">
            未提交
          </span>
        )}
      </div>

      <div className="hidden min-w-0 items-center md:flex">
        <RemoteSyncBadge remote={repo.remote} mode="inline" />
      </div>

      {repo.readError ? (
        <span title={repo.readError} className="truncate text-destructive">
          {repo.readError}
        </span>
      ) : (
        <span className="truncate text-muted-foreground tabular-nums">
          {repo.lastHealthDate
            ? `${healthDateShort}${compactLabel ? ` · ${compactLabel}` : ""}`
            : "未曾体检"}
        </span>
      )}

      <HealthCommitsValue
        repo={repo}
        cooldownThreshold={cooldownThreshold}
        referenceDate={referenceDate}
        mode="compact"
      />

      <div className="hidden justify-end sm:flex">
        <Sparkline bars={repo.sparkline8w} highlight={meta.isWarn} />
      </div>

      {repo.todoOpenCount > 0 ? (
        <div className="hidden justify-end sm:flex">
          <Button
            type="button"
            variant="link"
            size="xs"
            aria-label={`查看 ${repo.name} 的 ${repo.todoOpenCount} 项待办`}
            onClick={() => onSelect(repo.id, "todo")}
            className="h-auto px-0 text-xs font-normal text-foreground tabular-nums"
          >
            {repo.todoOpenCount}
          </Button>
        </div>
      ) : (
        <span className="hidden text-right text-muted-foreground tabular-nums sm:block">—</span>
      )}

      <div className="hidden justify-end sm:flex">
        <RepoQuickActions
          repo={repo}
          onTogglePin={onTogglePin}
          onHide={onHide}
          onRemove={onRemove}
        />
      </div>
    </div>
  );
}

export function OverviewPage({
  snapshot,
  onSelectRepo,
  onDensityChange,
  onTogglePin,
  onHideRepo,
  onRemoveRepo,
}: {
  snapshot: WorkspaceOverviewSnapshot;
  onSelectRepo: (repoId: string, tab?: DetailTab) => void;
  onDensityChange: (mode: DensityMode) => void;
  onTogglePin: (repoId: string) => void;
  onHideRepo: (repoId: string) => void;
  onRemoveRepo: (repoId: string) => void;
}) {
  const [filter, setFilter] = useState<FilterMode>("all");
  const [sort, setSort] = useState<SortMode>("attention");
  const [query, setQuery] = useState("");
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const visibleRepos = useMemo(
    () => snapshot.repos.filter((repo) => !repo.hidden),
    [snapshot.repos],
  );

  const selectedDayCell = useMemo(() => {
    if (!selectedDate) return null;
    for (const week of snapshot.heatmap.weeks) {
      const hit = week.find((cell) => cell.date === selectedDate);
      if (hit) return hit;
    }
    return null;
  }, [snapshot.heatmap.weeks, selectedDate]);

  const filterOptions = useMemo(
    () => [
      { value: "all" as const, label: "全部", count: visibleRepos.length },
      {
        value: "due" as const,
        label: "待体检",
        count: visibleRepos.filter((r) => r.healthState === "due").length,
      },
      {
        value: "unsynced" as const,
        label: "待同步",
        count: visibleRepos.filter((r) => isRemoteAttention(r.remote)).length,
      },
      {
        value: "active" as const,
        label: "近 7 天",
        count: visibleRepos.filter((r) => r.commits7d > 0).length,
      },
    ],
    [visibleRepos],
  );

  const filteredRepos = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = visibleRepos.filter((repo) => {
      if (filter === "due" && repo.healthState !== "due") return false;
      if (filter === "unsynced" && !isRemoteAttention(repo.remote)) return false;
      if (filter === "active" && repo.commits7d <= 0) return false;
      if (terms.length > 0) {
        const hay = `${repo.name} ${repo.branch} ${remoteSearchKeywords(repo.remote)} ${repo.lastHealthLabel ?? ""} ${repo.lastHealthSummary ?? ""}`.toLowerCase();
        if (!terms.every((term) => hay.includes(term))) return false;
      }
      return true;
    });

    if (sort === "attention") return list;
    return [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sort === "recent") {
        const da = a.latestCommitAt ?? "";
        const db = b.latestCommitAt ?? "";
        if (da !== db) return db.localeCompare(da);
      }
      return a.name.localeCompare(b.name, "en");
    });
  }, [visibleRepos, filter, sort, query]);

  const density = snapshot.preferences.densityMode;
  const dueInHybrid = useMemo(
    () => filteredRepos.filter((repo) => repo.healthState === "due"),
    [filteredRepos],
  );
  const calmInHybrid = useMemo(
    () => filteredRepos.filter((repo) => repo.healthState !== "due"),
    [filteredRepos],
  );

  const hasSearchOrFilter = filter !== "all" || query.trim().length > 0;

  const topActive30d = useMemo(
    () =>
      [...visibleRepos]
        .filter((repo) => repo.commits30d > 0)
        .sort((a, b) => b.commits30d - a.commits30d || a.name.localeCompare(b.name, "en"))
        .slice(0, 5),
    [visibleRepos],
  );
  const maxActive30d = Math.max(1, topActive30d[0]?.commits30d ?? 1);

  return (
    <div className="rp-fade-in grid gap-5">
      <section className="grid gap-4 rounded-xl border border-border bg-card p-4">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[max-content_minmax(0,1fr)]">
          <div className="grid min-w-0 gap-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">近 24 周工作区脉搏</h2>
              <span className="text-xs text-muted-foreground tabular-nums">
                {snapshot.heatmap.activeDays} 个活跃日 · 近 7 天 {snapshot.stats.commits7d} 次
              </span>
            </div>

            <WorkspaceActivityHeatmap
              heatmap={snapshot.heatmap}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
            />
          </div>

          <div className="grid min-w-0 gap-2.5 border-t border-border pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">近 30 天主力仓库</h2>
              <span className="text-xs text-muted-foreground tabular-nums">
                共 {snapshot.stats.commits30d} 次
              </span>
            </div>

            {topActive30d.length > 0 ? (
              <ul className="grid gap-2">
                {topActive30d.map((repo) => {
                  const pct = Math.max(6, Math.round((repo.commits30d / maxActive30d) * 100));
                  const isDue = repo.healthState === "due";
                  return (
                    <li key={repo.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-xs">
                      <div className="grid min-w-0 gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <Button
                            type="button"
                            variant="link"
                            size="xs"
                            onClick={() => onSelectRepo(repo.id)}
                            className="h-auto min-w-0 justify-start px-0 text-xs font-medium text-foreground hover:no-underline"
                          >
                            <span className="truncate">{repo.name}</span>
                          </Button>
                          <span className="shrink-0 text-muted-foreground tabular-nums">
                            {repo.commits30d} 次
                          </span>
                        </div>
                        <svg
                          viewBox="0 0 100 4"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                          className="h-1 w-full overflow-hidden rounded-full bg-surface-sunken"
                        >
                          <rect
                            x={0}
                            y={0}
                            width={pct}
                            height={4}
                            rx={2}
                            className={isDue ? "fill-warning" : "fill-chart-1"}
                          />
                        </svg>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">近 30 天暂无新的仓库提交记录。</p>
            )}
          </div>
        </div>

        {selectedDayCell && selectedDayCell.count > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-sunken px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono font-medium text-foreground tabular-nums">
                {selectedDayCell.date}
              </span>
              <span className="text-muted-foreground tabular-nums">
                共 {selectedDayCell.count} 次提交
              </span>
              {selectedDayCell.topRepos.map((item) => (
                <Button
                  key={item.name}
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => onSelectRepo(item.name)}
                >
                  <span>{item.name}</span>
                  <span className="text-muted-foreground tabular-nums">{item.count}</span>
                </Button>
              ))}
              {selectedDayCell.healthRepos.length > 0 && (
                <Badge variant="success">
                  体检：{selectedDayCell.healthRepos.join("、")}
                </Badge>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setSelectedDate(null)}
            >
              <X aria-hidden="true" />
              <span>关闭</span>
            </Button>
          </div>
        )}
      </section>

      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="按状态筛选仓库"
            options={filterOptions}
            value={filter}
            onChange={setFilter}
          />
          <div className="relative w-full sm:w-52">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="筛选项目、分支或状态…"
              aria-label="筛选工作区项目"
              className="pr-7 pl-8"
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="清空筛选"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                className="absolute top-1/2 right-1 -translate-y-1/2"
              >
                <X aria-hidden="true" className="size-3" />
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="排序方式"
            options={SORT_OPTIONS}
            value={sort}
            onChange={setSort}
          />
          <SegmentedControl
            label="列表密度模式"
            options={DENSITY_OPTIONS}
            value={density}
            onChange={onDensityChange}
          />
        </div>
      </div>

      {filteredRepos.length === 0 ? (
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            variant={hasSearchOrFilter ? "search" : "projects"}
            title={hasSearchOrFilter ? "没有匹配的项目仓库" : "工作区暂无可展示仓库"}
            description={
              hasSearchOrFilter
                ? "清空关键词或切换筛选状态后可重新查看全部项目。"
                : "在工作区一级目录初始化 Git 仓库，或从右上角设置添加外部项目、恢复隐藏仓库。"
            }
            action={
              hasSearchOrFilter ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setFilter("all");
                    setQuery("");
                  }}
                >
                  显示全部项目
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : density === "hybrid" ? (
        <div className="grid gap-5">
          {dueInHybrid.length > 0 && (
            <section className="grid gap-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <h2 className="font-semibold text-foreground">
                  待关注 · {dueInHybrid.length}
                </h2>
                <span className="inline-flex items-center gap-1 text-muted-foreground tabular-nums">
                  <span>
                    体检后代码提交达到 {snapshot.preferences.cooldownThreshold} 次阈值
                  </span>
                  <HealthCommitsHelpButton
                    cooldownThreshold={snapshot.preferences.cooldownThreshold}
                    align="end"
                  />
                </span>
              </div>
              <div
                className={cn(
                  "grid grid-cols-1 gap-2.5",
                  dueInHybrid.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2",
                )}
              >
                {dueInHybrid.map((repo) => (
                  <DueFocusCard
                    key={repo.id}
                    repo={repo}
                    referenceDate={snapshot.referenceDate}
                    cooldownThreshold={snapshot.preferences.cooldownThreshold}
                    onSelect={onSelectRepo}
                    onTogglePin={onTogglePin}
                    onHide={onHideRepo}
                    onRemove={onRemoveRepo}
                  />
                ))}
              </div>
            </section>
          )}

          {calmInHybrid.length > 0 && (
            <section className="grid gap-2">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <h2 className="font-medium text-muted-foreground">
                  {dueInHybrid.length > 0
                    ? `其余项目 · ${calmInHybrid.length}`
                    : `全部项目 · ${calmInHybrid.length}（均在冷却期内）`}
                </h2>
              </div>
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                <div
                  className={cn(
                    "border-b border-border px-3 py-1.5 text-xs font-medium text-muted-foreground",
                    COMPACT_GRID_COLS,
                  )}
                >
                  <span>项目</span>
                  <span className="hidden md:block">远端</span>
                  <span>上次体检</span>
                  <HealthCommitsHeader
                    cooldownThreshold={snapshot.preferences.cooldownThreshold}
                  />
                  <span className="hidden text-right sm:block">近 8 周</span>
                  <span className="hidden text-right sm:block">待办</span>
                  <span className="hidden text-right sm:block" aria-hidden="true" />
                </div>
                <div className="divide-y divide-border">
                  {calmInHybrid.map((repo) => (
                    <CompactRepoRow
                      key={repo.id}
                      repo={repo}
                      referenceDate={snapshot.referenceDate}
                      cooldownThreshold={snapshot.preferences.cooldownThreshold}
                      onSelect={onSelectRepo}
                      onTogglePin={onTogglePin}
                      onHide={onHideRepo}
                      onRemove={onRemoveRepo}
                    />
                  ))}
                </div>
              </div>
            </section>
          )}
        </div>
      ) : density === "dense" ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div
            className={cn(
              "border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground",
              COMPACT_GRID_COLS,
            )}
          >
            <span>项目</span>
            <span className="hidden md:block">远端</span>
            <span>上次体检</span>
            <HealthCommitsHeader
              cooldownThreshold={snapshot.preferences.cooldownThreshold}
            />
            <span className="hidden text-right sm:block">近 8 周</span>
            <span className="hidden text-right sm:block">待办</span>
            <span className="hidden text-right sm:block" aria-hidden="true" />
          </div>
          <div className="divide-y divide-border">
            {filteredRepos.map((repo) => (
              <CompactRepoRow
                key={repo.id}
                repo={repo}
                referenceDate={snapshot.referenceDate}
                cooldownThreshold={snapshot.preferences.cooldownThreshold}
                onSelect={onSelectRepo}
                onTogglePin={onTogglePin}
                onHide={onHideRepo}
                onRemove={onRemoveRepo}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="grid gap-2.5">
          {filteredRepos.map((repo) => (
            <EditorialCard
              key={repo.id}
              repo={repo}
              referenceDate={snapshot.referenceDate}
              cooldownThreshold={snapshot.preferences.cooldownThreshold}
              onSelect={onSelectRepo}
              onTogglePin={onTogglePin}
              onHide={onHideRepo}
              onRemove={onRemoveRepo}
            />
          ))}
        </div>
      )}
    </div>
  );
}
