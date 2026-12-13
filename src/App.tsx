import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, RefreshCw, Undo2 } from "lucide-react";
import { AppHeader } from "@/components/pulse/app-header";
import { OverviewPage } from "@/components/pulse/overview-page";
import { RepoDetailPage } from "@/components/pulse/repo-detail-page";
import { Button } from "@/components/ui/button";
import { SkeletonCard, useDelayedLoading } from "@/components/ui/skeleton-card";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useRepoDetail, useWorkspaceOverview } from "@/lib/api";
import { useTheme } from "@/lib/theme";
import type { DensityMode, UserPreferences } from "@/lib/types";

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

function readRepoIdFromHash(): string | null {
  if (typeof window === "undefined") return null;
  const match = /^#\/repo\/(.+)$/.exec(window.location.hash);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function App() {
  const { theme, toggleTheme } = useTheme();
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(readRepoIdFromHash);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const overview = useWorkspaceOverview();
  const detail = useRepoDetail(selectedRepoId);
  const showOverviewSkeleton = useDelayedLoading(overview.loading && !overview.snapshot);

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
      setSelectedRepoId(readRepoIdFromHash());
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const openRepo = useCallback((repoId: string) => {
    setSelectedRepoId(repoId);
    window.location.hash = `#/repo/${encodeURIComponent(repoId)}`;
    window.scrollTo({ top: 0 });
  }, []);

  const goOverview = useCallback(() => {
    setSelectedRepoId(null);
    if (window.location.hash) {
      window.location.hash = "";
    }
    window.scrollTo({ top: 0 });
  }, []);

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
      goOverview();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedRepoId, goOverview]);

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
      } catch {
        overview.refresh();
        pushToast("保存设置失败，请重试");
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [overview, detail, selectedRepoId, pushToast],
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
        goOverview();
      }
      pushToast(isHidden ? `已恢复显示 ${repoId}` : `已隐藏 ${repoId}`, {
        undoLabel: "撤销",
        onUndo: () => toggleRepoListItem("hiddenRepos", repoId, isHidden),
      });
    },
    [toggleRepoListItem, pushToast, selectedRepoId, goOverview],
  );

  const handleAddExtraRepo = useCallback(
    async (repoPath: string) => {
      const result = await overview.addExtraRepo(repoPath);
      prefsRef.current = result.preferences;
      pushToast(`已添加外部项目 ${result.repo.name}`);
      return result.repo;
    },
    [overview, pushToast],
  );

  const handleRemoveExtraRepo = useCallback(
    async (repoId: string) => {
      try {
        const result = await overview.removeExtraRepo(repoId);
        prefsRef.current = result.preferences;
        if (selectedRepoId === repoId) {
          goOverview();
        }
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
    [overview, selectedRepoId, goOverview, pushToast],
  );

  const handleRefresh = useCallback(() => {
    overview.refresh();
    if (selectedRepoId) detail.refresh();
  }, [overview, detail, selectedRepoId]);

  return (
    <TooltipProvider delay={180}>
      <div className="min-h-dvh bg-background text-foreground">
        <AppHeader
          selectedRepoName={selectedRepoId}
          workspaceRoot={overview.snapshot?.workspaceRoot ?? null}
          visibleRepoCount={overview.snapshot?.stats.visibleRepos ?? 0}
          dueRepoCount={overview.snapshot?.stats.dueRepos ?? 0}
          behindRepoCount={overview.snapshot?.stats.behindRepos ?? 0}
          aheadRepoCount={overview.snapshot?.stats.aheadRepos ?? 0}
          preferences={preferences}
          refreshing={overview.refreshing || detail.refreshing}
          theme={theme}
          onBack={goOverview}
          onRefresh={handleRefresh}
          onToggleTheme={toggleTheme}
          onUpdatePreferences={(patch) => void handleUpdatePreferences(patch)}
          onAddExtraRepo={handleAddExtraRepo}
          onRemoveExtraRepo={handleRemoveExtraRepo}
        />

      <main className="mx-auto max-w-5xl px-4 py-5 pb-12 sm:px-6">
        {selectedRepoId ? (
          <RepoDetailPage
            key={selectedRepoId}
            detail={detail.detail}
            loading={detail.loading}
            error={detail.error}
            cooldownThreshold={preferences.cooldownThreshold}
            onRetry={detail.refresh}
            onTogglePin={handleTogglePin}
            onToggleHide={handleToggleHide}
            onRemoveRepo={(id) => void handleRemoveExtraRepo(id)}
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
