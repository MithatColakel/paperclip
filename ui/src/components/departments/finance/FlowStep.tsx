import type { ReactNode } from "react";
import { AlertTriangle, Check } from "lucide-react";
import type { BusinessDeviceStepState } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { financeHueStyle, financeToneStyle } from "./finance-model";

function StepMarker({ number, state }: { number: number; state: BusinessDeviceStepState }) {
  const base = "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold";
  if (state === "done") {
    return (
      <span aria-hidden="true" className={cn(base, "status-fill text-background")} style={financeHueStyle("--status-task-icon-done")}>
        <Check className="size-4" strokeWidth={3} />
      </span>
    );
  }
  if (state === "blocked") {
    return (
      <span aria-hidden="true" className={cn(base, "status-chip border")} style={financeToneStyle("danger")}>
        <AlertTriangle className="size-3.5" />
      </span>
    );
  }
  if (state === "current") {
    return (
      <span aria-hidden="true" className={cn(base, "bg-foreground text-background")}>
        {number}
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cn(base, "border border-border bg-background text-muted-foreground")}>
      {number}
    </span>
  );
}

/**
 * One card of a connection flow (the drafts' stepper): a numbered circle (green with a check when done, dark when
 * current, a ring when later), the title, a one-line summary once done, and the body while it is open.
 */
export function FlowStep({
  stepKey,
  number,
  title,
  state,
  summary,
  open,
  action,
  children,
}: {
  stepKey: string;
  number: number;
  title: ReactNode;
  state: BusinessDeviceStepState;
  summary?: ReactNode;
  open: boolean;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useForkTranslation();
  return (
    <li
      data-finance-step={stepKey}
      data-step-state={state}
      aria-current={state === "current" ? "step" : undefined}
      className={cn(
        "rounded-xl border",
        open ? "border-foreground/40" : "border-border",
        state === "waiting" ? "bg-muted/40" : "bg-card",
      )}
    >
      <div className="flex min-h-15 items-center gap-3.5 px-5 py-3">
        <StepMarker number={number} state={state} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className={cn("text-sm font-semibold leading-snug", state === "waiting" ? "text-muted-foreground" : "text-foreground")}>
            {title}
            <span className="sr-only">{` · ${t(`finance.steps.${state}`)}`}</span>
          </h3>
          {summary ? <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{summary}</span> : null}
        </div>
        {action}
      </div>
      {open && children ? <div className="flex flex-col gap-3.5 px-5 pb-5 sm:pl-16">{children}</div> : null}
    </li>
  );
}
