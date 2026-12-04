import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { compareCents } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { parseBudgetAmount } from "./budget-model";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import type { ForecastView } from "./forecast-model";
import { ForecastDecisionPill, probabilityText, roasRangeText, roasText, segmentName } from "./ForecastBits";
import { useOverviewFormat } from "./overview-format";

const SELECT_CLASS =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm";

type ProposalQuery = { projectId: string; country: string | null; cpiCents: string | null; spendCents: string | null };
type Problem = "cpi" | "budget";

/** An optional amount field: empty is fine (the server picks a value), else a positive amount in cents. */
function optionalAmount(text: string, locale: "tr" | "en"): { ok: true; cents: string | null } | { ok: false } {
  if (text.trim() === "") return { ok: true, cents: null };
  const parsed = parseBudgetAmount(text, locale);
  if (!parsed.ok || compareCents(parsed.cents, "0") <= 0) return { ok: false };
  return { ok: true, cents: parsed.cents };
}

/**
 * Fork (finance) plan 2026-12-04 Faz 4 (plan §4.12 "Yeni kampanya teklifleri"): "Yeni kampanya hesapla". A new campaign's
 * outlook from its country's behaviour (else the app's) through `GET /returns/forecast/proposal`: the product, the
 * country (the countries with a model; otherwise the app's), the CPI and the 30-day budget (both optional: the server
 * takes the country's campaigns' CPI and its own budget). It shows the expected 1-year ROAS with its range, the chance of
 * breaking even, the break-even day and the test rule ("300 kurulumdan sonra 7. gün ROAS %8 altındaysa durdur"). A read
 * only: nothing is opened anywhere.
 */
