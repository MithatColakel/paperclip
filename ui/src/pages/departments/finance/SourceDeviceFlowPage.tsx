import { useId, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronRight, Clock, KeyRound, SearchX, Upload } from "lucide-react";
import {
  BUSINESS_DEVICE_BACKFILL_DAYS,
  BUSINESS_DEVICE_SCHEDULE_UTC,
  BUSINESS_DEVICE_KIT_FAILURE_CODES,
  type BusinessDeviceCandidate,
  type BusinessDeviceSetupStep,
  type BusinessDeviceSetupView,
  type BusinessDeviceStepState,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { Link, Navigate, useParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import {
  CheckResults,
  LastCheckNote,
  RecheckNote,
  RecheckTaskLink,
  WaitingNote,
} from "../../../components/departments/finance/DeviceCheckNotes";
import { CopyButton, ErrorNote, SideSection, ToneBox } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { FinanceRadioGroup } from "../../../components/departments/finance/FinanceRadioGroup";
import { FlowStep } from "../../../components/departments/finance/FlowStep";
import { SourceFlowTitle } from "../../../components/departments/finance/SourceFlowTitle";
import { cancelRefusalText, financeErrorCode, financeErrorText, sourceCodeText } from "../../../components/departments/finance/finance-errors";
import { useFinanceFormat } from "../../../components/departments/finance/finance-format";
import {
  FINANCE_SOURCES_PATH,
  deviceCheckNotice,
  deviceKitDrift,
  deviceLiveConnectionDuringSetup,
  deviceProviderReminder,
  deviceRecheckAskFor,
  deviceSetupActivated,
  deviceSetupDisconnected,
  deviceSetupIsOpen,
  deviceSetupKeepsSending,
  deviceSetupRefreshes,
  deviceShowsChooser,
  deviceSourceError,
  deviceStepOpen,
  deviceStepRows,
  financeOffForOwner,
  setupLastCheck,
  setupRecheckTask,
  sourceCanDisconnect,
  sourceFlowPath,
  type DeviceRecheckAsk,
} from "../../../components/departments/finance/finance-model";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function Page({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-6 p-6 md:p-8">{children}</div>;
}

function candidateKey(candidate: Pick<BusinessDeviceCandidate, "agentId" | "environmentId">): string {
  return `${candidate.agentId}|${candidate.environmentId}`;
}

function kitFailureText(code: string | null, t: Translate): string | null {
  if (!code) return null;
  return (BUSINESS_DEVICE_KIT_FAILURE_CODES as readonly string[]).includes(code) ? t(`finance.kitFailures.${code}`) : sourceCodeText(code, null, t);
}

/** A kit as the drift warning names it: its version and the start of its SHA-256 (enough to tell two builds apart). */
function kitLabel(version: string | null, sha256: string | null, t: Translate): string {
  const sha = sha256 ? `${sha256.slice(0, 12)}…` : null;
  if (version && sha) return t("finance.device.kitDrift.kit", { version, sha });
  if (version) return version;
  if (sha) return t("finance.device.kitDrift.kitSha", { sha });
  return t("finance.device.kitDrift.unset");
}

/**
 * Phase-0 item 3: the kit the device reported differs from the one Ayarlar expects. A warning only: the setup goes on
 * and a matching kit proves nothing.
 */
function KitDriftNote({ drift, t }: { drift: NonNullable<BusinessDeviceSetupView["kitDrift"]>; t: Translate }) {
  return (
    <ToneBox tone="warn" role="status" data-finance-kit-drift="" className="flex items-start gap-2.5 px-4 py-3">
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-semibold">{t("finance.device.kitDrift.title")}</span>
        <span className="text-sm text-foreground">
          {t("finance.device.kitDrift.expected", { kit: kitLabel(drift.expectedVersion, drift.expectedSha256, t) })}
        </span>
        <span className="text-sm text-foreground">
          {t("finance.device.kitDrift.reported", { kit: kitLabel(drift.reportedVersion, drift.reportedSha256, t) })}
        </span>
        <span className="text-(length:--text-compact) text-foreground">{t("finance.device.kitDrift.note")}</span>
      </div>
    </ToneBox>
  );
}

/** The browser's time zone: times on this page fall back to it until the finance time zone is known. */
function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * Review 1a #10: the source reads Hata while its setup is connected or waits for the first send (a refused batch, an
 * expired credential, a revoked key): the status and the code's text, never "Bağlı".
 */
function SourceErrorNote({ error, t }: { error: { code: string | null; message: string | null }; t: Translate }) {
  return (
    <ToneBox tone="danger" role="status" data-finance-source-error="" className="flex items-start gap-2.5 px-4 py-3">
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-semibold">{t("finance.status.error")}</span>
        <span className="text-sm text-foreground">{sourceCodeText(error.code, error.message, t)}</span>
      </div>
    </ToneBox>
  );
}

function DeviceFlowSteps({
  companyId,
  source,
  setup,
  timeZone,
  recheckAsk,
  onRecheckAsked,
}: {
  companyId: string;
  source: BusinessSourceView;
  setup: BusinessDeviceSetupView | null;
  /** Times are shown in the finance time zone. */
  timeZone: string;
  /** "Tekrar kontrol et" asked on this page (the page refreshes until its result arrives). */
  recheckAsk: DeviceRecheckAsk | null;
  onRecheckAsked: (ask: DeviceRecheckAsk) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const stepsId = useId();
  const chooseLabelId = useId();
  const doneHelpId = useId();
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [showCheck, setShowCheck] = useState(false);
  const chooser = deviceShowsChooser(setup, choosing, source.displayStatus);
  const rows = deviceStepRows(setup, choosing, source.displayStatus);
  const open = deviceSetupIsOpen(setup);
  // A disconnect revoked the device key of a connected setup (or of an activated one it closed as cancelled): the setup
  // is history and a new one starts at step 1.
  const disconnected = !choosing && deviceSetupDisconnected(source.displayStatus, setup);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });

  const candidatesQuery = useQuery({
    queryKey: queryKeys.businessFinance.deviceCandidates(companyId, source.id),
    queryFn: () => businessFinanceApi.deviceCandidates(companyId, source.id),
    enabled: chooser,
  });
  const candidates = candidatesQuery.data?.candidates ?? [];
  const choosable = candidates.filter((candidate) => candidate.allowed);
  const selected = choosable.find((candidate) => candidateKey(candidate) === picked) ?? choosable[0] ?? null;

  const start = useMutation({
    mutationFn: (candidate: BusinessDeviceCandidate) =>
      businessFinanceApi.startDeviceSetup(companyId, source.id, {
        agentId: candidate.agentId,
        environmentId: candidate.environmentId,
        // A new setup replaces an open one (and an expired one the server has not closed yet).
        ...(open || setup?.status === "expired" ? { restart: true } : {}),
      }),
    onSuccess: async () => {
      setChoosing(false);
      await invalidate();
    },
  });
  const providerDone = useMutation({
    mutationFn: (setupId: string) => businessFinanceApi.providerDone(companyId, setupId),
    onSuccess: () => invalidate(),
  });
  const recheck = useMutation({
    // `previousCheckAt`: the check shown when the owner asked; a different one is the answer (no clock comparison).
    mutationFn: (input: { setupId: string; previousCheckAt: string | null }) => businessFinanceApi.recheck(companyId, input.setupId),
    onSuccess: async (view, input) => {
      // The server answers with the setup it checks (review 1a #6: it may target another setup of the source), so the
      // request is that setup's, measured from that setup's own last check, never the asked path's. The page then reads
      // `GET /sources/:id/setup` again and shows the setup the server shows.
      onRecheckAsked(
        view
          ? { setupId: view.id, askedAt: Date.now(), previousCheckAt: setupLastCheck(view)?.at ?? null }
          : { setupId: input.setupId, askedAt: Date.now(), previousCheckAt: input.previousCheckAt },
      );
      await invalidate();
    },
  });
  const askRecheck = (setupId: string) => recheck.mutate({ setupId, previousCheckAt: setupLastCheck(setup)?.at ?? null });
  const cancel = useMutation({
    mutationFn: (setupId: string) => businessFinanceApi.cancelSetup(companyId, setupId),
    onSuccess: () => invalidate(),
    // Fork (finance, phase 1b polish): a stale page cancelled a setup the device activated meanwhile (409
    // `device_setup_wrong_state`): it is read again, so "Bağlantıyı kes" replaces "Kurulumu iptal et".
    onError: (error) => {
      if (financeErrorCode(error) === "device_setup_wrong_state") void invalidate();
    },
  });
  // Review 1a #12: an activated key is stopped by "Bağlantıyı kes" (one step, as on the card), never by cancelling the
  // setup (a cancel keeps a key the setup already activated, so the device would keep sending).
  const disconnect = useMutation({
    mutationFn: () => businessFinanceApi.disconnect(companyId, source.id, {}),
    onSuccess: () => invalidate(),
  });

  const deviceName = setup?.device?.name ?? setup?.environment?.name ?? source.device?.deviceName ?? null;
  const agentName = setup?.agent?.name ?? source.device?.agentName ?? null;
  const connected = setup?.status === "connected" && !choosing && !disconnected;
  const failed = setup?.status === "failed" && !choosing;
  const closedStatus =
    !choosing && !disconnected && setup && ["cancelled", "expired", "superseded"].includes(setup.status) ? setup.status : null;
  // A setup that is over while the key it activated still works: the device keeps sending until "Bağlantıyı kes".
  const keepsSending = closedStatus !== null && deviceSetupKeepsSending(source.displayStatus, setup);
  const activated = !choosing && !disconnected && deviceSetupActivated(setup);
  const canDisconnect = (activated || keepsSending) && sourceCanDisconnect(source);
  // The source's own error (a refused batch, an expired credential): said with its reason; "Bağlı" is not claimed.
  const sourceError = deviceSourceError(source);
  const recheckTask = setupRecheckTask(setup);
  // A new setup is open while an earlier setup's key still sends (review 1a #6): the working connection is named.
  const liveDuringSetup = !choosing && deviceLiveConnectionDuringSetup(source, setup);
  // The device's last check (decision 12(a)), for the setup on screen only: on an activated key a failed read is a
  // warning; a check that left the key waiting stops the source until a check passes.
  const lastCheck = setupLastCheck(setup);
  const checkNotice =
    !choosing && !disconnected && !closedStatus && !failed && (deviceSetupActivated(setup) || setup?.status === "check_failed")
      ? deviceCheckNotice(lastCheck)
      : null;
  const checkRow = rows.find((row) => row.key === "check");
  // "Tekrar kontrol et" sits in the check step while that step shows a failed check, else in the footer of a setup
  // whose key is activated (the check can run again on a connected source).
  const recheckInStep =
    Boolean(setup) && checkRow !== undefined && checkRow.state !== "done" && (checkRow.state === "blocked" || (setup?.check != null && !setup.check.passed));
  const recheckInFooter = activated && !recheckInStep;
  // A failed check already reads in its blocked step; the note above the steps covers the other cases.
  const topCheckNotice = checkNotice && !(checkNotice.kind === "failed" && checkRow?.state === "blocked") ? checkNotice : null;
  // "Bağlı" only while the source really works (review 1a #10: never for a source in Hata).
  const linked = connected && checkNotice?.kind !== "failed" && source.displayStatus !== "error";
  const failure = setup ? kitFailureText(setup.failureCode, t) : null;
  // The kit warning belongs to the setup on screen; a setup that is over (or a new choice) reports again.
  const kitDrift = !choosing && !disconnected && !closedStatus ? deviceKitDrift(setup) : null;
  // §7.5: after a disconnect (or a setup that ended after Apple got its public key) the provider user may still exist.
  const providerReminder = !choosing && deviceProviderReminder(source.displayStatus, setup)
    ? t(source.service === "apple_ads" ? "finance.device.providerReminder.apple_ads" : "finance.device.providerReminder.other")
    : null;

  const summary = (key: BusinessDeviceSetupStep): string | null => {
    switch (key) {
      case "choose_device":
        return deviceName ? t("finance.device.choose_device.summary", { device: deviceName }) : null;
      case "device_setup":
        return agentName
          ? `${t("finance.device.device_setup.summary")} · ${t("finance.device.device_setup.runner", { agent: agentName })}`
          : t("finance.device.device_setup.summary");
      case "check":
        // The time of the last check when it passed; a failed one is named in its own note.
        return lastCheck?.passed
          ? t("finance.device.check.summaryAt", { when: fmt.when(lastCheck.at, timeZone) })
          : t("finance.device.check.summary");
      default:
        return t(`finance.device.${key}.summary`);
    }
  };

  const body = (key: BusinessDeviceSetupStep, state: BusinessDeviceStepState): ReactNode => {
    switch (key) {
      case "choose_device":
        return (
          <>
            {candidatesQuery.isLoading ? (
              <Skeleton className="h-16 w-full rounded-xl" />
            ) : candidatesQuery.isError ? (
              <ErrorNote>{financeErrorText(candidatesQuery.error, t)}</ErrorNote>
            ) : candidates.length === 0 ? (
              <p className="text-sm leading-relaxed text-muted-foreground">{t("finance.device.choose_device.none")}</p>
            ) : (
              <FinanceRadioGroup<string>
                labelledBy={chooseLabelId}
                value={selected ? candidateKey(selected) : null}
                onChange={setPicked}
                options={candidates.map((candidate) => ({
                  value: candidateKey(candidate),
                  disabled: !candidate.allowed,
                  label: candidate.deviceName ?? candidate.environmentName,
                  description:
                    candidate.allowed || !candidate.blockedReason
                      ? t("finance.device.choose_device.agentLine", {
                          agent: candidate.agentName,
                          availability: t(`finance.device.choose_device.availability.${candidate.availability}`),
                        })
                      : t(`finance.device.choose_device.blocked.${candidate.blockedReason}`),
                }))}
              />
            )}
            {start.isError ? <ErrorNote>{financeErrorText(start.error, t)}</ErrorNote> : null}
            <div className="flex">
              <Button type="button" disabled={!selected || start.isPending} onClick={() => selected && start.mutate(selected)}>
                {start.isPending ? t("finance.device.choose_device.starting") : t("finance.device.choose_device.start")}
              </Button>
            </div>
          </>
        );
      case "device_setup": {
        const run = setup?.run;
        const runText =
          state === "blocked" && failure
            ? failure
            : run?.state === "waiting"
              ? run.waitReason
                ? t("finance.device.device_setup.run.waiting", { reason: run.waitReason })
                : t("finance.device.device_setup.run.waitingNoReason")
              : run?.state
                ? t(`finance.device.device_setup.run.${run.state}`)
                : t("finance.device.device_setup.run.none");
        return (
          <>
            {setup?.task ? (
              <p className="text-sm text-foreground">
                <Link
                  to={`/issues/${setup.task.identifier}`}
                  disableIssueQuicklook
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {t("finance.device.device_setup.task", { identifier: setup.task.identifier })}
                </Link>
              </p>
            ) : null}
            {state === "blocked" ? (
              <ErrorNote>{runText}</ErrorNote>
            ) : (
              <WaitingNote>{runText}</WaitingNote>
            )}
            {agentName ? (
              <span className="text-(length:--text-compact) text-muted-foreground">
                {t("finance.device.device_setup.runner", { agent: agentName })}
              </span>
            ) : null}
          </>
        );
      }
      case "public_key": {
        const key = setup?.providerKey;
        if (!key) return <WaitingNote>{t("finance.device.device_ids.waiting")}</WaitingNote>;
        return (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-3">
              <pre
                aria-label={t("finance.device.public_key.label")}
                className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-(length:--text-compact) leading-relaxed text-foreground"
              >
                {key.publicKeyPem.trim()}
              </pre>
              <CopyButton text={key.publicKeyPem.trim()} />
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">{t("finance.device.public_key.next")}</p>
            {key.reused ? <p className="text-(length:--text-compact) text-muted-foreground">{t("finance.device.public_key.reused")}</p> : null}
          </>
        );
      }
      case "provider_user": {
        const canConfirm = setup?.status === "keys_reported";
        return (
          <>
            <ol className="flex flex-col gap-2.5">
              {[
                deviceName ? t("finance.device.provider_user.i1", { device: deviceName }) : t("finance.device.provider_user.i1Generic"),
                t("finance.device.provider_user.i2"),
                t("finance.device.provider_user.i3"),
                t("finance.device.provider_user.i4"),
              ].map((item, index) => (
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
            <ToneBox tone="warn" role="note" className="flex items-start gap-2 px-3 py-2.5 text-(length:--text-compact) leading-relaxed">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{t("finance.device.provider_user.note")}</span>
            </ToneBox>
            {providerDone.isError ? <ErrorNote>{financeErrorText(providerDone.error, t)}</ErrorNote> : null}
            {/* Review 1a #14: a one-shot action (it records the owner's step), so a plain button, not a toggle. */}
            <div className="flex">
              <Button
                type="button"
                aria-describedby={doneHelpId}
                disabled={!canConfirm || providerDone.isPending || !setup}
                onClick={() => setup && providerDone.mutate(setup.id)}
              >
                {providerDone.isPending ? t("finance.device.provider_user.saving") : t("finance.device.provider_user.done")}
              </Button>
            </div>
            <p id={doneHelpId} className="text-(length:--text-compact) text-muted-foreground">
              {t("finance.device.provider_user.doneHelp")}
            </p>
          </>
        );
      }
      case "device_ids":
        return (
          <>
            <p className="text-sm leading-relaxed text-foreground">
              {deviceName ? t("finance.device.device_ids.text", { device: deviceName }) : t("finance.device.device_ids.textGeneric")}
            </p>
            {setup?.configureCommand ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5">
                <code aria-label={t("finance.device.device_ids.command")} className="min-w-0 flex-1 break-all font-mono text-(length:--text-compact) text-foreground">
                  {setup.configureCommand}
                </code>
                <CopyButton text={setup.configureCommand} />
              </div>
            ) : null}
            <p className="text-(length:--text-compact) text-muted-foreground">{t("finance.device.device_ids.note")}</p>
            <WaitingNote>{t("finance.device.device_ids.waiting")}</WaitingNote>
          </>
        );
      case "check": {
        const check = setup?.check ?? null;
        const failedCheck = state === "blocked" || (check !== null && !check.passed);
        // A re-check stopped an activated key (the server blocks this step and keeps the setup activated): it reads
        // "Gönderim durdu" with what to fix. A kept key's warning is already above the steps.
        const stoppedNotice = failedCheck && deviceSetupActivated(setup) && checkNotice?.kind === "failed" ? checkNotice : null;
        return (
          <>
            {check ? <CheckResults check={check} service={source.service} /> : <WaitingNote>{t("finance.device.check.waiting")}</WaitingNote>}
            {check?.passed ? (
              <span className="text-(length:--text-compact) text-muted-foreground">{t("finance.device.check.passed")}</span>
            ) : null}
            {failedCheck && check ? (
              stoppedNotice ? (
                <LastCheckNote notice={stoppedNotice} service={source.service} timeZone={timeZone} />
              ) : checkNotice?.kind === "kept" ? null : (
                <ErrorNote>{t("finance.device.check.failed", { reason: sourceCodeText(check.code, null, t) })}</ErrorNote>
              )
            ) : null}
            {recheckInStep && recheck.isError ? <ErrorNote>{financeErrorText(recheck.error, t)}</ErrorNote> : null}
            {recheckInStep && recheckAsk && setup ? <RecheckNote setup={setup} ask={recheckAsk} timeZone={timeZone} /> : null}
            {recheckInStep && recheckTask ? <RecheckTaskLink task={recheckTask} /> : null}
            {recheckInStep && setup ? (
              <div className="flex">
                <Button type="button" variant="outline" disabled={recheck.isPending} onClick={() => askRecheck(setup.id)}>
                  {recheck.isPending ? t("finance.device.check.rechecking") : t("finance.device.check.recheck")}
                </Button>
              </div>
            ) : null}
          </>
        );
      }
      case "schedule":
        return (
          <>
            <ul className="flex flex-col gap-2.5">
              {[
                { icon: KeyRound, text: t("finance.device.schedule.key") },
                { icon: Clock, text: t("finance.device.schedule.timer", { time: setup?.schedule.utcTime ?? BUSINESS_DEVICE_SCHEDULE_UTC }) },
                { icon: Upload, text: t("finance.device.schedule.backfill", { count: setup?.backfillDays ?? BUSINESS_DEVICE_BACKFILL_DAYS }) },
              ].map((line) => (
                <li key={line.text} className="flex items-start gap-2.5">
                  <line.icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="text-sm leading-relaxed text-foreground">{line.text}</span>
                </li>
              ))}
            </ul>
            {/* A refused first send reads as the source's error above the steps, not as a wait. */}
            {setup?.status === "active" && !sourceError ? <WaitingNote>{t("finance.device.schedule.waiting")}</WaitingNote> : null}
          </>
        );
    }
  };

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {disconnected ? (
          <ToneBox tone="neutral" role="status" data-finance-setup-closed="disconnected" className="flex flex-col gap-1 px-4 py-3">
            <span className="text-sm font-semibold">{t("finance.device.closed.disconnected")}</span>
            {providerReminder ? <span className="text-sm text-foreground">{providerReminder}</span> : null}
            <span className="text-sm text-foreground">{t("finance.device.closed.again")}</span>
          </ToneBox>
        ) : null}
        {closedStatus ? (
          <ToneBox
            tone={keepsSending ? "warn" : "neutral"}
            role="status"
            data-finance-setup-closed={closedStatus}
            data-finance-keeps-sending={keepsSending ? "" : undefined}
            className="flex flex-col gap-1 px-4 py-3"
          >
            <span className="text-sm font-semibold">{t(`finance.device.closed.${closedStatus}`)}</span>
            {/* Review 1a #12: the key this setup activated still works; closing the setup did not stop the device. */}
            {keepsSending ? <span className="text-sm text-foreground">{t("finance.device.closed.keepsSending")}</span> : null}
            {providerReminder ? <span className="text-sm text-foreground">{providerReminder}</span> : null}
            <span className="text-sm text-foreground">{t("finance.device.closed.again")}</span>
          </ToneBox>
        ) : null}
        {failed ? (
          <ToneBox tone="danger" role="status" data-finance-setup-closed="failed" className="flex flex-col gap-1 px-4 py-3">
            <span className="text-sm font-semibold">
              {t("finance.device.closed.failed", { reason: failure ?? t("finance.kitFailures.other") })}
            </span>
            {providerReminder ? <span className="text-sm text-foreground">{providerReminder}</span> : null}
            <span className="text-sm text-foreground">{t("finance.device.closed.again")}</span>
          </ToneBox>
        ) : null}

        {liveDuringSetup ? (
          <ToneBox tone="ok" role="status" data-finance-live-during-setup="" className="flex items-start gap-2.5 px-4 py-3">
            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="text-sm text-foreground">{t("finance.device.liveDuringSetup")}</span>
          </ToneBox>
        ) : null}
        {kitDrift ? <KitDriftNote drift={kitDrift} t={t} /> : null}
        {sourceError ? <SourceErrorNote error={sourceError} t={t} /> : null}
        {topCheckNotice ? (
          <LastCheckNote notice={topCheckNotice} service={source.service} timeZone={timeZone} />
        ) : null}

        <h3 id={stepsId} className="sr-only">
          {t("finance.device.steps")}
        </h3>
        <ol aria-labelledby={stepsId} className="flex flex-col gap-3">
          {rows.map((row, index) => {
            // A step done earlier on this device needs nothing now, so it offers nothing to open (§9.12).
            const toggle =
              row.state === "done" && row.key === "public_key" && setup?.providerKey && !row.reused
                ? { shown: showKey, set: setShowKey, show: "finance.device.public_key.show", hide: "finance.device.public_key.hide" }
                : row.state === "done" && row.key === "check" && setup?.check
                  ? { shown: showCheck, set: setShowCheck, show: "finance.device.check.show", hide: "finance.device.check.hide" }
                  : null;
            const isOpen = deviceStepOpen(row.state) || Boolean(toggle?.shown);
            return (
              <FlowStep
                key={row.key}
                stepKey={row.key}
                number={index + 1}
                state={row.state}
                open={isOpen}
                title={
                  row.key === "choose_device" ? (
                    <span id={chooseLabelId}>{t("finance.device.choose_device.title")}</span>
                  ) : row.key === "provider_user" ? (
                    <>
                      {t("finance.device.provider_user.title")}{" "}
                      <span className="font-normal">{t("finance.device.provider_user.yours")}</span>
                    </>
                  ) : (
                    t(`finance.device.${row.key}.title`)
                  )
                }
                summary={row.state === "done" ? (row.reused ? t("finance.device.reused") : summary(row.key)) : null}
                action={
                  toggle ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-expanded={toggle.shown}
                      onClick={() => toggle.set(!toggle.shown)}
                    >
                      {t(toggle.shown ? toggle.hide : toggle.show)}
                    </Button>
                  ) : null
                }
              >
                {isOpen ? body(row.key, row.state) : null}
              </FlowStep>
            );
          })}
        </ol>
        {/* "Yaptım" folds its step away, so its result is announced here (review 1a #14). */}
        <p role="status" className="sr-only">
          {providerDone.isSuccess && setup && providerDone.variables === setup.id ? t("finance.device.provider_user.doneAnnounce") : ""}
        </p>

        {linked ? (
          <ToneBox tone="ok" role="status" data-finance-linked="" className="flex items-center gap-2.5 px-4 py-3 text-sm font-semibold">
            <Check aria-hidden="true" className="size-4.5 shrink-0" />
            {t("finance.device.linked", { time: setup?.schedule.utcTime ?? BUSINESS_DEVICE_SCHEDULE_UTC })}
          </ToneBox>
        ) : null}

        {recheckInFooter && recheckAsk && setup ? <RecheckNote setup={setup} ask={recheckAsk} timeZone={timeZone} /> : null}
        {recheckInFooter && recheckTask ? <RecheckTaskLink task={recheckTask} /> : null}
        {recheckInFooter && recheck.isError ? <ErrorNote>{financeErrorText(recheck.error, t)}</ErrorNote> : null}
        {cancel.isError ? <ErrorNote>{cancelRefusalText(cancel.error, t)}</ErrorNote> : null}
        {disconnect.isError ? <ErrorNote>{financeErrorText(disconnect.error, t)}</ErrorNote> : null}

        {(open && !choosing) || (choosing && setup && (open || setup.status === "connected")) || connected || failed || canDisconnect ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <div className="flex flex-wrap items-center gap-2">
              {open && !choosing && setup && !deviceSetupActivated(setup) ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate(setup.id)}
                >
                  {cancel.isPending ? t("finance.device.actions.cancelling") : t("finance.device.actions.cancel")}
                </Button>
              ) : null}
              {canDisconnect ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  disabled={disconnect.isPending}
                  onClick={() => disconnect.mutate()}
                >
                  {disconnect.isPending ? t("finance.card.actions.disconnecting") : t("finance.card.actions.disconnect")}
                </Button>
              ) : null}
              {connected ? (
                <Button type="button" variant="outline" onClick={() => setChoosing(true)}>
                  {t("finance.device.actions.restart")}
                </Button>
              ) : null}
              {recheckInFooter && setup ? (
                <Button type="button" variant="outline" disabled={recheck.isPending} onClick={() => askRecheck(setup.id)}>
                  {recheck.isPending ? t("finance.device.check.rechecking") : t("finance.device.check.recheck")}
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              {choosing ? (
                <Button type="button" variant="outline" onClick={() => setChoosing(false)}>
                  {t("finance.device.actions.keep")}
                </Button>
              ) : open || failed ? (
                <Button type="button" variant={failed ? "default" : "outline"} onClick={() => setChoosing(true)}>
                  {t("finance.device.actions.restart")}
                </Button>
              ) : connected ? (
                <Button asChild>
                  <Link to={FINANCE_SOURCES_PATH}>
                    {t("finance.common.backToSources")}
                    <ChevronRight aria-hidden="true" />
                  </Link>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <aside aria-label={t("finance.device.side.bringsTitle")} className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
        <SideSection title={t("finance.device.side.bringsTitle")}>
          <p className="text-sm leading-relaxed text-foreground">{t("finance.device.side.brings")}</p>
          <p className="flex items-start gap-2 border-t border-border pt-2.5 text-(length:--text-compact) leading-relaxed text-muted-foreground">
            <Clock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>{t("finance.device.side.schedule", { time: BUSINESS_DEVICE_SCHEDULE_UTC })}</span>
          </p>
        </SideSection>
        <SideSection title={t("finance.device.side.whereTitle")}>
          <p className="text-sm leading-relaxed text-muted-foreground">
            <span className="font-semibold text-foreground">{t("finance.device.side.whereStrong")}</span>{" "}
            {t("finance.device.side.whereText")}
          </p>
        </SideSection>
        <SideSection title={t("finance.device.side.offTitle")} muted>
          <p className="text-sm leading-relaxed text-muted-foreground">{t("finance.device.side.offText")}</p>
        </SideSection>
      </aside>
    </div>
  );
}

function DeviceFlow({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const { sourceId = "" } = useParams<{ sourceId: string }>();
  // "Tekrar kontrol et" asked on this page: the page keeps refreshing until the re-check task runs and answers.
  const [recheckAsk, setRecheckAsk] = useState<DeviceRecheckAsk | null>(null);
  const setupQuery = useQuery({
    queryKey: queryKeys.businessFinance.sourceSetup(companyId, sourceId),
    queryFn: () => businessFinanceApi.sourceSetup(companyId, sourceId),
    // Refreshes every 10 s only while this page is open and the setup is open, or a re-check of a connected setup is
    // on its way (doc §11.1); quiet otherwise.
    refetchInterval: (query) => (deviceSetupRefreshes(query.state.data?.setup, recheckAsk) ? 10_000 : false),
    retry: false,
  });
  // The finance time zone for the times on this page (the sources list is usually cached from Kaynaklar).
  const zoneQuery = useQuery({
    queryKey: queryKeys.businessFinance.sources(companyId, null),
    queryFn: () => businessFinanceApi.sources(companyId, null),
  });
  const timeZone = zoneQuery.data?.financeTimeZone ?? browserTimeZone();
  const data = setupQuery.data;
  // A re-check belongs to the setup it was asked for; after a restart the new setup starts without one.
  const ownRecheckAsk = deviceRecheckAskFor(data?.setup, recheckAsk);
  const header = <FinanceHeader access={access} tab="sources" crumb={data?.source.name ?? null} />;

  if (setupQuery.isLoading && !data) {
    return (
      <Page>
        {header}
        <PageSkeleton variant="detail" />
      </Page>
    );
  }
  if (!data) {
    const missing = financeErrorCode(setupQuery.error) === "not_found";
    return (
      <Page>
        {header}
        <div role="status">
          <EmptyState
            icon={SearchX}
            title={missing ? t("finance.key.notFound.title") : t("finance.device.loadError")}
            message={missing ? t("finance.key.notFound.text") : financeErrorText(setupQuery.error, t)}
            {...(missing ? {} : { action: t("finance.common.retry"), hideActionIcon: true, onAction: () => void setupQuery.refetch() })}
          />
        </div>
        {missing ? (
          <Button asChild variant="outline" className="self-start">
            <Link to={FINANCE_SOURCES_PATH}>{t("finance.common.backToSources")}</Link>
          </Button>
        ) : null}
      </Page>
    );
  }
  const { source, setup } = data;
  if (source.mode === "server_pull") return <Navigate to={sourceFlowPath(source) ?? FINANCE_SOURCES_PATH} replace />;
  if (source.mode !== "device_push") return <Navigate to={FINANCE_SOURCES_PATH} replace />;

  return (
    <Page>
      {header}
      <SourceFlowTitle source={source} title={t("finance.device.title", { name: source.name })} flow={t("finance.flows.device")} />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("finance.off.device")} /> : null}
      {setupQuery.isError ? <ErrorNote>{financeErrorText(setupQuery.error, t)}</ErrorNote> : null}
      <DeviceFlowSteps
        companyId={companyId}
        source={source}
        setup={setup}
        timeZone={timeZone}
        recheckAsk={ownRecheckAsk}
        onRecheckAsked={setRecheckAsk}
      />
    </Page>
  );
}

/**
 * Fork (finance): Cihazda kurulum, `/:prefix/finance/sources/:sourceId/device-setup` (doc §7.4, §11.1, draft
 * FinansKaynakCihaz). Seven steps rendered from the server's setup view: the device moves the setup on, the owner
 * chooses the device, copies the public key, presses "Yaptım" and runs one command on the device. No provider secret
 * passes through Paperclip; the public key is public and may be copied. The setup shown is the one the server returns
 * (the open setup, else the one holding the live key); a setup whose key was activated is stopped with "Bağlantıyı
 * kes", never by cancelling it (review 1a #12). A re-check is followed on the setup the server answered with. While
 * Finance is off, owners see the off notice (decision 10, round 6): the setup and its check work, sends wait.
 */
export function SourceDeviceFlowPage() {
  return <FinanceRoute tab="sources">{(context) => <DeviceFlow {...context} />}</FinanceRoute>;
}
