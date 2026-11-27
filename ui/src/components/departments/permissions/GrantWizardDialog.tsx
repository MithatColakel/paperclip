import { useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, Loader2, ShieldCheck, XCircle } from "lucide-react";
import {
  AGENT_INTEGRATION_EXPIRING_DAYS,
  AGENT_INTEGRATION_LIMITS_MAX,
  isKeylessAgentIntegration,
  type AgentIntegrationCatalogEntry,
  type AgentIntegrationState,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { agentIntegrationsApi } from "../../../api/agentIntegrations";
import { useForkTranslation } from "../../../i18n";
import { CredentialField } from "./CredentialField";
import { formatWhen } from "./format";
import {
  LAST_STEP_INDEX,
  WIZARD_STEPS,
  buildGrantRequest,
  canAdvance,
  checkCredentials,
  checkLimits,
  checkOutcomeKeys,
  finalStepKeys,
  holdWhileBusy,
  initialLimitsDraft,
  moveLimitRow,
  normalizeLimitItems,
  withoutSecretValues,
  type LimitsDraft,
} from "./grant-wizard";
import {
  describeIntegrationError,
  detailText,
  localizedText,
  permissionLanguage,
  serverDetail,
  statusColorStyle,
  type PermissionDetail,
  type PermissionMessage,
} from "./integration-status";
import { IntegrationTile } from "./IntegrationVisuals";
import { LimitListEditor, type LimitRow } from "./LimitListEditor";

interface GrantWizardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentId: string;
  agentName: string;
  /** The system to grant; its catalog fields drive the four steps. */
  integration: AgentIntegrationState | null;
  /** Called with the server's new state after the grant and after each test. */
  onStateChange: (state: AgentIntegrationState) => void;
  /** Where the focus goes when the dialog closes (the opener may be gone by then). */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * "Yetki ver": a four-step wizard (Talimat → Anahtar → Sınırlar → Dene). The
 * dialog body unmounts on close, so pasted values never outlive it; secret
 * values are also dropped from the form as soon as the request is built.
 */
export function GrantWizardDialog({
  open,
  onOpenChange,
  agentId,
  agentName,
  integration,
  onStateChange,
  onCloseAutoFocus,
}: GrantWizardDialogProps) {
  return (
    <Dialog open={open && integration !== null} onOpenChange={onOpenChange}>
      {integration ? (
        <GrantWizardBody
          key={integration.key}
          agentId={agentId}
          agentName={agentName}
          integration={integration}
          onStateChange={onStateChange}
          onClose={() => onOpenChange(false)}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
    </Dialog>
  );
}

type Phase = "idle" | "saving" | "testing" | "done";

interface TestOutcome {
  ok: boolean;
  /** The check's words, by the server's code in the person's language. */
  message: PermissionDetail | null;
  at: string | null;
}

function toRows(items: string[], nextId: () => number): LimitRow[] {
  return items.map((text) => ({ id: nextId(), text }));
}

function GrantWizardBody({
  agentId,
  agentName,
  integration,
  onStateChange,
  onClose,
  onCloseAutoFocus,
}: {
  agentId: string;
  agentName: string;
  integration: AgentIntegrationState;
  onStateChange: (state: AgentIntegrationState) => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t, i18n } = useForkTranslation();
  const language = permissionLanguage(i18n.language);
  const keyless = isKeylessAgentIntegration(integration);
  const hasTest = integration.test !== "none";
  // A company-defined system is checked without calling it: are its variables in place?
  const bindingCheck = integration.test === "env_binding";
  const outcomeKeys = checkOutcomeKeys(integration.test);
  const idPrefix = `grant-${integration.key}`;
  const purpose = localizedText(integration.purpose, language);
  const steps = integration.instructions[language].length > 0
    ? integration.instructions[language]
    : integration.instructions[language === "tr" ? "en" : "tr"];
  const recommendedAllowed = integration.recommendedLimits.allowed.map((item) => localizedText(item, language)).filter(Boolean);
  const recommendedDecision = integration.recommendedLimits.needsDecision.map((item) => localizedText(item, language)).filter(Boolean);

  const rowId = useRef(0);
  const nextId = () => {
    rowId.current += 1;
    return rowId.current;
  };
  const [initialLimits] = useState(() => initialLimitsDraft(integration, language));
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [allowedRows, setAllowedRows] = useState<LimitRow[]>(() => toRows(initialLimits.allowed, nextId));
  const [decisionRows, setDecisionRows] = useState<LimitRow[]>(() => toRows(initialLimits.needsDecision, nextId));
  const [note, setNote] = useState("");
  const [movedRowId, setMovedRowId] = useState<number | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [saveError, setSaveError] = useState<PermissionMessage | null>(null);
  const [secretsCleared, setSecretsCleared] = useState(false);
  const [saved, setSaved] = useState(false);
  const [grantId, setGrantId] = useState<string | null>(null);
  const [testOutcome, setTestOutcome] = useState<TestOutcome | null>(null);
  const [testError, setTestError] = useState<PermissionMessage | null>(null);

  const limits: LimitsDraft = useMemo(
    () => ({ allowed: allowedRows.map((row) => row.text), needsDecision: decisionRows.map((row) => row.text), note }),
    [allowedRows, decisionRows, note],
  );
  const credentialCheck = checkCredentials(integration, values, "grant");
  const limitsCheck = checkLimits(limits);
  const busy = phase === "saving" || phase === "testing";
  const today = (time: string) => t("permissions.time.today", { time });

  function goNext() {
    if (!canAdvance(step, { entry: integration, values, limits })) {
      setShowIssues(true);
      return;
    }
    setShowIssues(false);
    setStep((current) => Math.min(LAST_STEP_INDEX, current + 1));
  }

  function goBack() {
    setShowIssues(false);
    setStep((current) => Math.max(0, current - 1));
  }

  async function runTest(id: string) {
    setPhase("testing");
    setTestError(null);
    try {
      const tested = await agentIntegrationsApi.test(id);
      onStateChange(tested);
      setTestOutcome({
        ok: tested.grant?.lastCheckOk === true,
        message: serverDetail(tested.grant?.lastCheckCode, tested.grant?.lastCheckParams, tested.grant?.lastCheckMessage),
        at: tested.grant?.lastCheckedAt ?? null,
      });
    } catch (error) {
      setTestError(describeIntegrationError(error));
    } finally {
      setPhase("done");
    }
  }

  async function submit() {
    if (busy || saved) return;
    if (!credentialCheck.valid) {
      setStep(1);
      setShowIssues(true);
      return;
    }
    if (!limitsCheck.valid) {
      setStep(2);
      setShowIssues(true);
      return;
    }
    const body = buildGrantRequest(integration, values, limits);
    // Key values never stay in the form after a submit, whatever the outcome.
    setValues(withoutSecretValues(integration, values));
    setSaveError(null);
    setPhase("saving");
    let state: AgentIntegrationState;
    try {
      state = await agentIntegrationsApi.grant(agentId, integration.key, body);
    } catch (error) {
      setPhase("idle");
      setSaveError(describeIntegrationError(error));
      if (!keyless) setSecretsCleared(true);
      return;
    }
    setValues({});
    setSecretsCleared(false);
    setSaved(true);
    onStateChange(state);
    const id = state.grant?.id ?? null;
    setGrantId(id);
    if (!hasTest || !id) {
      setPhase("done");
      return;
    }
    await runTest(id);
  }

  const stepKey = WIZARD_STEPS[step];
  const tileStatus = !saved ? "not_connected" : testOutcome && !testOutcome.ok ? "error" : "connected";
  const allowedCount = normalizeLimitItems(limits.allowed).length;
  const decisionCount = normalizeLimitItems(limits.needsDecision).length;

  function moveRow(fromList: "allowed" | "decision", rowId: number) {
    setMovedRowId(rowId);
    if (fromList === "allowed") {
      const moved = moveLimitRow(allowedRows, decisionRows, rowId);
      setAllowedRows(moved.from);
      setDecisionRows(moved.to);
    } else {
      const moved = moveLimitRow(decisionRows, allowedRows, rowId);
      setDecisionRows(moved.from);
      setAllowedRows(moved.to);
    }
  }

  const allowedLabel = t("permissions.wizard.limits.allowed");
  const decisionLabel = t("permissions.wizard.limits.needsDecision");

  return (
    <DialogContent
      className="flex max-h-(--sz-calc-18) flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      showCloseButton={!busy}
      onEscapeKeyDown={holdWhileBusy(busy)}
      onInteractOutside={holdWhileBusy(busy)}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div className="flex flex-col gap-4 border-b border-border px-5 pt-5 pb-4 sm:px-6">
        <div className="flex items-start gap-3 pr-8">
          <IntegrationTile integrationKey={integration.key} status={tileStatus} />
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle className="text-lg leading-snug">
              {t("permissions.wizard.title", { name: integration.name })}
            </DialogTitle>
            <DialogDescription>{t("permissions.wizard.subtitle", { agent: agentName })}</DialogDescription>
          </div>
        </div>
        <WizardStepper current={step} allDone={phase === "done" && saved} test={integration.test} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
        {stepKey === "instructions" ? (
          <section className="flex flex-col gap-4" aria-labelledby={`${idPrefix}-step-title`}>
            <h3 id={`${idPrefix}-step-title`} className="text-base font-semibold text-foreground">
              {keyless
                ? t("permissions.wizard.instructions.titleKeyless")
                : t("permissions.wizard.instructions.title", { name: integration.name })}
            </h3>
            {purpose ? (
              <p className="text-sm text-muted-foreground">
                {t("permissions.wizard.instructions.purpose", { purpose })}
              </p>
            ) : null}
            {steps.length > 0 ? (
              <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-relaxed text-foreground">
                {steps.map((line, index) => (
                  <li key={index} className="pl-1">
                    {line}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">{t("permissions.wizard.instructions.noSteps")}</p>
            )}
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 p-4">
              <h4 className="text-sm font-semibold text-foreground">{t("permissions.wizard.instructions.recommended")}</h4>
              {recommendedAllowed.length === 0 && recommendedDecision.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("permissions.card.noRecommended")}</p>
              ) : null}
              {recommendedAllowed.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <h5 className="text-xs font-medium text-muted-foreground">{t("permissions.wizard.instructions.recommendedAllowed")}</h5>
                  <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-foreground">
                    {recommendedAllowed.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {recommendedDecision.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <h5 className="text-xs font-medium text-muted-foreground">{t("permissions.wizard.instructions.recommendedDecision")}</h5>
                  <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-foreground">
                    {recommendedDecision.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">{t("permissions.wizard.instructions.recommendedHint")}</p>
            </div>
            <p className="text-sm text-muted-foreground">
              {integration.renewDays
                ? t("permissions.wizard.instructions.renewal", {
                    count: integration.renewDays,
                    days: AGENT_INTEGRATION_EXPIRING_DAYS,
                  })
                : t("permissions.wizard.instructions.noRenewal")}
            </p>
          </section>
        ) : null}

        {stepKey === "key" ? (
          <section className="flex flex-col gap-4" aria-labelledby={`${idPrefix}-step-title`}>
            <h3 id={`${idPrefix}-step-title`} className="text-base font-semibold text-foreground">
              {keyless ? t("permissions.wizard.key.titleKeyless") : t("permissions.wizard.key.title")}
            </h3>
            {keyless ? (
              <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/40 p-4 text-sm leading-relaxed">
                <p className="font-medium text-foreground">{t(`permissions.keyType.${integration.keyType}`)}</p>
                <p className="text-muted-foreground">{t("permissions.wizard.key.keylessText")}</p>
              </div>
            ) : (
              <>
                {secretsCleared && !credentialCheck.valid ? (
                  <p role="status" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    {t("permissions.wizard.key.secretsCleared")}
                  </p>
                ) : null}
                <div className="flex flex-col gap-4">
                  {integration.envVars.map((envVar) => (
                    <CredentialField
                      key={envVar.name}
                      envVar={envVar}
                      language={language}
                      idPrefix={idPrefix}
                      value={values[envVar.name] ?? ""}
                      issue={credentialCheck.issues[envVar.name] ?? null}
                      showIssue={showIssues}
                      optional={!envVar.required}
                      optionalHint={t("permissions.field.optional")}
                      disabled={busy}
                      onChange={(next) => setValues((current) => ({ ...current, [envVar.name]: next }))}
                    />
                  ))}
                </div>
                <ul
                  aria-label={t("permissions.wizard.key.safetyLabel")}
                  className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground"
                >
                  {(["encrypted", "shownOnce", "notLogged", "onlyThisAgent"] as const).map((item) => (
                    <li key={item} className="inline-flex items-center gap-1.5">
                      <ShieldCheck aria-hidden="true" className="size-3.5" />
                      {t(`permissions.wizard.key.safety.${item}`)}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ) : null}

        {stepKey === "limits" ? (
          <section className="flex flex-col gap-4" aria-labelledby={`${idPrefix}-step-title`}>
            <div className="flex flex-col gap-1">
              <h3 id={`${idPrefix}-step-title`} className="text-base font-semibold text-foreground">
                {t("permissions.wizard.limits.title")}
              </h3>
              <p className="text-sm text-muted-foreground">{t("permissions.wizard.limits.intro")}</p>
            </div>
            <div className="grid gap-5 md:grid-cols-2">
              <LimitListEditor
                idPrefix={`${idPrefix}-allowed`}
                label={allowedLabel}
                rows={allowedRows}
                onChange={setAllowedRows}
                nextId={nextId}
                issue={limitsCheck.allowed}
                showIssue={showIssues}
                disabled={busy}
                moveTargetLabel={decisionLabel}
                onMoveRow={(rowId) => moveRow("allowed", rowId)}
                arrivedRowId={movedRowId}
              />
              <LimitListEditor
                idPrefix={`${idPrefix}-decision`}
                label={decisionLabel}
                rows={decisionRows}
                onChange={setDecisionRows}
                nextId={nextId}
                issue={limitsCheck.needsDecision}
                showIssue={showIssues}
                disabled={busy}
                moveTargetLabel={allowedLabel}
                onMoveRow={(rowId) => moveRow("decision", rowId)}
                arrivedRowId={movedRowId}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-note`}>{t("permissions.wizard.limits.note")}</Label>
              <Textarea
                id={`${idPrefix}-note`}
                rows={2}
                value={note}
                disabled={busy}
                aria-invalid={showIssues && limitsCheck.note ? true : undefined}
                onChange={(event) => setNote(event.target.value)}
              />
              {showIssues && limitsCheck.note ? (
                <p className="text-xs text-destructive">
                  {t("permissions.wizard.limits.noteTooLong", { max: AGENT_INTEGRATION_LIMITS_MAX.noteLength })}
                </p>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">{t("permissions.wizard.limits.hint")}</p>
          </section>
        ) : null}

        {stepKey === "test" ? (
          <section className="flex flex-col gap-4" aria-labelledby={`${idPrefix}-step-title`}>
            <h3 id={`${idPrefix}-step-title`} className="text-base font-semibold text-foreground">
              {bindingCheck
                ? t("permissions.wizard.test.titleCheck")
                : hasTest
                  ? t("permissions.wizard.test.title")
                  : t("permissions.wizard.test.titleNoTest")}
            </h3>

            {!saved ? (
              <>
                <dl
                  aria-label={t("permissions.wizard.test.summaryLabel")}
                  className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-xl border border-border p-4 text-sm sm:grid-cols-3 sm:gap-y-3"
                >
                  <dt className="text-muted-foreground">{t("permissions.wizard.test.system")}</dt>
                  <dd className="mb-2 text-foreground sm:col-span-2 sm:mb-0">{integration.name}</dd>
                  <dt className="text-muted-foreground">{t("permissions.wizard.test.stored")}</dt>
                  <dd className="mb-2 flex flex-col gap-0.5 text-foreground sm:col-span-2 sm:mb-0">
                    {keyless ? (
                      <span>{t("permissions.wizard.test.nothingStored")}</span>
                    ) : (
                      integration.envVars.map((envVar) => (
                        <span key={envVar.name} className="font-mono text-xs">
                          {!envVar.required && !(values[envVar.name] ?? "").trim()
                            ? t("permissions.wizard.test.storedSkipped", { name: envVar.name })
                            : envVar.secret
                              ? t("permissions.wizard.test.storedSecret", { name: envVar.name })
                              : t("permissions.wizard.test.storedPlain", { name: envVar.name })}
                        </span>
                      ))
                    )}
                  </dd>
                  <dt className="text-muted-foreground">{t("permissions.wizard.test.limits")}</dt>
                  <dd className="mb-2 text-foreground sm:col-span-2 sm:mb-0">
                    {t("permissions.wizard.test.limitsCount", { allowed: allowedCount, decision: decisionCount })}
                  </dd>
                  <dt className="text-muted-foreground">{t("permissions.wizard.test.renewal")}</dt>
                  <dd className="text-foreground sm:col-span-2">
                    {integration.renewDays
                      ? t("permissions.card.renewEvery", { count: integration.renewDays })
                      : t("permissions.card.noExpiry")}
                  </dd>
                </dl>
                <p className="text-sm text-muted-foreground">
                  {bindingCheck
                    ? t("permissions.wizard.test.willCheckBindings")
                    : hasTest
                      ? t("permissions.wizard.test.willTest")
                      : t("permissions.wizard.test.noTest")}
                </p>
                {phase === "saving" ? (
                  <p role="status" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                    {t("permissions.wizard.test.saving")}
                  </p>
                ) : null}
                {saveError ? (
                  <div role="alert" className="flex flex-col gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    <p className="font-medium">{t("permissions.wizard.test.saveFailed")}</p>
                    <p>{t(`permissions.${saveError.key}`, saveError.values)}</p>
                    {!keyless ? (
                      <Button
                        type="button"
                        variant="link"
                        className="h-auto self-start p-0 text-destructive"
                        onClick={() => {
                          setShowIssues(true);
                          setStep(1);
                        }}
                      >
                        {t("permissions.wizard.test.backToKey")}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div
                  role="status"
                  className="status-chip flex flex-col gap-1 rounded-xl border px-4 py-3 text-sm"
                  style={statusColorStyle("connected")}
                >
                  <p className="inline-flex items-center gap-2 font-semibold">
                    <CheckCircle2 aria-hidden="true" className="size-4" />
                    {t("permissions.wizard.test.saved")}
                  </p>
                  <p>{t("permissions.wizard.test.savedText")}</p>
                </div>
                {phase === "testing" ? (
                  <p role="status" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                    {t(outcomeKeys.running)}
                  </p>
                ) : null}
                {phase === "done" && testOutcome ? (
                  testOutcome.ok ? (
                    <div
                      role="status"
                      className="status-chip flex flex-col gap-1 rounded-xl border px-4 py-3 text-sm"
                      style={statusColorStyle("connected")}
                    >
                      <p className="inline-flex items-center gap-2 font-semibold">
                        <CheckCircle2 aria-hidden="true" className="size-4" />
                        {t(outcomeKeys.okTitle)}
                      </p>
                      {bindingCheck && testOutcome.message ? <p>{detailText(testOutcome.message, t)}</p> : null}
                      {testOutcome.at ? (
                        <p>{t(outcomeKeys.at, { time: formatWhen(testOutcome.at, language, today) })}</p>
                      ) : null}
                    </div>
                  ) : (
                    <div role="alert" className="flex flex-col gap-1 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
                      <p className="inline-flex items-center gap-2 font-semibold">
                        <XCircle aria-hidden="true" className="size-4" />
                        {t(outcomeKeys.failedTitle)}
                      </p>
                      {testOutcome.message ? <p>{detailText(testOutcome.message, t)}</p> : null}
                      {testOutcome.at ? (
                        <p>{t(outcomeKeys.at, { time: formatWhen(testOutcome.at, language, today) })}</p>
                      ) : null}
                      <p>{t("permissions.wizard.test.failedHint")}</p>
                    </div>
                  )
                ) : null}
                {phase === "done" && testError ? (
                  <div role="alert" className="flex flex-col gap-1 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
                    <p className="font-semibold">{t("permissions.wizard.test.testError")}</p>
                    <p>{t(`permissions.${testError.key}`, testError.values)}</p>
                  </div>
                ) : null}
              </>
            )}
          </section>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-4 sm:px-6">
        {phase === "done" ? (
          <span />
        ) : (
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="lg" className="min-h-11 sm:min-h-10" disabled={busy}>
              {t("common.cancel")}
            </Button>
          </DialogClose>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {phase !== "done" ? (
            <span className="hidden text-xs text-muted-foreground sm:inline">
              {t("permissions.wizard.stepCount", { current: step + 1, total: WIZARD_STEPS.length })}
            </span>
          ) : null}
          {step > 0 && !saved ? (
            <Button type="button" variant="outline" size="lg" className="min-h-11 sm:min-h-10" disabled={busy} onClick={goBack}>
              {t("permissions.wizard.back")}
            </Button>
          ) : null}
          {step < LAST_STEP_INDEX ? (
            <Button type="button" size="lg" className="min-h-11 sm:min-h-10" onClick={goNext}>
              {t("permissions.wizard.next")}
            </Button>
          ) : !saved ? (
            <Button
              type="button"
              size="lg"
              className="min-h-11 sm:min-h-10"
              disabled={busy || !credentialCheck.valid || !limitsCheck.valid}
              onClick={() => void submit()}
            >
              {busy
                ? t("permissions.wizard.test.saving")
                : bindingCheck
                  ? t("permissions.wizard.test.saveAndCheck")
                  : hasTest
                    ? t("permissions.wizard.test.saveAndTest")
                    : t("permissions.wizard.test.save")}
            </Button>
          ) : (
            <>
              {phase === "done" && hasTest && grantId && (testError || (testOutcome && !testOutcome.ok)) ? (
                <Button type="button" variant="outline" size="lg" className="min-h-11 sm:min-h-10" onClick={() => void runTest(grantId)}>
                  {t("permissions.wizard.test.retry")}
                </Button>
              ) : null}
              <Button type="button" size="lg" className="min-h-11 sm:min-h-10" disabled={busy} onClick={onClose}>
                {busy ? t(outcomeKeys.running) : t("permissions.wizard.done")}
              </Button>
            </>
          )}
        </div>
      </div>
    </DialogContent>
  );
}

/** Talimat → Anahtar → Sınırlar → Dene (or Kontrol, Kaydet), with the current step marked for assistive tech. */
export function WizardStepper({
  current,
  allDone,
  test = "none",
}: {
  current: number;
  allDone: boolean;
  /** The system's check, which names the last step. */
  test?: AgentIntegrationCatalogEntry["test"];
}) {
  const { t } = useForkTranslation();
  const finalStep = finalStepKeys(test);
  const stepLabel = (step: (typeof WIZARD_STEPS)[number]) =>
    step === "test" ? t(finalStep.label) : t(`permissions.wizard.steps.${step}`);
  const stepMeta = (step: (typeof WIZARD_STEPS)[number]) =>
    step === "test" ? t(finalStep.meta) : t(`permissions.wizard.stepMeta.${step}`);
  return (
    <ol aria-label={t("permissions.wizard.stepsLabel")} className="grid grid-cols-4 gap-2">
      {WIZARD_STEPS.map((step, index) => {
        const done = allDone || index < current;
        const now = !allDone && index === current;
        return (
          <li key={step} aria-current={now ? "step" : undefined} className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
                  done
                    ? "status-chip"
                    : now
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-background text-muted-foreground",
                )}
                style={done ? statusColorStyle("connected") : undefined}
                aria-hidden="true"
              >
                {done ? <Check className="size-4" /> : index + 1}
              </span>
              {index < WIZARD_STEPS.length - 1 ? (
                <span
                  aria-hidden="true"
                  className={cn("h-px min-w-2 flex-1", done ? "status-fill" : "bg-border")}
                  style={done ? statusColorStyle("connected") : undefined}
                />
              ) : null}
            </div>
            <span
              className={cn(
                "truncate text-xs",
                now ? "font-semibold text-foreground" : done ? "font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              <span className="sr-only">{index + 1}. </span>
              {stepLabel(step)}
              {done ? <span className="sr-only"> · {t("permissions.wizard.stepMeta.done")}</span> : null}
            </span>
            <span className="hidden truncate text-xs text-muted-foreground sm:block" aria-hidden="true">
              {now ? t("permissions.wizard.stepMeta.current") : stepMeta(step)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
