import type { DecisionDetail } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../../i18n";
import { ToneChip } from "../../creative/CreativeChips";
import { DecisionAnswerText } from "./DecisionAnswerText";
import { DetailRow } from "./DetailSection";
import { answeredByKey, decisionTitle, formatWhen, outcomeLabelKey, outcomeTone, personName } from "./decision-detail-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Why an open decision shows no answer card here: who it waits for, or where it is answered. */
function waitingText(t: Translate, detail: DecisionDetail): string {
  if (detail.subject.kind === "approval") return t("decisionDetail.summary.waitingApproval");
  if (detail.addressee?.kind === "agent") return t("decisionDetail.summary.waitingForAgent", { name: personName(t, detail.addressee) });
  if (detail.addressee) return t("decisionDetail.summary.waitingFor", { name: personName(t, detail.addressee) });
  return t("decisionDetail.summary.waiting");
}

/**
 * The top of the page when no answer card is shown: an answered or closed
 * decision (how it ended, who answered or closed it, when, the note and what
 * was chosen) or an open one the Decision Center does not list for the viewer
 * (who it waits for, or the approval page). The card's text follows the
 * owner's order: why, what, if yes, if no.
 */
export function DecisionSummary({ detail }: { detail: DecisionDetail }) {
  const { t, i18n } = useForkTranslation();
  const title = decisionTitle(t, detail);
  const { card, outcome } = detail;
  const task = detail.origin.task;
  const taskHref = task ? `/issues/${task.identifier ?? task.id}` : null;
  const approvalHref = detail.subject.kind === "approval" ? `/approvals/${detail.subject.id}` : null;

  return (
    <article className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
      {/* The page header shows the room, the type and the status; only an urgent mark is repeated here. */}
      {detail.urgency === "urgent" && !outcome ? (
        <span className="self-start rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
          {t("common.urgent")}
        </span>
      ) : null}

      <h2 className="break-words text-lg font-semibold leading-snug text-foreground">{title}</h2>

      {card ? (
        <dl className="flex flex-col gap-1.5 text-sm leading-relaxed">
          {(
            [
              ["why", card.why],
              ["what", card.what],
              ["ifYes", card.ifYes],
              ["ifNo", card.ifNo],
            ] as const
          ).map(([key, value]) => (
            <DetailRow key={key} label={t(`decisionCenter.labels.${key}`)}>
              {value}
            </DetailRow>
          ))}
        </dl>
      ) : detail.summary && detail.summary !== title ? (
        <p className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground">{detail.summary}</p>
      ) : null}

      {outcome ? (
        <div className="flex flex-col gap-1.5 rounded-lg bg-muted px-4 py-3 text-sm" role="status">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <ToneChip tone={outcomeTone(outcome.outcome)} className="font-semibold">
              {t(outcomeLabelKey(outcome.outcome))}
            </ToneChip>
            {outcome.answeredBy ? (
              <span>{t(answeredByKey(outcome.outcome), { name: personName(t, outcome.answeredBy) })}</span>
            ) : null}
            {outcome.answeredAt ? (
              <span>{t("decisionDetail.summary.answeredAt", { time: formatWhen(outcome.answeredAt, i18n.language) })}</span>
            ) : null}
          </p>
          <DecisionAnswerText answer={outcome.answer} className="text-foreground" />
          {outcome.note ? (
            <p className="whitespace-pre-line break-words text-foreground">
              <span className="font-medium">{t("decisionDetail.summary.note")}: </span>
              {outcome.note}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{waitingText(t, detail)}</p>
      )}

      {approvalHref && !outcome ? (
        <div>
          <Button asChild variant="outline" className="min-h-11">
            <Link to={approvalHref}>{t("decisionDetail.summary.openApproval")}</Link>
          </Button>
        </div>
      ) : taskHref ? (
        <div>
          <Button asChild variant="outline" className="min-h-11">
            <Link to={taskHref}>{t("decisionDetail.summary.openTask")}</Link>
          </Button>
        </div>
      ) : null}
    </article>
  );
}
