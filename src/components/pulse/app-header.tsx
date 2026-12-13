import {
  Activity,
  ArrowLeft,
  Eye,
  Moon,
  RefreshCw,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { ThemeMode } from "@/lib/theme";
import type { UserPreferences } from "@/lib/types";
import { cn } from "@/lib/utils";

const THRESHOLD_OPTIONS = [
  { value: "3", label: "3 次" },
  { value: "5", label: "5 次" },
  { value: "8", label: "8 次" },
  { value: "10", label: "10 次" },
] as const;

export function AppHeader({
  selectedRepoName,
  workspaceRoot,
  visibleRepoCount,
  dueRepoCount,
  behindRepoCount,
  aheadRepoCount,
  preferences,
  refreshing,
  theme,
  onBack,
  onRefresh,
  onToggleTheme,
  onUpdatePreferences,
}: {
  selectedRepoName: string | null;
  workspaceRoot: string | null;
  visibleRepoCount: number;
  dueRepoCount: number;
  behindRepoCount: number;
  aheadRepoCount: number;
  preferences: UserPreferences;
  refreshing: boolean;
  theme: ThemeMode;
  onBack: () => void;
  onRefresh: () => void;
  onToggleTheme: () => void;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
}) {
  const thresholdStr = String(
    THRESHOLD_OPTIONS.some((opt) => Number(opt.value) === preferences.cooldownThreshold)
      ? preferences.cooldownThreshold
      : 5,
  );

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
                <span>总览</span>
              </Button>
              <span className="text-muted-foreground/50" aria-hidden="true">
                /
              </span>
              <h1 className="truncate text-sm font-semibold text-foreground">
                {selectedRepoName}
              </h1>
            </>
          ) : (
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border-control bg-card text-foreground shadow-xs"
              >
                <Activity className="size-3.5" />
              </span>
              <div className="flex min-w-0 items-baseline gap-2.5">
                <h1 className="text-sm font-semibold tracking-tight text-foreground">
                  RepoPulse
                </h1>
                {visibleRepoCount > 0 && (
                  <span className="hidden truncate text-xs text-muted-foreground tabular-nums sm:inline">
                    {visibleRepoCount} 个仓库
                    {dueRepoCount > 0 ? ` · ${dueRepoCount} 待体检` : " · 均在冷却期内"}
                    {behindRepoCount > 0 ? ` · ${behindRepoCount} 落后远端` : ""}
                    {aheadRepoCount > 0 ? ` · ${aheadRepoCount} 待推送` : ""}
                  </span>
                )}
              </div>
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

          <Popover>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="偏好与隐藏仓库设置"
                  className="size-9 sm:size-7"
                >
                  <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                </Button>
              }
            />
            <PopoverContent align="end" className="w-80">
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
