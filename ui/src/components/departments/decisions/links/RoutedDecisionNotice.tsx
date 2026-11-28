import { FileText, Landmark } from "lucide-react";
import type { DecisionCenterItem } from "@paperclipai/shared";
import { useForkTranslation } from "../../../../i18n";
import { cn } from "../../../../lib/utils";
import { RoomChip } from "../../RoomChip";
import { decisionQuestion, viewerMayAnswer } from "../decision-card-model";
import { decisionDetailPath } from "../decision-list-model";
import { CenterDecisionLink } from "./CenterDecisionLink";
import { DecisionLinkMeta } from "./DecisionLinkMeta";

/** "Planı gör": the task's plan document, for a confirmation about the plan. */
function PlanLink({ href }: { href: string }) {
  const { t } = useForkTranslation();
  return (
    <a
      href={href}
      className="inline-flex min-h-11 items-center gap-1.5 self-start text-xs font-medium text-foreground underline-offset-2 hover:underline sm:min-h-0"
    >
      <FileText aria-hidden="true" className="size-3.5" />
      {t("decisionLinks.notice.openPlan")}
    </a>
  );
}

/**
 * A routed question in a task's conversation (fork, UI tour B6): what it asks,
 * who decides, how long it may wait, and a link to its page in the Karar
 * merkezi instead of answer buttons: "Karar merkezinde cevapla" for the people
 * who may answer it, "Karar merkezinde aç" for everyone else. `compact` is the
 * short form for the new task view's thread; `planHref` adds "Planı gör" to a
 * confirmation about the task's plan.
 */
export function RoutedDecisionNotice({
  item,
  anchorId,
  compact = false,
  planHref,
  now,
}: {
  item: DecisionCenterItem;
  anchorId?: string;
  compact?: boolean;
  planHref?: string;
  now?: Date;
}) {
  const { t } = useForkTranslation();
  const question = decisionQuestion(item, t);
  const to = decisionDetailPath(item);
  const mayAnswer = viewerMayAnswer(item);
  const linkLabel = mayAnswer ? t("decisionLinks.answerInCenter") : t("decisionLinks.openInCenter");
  if (compact) {
    return (
      <div
        id={anchorId}
        data-testid="routed-decision-notice"
        className="flex w-full flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
      >
        <span className="flex min-w-0 flex-1 items-start gap-3">
          <Landmark aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="block text-xs text-muted-foreground">{t("decisionLinks.notice.label")}</span>
            <span className="block text-sm font-medium text-foreground wrap-anywhere">{question}</span>
            <DecisionLinkMeta item={item} now={now} />
            {planHref ? <PlanLink href={planHref} /> : null}
          </span>
        </span>
        <CenterDecisionLink to={to} label={linkLabel} variant="outline" className="shrink-0 self-start sm:self-auto" />
      </div>
    );
  }
  return (
    <section
      id={anchorId}
      data-testid="routed-decision-notice"
      aria-label={t("decisionLinks.notice.label")}
      className="flex w-full flex-col gap-2.5 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
        <Landmark aria-hidden="true" className="size-4 shrink-0" />
        <span>{t("decisionLinks.notice.label")}</span>
        {item.department ? <RoomChip name={item.department.name} color={item.department.color} /> : null}
      </div>
      <p className="text-sm font-semibold leading-snug text-foreground wrap-anywhere">{question}</p>
      <DecisionLinkMeta item={item} now={now} />
      <p className="text-xs text-muted-foreground">
        {mayAnswer ? t("decisionLinks.notice.text") : t("decisionLinks.notice.textNotMine")}
      </p>
      {planHref ? <PlanLink href={planHref} /> : null}
      <CenterDecisionLink to={to} label={linkLabel} className="self-start" />
    </section>
  );
}

/** While the decision center list loads: says so instead of showing buttons that may go away. */
export function RoutedDecisionNoticeLoading({ anchorId, compact = false }: { anchorId?: string; compact?: boolean }) {
  const { t } = useForkTranslation();
  return (
    <div
      id={anchorId}
      role="status"
      aria-busy="true"
      data-testid="routed-decision-notice-loading"
      className={cn(
        "w-full rounded-xl border border-dashed border-border bg-muted/30 text-xs text-muted-foreground",
        compact ? "px-3 py-2" : "px-4 py-3",
      )}
    >
      {t("decisionLinks.notice.loading")}
    </div>
  );
}
