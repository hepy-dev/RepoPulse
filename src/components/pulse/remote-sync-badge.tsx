import { ArrowDown, ArrowUp, Check, CloudOff, Unlink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRelativeTime } from "@/lib/git-analytics";
import type { RepoRemoteStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

export function isRemoteAttention(remote: RepoRemoteStatus): boolean {
  return remote.ahead > 0 || remote.behind > 0 || remote.state === "gone";
}

export function remoteSearchKeywords(remote: RepoRemoteStatus): string {
  const parts: string[] = [];
  if (remote.upstream) parts.push(remote.upstream);
  if (remote.remotes.length > 0) parts.push(remote.remotes.join(" "));
  switch (remote.state) {
    case "behind":
      parts.push("落后 待同步 behind pull");
      break;
    case "ahead":
      parts.push("领先 待推送 未推送 待同步 ahead push");
      break;
    case "diverged":
      parts.push("分叉 落后 领先 待同步 diverged ahead behind");
      break;
    case "gone":
      parts.push("远端已删 失效 待同步 gone");
      break;
    case "synced":
      parts.push("已同步 synced");
      break;
    case "no-upstream":
      parts.push("未跟踪 无上游 no-upstream");
      break;
    case "no-remote":
      parts.push("仅本地 无远端 no-remote");
      break;
  }
  return parts.join(" ");
}

export function formatRemoteMetaNote(remote: RepoRemoteStatus): string {
  if (remote.upstream && remote.state === "gone") {
    return `原跟踪 ${remote.upstream}（远端分支已不存在）`;
  }
  if (remote.upstream) {
    const fetchHint = remote.lastFetchAt
      ? `上次 fetch 于 ${formatRelativeTime(remote.lastFetchAt)}`
      : "本地跟踪快照";
    return `跟踪 ${remote.upstream}（${fetchHint}）`;
  }
  if (remote.hasRemote) {
    return `远端 ${remote.remotes.join("、")} · 当前分支未设 upstream`;
  }
  return "仅本地仓库 · 未配置 remote";
}

function buildRemoteTooltipCopy(remote: RepoRemoteStatus): {
  heading: string;
  detail: string;
  footnote: string;
  ariaLabel: string;
} {
  const fetchHint = remote.lastFetchAt
    ? `基于本地跟踪分支 · 上次 fetch 于 ${formatRelativeTime(remote.lastFetchAt)}`
    : "基于本地跟踪分支（零网络只读）";

  switch (remote.state) {
    case "behind":
      return {
        heading: remote.upstream ?? "远端分支",
        detail: `落后远端 ${remote.behind} 个提交，尚未合并到本地`,
        footnote: fetchHint,
        ariaLabel: `落后 ${remote.upstream ?? "远端"} ${remote.behind} 个提交`,
      };
    case "ahead":
      return {
        heading: remote.upstream ?? "远端分支",
        detail: `领先远端 ${remote.ahead} 个提交，尚未推送`,
        footnote: fetchHint,
        ariaLabel: `领先 ${remote.upstream ?? "远端"} ${remote.ahead} 个提交`,
      };
    case "diverged":
      return {
        heading: remote.upstream ?? "远端分支",
        detail: `已分叉：本地领先 ${remote.ahead} 个提交，落后远端 ${remote.behind} 个提交`,
        footnote: fetchHint,
        ariaLabel: `与 ${remote.upstream ?? "远端"} 已分叉，领先 ${remote.ahead}、落后 ${remote.behind}`,
      };
    case "gone":
      return {
        heading: remote.upstream ?? "原跟踪分支",
        detail: "本地记录的远端跟踪分支已不存在（可能已被删除并清理）",
        footnote: fetchHint,
        ariaLabel: `跟踪分支 ${remote.upstream ?? ""} 已不存在`,
      };
    case "synced":
      return {
        heading: remote.upstream ?? "远端分支",
        detail: "本地分支与本地记录的远端跟踪分支一致",
        footnote: fetchHint,
        ariaLabel: `与 ${remote.upstream ?? "远端"} 已同步`,
      };
    case "no-upstream":
      return {
        heading:
          remote.remotes.length > 0 ? `远端：${remote.remotes.join("、")}` : "未跟踪远端分支",
        detail: "当前分支尚未关联 upstream 跟踪分支",
        footnote: "仅检查本地配置，不触发联网",
        ariaLabel: "已配置远端但当前分支未跟踪 upstream",
      };
    case "no-remote":
    default:
      return {
        heading: "仅本地仓库",
        detail: "当前仓库尚未配置 Git remote",
        footnote: "仅检查本地配置，不触发联网",
        ariaLabel: "仅本地仓库，未配置远端",
      };
  }
}

export function RemoteSyncBadge({
  remote,
  mode = "inline",
  className,
}: {
  remote: RepoRemoteStatus;
  mode?: "inline" | "compact" | "pill";
  className?: string;
}) {
  const copy = buildRemoteTooltipCopy(remote);
  const compactNumbers = mode === "compact";

  const content = (() => {
    switch (remote.state) {
      case "behind":
        return (
          <>
            <ArrowDown aria-hidden="true" className="size-3 shrink-0" />
            <span>{compactNumbers ? remote.behind : `落后 ${remote.behind}`}</span>
          </>
        );
      case "ahead":
        return (
          <>
            <ArrowUp aria-hidden="true" className="size-3 shrink-0" />
            <span>{compactNumbers ? remote.ahead : `领先 ${remote.ahead}`}</span>
          </>
        );
      case "diverged":
        return (
          <>
            <span className="inline-flex items-center gap-0.5">
              <ArrowUp aria-hidden="true" className="size-3 shrink-0" />
              <span>{remote.ahead}</span>
            </span>
            <span className="inline-flex items-center gap-0.5">
              <ArrowDown aria-hidden="true" className="size-3 shrink-0" />
              <span>{remote.behind}</span>
            </span>
          </>
        );
      case "gone":
        return (
          <>
            <Unlink aria-hidden="true" className="size-3 shrink-0" />
            <span>远端已删</span>
          </>
        );
      case "synced":
        return (
          <>
            <Check
              aria-hidden="true"
              className={cn(
                "size-3 shrink-0",
                mode === "pill" ? "text-success" : "text-muted-foreground/75",
              )}
            />
            <span>已同步</span>
          </>
        );
      case "no-upstream":
        return (
          <>
            <Unlink aria-hidden="true" className="size-3 shrink-0" />
            <span>未跟踪</span>
          </>
        );
      case "no-remote":
      default:
        return (
          <>
            <CloudOff aria-hidden="true" className="size-3 shrink-0" />
            <span>仅本地</span>
          </>
        );
    }
  })();

  const triggerNode =
    mode === "pill" ? (
      <Badge
        variant={
          remote.state === "behind" || remote.state === "diverged" || remote.state === "gone"
            ? "warning"
            : remote.state === "ahead"
              ? "info"
              : "outline"
        }
        aria-label={copy.ariaLabel}
        className={cn("cursor-default", className)}
      >
        {content}
      </Badge>
    ) : (
      <span
        aria-label={copy.ariaLabel}
        className={cn(
          "inline-flex cursor-default items-center gap-1 text-xs whitespace-nowrap tabular-nums",
          remote.state === "behind" || remote.state === "diverged" || remote.state === "gone"
            ? "font-medium text-warning"
            : remote.state === "ahead"
              ? "font-medium text-info"
              : "text-muted-foreground",
          className,
        )}
      >
        {content}
      </span>
    );

  return (
    <Tooltip>
      <TooltipTrigger render={triggerNode} />
      <TooltipContent>
        <div className="grid gap-0.5 tabular-nums">
          <span className="font-mono font-medium text-foreground">{copy.heading}</span>
          <span className="text-foreground-secondary">{copy.detail}</span>
          <span className="text-muted-foreground">{copy.footnote}</span>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
