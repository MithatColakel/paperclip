import { useId, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight } from "lucide-react";
import type { BusinessFinanceAccess, BusinessMonth, BusinessReturnDetail, BusinessReturnsView } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { CampaignFunnel } from "./CampaignFunnel";
import { CampaignSettings } from "./CampaignMapping";
import { CountryTable } from "./CountryTable";
import { ErrorNote, ToneBox } from "./FinanceBits";
import { financeErrorCode, financeErrorDetail, financeErrorText } from "./finance-errors";
import { FINANCE_BUDGET_PATH, financeToneIconColor } from "./finance-model";
import { instantDay } from "./history-model";
import { forecastHref } from "./forecast-model";
import { ForecastScorecard } from "./ForecastScorecard";
import { useOverviewFormat, type OverviewFormat } from "./overview-format";
import { ReturnCurve } from "./ReturnCurve";
import { DecisionStatePill, ReturnsVerdictPill, verdictWaitText } from "./ReturnsBits";
import { adviceTexts, returnsRowSub } from "./ReturnsTable";
import {
  RETURNS_VERDICT_TONE,
  canOpenStopCard,
  curveBars,
  rowAdvice,
  rowDecision,
  verdictWait,
  type ReturnsRow,
} from "./returns-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * A refused "Durdurma kartı aç" (review 2 #3): `stop_card_too_soon` names the day the "Devam et" wait ends from
 * `details.reopenAfter`; every other code keeps its text.
 */
function stopRefusalText(error: unknown, fmt: OverviewFormat, t: Translate): string {
  if (financeErrorCode(error) === "stop_card_too_soon") {
    const day = instantDay(financeErrorDetail(error, "reopenAfter"));
    if (day) return t("financeReturns.stop.tooSoon", { day: fmt.day(day) });
  }
  return financeErrorText(error, t);
}

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: string | null }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border border-border px-3.5 py-3" data-finance-stat="">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold tabular-nums text-foreground" style={tone ? { color: tone } : undefined}>
        {value}
      </span>
      {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
    </div>
  );
}

/** The 2 × 2 figures of the side panel, by the row's kind (draft FinansGetiri `sel.stats`). */
function Stats({ row, view, fmt, t }: { row: ReturnsRow; view: BusinessReturnsView; fmt: OverviewFormat; t: Translate }) {
  const month = fmt.monthName(view.month);
  if (row.kind === "paperclip_campaign") {
    return (
      <>
        <Stat label={t("financeReturns.stats.cost")} value={fmt.money(row.monthSpendCents)} note={t("financeReturns.stats.costNote")} />
        <Stat label={t("financeReturns.stats.revenue")} value={fmt.money(row.revenueCents ?? null)} note={t("financeReturns.table.fromScreens")} />
        <Stat label={t("financeReturns.stats.flat")} value={fmt.ratio(row.flatRatio ?? null)} />
        <Stat
          label={t("financeReturns.stats.payback")}
          value={row.payback.day !== null ? t("financeReturns.stats.paybackCampaignDay", { day: row.payback.day }) : "—"}
        />
      </>
    );
  }
  if (row.kind === "non_ad") {
    return (
      <>
        <Stat label={t("financeReturns.stats.cost")} value={fmt.money(row.monthSpendCents)} />
        <Stat label={t("financeReturns.stats.totalRatio")} value={fmt.ratio(row.flatRatio ?? null)} note={t("financeReturns.table.totalMethod")} />
      </>
    );
  }
  if (row.verdict === "early") {
    const wait = verdictWait(row, view.rule, view.asOfDay);
    return (
      <>
        <Stat label={t("financeReturns.stats.spend", { month })} value={fmt.money(row.monthSpendCents)} note={t("financeReturns.stats.age", { count: row.ageDays })} />
        <Stat label={t("financeReturns.stats.paid")} value={row.paidSubscribers === null ? "—" : fmt.count(row.paidSubscribers)} note={t("financeReturns.stats.trialsRunning")} />
        <Stat
          label={t("financeReturns.stats.ratio7")}
          value={fmt.ratio(row.ratios.d7)}
          note={t("financeReturns.stats.earlyData")}
          tone={financeToneIconColor("progress")}
        />
        <Stat
          label={t("financeReturns.stats.verdictDay")}
          value={wait?.kind === "day" ? fmt.day(wait.day) : "—"}
          note={wait ? verdictWaitText(wait, fmt, t) : undefined}
          tone={financeToneIconColor("progress")}
        />
      </>
    );
  }
  const tone = financeToneIconColor(RETURNS_VERDICT_TONE[row.verdict]);
  return (
    <>
      <Stat label={t("financeReturns.stats.spend", { month })} value={fmt.money(row.monthSpendCents)} note={t("financeReturns.stats.lifetime", { amount: fmt.money(row.lifetimeSpendCents) })} />
      <Stat
        label={t("financeReturns.stats.paid")}
        value={row.paidSubscribers === null ? "—" : fmt.count(row.paidSubscribers)}
        note={row.costPerSubscriberCents !== null ? t("financeReturns.table.perSubscriber", { amount: fmt.money(row.costPerSubscriberCents, 2) }) : undefined}
      />
      <Stat label={t("financeReturns.stats.ratio60")} value={fmt.ratio(row.ratios.d60)} tone={tone} />
      <Stat
        label={t("financeReturns.stats.payback")}
        value={row.payback.day !== null ? t("financeReturns.stats.paybackDays", { count: row.payback.day }) : t("financeReturns.stats.paybackNone")}
        note={row.payback.day !== null ? undefined : t("financeReturns.payback.notBack")}
        tone={tone}
      />
    </>
  );
}

