import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChartLine, Check, Clock, Lock } from "lucide-react";
import {
  businessMonthOfDay,
  compareDecimal,
  formatMonthName,
  localDay,
  type BusinessFinanceAccess,
  type BusinessFinanceSettings,
  type BusinessVerdictDays,
} from "@paperclipai/shared";
import { Link, useNavigate } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { AddSourceDialog } from "../../../components/departments/finance/AddSourceDialog";
import { ErrorNote } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader } from "../../../components/departments/finance/FinanceHeader";
import {
  SetupAreasStep,
  SetupBudgetStep,
  SetupSourcesStep,
  SetupStepShell,
  SetupTargetStep,
} from "../../../components/departments/finance/SetupSteps";
import { parseRatioInput } from "../../../components/departments/finance/budget-model";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { useFinanceFormat } from "../../../components/departments/finance/finance-format";
import {
  FINANCE_PATH,
  FINANCE_SETTINGS_PATH,
  financeHomePath,
  financeTabPath,
  financeToneIconColor,
  financeToneStyle,
  sourceFlowPath,
} from "../../../components/departments/finance/finance-model";
import {
  FINANCE_SETUP_STEPS,
  areaTemplatePreview,
  financeProducts,
  financeSetupDone,
  financeSetupProgress,
  financeSetupSourcesOptional,
  ratioInputText,
  setupBudgetPlan,
  setupBudgetText,
  setupSources,
  sortAreas,
  type FinanceSetupStep,
} from "../../../components/departments/finance/settings-model";
import { businessFinanceApi } from "../../../api/business-finance";
import { projectsApi } from "../../../api/projects";
import { useForkTranslation } from "../../../i18n";
import { forkHomeOr } from "../../../lib/fork-home";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "Kurulunca ne göreceksin": decorative sketches with no figures (the Getiri sketch waits for phase 2, §11.3). */
function SetupAside({ access, settings }: { access: BusinessFinanceAccess; settings: BusinessFinanceSettings }) {
  const { t } = useForkTranslation();
  const returns = access.features.returns === true;
  const pages = returns ? (["pnl", "budget", "returns"] as const) : (["pnl", "budget"] as const);
  const settingsPath = financeTabPath("settings") ?? FINANCE_SETTINGS_PATH;
  return (
    <aside aria-label={t("financeSettings.setup.aside.label")} className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4" data-finance-setup-preview="">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-foreground">{t("financeSettings.setup.aside.seeTitle")}</h2>
          <span className="text-(length:--text-compact) text-muted-foreground">{t("financeSettings.setup.aside.seeText", { count: pages.length })}</span>
        </div>
        {pages.map((page) => (
          <div key={page} className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5" data-finance-setup-page={page}>
            <div className="flex flex-col">
              <h3 className="text-sm font-medium text-foreground">{t(`financeSettings.setup.aside.pages.${page}.title`)}</h3>
              <span className="text-xs text-muted-foreground">{t(`financeSettings.setup.aside.pages.${page}.text`)}</span>
            </div>
            <div aria-hidden="true" className="flex flex-col gap-1.5">
              {[0.9, 0.6, 0.35].map((width) => (
                <span key={width} className="block h-2 rounded-full bg-muted">
                  <span className="block h-2 rounded-full bg-muted-foreground/30" style={{ width: `${width * 100}%` }} />
                </span>
              ))}
            </div>
          </div>
        ))}
      </section>
      <section className="flex flex-col gap-2 rounded-xl border border-border bg-card px-5 py-4" data-finance-setup-timeline="">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Clock aria-hidden="true" className="size-4 text-muted-foreground" />
          {t("financeSettings.setup.aside.timeTitle")}
        </h2>
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeSettings.setup.aside.timeText")}</p>
        <ol className="flex flex-col gap-2">
          <li className="flex flex-col">
            <span className="text-sm font-medium text-foreground">{t("financeSettings.setup.aside.today")}</span>
            <span className="text-xs text-muted-foreground">{t("financeSettings.setup.aside.todayText")}</span>
          </li>
          <li className="flex flex-col">
            <span className="text-sm font-medium text-foreground">{t("financeSettings.setup.aside.nextMorning")}</span>
            <span className="text-xs text-muted-foreground">{t("financeSettings.setup.aside.nextMorningText")}</span>
          </li>
          {returns ? (
            <li className="flex flex-col" data-finance-setup-verdict-day="">
              <span className="text-sm font-medium text-foreground">{t("financeSettings.setup.aside.verdict", { days: settings.verdictDays })}</span>
              <span className="text-xs text-muted-foreground">{t("financeSettings.setup.aside.verdictText")}</span>
            </li>
          ) : null}
        </ol>
      </section>
      <section className="flex flex-col gap-2 rounded-xl border border-border bg-card px-5 py-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Lock aria-hidden="true" className="size-4 text-muted-foreground" />
          {t("financeSettings.setup.aside.whoTitle")}
        </h2>
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
          {t(returns ? "financeSettings.setup.aside.whoTextReturns" : "financeSettings.setup.aside.whoText")}
        </p>
        <Link to={settingsPath} className="text-(length:--text-compact) font-medium text-foreground underline-offset-4 hover:underline">
          {t("financeSettings.setup.aside.whoLink")}
        </Link>
      </section>
    </aside>
  );
}

