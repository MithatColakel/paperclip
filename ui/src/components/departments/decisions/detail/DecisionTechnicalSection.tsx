import type { DecisionDetailTechnical } from "@paperclipai/shared";
import { useForkTranslation } from "../../../../i18n";
import { DetailRow } from "./DetailSection";
import { formatWhen } from "./decision-detail-model";

/**
 * "Teknik ayrıntı": ids, times and the card's technical note, closed until
 * opened. The answer card on the same page leaves its own technical part out
 * (`showTechnicalDetails={false}`), so the note shows here once.
 */
export function DecisionTechnicalSection({ technical }: { technical: DecisionDetailTechnical }) {
  const { t, i18n } = useForkTranslation();
  const none = t("decisionDetail.technical.none");
  const when = (iso: string | null) => (iso ? formatWhen(iso, i18n.language) : none);
  const deciders = technical.deciders.map((person) => person.name ?? person.userId).join(", ");

  return (
    <details className="rounded-xl border border-border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-foreground">{t("decisionDetail.technical.title")}</summary>
      <dl className="mt-3 flex flex-col gap-1.5 text-xs leading-relaxed">
        <DetailRow label={t("decisionDetail.technical.subject")}>
          <span className="font-mono break-all">{`${technical.subjectKind}:${technical.subjectId}`}</span>
        </DetailRow>
        <DetailRow label={t("decisionDetail.technical.routeId")}>
          <span className="font-mono break-all">{technical.routeId ?? none}</span>
        </DetailRow>
        <DetailRow label={t("decisionDetail.technical.type")}>
          <span className="font-mono break-all">{technical.type}</span>
        </DetailRow>
        <DetailRow label={t("decisionDetail.technical.status")}>
          <span className="font-mono">{technical.status}</span>
        </DetailRow>
        <DetailRow label={t("decisionDetail.technical.urgency")}>
          {t(technical.urgency === "urgent" ? "decisionDetail.technical.urgent" : "decisionDetail.technical.normal")}
        </DetailRow>
        <DetailRow label={t("decisionDetail.technical.createdAt")}>{when(technical.createdAt)}</DetailRow>
        <DetailRow label={t("decisionDetail.technical.deadline")}>{when(technical.deadlineAt)}</DetailRow>
        <DetailRow label={t("decisionDetail.technical.escalated")}>{when(technical.escalatedAt)}</DetailRow>
        <DetailRow label={t("decisionDetail.technical.deciders")}>{deciders || none}</DetailRow>
      </dl>
      {technical.cardDetails ? (
        <div className="mt-3 flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{t("decisionDetail.technical.cardDetails")}</span>
          <p className="whitespace-pre-line break-words text-xs leading-relaxed text-foreground">{technical.cardDetails}</p>
        </div>
      ) : null}
    </details>
  );
}
