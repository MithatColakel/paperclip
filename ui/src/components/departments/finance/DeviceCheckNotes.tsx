import type { ReactNode } from "react";
import { AlertTriangle, Check, Hourglass, Minus, X } from "lucide-react";
import { businessDeviceRolesCanWrite, type BusinessDeviceSetupView, type BusinessSourceService } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { ErrorNote, ToneBox } from "./FinanceBits";
import { sourceCodeText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import {
  deviceCheckRuleStates,
  deviceRecheckAnswered,
  financeToneIconColor,
  setupLastCheck,
  type DeviceCheckNotice,
  type DeviceCheckRuleState,
  type DeviceRecheckAsk,
} from "./finance-model";

/**
 * Fork (finance): the notes of the device setup screen (doc §7.4.4, §11.1, draft FinansKaynakCihaz) about waiting for
 * the device and about its last check: the decisions of 2026-11-28 on the kit (item 12(a)) let a connected source be
 * checked again, keep a source sending after `read_failed` on an activated key, and stop it after `scope_too_broad` or
 * `account_count`. Also the check's results, rule by rule, and the link to the re-check task.
 */

function ResultRow({ state, children }: { state: DeviceCheckRuleState; children: ReactNode }) {
  const { t } = useForkTranslation();
  return (
    <li data-check-rule={state} className="flex min-h-10 items-center gap-2.5 border-t border-border px-3 py-2 first:border-t-0">
      {state === "passed" ? (
        <Check aria-hidden="true" className="size-4 shrink-0" style={{ color: financeToneIconColor("ok") }} />
      ) : state === "failed" ? (
        <X aria-hidden="true" className="size-4 shrink-0" style={{ color: financeToneIconColor("danger") }} />
      ) : (
        <Minus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className={cn("text-sm leading-snug", state === "not_checked" ? "text-muted-foreground" : "text-foreground")}>
        {children}
        {/* The icon is decorative: the result is said in words (a rule not checked says so in its own text). */}
        {state === "not_checked" ? null : <span className="sr-only">{` · ${t(`finance.device.check.rule.${state}`)}`}</span>}
      </span>
    </li>
  );
}

/**
 * The scope proof of the kit's signed check (§9.5): read access, whether the role can also write (owner 2026-12-02: read
 * and write roles both pass; Finance only reads), the roles and the accounts seen.
 * Review 1a #11: a rule reads passed only when the server evaluated it and it passed; the rules after the first
 * failing one read "kontrol edilmedi".
 */
export function CheckResults({
  check,
  service = "apple_ads",
}: {
  check: NonNullable<BusinessDeviceSetupView["check"]>;
  service?: BusinessSourceService;
}) {
  const { t } = useForkTranslation();
  const rules = deviceCheckRuleStates(check);
  const roles = check.roles.join(", ");
  return (
    <ul data-finance-check={check.passed ? "passed" : "failed"} className="flex flex-col rounded-lg border border-border bg-background">
      <ResultRow state={rules.read}>
        {check.readOk ? t("finance.device.check.read", { count: check.campaignsSeen }) : t("finance.device.check.readFail")}
      </ResultRow>
      {check.passed ? (
        <ResultRow state="passed">
          {t(businessDeviceRolesCanWrite(service, check.roles) ? "finance.device.check.canWrite" : "finance.device.check.noWrite")}
        </ResultRow>
      ) : null}
      {check.roles.length > 0 ? (
        <ResultRow state={rules.roles}>
          {t(rules.roles === "not_checked" ? "finance.device.check.rolesNotChecked" : "finance.device.check.roles", { roles })}
        </ResultRow>
      ) : null}
      <ResultRow state={rules.accounts}>
        {rules.accounts === "not_checked"
          ? t("finance.device.check.accountsNotChecked")
          : t("finance.device.check.accounts", { count: check.accountCount })}
      </ResultRow>
    </ul>
  );
}

/** D8: the re-check task the setup view names ("Kontrol görevi: TES-15"), so the owner can read what the device wrote. */
export function RecheckTaskLink({ task }: { task: { identifier: string } }) {
  const { t } = useForkTranslation();
  return (
    <p data-finance-recheck-task="" className="text-sm text-foreground">
      <Link to={`/issues/${task.identifier}`} disableIssueQuicklook className="font-medium underline-offset-4 hover:underline">
        {t("finance.device.recheck.task", { identifier: task.identifier })}
      </Link>
    </p>
  );
}

/** A device-driven wait ("Cihaz bekliyor…"): the screen moves on by itself when the device reports. */
export function WaitingNote({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex min-h-11 items-center gap-2.5 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2 text-sm font-medium text-muted-foreground"
    >
      <Hourglass aria-hidden="true" className="size-4 shrink-0" />
      {children}
    </div>
  );
}

/**
 * The last check failed on a key that had been activated: `kept` (`read_failed`) is a warning while the source keeps
 * sending; `failed` says sending stopped, why, and what to fix before "Tekrar kontrol et".
 */
export function LastCheckNote({
  notice,
  service,
  timeZone,
}: {
  notice: DeviceCheckNotice;
  service: BusinessSourceService;
  timeZone: string;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const apple = service === "apple_ads";
  // The setup's check always has a time; without one the same sentence is said without it.
  const when = notice.at ? fmt.when(notice.at, timeZone) : null;
  if (notice.kind === "kept") {
    return (
      <ToneBox tone="warn" role="status" data-finance-last-check="kept" className="flex items-start gap-2.5 px-4 py-3">
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="text-sm text-foreground">
          {when
            ? t(apple ? "finance.device.lastCheck.readFailedApple" : "finance.device.lastCheck.readFailed", { when })
            : t(apple ? "finance.card.warn.checkReadFailedApple" : "finance.card.warn.checkReadFailed")}
        </span>
      </ToneBox>
    );
  }
  const reason = sourceCodeText(notice.code, null, t);
  return (
    <ToneBox tone="danger" role="status" data-finance-last-check="stopped" className="flex items-start gap-2.5 px-4 py-3">
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-semibold">
          {when ? t("finance.device.lastCheck.stopped", { when, reason }) : t("finance.device.lastCheck.stoppedNoTime", { reason })}
        </span>
        {notice.code !== "read_failed" ? (
          <span className="text-sm text-foreground">{t(apple ? "finance.device.lastCheck.fixApple" : "finance.device.lastCheck.fix")}</span>
        ) : null}
      </div>
    </ToneBox>
  );
}

/**
 * After "Tekrar kontrol et" on this screen: the task is open, running or waiting (with the reason), failed, or ended
 * without a result; then the result. A failed result shows as the last-check note or the blocked check step instead.
 */
export function RecheckNote({ setup, ask, timeZone }: { setup: BusinessDeviceSetupView; ask: DeviceRecheckAsk; timeZone: string }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const check = setupLastCheck(setup);
  if (deviceRecheckAnswered(check, ask)) {
    if (!check?.passed) return null;
    return (
      <p role="status" data-finance-recheck="passed" className="flex items-center gap-2 text-sm text-foreground">
        <Check aria-hidden="true" className="size-4 shrink-0" style={{ color: financeToneIconColor("ok") }} />
        {t("finance.device.recheck.passed", { when: fmt.when(check.at, timeZone) })}
      </p>
    );
  }
  const run = setup.run;
  // The check posts its result during the run, so a run that ended without one will not bring it: say so.
  if (run.state === "failed") {
    return (
      <div data-finance-recheck="runFailed">
        <ErrorNote>{t("finance.device.recheck.runFailed")}</ErrorNote>
      </div>
    );
  }
  if (run.state === "succeeded") {
    return (
      <ToneBox tone="warn" role="status" data-finance-recheck="noResult" className="px-3 py-2 text-sm text-foreground">
        {t("finance.device.recheck.noResult")}
      </ToneBox>
    );
  }
  return (
    <div data-finance-recheck="asked">
      <WaitingNote>
        {run.state === "waiting"
          ? run.waitReason
            ? t("finance.device.recheck.waiting", { reason: run.waitReason })
            : t("finance.device.recheck.waitingNoReason")
          : run.state === "running"
            ? t("finance.device.recheck.running")
            : t("finance.device.recheck.asked")}
      </WaitingNote>
    </div>
  );
}