export function ForecastProposal({ companyId, products }: { companyId: string; products: ForecastView["products"] }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const productId = useId();
  const countryId = useId();
  const cpiId = useId();
  const budgetId = useId();
  const [projectId, setProjectId] = useState(products[0]?.projectId ?? "");
  const [country, setCountry] = useState("");
  const [cpi, setCpi] = useState("");
  const [budget, setBudget] = useState("");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [submitted, setSubmitted] = useState<ProposalQuery | null>(null);
  const query = useQuery({
    queryKey: queryKeys.businessFinance.forecastProposal(companyId, submitted ?? {}),
    queryFn: () => businessFinanceApi.forecastProposal(companyId, submitted!),
    enabled: submitted !== null,
  });
  if (products.length === 0) return null;
  const product = products.find((entry) => entry.projectId === projectId) ?? products[0]!;
  const countries = product.countries.map((model) => model.segment).filter((segment) => segment !== "all");

  const submit = () => {
    const cpiValue = optionalAmount(cpi, fmt.locale);
    const budgetValue = optionalAmount(budget, fmt.locale);
    const next: Problem[] = [...(cpiValue.ok ? [] : ["cpi" as const]), ...(budgetValue.ok ? [] : ["budget" as const])];
    setProblems(next);
    if (!cpiValue.ok || !budgetValue.ok) return;
    setSubmitted({ projectId: product.projectId, country: country || null, cpiCents: cpiValue.cents, spendCents: budgetValue.cents });
  };

  const result = query.data;
  const forecast = result?.forecast ?? null;
  const range = forecast ? roasRangeText(fmt, t, forecast.roas365) : null;

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4 rounded-xl border border-border bg-card px-5 py-4" data-finance-forecast-proposal="">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeForecast.proposal.title")}
        </h2>
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeForecast.proposal.intro")}</p>
      </div>
      <form
        noValidate
        className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={productId} className="text-(length:--text-compact) font-medium text-foreground">
            {t("financeForecast.proposal.product")}
          </label>
          <select
            id={productId}
            value={product.projectId}
            className={SELECT_CLASS}
            onChange={(event) => {
              setProjectId(event.target.value);
              setCountry("");
            }}
            data-finance-proposal-field="product"
          >
            {products.map((entry) => (
              <option key={entry.projectId} value={entry.projectId}>
                {entry.name ?? t("financeReturns.product.hidden")}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={countryId} className="text-(length:--text-compact) font-medium text-foreground">
            {t("financeForecast.proposal.country")}
          </label>
          <select id={countryId} value={country} className={SELECT_CLASS} onChange={(event) => setCountry(event.target.value)} data-finance-proposal-field="country">
            <option value="">{t("financeForecast.proposal.countryApp")}</option>
            {countries.map((code) => (
              <option key={code} value={code}>
                {segmentName(code, fmt, t)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={cpiId} className="text-(length:--text-compact) font-medium text-foreground">
            {t("financeForecast.proposal.cpi")}
          </label>
          <Input
            id={cpiId}
            value={cpi}
            inputMode="decimal"
            autoComplete="off"
            placeholder={t("financeForecast.proposal.optional")}
            aria-invalid={problems.includes("cpi") ? true : undefined}
            onChange={(event) => setCpi(event.target.value)}
            data-finance-proposal-field="cpi"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={budgetId} className="text-(length:--text-compact) font-medium text-foreground">
            {t("financeForecast.proposal.budget")}
          </label>
          <Input
            id={budgetId}
            value={budget}
            inputMode="decimal"
            autoComplete="off"
            placeholder={t("financeForecast.proposal.optional")}
            aria-invalid={problems.includes("budget") ? true : undefined}
            onChange={(event) => setBudget(event.target.value)}
            data-finance-proposal-field="budget"
          />
        </div>
        <Button type="submit" disabled={query.isFetching} data-finance-proposal-submit="">
          {query.isFetching ? t("financeForecast.proposal.running") : t("financeForecast.proposal.submit")}
        </Button>
      </form>
      {problems.length > 0 ? <ErrorNote>{t("financeForecast.proposal.invalid")}</ErrorNote> : null}
      <span className="text-xs text-muted-foreground">{t("financeForecast.proposal.hint")}</span>

      {submitted === null ? null : query.isLoading && !result ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("financeForecast.proposal.running")}
        </p>
      ) : !result ? (
        <ErrorNote>{t("financeForecast.proposal.error", { reason: financeErrorText(query.error, t) })}</ErrorNote>
      ) : !forecast ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-proposal-result="none">
          {t("financeForecast.proposal.noForecast")}
        </p>
      ) : (
        <div className="flex flex-col gap-2 rounded-xl border border-dashed border-border px-4 py-3" data-finance-proposal-result="">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold tabular-nums text-foreground" data-finance-proposal-roas="">
              {t("financeForecast.proposal.roas", { roas: roasText(fmt, forecast.roas365.expected) })}
            </span>
            <ForecastDecisionPill decision={forecast.decision} />
          </div>
          <ul className="flex flex-col gap-1 text-(length:--text-compact) leading-snug text-foreground">
            {range ? <li data-finance-proposal-line="range">{t("financeForecast.proposal.range", { range })}</li> : null}
            <li data-finance-proposal-line="probability">
              {t("financeForecast.proposal.probability", { percent: probabilityText(fmt, forecast.probabilityProfit) })}
            </li>
            <li data-finance-proposal-line="breakEven">
              {forecast.breakEvenDay === null
                ? t("financeForecast.proposal.breakEvenNone")
                : t("financeForecast.proposal.breakEven", { day: forecast.breakEvenDay })}
            </li>
            {result.cpiCents !== null ? (
              <li data-finance-proposal-line="cpi">
                {t(`financeForecast.proposal.cpiSource.${result.cpiSource ?? "unknown"}`, { amount: fmt.money(result.cpiCents, 2) })}
              </li>
            ) : null}
            {result.test ? (
              <li className="font-semibold" data-finance-proposal-line="test">
                {result.test.minRoas7 !== null
                  ? t("financeForecast.proposal.test", { installs: fmt.count(result.test.installs), roas: roasText(fmt, result.test.minRoas7) })
                  : t("financeForecast.proposal.testNoRule", { installs: fmt.count(result.test.installs) })}
                {result.test.budgetCents !== null ? ` ${t("financeForecast.proposal.testBudget", { amount: fmt.money(result.test.budgetCents) })}` : ""}
              </li>
            ) : null}
          </ul>
          <span className="text-xs text-muted-foreground">{t("financeForecast.proposal.note")}</span>
        </div>
      )}
    </section>
  );
}
