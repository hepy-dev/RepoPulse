import { useMemo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { RepoActivityHeatmap } from "@/lib/git-analytics";
import type { HeatmapMonthLabel, WorkspaceHeatmap } from "@/lib/types";
import { cn } from "@/lib/utils";

const WEEKDAY_LABELS = ["一", "", "三", "", "五", "", ""] as const;

interface BaseHeatmapCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
}

function ActivityHeatmapFrame<TCell extends BaseHeatmapCell>({
  weeks,
  monthLabels,
  gridAriaLabel,
  healthLegendLabel,
  selectedDate,
  onSelectDate,
  hasHealth,
  getCellAriaLabel,
  renderTooltip,
}: {
  weeks: readonly (readonly TCell[])[];
  monthLabels: readonly HeatmapMonthLabel[];
  gridAriaLabel: string;
  healthLegendLabel: string;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  hasHealth: (cell: TCell) => boolean;
  getCellAriaLabel: (cell: TCell) => string;
  renderTooltip: (cell: TCell) => ReactNode;
}) {
  const monthByWeek = useMemo(() => {
    const map = new Map<number, string>();
    for (const item of monthLabels) map.set(item.weekIndex, item.label);
    return map;
  }, [monthLabels]);

  return (
    <div className="grid gap-2 min-w-0">
      <TooltipProvider delay={120}>
        <div className="rp-heatmap-scroll">
          <div className="rp-heatmap-frame">
            <div className="rp-heatmap-months" aria-hidden="true">
              {weeks.map((_, weekIndex) => (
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

            <div className="rp-heatmap-grid" role="group" aria-label={gridAriaLabel}>
              {weeks.map((week, weekIndex) => (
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
                    const isHealth = hasHealth(cell);

                    return (
                      <Tooltip key={cell.date}>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={cell.count === 0}
                              aria-label={getCellAriaLabel(cell)}
                              aria-pressed={cell.count > 0 ? isSelected : undefined}
                              onClick={() => onSelectDate(isSelected ? null : cell.date)}
                              className={cn(
                                "rp-heat-cell",
                                `is-level-${cell.level}`,
                                isHealth && "has-health",
                                isSelected && "is-selected",
                              )}
                            />
                          }
                        />
                        <TooltipContent>{renderTooltip(cell)}</TooltipContent>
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
          <span>{healthLegendLabel}</span>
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

export function WorkspaceActivityHeatmap({
  heatmap,
  selectedDate,
  onSelectDate,
}: {
  heatmap: WorkspaceHeatmap;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}) {
  return (
    <ActivityHeatmapFrame
      weeks={heatmap.weeks}
      monthLabels={heatmap.monthLabels}
      gridAriaLabel="近 24 周工作区每日提交活跃度"
      healthLegendLabel="含体检里程碑"
      selectedDate={selectedDate}
      onSelectDate={onSelectDate}
      hasHealth={(cell) => cell.healthRepos.length > 0}
      getCellAriaLabel={(cell) => {
        if (cell.count <= 0) return `${cell.date}，无提交`;
        const topLabel = cell.topRepos
          .slice(0, 2)
          .map((r) => `${r.name} ${r.count}`)
          .join(" · ");
        return `${cell.date}，共 ${cell.count} 次提交${topLabel ? `，${topLabel}` : ""}`;
      }}
      renderTooltip={(cell) => (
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
          {cell.healthRepos.length > 0 && (
            <span className="text-warning">
              代码体检：{cell.healthRepos.join("、")}
            </span>
          )}
        </div>
      )}
    />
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
  return (
    <ActivityHeatmapFrame
      weeks={heatmap.weeks}
      monthLabels={heatmap.monthLabels}
      gridAriaLabel="近 16 周项目每日迭代活跃度"
      healthLegendLabel="体检里程碑日"
      selectedDate={selectedDate}
      onSelectDate={onSelectDate}
      hasHealth={(cell) => cell.hasHealthCheck}
      getCellAriaLabel={(cell) =>
        cell.count > 0
          ? `${cell.date}，${cell.count} 次提交${cell.hasHealthCheck ? "，含代码体检" : ""}`
          : `${cell.date}，无提交`
      }
      renderTooltip={(cell) => (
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
      )}
    />
  );
}
