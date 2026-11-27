import { useId, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { VersionHistoryRelease } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { NoteText } from "../../../components/departments/roadmap/ReleaseNoteText";
import { useRoadmapDates, roadmapLocale } from "../../../components/departments/roadmap/roadmap-format";
import { dayNumber } from "../../../components/departments/roadmap/roadmap-model";
import { useRoadmapHref } from "../../../components/departments/roadmap/roadmap-links";
import {
  orderStoreLocales,
  storeLocaleDir,
  storeLocaleName,
  storeLocaleTag,
  type LinkableIdentifiers,
} from "../../../components/departments/roadmap/release-notes-model";
import { defaultStoreLocale, releaseDay } from "./version-history-model";

const NO_IDENTIFIERS: ReadonlySet<string> = new Set();

/** One released version: when it went out, its store "What's New" per language and its internal note (folded). */
export function ReleasedVersionCard({
  release,
  taskIdentifiers,
}: {
  release: VersionHistoryRelease;
  /** Which identifiers in the internal note are the company's tasks (shown as links). */
  taskIdentifiers: LinkableIdentifiers;
}) {
  const { t, i18n } = useForkTranslation();
  const dates = useRoadmapDates();
  const roadmapHref = useRoadmapHref();
  const ids = useId();
  const viewerLocale = roadmapLocale(i18n.language);
  const notes = orderStoreLocales(release.storeNotes.map((note) => note.locale)).map(
    (code) => release.storeNotes.find((note) => note.locale === code)!,
  );
  const locales = notes.map((note) => note.locale);
  const [locale, setLocale] = useState<string | null>(() => defaultStoreLocale(locales, i18n.language));
  const [showInternal, setShowInternal] = useState(false);
  const current = notes.find((note) => note.locale === locale) ?? notes[0] ?? null;
  const day = dayNumber(releaseDay(release));

  return (
    <article aria-labelledby={`${ids}-title`} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
      <header className="flex flex-col gap-1">
        <h3 id={`${ids}-title`} className="text-base font-semibold text-foreground">
          <Link to={roadmapHref(release.id)} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline sm:min-h-6">
            {release.versionLabel}
          </Link>
        </h3>
        <p className="text-xs text-muted-foreground">
          {[
            day !== null ? t("roadmap.versions.releasedOn", { date: dates.long(day) }) : t("roadmap.versions.releasedUnknown"),
            t("roadmap.versions.taskCount", { count: release.issueCount }),
          ].join(" · ")}
        </p>
        {release.summary ? <p className="text-sm text-foreground">{release.summary}</p> : null}
      </header>

      <section aria-labelledby={`${ids}-store`} className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 id={`${ids}-store`} className="text-sm font-medium text-foreground">
            {t("roadmap.versions.storeNotes")}
          </h4>
          {notes.length > 1 ? (
            <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1" role="group" aria-label={t("roadmap.versions.languages")}>
              {notes.map((note) => (
                <button
                  key={note.locale}
                  type="button"
                  aria-pressed={note.locale === current?.locale}
                  aria-label={storeLocaleName(note.locale, viewerLocale)}
                  onClick={() => setLocale(note.locale)}
                  className={cn(
                    "inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium transition-colors",
                    note.locale === current?.locale
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {storeLocaleTag(note.locale)}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {current ? (
          <div className="flex flex-col gap-1.5">
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {storeLocaleName(current.locale, viewerLocale)}
              {current.status !== "approved" ? (
                <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{t("roadmap.versions.draftBadge")}</span>
              ) : null}
            </p>
            <NoteText
              body={current.body}
              identifiers={NO_IDENTIFIERS}
              lang={current.locale}
              dir={storeLocaleDir(current.locale)}
              className="rounded-lg border border-border bg-muted/40 p-3"
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("roadmap.versions.noStore")}</p>
        )}
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-3">
        {release.internalNote ? (
          <>
            <button
              type="button"
              aria-expanded={showInternal}
              aria-controls={`${ids}-internal`}
              onClick={() => setShowInternal((value) => !value)}
              className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-md text-sm font-medium text-foreground hover:underline"
            >
              {showInternal ? <ChevronDown aria-hidden="true" className="size-4" /> : <ChevronRight aria-hidden="true" className="size-4" />}
              {showInternal ? t("roadmap.versions.hideInternal") : t("roadmap.versions.showInternal")}
            </button>
            {showInternal ? (
              <div id={`${ids}-internal`}>
                <NoteText
                  body={release.internalNote.body}
                  identifiers={taskIdentifiers}
                  className="rounded-lg border border-border bg-muted/40 p-3"
                />
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{t("roadmap.versions.noInternal")}</p>
        )}
      </section>
    </article>
  );
}
