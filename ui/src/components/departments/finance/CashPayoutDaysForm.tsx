import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { BUSINESS_CASH_SETTINGS_DEFAULTS, type BusinessCashSettingsResolved, type BusinessFinanceSettings } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { ErrorNote } from "./FinanceBits";
import { CASH_SETTINGS_KEYS, cashSettingsTexts, parseCashSettingsForm, type CashSettingsKey, type CashSettingsTexts } from "./cash-model";
import { financeErrorText } from "./finance-errors";

const FIELD_LABELS: Record<CashSettingsKey, string> = {
  storePayoutLagDays: "financeCash.lags.storeDays",
  inAppAdsPayoutMonthsLater: "financeCash.lags.adsMonths",
  inAppAdsPayoutDay: "financeCash.lags.adsDay",
};

/**
 * Fork (finance, phase 3): the payout days the cash view assumes (`PUT /settings { cashSettings }`, owner; doc §2.3.1,
 * §13.3 item 27): how many days after a month ends the store pays its income, and how many months later and on which
 * day the ad network pays. All three are sent together, as the form shows them (since decision 5 of the phase-3
 * integration the server merges a partial object into the stored one, so a missing key would keep its stored value).
 * Ranges come from the shared schema; refusals show the code's text.
 */
export function CashPayoutDaysForm({
  companyId,
  values,
  onCancel,
  onSaved,
}: {
  companyId: string;
  values: BusinessCashSettingsResolved;
  onCancel: () => void;
  onSaved: (settings: BusinessFinanceSettings) => void;
}) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const ids = { storePayoutLagDays: useId(), inAppAdsPayoutMonthsLater: useId(), inAppAdsPayoutDay: useId() };
  const [texts, setTexts] = useState<CashSettingsTexts>(() => cashSettingsTexts(values));
  const [tried, setTried] = useState(false);
  const parsed = parseCashSettingsForm(texts);
  const problems = tried && !parsed.ok ? parsed.problems : {};

  const save = useMutation({
    mutationFn: (body: BusinessCashSettingsResolved) => businessFinanceApi.updateSettings(companyId, { cashSettings: body }),
    onSuccess: (settings) => onSaved(settings),
  });

  return (
    <form
      aria-labelledby={titleId}
      data-finance-cash-lags-form=""
      noValidate
      className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (parsed.ok) save.mutate(parsed.body);
      }}
    >
      <h3 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeCash.lags.title")}
      </h3>
      <div className="flex flex-wrap items-start gap-3">
        {CASH_SETTINGS_KEYS.map((key, index) => {
          const problem = problems[key];
          const problemId = `${ids[key]}-problem`;
          return (
            <div key={key} className="flex min-w-0 flex-1 flex-col gap-1 sm:min-w-52">
              <label htmlFor={ids[key]} className="text-xs font-medium text-muted-foreground">
                {t(FIELD_LABELS[key])}
              </label>
              <Input
                id={ids[key]}
                // The form replaces the button that opened it, so focus moves into its first field.
                autoFocus={index === 0}
                inputMode="numeric"
                autoComplete="off"
                value={texts[key]}
                onChange={(event) => {
                  const value = event.target.value;
                  setTexts((current) => ({ ...current, [key]: value }));
                  if (save.isError) save.reset();
                }}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? problemId : undefined}
                data-finance-cash-lag={key}
              />
              {problem ? (
                <ErrorNote id={problemId} className="text-xs">
                  {t("financeCash.lags.problem", problem)}
                </ErrorNote>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {/* Fork (finance) AdMob (owner decision 2026-12-01): the default is now one month later, so the text is plural-aware. */}
        {t("financeCash.lags.defaults", {
          days: BUSINESS_CASH_SETTINGS_DEFAULTS.storePayoutLagDays,
          months: BUSINESS_CASH_SETTINGS_DEFAULTS.inAppAdsPayoutMonthsLater,
          count: BUSINESS_CASH_SETTINGS_DEFAULTS.inAppAdsPayoutMonthsLater,
          day: BUSINESS_CASH_SETTINGS_DEFAULTS.inAppAdsPayoutDay,
        })}
      </p>
      {save.isError ? <ErrorNote>{financeErrorText(save.error, t)}</ErrorNote> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={save.isPending}>
          {t("financeCash.lags.cancel")}
        </Button>
        <Button type="submit" disabled={save.isPending} data-finance-cash-lags-save="">
          {save.isPending ? t("financeCash.lags.saving") : t("financeCash.lags.save")}
        </Button>
      </div>
    </form>
  );
}
