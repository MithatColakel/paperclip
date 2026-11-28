import { DECISION_DETAIL_SIMILAR_DAYS, type DecisionDetailSimilar } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../../i18n";
import { ToneChip } from "../../creative/CreativeChips";
import { DecisionAnswerText } from "./DecisionAnswerText";
import { DetailSection } from "./DetailSection";
import { decisionDetailHref, formatWhen, outcomeLabelKey, outcomeTone } from "./decision-detail-model";

/** "Benzer kararlar": answered decisions of the same room and type, newest first. */
export function SimilarDecisionsSection({ similar }: { similar: DecisionDetailSimilar[] }) {
  const { t, i18n } = useForkTranslation();

  return (
    <DetailSection
      title={t("decisionDetail.similar.title")}
      subtitle={t("decisionDetail.similar.subtitle", { days: DECISION_DETAIL_SIMILAR_DAYS })}
    >
      {similar.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("decisionDetail.similar.empty")}</p>
      ) : (
        <ul className="flex flex-col">
          {similar.map((entry) => (
            <li key={entry.subjectId} className="flex flex-col gap-1 border-t border-border py-2.5 text-sm first:border-t-0 first:pt-0">
              <Link
                to={decisionDetailHref(entry.subjectKind, entry.subjectId)}
                className="break-words font-medium text-foreground underline-offset-4 hover:underline"
              >
                {entry.question ?? t("decisionDetail.untitled")}
              </Link>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <ToneChip tone={outcomeTone(entry.outcome)}>{t(outcomeLabelKey(entry.outcome))}</ToneChip>
                {entry.answeredAt ? <span>{formatWhen(entry.answeredAt, i18n.language)}</span> : null}
                {entry.answeredByName ? <span>{t("decisionDetail.similar.by", { name: entry.answeredByName })}</span> : null}
              </span>
              <DecisionAnswerText answer={entry.answer} className="text-xs text-muted-foreground" />
              {entry.note ? (
                <p className="whitespace-pre-line break-words text-xs text-muted-foreground">
                  {t("decisionDetail.similar.note", { note: entry.note })}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </DetailSection>
  );
}
