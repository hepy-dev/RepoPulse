import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, RefreshCw, Undo2 } from "lucide-react";
import { AppHeader, type PrimaryView } from "@/components/pulse/app-header";
import { OverviewPage } from "@/components/pulse/overview-page";
import { RepoDetailPage } from "@/components/pulse/repo-detail-page";
import { WorkspaceTodosPage } from "@/components/pulse/workspace-todos-page";
import { Button } from "@/components/ui/button";
import { SkeletonCard, useDelayedLoading } from "@/components/ui/skeleton-card";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useRepoDetail, useWorkspaceOverview, useWorkspaceTodos } from "@/lib/api";
import { useTheme } from "@/lib/theme";
import type { DensityMode, DetailTab, UserPreferences } from "@/lib/types";

const FALLBACK_PREFS: UserPreferences = {
  cooldownThreshold: 5,
  densityMode: "hybrid",
  pinnedRepos: [],
  hiddenRepos: [],
  extraRepos: [],
};

interface ToastState {
  id: number;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

type AppRoute =
  | { view: "overview" }
  | { view: "todos" }
  | { view: "repo"; repoId: string; tab: DetailTab };

function parseDetailTab(raw: string | null): DetailTab {
  if (raw === "health" || raw === "todo") return raw;
  return "history";
}

function readRouteFromHash(): AppRoute {
  if (typeof window === "undefined") return { view: "overview" };
  const rawHash = window.location.hash;
  if (rawHash === "#/todos" || rawHash.startsWith("#/todos?")) {
    return { view: "todos" };
  }
  const match = /^#\/repo\/([^?]+)(?:\?(.*))?$/.exec(rawHash);
  if (!match) return { view: "overview" };
  try {
    const repoId = decodeURIComponent(match[1]);
    const params = new URLSearchParams(match[2] ?? "");
    return { view: "repo", repoId, tab: parseDetailTab(params.get("tab")) };
  } catch {
    return { view: "overview" };
  }
}

function buildRepoHash(repoId: string, tab: DetailTab): string {
  const encoded = encodeURIComponent(repoId);
  return tab === "history" ? `#/repo/${encoded}` : `#/repo/${encoded}?tab=${tab}`;
}

export function App() {
  const { theme, toggleTheme } = useTheme();
  const [route, setRoute] = useState<AppRoute>(readRouteFromHash);
  const [returnView, setReturnView] = useState<PrimaryView>("overview");
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedRepoId = route.view === "repo" ? route.repoId : null;
  const activePrimaryView: PrimaryView = route.view === "todos" ? "todos" : "overview";

  const overview = useWorkspaceOverview();
  const todos = useWorkspaceTodos(route.view === "todos");
  const detail = useRepoDetail(selectedRepoId);
  const showOverviewSkeleton = useDelayedLoading(overview.loading && !overview.snapshot);

  const totalOpenTodos = useMemo(() => {
    if (route.view === "todos" && todos.snapshot) {
      return todos.snapshot.stats.totalOpenTodos;
    }
    if (overview.snapshot) {
      return overview.snapshot.repos
        .filter((repo) => !repo.hidden)
        .reduce((sum, repo) => sum + repo.todoOpenCount, 0);
    }
    return todos.snapshot?.stats.totalOpenTodos ?? 0;
  }, [route.view, overview.snapshot, todos.snapshot]);

  const preferences = overview.snapshot?.preferences ?? FALLBACK_PREFS;
  const prefsRef = useRef<UserPreferences>(preferences);
  const pendingMutationsRef = useRef(0);

  useEffect(() => {
    if (pendingMutationsRef.current === 0 && overview.snapshot?.preferences) {
      prefsRef.current = overview.snapshot.preferences;
    }
  }, [overview.snapshot?.preferences]);

  const pushToast = useCallback(
    (message: string, options?: { undoLabel?: string; onUndo?: () => void }) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      const id = Date.now();
      setToast({ id, message, undoLabel: options?.undoLabel, onUndo: options?.onUndo });
      toastTimerRef.current = setTimeout(() => {
        setToast((prev) => (prev?.id === id ? null : prev));
        toastTimerRef.current = null;
      }, 5000);
    },
    [],
  );

