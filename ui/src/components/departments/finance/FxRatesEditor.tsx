import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import {
  BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  BUSINESS_REPORTING_CURRENCY,
  addDays,
  formatRateValue,
  localDay,
  type BusinessDay,
  type BusinessFinanceLocale,
  type BusinessFxRatesSetBody,
  type BusinessFxRatesSetResult,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import { FinanceChoiceChips } from "./FinanceChoiceChips";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import {
  fxEditRow,
  fxRowsBody,
  fxRowsForDirection,
  fxRowsProblems,
  invertRate,
  usdPerUnitFromInput,
  type FxDraftRow,
  type FxRateDirection,
  type FxRowProblem,
} from "./entries-model";

/** The days the list shows: the current finance day and the 91 before it (the ledger's longest range). */
export const FX_RATES_LIST_DAYS = 92;

type Translate = (key: string, options?: Record<string, unknown>) => string;

let rowCounter = 0;
function draftRow(day: BusinessDay, currency = "", rateText = ""): FxDraftRow {
  rowCounter += 1;
  return { key: `fx-row-${rowCounter}`, day, currency, rateText };
}

function problemText(problem: FxRowProblem | undefined, t: Translate): string | null {
  return problem ? t(`financeEntries.fx.problems.${problem}`) : null;
}

/** The other way of reading a typed rate ("1 $ = 34,48 TRY" under "1 TRY = 0,029 $"), or null while it is not a rate. */
function rateCounterpart(
  text: string,
  currency: string,
  direction: FxRateDirection,
  t: Translate,
  locale: BusinessFinanceLocale,
): string | null {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return null;
  const parsed = usdPerUnitFromInput(text, direction);
  if (!("value" in parsed)) return null;
  if (direction === "usd_per_unit") {
    const inverse = invertRate(parsed.value, 4);
    return inverse ? t("financeEntries.fx.perUsdHint", { currency: code, rate: formatRateValue(inverse, { locale }) }) : null;
  }
  return t("financeEntries.fx.perUnitHint", { currency: code, rate: formatRateValue(parsed.value, { locale, maxDecimals: 6 }) });
}

function DirectionChoice({ value, onChange, currency }: { value: FxRateDirection; onChange: (value: FxRateDirection) => void; currency: string }) {
  const { t } = useForkTranslation();
  const code = /^[A-Z]{3}$/.test(currency) ? currency : t("financeEntries.fx.unit");
  return (
    <FinanceChoiceChips<FxRateDirection>
      label={t("financeEntries.fx.direction")}
      variant="segmented"
      value={value}
      onChange={onChange}
      options={[
        { value: "usd_per_unit", label: t("financeEntries.fx.perUnit", { currency: code }) },
        { value: "units_per_usd", label: t("financeEntries.fx.perUsd", { currency: code }) },
      ]}
    />
  );
}

function savedText(result: BusinessFxRatesSetResult, t: Translate, count: (n: number) => string): string {
  const saved = t("financeEntries.fx.saved", { count: result.saved, n: count(result.saved) });
  const recomputed =
    result.recomputedEntries > 0
      ? t("financeEntries.fx.recomputed", { count: result.recomputedEntries, n: count(result.recomputedEntries) })
      : t("financeEntries.fx.noneRecomputed");
  return `${saved} ${recomputed}`;
}

/**
 * Fork (finance): one day's rate typed where it is missing (the entry dialog's "Tahmini" and missing-rate notes). One
 * `PUT /fx-rates` row; the dialog's rate query is read again afterwards. Not a nested form: Enter in the field saves
 * the rate, never the dialog around it.
 */
export function FxRateQuickEntry({
  companyId,
  currency,
  day,
  onSaved,
}: {
  companyId: string;
  currency: string;
  day: BusinessDay;
  onSaved?: () => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const inputId = useId();
  const problemId = useId();
  const [text, setText] = useState("");
  const [direction, setDirection] = useState<FxRateDirection>("usd_per_unit");
  const [tried, setTried] = useState(false);
  const parsed = usdPerUnitFromInput(text, direction);
  const save = useMutation({
    mutationFn: (usdPerUnit: string) => businessFinanceApi.setFxRates(companyId, { rates: [{ day, currency, usdPerUnit }] }),
    onSuccess: async () => {
      setText("");
      setTried(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
      onSaved?.();
    },
  });
  const submit = () => {
    setTried(true);
    if ("value" in parsed) save.mutate(parsed.value);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  };
  const problem = tried && "problem" in parsed ? t(`financeEntries.fx.problems.${parsed.problem}`) : null;
  const hint = rateCounterpart(text, currency, direction, t, fmt.locale);
  return (
    <div role="group" aria-labelledby={`${inputId}-title`} data-fx-quick-entry="" className="flex flex-col gap-2">
      <span id={`${inputId}-title`} className="text-(length:--text-compact) font-medium text-foreground">
        {t("financeEntries.fx.quickTitle", { currency, day: fmt.day(day) })}
      </span>
      <DirectionChoice value={direction} onChange={setDirection} currency={currency} />
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className="sr-only">
          {t(direction === "usd_per_unit" ? "financeEntries.fx.perUnit" : "financeEntries.fx.perUsd", { currency })}
        </label>
        <Input
          id={inputId}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (save.isError) save.reset();
          }}
          onKeyDown={onKeyDown}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          className="w-40"
        />
        <Button type="button" size="sm" variant="outline" onClick={submit} disabled={save.isPending}>
          {save.isPending ? t("financeEntries.fx.saving") : t("financeEntries.fx.quickSave")}
        </Button>
      </div>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      {problem ? <ErrorNote id={problemId} className="text-xs">{problem}</ErrorNote> : null}
      {save.isError ? <ErrorNote className="text-xs">{financeErrorText(save.error, t)}</ErrorNote> : null}
    </div>
  );
}

/**
 * Fork (finance): "Kurlar" (doc §3.5, §6.3.3), for Finans › Ayarlar. The owner types day rates (USD per unit, or the
 * other way round, which is turned into USD per unit with the shared `ratio`); there is no outside rate service. A
 * saved rate recomputes the rows that used an older or estimated rate, and the editor says how many. The list shows the
 * last 92 days, newest first, with "Değiştir" to type a new value for a day. `asOfDay` (yesterday in the finance time
 * zone) and `financeTimeZone` come from the page that embeds it (settings or sources); without them the default zone's
 * today is used.
 */
export function FxRatesEditor({
  companyId,
  asOfDay = null,
  financeTimeZone = null,
}: {
  companyId: string;
  asOfDay?: BusinessDay | null;
  financeTimeZone?: string | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const titleId = useId();
  const listId = useId();
  const filterId = useId();
  const timeZone = financeTimeZone ?? BUSINESS_FINANCE_DEFAULT_TIME_ZONE;
  const today = asOfDay ? addDays(asOfDay, 1) : localDay(new Date(), timeZone);
  const from = addDays(today, -(FX_RATES_LIST_DAYS - 1));
  const [currencyFilter, setCurrencyFilter] = useState("");
  const [rows, setRows] = useState<FxDraftRow[]>(() => [draftRow(today)]);
  const [direction, setDirection] = useState<FxRateDirection>("usd_per_unit");
  const [tried, setTried] = useState(false);
  const [result, setResult] = useState<BusinessFxRatesSetResult | null>(null);
  const seenCurrencies = useRef(new Set<string>());

  const query = { from, to: today, ...(currencyFilter ? { currency: currencyFilter } : {}) };
  const ratesQuery = useQuery({
    queryKey: queryKeys.businessFinance.fxRates(companyId, query),
    queryFn: () => businessFinanceApi.fxRates(companyId, query),
  });
  const rates = useMemo(
    () =>
      [...(ratesQuery.data?.rates ?? [])].sort((a, b) =>
        a.day === b.day ? a.currency.localeCompare(b.currency) : a.day < b.day ? 1 : -1,
      ),
    [ratesQuery.data],
  );
  for (const rate of rates) seenCurrencies.current.add(rate.currency);
  const currencies = [...seenCurrencies.current].sort();

  useEffect(() => {
    if (result === null) return;
    const timer = window.setTimeout(() => setResult(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [result]);

  const save = useMutation({
    mutationFn: (body: BusinessFxRatesSetBody) => businessFinanceApi.setFxRates(companyId, body),
    onSuccess: async (saved) => {
      setRows([draftRow(today)]);
      setTried(false);
      setResult(saved);
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
    },
  });

  const problems = fxRowsProblems(rows, direction);
  const tooMany = rows.length > 400;
  const update = (key: string, patch: Partial<FxDraftRow>) => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    setResult(null);
    if (save.isError) save.reset();
  };
  const submit = () => {
    setTried(true);
    if (tooMany) return;
    const body = fxRowsBody(rows, direction);
    if (body) save.mutate(body);
  };
  // "Değiştir" keeps the stored rate with the row: saved untouched, it goes back as it was (review 1b #23).
  const edit = (rate: { day: BusinessDay; currency: string; usdPerUnit: string }) => {
    const filled = fxEditRow(rate, direction, fmt.locale);
    setRows((current) => {
      const blank = current.length === 1 && current[0]!.currency === "" && current[0]!.rateText === "";
      const row = { ...draftRow(filled.day, filled.currency, filled.rateText), ...(filled.stored ? { stored: filled.stored } : {}) };
      return blank ? [row] : [...current, row];
    });
    setResult(null);
  };
  const changeDirection = (next: FxRateDirection) => {
    setDirection(next);
    setRows((current) => fxRowsForDirection(current, next, fmt.locale));
  };
  const firstCurrency = rows[0]?.currency.trim().toUpperCase() ?? "";

  return (
    <section aria-labelledby={titleId} data-fx-rates-editor="" className="flex flex-col gap-4 rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeEntries.fx.title")}
        </h2>
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeEntries.fx.intro")}</p>
      </div>

      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <span className="text-(length:--text-compact) font-medium text-foreground">{t("financeEntries.fx.direction")}</span>
          <DirectionChoice value={direction} onChange={changeDirection} currency={firstCurrency} />
        </div>
        <ul className="flex flex-col gap-2.5">
          {rows.map((row, index) => {
            const rowProblems = tried ? problems[index] ?? {} : {};
            const hint = rateCounterpart(row.rateText, row.currency, direction, t, fmt.locale);
            const code = row.currency.trim().toUpperCase();
            return (
              <li key={row.key} data-fx-row={index} className="flex flex-col gap-1.5 rounded-lg border border-border px-3 py-2.5">
                <div className="flex flex-wrap items-end gap-2.5">
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    {t("financeEntries.fx.day")}
                    <Input
                      type="date"
                      value={row.day}
                      max={today}
                      onChange={(event) => update(row.key, { day: event.target.value })}
                      aria-invalid={rowProblems.day ? true : undefined}
                      className="w-44"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    {t("financeEntries.fx.currency")}
                    <Input
                      value={row.currency}
                      maxLength={3}
                      autoComplete="off"
                      placeholder="EUR"
                      onChange={(event) => update(row.key, { currency: event.target.value.toUpperCase() })}
                      aria-invalid={rowProblems.currency ? true : undefined}
                      className="w-24 uppercase"
                    />
                  </label>
                  <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground">
                    {t(direction === "usd_per_unit" ? "financeEntries.fx.perUnit" : "financeEntries.fx.perUsd", {
                      currency: /^[A-Z]{3}$/.test(code) ? code : t("financeEntries.fx.unit"),
                    })}
                    <Input
                      inputMode="decimal"
                      autoComplete="off"
                      value={row.rateText}
                      onChange={(event) => update(row.key, { rateText: event.target.value })}
                      aria-invalid={rowProblems.rate ? true : undefined}
                      className="min-w-32"
                    />
                  </label>
                  {rows.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("financeEntries.fx.remove")}
                      onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
                {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
                {[problemText(rowProblems.day, t), problemText(rowProblems.currency, t), problemText(rowProblems.rate, t)]
                  .filter((text): text is string => Boolean(text))
                  .map((text) => (
                    <ErrorNote key={text} className="text-xs">
                      {text}
                    </ErrorNote>
                  ))}
              </li>
            );
          })}
        </ul>
        {tried && tooMany ? <ErrorNote>{t("financeEntries.fx.problems.tooMany")}</ErrorNote> : null}
        {save.isError ? <ErrorNote>{financeErrorText(save.error, t)}</ErrorNote> : null}
        {result ? (
          <p role="status" data-fx-saved="" className="text-sm text-foreground">
            {savedText(result, t, fmt.count)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setRows((current) => [...current, draftRow(today)])}>
            <Plus aria-hidden="true" />
            {t("financeEntries.fx.add")}
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? t("financeEntries.fx.saving") : t("financeEntries.fx.save")}
          </Button>
        </div>
      </form>

      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={listId} className="text-sm font-semibold text-foreground">
            {t("financeEntries.fx.listTitle", { days: fmt.count(FX_RATES_LIST_DAYS) })}
          </h3>
          {currencies.length > 0 ? (
            <span className="flex items-center gap-2">
              <label htmlFor={filterId} className="text-xs text-muted-foreground">
                {t("financeEntries.fx.filter")}
              </label>
              <select
                id={filterId}
                value={currencyFilter}
                onChange={(event) => setCurrencyFilter(event.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
              >
                <option value="">{t("financeEntries.fx.filterAll")}</option>
                {currencies.map((currency) => (
                  <option key={currency} value={currency}>
                    {currency}
                  </option>
                ))}
              </select>
            </span>
          ) : null}
        </div>
        {ratesQuery.isError ? (
          <div className="flex flex-wrap items-center gap-2">
            <ErrorNote>{t("financeEntries.fx.loadError", { reason: financeErrorText(ratesQuery.error, t) })}</ErrorNote>
            <Button type="button" size="sm" variant="outline" onClick={() => void ratesQuery.refetch()}>
              {t("financeEntries.common.retry")}
            </Button>
          </div>
        ) : ratesQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("financeEntries.fx.loading")}</p>
        ) : rates.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-fx-empty="">
            {t("financeEntries.fx.empty")}
          </p>
        ) : (
          <ul aria-labelledby={listId} className="divide-y divide-border rounded-lg border border-border">
            {rates.map((rate) => {
              const inverse = invertRate(rate.usdPerUnit, 4);
              return (
                <li
                  key={`${rate.currency}:${rate.day}`}
                  data-fx-rate={`${rate.currency}:${rate.day}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm"
                >
                  <span className="w-16 shrink-0 tabular-nums text-muted-foreground">{fmt.day(rate.day)}</span>
                  <span className="w-12 shrink-0 font-medium">{rate.currency}</span>
                  <span className="tabular-nums">
                    {t("financeEntries.fx.perUnitHint", {
                      currency: rate.currency,
                      rate: formatRateValue(rate.usdPerUnit, { locale: fmt.locale, maxDecimals: 6 }),
                    })}
                  </span>
                  {inverse ? (
                    <span className="tabular-nums text-muted-foreground">
                      {t("financeEntries.fx.perUsdHint", { currency: rate.currency, rate: formatRateValue(inverse, { locale: fmt.locale }) })}
                    </span>
                  ) : null}
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {rate.enteredByName
                      ? t("financeEntries.fx.enteredBy", { name: rate.enteredByName, when: fmt.when(rate.updatedAt, timeZone) })
                      : t("financeEntries.fx.updated", { when: fmt.when(rate.updatedAt, timeZone) })}
                  </span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => edit(rate)}>
                    {t("financeEntries.fx.edit")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("financeEntries.fx.usdNote", { currency: BUSINESS_REPORTING_CURRENCY })}
        </p>
      </div>
    </section>
  );
}
