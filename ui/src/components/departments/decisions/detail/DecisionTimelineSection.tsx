import type { DecisionTimelineEntry } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../../i18n";
import { ToneChip } from "../../creative/CreativeChips";
import { DecisionAnswerText } from "./DecisionAnswerText";
import { DetailSection } from "./DetailSection";
import { decisionDetailHref, formatWhen, outcomeLabelKey, outcomeTone, personName } from "./decision-detail-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The main line of a step. */
function stepTitle(t: Translate, entry: DecisionTimelineEntry): string {
  if (entry.kind === "task_assigned") {
    return entry.assignee
      ? t("decisionDetail.timeline.task_assigned", { name: personName(t, entry.assignee) })
      : t("decisionDetail.timeline.task_unassigned");
  }
  return t(`decisionDetail.timeline.${entry.kind}`);
}

/** Steps that end with an outcome chip (or "Bekliyor" while an earlier one is still open). */
const OUTCOME_STEPS = new Set<DecisionTimelineEntry["kind"]>(["earlier_decision", "answered", "closed"]);

/**
 * "Nasıl buraya geldi": the task, its assignment, earlier decisions, the
 * card, the time running out, the escalation and the answer (or the card
 * closing without one).
 */
export function DecisionTimelineSection({ timeline }: { timeline: DecisionTimelineEntry[] }) {
  const { t, i18n } = useForkTranslation();

  return (
    <DetailSection title={t("decisionDetail.timeline.title")}>
      {timeline.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("decisionDetail.timeline.empty")}</p>
      ) : (
        <ol className="flex flex-col">
          {timeline.map((entry, index) => {
            const decision = entry.decision;
            const outcome = entry.outcome ?? decision?.outcome ?? null;
            return (
              <li
                key={`${entry.kind}-${entry.at}-${index}`}
                className="flex flex-col gap-1 border-l-2 border-border py-2 pl-4 sm:flex-row sm:gap-4"
              >
                <time dateTime={entry.at} className="shrink-0 text-xs text-muted-foreground sm:w-32 sm:pt-0.5">
                  {formatWhen(entry.at, i18n.language)}
                </time>
                <div className="flex min-w-0 flex-col gap-1 text-sm">
                  <span className="flex flex-wrap items-center gap-2 text-foreground">
                    <span className="font-medium">{stepTitle(t, entry)}</span>
                    {OUTCOME_STEPS.has(entry.kind) ? (
                      outcome ? (
                        <ToneChip tone={outcomeTone(outcome)}>{t(outcomeLabelKey(outcome))}</ToneChip>
                      ) : (
                        <ToneChip tone="--status-task-in_progress">{t("decisionDetail.timeline.waiting")}</ToneChip>
                      )
                    ) : null}
                  </span>
                  {decision ? (
                    <Link
                      to={decisionDetailHref(decision.subjectKind, decision.subjectId)}
                      className="break-words text-foreground underline-offset-4 hover:underline"
                    >
                      {decision.question ?? t("decisionDetail.untitled")}
                    </Link>
                  ) : null}
                  <DecisionAnswerText answer={decision?.answer} className="text-muted-foreground" />
                  {decision?.note ? (
                    <p className="whitespace-pre-line break-words text-muted-foreground">
                      {t("decisionDetail.timeline.note", { note: decision.note })}
                    </p>
                  ) : null}
                  {entry.actor ? (
                    <span className="text-xs text-muted-foreground">
                      {t(entry.kind === "closed" ? "decisionDetail.timeline.closedBy" : "decisionDetail.timeline.by", {
                        name: personName(t, entry.actor),
                      })}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </DetailSection>
  );
}
