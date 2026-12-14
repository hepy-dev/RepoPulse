import { useState } from "react";
import { ChevronRight, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { TodoLedgerData, TodoSectionItem } from "@/lib/types";
import { MarkdownInline, MarkdownView } from "./markdown-view";

const VIEW_MODES = [
  { value: "structured", label: "结构化" },
  { value: "raw", label: "Markdown 原文" },
] as const;

export function TodoOpenItemsList({ items }: { items: readonly TodoSectionItem[] }) {
  return (
    <ul className="divide-y divide-border">
      {items.map((item, idx) => (
        <li key={`${item.title}-${idx}`} className="py-2.5 first:pt-1 last:pb-1">
          {item.body ? (
            <details className="rp-commit-details">
              <summary className="flex items-center justify-between gap-2 text-xs font-medium text-foreground">
                <span className="min-w-0 leading-relaxed">
                  <MarkdownInline text={item.title} />
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="rp-commit-chevron size-3.5 shrink-0 text-muted-foreground"
                />
              </summary>
              <div className="mt-2 rounded-lg bg-surface-sunken px-3 py-2">
                <MarkdownView content={item.body} />
              </div>
            </details>
          ) : (
            <p className="text-xs leading-relaxed text-foreground">
              <MarkdownInline text={item.title} />
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

export function TodoCompletedItemsList({ items }: { items: readonly TodoSectionItem[] }) {
  return (
    <ul className="mt-3 divide-y divide-border border-t border-border pt-2">
      {items.map((item, idx) => (
        <li key={`${item.title}-${idx}`} className="grid gap-1.5 py-2.5 last:pb-0">
          <p className="text-xs font-medium text-foreground">
            <MarkdownInline text={item.title} />
          </p>
          {item.body && <MarkdownView content={item.body} />}
        </li>
      ))}
    </ul>
  );
}

export function RepoTodoTab({
  ledger,
  onRevealTodo,
}: {
  ledger: TodoLedgerData;
  onRevealTodo?: () => void;
}) {
  const [mode, setMode] = useState<"structured" | "raw">(
    ledger.parseDegraded ? "raw" : "structured",
  );

  if (!ledger.exists) {
    return (
      <div className="rounded-xl border border-border bg-card">
        <EmptyState
          variant="projects"
          title="暂无项目待办"
          description="当项目根目录创建 TODO.md 后，待办与完成记录会自动同步在这里只读查看。"
        />
      </div>
    );
  }

  return (
    <div className="rp-fade-in grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>待办 {ledger.openCount} 项</span>
          <span>已完成 {ledger.completedCount} 项</span>
          {ledger.updatedDate && <span>更新于 {ledger.updatedDate}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onRevealTodo && (
            <Button type="button" variant="outline" size="xs" onClick={onRevealTodo}>
              <FolderOpen aria-hidden="true" />
              <span>定位 TODO.md</span>
            </Button>
          )}
          <SegmentedControl
            label="待办查看模式"
            options={VIEW_MODES}
            value={mode}
            onChange={setMode}
          />
        </div>
      </div>

      {mode === "raw" ? (
        <div className="rounded-xl border border-border bg-card p-5">
          <MarkdownView content={ledger.rawMarkdown} />
        </div>
      ) : (
        <div className="grid gap-4">
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">待办事项</h2>
              <span className="text-xs text-muted-foreground tabular-nums">
                {ledger.openItems.length} 项
              </span>
            </div>

            {ledger.openItems.length > 0 ? (
              <TodoOpenItemsList items={ledger.openItems} />
            ) : (
              <p className="text-xs text-muted-foreground">当前没有未完成待办。</p>
            )}
          </section>

          {ledger.completedItems.length > 0 && (
            <details className="rp-commit-details rounded-xl border border-border bg-card p-4">
              <summary className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">近期完成记录</h2>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {ledger.completedItems.length} 项
                  </span>
                </div>
                <ChevronRight
                  aria-hidden="true"
                  className="rp-commit-chevron size-4 text-muted-foreground"
                />
              </summary>
              <TodoCompletedItemsList items={ledger.completedItems} />
            </details>
          )}
        </div>
      )}
    </div>
  );
}
