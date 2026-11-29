import { useId } from "react";
import type { BusinessFunnelStep, BusinessMonth } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { financeToneIconColor, financeToneStyle } from "./finance-model";
import { useOverviewFormat } from "./overview-format";
import { funnelHasData, funnelWeakSteps } from "./returns-model";

/**
 * Fork (finance, phase 2): "Adım adım: reklamdan ücretli aboneye" (draft FinansGetiri, doc §4.7). Taps, downloads,
 * trials and paid subscribers of the campaign in the month, each with its rate from the step before and its cost. A
 * weak step (the server's strict rule: worse than every other campaign of the channel) is drawn in red and named in
 * the note; the paid step stays "denemeler sürüyor" while the campaign is early by age.
 */
export function CampaignFunnel({ funnel, month }: { funnel: readonly BusinessFunnelStep[]; month: BusinessMonth }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const weak = funnelWeakSteps(funnel);
  const pending = funnel.some((step) => step.pending);
  const stepName = (key: string) => t(`financeReturns.funnel.steps.${key}`);

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2" data-finance-funnel="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeReturns.funnel.title")}
        </h3>
        <span className="text-xs text-muted-foreground">{t("financeReturns.funnel.sub", { month: fmt.monthName(month) })}</span>
      </div>
      {!funnelHasData(funnel) ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-funnel-empty="">
          {t("financeReturns.funnel.empty")}
        </p>
      ) : (
        <>
          <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {funnel.map((step, index) => {
              const rate =
                index === 0
                  ? t("financeReturns.funnel.firstStep")
                  : step.pending
                    ? t("financeReturns.funnel.pendingRate")
                    : t(`financeReturns.funnel.rate.${step.step}`, { percent: fmt.percent(step.ratePercent) });
              const cost = step.pending
                ? t("financeReturns.funnel.pendingCost")
                : step.costCents === null
                  ? "—"
                  : t(`financeReturns.funnel.cost.${step.step}`, { amount: fmt.money(step.costCents, 2) });
              return (
                <li
                  key={step.step}
                  data-finance-funnel-step={step.step}
                  data-weak={step.weak ? "true" : undefined}
                  data-pending={step.pending ? "true" : undefined}
                  className={cn("flex flex-col gap-1 rounded-xl border px-3.5 py-3", step.weak ? "status-chip" : "border-border bg-card")}
                  style={step.weak ? financeToneStyle("danger") : undefined}
                >
                  <span className="text-xs text-muted-foreground">{stepName(step.step)}</span>
                  <span className="text-lg font-semibold tabular-nums text-foreground">{step.count === null ? "—" : fmt.count(step.count)}</span>
                  <span
                    className="text-xs font-medium"
                    style={step.weak ? { color: financeToneIconColor("danger") } : undefined}
                  >
                    {rate}
                    {step.weak ? ` · ${t("financeReturns.funnel.weakMark")}` : ""}
                  </span>
                  <span className="text-xs text-muted-foreground">{cost}</span>
                </li>
              );
            })}
          </ol>
          <p className="text-(length:--text-compact) leading-relaxed text-foreground" data-finance-funnel-note={weak.length > 0 ? "weak" : "none"}>
            {weak.length > 0
              ? t("financeReturns.funnel.noteWeak", { steps: weak.map(stepName).join(", ") })
              : t("financeReturns.funnel.noteNone")}
            {` ${t("financeReturns.funnel.rule")}`}
            {pending ? ` ${t("financeReturns.funnel.notePending")}` : ""}
          </p>
        </>
      )}
    </section>
  );
}
