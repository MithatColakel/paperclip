import { useId, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Wallet } from "lucide-react";
import {
  compareCents,
  compareDecimal,
  formatPercent,
  formatRatio,
  type BusinessCampaignMoney,
  type BusinessFinanceAccess,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { businessFinanceApi } from "../../../api/business-finance";
import { EmptyState } from "../../EmptyState";
import { PageSkeleton } from "../../PageSkeleton";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { FinancePill } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import type { FinanceTone } from "./finance-model";
import { CampaignMoneySettings } from "./CampaignMoneySettings";
import { CampaignBudgetPanel } from "./CampaignBudgetPanel";
import { CampaignRevenueChart } from "./CampaignRevenueChart";
import { categoryLabel } from "./entries-text";
import { HueBar, MoneyTile, VerdictPill } from "./MoneyTabBits";
import { BUDGET_BAR_HUE } from "./budget-model";
import {
  campaignAreaCents,
  campaignBudgetUse,
  campaignCostSummary,
  campaignRatioTone,
  campaignStillRunning,
  campaignTargetRatio,
} from "./money-tabs-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function Section({ title, aside, children, block }: { title: string; aside?: ReactNode; children: ReactNode; block: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} data-finance-block={block} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-base font-semibold text-foreground">
          {title}
        </h2>
        {aside ? <span className="text-(length:--text-compact) text-muted-foreground">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** The measured revenue days on screen ("24–27 Kas"), or null before the first measured day. */
function revenuePeriod(money: BusinessCampaignMoney, fmt: FinanceFormat): string | null {
  const days = money.revenue.daily.filter((entry) => entry.cents !== null).map((entry) => entry.day);
  return days.length > 0 ? fmt.days(days) : null;
}

/** The viewer's own calendar day of an instant (the money view carries no finance time zone). */
function viewerDay(iso: string, fmt: FinanceFormat): string | null {
  return fmt.dayOf(iso, Intl.DateTimeFormat().resolvedOptions().timeZone);
}

function budgetNote(money: BusinessCampaignMoney, t: Translate): string {
  if (!money.budget) return t("financeTabs.campaign.tiles.budgetNone");
  return t(`financeTabs.campaign.tiles.budgetStatus.${money.budget.status}`);
}

function CampaignTiles({ money }: { money: BusinessCampaignMoney }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const use = campaignBudgetUse(money);
  // Phase-2 integration: linked ad spend is in the total but outside the campaign budget's use; the note says so.
  const adCents = campaignAreaCents(money).adCents;
  const adNote = compareCents(adCents, "0") > 0 ? t("financeTabs.campaign.tiles.costAdOutside", { amount: fmt.money(adCents) }) : null;
  const useNote = use
    ? use.overCents
      ? t("financeTabs.campaign.tiles.costOver", { amount: fmt.money(use.overCents) })
      : t("financeTabs.campaign.tiles.costUse", {
          percent: formatPercent(use.percent, { locale: fmt.locale }),
          amount: fmt.money(use.leftCents),
        })
    : t("financeTabs.campaign.tiles.costParts", {
        manual: fmt.money(money.cost.manualCents),
        agent: fmt.money(money.cost.agentCents),
      });
  const ratio = money.verdict.ratio;
  const target = campaignTargetRatio(money);
  const period = revenuePeriod(money, fmt);
  const revenueLabel = money.basis
    ? t(`financeTabs.campaign.tiles.revenue.${money.basis}`)
    : t("financeTabs.campaign.tiles.revenue.plain");
  const ratioNote = [
    target ? t("financeTabs.campaign.tiles.target", { ratio: formatRatio(target, { locale: fmt.locale }) }) : null,
    money.verdict.paybackDay !== null
      ? t("financeTabs.campaign.tiles.paybackOn", { day: money.verdict.paybackDay })
      : ratio !== null
        ? t("financeTabs.campaign.tiles.notBack")
        : null,
  ].filter(Boolean).join(" · ");
  return (
    <section aria-label={t("financeTabs.campaign.tiles.label")} className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
      <MoneyTile
        tileKey="budget"
        label={t("financeTabs.campaign.tiles.budget")}
        value={money.budget ? fmt.money(money.budget.amountCents) : "—"}
        note={budgetNote(money, t)}
      />
      <MoneyTile
        tileKey="cost"
        label={t("financeTabs.campaign.tiles.cost")}
        value={fmt.money(money.cost.totalCents)}
        note={adNote ? `${useNote} · ${adNote}` : useNote}
      >
        {use ? <HueBar width={use.width} hue={use.overCents ? BUDGET_BAR_HUE.over : BUDGET_BAR_HUE.neutral} /> : null}
      </MoneyTile>
      <MoneyTile
        tileKey="revenue"
        label={revenueLabel}
        value={fmt.money(money.revenue.totalCents)}
        note={
          money.screens.length === 0
            ? t("financeTabs.campaign.tiles.revenueNoScreen")
            : period
              ? t("financeTabs.campaign.tiles.revenuePeriod", { days: period })
              : t("financeTabs.campaign.tiles.revenueNone")
        }
      />
      <MoneyTile
        tileKey="ratio"
        label={t("financeTabs.campaign.tiles.ratio")}
        value={ratio !== null ? t("financeTabs.campaign.tiles.ratioValue", { ratio: formatRatio(ratio, { locale: fmt.locale }) }) : "—"}
        tone={ratio !== null ? campaignRatioTone(money.verdict.verdict) : null}
        note={ratioNote || t("financeTabs.campaign.tiles.ratioNone")}
      />
    </section>
  );
}

/** A cost line's source pill: Paperclip's own record, a linked ad campaign's spend, or a person's entry. */
function costLineSource(line: BusinessCampaignMoney["cost"]["lines"][number], t: Translate): { tone: FinanceTone; text: string } {
  if (line.source === "agent") return { tone: "progress", text: t("financeTabs.campaign.cost.agentSource") };
  if (line.source === "ad") return { tone: "progress", text: t("financeTabs.campaign.cost.adSource") };
  return {
    tone: "neutral",
    text: line.enteredByName ? t("financeTabs.campaign.cost.manualBy", { name: line.enteredByName }) : t("financeTabs.campaign.cost.manualSource"),
  };
}

function CostBreakdown({ money }: { money: BusinessCampaignMoney }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const summary = campaignCostSummary(money);
  // Manual and ad cents count in area budgets (each ad campaign in its own area); agent cost never does (§4.9).
  const areaCents = campaignAreaCents(money);
  const hasAdLines = money.cost.lines.some((line) => line.source === "ad");
  const aside = [
    t("financeTabs.campaign.cost.tasks", { count: summary.taskCount }),
    t("financeTabs.campaign.cost.manual", { count: summary.manualCount }),
  ].join(t("financeTabs.campaign.cost.and"));
  return (
    <Section block="campaign-cost" title={t("financeTabs.campaign.cost.title")} aside={aside}>
      {money.cost.lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("financeTabs.campaign.cost.empty")}</p>
      ) : (
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full min-w-160 border-collapse text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-5 py-2 font-medium">{t("financeTabs.campaign.cost.item")}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeTabs.campaign.cost.amount")}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t("financeTabs.campaign.cost.source")}</th>
                <th scope="col" className="px-5 py-2 font-medium">{t("financeTabs.campaign.cost.note")}</th>
              </tr>
            </thead>
            <tbody>
              {money.cost.lines.map((line, index) => {
                const source = costLineSource(line, t);
                return (
                  <tr key={`${line.source}:${line.label}:${index}`} data-finance-cost-line={line.source} className="border-t border-border">
                    {/* A manual line is worded from its category in the UI language; the server's label is Turkish. */}
                    <td className="px-5 py-2.5 font-medium text-foreground">
                      {line.source === "manual" && line.category ? categoryLabel(line.category, t) : line.label}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{fmt.money(line.cents)}</td>
                    <td className="px-3 py-2.5">
                      <FinancePill tone={source.tone}>{source.text}</FinancePill>
                    </td>
                    <td className="px-5 py-2.5 text-(length:--text-compact) text-muted-foreground">
                      {line.source === "agent"
                        ? line.taskCount
                          ? t("financeTabs.campaign.cost.lineTasks", { count: line.taskCount })
                          : null
                        : line.areaName
                          ? t("financeTabs.campaign.cost.lineArea", { area: line.areaName })
                          : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-border bg-muted/50 font-semibold text-foreground">
                <th scope="row" className="px-5 py-2.5 text-left">{t("financeTabs.campaign.cost.total")}</th>
                <td className="px-3 py-2.5 text-right tabular-nums" data-finance-cost-total="">{fmt.money(money.cost.totalCents)}</td>
                <td className="px-3 py-2.5" />
                <td className="px-5 py-2.5 text-(length:--text-compact) font-medium text-muted-foreground" data-finance-cost-areas="">
                  {compareCents(areaCents.adCents, "0") > 0
                    ? t("financeTabs.campaign.cost.areasCountWithAds", {
                        amount: fmt.money(areaCents.totalCents),
                        manual: fmt.money(areaCents.manualCents),
                        ad: fmt.money(areaCents.adCents),
                      })
                    : compareCents(areaCents.manualCents, "0") > 0
                      ? t("financeTabs.campaign.cost.areasCount", { amount: fmt.money(areaCents.manualCents) })
                      : t("financeTabs.campaign.cost.areasNone")}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeTabs.campaign.cost.footnote")}</p>
      {hasAdLines ? (
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-cost-ad-note="">
          {t("financeTabs.campaign.cost.adFootnote")}
        </p>
      ) : null}
    </Section>
  );
}

function ProductRevenue({ money }: { money: BusinessCampaignMoney }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const period = revenuePeriod(money, fmt);
  return (
    <Section block="campaign-products" title={t("financeTabs.campaign.products.title")} aside={period ?? undefined}>
      {money.byProduct.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("financeTabs.campaign.products.empty")}</p>
      ) : (
        <ul className="flex flex-col" aria-label={t("financeTabs.campaign.products.title")}>
          {money.byProduct.map((product) => (
            <li key={product.projectId} data-finance-product={product.projectId} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border py-2.5 text-sm first:border-t-0">
              {/* Decision 6 of phase 1b: a non-owner gets no name of a product they may not read. */}
              <span className="min-w-0 flex-1 font-medium text-foreground">{product.name ?? t("financeBudget.table.productHidden")}</span>
              <span className="w-24 text-right font-medium tabular-nums text-foreground">{fmt.money(product.cents)}</span>
              <span className="flex w-40 items-center gap-2">
                <span aria-hidden="true" className="block h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <span className="block h-full rounded-full bg-foreground" style={{ width: `${Math.min(100, Math.max(0, Number(product.sharePercent ?? "0")))}%` }} />
                </span>
                <span className="w-10 text-right text-(length:--text-compact) text-muted-foreground">
                  {formatPercent(product.sharePercent, { locale: fmt.locale })}
                </span>
              </span>
            </li>
          ))}
          <li className="flex flex-wrap items-center gap-x-4 border-t border-border py-2.5 text-sm font-semibold text-foreground">
            <span className="min-w-0 flex-1">{t("financeTabs.campaign.products.total")}</span>
            <span className="w-24 text-right tabular-nums">{fmt.money(money.revenue.totalCents)}</span>
            <span className="w-40" />
          </li>
        </ul>
      )}
    </Section>
  );
}

function VerdictPanel({ money }: { money: BusinessCampaignMoney }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const target = campaignTargetRatio(money);
  const ratio = money.verdict.ratio;
  const perDollar = (value: string | null) =>
    value === null ? "—" : t("financeTabs.campaign.verdict.perDollar", { ratio: formatRatio(value, { locale: fmt.locale }) });
  const againstTarget = target && ratio ? compareDecimal(ratio, target) >= 0 : null;
  const rows = [
    { key: "target", label: t("financeTabs.campaign.verdict.target"), value: target ? perDollar(target) : t("financeTabs.campaign.verdict.noTarget") },
    { key: "today", label: t("financeTabs.campaign.verdict.today"), value: perDollar(ratio) },
    { key: "extra", label: t("financeTabs.campaign.verdict.extra"), value: perDollar(money.verdict.extraRatio) },
    {
      key: "payback",
      label: t("financeTabs.campaign.verdict.payback"),
      value: money.verdict.paybackDay !== null
        ? t("financeTabs.campaign.verdict.paybackDay", { day: money.verdict.paybackDay })
        : t("financeTabs.campaign.verdict.noPayback"),
    },
  ];
  return (
    <Section block="campaign-verdict" title={t("financeTabs.campaign.verdict.title")} aside={<VerdictPill verdict={money.verdict.verdict} />}>
      <dl className="flex flex-col text-sm">
        {rows.map((row) => (
          <div key={row.key} data-finance-verdict-row={row.key} className="flex items-baseline justify-between gap-3 border-t border-border py-2 first:border-t-0">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="font-semibold tabular-nums text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
      {againstTarget !== null ? (
        <FinancePill tone={againstTarget ? "ok" : "warn"} className="self-start" data-finance-target-state={againstTarget ? "above" : "below"}>
          {againstTarget ? t("financeTabs.campaign.verdict.aboveTarget") : t("financeTabs.campaign.verdict.belowTarget")}
        </FinancePill>
      ) : null}
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
        {money.verdict.verdict === "early"
          ? t("financeTabs.campaign.verdict.ruleEarly")
          : t("financeTabs.campaign.verdict.rule")}
      </p>
    </Section>
  );
}

function HowMeasured({ money }: { money: BusinessCampaignMoney }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const baseline = money.revenue.baselinePerDayCents;
  const lines = [
    { key: "revenue", head: t("financeTabs.campaign.method.revenueHead"), text: t(`financeTabs.campaign.method.revenue.${money.basis ?? "plain"}`) },
    {
      key: "extra",
      head: t("financeTabs.campaign.method.extraHead"),
      text: baseline ? t("financeTabs.campaign.method.extra", { amount: fmt.money(baseline) }) : t("financeTabs.campaign.method.extraNone"),
    },
    { key: "cost", head: t("financeTabs.campaign.method.costHead"), text: t("financeTabs.campaign.method.cost") },
    { key: "caution", head: t("financeTabs.campaign.method.cautionHead"), text: t("financeTabs.campaign.method.caution") },
  ];
  return (
    <Section block="campaign-method" title={t("financeTabs.campaign.method.title")}>
      <ul className="flex flex-col gap-2">
        {lines.map((line) => (
          <li key={line.key} className="flex items-start gap-2.5 text-(length:--text-compact) leading-relaxed text-muted-foreground">
            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground" />
            <span>
              <span className="font-semibold text-foreground">{line.head}</span> {line.text}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function MoneyDecisions({ money }: { money: BusinessCampaignMoney }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const pending = money.pendingDecisions;
  const approvedDay = money.budget?.status === "approved" && money.budget.decidedAt ? viewerDay(money.budget.decidedAt, fmt) : null;
  return (
    <Section block="campaign-decisions" title={t("financeTabs.campaign.decisions.title")}>
      {pending.length === 0 ? (
        <p className="text-sm leading-relaxed text-foreground" data-finance-no-decisions="">
          {t("financeTabs.campaign.decisions.none")}{" "}
          {approvedDay
            ? money.budget?.decidedByName
              ? t("financeTabs.campaign.decisions.budgetApprovedBy", { day: fmt.day(approvedDay), name: money.budget.decidedByName })
              : t("financeTabs.campaign.decisions.budgetApproved", { day: fmt.day(approvedDay) })
            : null}
        </p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t("financeTabs.campaign.decisions.title")}>
          {pending.map((decision) => (
            <li key={decision.linkId} data-finance-pending-decision={decision.kind} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="font-medium text-foreground">{t(`financeTabs.campaign.decisions.kinds.${decision.kind}`)}</span>
              {decision.interactionId ? (
                <Link
                  to={decisionDetailPath({ subjectKind: "interaction", subjectId: decision.interactionId })}
                  className="text-(length:--text-compact) font-medium text-foreground underline underline-offset-4"
                >
                  {t("financeTabs.campaign.decisions.open")}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Link to="/decision-center" className="self-start text-(length:--text-compact) font-medium text-foreground underline underline-offset-4">
        {t("financeTabs.campaign.decisions.center")}
      </Link>
    </Section>
  );
}

/** "Sonra ne olacak": the campaign's end while it still runs (the draft's result card and lasting effect are not built). */
function WhatsNext({ money }: { money: BusinessCampaignMoney }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  if (!money.targetDate || !campaignStillRunning(money.status)) return null;
  return (
    <Section block="campaign-next" title={t("financeTabs.campaign.next.title")}>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-campaign-end="">
        <span className="font-semibold text-foreground">{t("financeTabs.campaign.next.endsOn", { day: fmt.day(money.targetDate) })}</span>{" "}
        {t("financeTabs.campaign.next.endsText")}
      </p>
    </Section>
  );
}

/**
 * Fork (finance, phase 2): a campaign's "Para" tab (doc §4.9, §6.4, §11.1, draft FinansKampanya), inside
 * `RoadmapItemPage` (`?tab=money`). Reads `GET /roadmap-items/:id/money`: the campaign budget and its use, the cost
 * (manual entries plus the agent cost of the campaign's own tasks, never counted against an area), the revenue of its
 * Adapty screens day by day against the baseline, revenue per product, the verdict next to the campaign's own target
 * and its waiting money cards (answered in the Decision Center, H10). Owners and marketing deciders edit the screens and
 * the target; owners set the campaign budget directly and marketing deciders ask for it with a card
 * (`CampaignBudgetPanel`). The page already has a side rail, so the draft's aside becomes rows of the tab. The draft's "Sonuç kartı",
 * "Kalıcı etki" and "Değerler örnektir" are not built (§11.4 #46, §11.3).
 */
export function CampaignMoneyTab({
  companyId,
  itemId,
  access,
  archived = false,
}: {
  companyId: string;
  itemId: string;
  access: BusinessFinanceAccess;
  /** Review 2 #21: the roadmap item is archived; its budget is shown read only (every write answers 404). */
  archived?: boolean;
}) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: queryKeys.businessFinance.campaignMoney(companyId, itemId),
    queryFn: () => businessFinanceApi.campaignMoney(companyId, itemId),
    retry: false,
  });

  if (query.isLoading) return <PageSkeleton variant="detail" />;
  if (query.isError || !query.data) {
    return (
      <div data-finance-campaign-money="error">
        <EmptyState
          icon={Wallet}
          title={t("financeTabs.campaign.loadError")}
          message={financeErrorText(query.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void query.refetch()}
        />
      </div>
    );
  }
  const money = query.data;
  return (
    <div className="flex flex-col gap-6" data-finance-campaign-money="ready">
      <CampaignTiles money={money} />
      <CampaignRevenueChart money={money} />
      <div className="grid gap-6 lg:grid-cols-2">
        <VerdictPanel money={money} />
        <HowMeasured money={money} />
      </div>
      <CostBreakdown money={money} />
      <div className="grid gap-6 lg:grid-cols-2">
        <ProductRevenue money={money} />
        <div className="flex min-w-0 flex-col gap-6">
          {/* Phase-2 integration: the campaign budget, set by owners and asked for by marketing deciders (§6.4). */}
          <CampaignBudgetPanel companyId={companyId} itemId={itemId} money={money} access={access} archived={archived} />
          <MoneyDecisions money={money} />
          <WhatsNext money={money} />
        </div>
      </div>
      <CampaignMoneySettings companyId={companyId} itemId={itemId} money={money} access={access} />
    </div>
  );
}
