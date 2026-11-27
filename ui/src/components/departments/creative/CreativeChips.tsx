import type { CSSProperties, ReactNode } from "react";
import type { CreativeStage } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { STAGE_TONE, initialsOf, stageLabelKey, type KindFilter } from "./creative-model";

/** Status hues (existing CSS variables) the chips are tinted with. */
export type ChipTone =
  | "--status-task-backlog"
  | "--status-task-todo"
  | "--status-task-in_progress"
  | "--status-task-in_review"
  | "--status-task-done"
  | "--status-task-blocked"
  | "--status-task-cancelled";

function toneStyle(tone: string): CSSProperties {
  return { "--sc": `var(${tone})` } as CSSProperties;
}

/** A small tinted pill (light and dark mode come from the shared `.status-chip` helper). */
export function ToneChip({
  tone,
  children,
  className,
}: {
  tone: ChipTone | string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "status-chip inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium",
        className,
      )}
      style={toneStyle(tone)}
    >
      {children}
    </span>
  );
}

/** The production stage, in design wording for design proposals. */
export function StagePill({ stage, kind, className }: { stage: CreativeStage; kind: KindFilter; className?: string }) {
  const { t } = useForkTranslation();
  return (
    <ToneChip tone={STAGE_TONE[stage]} className={className}>
      {t(stageLabelKey(stage, kind))}
    </ToneChip>
  );
}

/** People are round, agents rounded squares (the prototype's avatar rule). */
export function Avatar({ name, kind, className }: { name: string | null; kind: "user" | "agent"; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center bg-muted text-xs font-semibold text-foreground",
        kind === "agent" ? "rounded-md" : "rounded-full",
        className,
      )}
    >
      {initialsOf(name, kind)}
    </span>
  );
}
