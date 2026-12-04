import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { BUSINESS_VERDICT_SAMPLE_MINIMUMS, type BusinessBudgetsAreaView, type BusinessMonth, type BusinessVerdict } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { businessFinanceApi } from "../../../api/business-finance";
import { useBusinessFinanceAccess } from "../../../hooks/useBusinessFinanceAccess";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import type { FinanceFormat } from "./finance-format";
import { financeToneIconColor } from "./finance-model";
import {
  RETURNS_VERDICT_TONE,
  areaVerdictSummary,
  nonZeroVerdicts,
  returnsHref,
  rowDecision,
  type ReturnsDecision,
  type VerdictWait,
} from "./returns-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Fork (finance, phase 2): the verdict pieces Getiri and the phase-1 pages share (doc §4.5, §11.1, §11.3): the verdict
 * pill, the count pills, the "Dikkat" mark of brand-search campaigns, a stop card's state, how long an early campaign
 * waits for its verdict, the area line and child of Bütçe, and Kayıtlar's campaign link. Tokens only.
 */

const LINK_CLASS = "font-medium text-foreground underline-offset-4 hover:underline";

/** "Kârlı", "Sınırda", "Zararda" or "Erken" in the verdict's tone. */
export function ReturnsVerdictPill({ verdict, className }: { verdict: BusinessVerdict; className?: string }) {
  const { t } = useForkTranslation();
  return (
    <FinancePill tone={RETURNS_VERDICT_TONE[verdict]} data-finance-verdict={verdict} className={className}>
      {t(`financeReturns.verdicts.${verdict}`)}
    </FinancePill>
  );
}

/** "3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken" as pills. */
export function VerdictCountPills({
  items,
  className,
}: {
  items: ReadonlyArray<{ verdict: BusinessVerdict; count: number }>;
  className?: string;
}) {
  const { t } = useForkTranslation();
  return (
    <span className={cn("flex flex-wrap gap-1.5", className)} data-finance-verdict-counts="">
      {items.map((item) => (
        <FinancePill key={item.verdict} tone={RETURNS_VERDICT_TONE[item.verdict]} data-finance-verdict-count={item.verdict}>
          {t(`financeReturns.verdictCount.${item.verdict}`, { count: item.count })}
        </FinancePill>
      ))}
    </span>
  );
}

/** The "Dikkat" mark of a campaign that collects people searching the app's name (§2.3.4): read with the total ratio. */
export function BrandSearchMark({ short = false, className }: { short?: boolean; className?: string }) {
  const { t } = useForkTranslation();
  return (
    <span
      className={cn("inline-flex items-center gap-1 text-xs font-medium", className)}
      style={{ color: financeToneIconColor("warn") }}
      data-finance-brand-search=""
    >
      <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
      {short ? t("financeReturns.brand.short") : t("financeReturns.brand.flag")}
    </span>
  );
}

/** A stop card's state: waiting in the Decision Center, "Durduruldu (karar)" or "Devam (karar)". */
export function DecisionStatePill({ decision }: { decision: ReturnsDecision }) {
  const { t } = useForkTranslation();
  const tone = decision.kind === "open" ? "warn" : decision.kind === "stopped" ? "neutral" : "ok";
  return (
    <FinancePill tone={tone} data-finance-decision={decision.kind}>
      {t(`financeReturns.decision.${decision.kind}`)}
    </FinancePill>
  );
}

/** "hüküm 52 gün sonra" (short) or "Hüküm 18 Oca tarihinde gelir (52 gün sonra)." (long), and the other early reasons. */
export function verdictWaitText(wait: VerdictWait, fmt: FinanceFormat, t: Translate, form: "short" | "long" = "short"): string {
  if (wait.kind === "day") {
    const main =
      form === "short"
        ? t("financeReturns.wait.dayShort", { count: wait.days })
        : t("financeReturns.wait.dayLong", { day: fmt.day(wait.day), count: wait.days });
    if (!wait.spendLeftCents || form === "short") return main;
    return `${main} ${t("financeReturns.wait.alsoSpend", { amount: fmt.money(wait.spendLeftCents) })}`;
  }
  if (wait.kind === "spend") return t(form === "short" ? "financeReturns.wait.spendShort" : "financeReturns.wait.spendLong", { amount: fmt.money(wait.spendLeftCents) });
  if (wait.kind === "measuring") return t(form === "short" ? "financeReturns.wait.measuringShort" : "financeReturns.wait.measuringLong");
  if (wait.kind === "sample") {
    if (form === "short") return t("financeReturns.wait.sampleShort");
    const minimums = BUSINESS_VERDICT_SAMPLE_MINIMUMS;
    const countOrDash = (value: number | null) => (value === null ? "—" : fmt.count(value));
    return t("financeReturns.wait.sampleLong", {
      age: wait.age,
      days: fmt.count(wait.installDays),
      installs: countOrDash(wait.installs),
      paid: countOrDash(wait.paidSubscribers),
      minDays: fmt.count(minimums.installDays),
      minInstalls: fmt.count(minimums.installs),
      minPaid: fmt.count(minimums.paidSubscribers),
    });
  }
  return t(form === "short" ? "financeReturns.wait.noSpendShort" : "financeReturns.wait.noSpendLong");
}

