import type { DesignProposalIntent } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";

/**
 * Fork (design fix, owner 2026-12-03): one line under a design card's buttons
 * that says what a "no" does. A fix does not close: the reason goes to the
 * designer, who makes the next version, and an approval makes it the
 * screen's current design. A design change (or a proposal made before
 * intents) may close.
 */
export function DesignRejectHint({ id, intent }: { id: string; intent: DesignProposalIntent | null | undefined }) {
  const { t } = useForkTranslation();
  return (
    <p id={id} data-testid="design-reject-hint" className="text-xs leading-snug text-muted-foreground">
      {t(intent === "fix" ? "decisionCenter.card.designFixHint" : "decisionCenter.card.designChangeHint")}
    </p>
  );
}
