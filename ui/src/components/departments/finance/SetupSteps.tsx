import { useId, type ReactNode } from "react";
import { Check, ChevronDown, ChevronUp, Plus } from "lucide-react";
import {
  BUSINESS_DEVICE_SCHEDULE_UTC,
  BUSINESS_VERDICT_DAY_OPTIONS,
  formatRatio,
  type BusinessArea,
  type BusinessAreaTemplateItem,
  type BusinessFinanceSettings,
  type BusinessSourceView,
  type BusinessVerdictDays,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { ErrorNote, FinancePill, SourceStatusPill } from "./FinanceBits";
import { FinanceChoiceChips } from "./FinanceChoiceChips";
import { useFinanceFormat } from "./finance-format";
import { FINANCE_SETTINGS_PATH, financeTabPath, financeToneStyle, sourceFlowPath } from "./finance-model";
import { parseRatioInput } from "./budget-model";
import { VerdictRules } from "./SettingsSections";
import { FINANCE_TARGET_SUGGESTION, areaMissesProduct, financeSettingsForm, type FinanceSetupStep } from "./settings-model";

/**
 * One of the four steps: a header button that opens it (`aria-expanded`), its state pill and its body. Fork (finance,
 * owner request 2026-11-30): an optional step that holds nothing up (the sources step with nothing connected) counts as
 * done but reads "İsteğe bağlı", with its number instead of a check.
 */
export function SetupStepShell({
  step,
  number,
  title,
  summary,
  done,
  optional = false,
  current,
  open,
  onToggle,
  children,
}: {
  step: FinanceSetupStep;
  number: number;
  title: string;
  summary: string;
  done: boolean;
  optional?: boolean;
  current: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const bodyId = useId();
  const checked = done && !optional;
  return (
    <section
      aria-labelledby={titleId}
      data-finance-setup-step={step}
      data-step-optional={done && optional ? "" : undefined}
      data-step-state={done ? "done" : current ? "current" : "waiting"}
      className={cn("rounded-xl border bg-card", open ? "border-muted-foreground/40" : "border-border")}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={onToggle}
        className="flex w-full items-start gap-3 rounded-xl px-5 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
            checked ? "status-chip status-chip-strong border" : current ? "bg-foreground text-background" : "border border-border text-muted-foreground",
          )}
          style={checked ? financeToneStyle("ok") : undefined}
        >
          {checked ? <Check className="size-4" /> : number}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span id={titleId} className="text-sm font-semibold text-foreground">
            {title}
          </span>
          <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{summary}</span>
        </span>
        {done && optional ? (
          <FinancePill tone="neutral">{t("financeSettings.setup.pill.optional")}</FinancePill>
        ) : done ? (
          <FinancePill tone="ok">{t("financeSettings.setup.pill.done")}</FinancePill>
        ) : current ? (
          <span className="inline-flex shrink-0 items-center rounded-full bg-foreground px-2 py-0.5 text-xs font-medium text-background">
            {t("financeSettings.setup.pill.current")}
          </span>
        ) : (
          <FinancePill tone="neutral">{t("financeSettings.setup.pill.waiting")}</FinancePill>
        )}
        {open ? (
          <ChevronUp aria-hidden="true" className="mt-0.5 size-4.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown aria-hidden="true" className="mt-0.5 size-4.5 shrink-0 text-muted-foreground" />
        )}
      </button>
      {open ? (
        <div id={bodyId} className="flex flex-col gap-4 border-t border-border px-5 py-4">
          {children}
        </div>
      ) : null}
    </section>
  );
}

function AreaLine({ name, meta, done }: { name: string; meta: string; done: boolean }) {
  return (
    <li className="flex items-start gap-2.5 py-2">
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-full",
          done ? "status-chip status-chip-strong border" : "border border-muted-foreground/60",
        )}
        style={done ? financeToneStyle("ok") : undefined}
      >
        {done ? <Check className="size-3" /> : <Plus className="size-3 text-muted-foreground" />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium text-foreground">{name}</span>
        <span className="text-xs text-muted-foreground">{meta}</span>
      </span>
    </li>
  );
}

