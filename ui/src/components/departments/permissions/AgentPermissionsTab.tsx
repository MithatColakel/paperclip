import { useCallback, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, KeyRound, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import type {
  AgentIntegrationKey,
  AgentIntegrationState,
  AgentIntegrationsResponse,
  CompanyIntegrationDefinitionView,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/queryKeys";
import { agentIntegrationKeys, agentIntegrationsApi } from "../../../api/agentIntegrations";
import { useForkTranslation } from "../../../i18n";
import { PageSkeleton } from "../../PageSkeleton";
import { AddPermissionPicker } from "./AddPermissionPicker";
import { GrantWizardDialog } from "./GrantWizardDialog";
import { IntegrationCard } from "./IntegrationCard";
import { IntegrationDefinitionDialog } from "./IntegrationDefinitionDialog";
import {
  describeIntegrationError,
  findIntegration,
  isAccessDenied,
  replaceIntegration,
  sortIntegrations,
  summarizeIntegrations,
} from "./integration-status";
import { PermissionBrief, PermissionEnvList, PermissionEvents } from "./PermissionsRail";
import { RevokePermissionDialog } from "./RevokePermissionDialog";
import { RotateKeyDialog } from "./RotateKeyDialog";

interface AgentPermissionsTabProps {
  agentId: string;
  /** The agent's lifecycle status; a closed or unapproved agent cannot get new permissions. */
  agentStatus?: string | null;
}

const SUMMARY_STYLES = {
  connected: { "--sc": "var(--status-task-done)" } as CSSProperties,
  notConnected: { "--sc": "var(--status-task-backlog)" } as CSSProperties,
  problem: { "--sc": "var(--status-task-blocked)" } as CSSProperties,
};

/** Focuses `element` when it is still on the page and can take the focus. */
function tryFocus(element: HTMLElement | null | undefined): boolean {
  if (!element || !element.isConnected) return false;
  element.focus();
  return typeof document !== "undefined" && document.activeElement === element;
}

/**
 * "Yetkiler ve bağlantılar": the one place where an agent's own keys for outside
 * systems are given, tested, renewed and removed, and where a system that is not
 * in the list is defined (owner decision: permissions are defined from inside
 * the agent; every agent has its own key). Members who are not owner or admin
 * only see it.
 */
export function AgentPermissionsTab({ agentId, agentStatus }: AgentPermissionsTabProps) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const titleId = useId();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [wizardKey, setWizardKey] = useState<AgentIntegrationKey | null>(null);
  const [rotateKey, setRotateKey] = useState<AgentIntegrationKey | null>(null);
  const [revokeKey, setRevokeKey] = useState<AgentIntegrationKey | null>(null);
  const [defineOpen, setDefineOpen] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  // The button that opened a dialog; a card button can disappear while the dialog is open
  // (a grant or removal moves the card to the other list).
  const openerRef = useRef<HTMLElement | null>(null);
  // While the wizard is open, closing the picker must not pull the focus out of it.
  const wizardOpenRef = useRef(false);

  /** "Yetki ekle", or the section title when that button is disabled (closed agent). */
  const focusFallback = useCallback(() => {
    if (!tryFocus(addButtonRef.current)) titleRef.current?.focus();
  }, []);

  // Radix would focus the dialog's trigger, and these dialogs have none (they open from
  // several buttons), so the focus fell to <body>. Always take over the close focus.
  const returnFocus = useCallback(
    (event: Event) => {
      event.preventDefault();
      const opener = openerRef.current;
      openerRef.current = null;
      if (!tryFocus(opener)) focusFallback();
    },
    [focusFallback],
  );

  const pickerCloseFocus = useCallback(
    (event: Event) => {
      event.preventDefault();
      if (wizardOpenRef.current) return;
      focusFallback();
    },
    [focusFallback],
  );

  const integrationsQuery = useQuery({
    queryKey: agentIntegrationKeys.agent(agentId),
    queryFn: () => agentIntegrationsApi.listForAgent(agentId),
    enabled: agentId.length > 0,
    retry: (failureCount, error) => !isAccessDenied(error) && failureCount < 2,
  });
  const data = integrationsQuery.data;
  const companyId = data?.companyId ?? null;
  const eventsQuery = useQuery({
    queryKey: agentIntegrationKeys.events(agentId),
    queryFn: () => agentIntegrationsApi.events(agentId),
    enabled: Boolean(companyId),
  });
  const briefQuery = useQuery({
    queryKey: agentIntegrationKeys.brief(agentId),
    queryFn: () => agentIntegrationsApi.brief(agentId),
    enabled: Boolean(companyId),
  });

  const handleStateChange = useCallback(
    (state: AgentIntegrationState) => {
      queryClient.setQueryData<AgentIntegrationsResponse>(agentIntegrationKeys.agent(agentId), (current) =>
        replaceIntegration(current, state),
      );
      void queryClient.invalidateQueries({ queryKey: agentIntegrationKeys.all });
      // A grant, renewal or removal rewrites the agent's environment (a new config revision)
      // and creates or archives company secrets, which the Secrets and Revisions views list.
      void queryClient.invalidateQueries({ queryKey: ["agents", "detail"] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.agents.configRevisions(agentId) });
      void queryClient.invalidateQueries({ queryKey: ["secrets"] });
      void queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    [agentId, queryClient],
  );

  const integrations = useMemo(() => sortIntegrations(data?.integrations ?? []), [data]);
  const granted = integrations.filter((item) => item.grant !== null);
  const notGranted = integrations.filter((item) => item.grant === null);
  const counts = summarizeIntegrations(integrations);
  const canGrant = agentStatus !== "terminated" && agentStatus !== "pending_approval";
  const canManage = data?.canManage ?? false;

  if (integrationsQuery.isLoading) return <PageSkeleton variant="list" />;

  // A failed background refresh keeps the last data (and any open dialog); only a
  // first load without data replaces the section with the error.
  if (!data) {
    const error = describeIntegrationError(integrationsQuery.error);
    return (
      <section aria-labelledby={titleId} className="flex flex-col gap-3">
        <h3 id={titleId} className="text-lg font-semibold text-foreground">
          {t("permissions.title")}
        </h3>
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-sm">
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="flex flex-col gap-1">
            <p className="font-medium text-foreground">{t("permissions.errors.loadTitle")}</p>
            <p className="text-muted-foreground">{t(`permissions.${error.key}`, error.values)}</p>
            {!isAccessDenied(integrationsQuery.error) ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 self-start"
                onClick={() => void integrationsQuery.refetch()}
              >
                {t("common.retry")}
              </Button>
            ) : null}
          </div>
        </div>
      </section>
    );
  }

  const refreshFailed = integrationsQuery.isError;

  // From the picker there is no opener to return to (the picker closes), so the focus
  // falls back to "Yetki ekle".
  const openGrant = (key: AgentIntegrationKey, opener: HTMLElement | null = null) => {
    openerRef.current = opener;
    wizardOpenRef.current = true;
    setPickerOpen(false);
    setWizardKey(key);
  };
  const openRotate = (key: AgentIntegrationKey, opener: HTMLElement) => {
    openerRef.current = opener;
    setRotateKey(key);
  };
  const openRevoke = (key: AgentIntegrationKey, opener: HTMLElement) => {
    openerRef.current = opener;
    setRevokeKey(key);
  };
  // "Başka bir sistem tanımla" from the picker: the form replaces the picker.
  const openDefine = () => {
    wizardOpenRef.current = true;
    setPickerOpen(false);
    setDefineOpen(true);
  };
  // A new system shows up for every agent; this agent goes straight on to give it.
  const handleDefined = async (definition: CompanyIntegrationDefinitionView) => {
    void queryClient.invalidateQueries({ queryKey: agentIntegrationKeys.all });
    await integrationsQuery.refetch();
    if (canGrant) {
      wizardOpenRef.current = true;
      setWizardKey(definition.key);
    }
  };

  return (
    <section aria-labelledby={titleId} className="@container flex flex-col gap-6">
      <div className="flex flex-col gap-6 @4xl:flex-row @4xl:items-start">
        <div className="@container/main flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-2">
              <h3 ref={titleRef} id={titleId} tabIndex={-1} className="text-lg font-semibold text-foreground outline-none">
                {t("permissions.title")}
              </h3>
              <ul
                aria-label={t("permissions.summary.label")}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-foreground"
              >
                <li className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="status-fill size-2 rounded-full" style={SUMMARY_STYLES.connected} />
                  {t("permissions.summary.connected", { count: counts.connected })}
                </li>
                <li className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="status-fill size-2 rounded-full" style={SUMMARY_STYLES.notConnected} />
                  {t("permissions.summary.notConnected", { count: counts.notConnected })}
                </li>
                <li className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="status-fill size-2 rounded-full"
                    style={counts.problem > 0 ? SUMMARY_STYLES.problem : SUMMARY_STYLES.notConnected}
                  />
                  <span className={counts.problem > 0 ? "font-medium text-destructive" : undefined}>
                    {t("permissions.summary.problem", { count: counts.problem })}
                  </span>
                </li>
              </ul>
            </div>
            {canManage ? (
              <Button
                ref={addButtonRef}
                type="button"
                size="lg"
                className="min-h-11 sm:min-h-10"
                disabled={!canGrant}
                onClick={() => setPickerOpen(true)}
              >
                <Plus aria-hidden="true" />
                {t("permissions.add")}
              </Button>
            ) : null}
          </div>

          {refreshFailed ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm"
            >
              <p className="inline-flex min-w-0 items-start gap-2 text-foreground">
                <RefreshCw aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                {t("permissions.errors.refreshFailed")}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void integrationsQuery.refetch()}>
                {t("common.retry")}
              </Button>
            </div>
          ) : null}

          {!canManage ? (
            <p role="status" className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-foreground">
              <Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              {t("permissions.readOnly")}
            </p>
          ) : null}

          {canManage && !canGrant ? (
            <p role="status" className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-foreground">
              {agentStatus === "terminated"
                ? t("permissions.agentState.terminated")
                : t("permissions.agentState.pendingApproval")}
            </p>
          ) : null}

          <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm leading-relaxed text-muted-foreground">
            <KeyRound aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div className="flex flex-col gap-1">
              <p>{t("permissions.note.ownKeys")}</p>
              <p>{t("permissions.note.onlyHere")}</p>
            </div>
          </div>

          {granted.length > 0 ? (
            <div className="flex flex-col gap-4">
              {granted.map((integration) => (
                <IntegrationCard
                  key={integration.key}
                  integration={integration}
                  canGrant={canGrant}
                  canManage={canManage}
                  onGrant={(opener) => openGrant(integration.key, opener)}
                  onRotate={(opener) => openRotate(integration.key, opener)}
                  onRevoke={(opener) => openRevoke(integration.key, opener)}
                  onStateChange={handleStateChange}
                />
              ))}
            </div>
          ) : null}

          {notGranted.length > 0 ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <h4 className="text-sm font-semibold text-foreground">{t("permissions.card.notConnectedTitle")}</h4>
                <p className="text-sm text-muted-foreground">{t("permissions.card.notConnectedIntro")}</p>
              </div>
              <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2">
                {notGranted.map((integration) => (
                  <IntegrationCard
                    key={integration.key}
                    integration={integration}
                    canGrant={canGrant}
                    canManage={canManage}
                    onGrant={(opener) => openGrant(integration.key, opener)}
                    onRotate={(opener) => openRotate(integration.key, opener)}
                    onRevoke={(opener) => openRevoke(integration.key, opener)}
                    onStateChange={handleStateChange}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <aside aria-label={t("permissions.railLabel")} className="flex w-full flex-col gap-4 @4xl:w-80 @4xl:shrink-0">
          <PermissionBrief brief={briefQuery.data} isLoading={briefQuery.isLoading} isError={briefQuery.isError} />
          <PermissionEnvList integrations={integrations} />
          <PermissionEvents
            agentId={agentId}
            activity={eventsQuery.data}
            isLoading={eventsQuery.isLoading}
            isError={eventsQuery.isError}
          />
        </aside>
      </div>

      <AddPermissionPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        integrations={notGranted}
        onPick={(key) => openGrant(key)}
        onDefine={canManage ? openDefine : undefined}
        onCloseAutoFocus={pickerCloseFocus}
      />
      <IntegrationDefinitionDialog
        open={defineOpen}
        onOpenChange={(open) => {
          setDefineOpen(open);
          if (!open && wizardKey === null) wizardOpenRef.current = false;
        }}
        companyId={data.companyId}
        definition={null}
        systems={integrations}
        intent="grant"
        onSaved={(definition) => void handleDefined(definition)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (wizardOpenRef.current) return;
          focusFallback();
        }}
      />
      <GrantWizardDialog
        open={wizardKey !== null}
        onOpenChange={(open) => {
          if (open) return;
          wizardOpenRef.current = false;
          setWizardKey(null);
        }}
        agentId={agentId}
        agentName={data.agentName}
        integration={findIntegration(data, wizardKey)}
        onStateChange={handleStateChange}
        onCloseAutoFocus={returnFocus}
      />
      <RotateKeyDialog
        open={rotateKey !== null}
        onOpenChange={(open) => {
          if (!open) setRotateKey(null);
        }}
        integration={findIntegration(data, rotateKey)}
        onStateChange={handleStateChange}
        onCloseAutoFocus={returnFocus}
      />
      <RevokePermissionDialog
        open={revokeKey !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeKey(null);
        }}
        integration={findIntegration(data, revokeKey)}
        onRevoked={handleStateChange}
        onCloseAutoFocus={returnFocus}
      />
    </section>
  );
}
