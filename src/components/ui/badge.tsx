import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap tabular-nums",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "border-border bg-transparent text-foreground-secondary",
        warning:
          "border-[color-mix(in_oklch,var(--warning)_28%,transparent)] bg-[color-mix(in_oklch,var(--warning)_11%,transparent)] text-warning",
        info:
          "border-[color-mix(in_oklch,var(--info)_28%,transparent)] bg-[color-mix(in_oklch,var(--info)_10%,transparent)] text-info",
        success:
          "border-[color-mix(in_oklch,var(--success)_28%,transparent)] bg-[color-mix(in_oklch,var(--success)_10%,transparent)] text-success",
        destructive:
          "border-[color-mix(in_oklch,var(--destructive)_28%,transparent)] bg-[color-mix(in_oklch,var(--destructive)_10%,transparent)] text-destructive",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

export interface BadgeProps
  extends ComponentProps<"span">,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
