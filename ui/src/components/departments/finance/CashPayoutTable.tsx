import { useId, useState } from "react";
import { compareCents, resolveBusinessCashSettings, type BusinessCashView, type BusinessFinanceSettings } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { ErrorNote, FinancePill } from "./FinanceBits";
import { CashPayoutDaysForm } from "./CashPayoutDaysForm";
import { cashPayoutLines, type CashPayoutLine } from "./cash-model";
import { cashDay } from "./cash-text";
import { financeErrorText } from "./finance-errors";
import { useOverviewFormat } from "./overview-format";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function lagsText(settings: Pick<BusinessFinanceSettings, "cashSettings">, t: Translate): string {
  const values = resolveBusinessCashSettings(settings.cashSettings);
  return [
    t("financeCash.payout.lagsStore", { count: values.storePayoutLagDays }),
    values.inAppAdsPayoutMonthsLater === 0
      ? t("financeCash.payout.lagsAdsSameMonth", { day: values.inAppAdsPayoutDay })
      : t("financeCash.payout.lagsAds", { count: values.inAppAdsPayoutMonthsLater, day: values.inAppAdsPayoutDay }),
    t("financeCash.payout.lagsSpend"),
  ].join(" ");
}

function StatePill({ line }: { line: CashPayoutLine }) {
  const { t } = useForkTranslation();
  if (line.forming) return <span className="text-muted-foreground">—</span>;
  return (
    <FinancePill tone={line.certainty === "final" ? "neutral" : "warn"} data-finance-cash-certainty={line.certainty}>
      {t(line.certainty === "final" ? "financeCash.payout.final" : "financeCash.payout.estimated")}
    </FinancePill>
  );
}

/**
 * Fork (finance, phase 3): "Para ne zaman yatar" (draft FinansKasa): for each income month, what you keep (subscriptions
 * and in-app ads, final once the month is closed) and the days the store and the ad network pay it. A month that has
 * not ended reads "Henüz oluşuyor", with the estimate the view counts for it (the last complete month's figures). The
 * footer states the payout days in force, and the owner changes them there ("Ödeme günlerini değiştir"). A table on a
 * wide screen, cards on a phone. The store is never named "Apple" (the module serves every company, doc §11.4 #58).
 */
export function CashPayoutTable({
  companyId,
  view,
  phone,
  settings,
  settingsError,
  onRetrySettings,
  onSettingsSaved,
}: {
  companyId: string;
  view: Pick<BusinessCashView, "payoutTable" | "projectionBasisMonth">;
  phone: boolean;
  /** `GET /settings` (the payout days in force); null while it loads or after it failed. */
  settings: BusinessFinanceSettings | null;
  settingsError: unknown;
  onRetrySettings: () => void;
  onSettingsSaved: (settings: BusinessFinanceSettings) => Promise<void> | void;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const lines = cashPayoutLines(view);
  const amounts = (line: CashPayoutLine) =>
    t("financeCash.payout.amounts", { subscription: fmt.money(line.subscriptionNetCents), ads: fmt.money(line.inAppAdsCents) });
  const estimate = (line: CashPayoutLine) =>
    line.forming && (compareCents(line.subscriptionNetCents, "0") !== 0 || compareCents(line.inAppAdsCents, "0") !== 0)
      ? t("financeCash.payout.formingEstimate", { amounts: amounts(line), month: fmt.monthName(view.projectionBasisMonth) })
      : null;
  const kept = (line: CashPayoutLine) => {
    if (!line.forming) return <span className="tabular-nums text-foreground">{amounts(line)}</span>;
    const note = estimate(line);
    return (
      <span className="flex flex-col gap-0.5">
        <span className="text-muted-foreground">{t("financeCash.payout.forming")}</span>
        {note ? (
          <span className="text-xs tabular-nums text-muted-foreground" data-finance-cash-estimate="">
            {note}
          </span>
        ) : null}
      </span>
    );
  };
  const days = (line: CashPayoutLine) =>
    t("financeCash.payout.days", { storeDay: cashDay(line.storePayoutDay, fmt), adsDay: cashDay(line.inAppAdsPayoutDay, fmt) });

  return (
    <section aria-labelledby={titleId} data-finance-cash-payouts="" className="overflow-hidden rounded-xl border border-border bg-card">
      <h2 id={titleId} className="px-5 py-3.5 text-base font-semibold text-foreground">
        {t("financeCash.payout.title")}
      </h2>
      {lines.length === 0 ? (
        <p className="border-t border-border px-5 py-3 text-sm text-muted-foreground">{t("financeCash.payout.none")}</p>
      ) : phone ? (
        <ul className="flex flex-col divide-y divide-border border-t border-border" data-finance-cash-payout-list="">
          {lines.map((line) => (
            <li key={line.month} className="flex flex-col gap-1 px-4 py-3 text-sm" data-finance-cash-payout={line.month}>
              <span className="flex items-center justify-between gap-3">
                <span className="font-medium text-foreground">{fmt.month(line.month)}</span>
                <StatePill line={line} />
              </span>
              {kept(line)}
              <span className="text-xs text-muted-foreground">{days(line)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-180 border-collapse text-sm" data-finance-cash-payout-table="">
            <thead>
              <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-5 py-2.5 font-medium">{t("financeCash.payout.month")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeCash.payout.kept")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeCash.payout.when")}</th>
                <th scope="col" className="px-5 py-2.5 font-medium">{t("financeCash.payout.state")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.month} className="border-t border-border/60" data-finance-cash-payout={line.month}>
                  <th scope="row" className="px-5 py-3 text-left font-medium text-foreground">{fmt.month(line.month)}</th>
                  <td className="px-3 py-3">{kept(line)}</td>
                  <td className="px-3 py-3 text-foreground">{days(line)}</td>
                  <td className="px-5 py-3">
                    <StatePill line={line} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-col gap-2.5 border-t border-border bg-muted/40 px-5 py-3 text-(length:--text-compact) leading-relaxed text-foreground">
        {settings ? (
          <p data-finance-cash-lags="">{lagsText(settings, t)}</p>
        ) : settingsError ? (
          <div className="flex flex-wrap items-center gap-2" data-finance-cash-lags-failed="">
            <ErrorNote className="text-(length:--text-compact)">
              {t("financeCash.payout.lagsLoadError", { reason: financeErrorText(settingsError, t) })}
            </ErrorNote>
            <Button type="button" variant="outline" size="sm" onClick={onRetrySettings}>
              {t("finance.common.retry")}
            </Button>
          </div>
        ) : (
          <p>{t("financeCash.payout.lagsSpend")}</p>
        )}
        {settings && editing ? (
          <CashPayoutDaysForm
            companyId={companyId}
            values={resolveBusinessCashSettings(settings.cashSettings)}
            onCancel={() => setEditing(false)}
            onSaved={async (next) => {
              setEditing(false);
              setSaved(true);
              await onSettingsSaved(next);
            }}
          />
        ) : settings ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              setSaved(false);
              setEditing(true);
            }}
            data-finance-cash-lags-edit=""
          >
            {t("financeCash.payout.lagsEdit")}
          </Button>
        ) : null}
        {saved && !editing ? (
          <p role="status" data-finance-cash-lags-saved="">
            {t("financeCash.lags.saved")}
          </p>
        ) : null}
      </div>
    </section>
  );
}
