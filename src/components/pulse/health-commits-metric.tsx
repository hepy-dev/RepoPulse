import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  buildHealthCommitsColumnCopy,
  buildRepoHealthCommitsCopy,
} from "@/lib/health-commits-copy";
import type { RepoSummaryItem } from "@/lib/types";
import { cn } from "@/lib/utils";

export function HealthCommitsHelpButton({
  cooldownThreshold,
  align = "end",
}: {
  cooldownThreshold: number;
  align?: "start" | "center" | "end";
}) {
  const copy = buildHealthCommitsColumnCopy(cooldownThreshold);

  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={180}
        closeDelay={100}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={copy.ariaLabel}
            className="size-4 rounded-full text-muted-foreground hover:bg-muted/80 hover:text-foreground"
          >
            <CircleHelp aria-hidden="true" className="size-3" />
          </Button>
        }
      />
      <PopoverContent align={align} className="w-72 p-3 text-left text-xs leading-relaxed">
        <div className="grid gap-1.5">
          <p className="font-medium text-foreground">{copy.heading}</p>
          <p className="text-foreground-secondary">{copy.detail}</p>
          <p className="text-muted-foreground tabular-nums">{copy.footnote}</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function HealthCommitsHeader({
  cooldownThreshold,
  className,
}: {
  cooldownThreshold: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-end gap-1 whitespace-nowrap sm:justify-start",
        className,
      )}
    >
      <span>体检后代码提交</span>
      <HealthCommitsHelpButton cooldownThreshold={cooldownThreshold} align="end" />
    </span>
  );
}

export function HealthCommitsValue({
  repo,
  cooldownThreshold,
  referenceDate,
  mode,
  className,
}: {
  repo: Pick<
    RepoSummaryItem,
    | "prodCommitsSinceHealth"
    | "totalCommitsSinceHealth"
    | "healthState"
    | "lastHealthDate"
  >;
  cooldownThreshold: number;
  referenceDate?: string;
  mode: "compact" | "due" | "inline" | "summary";
  className?: string;
}) {
  const copy = buildRepoHealthCommitsCopy({
    prodCommitsSinceHealth: repo.prodCommitsSinceHealth,
    totalCommitsSinceHealth: repo.totalCommitsSinceHealth,
    healthState: repo.healthState,
    lastHealthDate: repo.lastHealthDate,
    referenceDate,
    cooldownThreshold,
  });
  const isWarn = repo.healthState === "due";

  const triggerNode = (() => {
    if (mode === "compact") {
      return (
        <span
          aria-label={copy.ariaLabel}
          className={cn(
            "inline-flex cursor-default items-center justify-end whitespace-nowrap text-right tabular-nums transition-colors duration-[var(--ui-dur-fast)] sm:justify-start sm:text-left",
            isWarn
              ? "font-medium text-warning"
              : "text-muted-foreground hover:text-foreground",
            className,
          )}
        >
          <span>+{repo.prodCommitsSinceHealth} 代码</span>
          <span className="ml-1 hidden text-muted-foreground sm:inline">
            / 共 {repo.totalCommitsSinceHealth}
          </span>
        </span>
      );
    }

    if (mode === "due") {
      return (
        <span
          aria-label={copy.ariaLabel}
          className={cn(
            "cursor-default text-xs font-medium whitespace-nowrap text-warning tabular-nums",
            className,
          )}
        >
          +{repo.prodCommitsSinceHealth} 代码提交
        </span>
      );
    }

    if (mode === "summary") {
      return (
        <span
          aria-label={copy.ariaLabel}
          className={cn("cursor-default tabular-nums", className)}
        >
          距上次体检新增{" "}
          <strong className="font-medium text-foreground">
            {repo.prodCommitsSinceHealth} 次代码提交
          </strong>
          （共 {repo.totalCommitsSinceHealth} 次 · 阈值 {cooldownThreshold} 次）
        </span>
      );
    }

    return (
      <span
        aria-label={copy.ariaLabel}
        className={cn(
          "cursor-default tabular-nums",
          isWarn && "font-medium text-warning",
          className,
        )}
      >
        体检后 {repo.prodCommitsSinceHealth} 次代码提交（共 {repo.totalCommitsSinceHealth} 次）
      </span>
    );
  })();

  return (
    <Tooltip>
      <TooltipTrigger render={triggerNode} />
      <TooltipContent>
        <div className="grid gap-0.5 tabular-nums">
          <span className="font-medium text-foreground">{copy.heading}</span>
          <span className="text-foreground-secondary">{copy.detail}</span>
          <span className="text-muted-foreground">{copy.footnote}</span>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
