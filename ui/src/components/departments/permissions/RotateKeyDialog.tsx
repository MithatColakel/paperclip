import { useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import type { AgentIntegrationState } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { agentIntegrationsApi } from "../../../api/agentIntegrations";
import { useForkTranslation } from "../../../i18n";
import { CredentialField } from "./CredentialField";
import { formatWhen } from "./format";
import {
  buildRotateRequest,
  checkCredentials,
  checkOutcomeKeys,
  filledSecretNames,
  holdWhileBusy,
  secretsToRefill,
  withoutSecretValues,
} from "./grant-wizard";
import {
  describeIntegrationError,
  detailText,
  permissionLanguage,
  serverDetail,
  statusColorStyle,
  type PermissionDetail,
  type PermissionMessage,
} from "./integration-status";
import { IntegrationTile } from "./IntegrationVisuals";

interface RotateKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  integration: AgentIntegrationState | null;
  onStateChange: (state: AgentIntegrationState) => void;
  /** Where the focus goes when the dialog closes (the opener may be gone by then). */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * "Anahtarı yenile": new values for a granted system (a subset is enough),
 * then the automatic test where the system has one. Values leave the form the
 * moment they are sent, and the body unmounts on close.
 */
export function RotateKeyDialog({
  open,
  onOpenChange,
  integration,
  onStateChange,
  onCloseAutoFocus,
}: RotateKeyDialogProps) {
  const grantId = integration?.grant?.id ?? null;
  return (
    <Dialog open={open && grantId !== null} onOpenChange={onOpenChange}>
      {integration && grantId ? (
        <RotateKeyBody
          key={grantId}
          grantId={grantId}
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

function RotateKeyBody({
  grantId,
  integration,
  onStateChange,
  onClose,
  onCloseAutoFocus,
}: {
  grantId: string;
  integration: AgentIntegrationState;
  onStateChange: (state: AgentIntegrationState) => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t, i18n } = useForkTranslation();
  const language = permissionLanguage(i18n.language);
  const hasTest = integration.test !== "none";
  const outcomeKeys = checkOutcomeKeys(integration.test);
  const idPrefix = `rotate-${integration.key}`;
  const steps = integration.instructions[language].length > 0
    ? integration.instructions[language]
    : integration.instructions[language === "tr" ? "en" : "tr"];
  const [values, setValues] = useState<Record<string, string>>({});
  const [showIssues, setShowIssues] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<PermissionMessage | null>(null);
  // Secret fields that were filled when a renewal was refused; they were cleared and must be pasted again.
  const [clearedSecrets, setClearedSecrets] = useState<string[]>([]);
  const [testOk, setTestOk] = useState<{ ok: boolean; message: PermissionDetail | null; at: string | null } | null>(null);
  const [testError, setTestError] = useState<PermissionMessage | null>(null);

  const check = checkCredentials(integration, values, "rotate");
  // Without them a second submit would renew only the kept IDs and leave the old key in place.
  const refill = secretsToRefill(clearedSecrets, values);
  const canSubmit = check.valid && refill.length === 0;
  const busy = phase === "saving" || phase === "testing";
  const renewed = phase === "testing" || phase === "done";
  const today = (time: string) => t("permissions.time.today", { time });

  async function runTest() {
    setPhase("testing");
    setTestError(null);
    try {
      const tested = await agentIntegrationsApi.test(grantId);
      onStateChange(tested);
      setTestOk({
        ok: tested.grant?.lastCheckOk === true,
        message: serverDetail(tested.grant?.lastCheckCode, tested.grant?.lastCheckParams, tested.grant?.lastCheckMessage),
        at: tested.grant?.lastCheckedAt ?? null,
      });
    } catch (testFailure) {
      setTestError(describeIntegrationError(testFailure));
    } finally {
      setPhase("done");
    }
  }

  async function submit() {
    if (busy || renewed) return;
    if (!canSubmit) {
      setShowIssues(true);
      return;
    }
    const body = buildRotateRequest(integration, values);
    const sentSecrets = filledSecretNames(integration, values);
    // Key values never stay in the form after a submit, whatever the outcome.
    setValues(withoutSecretValues(integration, values));
    setError(null);
    setPhase("saving");
    let state: AgentIntegrationState;
    try {
      state = await agentIntegrationsApi.rotate(grantId, body);
    } catch (failure) {
      setPhase("idle");
      setError(describeIntegrationError(failure));
      setClearedSecrets(sentSecrets);
      if (sentSecrets.length > 0) setShowIssues(true);
      return;
    }
    setValues({});
    setClearedSecrets([]);
    onStateChange(state);
    if (!hasTest) {
      setPhase("done");
      return;
    }
    await runTest();
  }

  return (
    <DialogContent
      className="flex max-h-(--sz-calc-18) flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      showCloseButton={!busy}
      onEscapeKeyDown={holdWhileBusy(busy)}
      onInteractOutside={holdWhileBusy(busy)}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div className="flex items-start gap-3 border-b border-border px-5 pt-5 pb-4 pr-12 sm:px-6">
        <IntegrationTile integrationKey={integration.key} status={integration.status} />
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="text-lg leading-snug">{t("permissions.rotate.title", { name: integration.name })}</DialogTitle>
          <DialogDescription>{t("permissions.rotate.description")}</DialogDescription>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5 sm:px-6">
        {!renewed ? (
          <>
            {steps.length > 0 ? (
              <details className="rounded-xl border border-border px-4 py-3 text-sm">
                <summary className="cursor-pointer font-medium text-foreground">{t("permissions.rotate.howTo")}</summary>
                <ol className="mt-3 flex list-decimal flex-col gap-2 pl-5 leading-relaxed text-foreground">
                  {steps.map((line, index) => (
                    <li key={index} className="pl-1">
                      {line}
                    </li>
                  ))}
                </ol>
              </details>
            ) : null}
            {refill.length > 0 ? (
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
                  issue={check.issues[envVar.name] ?? (refill.includes(envVar.name) ? "required" : null)}
                  showIssue={showIssues}
                  optional={!refill.includes(envVar.name)}
                  disabled={busy}
                  onChange={(next) => setValues((current) => ({ ...current, [envVar.name]: next }))}
                />
              ))}
            </div>
            {showIssues && check.filledCount === 0 ? (
              <p className="text-sm text-destructive">{t("permissions.rotate.needOne")}</p>
            ) : null}
            {phase === "saving" ? (
              <p role="status" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                {t("permissions.rotate.submitting")}
              </p>
            ) : null}
            {error ? (
              <div role="alert" className="flex flex-col gap-1 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                <p className="font-medium">{t("permissions.rotate.failed")}</p>
                <p>{t(`permissions.${error.key}`, error.values)}</p>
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
                {t("permissions.rotate.done")}
              </p>
            </div>
            {phase === "testing" ? (
              <p role="status" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                {t(outcomeKeys.running)}
              </p>
            ) : null}
            {phase === "done" && testOk ? (
              testOk.ok ? (
                <div
                  role="status"
                  className="status-chip flex flex-col gap-1 rounded-xl border px-4 py-3 text-sm"
                  style={statusColorStyle("connected")}
                >
                  <p className="inline-flex items-center gap-2 font-semibold">
                    <CheckCircle2 aria-hidden="true" className="size-4" />
                    {t(outcomeKeys.okTitle)}
                  </p>
                  {integration.test === "env_binding" && testOk.message ? <p>{detailText(testOk.message, t)}</p> : null}
                  {testOk.at ? <p>{t(outcomeKeys.at, { time: formatWhen(testOk.at, language, today) })}</p> : null}
                </div>
              ) : (
                <div role="alert" className="flex flex-col gap-1 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
                  <p className="inline-flex items-center gap-2 font-semibold">
                    <XCircle aria-hidden="true" className="size-4" />
                    {t(outcomeKeys.failedTitle)}
                  </p>
                  {testOk.message ? <p>{detailText(testOk.message, t)}</p> : null}
                  {testOk.at ? <p>{t(outcomeKeys.at, { time: formatWhen(testOk.at, language, today) })}</p> : null}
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
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-4 sm:px-6">
        {renewed ? (
          <span />
        ) : (
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="lg" className="min-h-11 sm:min-h-10" disabled={busy}>
              {t("common.cancel")}
            </Button>
          </DialogClose>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!renewed ? (
            <Button
              type="button"
              size="lg"
              className="min-h-11 sm:min-h-10"
              disabled={busy || check.filledCount === 0 || refill.length > 0}
              onClick={() => void submit()}
            >
              {busy ? t("permissions.rotate.submitting") : t("permissions.rotate.submit")}
            </Button>
          ) : (
            <>
              {phase === "done" && hasTest && (testError || (testOk && !testOk.ok)) ? (
                <Button type="button" variant="outline" size="lg" className="min-h-11 sm:min-h-10" onClick={() => void runTest()}>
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
