import { useEffect, useRef, useState } from "react";

export function useDelayedLoading(
  loading: boolean,
  options: { delayMs?: number; minVisibleMs?: number } = {},
) {
  const { delayMs = 260, minVisibleMs = 450 } = options;
  const [visible, setVisible] = useState(false);
  const shownAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (loading) {
      if (visible) return;
      const timer = setTimeout(() => {
        shownAtRef.current = Date.now();
        setVisible(true);
      }, delayMs);
      return () => clearTimeout(timer);
    }

    if (!visible) return;
    const elapsed = shownAtRef.current ? Date.now() - shownAtRef.current : 0;
    const remaining = Math.max(0, minVisibleMs - elapsed);
    const timer = setTimeout(() => {
      shownAtRef.current = null;
      setVisible(false);
    }, remaining);
    return () => clearTimeout(timer);
  }, [loading, visible, delayMs, minVisibleMs]);

  return visible;
}

export interface SkeletonCardProps {
  rows?: number;
  statusLabel?: string;
  className?: string;
}

export function SkeletonCard({
  rows = 5,
  statusLabel = "正在同步工作区状态",
  className,
}: SkeletonCardProps) {
  const safeRows = Math.min(Math.max(rows, 1), 8);
  return (
    <div
      role="status"
      aria-busy="true"
      className={
        className
          ? `rounded-xl border border-border bg-card p-5 grid gap-5 ${className}`
          : "rounded-xl border border-border bg-card p-5 grid gap-5"
      }
    >
      <span className="sr-only">{statusLabel}</span>
      <div aria-hidden="true" className="grid gap-2.5">
        <div className="ui-skeleton-shimmer h-3.5 w-28 rounded-md" />
        <div className="ui-skeleton-shimmer h-20 w-full rounded-lg" />
      </div>
      <div aria-hidden="true" className="grid gap-3 border-t border-border pt-4">
        {Array.from({ length: safeRows }).map((_, index) => (
          <div key={index} className="flex items-center justify-between gap-4">
            <div
              className={
                index % 2 === 0
                  ? "ui-skeleton-shimmer h-4 w-2/3 rounded-md"
                  : "ui-skeleton-shimmer h-4 w-1/2 rounded-md"
              }
            />
            <div className="ui-skeleton-shimmer h-4 w-20 shrink-0 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}
