import type { ReactNode } from "react";
import type { CreativeItemDetail } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { RoomChip } from "../RoomChip";
import { creativeSourceName, formatDay, sourceKindKey } from "./creative-model";

interface CreativeContextCardProps {
  item: CreativeItemDetail;
  sourceLabel: string | null;
}

/** Who asked, what for, and the brief the work is judged against. */
export function CreativeContextCard({ item, sourceLabel }: CreativeContextCardProps) {
  const { t, i18n } = useForkTranslation();
  const text = (value: unknown) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null);

  const rows: Array<[string, ReactNode]> = [];
  rows.push([
    t("creative.context.requestedBy"),
    item.requestedByDepartment ? (
      <RoomChip name={item.requestedByDepartment.name} color={item.requestedByDepartment.color} />
    ) : (
      <span className="text-muted-foreground">{t("creative.context.noRoom")}</span>
    ),
  ]);
  rows.push([
    t("creative.context.for"),
    item.source ? (
      <Link
        to={`/roadmap/${item.source.id}`}
        className="font-medium text-foreground underline underline-offset-4 hover:no-underline"
      >
        {t(sourceKindKey(item.source.kind))} · {creativeSourceName(item.source, sourceLabel)}
      </Link>
    ) : (
      <span className="text-muted-foreground">{t("creative.context.standalone")}</span>
    ),
  ]);
  if (item.project) rows.push([t("creative.context.product"), item.project.name]);
  const brief = item.brief ?? {};
  const optional: Array<[string, string | null]> = [
    [t("creative.context.goal"), text(brief.goal)],
    [t("creative.context.audience"), text(brief.audience)],
    [t("creative.context.message"), text(brief.message)],
    [t("creative.context.format"), text(item.format)],
    [t("creative.context.channel"), text(item.channel)],
    [t("creative.context.dueDate"), formatDay(item.dueDate, i18n.language)],
    [t("creative.context.successMetric"), text(brief.successMetric)],
    [t("creative.context.notes"), text(item.notes)],
  ];
  for (const [label, value] of optional) {
    if (value) rows.push([label, value]);
  }
  const briefEmpty = !text(brief.goal) && !text(brief.audience) && !text(brief.message) && !text(brief.successMetric);

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
      aria-labelledby="creative-context-title"
    >
      <h2 id="creative-context-title" className="text-sm font-semibold text-foreground">
        {t("creative.context.title")}
      </h2>
      <dl className="flex flex-col gap-2 text-sm leading-relaxed">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="min-w-0 whitespace-pre-line text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {briefEmpty ? <p className="text-xs text-muted-foreground">{t("creative.context.briefEmpty")}</p> : null}
    </section>
  );
}
