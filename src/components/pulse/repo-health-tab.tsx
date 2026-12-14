import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CopyButton } from "@/components/ui/copy-button";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type {
  HealthBadgeTone,
  HealthLedgerData,
  RepoCommit,
  RepoSummaryItem,
} from "@/lib/types";
import { HealthCommitsHelpButton, HealthCommitsValue } from "./health-commits-metric";
import { MarkdownInline, MarkdownView } from "./markdown-view";

function badgeVariantForTone(tone: HealthBadgeTone) {
  if (tone === "healthy" || tone === "incremental") return "success" as const;
  if (tone === "warning") return "warning" as const;
  if (tone === "danger") return "destructive" as const;
  return "secondary" as const;
}

const VIEW_MODES = [
  { value: "structured", label: "结构化" },
  { value: "raw", label: "Markdown 原文" },
] as const;

export function RepoHealthTab({
  summary,
  ledger,
  healthCommits,
  cooldownThreshold,
}: {
  summary: RepoSummaryItem;
  ledger: HealthLedgerData;
  healthCommits: readonly RepoCommit[];
  cooldownThreshold: number;
}) {
  const [mode, setMode] = useState<"structured" | "raw">(
    ledger.parseDegraded ? "raw" : "structured",
  );
  const healthPrompt = `请对 ${summary.path} 执行一次只读代码体检`;

  if (!ledger.exists) {
    return (
      <div className="grid gap-4">
        <div className="rounded-xl border border-border bg-card">
          <EmptyState
            variant="inbox"
            title="尚未建立体检台账"
            description="首次完成代码体检并写入 CODE_HEALTH.md 后，历次记录与豁免清单会自动同步到这里。"
            action={
              <CopyButton
                value={healthPrompt}
                label="复制体检口令"
                copiedLabel="已复制口令"
              />
            }
          />
        </div>

        {healthCommits.length > 0 && (
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                Git 中的体检提交记录
              </h2>
              <span className="text-xs text-muted-foreground tabular-nums">
                共 {healthCommits.length} 次
              </span>
            </div>
            <ul className="divide-y divide-border">
              {healthCommits.map((commit) => (
                <li
                  key={commit.hash}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-muted-foreground tabular-nums">
                      {commit.date}
                    </span>
                    <span className="truncate text-foreground">{commit.rawSubject}</span>
                  </div>
                  <code className="font-mono text-muted-foreground">
                    {commit.shortHash}
                  </code>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="rp-fade-in grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1">
            <HealthCommitsValue
              repo={summary}
              cooldownThreshold={cooldownThreshold}
              mode="summary"
            />
            <HealthCommitsHelpButton
              cooldownThreshold={cooldownThreshold}
              align="start"
            />
          </span>
          {(summary.additionsSinceHealth > 0 || summary.deletionsSinceHealth > 0) && (
            <span>
              <span className="text-success">+{summary.additionsSinceHealth}</span>{" "}
              <span className="text-destructive">-{summary.deletionsSinceHealth}</span>
            </span>
          )}
        </div>
        <SegmentedControl
          label="台账查看模式"
          options={VIEW_MODES}
          value={mode}
          onChange={setMode}
        />
      </div>

      {mode === "raw" ? (
        <div className="rounded-xl border border-border bg-card p-5">
          <MarkdownView content={ledger.rawMarkdown} />
        </div>
      ) : (
        <div className="grid gap-4">
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">历次体检记录</h2>
              <span className="text-xs text-muted-foreground tabular-nums">
                共 {ledger.entries.length} 次存档
              </span>
            </div>

            {ledger.entries.length > 0 ? (
              <ul className="divide-y divide-border">
                {ledger.entries.map((entry, idx) => (
                  <li key={`${entry.date ?? "item"}-${idx}`} className="grid gap-2 py-3.5 first:pt-1 last:pb-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {entry.date && (
                        <span className="font-mono text-xs font-medium text-foreground tabular-nums">
                          {entry.date}
                        </span>
                      )}
                      {entry.statusLabel && (
                        <Badge variant={badgeVariantForTone(entry.statusTone)}>
                          {entry.statusLabel}
                        </Badge>
                      )}
                      {entry.metricsSummary && (
                        <span className="text-xs text-muted-foreground">
                          <MarkdownInline text={entry.metricsSummary} />
                        </span>
                      )}
                    </div>

                    {entry.landed && (
                      <p className="text-xs leading-relaxed text-foreground-secondary">
                        <span className="font-medium text-foreground">落地：</span>
                        <MarkdownInline text={entry.landed} />
                      </p>
                    )}

                    {entry.deferred && (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        <span className="font-medium text-foreground-secondary">延后：</span>
                        <MarkdownInline text={entry.deferred} />
                      </p>
                    )}

                    {!entry.metricsSummary && !entry.landed && !entry.deferred && (
                      <p className="text-xs leading-relaxed text-foreground-secondary">
                        <MarkdownInline text={entry.rawLine} />
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <MarkdownView content={ledger.rawMarkdown} />
            )}
          </section>

          {ledger.exemptions.length > 0 && (
            <section className="rounded-xl border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <ShieldCheck aria-hidden="true" className="size-4 text-muted-foreground" />
                  <span>已豁免 / 暂不动清单</span>
                </h2>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {ledger.exemptions.length} 项
                </span>
              </div>
              <ul className="grid gap-2">
                {ledger.exemptions.map((item, idx) => (
                  <li
                    key={idx}
                    className="rounded-lg bg-surface-sunken px-3 py-2 text-xs leading-relaxed text-foreground-secondary"
                  >
                    <MarkdownInline text={item} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
