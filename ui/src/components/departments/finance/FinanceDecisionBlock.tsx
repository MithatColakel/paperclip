import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import {
  BUSINESS_DEVICE_ALLOWED_ROLES,
  BUSINESS_FINANCE_FEATURES,
  BUSINESS_SOURCE_SERVICES,
  compareCents,
  formatPercent,
  formatRatio,
  percent,
  subtractCents,
  type BusinessDecisionMoneyBlock,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { ApiError } from "../../../api/client";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ConnectionGuideDisclosure } from "./ConnectionGuide";
import { ErrorNote, FinancePill } from "./FinanceBits";
import { budgetBarWidth, budgetMonthName, formatSignedMoney, overrunBarWidths } from "./budget-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import {
  FINANCE_BUDGET_PATH,
  FINANCE_SOURCES_PATH,
  financeAddSourceParam,
  financeAddSourcePath,
  financeHueStyle,
  financeTabPath,
  financeToneStyle,
} from "./finance-model";
// Fork (finance, phase 2): the stop card's chart, its answer and the verdict pills.
import { VERDICT_TONE, stopAnswer, stopBelowTarget, stopRatioChart } from "./history-model";
// Fork (finance, phase-2 integration): a Paperclip campaign's own budget request (one budget, no month).
import { CampaignMoneyLink, CampaignRequestFigures, campaignRequestStatusText } from "./CampaignRequestFigures";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A link the viewer may not read (or none at all) answers 404; the card then shows no money block (§10.7). */
function hiddenError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 403);
}

