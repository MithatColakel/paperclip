import { Clock, Film, ImageIcon, TrendingDown } from "lucide-react";
import type { CreativeItemSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { RoomChip } from "../RoomChip";
import { ToneChip } from "./CreativeChips";
import {
  VERDICT_TONE,
  boardVerdict,
  cardPreview,
  creativeSourceName,
  describeDueDate,
  designStageKeyForCard,
  mediaKindOf,
  sourceKindKey,
  verdictLabelKey,
  type KindFilter,
} from "./creative-model";

interface CreativeCardProps {
  item: CreativeItemSummary;
  /** Label of the release or campaign (from the roadmap), when it has one. */
  sourceLabel?: string | null;
  /** The board's kind filter: its column names are in design wording only for "design". */
  boardKind?: KindFilter;
  now?: Date;
}

/** The newest version's file (else the task's newest image or video). */
function Thumbnail({ item }: { item: CreativeItemSummary }) {
  const { t } = useForkTranslation();
  const preview = cardPreview(item);
  const kind = mediaKindOf(preview?.contentType);
  if (preview && kind === "image") {
    return (
      <span className="flex h-28 items-center justify-center overflow-hidden rounded-md bg-muted">
        <img src={preview.url} alt="" loading="lazy" className="h-full w-full object-cover" />
      </span>
    );
  }
  const Icon = kind === "video" ? Film : ImageIcon;
  const label = !preview
    ? t("creative.card.thumbEmpty")
    : kind === "video"
      ? t("creative.card.thumbVideo")
      : t("creative.card.thumbFile");
  return (
    <span className="flex h-28 flex-col items-center justify-center gap-1.5 rounded-md bg-muted text-muted-foreground">
      <Icon className="size-5" aria-hidden="true" />
      <span className="text-xs">{label}</span>
    </span>
  );
}

/** One piece on the production board; the whole card opens the piece. */
export function CreativeCard({ item, sourceLabel, boardKind = "all", now }: CreativeCardProps) {
  const { t, i18n } = useForkTranslation();
  const due = describeDueDate(item, i18n.language, now);
  const dueText =
    due.kind === "none"
      ? t("creative.card.noDate")
      : due.kind === "today"
        ? t("creative.card.today")
        : due.kind === "tomorrow"
          ? t("creative.card.tomorrow")
          : due.kind === "overdue"
            ? t("creative.card.overdue", { date: due.date })
            : due.date;
  const details = [item.format, item.channel].filter(Boolean).join(" · ");
  const designStageKey = designStageKeyForCard(item.kind, item.stage, boardKind, item.latestVersionVerdict);
  /** The newest version's decision: waiting, or a "no" the maker acts on. */
  const verdict = boardVerdict(item);

  return (
    <article className="relative flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5 transition-colors hover:border-foreground/30 focus-within:ring-2 focus-within:ring-ring">
      <Thumbnail item={item} />
      {item.kind === "design" ? (
        <span className="self-start rounded-md border border-border px-1.5 py-0.5 text-xs font-medium text-foreground">
          {designStageKey
            ? t("creative.card.designAt", { stage: t(designStageKey) })
            : t("creative.card.design")}
        </span>
      ) : null}
      <h3 className="break-words text-sm font-semibold leading-snug text-foreground">
        <Link to={`/creative/${item.id}`} className="outline-none after:absolute after:inset-0 after:rounded-lg">
          {item.issue.title}
        </Link>
      </h3>
      {item.source ? (
        <span className="self-start break-words rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground">
          {t(sourceKindKey(item.source.kind))} · {creativeSourceName(item.source, sourceLabel)}
        </span>
      ) : null}
      {item.requestedByDepartment ? (
        <RoomChip
          name={t("creative.card.requestedBy", { room: item.requestedByDepartment.name })}
          color={item.requestedByDepartment.color}
          className="self-start"
        />
      ) : null}
      {details ? <span className="break-words text-xs text-muted-foreground">{details}</span> : null}
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {item.latestVersion !== null ? (
          <span className="rounded-md border border-border px-1.5 font-semibold text-foreground">
            v{item.latestVersion}
          </span>
        ) : null}
        <span className={cn("inline-flex items-center gap-1", due.kind === "overdue" && "font-medium text-destructive")}>
          <Clock className="size-3" aria-hidden="true" />
          {dueText}
        </span>
      </span>
      {verdict || item.performanceVerdict === "below_target" ? (
        <span className="flex flex-wrap items-center gap-1.5">
          {verdict ? (
            <ToneChip tone={VERDICT_TONE[verdict]} className="font-semibold">
              {t(verdictLabelKey(verdict))}
            </ToneChip>
          ) : null}
          {item.performanceVerdict === "below_target" ? (
            <ToneChip tone="--status-task-blocked" className="font-semibold">
              <TrendingDown className="size-3" aria-hidden="true" />
              {t("creative.card.belowTarget")}
            </ToneChip>
          ) : null}
        </span>
      ) : null}
      <span className="border-t border-border pt-1.5 text-xs leading-snug text-muted-foreground">
        {item.issue.assigneeAgentName
          ? t("creative.card.maker", { name: item.issue.assigneeAgentName })
          : t("creative.card.unassigned")}
      </span>
    </article>
  );
}
