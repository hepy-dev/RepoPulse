import { useRef } from "react";

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  count?: number;
}

export interface SegmentedControlProps<T extends string = string> {
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export function SegmentedControl<T extends string = string>({
  label,
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps<T>) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(
    0,
    options.findIndex((item) => item.value === value),
  );
  const clampedCount = Math.min(Math.max(options.length, 2), 5);

  const moveFocus = (nextIndex: number) => {
    const wrapped = (nextIndex + options.length) % options.length;
    const nextOption = options[wrapped];
    if (!nextOption) return;
    onChange(nextOption.value);
    tabRefs.current[wrapped]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      data-count={clampedCount}
      data-active-index={activeIndex}
      className={className ? `ui-segmented ${className}` : "ui-segmented"}
    >
      <span aria-hidden="true" className="ui-segmented-thumb" />
      {options.map((option, index) => {
        const selected = index === activeIndex;
        return (
          <button
            key={option.value}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                moveFocus(index + 1);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                moveFocus(index - 1);
              } else if (event.key === "Home") {
                event.preventDefault();
                moveFocus(0);
              } else if (event.key === "End") {
                event.preventDefault();
                moveFocus(options.length - 1);
              }
            }}
            className="ui-segmented-tab"
          >
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span className="tabular-nums text-muted-foreground">{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
