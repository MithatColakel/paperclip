import { useCallback, useId, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BarChart3, X } from "lucide-react";
import { businessMonthDays, compareCents, formatDayRange, type BusinessReturnsView } from "@paperclipai/shared";
import { Link, useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { decisionDetailPath } from "../../../components/departments/decisions/decision-list-model";
import { UnmappedCampaigns } from "../../../components/departments/finance/CampaignMapping";
import { SourceStatusPill, ToneBox } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { CampaignPanel } from "../../../components/departments/finance/CampaignPanel";
import { campaignWindowParam, parseCampaignWindowParam } from "../../../components/departments/finance/campaign-panel-model";
import { VerdictCountPills } from "../../../components/departments/finance/ReturnsBits";
import { ReturnsTable } from "../../../components/departments/finance/ReturnsTable";
import { TotalPicture } from "../../../components/departments/finance/TotalPicture";
import { VerdictRulePanel } from "../../../components/departments/finance/VerdictRulePanel";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { financeOffForOwner, financeToneIconColor, parseFinanceMonth } from "../../../components/departments/finance/finance-model";
import { longTermHref } from "../../../components/departments/finance/long-term-model";
import { forecastHref } from "../../../components/departments/finance/forecast-model";
import { useOverviewFormat } from "../../../components/departments/finance/overview-format";
import {
  adChannels,
  areaTargetMap,
  lossRows,
  parseReturnsProduct,
  productChips,
  returnsChannelKey,
  rowDecision,
  rowInProduct,
  totalPictureFor,
  unlinkedAdSpendCents,
  verdictCountItems,
  type ReturnsRow,
} from "../../../components/departments/finance/returns-model";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

/** What the last action on this page did (a stop card opened) or why it failed. */
interface ReturnsNotice {
  text: string;
  interactionId: string | null;
}

function withParams(params: URLSearchParams, changes: Record<string, string | null>): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}

function Tile({ tileKey, label, value, note, extraNote, danger = false, children }: {
  tileKey: string;
  label: string;
  value?: string;
  note?: string;
  /** A second note line under `note` (decision 8: the ad spend the campaign tile leaves out). */
  extraNote?: { text: string; marker: string } | null;
  danger?: boolean;
  children?: ReactNode;
}) {
  const body = (
    <>
      <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", danger ? undefined : "text-muted-foreground")}>
        {danger ? <AlertTriangle aria-hidden="true" className="size-3.5" /> : null}
        {label}
      </span>
      {value !== undefined ? (
        <span className="text-2xl font-semibold tabular-nums" style={danger ? { color: financeToneIconColor("danger") } : undefined}>
          {value}
        </span>
      ) : null}
      {children}
      {note ? <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{note}</span> : null}
      {extraNote ? (
        <span data-finance-tile-note={extraNote.marker} className="text-(length:--text-compact) leading-snug text-muted-foreground">
          {extraNote.text}
        </span>
      ) : null}
    </>
  );
  return danger ? (
    <ToneBox tone="danger" data-finance-tile={tileKey} className="flex flex-col gap-1.5 px-5 py-4">
      {body}
    </ToneBox>
  ) : (
    <div data-finance-tile={tileKey} className="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-5 py-4 text-foreground">
      {body}
    </div>
  );
}

/**
 * The four tiles of the draft: the month's ad spend, the 30-day return, the spend standing in losing rows, the verdicts.
 * Decision 8 of the phase-3 integration: the spend tile is named as the ad campaigns' spend, and ad spend no campaign
 * holds (which the total picture below counts) gets its own line, so the two never contradict each other.
 */
function ReturnsTiles({ view }: { view: BusinessReturnsView }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const { summary, rule } = view;
  const channels = adChannels(view.rows).map((channel) => t(`financeReturns.channels.${returnsChannelKey(channel)}`));
  const unlinked = unlinkedAdSpendCents(view);
  const losing = lossRows(view.rows);
  const waiting = losing.some((row) => rowDecision(row)?.kind === "open");
  const counts = verdictCountItems(summary.verdictCounts);
  const lossNames = losing.slice(0, 2).map((row) => row.name);
  const lossNote =
    losing.length === 0
      ? t("financeReturns.tiles.lossNone")
      : [
          losing.length > 2 ? t("financeReturns.tiles.lossMany", { names: lossNames.join(", "), count: losing.length - 2 }) : lossNames.join(", "),
          ...(waiting ? [t("financeReturns.tiles.lossWaiting")] : []),
        ].join(" · ");
  return (
    <section aria-label={t("financeReturns.tiles.label")} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Tile
        tileKey="adSpend"
        label={t("financeReturns.tiles.adSpend", { month: fmt.monthName(view.month) })}
        value={fmt.money(summary.adSpendCents)}
        note={[t("financeReturns.tiles.adCampaigns", { count: summary.adCampaignCount }), ...(channels.length > 0 ? [channels.join(", ")] : [])].join(" · ")}
        extraNote={unlinked ? { marker: "unlinked-ad-spend", text: t("financeReturns.tiles.adSpendUnlinked", { amount: fmt.money(unlinked) }) } : null}
      />
      <Tile
        tileKey="adReturn30"
        label={t("financeReturns.tiles.adReturn30")}
        value={summary.adReturn30 === null ? "—" : t("financeReturns.tiles.brought", { ratio: fmt.ratio(summary.adReturn30) })}
        note={summary.adReturn30 === null ? t("financeReturns.tiles.adReturn30None") : t("financeReturns.tiles.adReturn30Note")}
      />
      <Tile
        tileKey="loss"
        label={t("financeReturns.tiles.loss")}
        value={fmt.money(summary.lossSpendCents)}
        note={lossNote}
        danger={compareCents(summary.lossSpendCents, "0") > 0}
      />
      <Tile tileKey="verdicts" label={t("financeReturns.tiles.verdicts", { count: counts.total })} note={t("financeReturns.tiles.target", { days: rule.verdictDays, ratio: fmt.ratio(rule.profitableMin) })}>
        <VerdictCountPills items={counts.items} />
      </Tile>
    </section>
  );
}

