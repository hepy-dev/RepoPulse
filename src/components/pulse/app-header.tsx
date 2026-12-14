import { useState, type FormEvent } from "react";
import {
  Activity,
  ArrowLeft,
  Eye,
  FolderPlus,
  Moon,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sun,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { hasNativeBridge, pickDirectoryNative } from "@/lib/clipboard";
import type { ThemeMode } from "@/lib/theme";
import type { UserPreferences } from "@/lib/types";
import { cn } from "@/lib/utils";

const THRESHOLD_OPTIONS = [
  { value: "3", label: "3 次" },
  { value: "5", label: "5 次" },
  { value: "8", label: "8 次" },
  { value: "10", label: "10 次" },
] as const;

function getRepoBaseName(repoPath: string): string {
  const trimmed = repoPath.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export type PrimaryView = "overview" | "todos";

export function AppHeader({
  activeView,
  selectedRepoName,
  backLabel = "总览",
  workspaceRoot,
  visibleRepoCount,
  dueRepoCount,
  behindRepoCount,
  aheadRepoCount,
  totalOpenTodos,
  preferences,
  refreshing,
  theme,
  onSelectView,
  onBack,
  onRefresh,
  onToggleTheme,
  onUpdatePreferences,
  onAddExtraRepo,
  onRemoveExtraRepo,
}: {
  activeView: PrimaryView;
  selectedRepoName: string | null;
  backLabel?: string;
  workspaceRoot: string | null;
  visibleRepoCount: number;
  dueRepoCount: number;
  behindRepoCount: number;
  aheadRepoCount: number;
  totalOpenTodos: number;
  preferences: UserPreferences;
  refreshing: boolean;
  theme: ThemeMode;
  onSelectView: (view: PrimaryView) => void;
  onBack: () => void;
  onRefresh: () => void;
  onToggleTheme: () => void;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
  onAddExtraRepo: (repoPath: string) => Promise<{ id: string; name: string; path: string }>;
  onRemoveExtraRepo: (repoId: string) => Promise<void>;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [extraPath, setExtraPath] = useState("");
  const [extraError, setExtraError] = useState<string | null>(null);
  const [addingExtra, setAddingExtra] = useState(false);
  const [pickingDir, setPickingDir] = useState(false);
  const [removingExtraId, setRemovingExtraId] = useState<string | null>(null);
  const nativePickerAvailable = hasNativeBridge();

  const thresholdStr = String(
    THRESHOLD_OPTIONS.some((opt) => Number(opt.value) === preferences.cooldownThreshold)
      ? preferences.cooldownThreshold
      : 5,
  );

  const navOptions = [
    { value: "overview" as const, label: "总览" },
    {
      value: "todos" as const,
      label: "待办",
      count: totalOpenTodos > 0 ? totalOpenTodos : undefined,
    },
  ];

  async function submitExtraPath(rawPath: string, fromNativePicker = false) {
    const candidate = rawPath.trim();
    if (!candidate || addingExtra) return;
    setAddingExtra(true);
    setExtraError(null);
    try {
      await onAddExtraRepo(candidate);
      setExtraPath("");
    } catch (error) {
      if (fromNativePicker) {
        setExtraPath(candidate);
        setSettingsOpen(true);
      }
      setExtraError(error instanceof Error ? error.message : "添加外部项目失败");
    } finally {
      setAddingExtra(false);
    }
  }

  function handleExtraSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitExtraPath(extraPath, false);
  }

  async function handlePickFolder() {
    if (pickingDir || addingExtra) return;
    setPickingDir(true);
    setExtraError(null);
    try {
      const picked = await pickDirectoryNative();
      if (picked) {
        await submitExtraPath(picked, true);
      }
    } finally {
      setPickingDir(false);
    }
  }

  async function handleRemoveExtra(repoId: string) {
    if (removingExtraId) return;
    setRemovingExtraId(repoId);
    setExtraError(null);
    try {
      await onRemoveExtraRepo(repoId);
    } finally {
      setRemovingExtraId(null);
    }
  }

  return (
    <header className="rp-header sticky top-0 z-30">
      <div className="mx-auto flex h-12 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          {selectedRepoName ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onBack}
                className="-ml-2 text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft aria-hidden="true" />
                <span>{backLabel}</span>
              </Button>
              <span className="text-muted-foreground/50" aria-hidden="true">
                /
              </span>
              <h1 className="truncate text-sm font-semibold text-foreground">
                {selectedRepoName}
              </h1>
            </>
          ) : (
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <div className="flex shrink-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border-control bg-card text-foreground shadow-xs"
                >
                  <Activity className="size-3.5" />
                </span>
                <h1 className="sr-only text-sm font-semibold tracking-tight text-foreground sm:not-sr-only">
                  RepoPulse
                </h1>
              </div>

              <SegmentedControl
                label="主视图切换"
                options={navOptions}
                value={activeView}
                onChange={onSelectView}
              />

              {activeView === "overview" && visibleRepoCount > 0 && (
                <span className="hidden truncate text-xs text-muted-foreground tabular-nums lg:inline">
                  {visibleRepoCount} 个仓库
                  {dueRepoCount > 0 ? ` · ${dueRepoCount} 待体检` : " · 均在冷却期内"}
                  {behindRepoCount > 0 ? ` · ${behindRepoCount} 落后远端` : ""}
                  {aheadRepoCount > 0 ? ` · ${aheadRepoCount} 待推送` : ""}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="刷新仓库状态"
            disabled={refreshing}
            onClick={onRefresh}
            className="size-9 sm:size-7"
          >
            <RefreshCw
              aria-hidden="true"
              className={cn(
                "size-3.5",
                refreshing && "animate-spin motion-reduce:animate-none",
              )}
            />
          </Button>

          <Popover
            open={settingsOpen}
            onOpenChange={(nextOpen) => {
              setSettingsOpen(nextOpen);
              if (!nextOpen) setExtraError(null);
            }}
          >
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="偏好、外部项目与隐藏仓库设置"
                  className="size-9 sm:size-7"
                >
                  <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                </Button>
              }
            />
            <PopoverContent
              align="end"
              className="max-h-[calc(100dvh-5rem)] w-96 max-w-[calc(100vw-2rem)] overflow-y-auto"
            >
              <div className="grid gap-4">
                <div className="grid gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">建议体检阈值</span>
                    <span className="text-muted-foreground tabular-nums">
                      体检后代码提交 ≥ {preferences.cooldownThreshold} 次
                    </span>
                  </div>
                  <SegmentedControl
                    label="代码体检提醒阈值"
                    options={THRESHOLD_OPTIONS}
                    value={thresholdStr}
                    onChange={(next) =>
                      onUpdatePreferences({ cooldownThreshold: Number(next) })
                    }
                  />
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    仅计入改动生产源码的提交，文档、样式、配置与测试不计入。
                  </p>
                </div>

                <div className="grid gap-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-foreground">外部项目</span>
                      <span className="text-muted-foreground tabular-nums">
                        {preferences.extraRepos.length}
                      </span>
                    </div>
                    {nativePickerAvailable && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={pickingDir || addingExtra}
                        onClick={() => void handlePickFolder()}
                      >
                        <FolderPlus aria-hidden="true" />
                        <span>{pickingDir ? "选择中…" : "选择文件夹"}</span>
                      </Button>
                    )}
                  </div>

                  <form onSubmit={handleExtraSubmit} className="flex items-center gap-1.5">
                    <Input
                      value={extraPath}
                      onChange={(event) => {
                        setExtraPath(event.target.value);
                        if (extraError) setExtraError(null);
                      }}
                      placeholder="/path/to/repo 或 ~/..."
                      aria-label="外部 Git 仓库路径"
                      disabled={addingExtra || pickingDir}
                      className="h-7 font-mono"
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      disabled={addingExtra || pickingDir || !extraPath.trim()}
                    >
                      <Plus aria-hidden="true" />
                      <span>{addingExtra ? "添加中" : "添加"}</span>
                    </Button>
                  </form>

                  {extraError && (
                    <p role="alert" className="text-xs text-destructive">
                      {extraError}
                    </p>
                  )}

                  {preferences.extraRepos.length > 0 ? (
                    <ul className="grid max-h-40 gap-1 overflow-y-auto">
                      {preferences.extraRepos.map((repoPath) => {
                        const repoName = getRepoBaseName(repoPath);
                        const isRemoving = removingExtraId === repoName;
                        return (
                          <li
                            key={repoPath}
                            className="flex items-center justify-between gap-2 rounded-md bg-surface-sunken px-2 py-1.5 text-xs"
                          >
                            <div className="grid min-w-0 gap-0.5">
                              <span className="truncate font-medium text-foreground">
                                {repoName}
                              </span>
                              <span
                                title={repoPath}
                                className="truncate font-mono text-muted-foreground"
                              >
                                {repoPath}
                              </span>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              disabled={Boolean(removingExtraId)}
                              aria-label={`移除外部项目 ${repoName}`}
                              onClick={() => void handleRemoveExtra(repoName)}
                            >
                              <Trash2 aria-hidden="true" />
                              <span>{isRemoving ? "移除中" : "移除"}</span>
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      仅扫描手动指定的单个 Git 仓库，不扫描上级或同级目录。
                    </p>
                  )}
                </div>

                <div className="grid gap-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">已隐藏仓库</span>
                    <span className="text-muted-foreground tabular-nums">
                      {preferences.hiddenRepos.length}
                    </span>
                  </div>
                  {preferences.hiddenRepos.length > 0 ? (
                    <ul className="grid max-h-40 gap-1 overflow-y-auto">
                      {preferences.hiddenRepos.map((repoId) => (
                        <li
                          key={repoId}
                          className="flex items-center justify-between gap-2 rounded-md bg-surface-sunken px-2 py-1 text-xs"
                        >
                          <span className="truncate font-mono text-foreground-secondary">
                            {repoId}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() =>
                              onUpdatePreferences({
                                hiddenRepos: preferences.hiddenRepos.filter(
                                  (item) => item !== repoId,
                                ),
                              })
                            }
                          >
                            <Eye aria-hidden="true" />
                            <span>恢复</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      暂无隐藏项。可在项目列表或详情中隐藏参考库或停更仓库。
                    </p>
                  )}
                </div>

                {workspaceRoot && (
                  <div className="grid gap-1 border-t border-border pt-3 text-xs">
                    <span className="font-medium text-foreground">扫描根目录</span>
                    <code className="truncate rounded-md bg-surface-sunken px-2 py-1 font-mono text-muted-foreground">
                      {workspaceRoot}
                    </code>
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
            onClick={onToggleTheme}
            className="size-9 sm:size-7"
          >
            {theme === "dark" ? (
              <Sun aria-hidden="true" className="size-3.5" />
            ) : (
              <Moon aria-hidden="true" className="size-3.5" />
            )}
          </Button>
        </div>
      </div>
    </header>
  );
}