/**
 * Step 1, "Alanları tanımla": the `app_company` template with the areas it would add (the server's own rule), applied
 * with one request; or, once areas exist, the live areas and the way to Ayarlar. There is no "Geri al" (§11.4 #2).
 */
export function SetupAreasStep({
  liveAreas,
  preview,
  productNames,
  applied,
  applying,
  error,
  onApply,
}: {
  liveAreas: readonly BusinessArea[];
  preview: ReadonlyArray<BusinessAreaTemplateItem & { exists: boolean }>;
  /** Product id → name, for the template's lines ("Kanal: Apple Ads · Ürün: …"). */
  productNames: ReadonlyMap<string, string>;
  applied: number | null;
  applying: boolean;
  error: string | null;
  onApply: () => void;
}) {
  const { t } = useForkTranslation();
  const settingsPath = financeTabPath("settings") ?? FINANCE_SETTINGS_PATH;
  const channel = (value: BusinessArea["channel"]) => t(`financeSettings.channels.${value}`);
  const meta = (item: { channel: BusinessArea["channel"]; projectId: string | null; projectName?: string | null }) =>
    item.projectId
      ? t("financeSettings.setup.areas.meta", { channel: channel(item.channel), product: item.projectName ?? t("financeSettings.areas.productMissing") })
      : areaMissesProduct(item)
        ? // Fork (finance, polish after phase 1b): an ad channel is never "bütün ürünler"; its spend joins by product.
          t("financeHistory.areas.setupMeta", { channel: channel(item.channel) })
        : t("financeSettings.setup.areas.metaShared");
  const pending = preview.filter((item) => !item.exists);
  const settingsLink = (
    <Link to={settingsPath} className="font-medium text-foreground underline underline-offset-4">
      {t("financeSettings.setup.areas.settingsLink")}
    </Link>
  );
  if (liveAreas.length > 0) {
    return (
      <>
        {applied !== null ? (
          <p role="status" className="text-sm text-foreground" data-finance-template-applied="">
            {t("financeSettings.setup.areas.applied", { count: applied })}
          </p>
        ) : null}
        <ul className="flex flex-col divide-y divide-border">
          {liveAreas.map((area) => (
            <AreaLine key={area.id} name={area.name} meta={meta(area)} done />
          ))}
        </ul>
        <p className="text-(length:--text-compact) text-muted-foreground">
          {t("financeSettings.setup.areas.change")} {settingsLink}
        </p>
      </>
    );
  }
  return (
    <>
      <div className="flex flex-col gap-3 rounded-lg border border-border px-4 py-3" data-finance-template="app_company">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
            {t("financeSettings.setup.areas.template")}
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">{t("financeSettings.setup.areas.suggested")}</span>
          </span>
          <span className="text-(length:--text-compact) text-muted-foreground" data-finance-template-count="">
            {t("financeSettings.setup.areas.willAdd", { count: pending.length })}
          </span>
        </div>
        <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeSettings.setup.areas.templateText")}</span>
        <ul className="flex flex-col divide-y divide-border">
          {preview.map((item) => (
            <AreaLine
              key={item.key}
              name={item.name}
              meta={meta({ channel: item.channel, projectId: item.projectId, projectName: item.projectId ? productNames.get(item.projectId) ?? null : null })}
              done={item.exists}
            />
          ))}
        </ul>
      </div>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={onApply} disabled={applying || pending.length === 0}>
          <Check aria-hidden="true" />
          {applying ? t("financeSettings.setup.areas.applying") : t("financeSettings.setup.areas.apply")}
        </Button>
        <Button asChild variant="outline">
          <Link to={settingsPath}>{t("financeSettings.setup.areas.manual")}</Link>
        </Button>
      </div>
    </>
  );
}

