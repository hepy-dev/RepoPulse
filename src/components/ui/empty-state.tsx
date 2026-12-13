import type { ReactNode } from "react";

export type EmptyArtVariant = "projects" | "search" | "inbox";

export interface EmptyStateProps {
  variant?: EmptyArtVariant;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}

function EmptySceneArt({ variant }: { variant: EmptyArtVariant }) {
  return (
    <svg
      viewBox="0 0 144 104"
      fill="none"
      aria-hidden="true"
      className="h-24 w-36 shrink-0"
    >
      <ellipse cx="72" cy="93" rx="46" ry="4.5" className="fill-foreground/6" />
      <circle
        cx="22"
        cy="34"
        r="2"
        strokeWidth="1.2"
        className="stroke-border-control"
      />
      <circle cx="122" cy="28" r="1.8" className="fill-foreground/15" />

      {variant === "projects" && (
        <>
          <g transform="rotate(-9 44 56)">
            <rect
              x="21"
              y="28"
              width="46"
              height="54"
              rx="8"
              strokeWidth="1.15"
              className="fill-surface-sunken stroke-border-control"
            />
            <rect x="28" y="36" width="32" height="16" rx="4" className="fill-foreground/8" />
            <rect x="28" y="58" width="22" height="3.5" rx="1.75" className="fill-foreground/14" />
          </g>
          <g transform="rotate(8 100 56)">
            <rect
              x="77"
              y="26"
              width="46"
              height="54"
              rx="8"
              strokeWidth="1.15"
              className="fill-muted stroke-border-control"
            />
            <rect x="84" y="34" width="32" height="16" rx="4" className="fill-foreground/8" />
            <rect x="84" y="56" width="20" height="3.5" rx="1.75" className="fill-foreground/14" />
          </g>
          <rect
            x="40"
            y="14"
            width="64"
            height="70"
            rx="10"
            strokeWidth="1.25"
            className="fill-card stroke-border-control"
          />
          <rect
            x="47"
            y="22"
            width="50"
            height="28"
            rx="5"
            strokeWidth="1"
            className="fill-surface-sunken stroke-border"
          />
          <path
            d="M52 45 L62 36 L70 42 L79 33 L92 45"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-border-control"
          />
          <rect x="47" y="57" width="36" height="4" rx="2" className="fill-foreground/15" />
          <rect x="47" y="65" width="24" height="3.5" rx="1.75" className="fill-foreground/8" />
        </>
      )}

      {variant === "search" && (
        <>
          <rect
            x="28"
            y="22"
            width="68"
            height="60"
            rx="10"
            strokeWidth="1.1"
            className="fill-surface-sunken stroke-border"
          />
          <rect
            x="34"
            y="15"
            width="68"
            height="64"
            rx="10"
            strokeWidth="1.25"
            className="fill-card stroke-border-control"
          />
          <rect x="42" y="23" width="52" height="10" rx="5" className="fill-surface-sunken" />
          <rect x="47" y="26.5" width="22" height="3" rx="1.5" className="fill-foreground/15" />
          <rect x="42" y="40" width="36" height="3.5" rx="1.75" className="fill-foreground/15" />
          <rect x="42" y="47" width="24" height="3" rx="1.5" className="fill-foreground/8" />
          <path
            d="M107 69 L119 81"
            strokeWidth="2.4"
            strokeLinecap="round"
            className="stroke-foreground"
          />
          <circle
            cx="95"
            cy="57"
            r="17.5"
            strokeWidth="1.4"
            className="fill-card stroke-foreground"
          />
          <circle
            cx="95"
            cy="57"
            r="13"
            strokeWidth="1"
            className="fill-surface-sunken stroke-border"
          />
          <path
            d="M90.5 57 H99.5"
            strokeWidth="1.7"
            strokeLinecap="round"
            className="stroke-foreground-secondary"
          />
        </>
      )}

      {variant === "inbox" && (
        <>
          <rect
            x="34"
            y="44"
            width="76"
            height="40"
            rx="10"
            strokeWidth="1.25"
            className="fill-card stroke-border-control"
          />
          <path
            d="M34 62 H54 L59 69 H85 L90 62 H110"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-border-control"
          />
          <rect
            x="48"
            y="22"
            width="48"
            height="32"
            rx="6"
            strokeWidth="1.25"
            className="fill-surface-sunken stroke-border-control"
          />
          <path
            d="M52 27 L72 40 L92 27"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-border-control"
          />
        </>
      )}
    </svg>
  );
}

export function EmptyState({
  variant = "projects",
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={
        className
          ? `flex flex-col items-center justify-center text-center ${compact ? "min-h-40 px-4 py-6" : "min-h-56 px-6 py-10"} ${className}`
          : `flex flex-col items-center justify-center text-center ${compact ? "min-h-40 px-4 py-6" : "min-h-56 px-6 py-10"}`
      }
    >
      <EmptySceneArt variant={variant} />
      <div className="mt-3 grid max-w-xs gap-1.5">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {description && (
          <p className="text-xs leading-relaxed text-balance text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
