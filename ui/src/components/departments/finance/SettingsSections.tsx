import { useId, type ReactNode } from "react";
import { Check, Lock, Minus, Pencil } from "lucide-react";
import {
  BUSINESS_VERDICT_DAY_OPTIONS,
  formatMoneyCents,
  formatRatio,
  type BusinessFinanceFeatures,
  type BusinessFinanceSettings,
  type BusinessVerdictDays,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Input } from "@/components/ui/input";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { AgentReadersEditor } from "./AgentReadersEditor";
import { CampaignAgentPicker } from "./CampaignAgentPicker";
import { joinNames } from "./budget-model";
import { ErrorNote, FinancePill } from "./FinanceBits";
import { FinanceChoiceChips } from "./FinanceChoiceChips";
import { FinanceRadioGroup } from "./FinanceRadioGroup";
import { useFinanceFormat } from "./finance-format";
import { financeToneIconColor, type FinanceTone } from "./finance-model";
import { settingsForecastValues } from "./forecast-model";
import { forecastSettingsLine } from "./ForecastBits";
import { useOverviewFormat } from "./overview-format";
import { formForecastRule, formVerdictRule, type FinanceSettingsForm, type FinanceSettingsProblems } from "./settings-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;
type Update = (patch: Partial<FinanceSettingsForm>) => void;

const PROBLEM_KEYS = {
  timeZone: "financeSettings.problems.timeZone",
  ratio: "financeSettings.problems.ratio",
  order: "financeSettings.problems.order",
  days: "financeSettings.problems.days",
  amount: "financeSettings.problems.amount",
  percent: "financeSettings.problems.percent",
  kitVersion: "financeSettings.problems.kitVersion",
  kitSha: "financeSettings.problems.kitSha",
  // Fork (finance) plan 2026-12-04 Faz 3: the 1-year forecast's fields.
  forecastTarget: "financeForecast.settings.problems.target",
  forecastKeep: "financeForecast.settings.problems.keep",
  forecastStop: "financeForecast.settings.problems.stop",
  forecastOrder: "financeForecast.settings.problems.order",
} as const;

/** A card of Ayarlar: its heading, its one-line purpose and its body. */
export function SettingsCard({
  title,
  intro,
  children,
  className,
  ...data
}: {
  title: string;
  intro?: string;
  children: ReactNode;
  className?: string;
} & Record<`data-${string}`, string>) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-4 rounded-xl border border-border bg-card px-5 py-4", className)} {...data}>
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-base font-semibold text-foreground">
          {title}
        </h2>
        {intro ? <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{intro}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** A labelled text field with an optional unit after it and its problem under it. */
function SettingsField({
  label,
  value,
  onChange,
  unit,
  problem,
  inputMode = "text",
  help,
  className,
  inputClassName,
  field,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit?: string;
  problem?: string | null;
  inputMode?: "text" | "decimal" | "numeric";
  help?: string;
  className?: string;
  inputClassName?: string;
  field: string;
}) {
  const id = useId();
  const noteId = useId();
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-(length:--text-compact) font-medium text-foreground">
        {label}
      </label>
      <span className="flex items-center gap-2">
        <Input
          id={id}
          value={value}
          inputMode={inputMode}
          autoComplete="off"
          spellCheck={false}
          data-finance-setting={field}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem || help ? noteId : undefined}
          onChange={(event) => onChange(event.target.value)}
          className={inputClassName}
        />
        {unit ? <span className="shrink-0 text-(length:--text-compact) text-muted-foreground">{unit}</span> : null}
      </span>
      {problem ? (
        <ErrorNote id={noteId} className="text-xs">{problem}</ErrorNote>
      ) : help ? (
        <span id={noteId} className="text-xs leading-snug text-muted-foreground">{help}</span>
      ) : null}
    </div>
  );
}

function problemText(problems: FinanceSettingsProblems, field: keyof FinanceSettingsProblems, t: Translate): string | null {
  const problem = problems[field];
  return problem ? t(PROBLEM_KEYS[problem]) : null;
}

