import { Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDialogActions } from "../../../context/DialogContext";
import { useForkTranslation } from "../../../i18n";
import { onboardingStepForCompany } from "../../../lib/onboarding-route";
import { useViewerIsOwnerOrAdmin } from "./useCanSetUpRooms";

/**
 * Fork (UI tour A1): on Bina, a company with no agents gets this card. For the
 * company's owners and admins it opens Paperclip's own onboarding wizard at its
 * agent step for this company (the old dashboard opened the same wizard by
 * itself); everyone else reads that the owner adds the first agent, as the
 * wizard would refuse them. Mounted only when the company has no agents;
 * nothing shows while the viewer's role loads.
 */
export function FirstAgentCard({ companyId }: { companyId: string }) {
  const { t } = useForkTranslation();
  const { openOnboarding } = useDialogActions();
  const canAdd = useViewerIsOwnerOrAdmin(companyId);
  if (canAdd === null) return null;
  return (
    <section
      aria-labelledby="first-agent-title"
      data-testid="first-agent-card"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted">
          <Bot aria-hidden="true" className="size-5 text-muted-foreground" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="first-agent-title" className="text-base font-semibold text-foreground">
            {canAdd ? t("nav2.firstAgent.title") : t("nav2.firstAgent.titleOther")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {canAdd ? t("nav2.firstAgent.text") : t("nav2.firstAgent.ownerAdds")}
          </p>
        </div>
      </div>
      {canAdd ? (
        <Button
          type="button"
          className="min-h-11 shrink-0 sm:min-h-9"
          onClick={() => openOnboarding({ companyId, initialStep: onboardingStepForCompany() })}
        >
          {t("nav2.firstAgent.action")}
        </Button>
      ) : null}
    </section>
  );
}