function ProductFilter({
  view,
  product,
  onPick,
}: {
  view: BusinessReturnsView;
  product: string | null;
  onPick: (projectId: string | null) => void;
}) {
  const { t } = useForkTranslation();
  const labelId = useId();
  if (view.products.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-finance-products="">
      <span className="text-(length:--text-compact) text-muted-foreground" id={labelId}>
        {t("financeReturns.products.label")}
      </span>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {productChips(view).map((chip) => {
          const pressed = chip.projectId === product;
          return (
            <button
              key={chip.projectId ?? "all"}
              type="button"
              aria-pressed={pressed}
              data-finance-product={chip.projectId ?? "all"}
              onClick={() => onPick(chip.projectId)}
              className={cn(
                "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-(length:--text-compact) font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                pressed ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-muted/40",
              )}
            >
              {chip.projectId === null ? t("financeReturns.products.all") : (chip.name ?? t("financeReturns.product.hidden"))}
              <span className="text-xs font-semibold">{chip.count}</span>
            </button>
          );
        })}
      </div>
      <span className="text-(length:--text-compact) text-muted-foreground">{t("financeReturns.products.note")}</span>
    </div>
  );
}

/** Where the figures come from: each source of the view with its status and last data day. */
function ReturnsSources({ view }: { view: BusinessReturnsView }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  if (view.sources.length === 0) return null;
  return (
    <section aria-label={t("financeReturns.sources.label")} className="flex flex-col gap-1.5" data-finance-returns-sources="">
      <span className="text-xs font-medium text-muted-foreground">{t("financeReturns.sources.label")}</span>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
        {view.sources.map((source) => (
          <li key={source.sourceId} className="flex flex-wrap items-center gap-2 text-(length:--text-compact) text-foreground" data-finance-returns-source={source.sourceId}>
            <span>{source.name}</span>
            <SourceStatusPill status={source.displayStatus} />
            <span className="text-muted-foreground">
              {source.lastDataDay ? t("financeReturns.sources.lastDay", { day: fmt.day(source.lastDataDay) }) : t("financeReturns.sources.noData")}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReturnsView({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const month = parseFinanceMonth(searchParams.get("month"));
  const [notice, setNotice] = useState<ReturnsNotice | null>(null);
  const owner = access.role === "owner";

  const returnsQuery = useQuery({
    queryKey: queryKeys.businessFinance.returns(companyId, month),
    queryFn: () => businessFinanceApi.returns(companyId, month),
  });
  const view = returnsQuery.data ?? null;
  // Review 2 #16: a campaign is judged against its area's own target; the bars are coloured the same way. Archived
  // areas are included, since a campaign's spend rows may still name one.
  const areasQuery = useQuery({
    queryKey: queryKeys.businessFinance.areas(companyId, true),
    queryFn: () => businessFinanceApi.areas(companyId, { includeArchived: true }),
  });
  const areaTargets = useMemo(() => (areasQuery.data ? areaTargetMap(areasQuery.data.areas) : null), [areasQuery.data]);
  // Fork (finance campaign panel, 2026-12-03): the panel names the campaign's area.
  const areaNames = useMemo(
    () => (areasQuery.data ? new Map(areasQuery.data.areas.map((area) => [area.id, area.name] as const)) : null),
    [areasQuery.data],
  );
  const windowChoice = parseCampaignWindowParam(searchParams.get("window"));
  const product = parseReturnsProduct(searchParams.get("product"), view);
  const rows = view ? view.rows.filter((row) => rowInProduct(row, product)) : [];
  // Fork (finance campaign panel, 2026-12-03): the panel opens only for a campaign a person picked (`?campaign=`),
  // never by itself for the first row as the inline detail did.
  const wantedCampaign = searchParams.get("campaign");
  const selected = wantedCampaign ? (rows.find((row) => row.id === wantedCampaign) ?? null) : null;

  const invalidate = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) }),
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
      ]),
    [companyId, queryClient],
  );

  const stop = useMutation({
    mutationFn: (row: ReturnsRow) => businessFinanceApi.openCampaignStop(companyId, { campaignId: row.id }),
    onMutate: () => setNotice(null),
    onSuccess: async (result, row) => {
      setNotice({ text: t("financeReturns.stop.opened", { name: row.name }), interactionId: result.link.interactionId });
      await invalidate();
    },
  });

  const setParams = (changes: Record<string, string | null>) => setSearchParams(withParams(searchParams, changes), { replace: true });
  const period: FinancePeriod | null = view
    ? { month: view.month, asOfDay: view.asOfDay, onChange: (next) => setParams({ month: next, campaign: null, window: null }) }
    : null;
  const days = view ? businessMonthDays(view.month, view.asOfDay) : null;
  const picture = view ? totalPictureFor(view, product) : null;
  const scopeName =
    product === null
      ? t("financeReturns.picture.scopeAll")
      : (view?.products.find((entry) => entry.projectId === product)?.name ?? t("financeReturns.product.hidden"));

  return (
    <div data-finance-page="returns" className="flex flex-col gap-6 p-4 sm:p-6 md:p-8">
      <FinanceHeader access={access} tab="returns" period={period} />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeReturns.off")} /> : null}
      {notice ? (
        <ToneBox tone="ok" role="status" className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" data-finance-notice="ok">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground">
            <span>{notice.text}</span>
            {notice.interactionId ? (
              <Link to={decisionDetailPath({ subjectKind: "interaction", subjectId: notice.interactionId })} className="font-medium underline underline-offset-4">
                {t("financeReturns.stop.openCard")}
              </Link>
            ) : null}
          </span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("financeReturns.dismiss")} onClick={() => setNotice(null)}>
            <X aria-hidden="true" />
          </Button>
        </ToneBox>
      ) : null}

      {returnsQuery.isLoading && !view ? (
        <PageSkeleton variant="dashboard" />
      ) : !view ? (
        <EmptyState
          icon={BarChart3}
          title={t("financeReturns.loadError")}
          message={financeErrorText(returnsQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void returnsQuery.refetch()}
        />
      ) : (
        <>
          <ReturnsTiles view={view} />
          <ProductFilter view={view} product={product} onPick={(projectId) => setParams({ product: projectId, campaign: null })} />
          {picture ? (
            <TotalPicture
              picture={picture}
              scope={scopeName}
              period={days?.throughDay ? formatDayRange(days.firstDay, days.throughDay, fmt.locale) : t("financeReturns.picture.noDays")}
            />
          ) : null}
          <ReturnsTable
            view={view}
            rows={rows}
            selectedId={selected?.id ?? null}
            onSelect={(rowId) => setParams({ campaign: rowId, window: null })}
            access={access}
            areaTargets={areaTargets}
            areaTargetsFailed={areasQuery.isError}
          />
          {selected ? (
            // Fork (finance campaign panel, owner 2026-12-03): the selected campaign opens in a sheet from the right
            // (facts, dated returns, contents, keywords, the chat with the campaign agent and its knowledge).
            <CampaignPanel
              key={selected.id}
              companyId={companyId}
              access={access}
              view={view}
              row={selected}
              month={month}
              windowChoice={windowChoice}
              onWindowChange={(choice) => setParams({ window: campaignWindowParam(choice) })}
              onClose={() => setParams({ campaign: null, window: null })}
              onOpenStop={(row) => stop.mutate(row)}
              openingStop={stop.isPending && stop.variables?.id === selected.id}
              stopError={stop.isError && stop.variables?.id === selected.id ? stop.error : null}
              areaNames={areaNames}
            />
          ) : null}
          {access.can.mapCampaigns ? <UnmappedCampaigns companyId={companyId} owner={owner} focus={searchParams.get("mapping") === "1"} /> : null}
          <VerdictRulePanel
            view={view}
            owner={owner}
            stopCards={access.can.openStopCard}
            // Fork (finance, phase 3): "60 günden sonrası" for the period, with the selected ad campaign.
            longTermHref={
              access.features.longTerm === true
                ? longTermHref({ month, campaignId: selected?.kind === "ad_campaign" ? selected.id : null })
                : null
            }
            // Fork (finance) plan 2026-12-04 Faz 3: "1 yıllık tahmin" for the period, next to "60 günden sonrası".
            forecastHref={forecastHref({ month })}
          />
          <ReturnsSources view={view} />
        </>
      )}
    </div>
  );
}

/**
 * Fork (finance, phase 2): Getiri, `/:prefix/finance/returns` (doc §11.1, draft FinansGetiri). Whether each ad
 * campaign, Paperclip campaign and non-ad area earns back what it spent at 7 to 60 days, with its verdict by the owner's
 * rule (first verdict at day 60), the total picture of ad and non-ad subscribers, the selected campaign's curve, funnel
 * and countries, its stop card and its mapping. Owners and marketing deciders (`GET /returns`); the tab shows once the
 * returns feature is on.
 */
export function FinanceReturnsPage() {
  return <FinanceRoute tab="returns">{(context) => <ReturnsView {...context} />}</FinanceRoute>;
}
