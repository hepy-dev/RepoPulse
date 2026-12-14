import { useMemo } from "react";
import {
  CircleAlert,
  Eye,
  EyeOff,
  FolderOpen,
  GitBranch,
  Pin,
  PinOff,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonCard, useDelayedLoading } from "@/components/ui/skeleton-card";
import { revealRepoInFinder } from "@/lib/api";
import { formatRelativeTime } from "@/lib/git-analytics";
import type { DetailTab, RepoDetailSnapshot, RepoHealthState } from "@/lib/types";
import { formatRemoteMetaNote, RemoteSyncBadge } from "./remote-sync-badge";
import { RepoHealthTab } from "./repo-health-tab";
import { RepoHistoryTab } from "./repo-history-tab";
import { RepoTodoTab } from "./repo-todo-tab";

function stateBadgeMeta(state: RepoHealthState) {
  switch (state) {
    case "due":
      return { label: "建议体检", variant: "warning" as const };
    case "streak":
      return { label: "连续体检", variant: "success" as const };
    case "cooldown":
      return { label: "冷却中", variant: "secondary" as const };
    case "quiet":
      return { label: "低活跃", variant: "outline" as const };
    default:
      return { label: "未曾体检", variant: "outline" as const };
  }
}

export function RepoDetailPage({
  detail,
  loading,
  error,
  activeTab,
  cooldownThreshold,
  onTabChange,
  onRetry,
  onTogglePin,
  onToggleHide,
  onRemoveRepo,
  onNotify,
}: {
  detail: RepoDetailSnapshot | null;
  loading: boolean;
  error: string | null;
  activeTab: DetailTab;
  cooldownThreshold: number;
  onTabChange: (tab: DetailTab) => void;
  onRetry: () => void;
  onTogglePin: (repoId: string) => void;
  onToggleHide: (repoId: string) => void;
  onRemoveRepo: (repoId: string) => void;
  onNotify: (message: string) => void;
}) {
  const showSkeleton = useDelayedLoading(loading && !detail);

  const healthCommits = useMemo(
    () => (detail?.commits ?? []).filter((commit) => commit.isHealth),
    [detail],
  );

  if (showSkeleton) {
    return <SkeletonCard rows={6} statusLabel="正在读取项目迭代与体检台账" />;
  }

  if (error && !detail) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-5 text-sm"
      >
        <div className="flex items-center gap-2 text-foreground">
          <CircleAlert aria-hidden="true" className="size-4 text-destructive" />
          <span>{error}</span>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          <span>重试</span>
        </Button>
      </div>
    );
  }

  if (!detail) return null;

  const { summary, commits, healthLedger, todoLedger, truncated } = detail;
  const stateBadge = stateBadgeMeta(summary.healthState);
  const healthPrompt = `请对 ${summary.path} 执行一次只读代码体检`;

  const tabOptions = [
    { value: "history" as const, label: "迭代记录", count: commits.length },
    { value: "health" as const, label: "体检台账", count: healthLedger.entries.length },
    { value: "todo" as const, label: "项目待办", count: todoLedger.openCount },
  ];

  async function handleReveal(target: "repo" | "todo" = "repo") {
    try {
      await revealRepoInFinder(summary.id, target);
    } catch {
      onNotify(
        target === "todo" ? "无法在 Finder 中定位 TODO.md" : "无法在 Finder 中定位该目录",
      );
    }
  }

  return (
    <div className="rp-fade-in grid gap-4">
      <section className="grid gap-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="grid min-w-0 flex-1 gap-1.5">
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-foreground">{summary.name}</h2>
              {summary.source === "manual" && <Badge variant="outline">外部项目</Badge>}
              <Badge variant={stateBadge.variant}>{stateBadge.label}</Badge>
              <span className="inline-flex items-center gap-1 rounded-md bg-surface-sunken px-2 py-0.5 font-mono text-xs text-muted-foreground">
                <GitBranch aria-hidden="true" className="size-3" />
                <span>{summary.branch}</span>
              </span>
              <RemoteSyncBadge remote={summary.remote} mode="pill" />
              {summary.dirty && (
                <Badge variant="outline">未提交 {summary.dirtyCount}</Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
              <span>
                上次体检：
                {summary.lastHealthDate
                  ? `${summary.lastHealthDate}${summary.lastHealthLabel ? ` · ${summary.lastHealthLabel}` : ""}`
                  : "暂无记录"}
              </span>
              <span
                className={
                  summary.healthState === "due" ? "font-medium text-warning" : undefined
                }
              >
                体检后 {summary.prodCommitsSinceHealth} 次代码提交（共{" "}
                {summary.totalCommitsSinceHealth} 次）
              </span>
              <span>最近提交于 {formatRelativeTime(summary.latestCommitAt)}</span>
              <span>{formatRemoteMetaNote(summary.remote)}</span>
              {summary.todoOpenCount > 0 && <span>待办 {summary.todoOpenCount} 项</span>}
            </div>

            {summary.source === "manual" && (
              <code className="truncate font-mono text-xs text-muted-foreground">
                {summary.path}
              </code>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <CopyButton
              value={healthPrompt}
              label="复制体检口令"
              copiedLabel="已复制口令"
              size="sm"
              onCopied={() => onNotify(`已复制 ${summary.name} 的体检口令`)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(summary.readError)}
              onClick={() => void handleReveal()}
            >
              <FolderOpen aria-hidden="true" />
              <span>Finder</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={summary.pinned ? "取消置顶" : "置顶该项目"}
              onClick={() => onTogglePin(summary.id)}
            >
              {summary.pinned ? (
                <PinOff aria-hidden="true" className="size-3.5" />
              ) : (
                <Pin aria-hidden="true" className="size-3.5" />
              )}
            </Button>
            {summary.source === "manual" ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="移除外部项目"
                onClick={() => onRemoveRepo(summary.id)}
              >
                <Trash2 aria-hidden="true" className="size-3.5" />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={summary.hidden ? "恢复在总览中显示" : "在总览中隐藏该项目"}
                onClick={() => onToggleHide(summary.id)}
              >
                {summary.hidden ? (
                  <Eye aria-hidden="true" className="size-3.5" />
                ) : (
                  <EyeOff aria-hidden="true" className="size-3.5" />
                )}
              </Button>
            )}
          </div>
        </div>
      </section>

      {summary.readError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-xs"
        >
          <div className="flex min-w-0 items-center gap-2 text-foreground">
            <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-destructive" />
            <span className="truncate">{summary.readError}</span>
          </div>
          {summary.source === "manual" && (
            <Button
              type="button"
              variant="destructive"
              size="xs"
              onClick={() => onRemoveRepo(summary.id)}
            >
              <Trash2 aria-hidden="true" />
              <span>移除外部项目</span>
            </Button>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <SegmentedControl
          label="项目详情分区"
          options={tabOptions}
          value={activeTab}
          onChange={onTabChange}
        />
      </div>

      {activeTab === "history" && (
        <RepoHistoryTab
          commits={commits}
          truncated={truncated}
          totalCommits={summary.totalCommits}
          hasHealthAnchor={Boolean(summary.lastHealthCommit || healthLedger.latest?.date)}
          ledgerDate={healthLedger.latest?.date ?? null}
          onNotify={onNotify}
        />
      )}

      {activeTab === "health" && (
        <RepoHealthTab
          summary={summary}
          ledger={healthLedger}
          healthCommits={healthCommits}
          cooldownThreshold={cooldownThreshold}
        />
      )}

      {activeTab === "todo" && (
        <RepoTodoTab
          ledger={todoLedger}
          repoName={summary.name}
          onRevealTodo={todoLedger.exists ? () => void handleReveal("todo") : undefined}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
