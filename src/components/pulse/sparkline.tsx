import { cn } from "@/lib/utils";

export function Sparkline({
  bars,
  highlight = false,
  className,
}: {
  bars: readonly number[];
  highlight?: boolean;
  className?: string;
}) {
  const maxVal = Math.max(1, ...bars);
  const w = 48;
  const h = 16;
  const bw = 4;
  const gap = 2;

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
      className={cn(
        "shrink-0",
        highlight ? "text-warning" : "text-foreground",
        className,
      )}
    >
      {bars.map((value, index) => {
        const ratio = value <= 0 ? 0 : Math.min(1, value / Math.max(maxVal, 4));
        const bh = value <= 0 ? 2 : Math.max(3, Math.round(ratio * h));
        const y = h - bh;
        const opacity = value <= 0 ? 0.14 : Number((0.28 + ratio * 0.62).toFixed(2));
        return (
          <rect
            key={index}
            x={index * (bw + gap)}
            y={y}
            width={bw}
            height={bh}
            rx={1}
            fill="currentColor"
            opacity={opacity}
          />
        );
      })}
    </svg>
  );
}
