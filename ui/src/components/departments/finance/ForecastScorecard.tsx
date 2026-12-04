import { useId, type ReactNode } from "react";
import { Check, Minus } from "lucide-react";
import { BUSINESS_VERDICT_SAMPLE_MINIMUMS, compareCents, compareDecimal, percent, type BusinessForecast } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import { financeToneIconColor } from "./finance-model";
import { forecastNeedLines, forecastSegment, type ForecastNeedLine } from "./forecast-model";
import { ForecastDecisionPill, probabilityText, roasRangeText, roasText, segmentName } from "./ForecastBits";
import { useOverviewFormat, type OverviewFormat } from "./overview-format";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The target the forecast was made with, as a whole percent ("130"), read back from the returns it needs at one age
 * (`target ÷ k` over `1 ÷ k`); null while the model gives no need. The Getiri row does not carry the settings.
 */
export function impliedTargetPercent(forecast: Pick<BusinessForecast, "required">): string | null {
  for (const at of [forecast.required.d30, forecast.required.d7]) {
    if (at.breakEven === null || at.target === null) continue;
    try {
      if (compareDecimal(at.breakEven, "0") <= 0) continue;
      return percent(at.target, at.breakEven, 0);
    } catch {
      continue;
    }
  }
  return null;
}

/** "Kâra geçmek için 7. günde en az %8 ROAS gerekli; şu an %7." (the owner's sentence), and the same for the target. */
export function needLineText(line: ForecastNeedLine, fmt: OverviewFormat, t: Translate, targetPercent: string | null): string {
  const values = { day: line.day, need: roasText(fmt, line.need), now: roasText(fmt, line.now), target: fmt.percent(targetPercent) };
  const kind = line.kind === "target" && targetPercent === null ? "targetPlain" : line.kind;
  return t(`financeForecast.need.${kind}${line.now === null ? "None" : ""}`, values);
}

/** "30. gün değerinden, 9 kurulum günü, 900 kurulum, 45 ödeyen; Birleşik Arap Emirlikleri modeli". */
export function forecastBasisText(
  forecast: Pick<BusinessForecast, "basis" | "sample" | "modelSegment" | "priorSegment">,
  fmt: OverviewFormat,
  t: Translate,
): string {
  const parts: string[] = [];
  if (forecast.basis === "prior") {
    parts.push(forecastSegment(forecast.priorSegment).kind === "app" ? t("financeForecast.basis.priorApp") : t("financeForecast.basis.priorCountry"));
  } else {
    parts.push(t(`financeForecast.basis.${forecast.basis}`));
    const { installDays, installs, paidSubscribers } = forecast.sample;
    if (installDays > 0) parts.push(t("financeForecast.basis.days", { count: installDays, value: fmt.count(installDays) }));
    if (installs !== null) parts.push(t("financeForecast.basis.installs", { count: installs, value: fmt.count(installs) }));
    if (paidSubscribers !== null) parts.push(t("financeForecast.basis.paid", { count: paidSubscribers, value: fmt.count(paidSubscribers) }));
  }
  const model = forecastSegment(forecast.modelSegment);
  const modelText =
    model.kind === "app" ? t("financeForecast.basis.modelApp") : t("financeForecast.basis.modelCountry", { country: segmentName(model.code, fmt, t) });
  return `${parts.join(", ")}; ${modelText}`;
}

