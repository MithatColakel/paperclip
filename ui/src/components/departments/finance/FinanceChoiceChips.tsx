import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../../lib/utils";

export interface FinanceChoiceOption<V extends string> {
  value: V;
  label: ReactNode;
}

/**
 * Fork (finance): the drafts' chip and segmented choices ("Kalem", "Para birimi", "Tür"): one choice of several, so a
 * `radiogroup` of `radio` buttons with one tab stop and arrow keys between them. `chips` draws the rounded chips of
 * FinansGiderGir's "Kalem"; `segmented` the grey segmented control of its "Para birimi" and Kayıtlar's "Tür".
 */
export function FinanceChoiceChips<V extends string>({
  label,
  labelledBy,
  describedBy,
  value,
  options,
  onChange,
  variant = "chips",
  invalid = false,
  className,
}: {
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  value: V | null;
  options: ReadonlyArray<FinanceChoiceOption<V>>;
  onChange: (value: V) => void;
  variant?: "chips" | "segmented";
  invalid?: boolean;
  className?: string;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const tabStop = value !== null && options.some((option) => option.value === value) ? value : options[0]?.value ?? null;

  const move = (from: V, step: 1 | -1) => {
    if (options.length === 0) return;
    const index = options.findIndex((option) => option.value === from);
    const next = options[(index + step + options.length) % options.length]!;
    onChange(next.value);
    buttons.current.get(next.value)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, option: FinanceChoiceOption<V>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      move(option.value, 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      move(option.value, -1);
    }
  };

  const segmented = variant === "segmented";
  return (
    <div
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      className={cn(segmented ? "inline-flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5" : "flex flex-wrap gap-1.5", className)}
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) buttons.current.set(option.value, node);
              else buttons.current.delete(option.value);
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={option.value === tabStop ? 0 : -1}
            data-choice={option.value}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, option)}
            className={cn(
              "inline-flex min-h-9 items-center text-(length:--text-compact) outline-none focus-visible:ring-2 focus-visible:ring-ring",
              segmented
                ? cn(
                    "rounded-md px-3 py-1 text-foreground",
                    checked ? "bg-background font-semibold shadow-xs" : "bg-transparent font-medium hover:bg-background/60",
                  )
                : cn(
                    "rounded-full border px-3 py-1.5 font-medium",
                    checked
                      ? "border-foreground bg-foreground text-background"
                      : cn("bg-background text-muted-foreground hover:text-foreground", invalid ? "border-destructive" : "border-border"),
                  ),
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
