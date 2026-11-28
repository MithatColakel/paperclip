import { ChevronRight } from "lucide-react";
import type { DecisionCenterItem } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../../i18n";
import { decisionQuestion } from "../decision-card-model";
import { decisionDetailPath, decisionKey } from "../decision-list-model";
import { DecisionLinkMeta } from "./DecisionLinkMeta";

/**
 * One waiting decision as a short row (question, type, time left, who
 * decides) that opens its page in the Karar merkezi (fork, UI tour B6).
 */
export function DecisionLinkRow({ item, now, showRoom = false }: { item: DecisionCenterItem; now?: Date; showRoom?: boolean }) {
  const { t } = useForkTranslation();
  return (
    <li>
      <Link
        to={decisionDetailPath(item)}
        className="group flex min-h-11 items-start gap-3 rounded-xl border border-border bg-card p-3 no-underline transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-snug text-foreground wrap-anywhere">
            {decisionQuestion(item, t)}
          </span>
          <DecisionLinkMeta item={item} now={now} showRoom={showRoom} className="mt-1.5" />
        </span>
        <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
      </Link>
    </li>
  );
}

/** Waiting decisions as short rows. */
export function DecisionLinkList({
  items,
  now,
  showRoom = false,
  label,
}: {
  items: readonly DecisionCenterItem[];
  now?: Date;
  showRoom?: boolean;
  label?: string;
}) {
  const { t } = useForkTranslation();
  return (
    <ul aria-label={label ?? t("decisionLinks.row.listLabel")} className="flex flex-col gap-2">
      {items.map((item) => (
        <DecisionLinkRow key={decisionKey(item)} item={item} now={now} showRoom={showRoom} />
      ))}
    </ul>
  );
}
