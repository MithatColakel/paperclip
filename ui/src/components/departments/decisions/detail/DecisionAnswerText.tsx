import type { DecisionDetailAnswer } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../../i18n";

/**
 * What was chosen on a card whose answer is more than yes or no: the chosen
 * options of a question card ("Seçilen: B") and each item's verdict of an
 * item list ("Ekran 2: Reddedildi · Neden: …"). The labels are the card's own.
 */
export function DecisionAnswerText({ answer, className }: { answer: DecisionDetailAnswer | null | undefined; className?: string }) {
  const { t } = useForkTranslation();
  const choices = answer?.choices ?? [];
  const verdicts = answer?.verdicts ?? [];
  if (choices.length === 0 && verdicts.length === 0) return null;

  return (
    <ul className={cn("flex flex-col gap-1 text-sm leading-relaxed", className)}>
      {choices.map((choice, index) => (
        <li key={`choice-${index}`} className="break-words">
          {choice.question && choices.length > 1 ? (
            <span className="block text-xs text-muted-foreground">{choice.question}</span>
          ) : null}
          {choice.labels.length > 0 ? (
            <span className="block">{t("decisionDetail.answer.chosen", { labels: choice.labels.join(", ") })}</span>
          ) : null}
          {choice.otherText ? (
            <span className="block whitespace-pre-line">{t("decisionDetail.answer.typed", { text: choice.otherText })}</span>
          ) : null}
        </li>
      ))}
      {verdicts.map((entry, index) => (
        <li key={`verdict-${index}`} className="break-words">
          {t("decisionDetail.answer.verdict", {
            label: entry.label,
            verdict: t(`decisionDetail.answer.verdicts.${entry.verdict}`),
          })}
          {entry.reason ? (
            <span className="block whitespace-pre-line text-muted-foreground">
              {t("decisionDetail.answer.reason", { reason: entry.reason })}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
