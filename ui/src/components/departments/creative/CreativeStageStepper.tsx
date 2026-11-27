import type { CSSProperties } from "react";
import { Check } from "lucide-react";
import type { CreativeItemKind, CreativeStage } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { STAGE_TONE, stageLabelKey, stageSteps } from "./creative-model";

const DONE_STYLE = { "--sc": "var(--status-task-done)" } as CSSProperties;

/** Where the piece is in its flow: done steps, the current one, and what comes next. */
export function CreativeStageStepper({ stage, kind }: { stage: CreativeStage; kind: CreativeItemKind }) {
  const { t } = useForkTranslation();
  const steps = stageSteps(stage);

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
      aria-labelledby="creative-steps-title"
    >
      <h2 id="creative-steps-title" className="text-sm font-semibold text-foreground">
        {t("creative.steps.title")}
      </h2>
      <ol className="flex flex-col">
        {steps.map((step, index) => {
          const last = index === steps.length - 1;
          const label = t(stageLabelKey(step.stage, kind));
          return (
            <li
              key={step.stage}
              className="flex gap-3"
              aria-current={step.state === "current" ? "step" : undefined}
            >
              <div className="flex flex-col items-center">
                {step.state === "done" ? (
                  <span
                    className="status-fill flex size-5 shrink-0 items-center justify-center rounded-full text-background"
                    style={DONE_STYLE}
                  >
                    <Check className="size-3" aria-hidden="true" />
                  </span>
                ) : step.state === "current" ? (
                  <span
                    className="status-fill flex size-5 shrink-0 items-center justify-center rounded-full"
                    style={{ "--sc": `var(${STAGE_TONE[step.stage]})` } as CSSProperties}
                  >
                    <span className="size-1.5 rounded-full bg-background" />
                  </span>
                ) : (
                  <span className="size-5 shrink-0 rounded-full border-2 border-border bg-background" />
                )}
                {!last ? (
                  <span
                    aria-hidden="true"
                    className={cn("my-0.5 w-0.5 flex-1", step.state === "done" ? "status-fill" : "bg-border")}
                    style={step.state === "done" ? DONE_STYLE : undefined}
                  />
                ) : null}
              </div>
              <div className={cn("flex min-h-8 flex-col pb-2", last && "pb-0")}>
                <span
                  className={cn(
                    "text-sm",
                    step.state === "current" ? "font-semibold text-foreground" : "text-foreground",
                    step.state === "upcoming" && "text-muted-foreground",
                  )}
                >
                  {label}
                </span>
                {step.state === "current" ? (
                  <span className="text-xs text-muted-foreground">{t("creative.steps.now")}</span>
                ) : null}
                <span className="sr-only">{t(`creative.steps.state.${step.state}`)}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