/**
 * Bütçe, an area row (draft FinansButce "Getiri: …"): the verdicts of the area's ad campaigns, or how the area is
 * measured; nothing while returns have not shipped or no campaign has a verdict yet.
 */
export function AreaVerdictLine({ area }: { area: Pick<BusinessBudgetsAreaView, "returnMeasure" | "children" | "spentCents"> }) {
  const { t } = useForkTranslation();
  const summary = areaVerdictSummary(area);
  if (!summary) return null;
  const text =
    summary.kind === "counts"
      ? nonZeroVerdicts(summary.counts)
          .map((item) => t(`financeReturns.verdictCount.${item.verdict}`, { count: item.count }))
          .join(" · ")
      : t(`financeReturns.budget.area.${summary.kind}`);
  return (
    <span className="text-xs leading-snug text-foreground" data-finance-area-verdicts={summary.kind}>
      {t("financeReturns.budget.area.line", { text })}
    </span>
  );
}

/**
 * Bütçe, an ad campaign under its area: the verdict pill, the "Dikkat" mark and "Getiri'de aç" (the campaign selected
 * on Getiri, in the viewed month when it is not the current one).
 */
export function CampaignChildReturns({
  campaignId,
  verdict,
  brandSearch,
  month,
}: {
  campaignId: string;
  verdict: BusinessVerdict | undefined;
  brandSearch: boolean | undefined;
  /** The viewed month when it is not the current one (Getiri opens on that month). */
  month: BusinessMonth | null;
}) {
  const { t } = useForkTranslation();
  return (
    <span className="flex flex-wrap items-center gap-2" data-finance-child-returns={campaignId}>
      {brandSearch ? <BrandSearchMark short /> : null}
      {verdict ? <ReturnsVerdictPill verdict={verdict} /> : null}
      <Link to={returnsHref({ campaignId, month })} className={cn("text-(length:--text-compact)", LINK_CLASS)}>
        {t("financeReturns.openInReturns")}
      </Link>
    </span>
  );
}

/**
 * Kayıtlar, "Neye bağlı › Kampanya": the campaign's name, which links to its Getiri row with the verdict pill once
 * returns ship (draft FinansKayitlar). The verdict comes from Getiri's own read of that month (the same query, so the
 * cache is shared); while it is unknown or that read fails, the link stands alone (Getiri shows the failure itself).
 */
export function CampaignReturnsLink({
  companyId,
  campaign,
  month,
}: {
  companyId: string;
  campaign: { id: string; name: string };
  month: BusinessMonth;
}) {
  const { t } = useForkTranslation();
  const { access } = useBusinessFinanceAccess(companyId);
  const returnsOn = access?.features?.returns === true && access.tabs.includes("returns");
  const returnsQuery = useQuery({
    queryKey: queryKeys.businessFinance.returns(companyId, month),
    queryFn: () => businessFinanceApi.returns(companyId, month),
    enabled: returnsOn,
  });
  if (!returnsOn) return <span>{campaign.name}</span>;
  const row = returnsQuery.data?.rows.find((entry) => entry.id === campaign.id) ?? null;
  const decision = row ? rowDecision(row) : null;
  return (
    <span className="flex flex-wrap items-center gap-2" data-finance-campaign-link={campaign.id}>
      <Link
        to={returnsHref({ campaignId: campaign.id, month })}
        className={LINK_CLASS}
        aria-label={t("financeReturns.entries.openCampaign", { name: campaign.name })}
      >
        {campaign.name}
      </Link>
      {row ? <ReturnsVerdictPill verdict={row.verdict} /> : null}
      {decision && decision.kind !== "kept" ? <DecisionStatePill decision={decision} /> : null}
    </span>
  );
}
