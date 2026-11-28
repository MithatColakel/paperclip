import type { DecisionCenterItem } from "@paperclipai/shared";
import { useForkTranslation } from "../../../../i18n";
import { cn } from "../../../../lib/utils";
import { RoomChip } from "../../RoomChip";
import { formatElapsed } from "../../rooms/room-helpers";
import { decisionTimeLeft, deciderNames } from "./decision-link-model";

/** A card's short facts: urgent, room (optional), type, time left and who decides. */
export function DecisionLinkMeta({
  item,
  now,
  showRoom = false,
  className,
}: {
  item: Pick<DecisionCenterItem, "urgency" | "department" | "category" | "deadlineAt" | "deciders">;
  now?: Date;
  showRoom?: boolean;
  className?: string;
}) {
  const { t, i18n } = useForkTranslation();
  const left = decisionTimeLeft(item.deadlineAt, now ?? new Date());
  const names = deciderNames(item);
  return (
    <span className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground", className)}>
      {item.urgency === "urgent" ? (
        <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-semibold text-destructive">{t("common.urgent")}</span>
      ) : null}
      {showRoom && item.department ? <RoomChip name={item.department.name} color={item.department.color} /> : null}
      <span>{item.category ? t(`categories.${item.category}`) : t("decisionCenter.filters.noType")}</span>
      {left ? (
        <span className={left.overdue ? "font-medium text-destructive" : undefined}>
          {left.overdue
            ? t("decisionCenter.overdue")
            : t("decisionLinks.row.timeLeft", { time: formatElapsed(left.minutes, i18n.language) })}
        </span>
      ) : null}
      <span>{names ? t("decisionLinks.row.deciders", { names }) : t("decisionLinks.row.ownerDecides")}</span>
    </span>
  );
}
