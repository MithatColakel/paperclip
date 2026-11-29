import { useId } from "react";
import { CalendarDays } from "lucide-react";
import { businessAddMonths, type BusinessBudgetsView, type BusinessFinanceAccess, type BusinessMonth } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { ErrorNote, FinancePill } from "./FinanceBits";
import { PROPOSAL_STATE_TONE, budgetHasProposals, budgetProposalRows, formatSignedMoney, type BudgetProposalRow } from "./budget-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";

function StateCell({ row, owner }: { row: BudgetProposalRow; owner: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const label =
    row.state === "requested"
      ? owner
        ? t("financeBudget.next.requestedMine")
        : t("financeBudget.next.requestedOwners")
      : t(`financeBudget.next.${row.state}`);
  return (
    <span className="flex flex-col items-start gap-1">
      <FinancePill tone={PROPOSAL_STATE_TONE[row.state]} data-finance-proposal={row.state}>
        {label}
      </FinancePill>
      {row.state === "draft" && row.budget?.draftedByAgentName ? (
        <span className="text-xs text-muted-foreground">
          {t("financeBudget.next.agentDraft", { agent: row.budget.draftedByAgentName })}
        </span>
      ) : null}
      {/* Review 1b #4: the approval in effect next to a newer proposal, and a draft older than the approval as a note. */}
      {row.approvedCents ? (
        <span className="text-xs text-muted-foreground" data-finance-proposal-approved="">
          {t("financeBudget.next.approvedNote", { amount: fmt.money(row.approvedCents) })}
        </span>
      ) : null}
      {row.staleDraft ? (
        <span className="text-xs text-muted-foreground" data-finance-stale-draft="">
          {t("financeBudget.next.staleDraft", { amount: fmt.money(row.staleDraft.amountCents) })}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Fork (finance): a later month on Bütçe (draft FinansButce, "Aralık 2026: öneri"; doc §11.1). Each area with the
 * month before's plan, what the month gets (an open request, a draft, an approval, or the plan that carries over,
 * §4.3 item 1) and why; a month with nothing yet offers "{Ay} bütçesini taslak olarak kopyala" (`POST
 * /budgets/copy-month`). The proposals come from the `next` of the month before (`source`).
 */
export function BudgetNextMonth({
  month,
  source,
  loading,
  error,
  onRetry,
  access,
  onOpenDraft,
  onCopy,
  copying,
}: {
  /** The month the proposals are for. */
  month: BusinessMonth;
  /** `GET /budgets` of the month before (its `next` is this month). */
  source: BusinessBudgetsView | null;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  access: BusinessFinanceAccess;
  onOpenDraft: (areaId: string) => void;
  onCopy: () => void;
  copying: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const before = businessAddMonths(month, -1);
  const owner = access.role === "owner";
  const canEdit = access.can.setBudget || access.can.requestBudget;

  if (!source) {
    if (loading) return <div aria-busy="true" className="h-32 animate-pulse rounded-xl bg-muted" data-finance-next-loading="" />;
    return (
      <div className="flex flex-wrap items-center gap-3">
        <ErrorNote>
          {t("financeBudget.next.loadError", { month: fmt.month(month) })} {financeErrorText(error, t)}
        </ErrorNote>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t("finance.common.retry")}
        </Button>
      </div>
    );
  }

  if (!budgetHasProposals(source)) {
    return (
      <section
        aria-label={fmt.month(month)}
        data-finance-next-empty=""
        className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-border px-5 py-6"
      >
        <span className="inline-flex items-center gap-2 text-base font-semibold text-foreground">
          <CalendarDays aria-hidden="true" className="size-4 text-muted-foreground" />
          {t("financeBudget.next.emptyTitle", { month: fmt.month(month) })}
        </span>
        <p className="text-sm leading-relaxed text-muted-foreground">{t("financeBudget.next.emptyText", { month: fmt.month(month) })}</p>
        {access.can.draftBudget && source.areas.some((area) => area.plan) ? (
          <Button type="button" variant="outline" disabled={copying} onClick={onCopy}>
            {copying ? t("financeBudget.next.copying") : t("financeBudget.next.copy", { month: fmt.month(before) })}
          </Button>
        ) : null}
      </section>
    );
  }

  const { rows, totals } = budgetProposalRows(source);
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3" data-finance-next={month}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeBudget.next.title", { month: fmt.month(month) })}
        </h2>
        <span className="text-xs text-muted-foreground">{t("financeBudget.next.note")}</span>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-180 border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
              <th scope="col" className="px-4 py-2.5 font-medium">{t("financeBudget.next.area")}</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                {t("financeBudget.next.current", { month: fmt.month(before) })}
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                {t("financeBudget.next.proposal", { month: fmt.month(month) })}
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("financeBudget.next.diff")}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t("financeBudget.next.status")}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t("financeBudget.next.reason")}</th>
              <th scope="col" className="px-3 py-2.5">
                <span className="sr-only">{t("financeBudget.next.action")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.areaId} className="border-t border-border align-top" data-finance-proposal-row={row.areaId}>
                <td className="px-4 py-3 font-medium text-foreground">{row.name}</td>
                <td className="px-3 py-3 text-right tabular-nums text-foreground">{row.currentCents ? fmt.money(row.currentCents) : "—"}</td>
                <td className="px-3 py-3 text-right tabular-nums text-foreground">{row.proposalCents ? fmt.money(row.proposalCents) : "—"}</td>
                <td className="px-3 py-3 text-right tabular-nums text-foreground">{row.diffCents ? formatSignedMoney(row.diffCents, fmt.locale) : "—"}</td>
                <td className="px-3 py-3">
                  <StateCell row={row} owner={owner} />
                </td>
                <td className="max-w-xs px-3 py-3 text-(length:--text-compact) leading-snug text-muted-foreground">
                  {row.budget?.reason?.trim() ? row.budget.reason : "—"}
                </td>
                <td className="px-3 py-3 text-right">
                  {row.state === "requested" && row.interactionId ? (
                    <Link
                      to={decisionDetailPath({ subjectKind: "interaction", subjectId: row.interactionId })}
                      className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {t("financeBudget.next.openCard")}
                    </Link>
                  ) : row.state === "draft" && canEdit ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => onOpenDraft(row.areaId)}>
                      {t("financeBudget.next.openDraft")}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-border bg-muted/50 font-semibold text-foreground" data-finance-total="">
              <td className="px-4 py-2.5">{t("financeBudget.next.total")}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt.money(totals.currentCents)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt.money(totals.proposalCents)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatSignedMoney(totals.diffCents, fmt.locale)}</td>
              <td colSpan={3} className="px-3 py-2.5 text-xs font-normal text-muted-foreground">
                {t("financeBudget.next.totalNote")}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
        {t("financeBudget.next.footnote", { month: fmt.month(before) })}
      </p>
    </section>
  );
}
