import { formatShortDate } from "./git-analytics.ts";
import type { RepoHealthState } from "./types.ts";

export interface HealthCommitsTooltipCopy {
  heading: string;
  detail: string;
  footnote: string;
  ariaLabel: string;
}

export interface RepoHealthCommitsCopyInput {
  prodCommitsSinceHealth: number;
  totalCommitsSinceHealth: number;
  healthState: RepoHealthState;
  lastHealthDate: string | null;
  referenceDate?: string;
  cooldownThreshold: number;
}

export function buildHealthCommitsColumnCopy(
  cooldownThreshold: number,
): HealthCommitsTooltipCopy {
  const heading = "体检后代码提交 / 总提交";
  const detail =
    "左侧仅统计改动生产源码的提交（不含文档、样式、配置与测试），右侧为期间全部提交数。";
  const footnote = `左侧达到 ${cooldownThreshold} 次阈值即高亮建议体检；从未体检的仓库按历史累计统计。`;
  return {
    heading,
    detail,
    footnote,
    ariaLabel: "查看体检后代码提交统计口径",
  };
}

export function buildRepoHealthCommitsCopy(
  input: RepoHealthCommitsCopyInput,
): HealthCommitsTooltipCopy {
  const {
    prodCommitsSinceHealth,
    totalCommitsSinceHealth,
    healthState,
    lastHealthDate,
    referenceDate,
    cooldownThreshold,
  } = input;

  const prod = Math.max(0, prodCommitsSinceHealth);
  const total = Math.max(prod, totalCommitsSinceHealth);
  const nonProd = Math.max(0, total - prod);

  const heading = lastHealthDate
    ? `上次体检（${referenceDate ? formatShortDate(lastHealthDate, referenceDate) : lastHealthDate}）后共 ${total} 次提交`
    : `尚未体检 · 已扫描共 ${total} 次提交`;

  let detail: string;
  if (total === 0) {
    detail = lastHealthDate ? "自上次体检以来暂无新提交" : "暂无提交记录";
  } else if (prod === 0) {
    detail = `全部 ${nonProd} 次仅改文档/样式/配置/测试，不计源码变更`;
  } else if (nonProd === 0) {
    detail = `全部 ${prod} 次均改动生产源码`;
  } else {
    detail = `其中 ${prod} 次改动生产源码，${nonProd} 次仅改文档/样式/配置/测试`;
  }

  let footnote: string;
  switch (healthState) {
    case "due":
      footnote = `已达提醒阈值（${cooldownThreshold} 次源码提交），建议安排代码体检`;
      break;
    case "streak":
      footnote = "近期连续体检中，暂不重复提醒";
      break;
    case "cooldown": {
      const remaining = Math.max(1, cooldownThreshold - prod);
      footnote = `冷却中，距提醒阈值（${cooldownThreshold} 次）还差 ${remaining} 次源码提交`;
      break;
    }
    case "quiet":
      footnote =
        prod < cooldownThreshold
          ? `低活跃（超 21 天未提交），未达 ${cooldownThreshold} 次阈值`
          : "低活跃（超 21 天未提交），暂不提醒";
      break;
    default:
      if (prod >= cooldownThreshold) {
        footnote = "超 60 天未活跃，暂不自动催检";
      } else {
        const remaining = Math.max(1, cooldownThreshold - prod);
        footnote = `未达提醒阈值（${cooldownThreshold} 次），还差 ${remaining} 次源码提交`;
      }
      break;
  }

  return {
    heading,
    detail,
    footnote,
    ariaLabel: `${heading}，${detail}，${footnote}`,
  };
}
