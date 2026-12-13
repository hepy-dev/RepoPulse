import { useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  FileCode2,
  HeartPulse,
  Search,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  buildRepoHeatmap,
  commitChangeScale,
  commitKindMeta,
  filterCommitsByRange,
  formatRelativeTime,
  groupCommitsByDay,
  matchesRepoCommit,
  resolveReferenceDateKey,
  selectCommitsSinceHealth,
  summarizeCommitKinds,
  summarizeCommitModules,
} from "@/lib/git-analytics";
import type { CommitKind, HistoryRange, RepoCommit } from "@/lib/types";
import { cn } from "@/lib/utils";
import { RepoDetailHeatmap } from "./activity-heatmap";

const STAMP_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "short",
  timeStyle: "short",
  hour12: false,
});

const PAGE_STEP = 60;

function DiffScale({ additions, deletions }: { additions: number; deletions: number }) {
  const blocks = commitChangeScale(additions, deletions);
  return (
    <span
      className="rp-diff-scale"
      aria-label={`新增 ${additions} 行，删除 ${deletions} 行`}
    >
      {blocks.map((block, index) => (
        <span key={index} className={`rp-diff-pip is-${block}`} aria-hidden="true" />
      ))}
    </span>
  );
}

function CommitRow({
  commit,
  open,
  onOpenChange,
  onNotify,
}: {
  commit: RepoCommit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNotify: (msg: string) => void;
}) {
  const kindInfo = commitKindMeta(commit.kind);
  const showRawScope = Boolean(
    commit.scope &&
      commit.scope.toLowerCase() !== commit.module.toLowerCase() &&
      !commit.isHealth,
  );

  return (
    <details
      className={cn(
        "rp-commit-details rp-row-hover",
        commit.isHealth && "is-health",
      )}
      open={open}
      onToggle={(event) => onOpenChange(event.currentTarget.open)}
    >
      <summary className="flex items-center justify-between gap-2.5 px-3 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          {commit.isHealth ? (
            <Badge variant="success" className="shrink-0">
              <HeartPulse aria-hidden="true" className="size-3" />
              <span>代码体检</span>
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className={`rp-kind-badge is-${commit.kind} shrink-0`}
            >
              {kindInfo.shortLabel}
            </Badge>
          )}
          <span className="shrink-0 rounded bg-surface-sunken px-1.5 py-0.5 text-xs text-muted-foreground">
            {commit.module}
          </span>
          {showRawScope && (
            <span className="hidden shrink-0 rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-xs text-muted-foreground sm:inline">
              {commit.scope}
            </span>
          )}
          <h3 className="min-w-0 truncate text-xs font-medium text-foreground">
            {commit.title}
          </h3>
        </div>

        <div className="flex shrink-0 items-center gap-2.5 text-xs text-muted-foreground tabular-nums">
          <span className="hidden items-center gap-2 sm:inline-flex">
            <DiffScale additions={commit.additions} deletions={commit.deletions} />
            <span>{commit.filesChanged} 文件</span>
            {(commit.additions > 0 || commit.deletions > 0) && (
              <span>
                <span className="text-success">+{commit.additions}</span>{" "}
                <span className="text-destructive">-{commit.deletions}</span>
              </span>
            )}
          </span>
          <time
            dateTime={commit.authoredAt}
            title={STAMP_FORMATTER.format(Date.parse(commit.authoredAt))}
            className="whitespace-nowrap"
          >
            {formatRelativeTime(commit.authoredAt)}
          </time>
          <code className="hidden font-mono sm:inline">{commit.shortHash}</code>
          <ChevronRight
            aria-hidden="true"
            className="rp-commit-chevron size-3.5 text-muted-foreground"
          />
        </div>
      </summary>

      {open && (
        <div className="grid gap-3 border-t border-border bg-surface-sunken/40 px-3 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                提交时间：
                <time dateTime={commit.authoredAt}>
                  {STAMP_FORMATTER.format(Date.parse(commit.authoredAt))}
                </time>
              </span>
              <span className="break-all">
                原始主题：<code className="font-mono text-foreground">{commit.rawSubject}</code>
              </span>
            </div>
            <CopyButton
              value={commit.shortHash}
              label={`复制 ${commit.shortHash}`}
              copiedLabel="已复制"
              size="xs"
              onCopied={() => onNotify(`已复制提交编号 ${commit.shortHash}`)}
            />
          </div>

          {commit.body && (
            <p className="whitespace-pre-wrap rounded-lg bg-card px-3 py-2 leading-relaxed text-foreground-secondary">
              {commit.body}
            </p>
          )}

          {commit.files.length > 0 && (
            <div className="grid gap-1.5">
              <p className="font-medium text-muted-foreground">
                改动文件 · {commit.files.length}
              </p>
              <ul className="grid divide-y divide-border rounded-lg border border-border bg-card">
                {commit.files.map((file) => (
                  <li
                    key={file.path}
                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-foreground-secondary">
                      <FileCode2
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="truncate">{file.path}</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-2 tabular-nums text-muted-foreground">
                      {file.binary ? (
                        <span>二进制文件</span>
                      ) : (
                        <>
                          <span className="text-success">+{file.additions}</span>
                          <span className="text-destructive">-{file.deletions}</span>
                          <DiffScale
                            additions={file.additions}
                            deletions={file.deletions}
                          />
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </details>
  );
}

export function RepoHistoryTab({
  commits,
  truncated,
  totalCommits,
  hasHealthAnchor,
  ledgerDate,
  onNotify,
}: {
  commits: readonly RepoCommit[];
  truncated: boolean;
  totalCommits: number;
  hasHealthAnchor: boolean;
  ledgerDate: string | null;
  onNotify: (msg: string) => void;
}) {
  const [range, setRange] = useState<HistoryRange>("30d");
  const [onlySinceHealth, setOnlySinceHealth] = useState(false);
  const [selectedKind, setSelectedKind] = useState<CommitKind | null>(null);
  const [selectedModule, setSelectedModule] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const searchRef = useRef<HTMLInputElement>(null);

  const referenceDate = useMemo(
    () => resolveReferenceDateKey(commits.slice(0, 1).map((c) => c.date)),
    [commits],
  );

  const commitsSinceHealth = useMemo(
    () => (hasHealthAnchor ? selectCommitsSinceHealth(commits, ledgerDate) : []),
    [commits, hasHealthAnchor, ledgerDate],
  );
  const activeOnlySinceHealth = onlySinceHealth && commitsSinceHealth.length > 0;

  const rangeCounts = useMemo(
    () => ({
      "7d": filterCommitsByRange(commits, "7d", referenceDate).length,
      "30d": filterCommitsByRange(commits, "30d", referenceDate).length,
      all: commits.length,
    }),
    [commits, referenceDate],
  );

  const rangeOptions = useMemo(
    () => [
      { value: "7d" as const, label: "近 7 天", count: rangeCounts["7d"] },
      { value: "30d" as const, label: "近 30 天", count: rangeCounts["30d"] },
      { value: "all" as const, label: "全部", count: rangeCounts.all },
    ],
    [rangeCounts],
  );

  const heatmap = useMemo(
    () => buildRepoHeatmap(commits, referenceDate, 16),
    [commits, referenceDate],
  );

  const scopeCommits = useMemo(() => {
    if (selectedDate) return commits.filter((c) => c.date === selectedDate);
    if (activeOnlySinceHealth) return commitsSinceHealth;
    return filterCommitsByRange(commits, range, referenceDate);
  }, [commits, range, referenceDate, selectedDate, activeOnlySinceHealth, commitsSinceHealth]);

  const kindSegments = useMemo(() => summarizeCommitKinds(scopeCommits), [scopeCommits]);
  const moduleSummaries = useMemo(() => summarizeCommitModules(scopeCommits, 8), [scopeCommits]);

  const scopeTotals = useMemo(() => {
    let additions = 0;
    let deletions = 0;
    for (const commit of scopeCommits) {
      additions += commit.additions;
      deletions += commit.deletions;
    }
    return { additions, deletions };
  }, [scopeCommits]);

  const filteredCommits = useMemo(() => {
    return scopeCommits.filter((commit) => {
      if (selectedKind && commit.kind !== selectedKind) return false;
      if (selectedModule && commit.module !== selectedModule) return false;
      return matchesRepoCommit(commit, query);
    });
  }, [scopeCommits, selectedKind, selectedModule, query]);

  const hasFilters = Boolean(
    selectedDate || activeOnlySinceHealth || selectedKind || selectedModule || query.trim(),
  );
  const effectiveLimit =
    hasFilters || range !== "all" ? filteredCommits.length : visibleLimit;
  const visibleCommits = useMemo(
    () => filteredCommits.slice(0, effectiveLimit),
    [filteredCommits, effectiveLimit],
  );
  const remainingCount = Math.max(0, filteredCommits.length - visibleCommits.length);

  const dayGroups = useMemo(
    () => groupCommitsByDay(visibleCommits, referenceDate),
    [visibleCommits, referenceDate],
  );

  function toggleCommitOpen(hash: string, open: boolean) {
    setExpanded((prev) => {
      if (prev.has(hash) === open) return prev;
      const next = new Set(prev);
      if (open) next.add(hash);
      else next.delete(hash);
      return next;
    });
  }

  function clearFilters() {
    setSelectedDate(null);
    setOnlySinceHealth(false);
    setSelectedKind(null);
    setSelectedModule(null);
    setQuery("");
  }

  const scopeHeading = selectedDate
    ? selectedDate
    : activeOnlySinceHealth
      ? "上次体检之后"
      : range === "7d"
        ? "最近 7 天"
        : range === "30d"
          ? "最近 30 天"
          : "全部历史";

  return (
    <div className="rp-fade-in grid gap-4">
      <div className="grid grid-cols-1 gap-5 rounded-xl border border-border bg-card p-4 lg:grid-cols-2">
        <div className="grid min-w-0 content-start gap-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">近 16 周迭代脉搏</h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              {heatmap.activeDays} 个活跃日 · {heatmap.totalCommits} 次提交
              {truncated ? `（总计 ${totalCommits} 次）` : ""}
            </span>
          </div>
          <RepoDetailHeatmap
            heatmap={heatmap}
            selectedDate={selectedDate}
            onSelectDate={(date) => {
              setSelectedDate(date);
              if (date) setOnlySinceHealth(false);
            }}
          />
        </div>

        <div className="grid min-w-0 content-start gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              迭代构成 · {scopeHeading}
            </h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              {scopeCommits.length} 次 ·{" "}
              <span className="text-success">+{scopeTotals.additions}</span> /{" "}
              <span className="text-destructive">-{scopeTotals.deletions}</span>
            </span>
          </div>

          <div className="grid gap-2">
            <svg
              className="rp-kind-bar"
              viewBox="0 0 1000 8"
              preserveAspectRatio="none"
              role="img"
              aria-label={`${scopeHeading}提交类型分布`}
            >
              {kindSegments.map((segment) => (
                <rect
                  key={segment.kind}
                  x={segment.x}
                  y={0}
                  width={segment.width}
                  height={8}
                  className={`rp-kind-seg is-${segment.kind}`}
                />
              ))}
            </svg>

            <div className="flex flex-wrap gap-1" role="group" aria-label="按提交类型筛选">
              {kindSegments.map((segment) => {
                const active = selectedKind === segment.kind;
                return (
                  <Button
                    key={segment.kind}
                    type="button"
                    variant={active ? "secondary" : "ghost"}
                    size="xs"
                    aria-pressed={active}
                    onClick={() =>
                      setSelectedKind((prev) =>
                        prev === segment.kind ? null : segment.kind,
                      )
                    }
                    className={cn(
                      "border",
                      active ? "border-border-control" : "border-transparent",
                    )}
                  >
                    <span
                      className={`rp-kind-dot is-${segment.kind} size-1.5 rounded-full`}
                      aria-hidden="true"
                    />
                    <span>{segment.shortLabel}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {segment.count}
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>

          {moduleSummaries.length > 0 && (
            <div className="grid gap-1.5 border-t border-border pt-2.5">
              <span className="text-xs text-muted-foreground">主要改动模块</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="按模块筛选">
                {moduleSummaries.map((item) => {
                  const active = selectedModule === item.module;
                  return (
                    <Button
                      key={item.module}
                      type="button"
                      variant={active ? "secondary" : "ghost"}
                      size="xs"
                      aria-pressed={active}
                      onClick={() =>
                        setSelectedModule((prev) =>
                          prev === item.module ? null : item.module,
                        )
                      }
                      className={cn(
                        "border",
                        active ? "border-border-control" : "border-border/70",
                      )}
                    >
                      <span>{item.module}</span>
                      <span className="text-muted-foreground tabular-nums">{item.count}</span>
                    </Button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              label="时间范围"
              options={rangeOptions}
              value={range}
              onChange={(next) => {
                setRange(next);
                setSelectedDate(null);
                setOnlySinceHealth(false);
                setVisibleLimit(PAGE_STEP);
              }}
            />

            {commitsSinceHealth.length > 0 && (
              <Button
                type="button"
                variant={activeOnlySinceHealth ? "secondary" : "outline"}
                size="sm"
                aria-pressed={activeOnlySinceHealth}
                onClick={() => {
                  setOnlySinceHealth((prev) => !prev);
                  setSelectedDate(null);
                }}
              >
                <HeartPulse aria-hidden="true" className="size-3.5" />
                <span>仅看体检后 ({commitsSinceHealth.length})</span>
              </Button>
            )}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索主题、模块、文件或编号…"
              aria-label="搜索迭代记录"
              className="pr-7 pl-8"
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="清空搜索"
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

        {hasFilters && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-sunken px-3 py-1.5 text-xs"
            role="status"
          >
            <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground tabular-nums">
              <span>匹配 {filteredCommits.length} 次提交</span>
              {selectedDate && <Badge variant="secondary">日期：{selectedDate}</Badge>}
              {activeOnlySinceHealth && <Badge variant="warning">上次体检之后</Badge>}
              {selectedKind && (
                <Badge variant="secondary">
                  类型：{commitKindMeta(selectedKind).label}
                </Badge>
              )}
              {selectedModule && <Badge variant="secondary">模块：{selectedModule}</Badge>}
            </div>
            <Button type="button" variant="ghost" size="xs" onClick={clearFilters}>
              <X aria-hidden="true" />
              <span>清除筛选</span>
            </Button>
          </div>
        )}

        {dayGroups.length > 0 ? (
          <div className="grid gap-4 pt-1">
            {dayGroups.map((group) => (
              <section
                key={group.date}
                className="grid gap-2"
                aria-label={`${group.heading}，${group.commits.length} 次提交`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-2 rounded-full",
                        group.hasHealth ? "bg-success" : "bg-border-control",
                      )}
                    />
                    <h2 className="text-xs font-semibold text-foreground">
                      {group.heading}
                    </h2>
                    <Badge variant={group.intense ? "warning" : "secondary"}>
                      {group.commits.length} 次
                    </Badge>
                  </div>
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                    <span>{group.filesChanged} 处文件改动</span>
                    <span className="text-success">+{group.additions}</span>
                    <span className="text-destructive">-{group.deletions}</span>
                  </span>
                </div>

                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                  {group.commits.map((commit) => (
                    <li key={commit.hash}>
                      <CommitRow
                        commit={commit}
                        open={expanded.has(commit.hash)}
                        onOpenChange={(open) => toggleCommitOpen(commit.hash, open)}
                        onNotify={onNotify}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            {remainingCount > 0 && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_STEP)}
                >
                  展开更早记录（剩余 {remainingCount} 条）
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-card">
            <EmptyState
              variant="search"
              compact
              title={hasFilters ? "没有符合条件的迭代记录" : "该时间范围内暂无提交"}
              description={
                hasFilters
                  ? "调整搜索关键词或清空筛选条件即可查看全部记录。"
                  : "切换为「全部」查看更早的提交历史。"
              }
              action={
                hasFilters ? (
                  <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                    清除筛选
                  </Button>
                ) : range !== "all" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setRange("all")}
                  >
                    查看全部历史
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}
