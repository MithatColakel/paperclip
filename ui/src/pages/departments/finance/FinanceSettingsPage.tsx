import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Settings } from "lucide-react";
import type { BusinessFinanceSettings } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { AreasEditor } from "../../../components/departments/finance/AreasEditor";
import { ErrorNote } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { FxRatesEditor } from "../../../components/departments/finance/FxRatesEditor";
// Fork (finance, phase 2): Ayarlar's verdict counts.
import { VerdictCountsLine } from "../../../components/departments/finance/ReturnsSummary";
import {
  AlertsSection,
  CostsSection,
  KitSection,
  MoneySection,
  TargetSection,
  ViewersSection,
} from "../../../components/departments/finance/SettingsSections";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { useFinanceFormat } from "../../../components/departments/finance/finance-format";
import { FINANCE_SETUP_PAGE, financeOffForOwner, financeToneIconColor } from "../../../components/departments/finance/finance-model";
import {
  FINANCE_SETUP_STEPS,
  areaMarketingRoom,
  financeSettingsDirty,
  financeSettingsForm,
  financeSettingsUpdate,
  financeSetupProgress,
  financeVerdictRuleChanged,
  roomDeciderNames,
  type FinanceSettingsForm,
  type FinanceSettingsProblems,
} from "../../../components/departments/finance/settings-model";
import { agentsApi } from "../../../api/agents";
import { businessFinanceApi } from "../../../api/business-finance";
import { departmentsApi } from "../../../api/departments";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

/**
 * The settings form: one draft of every field `PUT /settings` takes, saved with one "Kaydet" (only the fields that
 * changed are sent). A refetch of the settings (another tab, a save elsewhere) replaces the form only while it holds no
 * unsaved change; the body is always the difference from the settings the form started from.
 */
function SettingsForm({ context, settings }: { context: FinancePageContext; settings: BusinessFinanceSettings }) {
  const { access, companyId } = context;
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const [baseline, setBaseline] = useState(settings);
  const [form, setForm] = useState<FinanceSettingsForm>(() => financeSettingsForm(settings, fmt.locale));
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    // A newer copy of the settings: followed unless the person is in the middle of a change (then once it is undone).
    if (settings === baseline || financeSettingsDirty(baseline, form, fmt.locale)) return;
    setBaseline(settings);
    setForm(financeSettingsForm(settings, fmt.locale));
  }, [baseline, fmt.locale, form, settings]);

  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
  });
  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
  });
  const deciderNames = roomDeciderNames(areaMarketingRoom(departmentsQuery.data, null));
  const readerNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const reader of settings.agentReaders) names.set(reader.id.toLowerCase(), reader.name);
    for (const agent of agentsQuery.data ?? []) names.set(agent.id.toLowerCase(), agent.name);
    return form.agentReaderIds.map((id) => names.get(id.toLowerCase())).filter((name): name is string => Boolean(name));
  }, [agentsQuery.data, form.agentReaderIds, settings.agentReaders]);

  const { body, problems } = financeSettingsUpdate(baseline, form, fmt.locale);
  const dirty = financeSettingsDirty(baseline, form, fmt.locale);
  const shownProblems: FinanceSettingsProblems = tried ? problems : {};

  const save = useMutation({
    mutationFn: () => businessFinanceApi.updateSettings(companyId, body),
    onSuccess: async (next) => {
      setBaseline(next);
      setForm(financeSettingsForm(next, fmt.locale));
      setTried(false);
      setSaved(true);
      queryClient.setQueryData(queryKeys.businessFinance.settings(companyId), next);
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
    },
  });

  const update = (patch: Partial<FinanceSettingsForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    setSaved(false);
    if (save.isError) save.reset();
  };
  const submit = () => {
    setTried(true);
    if (Object.keys(problems).length > 0) return;
    if (Object.keys(body).length === 0) return;
    save.mutate();
  };
  const cancel = () => {
    setForm(financeSettingsForm(baseline, fmt.locale));
    setTried(false);
    setSaved(false);
    save.reset();
  };
  const hasProblems = tried && Object.keys(problems).length > 0;

  return (
    <form
      className="flex flex-col gap-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <TargetSection
          settings={baseline}
          form={form}
          update={update}
          problems={shownProblems}
          footer={
            // Fork (finance, phase 2): this month's verdict counts under the saved rule, once returns ship (§11.3).
            access.features.returns ? <VerdictCountsLine companyId={companyId} ruleChanged={financeVerdictRuleChanged(body)} /> : null
          }
          // Fork (finance) plan 2026-12-04 Faz 3: the 1-year target and the keep and stop thresholds, with Getiri.
          forecast={access.features.returns === true}
        />
        <CostsSection settings={baseline} form={form} update={update} />
      </div>
      <ViewersSection
        companyId={companyId}
        settings={baseline}
        form={form}
        update={update}
        features={access.features}
        deciderNames={deciderNames}
        readerNames={readerNames}
      />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <MoneySection form={form} update={update} problems={shownProblems} />
        <AlertsSection form={form} update={update} problems={shownProblems} features={access.features} />
      </div>
      <KitSection form={form} update={update} problems={shownProblems} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5" data-finance-settings-footer="">
        <Button type="button" variant="outline" onClick={cancel} disabled={!dirty || save.isPending}>
          {t("financeSettings.footer.cancel")}
        </Button>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {hasProblems ? <ErrorNote>{t("financeSettings.footer.problems")}</ErrorNote> : null}
          {save.isError ? <ErrorNote>{financeErrorText(save.error, t)}</ErrorNote> : null}
          <output className="inline-flex items-center gap-1.5 text-sm font-medium" data-finance-settings-status="">
            {saved && !dirty ? (
              <>
                <Check aria-hidden="true" className="size-4" style={{ color: financeToneIconColor("ok") }} />
                {t("financeSettings.footer.saved")}
              </>
            ) : dirty && !hasProblems && !save.isError ? (
              <span className="text-muted-foreground">{t("financeSettings.footer.dirty")}</span>
            ) : null}
          </output>
          <Button type="submit" disabled={!dirty || save.isPending}>
            {save.isPending ? t("financeSettings.footer.saving") : t("financeSettings.footer.save")}
          </Button>
        </div>
      </div>
    </form>
  );
}

