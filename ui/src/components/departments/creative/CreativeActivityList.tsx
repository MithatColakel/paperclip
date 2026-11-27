import { useState } from "react";
import type { CreativeActivityEntry, CreativeItemKind } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { Avatar } from "./CreativeChips";
import { activityText, formatDateTime } from "./creative-model";

/** Lines shown before "Tümünü göster". */
export const ACTIVITY_SHOWN = 8;

interface CreativeActivityListProps {
  entries: CreativeActivityEntry[];
  kind: CreativeItemKind;
}

/** Etkinlik: what happened to the piece, newest first, read from the task's activity log. */
export function CreativeActivityList({ entries, kind }: CreativeActivityListProps) {
  const { t, i18n } = useForkTranslation();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? entries : entries.slice(0, ACTIVITY_SHOWN);
  const hidden = entries.length - shown.length;

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
      aria-labelledby="creative-activity-title"
    >
      <h2 id="creative-activity-title" className="text-sm font-semibold text-foreground">
        {t("creative.item.activity.title")}
      </h2>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("creative.item.activity.empty")}</p>
      ) : (
        <ol className="flex flex-col" id="creative-activity-list">
          {shown.map((entry) => {
            const text = activityText(entry, kind);
            const translated: Record<string, string> = { ...text.values };
            for (const [name, key] of Object.entries(text.keyValues)) translated[name] = t(key);
            const who =
              entry.actor.kind === "system"
                ? t("creative.item.activity.system")
                : entry.actor.name ??
                  (entry.actor.kind === "agent"
                    ? t("creative.item.activity.someAgent")
                    : t("creative.item.activity.someone"));
            return (
              <li key={entry.id} className="flex gap-3 border-t border-border py-2.5 first:border-t-0 first:pt-0">
                <Avatar name={who} kind={entry.actor.kind === "agent" ? "agent" : "user"} />
                <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-foreground">{who}</span>
                    <time dateTime={entry.createdAt} className="text-xs text-muted-foreground">
                      {formatDateTime(entry.createdAt, i18n.language)}
                    </time>
                  </span>
                  <span className="break-words text-foreground">{t(text.key, translated)}</span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {hidden > 0 || showAll ? (
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 self-start"
          aria-expanded={showAll}
          aria-controls="creative-activity-list"
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? t("creative.item.activity.showLess") : t("creative.item.activity.showAll", { count: hidden })}
        </Button>
      ) : null}
    </section>
  );
}