function Figure({ label, value, note, kind, tone = null }: { label: string; value: string; note?: string | null; kind: string; tone?: string | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border border-border px-3.5 py-3" data-finance-forecast-figure={kind}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-foreground" style={tone ? { color: tone } : undefined}>
        {value}
      </dd>
      {note ? <dd className="text-xs leading-snug text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

function MoneyLine({ label, value, note, kind }: { label: string; value: string; note: string; kind: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-finance-forecast-money={kind}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-semibold tabular-nums text-foreground">{value}</dd>
      <dd className="text-xs leading-snug text-muted-foreground">{note}</dd>
    </div>
  );
}

function Block({ title, children, kind }: { title: string; children: ReactNode; kind: string }) {
  return (
    <div className="flex flex-col gap-2" data-finance-forecast-block={kind}>
      <h4 className="text-xs font-semibold text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3 (plan §3, §4.11, §6 "Kampanya paneli: üstte karne"): an ad campaign's scorecard
 * ("Karne") from its row's 1-year forecast: the model's decision with its confidence and the K6 note (it never replaces
 * the 60-day verdict), the measured 7- and 30-day ROAS, the expected 1-year ROAS with its 80 % range and Adapty's second
 * opinion, the chances of breaking even and of reaching the target, the ROAS needed at day 7 and day 30 in the owner's
 * sentence ("Kâra geçmek için 7. günde en az %8 ROAS gerekli; şu an %7."), the break-even day, the CPI figures with the
 * ceiling bid, the expected profit of the last 30 days' spend, the expected curve as a small age table and what the
 * forecast stands on. Every forecast figure is marked as an estimate.
 */
export function ForecastScorecard({ forecast, forecastHref = null }: { forecast: BusinessForecast; forecastHref?: string | null }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const minimums = BUSINESS_VERDICT_SAMPLE_MINIMUMS;
  const target = impliedTargetPercent(forecast);
  const needs = forecastNeedLines(forecast);
  const range = roasRangeText(fmt, t, forecast.roas365);
  const profit = forecast.expectedProfitCents;
  const profitTone = profit === null ? null : financeToneIconColor(compareCents(profit, "0") < 0 ? "danger" : "ok");
  const cut = forecast.cpiCutPercent;
  const decisionText =
    forecast.decision === "early"
      ? t("financeForecast.decisionText.early", {
          days: fmt.count(minimums.installDays),
          installs: fmt.count(minimums.installs),
          paid: fmt.count(minimums.paidSubscribers),
        })
      : t(`financeForecast.decisionText.${forecast.decision}`);

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4 rounded-xl border border-border bg-card px-5 py-4" data-finance-scorecard="">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={titleId} className="text-sm font-semibold text-foreground">
            {t("financeForecast.scorecard.title")}
          </h3>
          <span className="text-xs text-muted-foreground">{t("financeForecast.scorecard.sub")}</span>
        </div>
        <span className="flex flex-wrap items-center gap-1.5">
          <ForecastDecisionPill decision={forecast.decision} />
          <FinancePill tone="neutral" data-finance-forecast-confidence={forecast.confidence}>
            {t("financeForecast.confidence.label", { level: t(`financeForecast.confidence.${forecast.confidence}`) })}
          </FinancePill>
        </span>
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-foreground" data-finance-forecast-decision-text="">
        {decisionText}
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground" data-finance-forecast-k6="">
        {[t("financeForecast.k6"), forecast.accepted ? t("financeForecast.scorecard.accepted") : t("financeForecast.scorecard.notAccepted")].join(" ")}
      </p>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-finance-forecast-figures="">
        <Figure kind="roas7" label={t("financeForecast.scorecard.roas7")} value={roasText(fmt, forecast.roas7)} note={t("financeForecast.scorecard.measured")} />
        <Figure kind="roas30" label={t("financeForecast.scorecard.roas30")} value={roasText(fmt, forecast.roas30)} note={t("financeForecast.scorecard.measured")} />
        <Figure
          kind="roas365"
          label={t("financeForecast.scorecard.roas365")}
          value={roasText(fmt, forecast.roas365.expected)}
          note={range ? t("financeForecast.scorecard.range", { range }) : t("financeForecast.scorecard.noForecast")}
        />
        {forecast.adaptyRoas365 !== null ? (
          <Figure
            kind="adapty"
            label={t("financeForecast.scorecard.adapty")}
            value={roasText(fmt, forecast.adaptyRoas365)}
            note={t("financeForecast.scorecard.adaptyNote")}
          />
        ) : null}
        <Figure
          kind="probabilityProfit"
          label={t("financeForecast.scorecard.probabilityProfit")}
          value={probabilityText(fmt, forecast.probabilityProfit)}
          note={t("financeForecast.scorecard.probabilityProfitNote")}
        />
        <Figure
          kind="probabilityTarget"
          label={t("financeForecast.scorecard.probabilityTarget")}
          value={probabilityText(fmt, forecast.probabilityTarget)}
          note={target ? t("financeForecast.scorecard.probabilityTargetNote", { target: fmt.percent(target) }) : null}
        />
        <Figure
          kind="breakEven"
          label={t("financeForecast.scorecard.breakEven")}
          value={forecast.breakEvenDay === null ? t("financeForecast.breakEven.none") : t("financeForecast.breakEven.day", { day: forecast.breakEvenDay })}
          note={t("financeForecast.estimate")}
        />
        <Figure
          kind="profit"
          label={t("financeForecast.scorecard.profit")}
          value={fmt.signedMoney(profit)}
          note={t("financeForecast.scorecard.profitNote")}
          tone={profitTone}
        />
      </dl>

      {forecast.valuePerInstall365Cents !== null && forecast.costPerInstallCents !== null && forecast.roas365.expected !== null ? (
        // The 1-year ROAS is a year's value per install over what an install costs today (the last 30 days).
        <p className="text-(length:--text-compact) leading-relaxed text-foreground" data-finance-forecast-math="">
          {t("financeForecast.scorecard.math", {
            value: fmt.money(forecast.valuePerInstall365Cents, 2),
            cpi: fmt.money(forecast.costPerInstallCents, 2),
            roas: roasText(fmt, forecast.roas365.expected),
          })}
        </p>
      ) : null}

      {needs.length > 0 ? (
        <Block kind="needs" title={t("financeForecast.scorecard.needsTitle")}>
          <ul className="flex flex-col gap-1.5">
            {needs.map((line) => (
              <li
                key={`${line.kind}-${line.day}`}
                className="flex items-start gap-2 text-(length:--text-compact) leading-snug text-foreground"
                data-finance-forecast-need={`${line.kind}-${line.day}`}
                data-met={line.met === null ? "unknown" : String(line.met)}
              >
                {line.met ? (
                  <Check aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" style={{ color: financeToneIconColor("ok") }} />
                ) : (
                  <Minus aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" style={{ color: financeToneIconColor(line.met === false ? "warn" : "neutral") }} />
                )}
                <span>{needLineText(line, fmt, t, target)}</span>
              </li>
            ))}
          </ul>
        </Block>
      ) : null}

      <Block kind="cpi" title={t("financeForecast.scorecard.cpiTitle")}>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MoneyLine kind="cpi" label={t("financeForecast.scorecard.cpi")} value={fmt.money(forecast.costPerInstallCents, 2)} note={t("financeForecast.scorecard.cpiNote")} />
          <MoneyLine kind="breakEvenCpi" label={t("financeForecast.scorecard.breakEvenCpi")} value={fmt.money(forecast.breakEvenCpiCents, 2)} note={t("financeForecast.scorecard.breakEvenCpiNote")} />
          <MoneyLine kind="ceilingCpi" label={t("financeForecast.scorecard.ceilingCpi")} value={fmt.money(forecast.ceilingCpiCents, 2)} note={t("financeForecast.scorecard.ceilingCpiNote")} />
          <MoneyLine kind="ceilingCpt" label={t("financeForecast.scorecard.ceilingCpt")} value={fmt.money(forecast.ceilingCptCents, 2)} note={t("financeForecast.scorecard.ceilingCptNote")} />
        </dl>
        {cut !== null ? (
          <p className="text-(length:--text-compact) leading-snug text-foreground" data-finance-forecast-cut={cut > 0 ? "cut" : "ok"}>
            {cut > 0
              ? forecast.costPerInstallCents !== null && forecast.breakEvenCpiCents !== null
                ? t("financeForecast.scorecard.cutFromTo", {
                    percent: fmt.percent(String(cut)),
                    from: fmt.money(forecast.costPerInstallCents, 2),
                    to: fmt.money(forecast.breakEvenCpiCents, 2),
                  })
                : t("financeForecast.scorecard.cut", { percent: fmt.percent(String(cut)) })
              : t("financeForecast.scorecard.noCut")}
          </p>
        ) : null}
      </Block>

      {forecast.curve.some((point) => point.ratio !== null) ? (
        <Block kind="curve" title={t("financeForecast.scorecard.curveTitle")}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-120 border-collapse text-xs" data-finance-forecast-curve="">
              <thead>
                <tr className="text-muted-foreground">
                  {forecast.curve.map((point) => (
                    <th key={point.ageDays} scope="col" className="px-1.5 py-1 text-right font-medium">
                      {t("financeForecast.scorecard.curveAge", { days: point.ageDays })}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-dashed border-border">
                  {forecast.curve.map((point) => {
                    const back = point.ratio !== null && compareDecimal(point.ratio, "1") >= 0;
                    return (
                      <td
                        key={point.ageDays}
                        className={cn("px-1.5 py-1.5 text-right tabular-nums", back ? "font-semibold" : "text-foreground")}
                        style={back ? { color: financeToneIconColor("ok") } : undefined}
                        data-finance-forecast-curve-age={point.ageDays}
                      >
                        {roasText(fmt, point.ratio)}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
          <span className="text-xs text-muted-foreground">{t("financeForecast.scorecard.curveNote")}</span>
        </Block>
      ) : null}

      <Block kind="basis" title={t("financeForecast.scorecard.basisTitle")}>
        <p className="text-(length:--text-compact) leading-relaxed text-foreground" data-finance-forecast-basis={forecast.basis}>
          {`${forecastBasisText(forecast, fmt, t)}.`}
        </p>
      </Block>
      {forecastHref ? (
        <Link to={forecastHref} className="self-start text-(length:--text-compact) font-medium text-foreground underline underline-offset-4" data-finance-forecast-link="">
          {t("financeForecast.scorecard.openPage")}
        </Link>
      ) : null}
    </section>
  );
}