/**
 * Decision 10 of the phase-1b integration: while a Kurulum step is still open (`settings.setup`), Ayarlar links to
 * Kurulum, which has no menu entry once the module is on ("Finans'ı kur" shows only while it is off).
 */
function SetupReminder({ setup }: { setup: BusinessFinanceSettings["setup"] }) {
  const { t } = useForkTranslation();
  const progress = financeSetupProgress(setup);
  if (!progress.next || !FINANCE_SETUP_PAGE) return null;
  return (
    <section
      role="note"
      data-finance-setup-reminder={progress.next}
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-5 py-3.5"
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-semibold text-foreground">
          {t("financeSettings.setupReminder.title", { done: progress.done, total: progress.total })}
        </span>
        <span className="text-(length:--text-compact) text-muted-foreground">
          {t("financeSettings.setupReminder.text", {
            number: FINANCE_SETUP_STEPS.indexOf(progress.next) + 1,
            title: t(`financeSettings.setup.steps.${progress.next}.title`),
          })}
        </span>
      </span>
      <Button asChild variant="outline" size="sm">
        <Link to={FINANCE_SETUP_PAGE}>{t("financeSettings.setupReminder.action")}</Link>
      </Button>
    </section>
  );
}

function SettingsContent(context: FinancePageContext) {
  const { access, companyId } = context;
  const { t } = useForkTranslation();
  const settingsQuery = useQuery({
    queryKey: queryKeys.businessFinance.settings(companyId),
    queryFn: () => businessFinanceApi.settings(companyId),
  });
  const settings = settingsQuery.data ?? null;
  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <FinanceHeader access={access} tab="settings" />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeSettings.off")} /> : null}
      {settingsQuery.isLoading && !settings ? (
        <PageSkeleton variant="dashboard" />
      ) : !settings ? (
        <EmptyState
          icon={Settings}
          title={t("financeSettings.loadError")}
          message={financeErrorText(settingsQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void settingsQuery.refetch()}
        />
      ) : (
        <>
          <SetupReminder setup={settings.setup} />
          <AreasEditor companyId={companyId} settings={settings} />
          <SettingsForm context={context} settings={settings} />
          <FxRatesEditor companyId={companyId} financeTimeZone={settings.timeZone} />
        </>
      )}
    </div>
  );
}

/**
 * Fork (finance, phase 1b): Finans › Ayarlar (doc §11.1, draft FinansAyarlar, resolutions §11.4 #9, #10 and #48). The
 * areas (their own writes), the return target and its verdict rule, the costs that count in the P&L (only salaries and
 * the other fixed costs switch), who sees what with the authorized agents, the currency (USD, read-only), the finance
 * time zone and the income basis, the warnings, the expected device kit and the exchange rates (their own save).
 * Owners only (the server refuses everyone else); it works while the module is off. Once returns ship (phase 2, §11.3)
 * the return target shows the month's verdict counts with "Getiri'de gör" and the warnings the stop-card switch.
 */
export function FinanceSettingsPage() {
  return <FinanceRoute tab="settings">{(context) => <SettingsContent {...context} />}</FinanceRoute>;
}