function sourceAction(source: BusinessSourceView): "connect" | "continue" | "fix" | "open" {
  if (source.displayStatus === "not_connected") return "connect";
  if (source.displayStatus === "setting_up") return "continue";
  if (source.displayStatus === "error") return "fix";
  return "open";
}

/**
 * Step 2, "Kaynakları bağla": each pull and device source with its status and the way into its flow, the sources that
 * need no connection, "Kaynak ekle", and the two connection flows (§11.4 #24: key entry and device setup).
 */
export function SetupSourcesStep({
  connections,
  ready,
  enabled,
  error,
  onAdd,
}: {
  connections: readonly BusinessSourceView[];
  ready: readonly BusinessSourceView[];
  enabled: boolean;
  error: string | null;
  onAdd: () => void;
}) {
  const { t } = useForkTranslation();
  const entriesPath = financeTabPath("entries");
  const meta = (source: BusinessSourceView) => {
    if (source.mode === "server_pull") {
      const time = source.schedule.kind === "server_daily" ? source.schedule.localTime : "07:00";
      return t("financeSettings.setup.sources.metaPull", { time });
    }
    if (source.mode === "device_push") {
      const time = source.schedule.kind === "device_daily" ? source.schedule.utcTime : BUSINESS_DEVICE_SCHEDULE_UTC;
      return source.device?.deviceName
        ? t("financeSettings.setup.sources.metaDeviceNamed", { time, device: source.device.deviceName })
        : t("financeSettings.setup.sources.metaDevice", { time });
    }
    return source.mode === "internal" ? t("financeSettings.setup.sources.metaInternal") : t("financeSettings.setup.sources.metaManual");
  };
  return (
    <>
      {connections.length === 0 ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-setup-no-source="">
          {t("financeSettings.setup.sources.none")}
        </p>
      ) : null}
      {connections.length + ready.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {connections.map((source) => {
            const flow = sourceFlowPath(source);
            const action = sourceAction(source);
            return (
              <li key={source.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-finance-setup-source={source.id}>
                <span className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
                  <span className="text-sm font-medium text-foreground">{source.name}</span>
                  <span className="text-xs leading-snug text-muted-foreground">{meta(source)}</span>
                </span>
                <SourceStatusPill status={source.displayStatus} />
                {flow ? (
                  <Button asChild size="sm" variant={action === "open" ? "outline" : "default"}>
                    <Link to={flow} aria-label={t(`financeSettings.setup.sources.actionLabel.${action}`, { name: source.name })}>
                      {t(`financeSettings.setup.sources.action.${action}`)}
                    </Link>
                  </Button>
                ) : null}
              </li>
            );
          })}
          {ready.map((source) => (
            <li key={source.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-finance-setup-source={source.id}>
              <span className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">{source.name}</span>
                <span className="text-xs leading-snug text-muted-foreground">{meta(source)}</span>
              </span>
              <FinancePill tone="ok">{t("financeSettings.setup.sources.ready")}</FinancePill>
              {entriesPath && source.service === "manual_expenses" ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={`${entriesPath}?new=expense`}>{t("financeSettings.setup.sources.addExpense")}</Link>
                </Button>
              ) : entriesPath && source.service === "manual_income" ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={`${entriesPath}?new=income`}>{t("financeSettings.setup.sources.addIncome")}</Link>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!enabled ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-setup-defaults="">
          {t("financeSettings.setup.sources.defaultsLater")}
        </p>
      ) : null}
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      <div>
        <Button type="button" variant="outline" onClick={onAdd}>
          <Plus aria-hidden="true" />
          {t("financeSettings.setup.sources.add")}
        </Button>
      </div>
      <ul className="flex flex-col gap-2 text-(length:--text-compact) leading-relaxed text-foreground">
        <li>{t("finance.sources.rules.apple")}</li>
        <li>{t("finance.sources.rules.noAgents")}</li>
        <li>
          <span className="font-medium">{t("finance.sources.howTo.keyTitle")}:</span> {t("finance.sources.howTo.keyText")}{" "}
          <span className="text-muted-foreground">{t("finance.sources.howTo.keyWay")}</span>
        </li>
        <li>
          <span className="font-medium">{t("finance.sources.howTo.deviceTitle")}:</span> {t("finance.sources.howTo.deviceText")}{" "}
          <span className="text-muted-foreground">{t("finance.sources.howTo.deviceWay")}</span>
        </li>
      </ul>
    </>
  );
}

/**
 * Step 3, "Bu ayın bütçesini gir": one amount per live area, the total, and one save. The owner's amounts are approved
 * at once with `PUT /budgets/areas/:id/months/:month` (§11.4 #28–29: no card for the owner's own budget).
 */
export function SetupBudgetStep({
  areas,
  texts,
  onText,
  problems,
  totalText,
  saving,
  savedTotal,
  error,
  monthName,
  onSave,
  onGoToAreas,
}: {
  areas: readonly BusinessArea[];
  texts: Readonly<Record<string, string>>;
  onText: (areaId: string, text: string) => void;
  problems: readonly string[];
  totalText: string;
  saving: boolean;
  savedTotal: string | null;
  error: string | null;
  monthName: string;
  onSave: () => void;
  onGoToAreas: () => void;
}) {
  const { t } = useForkTranslation();
  if (areas.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-(length:--text-compact) text-muted-foreground">{t("financeSettings.setup.budget.noAreas")}</span>
        <Button type="button" variant="outline" onClick={onGoToAreas}>
          {t("financeSettings.setup.budget.goToAreas")}
        </Button>
      </div>
    );
  }
  return (
    <>
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="flex items-center justify-between gap-3 bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground">
          <span>{t("financeSettings.setup.budget.area")}</span>
          <span>{t("financeSettings.setup.budget.amount", { month: monthName })}</span>
        </div>
        <ul className="flex flex-col divide-y divide-border">
          {areas.map((area) => {
            const invalid = problems.includes(area.id);
            return (
              <li key={area.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5" data-finance-setup-budget={area.key}>
                <span className="flex min-w-0 flex-1 basis-48 flex-col">
                  <span className="text-sm font-medium text-foreground">{area.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {area.projectId
                      ? t("financeSettings.setup.areas.meta", { channel: t(`financeSettings.channels.${area.channel}`), product: area.projectName ?? t("financeSettings.areas.productMissing") })
                      : areaMissesProduct(area)
                        ? t("financeHistory.areas.setupMeta", { channel: t(`financeSettings.channels.${area.channel}`) })
                        : t("financeSettings.setup.areas.metaShared")}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <span className="flex items-center gap-2">
                    <Input
                      inputMode="decimal"
                      autoComplete="off"
                      value={texts[area.id] ?? ""}
                      aria-label={t("financeSettings.setup.budget.fieldLabel", { name: area.name, month: monthName })}
                      aria-invalid={invalid ? true : undefined}
                      onChange={(event) => onText(area.id, event.target.value)}
                      className="w-32 text-right tabular-nums"
                    />
                    <span className="text-(length:--text-compact) text-muted-foreground">$</span>
                  </span>
                  {invalid ? <ErrorNote className="text-xs">{t("financeSettings.problems.amount")}</ErrorNote> : null}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-sm font-semibold text-foreground">
          <span>{t("financeSettings.setup.budget.total")}</span>
          <span className="tabular-nums" data-finance-setup-budget-total="">{totalText}</span>
        </div>
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeSettings.setup.budget.direct")}</p>
      {savedTotal !== null ? (
        <p role="status" className="text-sm text-foreground" data-finance-setup-budget-saved="">
          {t("financeSettings.setup.budget.saved", { total: savedTotal })}
        </p>
      ) : null}
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      <div>
        <Button type="button" onClick={onSave} disabled={saving}>
          {saving ? t("financeSettings.setup.budget.saving") : t("financeSettings.setup.budget.save")}
        </Button>
      </div>
    </>
  );
}

/**
 * Step 4, "Getiri hedefini seç": the measurement age and the profitable minimum, saved into the settings with
 * `targetConfirmed` (§11.4 #27), and how the verdict follows from them.
 */
export function SetupTargetStep({
  settings,
  days,
  ratioText,
  onDays,
  onRatio,
  invalid,
  saving,
  changed,
  error,
  onSave,
}: {
  settings: BusinessFinanceSettings;
  days: BusinessVerdictDays;
  ratioText: string;
  onDays: (days: BusinessVerdictDays) => void;
  onRatio: (text: string) => void;
  invalid: boolean;
  saving: boolean;
  changed: boolean;
  error: string | null;
  onSave: () => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const daysLabelId = useId();
  const ratioId = useId();
  const ratioNoteId = useId();
  const form = { ...financeSettingsForm(settings, fmt.locale), verdictDays: days, profitableMin: ratioText };
  const parsed = parseRatioInput(ratioText);
  const shownRatio = formatRatio(parsed.ok ? parsed.ratio : settings.verdictProfitableMin, { locale: fmt.locale });
  const confirmed = settings.targetConfirmedAt !== null;
  return (
    <>
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1.5">
          <span id={daysLabelId} className="text-(length:--text-compact) font-medium text-foreground">
            {t("financeSettings.setup.target.days")}
          </span>
          <FinanceChoiceChips<string>
            labelledBy={daysLabelId}
            variant="segmented"
            value={String(days)}
            onChange={(value) => onDays(Number(value) as BusinessVerdictDays)}
            options={BUSINESS_VERDICT_DAY_OPTIONS.map((option) => ({ value: String(option), label: t("financeSettings.target.dayOption", { days: option }) }))}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ratioId} className="text-(length:--text-compact) font-medium text-foreground">
            {t("financeSettings.setup.target.ratio")}
          </label>
          <span className="flex items-center gap-2">
            <Input
              id={ratioId}
              inputMode="decimal"
              autoComplete="off"
              value={ratioText}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={invalid ? ratioNoteId : undefined}
              onChange={(event) => onRatio(event.target.value)}
              className="w-24 tabular-nums"
            />
            <span className="text-(length:--text-compact) text-muted-foreground">$</span>
          </span>
        </div>
        <span className="text-xs text-muted-foreground">
          {t("financeSettings.setup.target.suggested", {
            days: FINANCE_TARGET_SUGGESTION.verdictDays,
            ratio: formatRatio(FINANCE_TARGET_SUGGESTION.profitableMin, { locale: fmt.locale }),
          })}
        </span>
      </div>
      {invalid ? <ErrorNote id={ratioNoteId} className="text-xs">{t("financeSettings.problems.ratio")}</ErrorNote> : null}
      <p className="text-sm text-foreground">{t("financeSettings.setup.target.line", { days, ratio: shownRatio })}</p>
      <div className="flex flex-col gap-2 rounded-lg border border-border px-4 py-3">
        <span className="text-(length:--text-compact) font-medium text-foreground">{t("financeSettings.setup.target.rulesTitle")}</span>
        <VerdictRules settings={settings} form={form} variant="compact" />
      </div>
      {confirmed && !changed ? (
        <p role="status" className="text-sm text-foreground" data-finance-setup-target-saved="">
          {t("financeSettings.setup.target.saved", { days: settings.verdictDays, ratio: formatRatio(settings.verdictProfitableMin, { locale: fmt.locale }) })}
        </p>
      ) : null}
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {!confirmed || changed ? (
        <div>
          <Button type="button" onClick={onSave} disabled={saving || invalid}>
            {saving ? t("financeSettings.setup.target.saving") : t("financeSettings.setup.target.save")}
          </Button>
        </div>
      ) : null}
    </>
  );
}
