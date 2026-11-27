import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { isKeylessAgentIntegration, type AgentIntegrationState } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { agentIntegrationsApi } from "../../../api/agentIntegrations";
import { useForkTranslation } from "../../../i18n";
import { formatClock, formatShortDate, formatWhen } from "./format";
import {
  DECISION_COLOR_STYLE,
  daysUntil,
  describeIntegrationError,
  describeIntegrationStatus,
  describeLastCheck,
  detailText,
  isCompanyDefined,
  localizedText,
  permissionLanguage,
  restatesReason,
  type PermissionMessage,
} from "./integration-status";
import { CompanySystemBadge, IntegrationStatusPill, IntegrationTile } from "./IntegrationVisuals";

interface IntegrationCardProps {
  integration: AgentIntegrationState;
  /** False while the agent is closed or waiting for approval. */
  canGrant: boolean;
  /** False for members who are not owner or admin: the card only shows. */
  canManage?: boolean;
  /** Each action passes the button that opened its dialog, so the focus can return to it. */
  onGrant: (opener: HTMLElement) => void;
  onRotate: (opener: HTMLElement) => void;
  onRevoke: (opener: HTMLElement) => void;
  onStateChange: (state: AgentIntegrationState) => void;
}

/** A company system's check reads the agent's variables and makes no connection, so its result says so. */
function testResultKey(bindingCheck: boolean, ok: boolean) {
  if (bindingCheck) return ok ? "checkOk" : "checkFailed";
  return ok ? "ok" : "failed";
}

/** One system on this agent: a full card when granted, a compact one when not. */
export function IntegrationCard(props: IntegrationCardProps) {
  return props.integration.grant ? <GrantedCard {...props} /> : <NotConnectedCard {...props} />;
}

function ReasonLine({ reason, tone }: { reason: PermissionMessage; tone: "danger" | "warning" | "neutral" }) {
  const { t } = useForkTranslation();
  const translate = (key: string, values?: Record<string, string | number>) => t(key, values);
  return (
    <p
      className={cn(
        "text-sm leading-relaxed",
        tone === "danger" ? "text-destructive" : tone === "warning" ? "text-foreground" : "text-muted-foreground",
      )}
    >
      {t(`permissions.${reason.key}`, reason.values)}
      {reason.detail ? ` ${detailText(reason.detail, translate)}` : null}
    </p>
  );
}

/** The system's name with its source when the company defined it. */
function CardTitle({ integration, titleId }: { integration: AgentIntegrationState; titleId: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <h4 id={titleId} className="text-base font-semibold text-foreground">
        {integration.name}
      </h4>
      {isCompanyDefined(integration) ? <CompanySystemBadge /> : null}
    </div>
  );
}

