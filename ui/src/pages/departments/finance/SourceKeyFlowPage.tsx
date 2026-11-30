import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronRight, Clock, Lock, SearchX } from "lucide-react";
import {
  BUSINESS_PULL_DEFAULT_LOCAL_TIME,
  addDays,
  businessDayStartUtc,
  isBusinessDay,
  localDay,
  type BusinessBackfillChoice,
  type BusinessDay,
  type BusinessSourceConnectBody,
  type BusinessSourceTestResult,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { Link, Navigate, useParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { ErrorNote, SideSection, ToneBox } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { FinanceRadioGroup } from "../../../components/departments/finance/FinanceRadioGroup";
import { FlowStep } from "../../../components/departments/finance/FlowStep";
import { SourceFlowTitle } from "../../../components/departments/finance/SourceFlowTitle";
import {
  financeErrorCode,
  financeErrorText,
  keyRefusalText,
  sourceCodeText,
} from "../../../components/departments/finance/finance-errors";
import { useFinanceFormat } from "../../../components/departments/finance/finance-format";
import {
  FINANCE_SOURCES_PATH,
  backfillChoiceRange,
  financeOffForOwner,
  initialKeyFlowStep,
  keyFlowRefreshes,
  keyFlowStepAfterRefusal,
  keyStepSecretId,
  keyTestHeld,
  keyTestStale,
  sourceFlowPath,
  type KeyFlowStep,
} from "../../../components/departments/finance/finance-model";
import { sourceWarnings } from "../../../components/departments/finance/source-text";
// Fork (finance) AppsFlyer (doc §8.9): its steps, its "Dene" result and the names of an answer of an unexpected shape.
import {
  APPSFLYER_BRINGS,
  APPSFLYER_KEY_STEPS,
  AppsflyerTestPass,
  ProviderShapeSeen,
} from "../../../components/departments/finance/AppsflyerKeyFlowParts";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

type KeyMode = "vault" | "fresh";

function stepState(step: number, current: KeyFlowStep): "done" | "current" | "waiting" {
  if (current === "done" || step < current) return "done";
  return step === current ? "current" : "waiting";
}

function NumberedList({ items }: { items: readonly string[] }) {
  return (
    <ol className="flex flex-col gap-2.5">
      {items.map((item, index) => (
        <li key={item} className="flex items-start gap-2.5">
          <span
            aria-hidden="true"
            className="flex size-5.5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground"
          >
            {index + 1}
          </span>
          <span className="text-sm leading-relaxed text-foreground">{item}</span>
        </li>
      ))}
    </ol>
  );
}

function CheckList({ items }: { items: readonly string[] }) {
  return (
    <ul className="flex flex-col">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2.5 border-t border-border py-2.5 first:border-t-0 first:pt-0">
          <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" style={{ color: "var(--status-task-icon-done)" }} />
          <span className="text-(length:--text-compact) leading-relaxed text-foreground">{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Page({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-6 p-6 md:p-8">{children}</div>;
}

function KeyFlowSteps({
  companyId,
  source,
  asOfDay,
  timeZone,
}: {
  companyId: string;
  source: BusinessSourceView;
  asOfDay: BusinessDay;
  timeZone: string;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const stepsId = useId();
  const keyLabelId = useId();
  const rangeLabelId = useId();
  const freshLabelId = useId();
  const freshHelpId = useId();
  const expiryId = useId();
  const [step, setStep] = useState<KeyFlowStep>(() => initialKeyFlowStep(source));
  const [savedMode, setSavedMode] = useState<KeyMode | null>(() =>
    source.secret?.origin === "selected" ? "vault" : source.secret?.origin === "created" ? "fresh" : null,
  );
  // The vault entry saved on this screen, named in step 2's summary (a reload has no name: the view carries none).
  const [savedSecretName, setSavedSecretName] = useState<string | null>(null);
  const [chosenMode, setChosenMode] = useState<KeyMode | null>(null);
  const [chosenSecretId, setChosenSecretId] = useState<string | null>(null);
  // The key value lives only in the password input until it is sent: never in state, the query cache or a log.
  const freshInput = useRef<HTMLInputElement>(null);
  const [hasFreshValue, setHasFreshValue] = useState(false);
  const [expiryDay, setExpiryDay] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [testResult, setTestResult] = useState<BusinessSourceTestResult | null>(null);
  // A passing "Dene" the server already holds for the saved key (`lastTestOkAt`): no need to test again after a reload.
  const [heldTestOk, setHeldTestOk] = useState(() => keyTestHeld(source));
  const [range, setRange] = useState<BusinessBackfillChoice>("6m");

  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });

  // Leaving the key step unmounts the key field, and the typed value with it.
  useEffect(() => {
    if (step !== 2) setHasFreshValue(false);
  }, [step]);

  const optionsQuery = useQuery({
    queryKey: queryKeys.businessFinance.secretOptions(companyId, source.id),
    queryFn: () => businessFinanceApi.secretOptions(companyId, source.id),
    enabled: step === 2,
  });
  const options = optionsQuery.data?.options ?? [];
  // Review 1a #4: nothing is preselected. A new key is the default; a vault entry is used only once the owner picks it
  // ("Kasada kayıtlı değeri kullan", then the entry), so "Dene" never reads a secret the owner did not choose.
  const mode: KeyMode = chosenMode ?? "fresh";
  const secretId = mode === "vault" ? keyStepSecretId(chosenSecretId, options) : null;
  const chosenSecretName = options.find((option) => option.secretId === secretId)?.name ?? null;

  const test = useMutation({
    mutationFn: () => businessFinanceApi.test(companyId, source.id),
    onMutate: () => setTestResult(null),
    onSuccess: (result) => setTestResult(result),
  });
  const activate = useMutation({
    mutationFn: () => businessFinanceApi.activate(companyId, source.id, { backfill: range }),
    onSuccess: async () => {
      setStep("done");
      await invalidate();
    },
    onError: (error) => {
      const back = keyFlowStepAfterRefusal(financeErrorCode(error));
      if (back === null) return;
      setTestResult(null);
      setHeldTestOk(false);
      if (back === 2) {
        // The designated key is gone, no longer active, unbound or shared: a key is chosen again, none preselected.
        setChosenMode(null);
        setChosenSecretId(null);
        setSaveError(null);
      }
      setStep(back);
    },
  });
  // A held pass counts only while the view still holds it for the key's current version (D7: a rotation on the vault
  // page, seen on a refresh, ends it at once).
  const heldNow = heldTestOk && keyTestHeld(source);
  const testPassed = testResult ? testResult.ok : heldNow;

  const today = localDay(new Date(), timeZone);
  const expiryInvalid = expiryDay !== "" && (!isBusinessDay(expiryDay) || expiryDay <= today);
  const canSave = !saving && !expiryInvalid && (mode === "fresh" ? hasFreshValue : Boolean(secretId));

  const save = async () => {
    if (!canSave) return;
    const expiresAt = expiryDay ? businessDayStartUtc(expiryDay, timeZone).toISOString() : null;
    let body: BusinessSourceConnectBody;
    if (mode === "fresh") {
      const input = freshInput.current;
      const value = input?.value.trim() ?? "";
      // Cleared at once: the value is sent and kept nowhere else.
      if (input) input.value = "";
      setHasFreshValue(false);
      if (!value) return;
      body = { credentials: { value }, expiresAt };
    } else {
      if (!secretId) return;
      body = { secretId, expiresAt };
    }
    setSaving(true);
    setSaveError(null);
    try {
      await businessFinanceApi.connect(companyId, source.id, body);
      setSavedMode(mode);
      setSavedSecretName(mode === "vault" ? chosenSecretName : null);
      setTestResult(null);
      // A new key clears the server's passing test (`last_test_ok_at = null`): it is tested again.
      setHeldTestOk(false);
      test.reset();
      activate.reset();
      setStep(3);
      void invalidate();
    } catch (error) {
      setSaveError(error);
    } finally {
      setSaving(false);
    }
  };

  const localTime = source.schedule.kind === "server_daily" ? source.schedule.localTime : BUSINESS_PULL_DEFAULT_LOCAL_TIME;
  // Labelled from yesterday's month, as the server fills them (review 1a #13: right on the 1st of a month too).
  const sixMonths = backfillChoiceRange("6m", asOfDay);
  const twelveMonths = backfillChoiceRange("12m", asOfDay);
  const oneMonth = backfillChoiceRange("month", asOfDay);
  // D7: the server keeps a passing "Dene" of an earlier key version (rotated on the vault page since): test again.
  const staleTest = !testResult && keyTestStale(source) && !test.isPending;
  const productName = source.projectName;
  // AppsFlyer (doc §8.9): an admin's token for Finance, UTC days, attribution counts that are not P&L.
  const appsflyer = source.service === "appsflyer";
  // "Geçmişi doldur" is reachable only after a passing "Dene" this screen holds, so a refusal for a missing test means
  // the stored pass no longer counts for the key's current version: the key changed after "Dene" (rotated on the vault
  // page, saved again elsewhere, or rotated while "Dene" read; round 4's tested-version rule).
  const notTestedAgain = activate.isError && financeErrorCode(activate.error) === "source_not_tested";
  // Activation refused the designated key itself (gone or no longer active, unbound, shared): the key step says why
  // until a key is saved again (a successful save resets the refusal).
  const keyRefused = activate.isError && keyFlowStepAfterRefusal(financeErrorCode(activate.error)) === 2;

  const s1 = stepState(1, step);
  const s2 = stepState(2, step);
  const s3 = stepState(3, step);
  const s4 = stepState(4, step);

  const vaultOptionDetails =
    options.length === 0 ? (
      <p className="text-(length:--text-compact) text-muted-foreground">{t("finance.key.s2.vaultNone")}</p>
    ) : (
      <>
        {secretId === null && options.some((option) => option.selectable) ? (
          <p data-finance-vault-pick="" className="text-(length:--text-compact) text-muted-foreground">
            {t("finance.key.s2.vaultPick")}
          </p>
        ) : null}
        <FinanceRadioGroup<string>
          label={t("finance.key.s2.vault")}
          value={secretId}
          onChange={(value) => setChosenSecretId(value)}
          options={options.map((option) => ({
            value: option.secretId,
            disabled: !option.selectable,
            label: (
              <span className="inline-flex min-w-0 items-center gap-2">
                <Lock aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="break-all font-mono text-(length:--text-compact)">{option.name}</span>
              </span>
            ),
            description: option.selectable
              ? t("finance.key.s2.vaultSaved", {
                  day: fmt.day(fmt.dayOf(option.lastRotatedAt ?? option.createdAt, timeZone) ?? asOfDay),
                })
              : option.reason
                ? t(`finance.key.s2.reasons.${option.reason}`)
                : null,
          }))}
        />
      </>
    );

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <h3 id={stepsId} className="sr-only">
          {t("finance.key.steps")}
        </h3>
        <ol aria-labelledby={stepsId} className="flex flex-col gap-3">
          <FlowStep
            stepKey="steps"
            number={1}
            title={t("finance.key.s1.title")}
            state={s1}
            open={step === 1}
            summary={s1 === "done" ? t(appsflyer ? "financeAttribution.key.s1.summary" : "finance.key.s1.summary") : null}
          >
            <NumberedList
              items={appsflyer
                ? APPSFLYER_KEY_STEPS.map((step) => t(`financeAttribution.key.s1.${step}`))
                : [
                  productName ? t("finance.key.s1.a1", { product: productName }) : t("finance.key.s1.a1Generic"),
                  t("finance.key.s1.a2"),
                  t("finance.key.s1.a3"),
                ]}
            />
          </FlowStep>

          <FlowStep
            stepKey="key"
            number={2}
            title={<span id={keyLabelId}>{t("finance.key.s2.title")}</span>}
            state={s2}
            open={step === 2}
            summary={
              s2 === "done"
                ? savedMode === "vault"
                  ? savedSecretName
                    ? t("finance.key.s2.summaryVaultNamed", { name: savedSecretName })
                    : t("finance.key.s2.summaryVault")
                  : t("finance.key.s2.summaryNew")
                : null
            }
          >
            <FinanceRadioGroup<KeyMode>
              labelledBy={keyLabelId}
              value={mode}
              onChange={(value) => {
                setChosenMode(value);
                setSaveError(null);
                // The key field unmounts with its option, and its value with it.
                if (value !== "fresh") setHasFreshValue(false);
              }}
              options={[
                {
                  value: "vault",
                  label: t("finance.key.s2.vault"),
                  details: vaultOptionDetails,
                },
                {
                  value: "fresh",
                  label: <span id={freshLabelId}>{t("finance.key.s2.fresh")}</span>,
                  details: (
                    <div className="flex flex-col gap-1.5">
                      <input
                        ref={freshInput}
                        type="password"
                        name="business-finance-key"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        data-1p-ignore=""
                        data-lpignore="true"
                        aria-labelledby={freshLabelId}
                        aria-describedby={freshHelpId}
                        placeholder={t("finance.key.s2.freshPlaceholder")}
                        onInput={(event) => {
                          // Typing keeps this choice even if vault entries load meanwhile.
                          if (chosenMode === null) setChosenMode("fresh");
                          setHasFreshValue(event.currentTarget.value.trim().length > 0);
                        }}
                        className="h-10 rounded-md border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                      />
                      <span id={freshHelpId} className="text-xs leading-relaxed text-muted-foreground">
                        {t("finance.key.s2.freshHelp")}
                      </span>
                    </div>
                  ),
                },
              ]}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <span className="text-(length:--text-compact) font-medium text-foreground">{t("finance.key.s2.timeZone")}</span>
                <span className="text-sm text-muted-foreground">
                  {appsflyer ? t("financeAttribution.key.s2.timeZoneValue") : t("finance.key.s2.timeZoneValue", { timeZone })}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor={expiryId} className="text-(length:--text-compact) font-medium text-foreground">
                  {t("finance.key.s2.expiry")}{" "}
                  <span className="font-normal text-muted-foreground">{t("finance.key.s2.expiryOptional")}</span>
                </label>
                <Input
                  id={expiryId}
                  type="date"
                  value={expiryDay}
                  min={addDays(today, 1)}
                  onChange={(event) => setExpiryDay(event.target.value)}
                  aria-invalid={expiryInvalid || undefined}
                />
                {expiryInvalid ? <ErrorNote className="text-xs">{t("finance.key.s2.expiryPast")}</ErrorNote> : null}
              </div>
            </div>
            {keyRefused ? (
              <div data-finance-key-refused="">
                <ErrorNote>{keyRefusalText(activate.error, t)}</ErrorNote>
              </div>
            ) : null}
            {optionsQuery.isError ? <ErrorNote>{financeErrorText(optionsQuery.error, t)}</ErrorNote> : null}
            {saveError ? <ErrorNote>{financeErrorText(saveError, t)}</ErrorNote> : null}
          </FlowStep>

          <FlowStep
            stepKey="test"
            number={3}
            title={t("finance.key.s3.title")}
            state={s3}
            open={step === 3}
            summary={s3 === "done" ? t("finance.key.s3.summary") : null}
          >
            {testResult?.ok && testResult.kind === "attribution" ? (
              <AppsflyerTestPass result={testResult} />
            ) : testResult?.ok ? (
              <ToneBox tone="ok" role="status" data-finance-test="ok" className="flex flex-col gap-2.5 px-3.5 py-3">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <Check aria-hidden="true" className="size-4 shrink-0" />
                  {t("finance.key.s3.okTitle")}
                </span>
                <div className="max-w-md overflow-hidden rounded-lg border border-border bg-background text-foreground">
                  <div className="bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                    {t("finance.key.s3.okDay", { day: fmt.day(testResult.day) })}
                  </div>
                  {(
                    [
                      ["gross", testResult.customersPaidCents],
                      ["proceeds", testResult.proceedsCents],
                      ["net", testResult.netCents],
                    ] as const
                  ).map(([key, cents]) => (
                    <div key={key} className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-sm">
                      <span>{t(`finance.key.s3.${key}`)}</span>
                      <span className="font-semibold tabular-nums">{fmt.money(cents)}</span>
                    </div>
                  ))}
                </div>
                <span className="text-(length:--text-compact) text-foreground">{t("finance.key.s3.okNote")}</span>
              </ToneBox>
            ) : (
              <div className="flex flex-col items-start gap-3">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {appsflyer ? t("financeAttribution.key.s3.intro") : t("finance.key.s3.intro")}
                </p>
                {!testResult && heldNow && source.lastTestOkAt ? (
                  <p role="status" data-finance-test="held" className="flex items-center gap-2 text-sm text-foreground">
                    <Check aria-hidden="true" className="size-4 shrink-0" style={{ color: "var(--status-task-icon-done)" }} />
                    {t("finance.key.s3.held", { when: fmt.when(source.lastTestOkAt, timeZone) })}
                  </p>
                ) : null}
                {testResult && !testResult.ok ? (
                  <ToneBox tone="danger" role="alert" data-finance-test="failed" className="flex flex-col gap-1 px-3.5 py-3">
                    <span className="text-sm font-semibold">{t("finance.key.s3.failTitle")}</span>
                    <span className="text-sm text-foreground">{sourceCodeText(testResult.code, testResult.message, t)}</span>
                    {testResult.seen ? <ProviderShapeSeen seen={testResult.seen} /> : null}
                  </ToneBox>
                ) : null}
                {staleTest && !notTestedAgain ? (
                  <p role="status" data-finance-test="stale" className="text-sm text-foreground">
                    {t("finance.key.s3.keyChanged")}
                  </p>
                ) : null}
                {test.isError ? <ErrorNote>{financeErrorText(test.error, t)}</ErrorNote> : null}
                {appsflyer ? <p className="text-xs text-muted-foreground">{t("financeAttribution.key.s3.once")}</p> : null}
                {notTestedAgain ? <ErrorNote>{t("finance.key.s3.keyChanged")}</ErrorNote> : null}
                <Button type="button" onClick={() => test.mutate()} disabled={test.isPending}>
                  {test.isPending ? t("finance.key.s3.running") : t("finance.key.s3.run")}
                </Button>
              </div>
            )}
          </FlowStep>

          <FlowStep
            stepKey="backfill"
            number={4}
            title={<span id={rangeLabelId}>{t("finance.key.s4.title")}</span>}
            state={s4}
            open={step === 4}
          >
            <FinanceRadioGroup<BusinessBackfillChoice>
              labelledBy={rangeLabelId}
              value={range}
              onChange={setRange}
              options={[
                {
                  value: "6m",
                  label: t("finance.key.s4.sixMonths", { range: fmt.monthRange(sixMonths.from, sixMonths.to) }),
                },
                {
                  value: "12m",
                  label: t("finance.key.s4.twelveMonths", { range: fmt.monthRange(twelveMonths.from, twelveMonths.to) }),
                },
                { value: "month", label: t("finance.key.s4.month", { month: fmt.month(oneMonth.to) }) },
              ]}
            />
            {activate.isError && !notTestedAgain && !keyRefused ? <ErrorNote>{financeErrorText(activate.error, t)}</ErrorNote> : null}
          </FlowStep>
        </ol>

        {step === "done" ? (
          <ConnectedPanel
            source={source}
            timeZone={timeZone}
            onChangeKey={() => {
              setChosenMode(null);
              setChosenSecretId(null);
              setSaveError(null);
              setStep(2);
            }}
          />
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <div>
            {step !== "done" ? (
              <Button
                type="button"
                variant="outline"
                disabled={step === 1}
                onClick={() => {
                  if (typeof step === "number" && step > 1) setStep((step - 1) as KeyFlowStep);
                }}
              >
                {t("finance.key.nav.back")}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {step === 1 ? (
              <Button type="button" onClick={() => setStep(2)}>
                {t("finance.key.nav.next")}
                <ChevronRight aria-hidden="true" />
              </Button>
            ) : step === 2 ? (
              <Button type="button" disabled={!canSave} onClick={() => void save()}>
                {saving ? t("finance.key.s2.saving") : t("finance.key.s2.save")}
              </Button>
            ) : step === 3 ? (
              <Button type="button" disabled={!testPassed} onClick={() => setStep(4)}>
                {t("finance.key.nav.next")}
                <ChevronRight aria-hidden="true" />
              </Button>
            ) : step === 4 ? (
              <Button type="button" disabled={activate.isPending} onClick={() => activate.mutate()}>
                {activate.isPending ? t("finance.key.s4.starting") : t("finance.key.s4.start")}
              </Button>
            ) : (
              <Button asChild>
                <Link to={FINANCE_SOURCES_PATH}>
                  {t("finance.common.backToSources")}
                  <ChevronRight aria-hidden="true" />
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>

      <aside aria-label={t("finance.key.side.bringsTitle")} className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
        <SideSection title={t("finance.key.side.bringsTitle")}>
          <ul className="flex flex-col">
            {(appsflyer
              ? APPSFLYER_BRINGS.map((key) => t(`financeAttribution.key.side.${key}`))
              : (["b1", "b2", "b3", "b4"] as const).map((key) => t(`finance.key.side.${key}`))
            ).map((text) => (
              <li key={text} className="flex items-start gap-2.5 border-t border-border py-2 text-(length:--text-compact) leading-relaxed text-foreground">
                <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground" />
                <span>{text}</span>
              </li>
            ))}
          </ul>
          <p className="flex items-start gap-2 border-t border-border pt-2.5 text-(length:--text-compact) leading-relaxed text-muted-foreground">
            <Clock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>{t(appsflyer ? "financeAttribution.key.side.schedule" : "finance.key.side.schedule", { time: localTime })}</span>
          </p>
          {appsflyer ? (
            <p className="border-t border-border pt-2.5 text-(length:--text-compact) leading-relaxed text-muted-foreground">
              {t("financeAttribution.key.side.roi")}
            </p>
          ) : null}
        </SideSection>
        <SideSection title={t("finance.key.side.whereTitle")}>
          <p className="text-sm leading-relaxed text-muted-foreground">
            <span className="font-semibold text-foreground">{t("finance.key.side.whereStrong")}</span>{" "}
            {t(appsflyer ? "financeAttribution.key.side.whereText" : "finance.key.side.whereText")}
          </p>
        </SideSection>
        <SideSection title={t("finance.key.side.rulesTitle")} muted>
          <CheckList
            items={[
              t("finance.key.side.r1"),
              t("finance.key.side.r2"),
              t("finance.key.side.r3"),
              t(appsflyer ? "financeAttribution.key.side.r4" : "finance.key.side.r4"),
            ]}
          />
        </SideSection>
      </aside>
    </div>
  );
}

/** After "Bağla ve doldurmaya başla": the live state, the history fill and a way to replace the key. */
function ConnectedPanel({ source, timeZone, onChangeKey }: { source: BusinessSourceView; timeZone: string; onChangeKey: () => void }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const localTime = source.schedule.kind === "server_daily" ? source.schedule.localTime : BUSINESS_PULL_DEFAULT_LOCAL_TIME;
  const backfill = source.backfill;
  const healthy = source.displayStatus === "connected" || source.displayStatus === "setting_up";
  // Review 1a #10: a source in Hata is never headed "Bağlı": the status and its code's text instead.
  const failed = source.displayStatus === "error";
  const notes = sourceWarnings(source, { t, fmt, timeZone, disconnected: false });
  const percent = backfill && backfill.totalDays > 0 ? Math.min(100, Math.round((backfill.doneDays / backfill.totalDays) * 100)) : 0;
  return (
    <div className="flex flex-col gap-3">
      <ToneBox
        tone={healthy ? "ok" : failed ? "danger" : "warn"}
        role="status"
        data-finance-connected={failed ? "error" : ""}
        className="flex flex-col gap-2.5 px-3.5 py-3"
      >
        <span className="flex items-center gap-2 text-sm font-semibold">
          {failed ? <AlertTriangle aria-hidden="true" className="size-4 shrink-0" /> : <Check aria-hidden="true" className="size-4 shrink-0" />}
          {failed ? t("finance.status.error") : t("finance.key.s4.connected", { time: localTime })}
        </span>
        {failed ? (
          <span className="text-sm text-foreground">{sourceCodeText(source.statusCode, source.message, t)}</span>
        ) : null}
        {backfill ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-background px-3 py-2.5">
            <span className="text-(length:--text-compact) text-foreground">
              {backfill.doneDays >= backfill.totalDays
                ? t("finance.key.s4.progressDone", { total: fmt.count(backfill.totalDays) })
                : t("finance.key.s4.progress", { done: fmt.count(backfill.doneDays), total: fmt.count(backfill.totalDays) })}
            </span>
            <div aria-hidden="true" className="h-1.5 rounded-full bg-muted">
              <div className="h-1.5 rounded-full bg-foreground" style={{ width: `${percent}%` }} />
            </div>
          </div>
        ) : (
          <span className="text-(length:--text-compact) text-foreground">{t("finance.key.s4.progressWaiting")}</span>
        )}
      </ToneBox>
      {notes.length > 0 ? (
        <ToneBox tone="warn" className="flex flex-col gap-1 px-3.5 py-2.5 text-(length:--text-compact)">
          {notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </ToneBox>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={onChangeKey}>
          {t("finance.key.done.changeKey")}
        </Button>
        <span className="text-(length:--text-compact) text-muted-foreground">{t("finance.key.done.changeKeyNote")}</span>
      </div>
    </div>
  );
}

function KeyFlow({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const { sourceId = "" } = useParams<{ sourceId: string }>();
  const sourcesQuery = useQuery({
    queryKey: queryKeys.businessFinance.sources(companyId, null),
    queryFn: () => businessFinanceApi.sources(companyId, null),
    // The history fill moves while the page is open and Finance is on; nothing is polled once it is done, while
    // Finance is off (no pull runs, decision 10) or once the page is left.
    refetchInterval: (query) =>
      keyFlowRefreshes(access, query.state.data?.sources.find((entry) => entry.id === sourceId)) ? 15_000 : false,
  });
  const data = sourcesQuery.data;
  const source = data?.sources.find((entry) => entry.id === sourceId) ?? null;
  const header = <FinanceHeader access={access} tab="sources" crumb={source?.name ?? null} />;

  if (sourcesQuery.isLoading && !data) {
    return (
      <Page>
        {header}
        <PageSkeleton variant="detail" />
      </Page>
    );
  }
  if (!data) {
    return (
      <Page>
        {header}
        <EmptyState
          icon={SearchX}
          title={t("finance.sources.loadError")}
          message={financeErrorText(sourcesQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void sourcesQuery.refetch()}
        />
      </Page>
    );
  }
  if (!source) {
    return (
      <Page>
        {header}
        <div role="status">
          <EmptyState icon={SearchX} title={t("finance.key.notFound.title")} message={t("finance.key.notFound.text")} />
        </div>
        <Button asChild variant="outline" className="self-start">
          <Link to={FINANCE_SOURCES_PATH}>{t("finance.common.backToSources")}</Link>
        </Button>
      </Page>
    );
  }
  if (source.mode === "device_push") return <Navigate to={sourceFlowPath(source) ?? FINANCE_SOURCES_PATH} replace />;
  if (source.mode !== "server_pull") return <Navigate to={FINANCE_SOURCES_PATH} replace />;

  return (
    <Page>
      {header}
      <SourceFlowTitle source={source} title={t("finance.key.title", { name: source.name })} flow={t("finance.flows.key")} />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("finance.off.key")} /> : null}
      <KeyFlowSteps key={source.id} companyId={companyId} source={source} asOfDay={data.asOfDay} timeZone={data.financeTimeZone} />
    </Page>
  );
}

/**
 * Fork (finance): Anahtar girişi, `/:prefix/finance/sources/:sourceId/connect` (doc §7.3, §11.1, draft
 * FinansKaynakAnahtar). Four steps: what to do in Adapty, the key (a new value by default, or a vault entry no one else
 * uses, only once the owner picks it), "Dene" and "Geçmişi doldur". The key field is a password input whose value is
 * sent once and kept nowhere. An activation that refuses the key itself sends the owner back to the key step with the
 * reason; while Finance is off, owners see the off notice and the history fill is not polled (decision 10, round 6).
 */
export function SourceKeyFlowPage() {
  return <FinanceRoute tab="sources">{(context) => <KeyFlow {...context} />}</FinanceRoute>;
}