/**
 * Fork (finance campaign panel, 2026-12-03): the detail the campaign panel already read (with its picked window), so
 * the panel's Getiri tab shows the curve with its dates and leaves the funnel and the countries to their own tabs.
 */
export interface ReturnDetailPanelData {
  detail: BusinessReturnDetail | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
}

/** The ad campaign's curve, funnel and countries from `GET /returns/campaigns/:id`, with their own loading and failure. */
function AdCampaignDetail({
  companyId,
  row,
  view,
  month,
  panel = null,
}: {
  companyId: string;
  row: ReturnsRow;
  view: BusinessReturnsView;
  month: BusinessMonth | null;
  panel?: ReturnDetailPanelData | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const detailQuery = useQuery({
    queryKey: queryKeys.businessFinance.returnDetail(companyId, row.id, month),
    queryFn: () => businessFinanceApi.returnDetail(companyId, row.id, month),
    enabled: panel === null,
  });
  const detail = panel ? panel.detail : detailQuery.data;
  const loading = panel ? panel.loading : detailQuery.isLoading;
  const error = panel ? panel.error : detailQuery.error;
  const retry = panel ? panel.onRetry : () => void detailQuery.refetch();
  if (loading && !detail) {
    return (
      <p role="status" className="text-sm text-muted-foreground" data-finance-detail-loading="">
        {t("financeReturns.detail.loading")}
      </p>
    );
  }
  if (!detail) {
    return (
      <div className="flex flex-wrap items-center gap-2" data-finance-detail-error="">
        <ErrorNote>{t("financeReturns.detail.loadError", { reason: financeErrorText(error, t) })}</ErrorNote>
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          {t("finance.common.retry")}
        </Button>
      </div>
    );
  }
  const measured = curveBars(detail.curve).measured > 0;
  return (
    <>
      {measured ? (
        <ReturnCurve
          curve={detail.curve}
          payback={detail.payback}
          incomplete={detail.incomplete}
          window={panel && detail.window ? detail.window : null}
          startDay={panel ? (detail.campaign?.startDay ?? null) : null}
        />
      ) : (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-curve-empty="">
          {t("financeReturns.curve.noteNone")}
        </p>
      )}
      {panel ? null : <CampaignFunnel funnel={detail.funnel} month={detail.month ?? view.month} />}
      {panel ? null : <CountryTable countries={detail.countries} />}
      <span className="text-(length:--text-compact) text-muted-foreground" data-finance-detail-fresh={detail.freshness.late ? "late" : "ok"}>
        {detail.freshness.lastDataDay
          ? t(detail.freshness.late ? "financeReturns.detail.freshLate" : "financeReturns.detail.fresh", { day: fmt.day(detail.freshness.lastDataDay) })
          : t("financeReturns.detail.freshNone")}
      </span>
    </>
  );
}

function EmptyBox({ title, text, kind }: { title: string; text: string; kind: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-border px-6 py-6" data-finance-detail-empty={kind}>
      <span className="text-sm font-semibold text-foreground">{title}</span>
      <span className="text-sm leading-relaxed text-muted-foreground">{text}</span>
    </div>
  );
}

function SideBox({ children, tone, kind }: { children: ReactNode; tone?: "warn" | "danger" | null; kind: string }) {
  return tone ? (
    <ToneBox tone={tone} className="flex flex-col gap-2 px-5 py-4" data-finance-side={kind}>
      {children}
    </ToneBox>
  ) : (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-5 py-4" data-finance-side={kind}>
      {children}
    </div>
  );
}

/**
 * Fork (finance, phase 2): the selected row of Getiri (draft FinansGetiri "Seçili kampanya"). An ad campaign gets its
 * curve, funnel, countries and freshness; a Paperclip campaign and a non-ad area say how they are measured instead. The
 * side shows the stop card (open, answered, or "Durdurma kartı aç" for a losing ad campaign when the viewer may open
 * one), the advice of the verdict rule with a budget link for a campaign worth growing, the four figures and, for owners
 * and marketing deciders, the campaign's mapping. Cards are answered in the Decision Center, never here (H10, §11.4 #54).
 */
export function ReturnDetail({
  companyId,
  access,
  view,
  row,
  month,
  onOpenStop,
  openingStop,
  stopError,
  panel = null,
}: {
  companyId: string;
  access: BusinessFinanceAccess;
  view: BusinessReturnsView;
  row: ReturnsRow;
  /** The page's `?month=` (null: the current month), passed on to the detail read and the budget link. */
  month: BusinessMonth | null;
  onOpenStop: (row: ReturnsRow) => void;
  openingStop: boolean;
  /** A refused "Durdurma kartı aç" of this row, shown with its code's text. */
  stopError: unknown;
  /** Fork (finance campaign panel, 2026-12-03): inside the campaign panel, one column with the panel's detail. */
  panel?: ReturnDetailPanelData | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const now = new Date();
  const decision = rowDecision(row, now);
  // Review 2 #18: a losing ad campaign's advice says when stop cards are off; borderline work without ads has no bid.
  const advice = rowAdvice(row, { now, stopCards: access.can.openStopCard });
  const adviceShort = adviceTexts(advice, row, view, fmt, t, decision);
  const wait = verdictWait(row, view.rule, view.asOfDay);
  const owner = access.role === "owner";
  const budgetHref = row.areaId ? `${FINANCE_BUDGET_PATH}${month ? `?month=${encodeURIComponent(month)}` : ""}` : null;
  const campaignHref =
    row.kind === "paperclip_campaign" ? `/roadmap/${encodeURIComponent(row.id)}${access.features.campaignMoney ? "?tab=money" : ""}` : null;
  const canGrow = (advice === "keep" || advice === "test") && row.areaId !== null && (access.can.setBudget || access.can.requestBudget);
  const adviceValues = { days: view.rule.verdictDays, ratio: fmt.ratio(row.ratios.d60 ?? row.flatRatio ?? null) };
  // Decision C: after "Devam et" the texts name the day the 14-day wait ends, when the row carries it.
  const keptUntil = decision?.kind === "kept" ? decision.until : null;
  const adviceText =
    advice === "wait"
      ? wait
        ? verdictWaitText(wait, fmt, t, "long")
        : ""
      : advice === "kept" && keptUntil
        ? t("financeReturns.adviceText.keptUntil", { day: fmt.day(keptUntil) })
        : t(`financeReturns.adviceText.${advice}`, adviceValues);
  // Fork (finance) plan 2026-12-04 Faz 3: the 1-year forecast of the campaign's own read, else of its Getiri row.
  const forecast = row.kind === "ad_campaign" ? (panel?.detail?.row.forecast ?? row.forecast ?? null) : null;

  return (
    <section
      aria-labelledby={titleId}
      className={cn("flex flex-col gap-6", panel ? null : "rounded-xl border border-border p-5 lg:flex-row lg:items-start")}
      data-finance-detail={row.id}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className={cn("flex flex-wrap items-center gap-2.5", panel ? "sr-only" : null)}>
              <h2 id={titleId} className="text-base font-semibold text-foreground">
                {row.name}
              </h2>
              <ReturnsVerdictPill verdict={row.verdict} />
              {decision ? <DecisionStatePill decision={decision} /> : null}
            </div>
            <span className="text-(length:--text-compact) text-muted-foreground" data-finance-detail-sub="">
              {/* Review 2 #11: a Paperclip campaign's amount is its cost to date (§6.4), not "{Ay} harcaması". */}
              {row.kind === "paperclip_campaign"
                ? t("financeReturns.detail.subCampaign", { sub: returnsRowSub(row, view.products, t), amount: fmt.money(row.monthSpendCents) })
                : t("financeReturns.detail.sub", { sub: returnsRowSub(row, view.products, t), month: fmt.monthName(view.month), amount: fmt.money(row.monthSpendCents) })}
            </span>
          </div>
          {campaignHref ? (
            <Button asChild variant="outline" size="sm">
              <Link to={campaignHref}>
                {t("financeReturns.detail.openCampaign")}
                <ChevronRight aria-hidden="true" />
              </Link>
            </Button>
          ) : budgetHref ? (
            <Button asChild variant="outline" size="sm">
              <Link to={budgetHref}>
                {t("financeReturns.detail.openBudget")}
                <ChevronRight aria-hidden="true" />
              </Link>
            </Button>
          ) : null}
        </div>

        {row.brandSearch ? (
          <ToneBox tone="warn" role="note" className="flex items-start gap-2.5 px-4 py-3" data-finance-brand-warning="">
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold">{t("financeReturns.brand.warnTitle")}</span>
              <span className="text-(length:--text-compact) leading-relaxed text-foreground">{t("financeReturns.brand.warnText")}</span>
            </span>
          </ToneBox>
        ) : null}

        {/* Fork (finance) plan 2026-12-04 Faz 3: the campaign's scorecard on top, beside (never instead of) the verdict. */}
        {forecast ? <ForecastScorecard forecast={forecast} forecastHref={forecastHref({ month })} /> : null}

        {row.verdict === "early" && row.kind === "ad_campaign" ? (
          <EmptyBox
            kind="early"
            title={t("financeReturns.detail.earlyTitle", { count: row.ageDays })}
            text={wait ? verdictWaitText(wait, fmt, t, "long") : t("financeReturns.detail.earlyText")}
          />
        ) : null}

        {row.kind === "ad_campaign" ? (
          <AdCampaignDetail companyId={companyId} row={row} view={view} month={month} panel={panel} />
        ) : row.kind === "paperclip_campaign" ? (
          <EmptyBox
            kind="campaign"
            title={t("financeReturns.detail.campaignTitle")}
            text={t("financeReturns.detail.campaignText", {
              cost: fmt.money(row.monthSpendCents),
              revenue: fmt.money(row.revenueCents ?? null),
              ratio: fmt.ratio(row.flatRatio ?? null),
            })}
          />
        ) : (
          <EmptyBox kind="nonAd" title={t("financeReturns.detail.nonAdTitle")} text={t("financeReturns.detail.nonAdText")} />
        )}
      </div>

      <aside aria-label={t("financeReturns.detail.side")} className={cn("flex w-full flex-col gap-4", panel ? null : "lg:w-80 lg:shrink-0")}>
        {decision ? (
          <SideBox kind={`decision-${decision.kind}`} tone={decision.kind === "open" ? "warn" : null}>
            <span className="text-xs font-medium text-muted-foreground">{t("financeReturns.decisionBox.category")}</span>
            <span className="text-sm font-semibold text-foreground">{t(`financeReturns.decisionBox.${decision.kind}Title`)}</span>
            <span className="text-(length:--text-compact) leading-relaxed text-foreground" data-finance-decision-text="">
              {keptUntil
                ? t("financeReturns.decisionBox.keptTextUntil", { day: fmt.day(keptUntil) })
                : t(`financeReturns.decisionBox.${decision.kind}Text`)}
            </span>
            {decision.interactionId ? (
              <Link
                to={decisionDetailPath({ subjectKind: "interaction", subjectId: decision.interactionId })}
                className="self-start text-(length:--text-compact) font-medium text-foreground underline underline-offset-4"
              >
                {t("financeReturns.decisionBox.open")}
              </Link>
            ) : null}
          </SideBox>
        ) : null}

        {canOpenStopCard(row, access, now) ? (
          <SideBox kind="stop" tone="danger">
            <span className="text-sm font-semibold">{t("financeReturns.stop.title")}</span>
            <span className="text-(length:--text-compact) leading-relaxed text-foreground">{t("financeReturns.stop.text")}</span>
            <Button type="button" className="self-start" disabled={openingStop} onClick={() => onOpenStop(row)} data-finance-open-stop={row.id}>
              {openingStop ? t("financeReturns.stop.opening") : t("financeReturns.stop.open")}
            </Button>
            {stopError ? <ErrorNote>{t("financeReturns.stop.failed", { reason: stopRefusalText(stopError, fmt, t) })}</ErrorNote> : null}
          </SideBox>
        ) : null}

        <SideBox kind={`advice-${advice}`}>
          <h3 className="text-sm font-semibold text-foreground">{t("financeReturns.detail.advice", { advice: adviceShort.label })}</h3>
          {adviceText ? <p className="text-(length:--text-compact) leading-relaxed text-foreground">{adviceText}</p> : null}
          {canGrow ? (
            <Link
              to={`${FINANCE_BUDGET_PATH}?request=new&areaId=${encodeURIComponent(row.areaId ?? "")}`}
              className="self-start text-(length:--text-compact) font-medium text-foreground underline underline-offset-4"
              data-finance-grow=""
            >
              {owner ? t("financeReturns.detail.growOwner") : t("financeReturns.detail.growRequest")}
            </Link>
          ) : null}
        </SideBox>

        <div className="grid grid-cols-2 gap-3" data-finance-stats="">
          <Stats row={row} view={view} fmt={fmt} t={t} />
        </div>

        {row.kind === "ad_campaign" && access.can.mapCampaigns ? <CampaignSettings companyId={companyId} campaignId={row.id} owner={owner} /> : null}
      </aside>
    </section>
  );
}
