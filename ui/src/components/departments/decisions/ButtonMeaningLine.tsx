import { useForkTranslation } from "../../../i18n";
import type { ButtonMeaning } from "./decision-card-model";

/**
 * E2: one plain line right under a card's yes / no buttons when the agent
 * named them itself, so "Submitted" says what it confirms
 * (`buttonMeaningOf`). The buttons point to it with `aria-describedby`.
 */
export function ButtonMeaningLine({ id, meaning }: { id: string; meaning: ButtonMeaning }) {
  const { t } = useForkTranslation();
  const text = meaning.fromCard
    ? t("decisionCenter.card.buttonMeaning.fromCard", {
        accept: meaning.accept.label,
        ifYes: meaning.accept.outcome,
        reject: meaning.reject.label,
        ifNo: meaning.reject.outcome,
      })
    : t("decisionCenter.card.buttonMeaning.plain", { accept: meaning.accept.label, reject: meaning.reject.label });
  return (
    <p id={id} data-testid="decision-button-meaning" className="max-w-2xl break-words text-sm leading-relaxed text-muted-foreground">
      {text}
    </p>
  );
}
