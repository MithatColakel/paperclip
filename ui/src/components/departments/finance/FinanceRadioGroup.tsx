import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../../lib/utils";

export interface FinanceRadioOption<V extends string> {
  value: V;
  label: ReactNode;
  description?: ReactNode;
  /** Shown, with its reason in `description`, but not selectable (`aria-disabled`, as in the drafts). */
  disabled?: boolean;
  /** Shown under the option while it is chosen (the vault entry, the key field). */
  details?: ReactNode;
}

/**
 * The drafts' radio cards: `role="radiogroup"` with `role="radio"` buttons, one tab stop and arrow keys between the
 * options that can be chosen.
 */
export function FinanceRadioGroup<V extends string>({
  labelledBy,
  label,
  value,
  options,
  onChange,
  className,
}: {
  labelledBy?: string;
  label?: string;
  value: V | null;
  options: ReadonlyArray<FinanceRadioOption<V>>;
  onChange: (value: V) => void;
  className?: string;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const choosable = options.filter((option) => !option.disabled);
  const tabStop = value !== null && choosable.some((option) => option.value === value) ? value : choosable[0]?.value ?? null;

  const move = (from: V, step: 1 | -1) => {
    if (choosable.length === 0) return;
    const index = choosable.findIndex((option) => option.value === from);
    const next = choosable[(index + step + choosable.length) % choosable.length]!;
    onChange(next.value);
    buttons.current.get(next.value)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, option: FinanceRadioOption<V>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      move(option.value, 1);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      move(option.value, -1);
    }
  };

  return (
    <div role="radiogroup" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label} className={cn("flex flex-col gap-2", className)}>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <div
            key={option.value}
            className={cn(
              "flex flex-col rounded-xl border",
              checked ? "border-foreground bg-card ring-1 ring-foreground" : "border-border",
              option.disabled ? "bg-muted/40" : !checked && "bg-card",
            )}
          >
            <button
              ref={(node) => {
                if (node) buttons.current.set(option.value, node);
                else buttons.current.delete(option.value);
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-disabled={option.disabled ? true : undefined}
              tabIndex={option.value === tabStop ? 0 : -1}
              onClick={() => {
                if (!option.disabled) onChange(option.value);
              }}
              onKeyDown={(event) => onKeyDown(event, option)}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-xl px-3.5 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                option.disabled ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer text-foreground",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-full border-2",
                  checked ? "border-foreground" : "border-muted-foreground/50",
                )}
              >
                {checked ? <span className="size-2 rounded-full bg-foreground" /> : null}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-semibold leading-normal">{option.label}</span>
                {option.description ? (
                  <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{option.description}</span>
                ) : null}
              </span>
            </button>
            {checked && option.details ? <div className="flex flex-col gap-2 px-3.5 pb-3.5 sm:pl-10">{option.details}</div> : null}
          </div>
        );
      })}
    </div>
  );
}