function stepTitle(step: FinanceSetupStep, t: Translate): string {
  return t(`financeSettings.setup.steps.${step}.title`);
}

function SetupContent({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const settingsQuery = useQuery({
    queryKey: queryKeys.businessFinance.settings(companyId),
    queryFn: () => businessFinanceApi.settings(companyId),
  });
  const areasQuery = useQuery({
    queryKey: queryKeys.businessFinance.areas(companyId, true),
    queryFn: () => businessFinanceApi.areas(companyId, { includeArchived: true }),
  });
  const sourcesQuery = useQuery({
    queryKey: queryKeys.businessFinance.sources(companyId, null),
    queryFn: () => businessFinanceApi.sources(companyId),
  });
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
  });

  const settings = settingsQuery.data ?? null;
  const [openStep, setOpenStep] = useState<FinanceSetupStep | null | undefined>(undefined);
  const [budgetTexts, setBudgetTexts] = useState<Record<string, string>>({});
  const [budgetTried, setBudgetTried] = useState(false);
  const [savedBudget, setSavedBudget] = useState<string | null>(null);
  const [applied, setApplied] = useState<number | null>(null);
  const [targetDays, setTargetDays] = useState<BusinessVerdictDays | null>(null);
  const [targetText, setTargetText] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);

  const areas = useMemo(() => sortAreas(areasQuery.data?.areas ?? []), [areasQuery.data]);
  const liveAreas = useMemo(() => areas.filter((area) => area.status !== "archived"), [areas]);
  const preview = useMemo(() => areaTemplatePreview(projectsQuery.data, areas), [areas, projectsQuery.data]);
  const productNames = useMemo(
    () => new Map(financeProducts(projectsQuery.data).map((product) => [product.id, product.name])),
    [projectsQuery.data],
  );
  const sources = sourcesQuery.data?.sources ?? [];
  const { connections, ready } = setupSources(sources);

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });

  const applyTemplate = useMutation({
    mutationFn: () => businessFinanceApi.applyAreaTemplate(companyId, { template: "app_company" }),
    onSuccess: async (result) => {
      setApplied(result.created.length);
      await refresh();
    },
  });
  const budgetTextsFull = useMemo(() => {
    const texts: Record<string, string> = {};
    for (const area of liveAreas) texts[area.id] = budgetTexts[area.id] ?? setupBudgetText(area, fmt.locale);
    return texts;
  }, [budgetTexts, fmt.locale, liveAreas]);
  const budgetPlan = setupBudgetPlan(liveAreas, budgetTextsFull, fmt.locale);
  const month = settings ? businessMonthOfDay(localDay(new Date(), settings.timeZone)) : null;
  const saveBudget = useMutation({
    mutationFn: async (input: { month: string; changes: Array<{ areaId: string; amountCents: string }> }) => {
      const failures: Array<{ areaId: string; error: unknown }> = [];
      for (const change of input.changes) {
        try {
          await businessFinanceApi.setAreaBudget(companyId, change.areaId, input.month, { amountCents: change.amountCents });
        } catch (error) {
          failures.push({ areaId: change.areaId, error });
        }
      }
      return failures;
    },
    onSuccess: async (failures) => {
      if (failures.length === 0) {
        setSavedBudget(fmt.money(budgetPlan.totalCents));
        setBudgetTexts({});
        setBudgetTried(false);
      }
      await refresh();
    },
  });
  const budgetFailures = saveBudget.data ?? [];
  const budgetError =
    budgetFailures.length > 0
      ? budgetFailures
          .map((failure) => `${liveAreas.find((area) => area.id === failure.areaId)?.name ?? ""}: ${financeErrorText(failure.error, t)}`)
          .join(" ")
      : saveBudget.isError
        ? financeErrorText(saveBudget.error, t)
        : budgetTried && budgetPlan.problems.length > 0
          ? t("financeSettings.setup.budget.fix")
          : budgetTried && budgetPlan.changes.length === 0 && savedBudget === null
            ? t("financeSettings.setup.budget.nothing")
            : null;

  const days = targetDays ?? settings?.verdictDays ?? 60;
  const ratioText = targetText ?? (settings ? ratioInputText(settings.verdictProfitableMin, fmt.locale) : "");
  const parsedRatio = parseRatioInput(ratioText);
  const targetChanged =
    settings !== null &&
    (days !== settings.verdictDays || !parsedRatio.ok || compareDecimal(parsedRatio.ratio, settings.verdictProfitableMin) !== 0);
  const saveTarget = useMutation({
    mutationFn: () => {
      if (!settings || !parsedRatio.ok) throw new Error("target not valid");
      return businessFinanceApi.updateSettings(companyId, {
        ...(days !== settings.verdictDays ? { verdictDays: days } : {}),
        ...(compareDecimal(parsedRatio.ratio, settings.verdictProfitableMin) !== 0 ? { verdictProfitableMin: parsedRatio.ratio } : {}),
        targetConfirmed: true,
      });
    },
    onSuccess: async (next) => {
      queryClient.setQueryData(queryKeys.businessFinance.settings(companyId), next);
      setTargetDays(null);
      setTargetText(null);
      await refresh();
    },
  });

  const enable = useMutation({
    mutationFn: () => businessFinanceApi.enable(companyId),
    onSuccess: async (next) => {
      queryClient.setQueryData(queryKeys.businessFinance.settings(companyId), next);
      await refresh();
    },
  });
  const disable = useMutation({
    mutationFn: () => businessFinanceApi.disable(companyId),
    onSuccess: async (next) => {
      setConfirmOff(false);
      queryClient.setQueryData(queryKeys.businessFinance.settings(companyId), next);
      await refresh();
    },
  });

  if (settingsQuery.isLoading && !settings) return <PageSkeleton variant="dashboard" />;
  if (!settings) {
    return (
      <EmptyState
        icon={ChartLine}
        title={t("financeSettings.setup.loadError")}
        message={financeErrorText(settingsQuery.error, t)}
        action={t("finance.common.retry")}
        hideActionIcon
        onAction={() => void settingsQuery.refetch()}
      />
    );
  }

  const done = financeSetupDone(settings.setup);
  const progress = financeSetupProgress(settings.setup);
  const current = progress.next;
  const open = openStep === undefined ? current : openStep;
  const enabled = settings.enabledAt !== null;
  const monthName = month ? formatMonthName(month, fmt.locale) : "";
  const homePath = financeHomePath(access) ?? FINANCE_PATH;
  const toggle = (step: FinanceSetupStep) => setOpenStep(open === step ? null : step);

  const summaries: Record<FinanceSetupStep, string> = {
    areas: done.areas
      ? t("financeSettings.setup.steps.areas.done", { count: liveAreas.length })
      : t("financeSettings.setup.steps.areas.summary"),
    sources: t("financeSettings.setup.steps.sources.summary", {
      connected: settings.setup.sourcesConnected,
      total: settings.setup.sourcesTotal,
    }),
    budget: done.budget ? t("financeSettings.setup.steps.budget.done", { month: monthName }) : t("financeSettings.setup.steps.budget.summary"),
    target: done.target
      ? t("financeSettings.setup.steps.target.done", { days: settings.verdictDays, ratio: ratioInputText(settings.verdictProfitableMin, fmt.locale) })
      : t("financeSettings.setup.steps.target.summary", { days: settings.verdictDays, ratio: ratioInputText(settings.verdictProfitableMin, fmt.locale) }),
  };

  const progressPercent = Math.round((progress.done / progress.total) * 100);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
        {enabled ? (
          <section aria-labelledby="finance-setup-started" className="flex items-start gap-3 rounded-xl border border-border bg-card px-5 py-4" data-finance-setup-state="started">
            <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0" style={{ color: financeToneIconColor("ok") }} />
            <div className="flex min-w-0 flex-col gap-1">
              <h2 id="finance-setup-started" className="text-base font-semibold text-foreground">
                {t("financeSettings.setup.started.title")}
              </h2>
              <p className="text-sm leading-relaxed text-foreground">
                {progress.next === null
                  ? t("financeSettings.setup.started.allDone")
                  : t("financeSettings.setup.started.some", { done: progress.done, total: progress.total })}
              </p>
            </div>
          </section>
        ) : (
          <section aria-labelledby="finance-setup-intro" className="flex flex-col gap-4 rounded-xl border border-border bg-card px-5 py-4" data-finance-setup-state="not-started">
            <div className="flex items-start gap-3">
              <ChartLine aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-muted-foreground" />
              <div className="flex min-w-0 flex-col gap-1">
                <h2 id="finance-setup-intro" className="text-base font-semibold text-foreground">
                  {t("financeSettings.setup.intro.title")}
                </h2>
                <p className="text-sm leading-relaxed text-foreground">
                  {t(access.features.returns === true ? "financeSettings.setup.intro.textReturns" : "financeSettings.setup.intro.text")}
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between gap-2 text-(length:--text-compact)">
                <span className="font-medium text-foreground">{t("financeSettings.setup.intro.progressLabel")}</span>
                <span className="text-muted-foreground">{t("financeSettings.setup.progress", { done: progress.done, total: progress.total })}</span>
              </span>
              <span
                role="progressbar"
                aria-label={t("financeSettings.setup.intro.progressLabel")}
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.done}
                aria-valuetext={t("financeSettings.setup.progress", { done: progress.done, total: progress.total })}
                className="block h-2 overflow-hidden rounded-full bg-muted"
              >
                <span className="status-fill block h-2 rounded-full" style={{ width: `${progressPercent}%`, ...financeToneStyle("ok") }} />
              </span>
              <span className="text-xs text-muted-foreground" data-finance-setup-next="">
                {current
                  ? t("financeSettings.setup.intro.next", { number: FINANCE_SETUP_STEPS.indexOf(current) + 1, title: stepTitle(current, t) })
                  : t("financeSettings.setup.intro.allDone")}
              </span>
            </div>
          </section>
        )}

        <SetupStepShell step="areas" number={1} title={stepTitle("areas", t)} summary={summaries.areas} done={done.areas} current={current === "areas"} open={open === "areas"} onToggle={() => toggle("areas")}>
          <SetupAreasStep
            liveAreas={liveAreas}
            preview={preview}
            productNames={productNames}
            applied={applied}
            applying={applyTemplate.isPending}
            error={
              applyTemplate.isError
                ? financeErrorText(applyTemplate.error, t)
                : areasQuery.isError
                  ? financeErrorText(areasQuery.error, t)
                  : projectsQuery.isError
                    ? t("financeSettings.areas.productsError", { reason: financeErrorText(projectsQuery.error, t) })
                    : null
            }
            onApply={() => {
              // The step stays open to say what was added, though the next step becomes the current one.
              setOpenStep("areas");
              applyTemplate.mutate();
            }}
          />
        </SetupStepShell>

        <SetupStepShell
          step="sources"
          number={2}
          title={stepTitle("sources", t)}
          summary={summaries.sources}
          done={done.sources}
          optional={financeSetupSourcesOptional(settings.setup)}
          current={current === "sources"}
          open={open === "sources"}
          onToggle={() => toggle("sources")}
        >
          <SetupSourcesStep
            connections={connections}
            ready={ready}
            enabled={enabled}
            error={sourcesQuery.isError ? financeErrorText(sourcesQuery.error, t) : null}
            onAdd={() => setAdding(true)}
          />
        </SetupStepShell>

        <SetupStepShell step="budget" number={3} title={stepTitle("budget", t)} summary={summaries.budget} done={done.budget} current={current === "budget"} open={open === "budget"} onToggle={() => toggle("budget")}>
          <SetupBudgetStep
            areas={liveAreas}
            texts={budgetTextsFull}
            onText={(areaId, text) => {
              setBudgetTexts((currentTexts) => ({ ...currentTexts, [areaId]: text }));
              setSavedBudget(null);
              if (saveBudget.isError || saveBudget.data) saveBudget.reset();
            }}
            problems={budgetTried ? budgetPlan.problems : []}
            totalText={fmt.money(budgetPlan.totalCents)}
            saving={saveBudget.isPending}
            savedTotal={savedBudget}
            error={budgetError}
            monthName={monthName}
            onSave={() => {
              setBudgetTried(true);
              if (!month || budgetPlan.problems.length > 0 || budgetPlan.changes.length === 0) return;
              setOpenStep("budget");
              saveBudget.mutate({ month, changes: budgetPlan.changes });
            }}
            onGoToAreas={() => setOpenStep("areas")}
          />
        </SetupStepShell>

        <SetupStepShell step="target" number={4} title={stepTitle("target", t)} summary={summaries.target} done={done.target} current={current === "target"} open={open === "target"} onToggle={() => toggle("target")}>
          <SetupTargetStep
            settings={settings}
            days={days}
            ratioText={ratioText}
            onDays={(value) => {
              setTargetDays(value);
              if (saveTarget.isError) saveTarget.reset();
            }}
            onRatio={(text) => {
              setTargetText(text);
              if (saveTarget.isError) saveTarget.reset();
            }}
            invalid={!parsedRatio.ok}
            saving={saveTarget.isPending}
            changed={targetChanged}
            error={saveTarget.isError ? financeErrorText(saveTarget.error, t) : null}
            onSave={() => {
              setOpenStep("target");
              saveTarget.mutate();
            }}
          />
        </SetupStepShell>

        {enabled ? (
          <div className="flex flex-col gap-3 border-t border-border pt-5" data-finance-setup-footer="started">
            {confirmOff ? (
              <div role="group" aria-label={t("financeSettings.setup.off.confirmTitle")} className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3" data-finance-setup-off-confirm="">
                <p className="text-sm leading-relaxed text-foreground">{t("financeSettings.setup.off.confirm")}</p>
                {disable.isError ? <ErrorNote>{financeErrorText(disable.error, t)}</ErrorNote> : null}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button type="button" variant="outline" onClick={() => setConfirmOff(false)} disabled={disable.isPending}>
                    {t("financeSettings.setup.off.keep")}
                  </Button>
                  <Button type="button" variant="destructive" onClick={() => disable.mutate()} disabled={disable.isPending}>
                    {disable.isPending ? t("financeSettings.setup.off.turningOff") : t("financeSettings.setup.off.turnOff")}
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirmOff(true)} disabled={confirmOff}>
                {t("financeSettings.setup.off.action")}
              </Button>
              <Button asChild>
                <Link to={homePath}>{t("financeSettings.setup.openFinance")}</Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5" data-finance-setup-footer="not-started">
            <Button asChild variant="outline">
              <Link to={forkHomeOr("/dashboard")}>{t("financeSettings.setup.later")}</Link>
            </Button>
            <div className="flex flex-wrap items-center justify-end gap-3">
              {enable.isError ? <ErrorNote>{financeErrorText(enable.error, t)}</ErrorNote> : null}
              <span className="text-(length:--text-compact) text-muted-foreground" data-finance-setup-hint="">
                {progress.next === null
                  ? t("financeSettings.setup.hintAll")
                  : t("financeSettings.setup.hint", { done: progress.done, total: progress.total })}
              </span>
              <Button type="button" onClick={() => enable.mutate()} disabled={enable.isPending}>
                {enable.isPending ? t("financeSettings.setup.starting") : t("financeSettings.setup.start")}
              </Button>
            </div>
          </div>
        )}
      </div>

      <SetupAside access={access} settings={settings} />

      <AddSourceDialog
        open={adding}
        onOpenChange={setAdding}
        companyId={companyId}
        sources={sources}
        initialService={null}
        onCreated={(source) => {
          setAdding(false);
          const flow = sourceFlowPath(source);
          if (flow) navigate(flow);
        }}
      />
    </div>
  );
}

function SetupPage(context: FinancePageContext) {
  const { t } = useForkTranslation();
  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <FinanceHeader access={context.access} tab="overview" crumb={t("financeSettings.setup.crumb")} />
      <SetupContent {...context} />
    </div>
  );
}

/**
 * Fork (finance, phase 1b): Finans › Kurulum (doc §11.1, draft FinansKurulum, resolutions §11.4 #2, #24 and #27–29).
 * Four steps, each doable before or after the start and none undone by a "Geri al": the `app_company` areas template,
 * the sources (with their own flows), this month's budget saved directly by the owner, and the return target saved into
 * the settings. "Kurulumu başlat" turns the module on (`POST /enable`); afterwards the page offers "Finans'ı aç" and
 * "Finans'ı kapat" (`POST /disable`, data stays). Owners only: it sits behind the owner-only Ayarlar tab's gate, and
 * works while the module is off. "Finans'ı kur" in the menu and the all-companies page open it.
 */
export function FinanceSetupPage() {
  return <FinanceRoute tab="settings">{(context) => <SetupPage {...context} />}</FinanceRoute>;
}
