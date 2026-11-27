import { useId, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { AgentIntegrationCatalogEntry, CompanyIntegrationDefinitionView } from "@paperclipai/shared";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { agentIntegrationKeys, agentIntegrationsApi } from "../../../api/agentIntegrations";
import { IntegrationDefinitionDialog } from "../../../components/departments/permissions/IntegrationDefinitionDialog";
import { holdWhileBusy } from "../../../components/departments/permissions/grant-wizard";
import {
  describeIntegrationError,
  type PermissionMessage,
} from "../../../components/departments/permissions/integration-status";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";

interface DefinitionsSectionProps {
  companyId: string;
  definitions: CompanyIntegrationDefinitionView[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  canManage: boolean;
  /** The company's catalog, to refuse a variable name another system uses. */
  systems: readonly AgentIntegrationCatalogEntry[];
  showArchived: boolean;
  onShowArchivedChange: (value: boolean) => void;
}

/**
 * "Tanımlı sistemler": the company's own systems. A defined system shows in
 * every agent's "Yetki ekle" list. Owners and admins define, edit and archive;
 * a system an agent holds is not archived until that permission is taken back.
 */
export function DefinitionsSection({
  companyId,
  definitions,
  isLoading,
  error,
  onRetry,
  canManage,
  systems,
  showArchived,
  onShowArchivedChange,
}: DefinitionsSectionProps) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const titleId = useId();
  const archivedToggleId = useId();
  const [editing, setEditing] = useState<CompanyIntegrationDefinitionView | null | "new">(null);
  const [archiving, setArchiving] = useState<CompanyIntegrationDefinitionView | null>(null);
  const newButtonRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: agentIntegrationKeys.all });
    void queryClient.invalidateQueries({ queryKey: ["departments"] });
  };

  const returnFocus = (event: Event) => {
    event.preventDefault();
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener?.isConnected) opener.focus();
    else newButtonRef.current?.focus();
  };

  const list = definitions ?? [];
  const loadError = error ? describeIntegrationError(error) : null;

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("permissions.overview.definitions.title")}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("permissions.overview.definitions.intro")}</p>
        </div>
        {canManage ? (
          <Button
            ref={newButtonRef}
            type="button"
            className="min-h-11 sm:min-h-9"
            onClick={(event) => {
              openerRef.current = event.currentTarget;
              setEditing("new");
            }}
          >
            <Plus aria-hidden="true" />
            {t("permissions.overview.definitions.new")}
          </Button>
        ) : null}
      </div>

      {!canManage ? <p className="text-sm text-muted-foreground">{t("permissions.overview.definitions.readOnly")}</p> : null}

      <div className="flex min-h-11 items-center gap-2 sm:min-h-0">
        <Checkbox
          id={archivedToggleId}
          checked={showArchived}
          onCheckedChange={(checked) => onShowArchivedChange(checked === true)}
        />
        <Label htmlFor={archivedToggleId}>{t("permissions.overview.definitions.showArchived")}</Label>
      </div>

      {isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4 text-sm">
          <p className="text-destructive">{t(`permissions.${loadError.key}`, loadError.values)}</p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
      {!isLoading && !loadError && list.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          {t("permissions.overview.definitions.empty")}
        </p>
      ) : null}

      {list.length > 0 ? (
        <ul aria-label={t("permissions.overview.definitions.listLabel")} className="flex flex-col gap-3">
          {list.map((definition) => {
            const archived = definition.archivedAt !== null;
            return (
              <li key={definition.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground">{definition.name}</h3>
                      {archived ? (
                        <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                          {t("permissions.overview.definitions.archivedBadge")}
                        </span>
                      ) : null}
                    </span>
                    {definition.description ? (
                      <p className="text-sm text-muted-foreground">{definition.description}</p>
                    ) : null}
                  </div>
                  {canManage && !archived ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11 sm:min-h-9"
                        aria-label={t("permissions.overview.definitions.editLabel", { name: definition.name })}
                        onClick={(event) => {
                          openerRef.current = event.currentTarget;
                          setEditing(definition);
                        }}
                      >
                        {t("permissions.overview.definitions.edit")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive sm:min-h-9"
                        aria-label={t("permissions.overview.definitions.archiveLabel", { name: definition.name })}
                        onClick={(event) => {
                          openerRef.current = event.currentTarget;
                          setArchiving(definition);
                        }}
                      >
                        {t("permissions.overview.definitions.archive")}
                      </Button>
                    </div>
                  ) : null}
                </div>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-4 sm:gap-y-2">
                  <dt className="text-muted-foreground">{t("permissions.overview.definitions.key")}</dt>
                  <dd className="mb-2 font-mono text-xs break-all text-foreground sm:col-span-3 sm:mb-0">{definition.key}</dd>
                  <dt className="text-muted-foreground">{t("permissions.overview.definitions.variables")}</dt>
                  <dd className="mb-2 text-foreground sm:col-span-3 sm:mb-0">
                    {definition.envVars.length === 0 ? (
                      t("permissions.overview.definitions.noVariables")
                    ) : (
                      <span className="font-mono text-xs break-words">
                        {definition.envVars
                          .map((envVar) => (envVar.required ? envVar.name : `${envVar.name} (${t("permissions.card.optional")})`))
                          .join(", ")}
                      </span>
                    )}
                  </dd>
                  <dt className="text-muted-foreground">{t("permissions.overview.definitions.renewal")}</dt>
                  <dd className="mb-2 text-foreground sm:col-span-3 sm:mb-0">
                    {definition.renewDays
                      ? t("permissions.card.renewEvery", { count: definition.renewDays })
                      : t("permissions.card.noExpiry")}
                  </dd>
                  {!archived ? (
                    <>
                      <dt className="text-muted-foreground">{t("permissions.overview.matrix.agent")}</dt>
                      <dd className="text-foreground sm:col-span-3">
                        {definition.agents.length > 0
                          ? `${t("permissions.overview.definitions.holders", { count: definition.agents.length })} · ${definition.agents
                            .map((agent) => agent.name)
                            .join(", ")}`
                          : t("permissions.overview.definitions.holdersNone")}
                      </dd>
                    </>
                  ) : null}
                </dl>
              </li>
            );
          })}
        </ul>
      ) : null}

      <IntegrationDefinitionDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        companyId={companyId}
        definition={editing === "new" ? null : editing}
        systems={systems}
        onSaved={refresh}
        onCloseAutoFocus={returnFocus}
      />
      <ArchiveDefinitionDialog
        definition={archiving}
        onClose={() => setArchiving(null)}
        onArchived={refresh}
        onCloseAutoFocus={returnFocus}
      />
    </section>
  );
}

