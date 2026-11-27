import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { isKeylessAgentIntegration, type AgentIntegrationState } from "@paperclipai/shared";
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
import { agentIntegrationsApi } from "../../../api/agentIntegrations";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { holdWhileBusy } from "./grant-wizard";
import { describeIntegrationError, type PermissionMessage } from "./integration-status";

interface RevokePermissionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  integration: AgentIntegrationState | null;
  onRevoked: (state: AgentIntegrationState) => void;
  /** Where the focus goes when the dialog closes (the opener may be gone by then). */
  onCloseAutoFocus?: (event: Event) => void;
}

/** "Yetkiyi kaldır": asks once, then takes the permission (and its key) away from the agent. */
export function RevokePermissionDialog({
  open,
  onOpenChange,
  integration,
  onRevoked,
  onCloseAutoFocus,
}: RevokePermissionDialogProps) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const [error, setError] = useState<PermissionMessage | null>(null);
  const grantId = integration?.grant?.id ?? null;
  const keyless = integration ? isKeylessAgentIntegration(integration) : false;

  const revoke = useMutation({
    mutationFn: (id: string) => agentIntegrationsApi.revoke(id),
    onSuccess: (response) => {
      onRevoked(response.integration);
      pushToast({
        title: keyless ? t("permissions.revoke.doneKeyless") : t("permissions.revoke.doneKeyed"),
        tone: "success",
      });
      setError(null);
      onOpenChange(false);
    },
    onError: (failure) => setError(describeIntegrationError(failure)),
  });

  return (
    <AlertDialog
      open={open && grantId !== null}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      {integration && grantId ? (
        <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus} onEscapeKeyDown={holdWhileBusy(revoke.isPending)}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("permissions.revoke.title", { name: integration.name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {keyless ? t("permissions.revoke.keylessText") : t("permissions.revoke.keyedText")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? (
            <div role="alert" className="flex flex-col gap-1 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <p className="font-medium">{t("permissions.revoke.failed")}</p>
              <p>{t(`permissions.${error.key}`, error.values)}</p>
            </div>
          ) : null}
          <AlertDialogFooter className="sm:justify-between">
            <AlertDialogCancel className="min-h-11 sm:min-h-10" disabled={revoke.isPending}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11 sm:min-h-10"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(grantId)}
            >
              {revoke.isPending ? t("permissions.revoke.removing") : t("permissions.revoke.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}
