import type { CreativeComment, CreativeVersion } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { ToneChip } from "./CreativeChips";
import { VERDICT_TONE, localeOf, verdictLabelKey } from "./creative-model";

interface CreativeVersionListProps {
  /** Newest first. */
  versions: CreativeVersion[];
  selectedId: string | null;
  latestId: string | null;
  comments: CreativeComment[];
  onSelect: (versionId: string) => void;
}

/** Every version stays; picking one shows its file, pins and decision. */
export function CreativeVersionList({ versions, selectedId, latestId, comments, onSelect }: CreativeVersionListProps) {
  const { t, i18n } = useForkTranslation();
  const dateFormat = new Intl.DateTimeFormat(localeOf(i18n.language), { day: "numeric", month: "short" });

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby="creative-versions-title">
      <h2 id="creative-versions-title" className="text-sm font-semibold text-foreground">
        {t("creative.item.versions.title")}
      </h2>
      {versions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("creative.item.versions.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {versions.map((version) => {
            const selected = version.id === selectedId;
            const commentCount = comments.filter((comment) => comment.versionId === version.id).length;
            const meta = [
              dateFormat.format(new Date(version.createdAt)),
              version.createdByAgent?.name ?? version.createdByUserName,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={version.id}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelect(version.id)}
                  className={cn(
                    "flex w-full flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors",
                    selected ? "border-foreground bg-card" : "border-border bg-muted/40 hover:bg-accent",
                  )}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      v{version.versionNumber}
                      {version.id === latestId ? ` · ${t("creative.item.versions.current")}` : ""}
                    </span>
                    {version.verdict !== "none" ? (
                      <ToneChip tone={VERDICT_TONE[version.verdict]}>{t(verdictLabelKey(version.verdict))}</ToneChip>
                    ) : null}
                  </span>
                  <span className="text-xs text-muted-foreground">{meta}</span>
                  {version.note ? <span className="text-sm leading-snug text-foreground">{version.note}</span> : null}
                  {commentCount > 0 ? (
                    <span className="text-xs text-muted-foreground">
                      {t("creative.item.versions.comments", { count: commentCount })}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