function ArchiveDefinitionDialog({
  definition,
  onClose,
  onArchived,
  onCloseAutoFocus,
}: {
  definition: CompanyIntegrationDefinitionView | null;
  onClose: () => void;
  onArchived: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const [error, setError] = useState<PermissionMessage | null>(null);
  const held = (definition?.agents.length ?? 0) > 0;

  const archive = useMutation({
    mutationFn: (id: string) => agentIntegrationsApi.archiveDefinition(id),
    onMutate: () => setError(null),
    onSuccess: (archived) => {
      pushToast({ title: t("permissions.overview.definitions.archived", { name: archived.name }), tone: "success" });
      onArchived();
      onClose();
    },
    onError: (failure) => setError(describeIntegrationError(failure)),
  });

  return (
    <AlertDialog
      open={definition !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null);
          onClose();
        }
      }}
    >
      {definition ? (
        <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus} onEscapeKeyDown={holdWhileBusy(archive.isPending)}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("permissions.overview.definitions.archiveTitle", { name: definition.name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {held
                ? t("permissions.overview.definitions.archiveHeld", {
                    agents: definition.agents.map((agent) => agent.name).join(", "),
                  })
                : t("permissions.overview.definitions.archiveText")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? (
            <div role="alert" className="flex flex-col gap-1 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <p className="font-medium">{t("permissions.overview.definitions.archiveFailed")}</p>
              <p>{t(`permissions.${error.key}`, error.values)}</p>
            </div>
          ) : null}
          <AlertDialogFooter className="sm:justify-between">
            <AlertDialogCancel className="min-h-11 sm:min-h-10" disabled={archive.isPending}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11 sm:min-h-10"
              disabled={archive.isPending || held}
              onClick={() => archive.mutate(definition.id)}
            >
              {archive.isPending
                ? t("permissions.overview.definitions.archiving")
                : t("permissions.overview.definitions.archiveConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}
