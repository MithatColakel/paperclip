import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { BUSINESS_AREA_CHANNELS, formatCurrencyCents, type BusinessAttributionView } from "@paperclipai/shared";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote, SourceStatusPill, ToneBox } from "./FinanceBits";
import { attributionModel, type AttributionCostCell, type AttributionCounts, type AttributionProduct } from "./attribution-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function channelLabel(channel: string | null, t: Translate): string {
  if (channel === null) return t("financeAttribution.table.organic");
  return (BUSINESS_AREA_CHANNELS as readonly string[]).includes(channel) ? t(`financeBudget.channels.${channel}`) : channel;
}

/** The cost cell: the app's currency first, its USD only where the owner's rates converted it ("kur yok" otherwise). */
function CostCell({ cost, fmt }: { cost: AttributionCostCell; fmt: FinanceFormat }) {
  const { t } = useForkTranslation();
  if (cost.kind === "none") {
    return (
      <span className="text-muted-foreground" title={t("financeAttribution.table.costNoneHint")} data-attribution-cost="none">
        {t("financeAttribution.table.costNone")}
      </span>
    );
  }
  if (cost.kind === "usd") return <span data-attribution-cost="usd">{fmt.money(cost.usdCents)}</span>;
  return (
    <span className="flex flex-col items-end gap-0.5" data-attribution-cost={cost.kind}>
      <span>{formatCurrencyCents(cost.amountCents, cost.currency, { locale: fmt.locale })}</span>
      <span className="text-xs text-muted-foreground">
        {cost.kind === "converted" ? t("financeAttribution.table.approxUsd", { amount: fmt.money(cost.usdCents) }) : t("financeAttribution.table.noRate")}
      </span>
    </span>
  );
}

function CountCells({ counts, fmt }: { counts: AttributionCounts; fmt: FinanceFormat }) {
  return (
    <>
      <td className="px-3 py-2 text-right tabular-nums">{fmt.count(counts.installs)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{fmt.count(counts.clicks)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{fmt.count(counts.impressions)}</td>
      <td className="px-4 py-2 text-right tabular-nums">
        <CostCell cost={counts.cost} fmt={fmt} />
      </td>
    </>
  );
}

function ProductTable({ product, fmt }: { product: AttributionProduct; fmt: FinanceFormat }) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const source = product.source;
  return (
    <section aria-labelledby={titleId} data-attribution-product={product.key} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {product.projectName ?? t("financeAttribution.table.productHidden")}
        </h3>
        {source ? (
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <SourceStatusPill status={source.displayStatus} />
            <span data-attribution-last-day="">
              {source.lastDataDay
                ? t("financeAttribution.table.status", { status: t(`finance.status.${source.displayStatus}`), day: fmt.day(source.lastDataDay) })
                : t("financeAttribution.table.statusNoDay", { status: t(`finance.status.${source.displayStatus}`) })}
            </span>
          </span>
        ) : null}
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-150 border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">{t("financeAttribution.table.channel")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeAttribution.table.installs")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeAttribution.table.clicks")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeAttribution.table.impressions")}</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">{t("financeAttribution.table.cost")}</th>
            </tr>
          </thead>
          <tbody>
            {product.channels.map((row) => [
              <tr key={row.key} data-attribution-channel={row.key} className="border-t border-border align-top">
                <th scope="row" className="px-4 py-2 text-left font-medium text-foreground">{channelLabel(row.channel, t)}</th>
                <CountCells counts={row} fmt={fmt} />
              </tr>,
              ...row.campaigns.map((campaign) => (
                <tr key={`${row.key}:${campaign.key}`} data-attribution-campaign="" className="align-top text-(length:--text-compact) text-muted-foreground">
                  <td className="py-1.5 pl-8 pr-4">
                    <span className="flex min-w-0 flex-col">
                      <span className="break-words text-foreground">{campaign.campaign ?? t("financeAttribution.table.noCampaign")}</span>
                      {row.channel === "other" ? <span className="text-xs">{campaign.mediaSource}</span> : null}
                    </span>
                  </td>
                  <CountCells counts={campaign} fmt={fmt} />
                </tr>
              )),
            ])}
            <tr className="border-t border-border bg-muted/30 font-semibold" data-attribution-total="">
              <th scope="row" className="px-4 py-2 text-left text-foreground">{t("financeAttribution.table.total")}</th>
              <CountCells counts={product.totals} fmt={fmt} />
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * The table of an attribution read (`GET /attribution`), for any screen that has the view already. Labelled as what it is,
 * so nobody reads it as P&L: "AppsFlyer'ın saydığı · kâr-zarara girmez".
 */
export function AttributionTableView({ view, projectId = null }: { view: BusinessAttributionView; projectId?: string | null }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const model = attributionModel(view, { projectId });
  return (
    <section aria-labelledby={titleId} data-finance-block="attribution" data-attribution-state={model.state} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeAttribution.table.title")}
        </h2>
        <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeAttribution.table.note")}</span>
      </div>
      {model.state === "no_source" ? (
        <p className="rounded-xl border border-border bg-card px-4 py-5 text-sm text-muted-foreground">{t("financeAttribution.table.noSource")}</p>
      ) : model.state === "no_data" ? (
        <p className="rounded-xl border border-border bg-card px-4 py-5 text-sm text-muted-foreground">
          {t("financeAttribution.table.noData", { month: fmt.month(model.month) })}
        </p>
      ) : (
        model.products.filter((product) => product.hasData).map((product) => <ProductTable key={product.key} product={product} fmt={fmt} />)
      )}
      {model.unconverted ? (
        <ToneBox tone="warn" role="status" data-attribution-unconverted="" className="px-3 py-2.5 text-(length:--text-compact) text-foreground">
          {t("financeAttribution.table.unconvertedNote")}
        </ToneBox>
      ) : null}
    </section>
  );
}

/**
 * Fork (finance) AppsFlyer (doc §8.9): what AppsFlyer counted for the month, per product and channel: installs, clicks,
 * impressions, cost and the top campaigns, with each AppsFlyer source's status and newest day. It reads
 * `GET /attribution` itself (owners, marketing deciders and authorized agents may), so a screen only places it; a read
 * that fails says so with the code's text. Not P&L: the heading says so, and nothing here is added to a money figure.
 */
export function AttributionTable({ companyId, month = null, projectId = null }: { companyId: string; month?: string | null; projectId?: string | null }) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: queryKeys.businessFinance.attribution(companyId, month),
    queryFn: () => businessFinanceApi.attribution(companyId, month),
    enabled: Boolean(companyId),
  });
  if (query.isError) {
    return (
      <section data-finance-block="attribution" data-attribution-state="error" className="flex flex-col gap-2">
        <h2 className="text-base font-semibold text-foreground">{t("financeAttribution.table.title")}</h2>
        <ErrorNote>{`${t("financeAttribution.table.loadError")} ${financeErrorText(query.error, t)}`}</ErrorNote>
      </section>
    );
  }
  if (!query.data) {
    return (
      <p role="status" data-finance-block="attribution" data-attribution-state="loading" className="text-sm text-muted-foreground">
        {t("financeAttribution.table.loading")}
      </p>
    );
  }
  return <AttributionTableView view={query.data} projectId={projectId} />;
}