const VERDICT_TONE: Record<"profitable" | "borderline" | "losing" | "early", FinanceTone> = {
  profitable: "ok",
  borderline: "warn",
  losing: "danger",
  early: "progress",
};

/**
 * How the target turns into a verdict (§4.5): "Kârlı", "Sınırda", "Zararda" and "Erken", in the words of the drafts and
 * with the values the form holds (a value being typed that is not valid yet shows the saved one). "Erken" lasts until
 * the measurement age has passed (the owner's rule of 2026-11-28: no verdict before the 60-day value), so the first
 * verdict comes after the larger of the two ages.
 */
export function VerdictRules({
  settings,
  form,
  variant = "list",
}: {
  settings: BusinessFinanceSettings;
  form: FinanceSettingsForm;
  variant?: "list" | "compact";
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const rule = formVerdictRule(form, fmt.locale);
  const days = rule.verdictDays;
  const profitable = formatRatio(rule.profitableMin ?? settings.verdictProfitableMin, { locale: fmt.locale });
  const borderline = formatRatio(rule.borderlineMin ?? settings.verdictBorderlineMin, { locale: fmt.locale });
  const ageDays = Math.max(days, rule.earlyAgeDays ?? settings.earlyAgeDays);
  const spend = formatMoneyCents(rule.earlySpendCents ?? settings.earlySpendMinCents, { locale: fmt.locale });
  const rows = [
    { key: "profitable" as const, text: t("financeSettings.verdicts.profitable", { days, profitable }) },
    { key: "borderline" as const, text: t("financeSettings.verdicts.borderline", { days, borderline, profitable }) },
    { key: "losing" as const, text: t("financeSettings.verdicts.losing", { days, borderline }) },
    { key: "early" as const, text: t("financeSettings.verdicts.early", { days: ageDays, spend }) },
  ];
  return (
    <ul className={cn("flex flex-col", variant === "list" ? "gap-2" : "gap-1.5")} data-finance-verdict-rules="">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-wrap items-start gap-2 text-(length:--text-compact) leading-snug text-foreground" data-finance-verdict={row.key}>
          <FinancePill tone={VERDICT_TONE[row.key]} className="min-w-16 justify-center">
            {t(`financeSettings.verdicts.labels.${row.key}`)}
          </FinancePill>
          <span className="min-w-0 flex-1">{row.text}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3 (K2, K8): "1 yıllık tahmin" in the return target's card: the 1-year target ROAS
 * as a percent (100–1000 %, saved as a ratio: 130 → 1.3000) and the keep and stop probabilities (stop below keep), with
 * the line the forecast screens show ("Hedef: 1 yılda %130 · sürdür ≥ %70 · kapat < %30"). A value being typed that is
 * not valid yet keeps the saved one in the line.
 */
function ForecastSettingsFields({
  settings,
  form,
  update,
  problems,
}: {
  settings: BusinessFinanceSettings;
  form: FinanceSettingsForm;
  update: Update;
  problems: FinanceSettingsProblems;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const typed = formForecastRule(form);
  const saved = settingsForecastValues(settings);
  const line = forecastSettingsLine(fmt, t, {
    targetRatio: typed.targetRatio ?? saved.targetRatio,
    keepPercent: typed.keepPercent ?? saved.keepPercent,
    stopPercent: typed.stopPercent ?? saved.stopPercent,
  });
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 border-t border-border pt-4" data-finance-forecast-settings="">
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeForecast.settings.title")}
        </h3>
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeForecast.settings.intro")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <SettingsField
          field="forecastTargetPercent"
          label={t("financeForecast.settings.target")}
          value={form.forecastTargetPercent}
          onChange={(value) => update({ forecastTargetPercent: value })}
          unit="%"
          inputMode="decimal"
          problem={problemText(problems, "forecastTargetPercent", t)}
          help={t("financeForecast.settings.targetHelp")}
        />
        <SettingsField
          field="forecastKeepPercent"
          label={t("financeForecast.settings.keep")}
          value={form.forecastKeepPercent}
          onChange={(value) => update({ forecastKeepPercent: value })}
          inputMode="numeric"
          problem={problemText(problems, "forecastKeepPercent", t)}
          help={t("financeForecast.settings.keepHelp")}
        />
        <SettingsField
          field="forecastStopPercent"
          label={t("financeForecast.settings.stop")}
          value={form.forecastStopPercent}
          onChange={(value) => update({ forecastStopPercent: value })}
          inputMode="numeric"
          problem={problemText(problems, "forecastStopPercent", t)}
          help={t("financeForecast.settings.stopHelp")}
        />
      </div>
      <p className="text-sm text-foreground" data-finance-forecast-settings-line="">
        {line}
      </p>
    </section>
  );
}

/** "Getiri hedefi ve hüküm": the measurement age, the profitable and borderline minimums and the early rule. */
export function TargetSection({
  settings,
  form,
  update,
  problems,
  footer,
  forecast = false,
}: {
  settings: BusinessFinanceSettings;
  form: FinanceSettingsForm;
  update: Update;
  problems: FinanceSettingsProblems;
  /** Fork (finance, phase 2): the month's verdict counts under the rule ("Getiri'de gör"), once returns ship. */
  footer?: ReactNode;
  /** Fork (finance) plan 2026-12-04 Faz 3: the 1-year forecast's target and thresholds, once returns ship. */
  forecast?: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const daysLabelId = useId();
  const rule = formVerdictRule(form, fmt.locale);
  const ratio = formatRatio(rule.profitableMin ?? settings.verdictProfitableMin, { locale: fmt.locale });
  return (
    <SettingsCard title={t("financeSettings.target.title")} intro={t("financeSettings.target.intro")} data-finance-settings-section="target">
      <div className="flex flex-col gap-1.5">
        <span id={daysLabelId} className="text-(length:--text-compact) font-medium text-foreground">
          {t("financeSettings.target.days")}
        </span>
        <FinanceChoiceChips<string>
          labelledBy={daysLabelId}
          variant="segmented"
          value={String(form.verdictDays)}
          onChange={(value) => update({ verdictDays: Number(value) as BusinessVerdictDays })}
          options={BUSINESS_VERDICT_DAY_OPTIONS.map((option) => ({ value: String(option), label: t("financeSettings.target.dayOption", { days: option }) }))}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <SettingsField
          field="profitableMin"
          label={t("financeSettings.target.profitable")}
          value={form.profitableMin}
          onChange={(value) => update({ profitableMin: value })}
          unit="$"
          inputMode="decimal"
          problem={problemText(problems, "profitableMin", t)}
        />
        <SettingsField
          field="borderlineMin"
          label={t("financeSettings.target.borderline")}
          value={form.borderlineMin}
          onChange={(value) => update({ borderlineMin: value })}
          unit="$"
          inputMode="decimal"
          problem={problemText(problems, "borderlineMin", t)}
        />
        <SettingsField
          field="earlyAgeDays"
          label={t("financeSettings.target.earlyAge")}
          value={form.earlyAgeDays}
          onChange={(value) => update({ earlyAgeDays: value })}
          unit={t("financeSettings.target.dayUnit")}
          inputMode="numeric"
          problem={problemText(problems, "earlyAgeDays", t)}
        />
        <SettingsField
          field="earlySpend"
          label={t("financeSettings.target.earlySpend")}
          value={form.earlySpend}
          onChange={(value) => update({ earlySpend: value })}
          unit="$"
          inputMode="decimal"
          problem={problemText(problems, "earlySpend", t)}
        />
      </div>
      <p className="text-sm text-foreground" data-finance-target-line="">
        {t("financeSettings.target.line", { days: form.verdictDays, ratio })}
      </p>
      <VerdictRules settings={settings} form={form} />
      {footer}
      {forecast ? <ForecastSettingsFields settings={settings} form={form} update={update} problems={problems} /> : null}
    </SettingsCard>
  );
}

/** One line of "Kâr-zarara giren giderler": a switch of the two the owner chooses, or a line that always counts. */
function CostLine({
  label,
  hint,
  tag,
  checked,
  onToggle,
}: {
  label: string;
  hint: string;
  tag?: string;
  checked: boolean;
  /** Absent: the line always counts (`aria-disabled`). */
  onToggle?: () => void;
}) {
  const fixed = !onToggle;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-disabled={fixed ? true : undefined}
      tabIndex={fixed ? -1 : 0}
      onClick={onToggle}
      data-finance-cost={fixed ? "fixed" : "switch"}
      className={cn(
        "flex w-full items-start gap-3 rounded-lg px-1 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
        fixed ? "cursor-default" : "cursor-pointer hover:bg-muted/50",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-sm border",
          checked ? "border-foreground bg-foreground text-background" : "border-muted-foreground/60 bg-background",
          fixed && "opacity-60",
        )}
      >
        {checked ? <Check className="size-3" /> : null}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
          {label}
          {tag ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              <Lock aria-hidden="true" className="size-3" />
              {tag}
            </span>
          ) : null}
        </span>
        <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
}

/**
 * "Kâr-zarara giren giderler" (§11.4 #10): marketing, servers, AI and agents (read from Paperclip's own records),
 * tools and other costs always count; only salaries and the other fixed costs switch (plan §11 item 1).
 */
export function CostsSection({
  settings,
  form,
  update,
}: {
  settings: BusinessFinanceSettings;
  form: FinanceSettingsForm;
  update: Update;
}) {
  const { t } = useForkTranslation();
  const changed = form.includeSalaries !== settings.includeSalaries || form.includeFixedCosts !== settings.includeFixedCosts;
  const fixed = ["marketing", "servers", "ai", "tools", "other"] as const;
  return (
    <SettingsCard title={t("financeSettings.costs.title")} intro={t("financeSettings.costs.intro")} data-finance-settings-section="costs">
      <div className="flex flex-col">
        {fixed.map((key) => (
          <CostLine key={key} label={t(`financeSettings.costs.lines.${key}.label`)} hint={t(`financeSettings.costs.lines.${key}.hint`)} checked />
        ))}
        <CostLine
          label={t("financeSettings.costs.lines.salaries.label")}
          tag={t("financeSettings.costs.ownerOnly")}
          hint={t(form.includeSalaries ? "financeSettings.costs.lines.salaries.on" : "financeSettings.costs.lines.salaries.off")}
          checked={form.includeSalaries}
          onToggle={() => update({ includeSalaries: !form.includeSalaries })}
        />
        <CostLine
          label={t("financeSettings.costs.lines.fixed.label")}
          hint={t(form.includeFixedCosts ? "financeSettings.costs.lines.fixed.on" : "financeSettings.costs.lines.fixed.off")}
          checked={form.includeFixedCosts}
          onToggle={() => update({ includeFixedCosts: !form.includeFixedCosts })}
        />
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-cost-note="">
        {changed ? t("financeSettings.costs.changed") : t("financeSettings.costs.note")}
      </p>
    </SettingsCard>
  );
}

type Cell = "see" | "approve" | "read" | "none" | "write";

function MatrixCell({ cell }: { cell: Cell }) {
  const { t } = useForkTranslation();
  const Icon = cell === "none" ? Minus : cell === "write" ? Pencil : Check;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-(length:--text-compact)", cell === "none" ? "text-muted-foreground" : "font-medium text-foreground")}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" style={{ color: financeToneIconColor(cell === "none" ? "neutral" : cell === "write" ? "neutral" : "ok") }} />
      {t(`financeSettings.viewers.cells.${cell}`)}
    </span>
  );
}

/**
 * "Kim görür" (plan §7, doc §5.2): who sees which page, with the marketing deciders named from the room that decides
 * marketing and the authorized agents from the list below, which the owner edits here. The Getiri column waits for
 * phase 2 (§11.3).
 */
export function ViewersSection({
  companyId,
  settings,
  form,
  update,
  features,
  deciderNames,
  readerNames,
}: {
  companyId: string;
  settings: BusinessFinanceSettings;
  form: FinanceSettingsForm;
  update: Update;
  features: BusinessFinanceFeatures;
  deciderNames: string[];
  readerNames: string[];
}) {
  const { t } = useForkTranslation();
  const returns = features.returns === true;
  const or = t("financeSettings.areas.or");
  const rows: Array<{ key: string; code: string; who: string; sub: string; cells: [Cell, Cell, Cell, Cell]; does: string }> = [
    { key: "owner", code: "S", who: t("financeSettings.viewers.owner.who"), sub: t("financeSettings.viewers.owner.sub"), cells: ["see", "approve", "see", "see"], does: t("financeSettings.viewers.owner.does") },
    {
      key: "decider",
      code: "P",
      who: deciderNames.length > 0 ? joinNames(deciderNames, or) : t("financeSettings.viewers.decider.who"),
      sub: t("financeSettings.viewers.decider.sub"),
      cells: ["none", "see", "see", "none"],
      does: t("financeSettings.viewers.decider.does"),
    },
    {
      key: "reader",
      code: "Y",
      who: readerNames.length > 0 ? joinNames(readerNames, t("financeSettings.viewers.and")) : t("financeSettings.viewers.reader.who"),
      sub: t("financeSettings.viewers.reader.sub"),
      cells: ["none", "read", "read", "none"],
      does: t(returns ? "financeSettings.viewers.reader.doesReturns" : "financeSettings.viewers.reader.does"),
    },
    { key: "agents", code: "A", who: t("financeSettings.viewers.agents.who"), sub: t("financeSettings.viewers.agents.sub"), cells: ["none", "none", "none", "none"], does: t("financeSettings.viewers.agents.does") },
    { key: "device", code: "C", who: t("financeSettings.viewers.device.who"), sub: t("financeSettings.viewers.device.sub"), cells: ["none", "none", "none", "write"], does: t("financeSettings.viewers.device.does") },
  ];
  const columns = ["overview", "budget", ...(returns ? ["returns"] : []), "entries"] as const;
  const cellIndex: Record<string, number> = { overview: 0, budget: 1, returns: 2, entries: 3 };
  return (
    <SettingsCard title={t("financeSettings.viewers.title")} intro={t("financeSettings.viewers.intro")} data-finance-settings-section="viewers">
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-200 border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
              <th scope="col" className="px-4 py-2.5 font-medium">{t("financeSettings.viewers.columns.who")}</th>
              {columns.map((column) => (
                <th key={column} scope="col" className="px-3 py-2.5 font-medium">
                  {t(`financeSettings.viewers.columns.${column}`)}
                </th>
              ))}
              <th scope="col" className="px-3 py-2.5 font-medium">{t("financeSettings.viewers.columns.does")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-t border-border align-top" data-finance-viewer={row.key}>
                <th scope="row" className="px-4 py-3 text-left font-normal">
                  <span className="flex items-start gap-2.5">
                    <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
                      {row.code}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium text-foreground">{row.who}</span>
                      <span className="text-xs text-muted-foreground">{row.sub}</span>
                    </span>
                  </span>
                </th>
                {columns.map((column) => (
                  <td key={column} className="px-3 py-3">
                    <MatrixCell cell={row.cells[cellIndex[column]!]!} />
                  </td>
                ))}
                <td className="px-3 py-3 text-(length:--text-compact) text-muted-foreground">{row.does}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
        {t(returns ? "financeSettings.viewers.noteReturns" : "financeSettings.viewers.note")}
      </p>
      <div className="border-t border-border pt-4">
        <AgentReadersEditor
          companyId={companyId}
          value={form.agentReaderIds}
          onChange={(agentReaderIds) => update({ agentReaderIds })}
          savedReaders={settings.agentReaders}
        />
      </div>
      {/* Fork (finance campaign chat, 2026-12-03): who people talk to in Getiri's campaign panel (once Getiri ships). */}
      {returns ? (
        <div className="border-t border-border pt-4">
          <CampaignAgentPicker
            companyId={companyId}
            value={form.campaignAgentId}
            onChange={(campaignAgentId) => update({ campaignAgentId })}
            settings={settings}
          />
        </div>
      ) : null}
    </SettingsCard>
  );
}

/**
 * "Para birimi ve gelir tanımı" (§11.4 #10, plan §11 item 4): the reporting currency read-only (USD), the finance time
 * zone, and what counts as income.
 */
export function MoneySection({
  form,
  update,
  problems,
}: {
  form: FinanceSettingsForm;
  update: Update;
  problems: FinanceSettingsProblems;
}) {
  const { t } = useForkTranslation();
  const incomeLabelId = useId();
  return (
    <SettingsCard title={t("financeSettings.money.title")} intro={t("financeSettings.money.intro")} data-finance-settings-section="money">
      <div className="flex flex-col gap-1.5">
        <span className="text-(length:--text-compact) font-medium text-foreground">{t("financeSettings.money.currency")}</span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-foreground" data-finance-currency="">
          {t("financeSettings.money.currencyValue")}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">{t("financeSettings.money.fixed")}</span>
        </span>
        <span className="text-xs leading-snug text-muted-foreground">{t("financeSettings.money.currencyHelp")}</span>
      </div>
      <SettingsField
        field="timeZone"
        label={t("financeSettings.money.timeZone")}
        value={form.timeZone}
        onChange={(value) => update({ timeZone: value })}
        problem={problemText(problems, "timeZone", t)}
        help={t("financeSettings.money.timeZoneHelp")}
        inputClassName="max-w-80"
      />
      <div className="flex flex-col gap-2">
        <span id={incomeLabelId} className="text-(length:--text-compact) font-medium text-foreground">
          {t("financeSettings.money.income")}
        </span>
        <FinanceRadioGroup
          labelledBy={incomeLabelId}
          value={form.incomeBasis}
          onChange={(incomeBasis) => update({ incomeBasis })}
          options={[
            { value: "net", label: t("financeSettings.money.net.title"), description: t("financeSettings.money.net.text") },
            { value: "gross", label: t("financeSettings.money.gross.title"), description: t("financeSettings.money.gross.text") },
          ]}
        />
        <span
          className={cn("text-(length:--text-compact) leading-relaxed", form.incomeBasis === "gross" ? "font-medium" : "text-muted-foreground")}
          style={form.incomeBasis === "gross" ? { color: financeToneIconColor("warn") } : undefined}
          data-finance-income-note={form.incomeBasis}
        >
          {t(form.incomeBasis === "gross" ? "financeSettings.money.grossNote" : "financeSettings.money.netNote")}
        </span>
      </div>
    </SettingsCard>
  );
}

function AlertRow({
  title,
  detail,
  checked,
  onToggle,
  name,
  children,
}: {
  title: string;
  detail: string;
  checked: boolean;
  onToggle: () => void;
  name: string;
  children?: ReactNode;
}) {
  const { t } = useForkTranslation();
  const labelId = useId();
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0" data-finance-alert={name}>
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span id={labelId} className="text-sm font-medium text-foreground">
            {title}
          </span>
          <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{detail}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-muted-foreground">{checked ? t("financeSettings.alerts.on") : t("financeSettings.alerts.off")}</span>
          <ToggleSwitch checked={checked} onCheckedChange={onToggle} aria-labelledby={labelId} />
        </span>
      </div>
      {children}
    </div>
  );
}

/**
 * "Uyarılar": the budget warning and its percent, overrun cards, the late-source warning and, once returns ship
 * (phase 2, §11.3), the stop-card switch (`stopCardSuggestionsEnabled`). Nothing here stops a spend or sends a message:
 * warnings are shown, cards go to the Decision Center.
 */
export function AlertsSection({
  form,
  update,
  problems,
  features,
}: {
  form: FinanceSettingsForm;
  update: Update;
  problems: FinanceSettingsProblems;
  /** Fork (finance, phase 2): the phase flags; the stop-card switch shows with `returns`. */
  features?: Pick<BusinessFinanceFeatures, "returns">;
}) {
  const { t } = useForkTranslation();
  return (
    <SettingsCard title={t("financeSettings.alerts.title")} intro={t("financeSettings.alerts.intro")} data-finance-settings-section="alerts">
      <div className="flex flex-col gap-3">
        <AlertRow
          name="budgetWarn"
          title={t("financeSettings.alerts.budgetWarn.title")}
          detail={t("financeSettings.alerts.budgetWarn.detail")}
          checked={form.budgetWarnEnabled}
          onToggle={() => update({ budgetWarnEnabled: !form.budgetWarnEnabled })}
        >
          <SettingsField
            field="budgetWarnPercent"
            label={t("financeSettings.alerts.budgetWarn.percent")}
            value={form.budgetWarnPercent}
            onChange={(value) => update({ budgetWarnPercent: value })}
            unit="%"
            inputMode="numeric"
            problem={problemText(problems, "budgetWarnPercent", t)}
            inputClassName="w-24"
          />
        </AlertRow>
        <AlertRow
          name="overrun"
          title={t("financeSettings.alerts.overrun.title")}
          detail={t("financeSettings.alerts.overrun.detail")}
          checked={form.overrunCardsEnabled}
          onToggle={() => update({ overrunCardsEnabled: !form.overrunCardsEnabled })}
        />
        <AlertRow
          name="late"
          title={t("financeSettings.alerts.late.title")}
          detail={t("financeSettings.alerts.late.detail")}
          checked={form.lateSourceWarningEnabled}
          onToggle={() => update({ lateSourceWarningEnabled: !form.lateSourceWarningEnabled })}
        />
        {features?.returns === true ? (
          <AlertRow
            name="stopCard"
            title={t("financeHistory.settings.stopCard.title")}
            detail={t("financeHistory.settings.stopCard.detail")}
            checked={form.stopCardSuggestionsEnabled}
            onToggle={() => update({ stopCardSuggestionsEnabled: !form.stopCardSuggestionsEnabled })}
          />
        ) : null}
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
        {t("financeSettings.alerts.cardsNote")}{" "}
        <Link to="/decision-center" className="font-medium text-foreground underline-offset-4 hover:underline">
          {t("financeSettings.alerts.decisionCenter")}
        </Link>
      </p>
    </SettingsCard>
  );
}

/**
 * "Cihaz aracı: sürüm ve SHA-256" (phase0-facts: the owner types the expected kit; §2.3.1). A setup report with another
 * version or hash shows a warning on the setup screen, never a block or a proof. An empty field clears that pin.
 */
export function KitSection({
  form,
  update,
  problems,
}: {
  form: FinanceSettingsForm;
  update: Update;
  problems: FinanceSettingsProblems;
}) {
  const { t } = useForkTranslation();
  return (
    <SettingsCard title={t("financeSettings.kit.title")} intro={t("financeSettings.kit.intro")} data-finance-settings-section="kit">
      <div className="grid gap-3 md:grid-cols-3">
        <SettingsField
          field="deviceKitVersion"
          label={t("financeSettings.kit.version")}
          value={form.deviceKitVersion}
          onChange={(value) => update({ deviceKitVersion: value })}
          problem={problemText(problems, "deviceKitVersion", t)}
        />
        <SettingsField
          field="deviceKitSha256"
          className="md:col-span-2"
          label={t("financeSettings.kit.sha")}
          value={form.deviceKitSha256}
          onChange={(value) => update({ deviceKitSha256: value })}
          problem={problemText(problems, "deviceKitSha256", t)}
          inputClassName="font-mono text-xs"
        />
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeSettings.kit.help")}</p>
    </SettingsCard>
  );
}
