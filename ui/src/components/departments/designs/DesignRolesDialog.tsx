import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DesignDecisionCategory, ProjectDesignRoles } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { agentsApi } from "../../../api/agents";
import { creativeKeys } from "../../../api/creative";
import { designScreenKeys, designScreensApi } from "../../../api/designScreens";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { designErrorText } from "./design-model";

const CATEGORIES: readonly DesignDecisionCategory[] = ["design", "technical"];

interface DesignRolesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  projectId: string;
  roles: ProjectDesignRoles;
}

interface RolesDraft {
  designerAgentId: string;
  builderAgentId: string;
  decisionCategory: DesignDecisionCategory;
  designSiteUrl: string;
}

function draftOf(roles: ProjectDesignRoles): RolesDraft {
  return {
    designerAgentId: roles.designer?.id ?? "",
    builderAgentId: roles.builder?.id ?? "",
    decisionCategory: roles.decisionCategory,
    designSiteUrl: roles.designSiteUrl ?? "",
  };
}

/** Owners and admins: the product's designer and builder, how its designs are decided, and its design site. */
export function DesignRolesDialog({ open, onOpenChange, companyId, projectId, roles }: DesignRolesDialogProps) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const designerId = useId();
  const builderId = useId();
  const siteId = useId();
  const [draft, setDraft] = useState<RolesDraft>(() => draftOf(roles));

  useEffect(() => {
    if (open) setDraft(draftOf(roles));
  }, [open, roles]);

  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: open && Boolean(companyId),
  });
  const agents = useMemo(
    () =>
      (agentsQuery.data ?? [])
        .filter((agent) => agent.status !== "terminated")
        .map((agent) => ({ id: agent.id, name: agent.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [agentsQuery.data],
  );
  const site = draft.designSiteUrl.trim();
  const siteInvalid = site.length > 0 && !/^https?:\/\/\S+$/i.test(site);

  const save = useMutation({
    mutationFn: () =>
      designScreensApi.setRoles(projectId, {
        designerAgentId: draft.designerAgentId || null,
        builderAgentId: draft.builderAgentId || null,
        decisionCategory: draft.decisionCategory,
        designSiteUrl: site.length > 0 ? site : null,
      }),
    onSuccess: async () => {
      pushToast({ title: t("designs.roles.saved"), tone: "success" });
      onOpenChange(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: designScreenKeys.all }),
        queryClient.invalidateQueries({ queryKey: creativeKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
      ]);
    },
  });
  const failure = save.isError ? designErrorText(save.error) : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (siteInvalid) return;
    save.mutate();
  };

  const agentSelect = (id: string, label: string, value: string, onChange: (value: string) => void) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} className="min-h-11 w-full md:min-h-9" onChange={(event) => onChange(event.target.value)}>
        <option value="">{t("designs.roles.none")}</option>
        {agents.map((agent) => (
          <option key={agent.id} value={agent.id}>
            {agent.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("designs.roles.title")}</DialogTitle>
          <DialogDescription>{t("designs.roles.description")}</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          {agentsQuery.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {t("designs.roles.agentsError")}
            </p>
          ) : null}
          {agentSelect(designerId, t("designs.roles.designer"), draft.designerAgentId, (value) =>
            setDraft((current) => ({ ...current, designerAgentId: value })),
          )}
          {agentSelect(builderId, t("designs.roles.builder"), draft.builderAgentId, (value) =>
            setDraft((current) => ({ ...current, builderAgentId: value })),
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-foreground">{t("designs.roles.decision")}</legend>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("designs.roles.decision")}>
              {CATEGORIES.map((category) => (
                <label
                  key={category}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm transition-colors",
                    draft.decisionCategory === category ? "border-foreground bg-accent" : "border-border hover:bg-accent/50",
                  )}
                >
                  <input
                    type="radio"
                    name="design-roles-decision"
                    value={category}
                    checked={draft.decisionCategory === category}
                    onChange={() => setDraft((current) => ({ ...current, decisionCategory: category }))}
                  />
                  <span className="text-foreground">{t(`designs.roles.decision_${category}`)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={siteId}>{t("designs.roles.site")}</Label>
            <Input
              id={siteId}
              type="url"
              inputMode="url"
              value={draft.designSiteUrl}
              maxLength={500}
              placeholder="https://"
              aria-invalid={siteInvalid || undefined}
              aria-describedby={`${siteId}-help`}
              className="min-h-11 md:min-h-9"
              onChange={(event) => setDraft((current) => ({ ...current, designSiteUrl: event.target.value }))}
            />
            <p id={`${siteId}-help`} className={siteInvalid ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
              {siteInvalid ? t("designs.roles.siteInvalid") : t("designs.roles.siteHelp")}
            </p>
          </div>
          <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
            {roles.coordinator
              ? t("designs.roles.coordinator", { name: roles.coordinator.name })
              : t("designs.roles.noCoordinator")}
          </p>
          {failure ? (
            <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              {t(failure.key, failure.values)}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" className="min-h-11" disabled={save.isPending || siteInvalid}>
              {save.isPending ? t("designs.roles.saving") : t("designs.roles.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
