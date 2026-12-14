import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/clipboard";

export interface CopyButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
  ariaLabel?: string;
  resetMs?: number;
  variant?: "outline" | "secondary" | "ghost" | "default";
  size?: "xs" | "sm" | "default";
  className?: string;
  onCopied?: () => void;
  onCopyError?: (error: unknown) => void;
}

export function CopyButton({
  value,
  label = "复制",
  copiedLabel = "已复制",
  ariaLabel,
  resetMs = 1500,
  variant = "outline",
  size = "sm",
  className,
  onCopied,
  onCopyError,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await copyToClipboard(value);
      setCopied(true);
      onCopied?.();
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, resetMs);
    } catch (error) {
      onCopyError?.(error);
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      onClick={handleCopy}
      aria-label={copied ? copiedLabel : (ariaLabel ?? label)}
      data-copied={copied ? "true" : undefined}
      className={className}
    >
      <span className="relative inline-flex size-3.5 shrink-0 items-center justify-center">
        <Copy
          aria-hidden="true"
          className={
            copied
              ? "size-3.5 scale-75 opacity-0 transition-[transform,opacity] duration-[var(--ui-dur-fast)] ease-ui-out"
              : "size-3.5 scale-100 opacity-100 transition-[transform,opacity] duration-[var(--ui-dur-fast)] ease-ui-out"
          }
        />
        <Check
          aria-hidden="true"
          className={
            copied
              ? "absolute size-3.5 scale-100 text-success opacity-100 transition-[transform,opacity] duration-[var(--ui-dur-fast)] ease-ui-out"
              : "absolute size-3.5 scale-75 text-success opacity-0 transition-[transform,opacity] duration-[var(--ui-dur-fast)] ease-ui-out"
          }
        />
      </span>
      <span className="grid place-items-center [&>*]:col-start-1 [&>*]:row-start-1">
        <span
          aria-hidden={copied ? "true" : undefined}
          className={
            copied
              ? "opacity-0 transition-opacity duration-[var(--ui-dur-fast)] ease-ui-out"
              : "opacity-100 transition-opacity duration-[var(--ui-dur-fast)] ease-ui-out"
          }
        >
          {label}
        </span>
        <span
          aria-hidden={copied ? undefined : "true"}
          className={
            copied
              ? "opacity-100 transition-opacity duration-[var(--ui-dur-fast)] ease-ui-out"
              : "opacity-0 transition-opacity duration-[var(--ui-dur-fast)] ease-ui-out"
          }
        >
          {copiedLabel}
        </span>
      </span>
      <span className="sr-only" aria-live="polite">
        {copied ? copiedLabel : ""}
      </span>
    </Button>
  );
}
