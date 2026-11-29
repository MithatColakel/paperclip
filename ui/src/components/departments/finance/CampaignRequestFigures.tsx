import type { ReactNode } from "react";
import { addCents, compareCents, formatPercent, formatRatio, type BusinessCampaignBudgetEvidence } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { FinancePill } from "./FinanceBits";
import type { FinanceFormat } from "./finance-format";
import { VERDICT_TONE } from "./history-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

const KEY = "financeBudget.block.campaignRequest";

function Figure({ label, value, note, figure }: { label: string; value: ReactNode; note?: ReactNode; figure: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2.5" data-finance-campaign-figure={figure}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-medium text-foreground">{value}</span>
      {note ? <span className="flex flex-wrap items-center gap-1.5 text-xs leading-snug text-muted-foreground">{note}</span> : null}
    </div>
  );
}

/** The campaign's "Para" tab, where its budget and money live (`?tab=money`, §11.1 FinansKampanya). */
export function campaignMoneyPath(roadmapItemId: string): string {
  return `/roadmap/${encodeURIComponent(roadmapItemId)}?tab=money`;
}

/**
 * Fork (finance, phase-2 integration): the figures of a Paperclip campaign's own budget request in the Decision Center's
 * money block (doc §4.9, §6.3.6, §10.2): the campaign's money frozen when the card opened (`budgetRequest.campaign`).
 * What counts against the budget (manual entries and agent cost) with its share of the budget in force, the screen
 * revenue with what each dollar brought back, the verdict with the campaign's own target and payback, and the linked ad
 * spend, which stays in its area's budget. One budget for the whole campaign: no month, no "per month".
 */
export function CampaignRequestFigures({ campaign, fmt, t }: { campaign: BusinessCampaignBudgetEvidence & { title?: string }; fmt: FinanceFormat; t: Translate }) {
  const budgetCost = addCents(campaign.manualCents, campaign.agentCents);
  const ratioNote = [
    campaign.targetRatio ? t(`${KEY}.target`, { ratio: formatRatio(campaign.targetRatio, { locale: fmt.locale }) }) : null,
    campaign.paybackDay !== null ? t(`${KEY}.payback`, { day: campaign.paybackDay }) : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-2" data-finance-campaign-request="">
      <div className="grid gap-2 sm:grid-cols-3">
        <Figure
          figure="cost"
          label={t(`${KEY}.cost`)}
          value={fmt.money(budgetCost)}
          note={
            campaign.budgetUsePercent !== null
              ? t(`${KEY}.costUse`, { percent: formatPercent(campaign.budgetUsePercent, { locale: fmt.locale }) })
              : t(`${KEY}.costParts`, { manual: fmt.money(campaign.manualCents), agent: fmt.money(campaign.agentCents) })
          }
        />
        <Figure
          figure="revenue"
          label={t(`${KEY}.revenue`)}
          value={fmt.money(campaign.revenueCents)}
          note={
            campaign.ratio !== null
              ? t(`${KEY}.ratio`, { ratio: formatRatio(campaign.ratio, { locale: fmt.locale }) })
              : t(`${KEY}.ratioNone`)
          }
        />
        <Figure
          figure="verdict"
          label={t(`${KEY}.verdict`)}
          value={
            <FinancePill tone={VERDICT_TONE[campaign.verdict]} data-finance-campaign-request-verdict={campaign.verdict}>
              {t(`financeSettings.verdicts.labels.${campaign.verdict}`)}
            </FinancePill>
          }
          note={ratioNote || null}
        />
      </div>
      {compareCents(campaign.adCents, "0") > 0 ? (
        <p className="text-xs leading-relaxed text-muted-foreground" data-finance-campaign-request-ads="">
          {t(`${KEY}.adOutside`, { amount: fmt.money(campaign.adCents) })}
        </p>
      ) : null}
      <p className="text-xs leading-relaxed text-muted-foreground">{t(`${KEY}.asOf`, { day: fmt.day(campaign.asOfDay) })}</p>
    </div>
  );
}

/** "Bütçeye sayılan": what counts against the campaign budget, against the budget in force when the card opened. */
export function campaignRequestStatusText(
  status: { planCents: string; spentCents: string },
  fmt: FinanceFormat,
  t: Translate,
): string {
  return compareCents(status.planCents, "0") > 0
    ? t(`${KEY}.status`, { spent: fmt.money(status.spentCents), plan: fmt.money(status.planCents) })
    : t(`${KEY}.statusNoPlan`, { spent: fmt.money(status.spentCents) });
}

/** The campaign's "Para" tab link at the foot of its request's money block. */
export function CampaignMoneyLink({ roadmapItemId, t }: { roadmapItemId: string; t: Translate }) {
  return (
    <Link to={campaignMoneyPath(roadmapItemId)} className="text-xs font-medium text-foreground underline-offset-4 hover:underline">
      {t(`${KEY}.open`)}
    </Link>
  );
}
