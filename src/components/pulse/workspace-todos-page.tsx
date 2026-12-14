import { useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  CircleAlert,
  FolderOpen,
  Pin,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonCard, useDelayedLoading } from "@/components/ui/skeleton-card";
import { revealRepoInFinder } from "@/lib/api";
import { formatShortDate } from "@/lib/git-analytics";
import type {
  DetailTab,
  TodoSectionItem,
  WorkspaceRepoTodoItem,
  WorkspaceTodosSnapshot,
} from "@/lib/types";
import { MarkdownView } from "./markdown-view";
import { TodoCompletedItemsList, TodoOpenItemsList } from "./repo-todo-tab";

type TodoFilterMode = "active" | "all";

interface FilteredTodoGroup {
  item: WorkspaceRepoTodoItem;
  openItems: TodoSectionItem[];
  completedItems: TodoSectionItem[];
  autoExpandCompleted: boolean;
}

function matchesAllTerms(text: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const hay = text.toLowerCase();
  return terms.every((term) => hay.includes(term));
}

function hasActiveTodos(item: WorkspaceRepoTodoItem): boolean {
  return item.todoLedger.openCount > 0 || item.todoLedger.parseDegraded;
}

export function WorkspaceTodosPage({
  snapshot,
  loading,
  error,
  onRetry,
  onSelectRepo,
  onNotify,
}: {
  snapshot: WorkspaceTodosSnapshot | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectRepo: (repoId: string, tab?: DetailTab) => void;
  onNotify: (message: string) => void;
}) {
  const [filter, setFilter] = useState<TodoFilterMode>("active");
  const [query, setQuery] = useState("");
  const [revealingRepoId, setRevealingRepoId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const showSkeleton = useDelayedLoading(loading && !snapshot);

  const items = snapshot?.items ?? [];

  const activeRepoCount = useMemo(
    () => items.filter((item) => hasActiveTodos(item)).length,
    [items],
  );

  const filterOptions = useMemo(
    () => [
      { value: "active" as const, label: "待办中", count: activeRepoCount },
      { value: "all" as const, label: "全部建档", count: items.length },
    ],
    [activeRepoCount, items.length],
  );

  const filteredGroups = useMemo<FilteredTodoGroup[]>(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const scoped = filter === "active" ? items.filter((item) => hasActiveTodos(item)) : items;
    const result: FilteredTodoGroup[] = [];

    for (const item of scoped) {
      const { todoLedger } = item;
      if (terms.length === 0) {
        result.push({
          item,
          openItems: todoLedger.openItems,
          completedItems: todoLedger.completedItems,
          autoExpandCompleted: false,
        });
        continue;
      }

      const repoMatches = matchesAllTerms(`${item.repoName} ${item.branch}`, terms);
      if (repoMatches) {
        result.push({
          item,
          openItems: todoLedger.openItems,
          completedItems: todoLedger.completedItems,
          autoExpandCompleted: false,
        });
        continue;
      }

      if (todoLedger.parseDegraded) {
        if (matchesAllTerms(`${item.repoName} ${todoLedger.rawMarkdown}`, terms)) {
          result.push({
            item,
            openItems: [],
            completedItems: [],
            autoExpandCompleted: false,
          });
        }
        continue;
      }

      const matchedOpen = todoLedger.openItems.filter((entry) =>
        matchesAllTerms(`${item.repoName} ${entry.title} ${entry.body}`, terms),
      );
      const matchedCompleted = todoLedger.completedItems.filter((entry) =>
        matchesAllTerms(`${item.repoName} ${entry.title} ${entry.body}`, terms),
      );

      if (matchedOpen.length > 0 || matchedCompleted.length > 0) {
        result.push({
          item,
          openItems: matchedOpen,
          completedItems: matchedCompleted,
          autoExpandCompleted: matchedOpen.length === 0 && matchedCompleted.length > 0,
        });
      }
    }

    return result;
  }, [items, filter, query]);

  if (showSkeleton) {
    return <SkeletonCard rows={6} statusLabel="正在汇总各项目待办清单" />;
  }

  if (error && !snapshot) {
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

  if (!snapshot) return null;

  const hasQuery = query.trim().length > 0;
  const { stats, referenceDate } = snapshot;

  async function handleRevealTodo(item: WorkspaceRepoTodoItem) {
    if (revealingRepoId) return;
    setRevealingRepoId(item.repoId);
    try {
      await revealRepoInFinder(item.repoId, "todo");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `无法在 Finder 中定位 ${item.repoName} 的 TODO.md`);
    } finally {
      setRevealingRepoId(null);
    }
  }

  return (
    <div className="rp-fade-in grid gap-5">
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="按待办状态筛选项目"
            options={filterOptions}
            value={filter}
            onChange={setFilter}
          />
          <div className="relative w-full sm:w-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索项目或待办内容…"
              aria-label="搜索项目待办"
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

        <p className="text-xs text-muted-foreground tabular-nums">
          {stats.reposWithLedger > 0
            ? `${stats.reposWithOpenTodos} 个项目待办 · 共 ${stats.totalOpenTodos} 项未完成`
            : `已扫描 ${stats.visibleRepos} 个项目`}
        </p>
      </div>

      {filteredGroups.length === 0 ? (
        <div className="rounded-xl border border-border bg-card">
          {hasQuery ? (
            <EmptyState
              variant="search"
              title="没有匹配的待办"
              description="调整关键词或切换到全部建档后重试。"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                >
                  重置筛选
                </Button>
              }
            />
          ) : items.length === 0 ? (
            <EmptyState
              variant="inbox"
              title="还没有项目待办"
              description="项目根目录创建 TODO.md 后会自动汇聚在这里。"
            />
          ) : (
            <EmptyState
              variant="inbox"
              title="所有项目待办均已清空"
              description="切换到全部建档可回顾近期完成记录。"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setFilter("all")}
                >
                  查看全部建档
                </Button>
              }
            />
          )}
        </div>
      ) : (
        <div className="grid gap-3.5">
          {filteredGroups.map(({ item, openItems, completedItems, autoExpandCompleted }) => {
            const { todoLedger } = item;
            const updatedShort = formatShortDate(todoLedger.updatedDate, referenceDate);

            return (
              <article
                key={item.repoId}
                className="overflow-hidden rounded-xl border border-border bg-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <Button
                      type="button"
                      variant="link"
                      size="xs"
                      onClick={() => onSelectRepo(item.repoId, "todo")}
                      className="h-auto min-w-0 justify-start px-0 text-sm font-semibold text-foreground hover:no-underline"
                    >
                      <span className="truncate">{item.repoName}</span>
                    </Button>
                    {item.source === "manual" && (
                      <Badge variant="outline" title={item.repoPath}>
                        外部
                      </Badge>
                    )}
                    {item.pinned && (
                      <Pin aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
                    )}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {todoLedger.parseDegraded
                        ? "原文格式"
                        : todoLedger.openCount > 0
                          ? `${todoLedger.openCount} 项待办`
                          : "已清空"}
                      {updatedShort ? ` · 更新于 ${updatedShort}` : ""}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={revealingRepoId === item.repoId}
                      aria-label={`在 Finder 中定位 ${item.repoName} 的 TODO.md`}
                      onClick={() => void handleRevealTodo(item)}
                    >
                      <FolderOpen aria-hidden="true" />
                      <span>TODO.md</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-label={`查看 ${item.repoName} 项目详情`}
                      onClick={() => onSelectRepo(item.repoId, "todo")}
                    >
                      <span>详情</span>
                      <ArrowUpRight aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                <div className="px-4 py-3">
                  {todoLedger.parseDegraded ? (
                    <MarkdownView content={todoLedger.rawMarkdown} />
                  ) : (
                    <div className="grid gap-2">
                      {openItems.length > 0 ? (
                        <TodoOpenItemsList
                          items={openItems}
                          repoName={item.repoName}
                          onCopied={() => onNotify(`已复制 ${item.repoName} 的待办内容`)}
                          onCopyError={() => onNotify("复制失败，请重试")}
                        />
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          {hasQuery ? "未完成项无匹配结果。" : "当前没有未完成待办。"}
                        </p>
                      )}

                      {completedItems.length > 0 && (
                        <details
                          key={`${item.repoId}-${autoExpandCompleted ? "open" : "closed"}`}
                          open={autoExpandCompleted}
                          className="rp-commit-details border-t border-border pt-2.5"
                        >
                          <summary className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span className="tabular-nums">
                              近期完成记录 · {completedItems.length} 项
                            </span>
                            <ChevronRight
                              aria-hidden="true"
                              className="rp-commit-chevron size-3.5 text-muted-foreground"
                            />
                          </summary>
                          <TodoCompletedItemsList items={completedItems} />
                        </details>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