  useEffect(() => {
    const onHashChange = () => {
      setRoute(readRouteFromHash());
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const selectPrimaryView = useCallback((view: PrimaryView) => {
    setReturnView(view);
    if (view === "todos") {
      setRoute({ view: "todos" });
      window.location.hash = "#/todos";
    } else {
      setRoute({ view: "overview" });
      if (window.location.hash) {
        window.location.hash = "";
      }
    }
    window.scrollTo({ top: 0 });
  }, []);

  const openRepo = useCallback(
    (repoId: string, tab: DetailTab = "history") => {
      if (route.view === "overview" || route.view === "todos") {
        setReturnView(route.view);
      }
      setRoute({ view: "repo", repoId, tab });
      window.location.hash = buildRepoHash(repoId, tab);
      window.scrollTo({ top: 0 });
    },
    [route.view],
  );

  const handleDetailTabChange = useCallback(
    (tab: DetailTab) => {
      if (route.view !== "repo") return;
      const nextHash = buildRepoHash(route.repoId, tab);
      setRoute({ view: "repo", repoId: route.repoId, tab });
      try {
        window.history.replaceState(null, "", nextHash);
      } catch {
        window.location.hash = nextHash;
      }
    },
    [route],
  );

  const goBackFromRepo = useCallback(() => {
    selectPrimaryView(returnView);
  }, [selectPrimaryView, returnView]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !selectedRepoId) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      goBackFromRepo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedRepoId, goBackFromRepo]);

  const handleUpdatePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      prefsRef.current = { ...prefsRef.current, ...patch };
      pendingMutationsRef.current += 1;
      try {
        const nextPrefs = await overview.mutatePreferences(patch);
        if (pendingMutationsRef.current === 1) {
          prefsRef.current = nextPrefs;
        }
        if (selectedRepoId) detail.refresh();
        if (route.view === "todos") todos.refresh();
      } catch {
        overview.refresh();
        pushToast("保存设置失败，请重试");
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [overview, detail, todos, selectedRepoId, route.view, pushToast],
  );

  const toggleRepoListItem = useCallback(
    (field: "pinnedRepos" | "hiddenRepos", repoId: string, shouldInclude: boolean) => {
      const current = prefsRef.current[field];
      const hasItem = current.includes(repoId);
      if (hasItem === shouldInclude) return;
      const next = shouldInclude
        ? [...current, repoId]
        : current.filter((item) => item !== repoId);
      void handleUpdatePreferences({ [field]: next });
    },
    [handleUpdatePreferences],
  );

  const handleDensityChange = useCallback(
    (densityMode: DensityMode) => {
      void handleUpdatePreferences({ densityMode });
    },
    [handleUpdatePreferences],
  );

  const handleTogglePin = useCallback(
    (repoId: string) => {
      const isPinned = prefsRef.current.pinnedRepos.includes(repoId);
      toggleRepoListItem("pinnedRepos", repoId, !isPinned);
      pushToast(isPinned ? `已取消置顶 ${repoId}` : `已置顶 ${repoId}`, {
        undoLabel: "撤销",
        onUndo: () => toggleRepoListItem("pinnedRepos", repoId, isPinned),
      });
    },
    [toggleRepoListItem, pushToast],
  );

  const handleToggleHide = useCallback(
    (repoId: string) => {
      const isHidden = prefsRef.current.hiddenRepos.includes(repoId);
      toggleRepoListItem("hiddenRepos", repoId, !isHidden);
      if (!isHidden && selectedRepoId === repoId) {
        goBackFromRepo();
      }
      pushToast(isHidden ? `已恢复显示 ${repoId}` : `已隐藏 ${repoId}`, {
        undoLabel: "撤销",
        onUndo: () => toggleRepoListItem("hiddenRepos", repoId, isHidden),
      });
    },
    [toggleRepoListItem, pushToast, selectedRepoId, goBackFromRepo],
  );

  const handleAddExtraRepo = useCallback(
    async (repoPath: string) => {
      const result = await overview.addExtraRepo(repoPath);
      prefsRef.current = result.preferences;
      if (route.view === "todos") todos.refresh();
      pushToast(`已添加外部项目 ${result.repo.name}`);
      return result.repo;
    },
    [overview, todos, route.view, pushToast],
  );

  const handleRemoveExtraRepo = useCallback(
    async (repoId: string) => {
      try {
        const result = await overview.removeExtraRepo(repoId);
        prefsRef.current = result.preferences;
        if (selectedRepoId === repoId) {
          goBackFromRepo();
        }
        if (route.view === "todos") todos.refresh();
        const restorePath = result.removedPath;
        pushToast(
          `已移除外部项目 ${repoId}`,
          restorePath
            ? {
                undoLabel: "撤销",
                onUndo: () => {
                  void overview
                    .addExtraRepo(restorePath)
                    .then((restored) => {
                      prefsRef.current = restored.preferences;
                      if (route.view === "todos") todos.refresh();
                      pushToast(`已恢复外部项目 ${restored.repo.name}`);
                    })
                    .catch((err) => {
                      pushToast(err instanceof Error ? err.message : "恢复外部项目失败");
                    });
                },
              }
            : undefined,
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : "移除外部项目失败");
      }
    },
    [overview, todos, selectedRepoId, route.view, goBackFromRepo, pushToast],
  );

  const handleRefresh = useCallback(() => {
    overview.refresh();
    if (route.view === "todos") todos.refresh();
    if (selectedRepoId) detail.refresh();
  }, [overview, todos, detail, route.view, selectedRepoId]);

  return (
    <TooltipProvider delay={180}>
      <div className="min-h-dvh bg-background text-foreground">
        <AppHeader
          activeView={activePrimaryView}
          selectedRepoName={selectedRepoId}
          backLabel={returnView === "todos" ? "待办" : "总览"}
          workspaceRoot={overview.snapshot?.workspaceRoot ?? null}
          visibleRepoCount={overview.snapshot?.stats.visibleRepos ?? 0}
          dueRepoCount={overview.snapshot?.stats.dueRepos ?? 0}
          behindRepoCount={overview.snapshot?.stats.behindRepos ?? 0}
          aheadRepoCount={overview.snapshot?.stats.aheadRepos ?? 0}
          totalOpenTodos={totalOpenTodos}
          preferences={preferences}
          refreshing={overview.refreshing || todos.refreshing || detail.refreshing}
          theme={theme}
          onSelectView={selectPrimaryView}
          onBack={goBackFromRepo}
          onRefresh={handleRefresh}
          onToggleTheme={toggleTheme}
          onUpdatePreferences={(patch) => void handleUpdatePreferences(patch)}
          onAddExtraRepo={handleAddExtraRepo}
          onRemoveExtraRepo={handleRemoveExtraRepo}
        />

      <main className="mx-auto max-w-5xl px-4 py-5 pb-12 sm:px-6">
        {route.view === "repo" ? (
          <RepoDetailPage
            key={route.repoId}
            detail={detail.detail}
            loading={detail.loading}
            error={detail.error}
            activeTab={route.tab}
            cooldownThreshold={preferences.cooldownThreshold}
            onTabChange={handleDetailTabChange}
            onRetry={detail.refresh}
            onTogglePin={handleTogglePin}
            onToggleHide={handleToggleHide}
            onRemoveRepo={(id) => void handleRemoveExtraRepo(id)}
            onNotify={(msg) => pushToast(msg)}
          />
        ) : route.view === "todos" ? (
          <WorkspaceTodosPage
            snapshot={todos.snapshot}
            loading={todos.loading}
            error={todos.error}
            onRetry={todos.refresh}
            onSelectRepo={openRepo}
            onNotify={(msg) => pushToast(msg)}
          />
        ) : overview.error && !overview.snapshot ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-5 text-sm"
          >
            <div className="flex items-center gap-2">
              <CircleAlert aria-hidden="true" className="size-4 text-destructive" />
              <span>{overview.error}</span>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={overview.refresh}>
              <RefreshCw aria-hidden="true" />
              <span>重试</span>
            </Button>
          </div>
        ) : showOverviewSkeleton ? (
          <SkeletonCard rows={7} statusLabel="正在读取工作区 Git 仓库状态" />
        ) : overview.snapshot ? (
          <OverviewPage
            snapshot={overview.snapshot}
            onSelectRepo={openRepo}
            onDensityChange={handleDensityChange}
            onTogglePin={handleTogglePin}
            onHideRepo={handleToggleHide}
            onRemoveRepo={(id) => void handleRemoveExtraRepo(id)}
          />
        ) : null}
      </main>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 bottom-4 z-50 flex items-center gap-2.5 rounded-xl border border-border bg-popover px-3.5 py-2 text-xs text-popover-foreground shadow-md"
        >
          <span>{toast.message}</span>
          {toast.onUndo && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                toast.onUndo?.();
                setToast(null);
              }}
            >
              <Undo2 aria-hidden="true" />
              <span>{toast.undoLabel ?? "撤销"}</span>
            </Button>
          )}
        </div>
      )}
      </div>
    </TooltipProvider>
  );
}
