import type { Ref } from "react";
import type { DecisionDetail } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../../i18n";
import { StagePill } from "../../creative/CreativeChips";
import { RoomChip } from "../../RoomChip";
import { DetailRow, DetailSection } from "./DetailSection";
import { personName, roadmapItemName, taskStatusKey } from "./decision-detail-model";

const linkClass = "font-medium text-foreground underline-offset-4 hover:underline";

/** "Bu karar nereden geldi": the task, its product and parent, its release or campaign, the piece, who asked. */
export function DecisionOriginSection({
  detail,
  headingRef,
}: {
  detail: DecisionDetail;
  /** The page moves the focus here when the suggestion above it goes away. */
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const { t } = useForkTranslation();
  const { origin } = detail;
  const task = origin.task;
  /** A question a person asked has no preparing agent: the card's opener is named instead. */
  const askedBy = detail.timeline.find((entry) => entry.kind === "card_opened")?.actor ?? null;

  return (
    <DetailSection title={t("decisionDetail.origin.title")} headingRef={headingRef}>
      {task ? null : <p className="text-sm text-muted-foreground">{t("decisionDetail.origin.noTask")}</p>}
      <dl className="flex flex-col gap-2 text-sm leading-relaxed">
        {task ? (
          <DetailRow label={t("decisionDetail.origin.task")}>
            <span className="flex flex-wrap items-center gap-2">
              <Link to={`/issues/${task.identifier ?? task.id}`} className={linkClass}>
                {task.identifier ? `${task.identifier} · ` : ""}
                {task.title}
              </Link>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">{t(taskStatusKey(task.status))}</span>
            </span>
          </DetailRow>
        ) : null}
        {task?.project ? <DetailRow label={t("decisionDetail.origin.product")}>{task.project.name}</DetailRow> : null}
        {origin.parentTask ? (
          <DetailRow label={t("decisionDetail.origin.parent")}>
            <Link to={`/issues/${origin.parentTask.identifier ?? origin.parentTask.id}`} className={linkClass}>
              {origin.parentTask.identifier ? `${origin.parentTask.identifier} · ` : ""}
              {origin.parentTask.title}
            </Link>
          </DetailRow>
        ) : null}
        {origin.roadmapItems.map((item) => (
          <DetailRow key={item.id} label={t(`decisionDetail.origin.${item.kind}`)}>
            <Link to={`/roadmap/${item.id}`} className={linkClass}>
              {roadmapItemName(item)}
            </Link>
          </DetailRow>
        ))}
        {origin.creative ? (
          <DetailRow
            label={t(origin.creative.kind === "design" ? "decisionDetail.origin.design" : "decisionDetail.origin.creative")}
          >
            <span className="flex flex-wrap items-center gap-2">
              <Link to={`/creative/${origin.creative.id}`} className={linkClass}>
                {task?.title ?? t("decisionDetail.untitled")}
              </Link>
              <StagePill stage={origin.creative.stage} kind={origin.creative.kind} />
              {origin.creative.designScreen ? (
                <span className="text-xs text-muted-foreground">
                  {t("decisionDetail.origin.screen", { name: origin.creative.designScreen.name })}
                </span>
              ) : null}
            </span>
          </DetailRow>
        ) : null}
        <DetailRow label={t("decisionDetail.origin.preparedBy")}>
          {origin.preparedBy ? (
            <Link to={`/agents/${origin.preparedBy.id}`} className={linkClass}>
              {origin.preparedBy.name}
            </Link>
          ) : askedBy ? (
            personName(t, askedBy)
          ) : (
            t("decisionDetail.origin.nobody")
          )}
        </DetailRow>
        {origin.preparedByRoom ? (
          <DetailRow label={t("decisionDetail.origin.roomLead")}>
            <span className="flex flex-wrap items-center gap-2">
              {origin.roomLead ? (
                <Link to={`/agents/${origin.roomLead.id}`} className={linkClass}>
                  {origin.roomLead.name}
                </Link>
              ) : (
                <span>{t("decisionDetail.origin.nobody")}</span>
              )}
              <Link to={`/rooms/${origin.preparedByRoom.key}`} className="rounded-full">
                <RoomChip name={origin.preparedByRoom.name} color={origin.preparedByRoom.color} />
              </Link>
            </span>
          </DetailRow>
        ) : null}
      </dl>
    </DetailSection>
  );
}
