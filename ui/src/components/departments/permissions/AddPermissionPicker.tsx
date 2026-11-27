import { Plus } from "lucide-react";
import type { AgentIntegrationKey, AgentIntegrationState } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useForkTranslation } from "../../../i18n";
import { isCompanyDefined, localizedText, permissionLanguage } from "./integration-status";
import { CompanySystemBadge, IntegrationTile } from "./IntegrationVisuals";

interface AddPermissionPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Systems this agent has no permission for yet (built-in and the company's own). */
  integrations: AgentIntegrationState[];
  onPick: (key: AgentIntegrationKey) => void;
  /** "Başka bir sistem tanımla": opens the form for a system that is not in the list. */
  onDefine?: () => void;
  /** Where the focus goes when the picker closes ("Yetki ekle", unless the wizard just opened). */
  onCloseAutoFocus?: (event: Event) => void;
}

/** "Yetki ekle": the systems not granted yet; picking one opens the four-step wizard. */
export function AddPermissionPicker({
  open,
  onOpenChange,
  integrations,
  onPick,
  onDefine,
  onCloseAutoFocus,
}: AddPermissionPickerProps) {
  const { t, i18n } = useForkTranslation();
  const language = permissionLanguage(i18n.language);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-(--sz-calc-18) flex-col overflow-hidden sm:max-w-xl"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader className="pr-8">
          <DialogTitle>{t("permissions.picker.title")}</DialogTitle>
          <DialogDescription>{t("permissions.picker.description")}</DialogDescription>
        </DialogHeader>
        {integrations.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("permissions.picker.empty")}</p>
        ) : (
          <ul aria-label={t("permissions.picker.listLabel")} className="-mx-2 flex min-h-0 flex-col overflow-y-auto">
            {integrations.map((integration) => {
              const purpose = localizedText(integration.purpose, language);
              return (
                <li
                  key={integration.key}
                  className="flex items-center gap-3 border-t border-border px-2 py-3 first:border-t-0"
                >
                  <IntegrationTile integrationKey={integration.key} status="not_connected" />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-semibold text-foreground">{integration.name}</span>
                      {isCompanyDefined(integration) ? <CompanySystemBadge /> : null}
                    </span>
                    <span className="text-xs leading-relaxed text-muted-foreground">
                      {purpose ? `${purpose} · ` : null}
                      {t(`permissions.keyType.${integration.keyType}`)}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 sm:min-h-9"
                    aria-label={t("permissions.picker.chooseLabel", { name: integration.name })}
                    onClick={() => onPick(integration.key)}
                  >
                    {t("permissions.picker.choose")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {onDefine ? (
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" className="min-h-11 self-start sm:min-h-9" onClick={onDefine}>
              <Plus aria-hidden="true" />
              {t("permissions.picker.define")}
            </Button>
            <p className="text-xs text-muted-foreground">{t("permissions.picker.defineHint")}</p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