function Tile({ label, value, accent, note }: { label: string; value: ReactNode; accent?: boolean; note?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={accent ? "text-lg font-semibold text-foreground" : "text-lg font-medium text-foreground"}>{value}</span>
      {note ? <span className="flex flex-wrap items-center gap-1.5 text-xs leading-snug text-muted-foreground">{note}</span> : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 text-sm sm:flex-row sm:gap-4">
      <span className="shrink-0 text-muted-foreground sm:w-32">{label}</span>
      <span className="min-w-0 flex-1 text-foreground">{children}</span>
    </div>
  );
}

function BudgetLink({ month, t }: { month: string | null; t: Translate }) {
  return (
    <Link
      to={month ? `${FINANCE_BUDGET_PATH}?month=${encodeURIComponent(month)}` : FINANCE_BUDGET_PATH}
      className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
    >
      {t("financeBudget.block.openBudget")}
    </Link>
  );
}

function RequestBlock({
  block,
  fmt,
  t,
  returns,
}: {
  block: NonNullable<BusinessDecisionMoneyBlock["budgetRequest"]>;
  fmt: FinanceFormat;
  t: Translate;
  /** Phase 2 has shipped: earlier requests' results are measured (§4.8); until then they stay out, like Bütçe's history. */
  returns: boolean;
}) {
  const monthLabel = block.month ? fmt.month(block.month) : "";
  // Both bars on one scale (the larger amount); display widths from the shared percent, rounded once.
  const scale =
    block.currentPlanCents && compareCents(block.currentPlanCents, block.requestedCents) > 0 ? block.currentPlanCents : block.requestedCents;
  const width = (cents: string) => budgetBarWidth(percent(cents, scale, 1));
  const showSubscribers = block.campaigns.some((campaign) => campaign.paidSubscribers !== null || campaign.costPerSubscriberCents !== null);
  const brand = block.campaigns.filter((campaign) => campaign.brandSearch);
  const expectedParts = [
    typeof block.expected.newSubscribersPerMonth === "number"
      ? t("financeBudget.block.request.expectedSubscribers", { count: fmt.count(block.expected.newSubscribersPerMonth) })
      : null,
    block.expected.ratio60Min ? t("financeBudget.block.request.expectedRatio", { ratio: formatRatio(block.expected.ratio60Min, { locale: fmt.locale }) }) : null,
  ].filter((part): part is string => Boolean(part));
  const status = block.monthStatus;
  // Phase-2 integration: a campaign's own budget has no month and no "per month"; its figures replace the area's.
  const campaign = block.campaign ?? null;
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-3">
        <Tile
          label={t(campaign ? "financeBudget.block.campaignRequest.current" : "financeBudget.block.request.current")}
          value={block.currentPlanCents ? fmt.money(block.currentPlanCents) : t("financeBudget.block.request.none")}
        />
        <Tile
          label={campaign ? t("financeBudget.block.campaignRequest.proposed") : t("financeBudget.block.request.proposed", { month: monthLabel })}
          value={fmt.money(block.requestedCents)}
          accent
        />
        <Tile
          label={t(campaign ? "financeBudget.block.campaignRequest.increase" : "financeBudget.block.request.increase")}
          value={formatSignedMoney(block.increaseCents, fmt.locale)}
        />
      </div>
      <div
        role="img"
        aria-label={
          block.currentPlanCents
            ? t("financeBudget.block.request.compareLabel", { from: fmt.money(block.currentPlanCents), to: fmt.money(block.requestedCents) })
            : t("financeBudget.block.request.compareLabelNew", { to: fmt.money(block.requestedCents) })
        }
        className="flex flex-col gap-1.5 text-xs"
        data-finance-compare=""
      >
        {(
          [
            { key: "today", cents: block.currentPlanCents, hue: "--status-task-backlog" },
            { key: "proposal", cents: block.requestedCents, hue: "--status-task-in_progress" },
          ] as const
        ).map((bar) => (
          <span key={bar.key} className="flex items-center gap-3">
            <span className="w-14 shrink-0 text-muted-foreground">{t(`financeBudget.block.request.${bar.key}`)}</span>
            <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
              <span
                className="status-fill block h-full rounded-full"
                style={{ ...financeHueStyle(bar.hue), width: `${bar.cents ? width(bar.cents) : 0}%` }}
              />
            </span>
            <span className="w-20 shrink-0 text-right tabular-nums text-foreground">{bar.cents ? fmt.money(bar.cents) : "—"}</span>
          </span>
        ))}
      </div>
      {campaign ? (
        <CampaignRequestFigures campaign={campaign} fmt={fmt} t={t} />
      ) : block.campaigns.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full border-collapse text-sm" data-finance-campaigns="">
            <thead>
              <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
                <th scope="col" className="px-3 py-2 font-medium">{t("financeBudget.block.request.campaign")}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeBudget.block.request.spend")}</th>
                {showSubscribers ? (
                  <>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeBudget.block.request.subscribers")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeBudget.block.request.perSubscriber")}</th>
                  </>
                ) : null}
                {/* Fork (finance, phase 2): the 7/30/60-day returns, the payback day and the verdict (draft FinansKararlar). */}
                {returns ? (
                  <>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeHistory.request.ratios")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeHistory.request.payback")}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t("financeHistory.request.verdict")}</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {block.campaigns.map((campaign, index) => (
                <tr key={`${campaign.name}:${index}`} className="border-t border-border">
                  <td className="px-3 py-2">
                    <span className="flex flex-col">
                      <span className="text-foreground">{campaign.name}</span>
                      {campaign.brandSearch ? (
                        <span className="text-xs text-muted-foreground">{t("financeBudget.block.request.brandSearch")}</span>
                      ) : null}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.money(campaign.monthSpendCents)}</td>
                  {showSubscribers ? (
                    <>
                      <td className="px-3 py-2 text-right tabular-nums text-foreground">
                        {campaign.paidSubscribers === null ? "—" : fmt.count(campaign.paidSubscribers)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-foreground">
                        {campaign.costPerSubscriberCents === null ? "—" : fmt.money(campaign.costPerSubscriberCents, 2)}
                      </td>
                    </>
                  ) : null}
                  {returns ? (
                    <>
                      <td className="px-3 py-2 text-right tabular-nums text-foreground" data-finance-campaign-ratios="">
                        {[campaign.ratios.d7, campaign.ratios.d30, campaign.ratios.d60]
                          .map((ratio) => formatRatio(ratio, { locale: fmt.locale }))
                          .join(" · ")}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-foreground">
                        {campaign.paybackDay === null
                          ? t("financeHistory.request.paybackNone")
                          : t("financeHistory.request.paybackDays", { count: campaign.paybackDay })}
                      </td>
                      <td className="px-3 py-2">
                        <FinancePill tone={VERDICT_TONE[campaign.verdict]} data-finance-campaign-verdict={campaign.verdict}>
                          {t(`financeSettings.verdicts.labels.${campaign.verdict}`)}
                        </FinancePill>
                      </td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("financeBudget.block.request.noCampaigns")}</p>
      )}
      {brand.length > 0 ? (
        <Row label={t("financeBudget.block.request.attention")}>
          {t("financeBudget.block.request.attentionText", { names: brand.map((campaign) => campaign.name).join(", ") })}
        </Row>
      ) : null}
      {block.expectedEffect ? (
        <div className="flex flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2.5" data-finance-effect="">
          <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {t("financeBudget.block.request.effect")}
            <FinancePill tone="warn">{t("financeBudget.block.request.estimated")}</FinancePill>
          </span>
          <span className="text-sm font-medium text-foreground">
            {t("financeBudget.block.request.effectText", {
              increase: formatSignedMoney(block.expectedEffect.increaseCents, fmt.locale),
              revenue: formatSignedMoney(block.expectedEffect.revenue60Cents, fmt.locale),
            })}
          </span>
          <span className="text-xs text-muted-foreground">{t("financeBudget.block.request.effectNote")}</span>
        </div>
      ) : null}
      {expectedParts.length > 0 ? <Row label={t("financeBudget.block.request.expected")}>{expectedParts.join(" · ")}</Row> : null}
      {returns && block.previousRequests.length > 0 ? (
        <Row label={t("financeBudget.block.request.previous")}>
          <span className="flex flex-col gap-0.5" data-finance-previous="">
            {block.previousRequests.slice(0, 2).map((request) => {
              const values = {
                month: fmt.month(request.month),
                to: fmt.money(request.toCents),
                result: t(`financeBudget.results.${request.result}`),
              };
              return (
                <span key={request.month}>
                  {request.fromCents
                    ? t("financeBudget.block.request.previousLine", { ...values, from: fmt.money(request.fromCents) })
                    : t("financeBudget.block.request.previousLineNew", values)}
                </span>
              );
            })}
          </span>
        </Row>
      ) : null}
      {campaign ? (
        <Row label={t("financeBudget.block.campaignRequest.statusLabel")}>
          <span data-finance-month-status="campaign">{campaignRequestStatusText(status, fmt, t)}</span>
        </Row>
      ) : (
        <Row label={t("financeBudget.block.request.month")}>
          <span data-finance-month-status="">
            {compareCents(status.planCents, "0") > 0
              ? t("financeBudget.block.request.monthStatus", {
                  plan: fmt.money(status.planCents),
                  spent: fmt.money(status.spentCents),
                  forecast: fmt.money(status.forecastCents),
                })
              : t("financeBudget.block.request.monthNoPlan", { spent: fmt.money(status.spentCents) })}
            {status.fillDay ? ` ${t("financeBudget.block.request.monthFill", { day: fmt.day(status.fillDay) })}` : ""}
          </span>
        </Row>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{t("financeBudget.block.request.requester", { name: block.requesterName })}</span>
        {block.draftedByAgentName ? <span>{t("financeBudget.block.request.fromAgentDraft", { agent: block.draftedByAgentName })}</span> : null}
        {campaign ? <CampaignMoneyLink roadmapItemId={campaign.roadmapItemId} t={t} /> : <BudgetLink month={block.month} t={t} />}
      </div>
    </>
  );
}

function OpenedBy({ text }: { text: string | null }) {
  return text ? <span data-finance-opened-by="">{text}</span> : null;
}

/** "Açan: …" (doc §10.3 footer, §11.4 #8): who opened the card; nothing when the person or agent is gone (`name` null). */
function openedByText(openedBy: BusinessDecisionMoneyBlock["openedBy"], t: Translate): string | null {
  if (!openedBy?.name) return null;
  return t(openedBy.actorType === "agent" ? "financeBudget.block.openedByAgent" : "financeBudget.block.openedBy", { name: openedBy.name });
}

function OverrunBlock({
  block,
  fmt,
  t,
  opener,
}: {
  block: NonNullable<BusinessDecisionMoneyBlock["overrun"]>;
  fmt: FinanceFormat;
  t: Translate;
  opener: string | null;
}) {
  const widths = overrunBarWidths(block);
  const left = subtractCents(block.planCents, block.spentCents);
  const leftCents = compareCents(left, "0") > 0 ? left : "0";
  const spentShare = formatPercent(block.spentPercent, { locale: fmt.locale });
  return (
    <>
      <div
        role="img"
        aria-label={t("financeBudget.block.overrun.barLabel", {
          month: fmt.month(block.month),
          plan: fmt.money(block.planCents),
          spent: fmt.money(block.spentCents),
          forecast: fmt.money(block.forecastCents),
          over: fmt.money(block.overByCents),
        })}
        className="flex flex-col gap-1.5"
        data-finance-overrun-bar=""
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span className="text-foreground">
            {t("financeBudget.block.overrun.spent", { spent: fmt.money(block.spentCents), percent: spentShare, left: fmt.money(leftCents) })}
          </span>
          <span className="text-muted-foreground">{t("financeBudget.block.overrun.cap", { plan: fmt.money(block.planCents) })}</span>
        </div>
        <div className="relative h-3 w-full">
          <div className="absolute inset-0 overflow-hidden rounded-full bg-muted">
            <div className="status-fill absolute inset-y-0 left-0" style={{ ...financeHueStyle("--status-task-in_progress"), width: `${widths.spent}%` }} />
            <div
              className="status-fill absolute inset-y-0"
              style={{ ...financeHueStyle("--status-task-blocked"), left: `${widths.cap}%`, width: `${widths.over}%` }}
            />
          </div>
          <div aria-hidden="true" className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground" style={{ left: `${widths.cap}%` }} />
        </div>
        <span className="text-xs font-medium text-destructive">
          {t("financeBudget.block.overrun.forecast", { forecast: fmt.money(block.forecastCents), over: fmt.money(block.overByCents) })}
        </span>
      </div>
      <div aria-hidden="true" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="status-fill size-2.5 rounded-xs" style={financeHueStyle("--status-task-in_progress")} />
          {t("financeBudget.block.overrun.legendSpent")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-0.5 rounded-full bg-foreground" />
          {t("financeBudget.block.overrun.legendCap")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="status-fill size-2.5 rounded-xs" style={financeHueStyle("--status-task-blocked")} />
          {t("financeBudget.block.overrun.legendOver")}
        </span>
      </div>
      {block.fillDay ? <p className="text-sm text-foreground">{t("financeBudget.block.overrun.fill", { day: fmt.day(block.fillDay) })}</p> : null}
      <p className="text-xs text-muted-foreground">
        {t("financeBudget.block.overrun.pace", { pace: fmt.money(block.paceCentsPerDay, 2) })}{" "}
        {t("financeBudget.block.overrun.newAmount", { amount: fmt.money(block.newAmountCents) })}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{t("financeBudget.block.overrun.opened")}</span>
        <OpenedBy text={opener} />
        <BudgetLink month={block.month} t={t} />
      </div>
    </>
  );
}

/** The labels under the stop card's bars. */
const STOP_DAY_KEYS = {
  d7: "financeHistory.stop.day7",
  d30: "financeHistory.stop.day30",
  d60: "financeHistory.stop.day60",
} as const;

/** The return chart of a stop card: the 7-, 30- and 60-day returns as bars against the target line (`role="img"`). */
function StopChart({ block, fmt, t }: { block: NonNullable<BusinessDecisionMoneyBlock["stop"]>; fmt: FinanceFormat; t: Translate }) {
  const ratio = (value: string | null) => formatRatio(value, { locale: fmt.locale });
  const target = ratio(block.target);
  const chart = stopRatioChart(block.ratios, block.target);
  const below = stopBelowTarget(chart.bars);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5" data-finance-stop-chart="">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{t("financeHistory.stop.chartTitle")}</span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-foreground" />
          {t("financeHistory.stop.chartTarget", { target })}
        </span>
      </div>
      <div
        role="img"
        aria-label={t("financeHistory.stop.chartLabel", {
          d7: ratio(block.ratios.d7),
          d30: ratio(block.ratios.d30),
          d60: ratio(block.ratios.d60),
          target,
        })}
        className="relative flex h-28 items-end justify-around gap-4 border-b border-border px-2"
      >
        <span
          aria-hidden="true"
          data-finance-stop-target=""
          className="absolute inset-x-0 border-t-2 border-dashed border-foreground"
          style={{ bottom: `${chart.targetHeight}%` }}
        />
        {chart.bars.map((bar) => (
          <span key={bar.key} aria-hidden="true" className="flex h-full w-12 flex-col items-center justify-end gap-1" data-finance-stop-bar={bar.key}>
            <span className="text-xs tabular-nums text-foreground">{ratio(bar.ratio)}</span>
            <span
              className="status-fill block w-full rounded-t-sm"
              style={{ ...financeToneStyle(bar.below === false ? "ok" : "danger"), height: `${bar.height}%` }}
            />
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="flex justify-around gap-4 px-2 text-xs text-muted-foreground">
        {chart.bars.map((bar) => (
          <span key={bar.key} className="w-12 text-center">
            {t(STOP_DAY_KEYS[bar.key])}
          </span>
        ))}
      </div>
      {below ? (
        <span className="text-xs text-muted-foreground" data-finance-stop-below={below.kind}>
          {below.kind === "d60"
            ? t("financeHistory.stop.belowD60")
            : below.count === 3
              ? t("financeHistory.stop.belowThree")
              : t("financeHistory.stop.belowAll")}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Fork (finance, phase 2): the stop or continue card (§10.4, draft FinansKararlar card A): the campaign's spend, paid
 * subscribers and cost per subscriber against the other campaigns, its 60-day return against the target with the
 * verdict, the 7/30/60-day chart, how the card ended once answered (no undo, H10; Paperclip stops nothing) and "Getiri'de
 * aç" once Getiri has a page.
 */
function StopBlock({
  block,
  state,
  fmt,
  t,
  opener,
  returnsPath,
}: {
  block: NonNullable<BusinessDecisionMoneyBlock["stop"]>;
  state: BusinessDecisionMoneyBlock["state"];
  fmt: FinanceFormat;
  t: Translate;
  opener: string | null;
  returnsPath: string | null;
}) {
  const monthName = block.month ? budgetMonthName(block.month, fmt.locale) : null;
  const target = formatRatio(block.target, { locale: fmt.locale });
  const others = block.otherCampaignsCostPerSubscriber.filter((other) => other.costPerSubscriberCents !== null);
  const answer = stopAnswer(state, block);
  const answerText = !answer
    ? null
    : answer.kind === "stopped"
      ? t("financeHistory.stop.stopped")
      : answer.kind === "kept"
        ? answer.reopenDay
          ? t("financeHistory.stop.keptUntil", { day: fmt.day(answer.reopenDay) })
          : t("financeHistory.stop.kept")
        : t("financeHistory.stop.ended");
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2" data-finance-stop-tiles="">
        <Tile
          label={monthName ? t("financeHistory.stop.spend", { month: monthName }) : t("financeHistory.stop.spendNoMonth")}
          value={fmt.money(block.monthSpendCents)}
          note={
            block.productName || block.last30SpendCents ? (
              <span data-finance-stop-spend-note="">
                {[
                  block.productName,
                  // Phase-2 integration, decision 5: the card's "ayda yaklaşık" clause uses the last 30 days of spend.
                  block.last30SpendCents ? t("financeHistory.stop.last30", { amount: fmt.money(block.last30SpendCents) }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            ) : null
          }
        />
        <Tile
          label={t("financeHistory.stop.subscribers")}
          value={block.paidSubscribers === null ? "—" : fmt.count(block.paidSubscribers)}
          note={
            <span>
              {monthName
                ? t("financeHistory.stop.subscribersNote", { month: monthName })
                : t("financeHistory.stop.subscribersNoteNoMonth")}
            </span>
          }
        />
        <Tile
          label={t("financeHistory.stop.perSubscriber")}
          value={block.costPerSubscriberCents === null ? "—" : fmt.money(block.costPerSubscriberCents, 2)}
          note={
            others.length > 0 ? (
              <span data-finance-stop-others="">
                {t("financeHistory.stop.perSubscriberOthers", {
                  list: others.map((other) => `${other.name} ${fmt.money(other.costPerSubscriberCents, 2)}`).join(" · "),
                })}
              </span>
            ) : null
          }
        />
        <Tile
          label={t("financeHistory.stop.ratio60")}
          value={formatRatio(block.ratios.d60, { locale: fmt.locale })}
          accent
          note={
            <>
              <span>{t("financeHistory.stop.ratio60Note", { target })}</span>
              <FinancePill tone={VERDICT_TONE[block.verdict]} data-finance-stop-verdict={block.verdict}>
                {t(`financeSettings.verdicts.labels.${block.verdict}`)}
              </FinancePill>
            </>
          }
        />
      </div>
      <StopChart block={block} fmt={fmt} t={t} />
      {(block.verdictDays !== undefined && block.verdictDays !== 60) || block.paybackDay !== undefined ? (
        <p className="text-xs text-muted-foreground" data-finance-stop-notes="">
          {[
            block.paybackDay === undefined
              ? null
              : block.paybackDay === null
                ? t("financeHistory.stop.paybackNone")
                : t("financeHistory.stop.paybackDay", { day: block.paybackDay }),
            block.verdictDays !== undefined && block.verdictDays !== 60 ? t("financeHistory.stop.verdictDays", { days: block.verdictDays }) : null,
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      ) : null}
      {answerText ? (
        <p role="status" className="text-sm text-foreground" data-finance-stop-answer={answer?.kind}>
          {answerText}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{t("financeHistory.stop.opened")}</span>
        <OpenedBy text={opener} />
        {returnsPath ? (
          <Link to={returnsPath} className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("financeHistory.stop.openReturns")}
          </Link>
        ) : null}
      </div>
    </>
  );
}

/**
 * The connection's permission in the UI language (review 1b #19): `permission` is Turkish text the server builds on each
 * read, not a stored card text (§11.3), so the screen words it from the service. Apple Ads names its read-only role (the
 * one the device check allows), Adapty its own key, and (2026-11-30) AppsFlyer the one Finance token its apps may share,
 * AdMob its report-only Google scope and DigitalOcean its billing:read token (2026-12-01); another service keeps the
 * server's text.
 */
function connectionPermission(block: Pick<NonNullable<BusinessDecisionMoneyBlock["connection"]>, "service" | "permission">, t: Translate): string {
  if (block.service === "apple_ads") {
    return t("financeBudget.block.connection.permissionAppleAds", { role: BUSINESS_DEVICE_ALLOWED_ROLES.apple_ads[0] });
  }
  if (block.service === "adapty") return t("financeBudget.block.connection.permissionAdapty");
  if (block.service === "appsflyer") return t("financeBudget.block.connection.permissionAppsflyer");
  // Fork (finance) AdMob/DigitalOcean (doc §8.10, §8.11): AdMob reads reports only (Google scope admob.report);
  // DigitalOcean's token is a Custom Scopes one with only billing:read and an expiry.
  if (block.service === "admob") return t("financeBudget.block.connection.permissionAdmob");
  if (block.service === "digitalocean") return t("financeBudget.block.connection.permissionDigitalocean");
  return block.permission;
}

/**
 * Fork (finance, owner request 2026-11-30): where "Kurulum ekranını aç" goes on an answered card: the source's flow, or,
 * while the service has no source for it yet (a request without a product, AppsFlyer's app id), Kaynaklar's "Kaynak ekle"
 * on that service.
 */
function answeredFlowPath(block: Pick<NonNullable<BusinessDecisionMoneyBlock["connection"]>, "service" | "sourceId" | "flowPath">): string | null {
  const addable = block.sourceId === null ? financeAddSourceParam(block.service) : null;
  if (addable) return financeAddSourcePath(addable);
  return block.flowPath && block.flowPath.startsWith("/") ? block.flowPath : null;
}

function ConnectionBlock({
  block,
  open,
  t,
  opener,
  openedByPerson,
}: {
  block: NonNullable<BusinessDecisionMoneyBlock["connection"]>;
  open: boolean;
  t: Translate;
  opener: string | null;
  /** Fork (finance, owner request 2026-11-30): a person (a marketing decider) asked, not an agent. */
  openedByPerson: boolean;
}) {
  const service = (BUSINESS_SOURCE_SERVICES as Record<string, { tr: string } | undefined>)[block.service]?.tr ?? block.service;
  const flowPath = answeredFlowPath(block);
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2" data-finance-connection={block.flow}>
        <Tile label={t("financeBudget.block.connection.system")} value={service} />
        <Tile label={t("financeBudget.block.connection.permission")} value={connectionPermission(block, t)} />
        {block.flow === "device_setup" ? (
          <Tile label={t("financeBudget.block.connection.device")} value={block.deviceName ?? "—"} />
        ) : (
          <Tile label={t("financeBudget.block.connection.product")} value={block.productName ?? t("financeBudget.block.connection.productNone")} />
        )}
        <Tile
          label={t("financeBudget.block.connection.flow")}
          value={block.flow === "device_setup" ? t("financeBudget.block.connection.flowDevice") : t("financeBudget.block.connection.flowKey")}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <OpenedBy text={opener} />
        <span>{t(openedByPerson ? "financeBudget.block.connection.noKeysPerson" : "financeBudget.block.connection.noKeys")}</span>
        {!open && flowPath ? (
          <Link to={flowPath} className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("financeBudget.block.connection.openFlow")}
          </Link>
        ) : (
          <Link to={FINANCE_SOURCES_PATH} className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("financeBudget.block.connection.openSources")}
          </Link>
        )}
      </div>
      {/* Fork (finance, owner request 2026-11-30): the service's guide, so the owner reads how it connects here. */}
      <ConnectionGuideDisclosure service={block.service} />
    </>
  );
}

/**
 * Fork (finance): the money block of a finance card in the Decision Center (doc §10.7, drafts FinansKararlar and
 * FinansBaglantiIstegi): the numbers frozen when the card opened (`GET /decision-links/:interactionId`), drawn as tiles,
 * bars and a campaign table with design tokens only. The card keeps its own question, rows and answer buttons; a card
 * without a finance link (404) or that the viewer may not read shows nothing here. Budget request, overrun and
 * connection cards in phase 1; phase 2 adds the stop card (§10.4), and once returns ship (`features.returns`, §11.3)
 * the request's campaigns carry their 7/30/60-day returns, payback and verdict, and earlier requests their results
 * (§4.8), like Bütçe's history table.
 */
export function FinanceDecisionBlock({
  companyId,
  interactionId,
  features = BUSINESS_FINANCE_FEATURES,
}: {
  companyId: string;
  interactionId: string;
  /**
   * The phase flags (`BUSINESS_FINANCE_FEATURES`); campaign returns, verdicts, earlier requests' results and the stop
   * card's "Getiri'de aç" show once returns ship.
   */
  features?: { returns: boolean };
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const query = useQuery({
    queryKey: queryKeys.businessFinance.decisionLink(companyId, interactionId),
    queryFn: () => businessFinanceApi.decisionLink(companyId, interactionId),
    retry: false,
    staleTime: 30_000,
  });
  if (query.isPending) return null;
  if (query.isError) {
    if (hiddenError(query.error)) return null;
    return (
      <ErrorNote className="flex items-start gap-2">
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {t("financeBudget.block.loadError", { reason: financeErrorText(query.error, t) })}
      </ErrorNote>
    );
  }
  const block = query.data;
  // A budget request names its requester itself ("İsteyen: …"); the overrun and connection blocks name the opener.
  const opener = openedByText(block.openedBy, t);
  const body = block.budgetRequest ? (
    <RequestBlock block={block.budgetRequest} fmt={fmt} t={t} returns={features.returns} />
  ) : block.overrun ? (
    <OverrunBlock block={block.overrun} fmt={fmt} t={t} opener={opener} />
  ) : block.stop ? (
    <StopBlock
      block={block.stop}
      state={block.state}
      fmt={fmt}
      t={t}
      opener={opener}
      returnsPath={features.returns ? financeTabPath("returns") : null}
    />
  ) : block.connection ? (
    <ConnectionBlock
      block={block.connection}
      open={block.state === "open"}
      t={t}
      opener={opener}
      openedByPerson={block.openedBy?.actorType === "user"}
    />
  ) : null;
  if (!body) return null;
  return (
    <section
      aria-label={t("financeBudget.block.label")}
      data-finance-block={block.kind}
      className="flex flex-col gap-3 rounded-xl border border-border bg-muted/30 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">
          {block.connection ? t("financeBudget.block.connection.title") : t("financeBudget.block.label")}
        </h3>
        {block.connection ? null : <span className="text-xs text-muted-foreground">{t("financeBudget.block.frozen")}</span>}
      </div>
      {body}
    </section>
  );
}
