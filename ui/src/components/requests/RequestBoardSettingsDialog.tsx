import { useEffect, useId, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  REQUEST_AUTO_CLOSE_DAYS_MAX,
  REQUEST_AUTO_CLOSE_DAYS_MIN,
  type RequestBoardSettings,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { agentsApi } from "../../api/agents";
import { requestKeys, requestsApi } from "../../api/requests";
import { useToastActions } from "../../context/ToastContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";

interface RequestBoardSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  settings: RequestBoardSettings | null;
}

/** Owners and admins pick the request assistant and the agent that opens the tasks (fork, Talepler). */
export function RequestBoardSettingsDialog({ open, onOpenChange, companyId, settings }: RequestBoardSettingsDialogProps) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const formId = useId();
  const [intakeAgentId, setIntakeAgentId] = useState("");
  const [plannerAgentId, setPlannerAgentId] = useState("");
  const [autoCloseDays, setAutoCloseDays] = useState("3");
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!open) return;
    setIntakeAgentId(settings?.intakeAgent?.id ?? "");
    setPlannerAgentId(settings?.plannerAgent?.id ?? "");
    setAutoCloseDays(String(settings?.autoCloseDays ?? 3));
    setMissing(false);
  }, [open, settings]);

  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: open && Boolean(companyId),
  });
  const agents = (agentsQuery.data ?? []).filter((agent) => agent.status !== "terminated");

  const save = useMutation({
    mutationFn: () =>
      requestsApi.updateSettings(companyId, {
        intakeAgentId,
        plannerAgentId,
        autoCloseDays: Math.min(REQUEST_AUTO_CLOSE_DAYS_MAX, Math.max(REQUEST_AUTO_CLOSE_DAYS_MIN, Math.round(Number(autoCloseDays) || 3))),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: requestKeys.company(companyId) });
      pushToast({ title: t("requests.settingsForm.saved"), tone: "success" });
      onOpenChange(false);
    },
    onError: (error) => {
      pushToast({ title: t("requests.settingsForm.error"), body: error instanceof Error ? error.message : undefined, tone: "error" });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!intakeAgentId || !plannerAgentId) {
      setMissing(true);
      return;
    }
    save.mutate();
  }

  const agentOptions = agents.map((agent) => (
    <option key={agent.id} value={agent.id}>
      {agent.status === "paused" ? t("requests.settingsForm.paused", { name: agent.name }) : agent.name}
    </option>
  ));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("requests.settingsForm.title")}</DialogTitle>
          <DialogDescription>{t("requests.settingsForm.intro")}</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${formId}-intake`}>{t("requests.settingsForm.intake")}</Label>
            <NativeSelect
              id={`${formId}-intake`}
              value={intakeAgentId}
              aria-describedby={`${formId}-intake-hint`}
              onChange={(event) => setIntakeAgentId(event.target.value)}
            >
              <option value="">{t("requests.settingsForm.none")}</option>
              {agentOptions}
            </NativeSelect>
            <p id={`${formId}-intake-hint`} className="text-xs text-muted-foreground">
              {t("requests.settingsForm.intakeHint")}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${formId}-planner`}>{t("requests.settingsForm.planner")}</Label>
            <NativeSelect
              id={`${formId}-planner`}
              value={plannerAgentId}
              aria-describedby={`${formId}-planner-hint`}
              onChange={(event) => setPlannerAgentId(event.target.value)}
            >
              <option value="">{t("requests.settingsForm.none")}</option>
              {agentOptions}
            </NativeSelect>
            <p id={`${formId}-planner-hint`} className="text-xs text-muted-foreground">
              {t("requests.settingsForm.plannerHint")}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${formId}-days`}>{t("requests.settingsForm.autoClose")}</Label>
            <Input
              id={`${formId}-days`}
              type="number"
              inputMode="numeric"
              min={REQUEST_AUTO_CLOSE_DAYS_MIN}
              max={REQUEST_AUTO_CLOSE_DAYS_MAX}
              value={autoCloseDays}
              aria-describedby={`${formId}-days-hint`}
              onChange={(event) => setAutoCloseDays(event.target.value)}
              className="sm:max-w-32"
            />
            <p id={`${formId}-days-hint`} className="text-xs text-muted-foreground">
              {t("requests.settingsForm.autoCloseHint")}
            </p>
          </div>
          {missing ? (
            <p role="alert" className="text-sm text-destructive">
              {t("requests.settingsForm.bothRequired")}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("requests.form.cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t("requests.settingsForm.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
