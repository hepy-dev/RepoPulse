import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { RepoActivityHeatmap } from "@/lib/git-analytics";
import type { WorkspaceHeatmap } from "@/lib/types";
import { cn } from "@/lib/utils";

const WEEKDAY_LABELS = ["一", "", "三", "", "五", "", ""] as const;

export function WorkspaceActivityHeatmap({
  heatmap,
  selectedDate,
  onSelectDate,
}: {
  heatmap: WorkspaceHeatmap;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}) {
  const monthByWeek = useMemo(() => {
    const map = new Map<number, string>();
    for (const item of heatmap.monthLabels) map.set(item.weekIndex, item.label);
    return map;
  }, [heatmap.monthLabels]);

  return (
    <div className="grid gap-2 min-w-0">
      <TooltipProvider delay={120}>
        <div className="rp-heatmap-scroll">
          <div className="rp-heatmap-frame">
            <div className="rp-heatmap-months" aria-hidden="true">
              {heatmap.weeks.map((_, weekIndex) => (
                <span key={weekIndex} className="rp-heatmap-month">
                  {monthByWeek.get(weekIndex) ?? ""}
                </span>
              ))}
            </div>

            <div className="rp-heatmap-weekdays" aria-hidden="true">
              {WEEKDAY_LABELS.map((label, dayIndex) => (
                <span key={dayIndex} className="rp-heatmap-weekday">
                  {label}
                </span>
              ))}
            </div>

            <div className="rp-heatmap-grid" role="group" aria-label="近 24 周工作区每日提交活跃度">
              {heatmap.weeks.map((week, weekIndex) => (
                <div key={weekIndex} className="rp-heatmap-week">
                  {week.map((cell) => {
                    if (cell.future) {
                      return (
                        <span
                          key={cell.date}
                          className="rp-heat-cell is-future"
                          aria-hidden="true"
                        />
                      );
                    }
                    const isSelected = selectedDate === cell.date;
                    const hasHealth = cell.healthRepos.length > 0;
                    const topLabel = cell.topRepos
                      .slice(0, 2)
                      .map((r) => `${r.name} ${r.count}`)
                      .join(" · ");
                    const ariaLabel =
                      cell.count > 0
                        ? `${cell.date}，共 ${cell.count} 次提交${topLabel ? `，${topLabel}` : ""}`
                        : `${cell.date}，无提交`;

                    return (
                      <Tooltip key={cell.date}>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={cell.count === 0}
                              aria-label={ariaLabel}
                              aria-pressed={cell.count > 0 ? isSelected : undefined}
                              onClick={() =>
                                onSelectDate(isSelected ? null : cell.date)
                              }
                              className={cn(
                                "rp-heat-cell",
                                `is-level-${cell.level}`,
                                hasHealth && "has-health",
                                isSelected && "is-selected",
                              )}
                            />
                          }
                        />
                        <TooltipContent>
                          <div className="grid gap-0.5 tabular-nums">
                            <span className="font-medium text-foreground">{cell.date}</span>
                            <span className="text-muted-foreground">
                              {cell.count > 0 ? `共 ${cell.count} 次提交` : "当日无提交"}
                            </span>
                            {cell.topRepos.length > 0 && (
                              <span className="text-muted-foreground">
                                {cell.topRepos
                                  .slice(0, 3)
                                  .map((item) => `${item.name} (${item.count})`)
                                  .join(" · ")}
                              </span>
                            )}
                            {hasHealth && (
                              <span className="text-warning">
                                代码体检：{cell.healthRepos.join("、")}
                              </span>
                            )}
                          </div>
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </TooltipProvider>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5">
            <span className="rp-heat-swatch is-level-2 has-health" aria-hidden="true" />
            <span>含体检里程碑</span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5" aria-hidden="true">
          <span>少</span>
          <span className="rp-heat-swatch is-level-0" />
          <span className="rp-heat-swatch is-level-1" />
          <span className="rp-heat-swatch is-level-2" />
          <span className="rp-heat-swatch is-level-3" />
          <span className="rp-heat-swatch is-level-4" />
          <span>多</span>
        </span>
      </div>
    </div>
  );
}

export function RepoDetailHeatmap({
  heatmap,
  selectedDate,
  onSelectDate,
}: {
  heatmap: RepoActivityHeatmap;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}) {
  const monthByWeek = useMemo(() => {
    const map = new Map<number, string>();
    for (const item of heatmap.monthLabels) map.set(item.weekIndex, item.label);
    return map;
  }, [heatmap.monthLabels]);

  return (
    <div className="grid gap-2 min-w-0">
      <TooltipProvider delay={120}>
        <div className="rp-heatmap-scroll">
          <div className="rp-heatmap-frame">
            <div className="rp-heatmap-months" aria-hidden="true">
              {heatmap.weeks.map((_, weekIndex) => (
                <span key={weekIndex} className="rp-heatmap-month">
                  {monthByWeek.get(weekIndex) ?? ""}
                </span>
              ))}
            </div>

            <div className="rp-heatmap-weekdays" aria-hidden="true">
              {WEEKDAY_LABELS.map((label, dayIndex) => (
                <span key={dayIndex} className="rp-heatmap-weekday">
                  {label}
                </span>
              ))}
            </div>

            <div className="rp-heatmap-grid" role="group" aria-label="近 16 周项目每日迭代活跃度">
              {heatmap.weeks.map((week, weekIndex) => (
                <div key={weekIndex} className="rp-heatmap-week">
                  {week.map((cell) => {
                    if (cell.future) {
                      return (
                        <span
                          key={cell.date}
                          className="rp-heat-cell is-future"
                          aria-hidden="true"
                        />
                      );
                    }
                    const isSelected = selectedDate === cell.date;
                    const ariaLabel =
                      cell.count > 0
                        ? `${cell.date}，${cell.count} 次提交${cell.hasHealthCheck ? "，含代码体检" : ""}`
                        : `${cell.date}，无提交`;

                    return (
                      <Tooltip key={cell.date}>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={cell.count === 0}
                              aria-label={ariaLabel}
                              aria-pressed={cell.count > 0 ? isSelected : undefined}
                              onClick={() =>
                                onSelectDate(isSelected ? null : cell.date)
                              }
                              className={cn(
                                "rp-heat-cell",
                                `is-level-${cell.level}`,
                                cell.hasHealthCheck && "has-health",
                                isSelected && "is-selected",
                              )}
                            />
                          }
                        />
                        <TooltipContent>
                          <div className="grid gap-0.5 tabular-nums">
                            <span className="font-medium text-foreground">{cell.date}</span>
                            <span className="text-muted-foreground">
                              {cell.count > 0
                                ? `${cell.count} 次提交${cell.topModule ? ` · ${cell.topModule}` : ""}`
                                : "当日无提交"}
                            </span>
                            {cell.count > 0 && (
                              <span className="text-muted-foreground">
                                +{cell.additions} / -{cell.deletions} 行
                              </span>
                            )}
                            {cell.hasHealthCheck && (
                              <span className="text-warning">当日完成代码体检存档</span>
                            )}
                          </div>
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </TooltipProvider>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="rp-heat-swatch is-level-2 has-health" aria-hidden="true" />
          <span>体检里程碑日</span>
        </span>
        <span className="inline-flex items-center gap-1.5" aria-hidden="true">
          <span>少</span>
          <span className="rp-heat-swatch is-level-0" />
          <span className="rp-heat-swatch is-level-1" />
          <span className="rp-heat-swatch is-level-2" />
          <span className="rp-heat-swatch is-level-3" />
          <span className="rp-heat-swatch is-level-4" />
          <span>多</span>
        </span>
      </div>
    </div>
  );
}
