import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import type { BusinessReturnsView, BusinessVerdict } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote, FinancePill } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { currentFinanceMonth, financeTabPath } from "./finance-model";
import { VERDICT_TONE, phoneReturnRows, verdictCountItems } from "./history-model";
import { useOverviewFormat } from "./overview-format";
import { returnsHref } from "./returns-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function countsText(counts: Partial<Record<BusinessVerdict, number>> | null | undefined, t: Translate): string {
  return verdictCountItems(counts)
    .map((item) => t("financeHistory.settings.countItem", { count: item.count, label: t(`financeSettings.verdicts.labels.${item.verdict}`) }))
    .join(" · ");
}

/**
 * Fork (finance, phase 2): Ayarlar's verdict counts under the return target (draft FinansAyarlar: "Kasım ayında bu
 * kuralla: 3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken" with "Getiri'de gör"), from this month's `GET /returns`, which
 * counts with the saved rule; while the form changes the rule it says the counts follow the saved one. The page shows it
 * once returns ship (§11.3).
 */
export function VerdictCountsLine({ companyId, ruleChanged }: { companyId: string; ruleChanged: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const query = useQuery({
    queryKey: queryKeys.businessFinance.returns(companyId, null),
    queryFn: () => businessFinanceApi.returns(companyId, null),
  });
  const returnsPath = financeTabPath("returns");
  const view = query.data;
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-muted/40 px-3 py-2.5" data-finance-verdict-counts="">
      {query.isLoading && !view ? (
        <span role="status" className="text-(length:--text-compact) text-muted-foreground">
          {t("financeHistory.settings.countsLoading")}
        </span>
      ) : !view ? (
        <ErrorNote className="text-(length:--text-compact)">
          {t("financeHistory.settings.countsError", { reason: financeErrorText(query.error, t) })}
        </ErrorNote>
      ) : (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-(length:--text-compact) text-foreground">
          <span data-finance-verdict-counts-text="">
            {t("financeHistory.settings.counts", { month: fmt.monthName(view.month), counts: countsText(view.summary.verdictCounts, t) })}
          </span>
          {returnsPath ? (
            <Link to={returnsPath} className="font-medium text-foreground underline underline-offset-4">
              {t("financeHistory.settings.openReturns")}
            </Link>
          ) : null}
        </span>
      )}
      {view && ruleChanged ? (
        <span className="text-xs text-muted-foreground" data-finance-verdict-counts-dirty="">
          {t("financeHistory.settings.countsDirty")}
        </span>
      ) : null}
    </div>
  );
}

/** "4 Kârlı · 1 Sınırda · 1 Zararda · 2 Erken" as the draft's pills. */
function VerdictCountPills({ counts, label }: { counts: Partial<Record<BusinessVerdict, number>>; label: string }) {
  const { t } = useForkTranslation();
  return (
    <span role="group" aria-label={label} className="flex flex-wrap gap-1.5" data-finance-phone-verdicts="">
      {verdictCountItems(counts).map((item) => (
        <FinancePill key={item.verdict} tone={VERDICT_TONE[item.verdict]} data-finance-verdict-count={item.verdict}>
          {t("financeHistory.settings.countItem", { count: item.count, label: t(`financeSettings.verdicts.labels.${item.verdict}`) })}
        </FinancePill>
      ))}
    </span>
  );
}

/**
 * Fork (finance, phase 2): the phone's "Getiri" block (draft TelefonFinans): what every dollar of ads brought in 30 days
 * (`adReturn30`), the verdict counts and the campaigns that need a look (losing, borderline, then early ones with the day
 * of their first verdict), each leading to Getiri once it has a page. The summary shows it once returns ship (§11.3).
 */
export function PhoneReturnsBlock({
  view,
  loading,
  error,
}: {
  view: BusinessReturnsView | null | undefined;
  loading: boolean;
  error: unknown;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const returnsPath = financeTabPath("returns");
  const rows = view ? phoneReturnRows(view) : [];
  // Each campaign opens its own Getiri row (phase-2 integration), on the viewed month when it is not the current one.
  const pastMonth = view && view.month !== currentFinanceMonth(view.asOfDay) ? view.month : null;
  return (
    <section aria-labelledby={titleId} data-finance-phone="returns" className="flex flex-col gap-2.5 rounded-xl border border-border px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeHistory.phone.title")}
        </h2>
        {view ? (
          <span className="text-xs text-muted-foreground" data-finance-phone-return30="">
            {view.summary.adReturn30 === null
              ? t("financeHistory.phone.adReturn30None")
              : t("financeHistory.phone.adReturn30", { ratio: fmt.ratio(view.summary.adReturn30) })}
          </span>
        ) : null}
      </div>
      {loading && !view ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("financeHistory.phone.loading")}
        </p>
      ) : !view ? (
        <ErrorNote>{t("financeHistory.phone.error", { reason: financeErrorText(error, t) })}</ErrorNote>
      ) : (
        <>
          <VerdictCountPills counts={view.summary.verdictCounts} label={t("financeHistory.phone.countsLabel")} />
          {rows.length === 0 ? (
            <p className="text-(length:--text-compact) text-muted-foreground">{t("financeHistory.phone.none")}</p>
          ) : (
            <ul aria-label={t("financeHistory.phone.listLabel")} className="flex flex-col divide-y divide-border">
              {rows.map((row) => {
                // Review 2 #14: the figure behind the verdict, worded by how the row is measured; never "→ —".
                const meta =
                  row.verdict === "early"
                    ? row.verdictFrom
                      ? t("financeHistory.phone.earlyFrom", { days: fmt.count(row.ageDays), day: fmt.day(row.verdictFrom) })
                      : t("financeHistory.phone.early", { days: fmt.count(row.ageDays) })
                    : row.ratio === null
                      ? t("financeHistory.phone.notMeasured")
                      : row.kind === "paperclip_campaign"
                        ? t("financeHistory.phone.flat", { ratio: fmt.ratio(row.ratio) })
                        : row.kind === "non_ad"
                          ? t("financeHistory.phone.totalMethod", { ratio: fmt.ratio(row.ratio) })
                          : t("financeHistory.phone.ratioAt", { days: row.ratioAge ?? 60, ratio: fmt.ratio(row.ratio) });
                const body = (
                  <>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-sm font-medium leading-snug text-foreground">
                        {row.productName ? `${row.name} · ${row.productName}` : row.name}
                      </span>
                      <span className="text-xs text-muted-foreground">{meta}</span>
                    </span>
                    <FinancePill tone={VERDICT_TONE[row.verdict]}>{t(`financeSettings.verdicts.labels.${row.verdict}`)}</FinancePill>
                  </>
                );
                return (
                  <li key={row.id} data-finance-phone-return={row.id}>
                    {returnsPath ? (
                      <Link
                        to={returnsHref({ campaignId: row.id, month: pastMonth })}
                        className="flex min-h-11 items-center gap-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {body}
                      </Link>
                    ) : (
                      <span className="flex min-h-11 items-center gap-3 py-2">{body}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {returnsPath ? (
            <Link to={returnsPath} className="inline-flex items-center gap-1 self-start text-(length:--text-compact) font-medium underline underline-offset-4">
              {t("financeHistory.phone.openReturns")}
              <ChevronRight aria-hidden="true" className="size-4" />
            </Link>
          ) : null}
        </>
      )}
    </section>
  );
}