function GrantedCard({ integration, canManage = true, onRotate, onRevoke, onStateChange }: IntegrationCardProps) {
  const { t, i18n } = useForkTranslation();
  const translate = (key: string, values?: Record<string, string | number>) => t(key, values);
  const language = permissionLanguage(i18n.language);
  const titleId = useId();
  const grant = integration.grant!;
  const keyless = isKeylessAgentIntegration(integration);
  const bindingCheck = integration.test === "env_binding";
  // The provider's message is not repeated here; the card shows it once (reason line or "Son kontrol").
  const [testResult, setTestResult] = useState<{ ok: boolean; at: string | null } | null>(null);
  const [testError, setTestError] = useState<PermissionMessage | null>(null);

  const test = useMutation({
    mutationFn: () => agentIntegrationsApi.test(grant.id),
    onMutate: () => {
      setTestResult(null);
      setTestError(null);
    },
    onSuccess: (state) => {
      onStateChange(state);
      setTestResult({ ok: state.grant?.lastCheckOk === true, at: state.grant?.lastCheckedAt ?? null });
    },
    onError: (error) => setTestError(describeIntegrationError(error)),
  });

  const reason = integration.status === "connected" ? null : describeIntegrationStatus(integration);
  const lastCheck = describeLastCheck(integration);
  // A fact is shown once: in the reason line when it says it (even in other words), else under "Son kontrol".
  const lastCheckDetail = lastCheck.detail && !restatesReason(lastCheck.detail, reason) ? lastCheck.detail : null;
  // The inline result belongs to the check it reports; a later check (e.g. after a renewal) replaces it.
  const freshTestResult = testResult && testResult.at === grant.lastCheckedAt ? testResult : null;
  const today = (time: string) => t("permissions.time.today", { time });
  const days = daysUntil(grant.expiresAt);
  const expiryDate = formatShortDate(grant.expiresAt, language);
  const expiryText = grant.expiresAt
    ? days === 0
      ? t("permissions.card.expiredOn", { date: expiryDate })
      : t("permissions.card.expiresIn", { date: expiryDate, count: days ?? 0 })
    : t("permissions.card.noExpiry");
  const cycleText = integration.renewDays ? t("permissions.card.renewEvery", { count: integration.renewDays }) : null;
  const grantedBy = t("permissions.card.grantedBy", {
    name: grant.grantedBy.name ?? t("permissions.card.unknownPerson"),
    date: formatShortDate(grant.createdAt, language),
  });
  const variableNames = integration.envVars.map((envVar) => envVar.name).join(", ");
  const { allowed, needsDecision, note } = grant.limits;
  const testName = bindingCheck ? "check" : "test";

  return (
    <article
      aria-labelledby={titleId}
      className={cn(
        "@container flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5",
        integration.status === "error" ? "border-destructive/40" : "border-border",
      )}
    >
      <div className="flex items-start gap-3">
        <IntegrationTile integrationKey={integration.key} status={integration.status} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <CardTitle integration={integration} titleId={titleId} />
          <span className="text-xs text-muted-foreground">
            {t(`permissions.keyType.${integration.keyType}`)}
            {variableNames ? (
              <>
                {" · "}
                <span className="break-words font-mono">{variableNames}</span>
              </>
            ) : null}
          </span>
        </div>
        <IntegrationStatusPill status={integration.status} />
      </div>

      {reason ? (
        <ReasonLine reason={reason} tone={integration.status === "error" ? "danger" : "warning"} />
      ) : null}
      {integration.archived ? <p className="text-sm text-muted-foreground">{t("permissions.card.archivedSystem")}</p> : null}

      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm leading-relaxed @md:grid-cols-4 @md:gap-y-3">
        <dt className="text-muted-foreground">{t("permissions.card.limits")}</dt>
        <dd className="mb-2 flex min-w-0 flex-col gap-1.5 text-foreground @md:col-span-3 @md:mb-0">
          {allowed.map((item, index) => (
            <span key={`allowed-${index}`}>{item}</span>
          ))}
          {needsDecision.map((item, index) => (
            <span key={`decision-${index}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span>{item}</span>
              <span
                className="status-chip rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap"
                style={DECISION_COLOR_STYLE}
              >
                {t("permissions.card.decisionBadge")}
              </span>
            </span>
          ))}
          {allowed.length === 0 && needsDecision.length === 0 ? (
            <span className="text-muted-foreground">{t("permissions.card.noLimits")}</span>
          ) : null}
          {note ? <span className="text-muted-foreground">{t("permissions.card.note", { note })}</span> : null}
        </dd>

        <dt className="text-muted-foreground">{t("permissions.card.key")}</dt>
        <dd className="mb-2 text-foreground @md:col-span-3 @md:mb-0">
          {keyless ? `${t("permissions.card.keylessStored")} · ${grantedBy}` : grantedBy}
        </dd>

        <dt className="text-muted-foreground">{t("permissions.card.lastCheck")}</dt>
        <dd className="mb-2 text-foreground @md:col-span-3 @md:mb-0">
          <span className={lastCheck.key === "lastCheck.failed" ? "text-destructive" : undefined}>
            {t(`permissions.${lastCheck.key}`, { time: formatWhen(lastCheck.at, language, today) })}
          </span>
          {lastCheckDetail ? <span className="text-muted-foreground"> · {detailText(lastCheckDetail, translate)}</span> : null}
        </dd>

        <dt className="text-muted-foreground">{t("permissions.card.renewal")}</dt>
        <dd className={cn("text-foreground @md:col-span-3", days === 0 && grant.expiresAt ? "text-destructive" : null)}>
          {expiryText}
          {cycleText ? ` · ${cycleText}` : null}
        </dd>
      </dl>

      {canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          {integration.test !== "none" ? (
            <Button
              type="button"
              variant="outline"
              disabled={test.isPending}
              aria-label={
                test.isPending
                  ? t(`permissions.actions.${testName}ingLabel`, { name: integration.name })
                  : t(`permissions.actions.${testName}Label`, { name: integration.name })
              }
              onClick={() => test.mutate()}
            >
              {test.isPending ? t(`permissions.actions.${testName}ing`) : t(`permissions.actions.${testName}`)}
            </Button>
          ) : null}
          {!keyless ? (
            <Button
              type="button"
              variant="outline"
              aria-label={t("permissions.actions.rotateLabel", { name: integration.name })}
              onClick={(event) => onRotate(event.currentTarget)}
            >
              {t("permissions.actions.rotate")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label={t("permissions.actions.revokeLabel", { name: integration.name })}
            onClick={(event) => onRevoke(event.currentTarget)}
          >
            {t("permissions.actions.revoke")}
          </Button>
        </div>
      ) : null}

      {freshTestResult ? (
        <p role="status" className={cn("text-sm", freshTestResult.ok ? "text-foreground" : "text-destructive")}>
          {t(`permissions.testResult.${testResultKey(bindingCheck, freshTestResult.ok)}`, {
            time: formatClock(freshTestResult.at, language),
          })}
        </p>
      ) : null}
      {testError ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`permissions.${testError.key}`, testError.values)}
        </p>
      ) : null}
    </article>
  );
}

function NotConnectedCard({ integration, canGrant, canManage = true, onGrant }: IntegrationCardProps) {
  const { t, i18n } = useForkTranslation();
  const language = permissionLanguage(i18n.language);
  const titleId = useId();
  const detailsId = useId();
  const [open, setOpen] = useState(false);
  const reason = describeIntegrationStatus(integration);
  const keyless = isKeylessAgentIntegration(integration);
  const purpose = localizedText(integration.purpose, language);
  const allowed = integration.recommendedLimits.allowed.map((item) => localizedText(item, language)).filter(Boolean);
  const needsDecision = integration.recommendedLimits.needsDecision.map((item) => localizedText(item, language)).filter(Boolean);

  return (
    <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <IntegrationTile integrationKey={integration.key} status={integration.status} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <CardTitle integration={integration} titleId={titleId} />
          <span className="text-xs text-muted-foreground">{t(`permissions.keyType.${integration.keyType}`)}</span>
        </div>
        <IntegrationStatusPill status={integration.status} />
      </div>
      {purpose ? <p className="text-sm leading-relaxed text-muted-foreground">{purpose}</p> : null}
      {reason ? <ReasonLine reason={reason} tone="warning" /> : null}

      {open ? (
        <dl id={detailsId} className="flex flex-col gap-2 border-t border-border pt-3 text-sm leading-relaxed">
          <div className="flex flex-col gap-0.5">
            <dt className="text-muted-foreground">{t("permissions.card.variables")}</dt>
            <dd className="text-foreground">
              {keyless ? (
                t(`permissions.keyType.${integration.keyType}`)
              ) : (
                <span className="break-words font-mono text-xs">
                  {integration.envVars
                    .map((envVar) => (envVar.required ? envVar.name : `${envVar.name} (${t("permissions.card.optional")})`))
                    .join(", ")}
                </span>
              )}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-muted-foreground">{t("permissions.card.recommended")}</dt>
            <dd className="flex flex-col gap-1 text-foreground">
              {allowed.length === 0 && needsDecision.length === 0 ? (
                <span className="text-muted-foreground">{t("permissions.card.noRecommended")}</span>
              ) : null}
              {allowed.length > 0 ? (
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  {allowed.map((line, index) => (
                    <li key={`allowed-${index}`}>{line}</li>
                  ))}
                </ul>
              ) : null}
              {needsDecision.length > 0 ? (
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  {needsDecision.map((line, index) => (
                    <li key={`decision-${index}`}>
                      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span>{line}</span>
                        <span
                          className="status-chip rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap"
                          style={DECISION_COLOR_STYLE}
                        >
                          {t("permissions.card.decisionBadge")}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-muted-foreground">{t("permissions.card.renewal")}</dt>
            <dd className="text-foreground">
              {integration.renewDays
                ? t("permissions.card.renewEvery", { count: integration.renewDays })
                : t("permissions.card.noExpiry")}
            </dd>
          </div>
        </dl>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-2">
        {canManage ? (
          <Button
            type="button"
            disabled={!canGrant}
            aria-label={t("permissions.actions.grantLabel", { name: integration.name })}
            onClick={(event) => onGrant(event.currentTarget)}
          >
            {t("permissions.actions.grant")}
          </Button>
        ) : null}
        {/* A disclosure: one fixed name, the open state comes from aria-expanded and the chevron. */}
        <Button
          type="button"
          variant="ghost"
          aria-label={t("permissions.actions.detailsLabel", { name: integration.name })}
          aria-expanded={open}
          aria-controls={open ? detailsId : undefined}
          onClick={() => setOpen((current) => !current)}
        >
          {t("permissions.actions.details")}
          <ChevronDown
            aria-hidden="true"
            className={cn("transition-transform motion-reduce:transition-none", open ? "rotate-180" : null)}
          />
        </Button>
      </div>
    </article>
  );
}
