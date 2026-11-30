import { useEffect, useId, useMemo, useState } from "react";
import { useIsFetching, useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ListChecks, Plus, Trash2 } from "lucide-react";
import type {
  ReleaseNoteMutationResponse,
  ReleaseNoteView,
  RoadmapItemDetail,
  RoadmapReleaseNotesResponse,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { releaseKeys, releasesApi } from "../../../api/releases";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { AddStoreLocaleDialog } from "./AddStoreLocaleDialog";
import { NoteText } from "./ReleaseNoteText";
import { useReleaseErrorText, useReleaseNotes } from "./use-release-notes";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { hueStyle, roadmapLocale, useRoadmapDates } from "./roadmap-format";
import {
  charactersLeft,
  defaultStoreLocale,
  noteChangedSince,
  noteEditBase,
  orderStoreLocales,
  releaseErrorCode,
  storeLocaleDir,
  storeLocaleName,
  storeLocaleTag,
  type LinkableIdentifiers,
  type NoteEditBase,
} from "./release-notes-model";
import { hasStoreReview, planPlatform } from "./roadmap-status";

const cardClassName = "flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5";
/** Store texts link no tasks. */
const NO_IDENTIFIERS: ReadonlySet<string> = new Set();

function NoteMeta({ note }: { note: ReleaseNoteView }) {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const parts = [
    note.updatedByName
      ? t("roadmap.releaseNotes.meta.updatedBy", { name: note.updatedByName, date: dates.dateTime(note.updatedAt) })
      : t("roadmap.releaseNotes.meta.updatedAt", { date: dates.dateTime(note.updatedAt) }),
  ];
  if (note.kind === "internal" && note.generatedAt) {
    parts.push(t("roadmap.releaseNotes.internal.generated", { date: dates.dateTime(note.generatedAt) }));
  }
  if (note.status === "approved" && note.approvedAt) {
    parts.push(
      note.approvedByName
        ? t("roadmap.releaseNotes.store.approvedBy", { name: note.approvedByName, date: dates.dateTime(note.approvedAt) })
        : t("roadmap.releaseNotes.store.approvedAt", { date: dates.dateTime(note.approvedAt) }),
    );
  }
  return <p className="text-xs text-muted-foreground">{parts.join(" · ")}</p>;
}

function Counter({ text, max, id }: { text: string; max: number; id: string }) {
  const { t, i18n } = useForkTranslation();
  const left = charactersLeft(text, max);
  const number = new Intl.NumberFormat(roadmapLocale(i18n.language));
  return (
    <p id={id} aria-live="polite" className={cn("text-xs", left < 0 ? "font-medium text-destructive" : "text-muted-foreground")}>
      {t("roadmap.releaseNotes.store.counter", { length: number.format(max - left), max: number.format(max) })}
      {left < 0 ? ` · ${t("roadmap.releaseNotes.store.overLimit", { over: number.format(-left) })}` : null}
    </p>
  );
}

function StatusChip({ status }: { status: "draft" | "approved" | "new" }) {
  const { t } = useForkTranslation();
  const hue = status === "approved" ? "--status-task-done" : status === "draft" ? "--status-task-todo" : "--status-task-backlog";
  return (
    <span
      className="status-chip inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium"
      style={hueStyle(hue)}
    >
      {status === "approved" ? <Check aria-hidden="true" className="size-3" /> : null}
      {t(`roadmap.releaseNotes.store.status.${status}`)}
    </span>
  );
}

/** Applies a change's answer to the cached notes (the checklist reads them too). */
function useApplyNotes(itemId: string) {
  const queryClient = useQueryClient();
  return (response: ReleaseNoteMutationResponse) => {
    queryClient.setQueryData<RoadmapReleaseNotesResponse>(releaseKeys.notes(itemId), response.notes);
  };
}

/** Loads the newest notes; used after the server said a note changed. */
function useReloadNotes(itemId: string) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: releaseKeys.notes(itemId) });
}

/** When someone else changed the note, the newest text is loaded so the person sees it. */
function useRefetchOnConflict(itemId: string) {
  const reload = useReloadNotes(itemId);
  return (error: unknown) => {
    const known = releaseErrorCode(error);
    if (known?.code === "release_note_changed" || known?.code === "release_note_not_found") reload();
  };
}

function isNoteChanged(error: unknown): boolean {
  return releaseErrorCode(error)?.code === "release_note_changed";
}

/**
 * Shown inside an editor when the note changed (or was removed) after the
 * person started editing: the newer text next to their own, and an explicit
 * choice. Nothing is saved over the newer text without "Save mine (overwrite)".
 */
function NoteConflict({
  note,
  loading,
  busy,
  identifiers,
  lang,
  dir,
  onUseTheirs,
  onKeepMine,
}: {
  /** The newest note on the server; null when it was removed. */
  note: ReleaseNoteView | null;
  loading: boolean;
  busy: boolean;
  identifiers: LinkableIdentifiers;
  lang?: string;
  dir?: "rtl" | "ltr";
  onUseTheirs: () => void;
  onKeepMine: () => void;
}) {
  const { t } = useForkTranslation();
  const title = loading
    ? t("roadmap.releaseNotes.conflict.loading")
    : note
      ? t("roadmap.releaseNotes.conflict.changed")
      : t("roadmap.releaseNotes.conflict.removed");
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
      <p role="alert" className="text-sm font-medium text-foreground">
        {title}
      </p>
      {!loading && note ? (
        <>
          <NoteText
            body={note.body}
            identifiers={identifiers}
            lang={lang}
            dir={dir}
            className="max-h-64 overflow-y-auto rounded-lg border border-border bg-background p-3"
          />
          <NoteMeta note={note} />
        </>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {note || loading ? t("roadmap.releaseNotes.conflict.help") : t("roadmap.releaseNotes.conflict.removedHelp")}
      </p>
      <div className="flex flex-wrap gap-2">
        {note ? (
          <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" disabled={loading || busy} onClick={onUseTheirs}>
            {t("roadmap.releaseNotes.conflict.useTheirs")}
          </Button>
        ) : null}
        <Button
          type="button"
          variant={note ? "destructive" : "default"}
          size="sm"
          className="h-11 sm:h-9"
          disabled={loading || busy}
          onClick={onKeepMine}
        >
          {note ? t("roadmap.releaseNotes.conflict.keepMine") : t("roadmap.releaseNotes.conflict.saveMine")}
        </Button>
      </div>
    </div>
  );
}

function InternalNoteCard({
  item,
  notes,
  identifiers,
}: {
  item: RoadmapItemDetail;
  notes: RoadmapReleaseNotesResponse;
  identifiers: ReadonlySet<string>;
}) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const errorText = useReleaseErrorText();
  const apply = useApplyNotes(item.id);
  const reload = useReloadNotes(item.id);
  const refetchOnConflict = useRefetchOnConflict(item.id);
  const loadingNotes = useIsFetching({ queryKey: releaseKeys.notes(item.id) }) > 0;
  const ids = useId();
  const note = notes.internal;
  const body = note?.body ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(body);
  // The version the person started editing from; a save names it, never the newest one in the cache.
  const [base, setBase] = useState<NoteEditBase | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  const changedMeanwhile = editing && noteChangedSince(base, note);

  const fail = (error: unknown) => {
    refetchOnConflict(error);
    pushToast({ title: errorText(error), tone: "error" });
  };

  const startEditing = () => {
    setDraft(body);
    setBase(noteEditBase(note));
    setConflict(false);
    setEditing(true);
  };

  const stopEditing = () => {
    setEditing(false);
    setBase(null);
    setConflict(false);
  };

  const generate = useMutation({
    mutationFn: (input: { overwrite: boolean; expectedUpdatedAt?: string | null }) =>
      releasesApi.generateInternal(
        item.id,
        input.overwrite ? { overwrite: true, expectedUpdatedAt: input.expectedUpdatedAt ?? null } : {},
      ),
    onSuccess: (response) => {
      apply(response);
      stopEditing();
      pushToast({ title: t("roadmap.releaseNotes.internal.generatedToast"), tone: "success" });
    },
    onError: (error) => {
      const code = releaseErrorCode(error)?.code;
      if (code === "release_note_overwrite_required") {
        // Someone wrote the note meanwhile: show it, then ask before replacing it.
        reload();
        setConfirmOverwrite(true);
        return;
      }
      if (code === "release_note_changed") {
        // The note changed after the person confirmed the replace: show the new text, replace nothing.
        reload();
        pushToast({ title: t("roadmap.releaseNotes.internal.changedBeforeDraft"), tone: "warn" });
        return;
      }
      fail(error);
    },
  });

  const save = useMutation({
    mutationFn: (expectedUpdatedAt: string | null) =>
      releasesApi.saveInternal(item.id, { body: draft, expectedUpdatedAt }),
    onSuccess: (response) => {
      apply(response);
      stopEditing();
      pushToast({ title: t("roadmap.releaseNotes.internal.saved"), tone: "success" });
    },
    onError: (error) => {
      if (isNoteChanged(error)) {
        // Keep the person's text and the version they started from; the newer text shows next to it.
        setConflict(true);
        reload();
        return;
      }
      fail(error);
    },
  });

  const askGenerate = () => {
    if (body.trim()) setConfirmOverwrite(true);
    else generate.mutate({ overwrite: false });
  };

  const takeTheirs = () => {
    setDraft(note?.body ?? "");
    setBase(noteEditBase(note));
    setConflict(false);
  };

  const keepMine = () => {
    // The person saw the newer text and chose theirs: that version becomes the one replaced.
    const next = noteEditBase(note);
    setBase(next);
    setConflict(false);
    save.mutate(next.updatedAt);
  };

  // Hidden while a save runs, so a refetch that brings the person's own new text never reads as a conflict.
  const showConflict = editing && !save.isPending && (conflict || changedMeanwhile);
  const tooLong = charactersLeft(draft, note?.maxLength ?? Number.POSITIVE_INFINITY) < 0;

  return (
    <section aria-labelledby={`${ids}-title`} className={cardClassName}>
      {/* The buttons wrap under the title when the column is narrow (the rail sits beside it on wide screens). */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
          <h2 id={`${ids}-title`} className="text-sm font-semibold text-foreground">
            {editing ? <label htmlFor={`${ids}-text`}>{t("roadmap.releaseNotes.internal.title")}</label> : t("roadmap.releaseNotes.internal.title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("roadmap.releaseNotes.internal.help")}</p>
        </div>
        {!editing ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 sm:h-9"
              disabled={generate.isPending}
              onClick={askGenerate}
            >
              <ListChecks aria-hidden="true" />
              {generate.isPending ? t("roadmap.releaseNotes.internal.generating") : t("roadmap.releaseNotes.internal.generate")}
            </Button>
            <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" onClick={startEditing}>
              {t("roadmap.releaseNotes.internal.edit")}
            </Button>
          </div>
        ) : null}
      </div>

      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            id={`${ids}-text`}
            rows={14}
            value={draft}
            aria-describedby={`${ids}-counter`}
            aria-invalid={tooLong ? true : undefined}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Counter id={`${ids}-counter`} text={draft} max={note?.maxLength ?? 50_000} />
          {showConflict ? (
            <NoteConflict
              note={note}
              loading={!changedMeanwhile && loadingNotes}
              busy={save.isPending}
              identifiers={identifiers}
              onUseTheirs={takeTheirs}
              onKeepMine={keepMine}
            />
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={stopEditing}>
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              className="h-11 sm:h-10"
              disabled={save.isPending || tooLong || showConflict}
              onClick={() => save.mutate(base?.updatedAt ?? null)}
            >
              {t("roadmap.item.notes.save")}
            </Button>
          </div>
        </div>
      ) : body.trim() ? (
        <>
          <NoteText body={body} identifiers={identifiers} className="rounded-lg border border-border bg-muted/40 p-3" />
          {note ? <NoteMeta note={note} /> : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("roadmap.releaseNotes.internal.empty")}</p>
      )}

      <ConfirmActionDialog
        open={confirmOverwrite}
        onOpenChange={setConfirmOverwrite}
        title={t("roadmap.releaseNotes.internal.confirmTitle")}
        text={t("roadmap.releaseNotes.internal.confirmText")}
        confirmLabel={t("roadmap.releaseNotes.internal.confirmAction")}
        // Replaces only the version on screen; a newer one is refused (409) and shown instead.
        onConfirm={() => generate.mutate({ overwrite: true, expectedUpdatedAt: note?.updatedAt ?? null })}
      />
    </section>
  );
}

function approversText(
  notes: RoadmapReleaseNotesResponse,
  t: ReturnType<typeof useForkTranslation>["t"],
): string {
  const { room, deciders } = notes.approvers;
  if (!room) return t("roadmap.releaseNotes.store.approversOwners");
  if (deciders.length === 0) return t("roadmap.releaseNotes.store.approversRoomNoDeciders", { room: room.name });
  const names = deciders.map((person) => person.name ?? person.userId).join(", ");
  return t("roadmap.releaseNotes.store.approversRoom", { room: room.name, names });
}

function StoreNotesCard({ item, notes }: { item: RoadmapItemDetail; notes: RoadmapReleaseNotesResponse }) {
  const { t, i18n } = useForkTranslation();
  const { pushToast } = useToastActions();
  const errorText = useReleaseErrorText();
  const apply = useApplyNotes(item.id);
  const reload = useReloadNotes(item.id);
  const refetchOnConflict = useRefetchOnConflict(item.id);
  const loadingNotes = useIsFetching({ queryKey: releaseKeys.notes(item.id) }) > 0;
  const ids = useId();
  const viewerLocale = roadmapLocale(i18n.language);
  const saved = orderStoreLocales(notes.store.map((note) => note.locale));
  const [pending, setPending] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => defaultStoreLocale(saved, i18n.language));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  // The version of this language the person started from (null: no text yet).
  const [base, setBase] = useState<NoteEditBase | null>(null);
  const [conflict, setConflict] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const locales = pending && !saved.includes(pending) ? [...saved, pending] : saved;
  const current = selected && locales.includes(selected) ? selected : locales[0] ?? null;
  const note = current ? notes.store.find((entry) => entry.locale === current) ?? null : null;
  const isNew = Boolean(current && !note);
  const languageName = current ? storeLocaleName(current, viewerLocale) : "";
  const max = note?.maxLength ?? notes.storeBodyMax;
  const changedMeanwhile = editing && noteChangedSince(base, note);

  useEffect(() => {
    // A new language opens straight in the editor, starting from "no text yet".
    if (!isNew) return;
    setEditing(true);
    setBase((existing) => existing ?? { updatedAt: null });
  }, [isNew, current]);

  const fail = (error: unknown) => {
    refetchOnConflict(error);
    pushToast({ title: errorText(error), tone: "error" });
  };

  const stopEditing = () => {
    setEditing(false);
    setBase(null);
    setConflict(false);
  };

  const save = useMutation({
    mutationFn: (input: { locale: string; expectedUpdatedAt: string | null }) =>
      releasesApi.saveStore(item.id, input.locale, { body: draft, expectedUpdatedAt: input.expectedUpdatedAt }),
    onSuccess: (response, { locale }) => {
      apply(response);
      stopEditing();
      if (pending === locale) setPending(null);
      setSelected(response.note?.locale ?? locale);
      pushToast({
        title: t("roadmap.releaseNotes.store.saved", { language: storeLocaleName(locale, viewerLocale) }),
        tone: "success",
      });
    },
    onError: (error) => {
      if (isNoteChanged(error)) {
        // Keep the person's text and the version they started from; the newer text shows next to it.
        setConflict(true);
        reload();
        return;
      }
      fail(error);
    },
  });

  const approve = useMutation({
    mutationFn: (target: ReleaseNoteView) =>
      releasesApi.approveStore(item.id, target.locale, { expectedUpdatedAt: target.updatedAt }),
    onSuccess: (response, target) => {
      apply(response);
      pushToast({
        title: t("roadmap.releaseNotes.store.approved", { language: storeLocaleName(target.locale, viewerLocale) }),
        tone: "success",
      });
    },
    onError: (error) => {
      if (isNoteChanged(error)) {
        // Approve only what was read: show the newer text and let the decider read it first.
        reload();
        pushToast({ title: t("roadmap.releaseNotes.store.approveChanged"), tone: "warn" });
        return;
      }
      fail(error);
    },
  });

  const remove = useMutation({
    mutationFn: (locale: string) => releasesApi.deleteStore(item.id, locale),
    onSuccess: (response, locale) => {
      apply(response);
      stopEditing();
      const remaining = orderStoreLocales(response.notes.store.map((entry) => entry.locale)).filter((code) => code !== locale);
      setSelected(defaultStoreLocale(remaining, i18n.language));
      pushToast({
        title: t("roadmap.releaseNotes.store.removed", { language: storeLocaleName(locale, viewerLocale) }),
        tone: "success",
      });
    },
    onError: fail,
  });

  const select = (locale: string) => {
    if (pending && locale !== pending && !saved.includes(pending)) setPending(null);
    setSelected(locale);
    stopEditing();
  };

  const startEditing = (target: ReleaseNoteView) => {
    setDraft(target.body);
    setBase(noteEditBase(target));
    setConflict(false);
    setEditing(true);
  };

  const cancelEdit = () => {
    stopEditing();
    if (isNew) {
      setPending(null);
      setSelected(defaultStoreLocale(saved, i18n.language));
    }
  };

  const takeTheirs = () => {
    if (!note) return;
    setDraft(note.body);
    setBase(noteEditBase(note));
    setConflict(false);
  };

  const keepMine = () => {
    if (!current) return;
    // The person saw the newer text (or that it was removed) and chose theirs.
    const next = noteEditBase(note);
    setBase(next);
    setConflict(false);
    save.mutate({ locale: current, expectedUpdatedAt: next.updatedAt });
  };

  // Hidden while a save runs, so a refetch that brings the person's own new text never reads as a conflict.
  const showConflict = editing && !save.isPending && (conflict || changedMeanwhile);
  const left = charactersLeft(draft, max);
  const empty = !draft.trim();
  const dir = current ? storeLocaleDir(current) : "ltr";
  const { approved, total } = notes.storeApproval;

  return (
    <section aria-labelledby={`${ids}-title`} className={cardClassName}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
          <h2 id={`${ids}-title`} className="text-sm font-semibold text-foreground">
            {t("roadmap.releaseNotes.store.title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("roadmap.releaseNotes.store.help")}</p>
          <p className="text-xs text-muted-foreground">{approversText(notes, t)}</p>
        </div>
        {total > 0 ? (
          <span className="self-start whitespace-nowrap rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground">
            {t("roadmap.releaseNotes.store.approvedCount", { approved, total })}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {locales.length > 0 ? (
          <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1" role="group" aria-label={t("roadmap.releaseNotes.store.languages")}>
            {locales.map((locale) => {
              const entry = notes.store.find((candidate) => candidate.locale === locale) ?? null;
              const state = entry ? entry.status : "new";
              const active = locale === current;
              return (
                <button
                  key={locale}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${storeLocaleName(locale, viewerLocale)} · ${t(`roadmap.releaseNotes.store.status.${state}`)}`}
                  onClick={() => select(locale)}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors",
                    active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {storeLocaleTag(locale)}
                  {state === "approved" ? <Check aria-hidden="true" className="size-3.5" /> : null}
                </button>
              );
            })}
          </div>
        ) : null}
        <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />
          {t("roadmap.releaseNotes.store.addLanguage")}
        </Button>
      </div>

      {!current ? <p className="text-sm text-muted-foreground">{t("roadmap.releaseNotes.store.empty")}</p> : null}

      {current ? (
        <div className="flex flex-col gap-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-foreground">
                {editing ? <label htmlFor={`${ids}-text`}>{languageName}</label> : languageName}
              </h3>
              <StatusChip status={note ? note.status : "new"} />
            </div>
            {!editing && note ? (
              <div className="flex flex-wrap gap-2">
                {notes.canApprove && note.status === "draft" ? (
                  <Button
                    type="button"
                    size="sm"
                    className="h-11 sm:h-9"
                    disabled={approve.isPending}
                    onClick={() => approve.mutate(note)}
                  >
                    <Check aria-hidden="true" />
                    {approve.isPending ? t("roadmap.releaseNotes.store.approving") : t("roadmap.releaseNotes.store.approve")}
                  </Button>
                ) : null}
                <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => startEditing(note)}>
                  {t("roadmap.releaseNotes.store.edit")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-11 text-destructive hover:text-destructive sm:h-9"
                  aria-label={t("roadmap.releaseNotes.store.removeLabel", { language: languageName })}
                  disabled={remove.isPending}
                  onClick={() => setConfirmRemove(true)}
                >
                  <Trash2 aria-hidden="true" />
                  {t("roadmap.releaseNotes.store.remove")}
                </Button>
              </div>
            ) : null}
          </div>

          {editing ? (
            <div className="flex flex-col gap-2">
              {note?.status === "approved" ? (
                <p className="rounded-lg bg-muted px-3 py-2 text-xs text-foreground">{t("roadmap.releaseNotes.store.approvalResets")}</p>
              ) : null}
              <Textarea
                id={`${ids}-text`}
                lang={current}
                dir={dir}
                rows={8}
                value={draft}
                aria-describedby={`${ids}-counter`}
                aria-invalid={left < 0 ? true : undefined}
                onChange={(event) => setDraft(event.target.value)}
              />
              <Counter id={`${ids}-counter`} text={draft} max={max} />
              {notes.platform === "android" ? (
                <p className="text-xs text-muted-foreground">{t("roadmap.releaseNotes.store.playLimit")}</p>
              ) : null}
              {showConflict ? (
                <NoteConflict
                  note={note}
                  loading={!changedMeanwhile && loadingNotes}
                  busy={save.isPending}
                  identifiers={NO_IDENTIFIERS}
                  lang={current}
                  dir={dir}
                  onUseTheirs={takeTheirs}
                  onKeepMine={keepMine}
                />
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={cancelEdit}>
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  className="h-11 sm:h-10"
                  disabled={save.isPending || left < 0 || empty || showConflict}
                  onClick={() => save.mutate({ locale: current, expectedUpdatedAt: base?.updatedAt ?? null })}
                >
                  {t("roadmap.item.notes.save")}
                </Button>
              </div>
            </div>
          ) : note ? (
            <>
              <NoteText
                body={note.body}
                identifiers={NO_IDENTIFIERS}
                lang={note.locale}
                dir={dir}
                className="rounded-lg border border-border bg-muted/40 p-3"
              />
              <p className="text-xs text-muted-foreground">
                {t("roadmap.releaseNotes.store.counter", {
                  length: new Intl.NumberFormat(viewerLocale).format(note.length),
                  max: new Intl.NumberFormat(viewerLocale).format(note.maxLength),
                })}
              </p>
              <NoteMeta note={note} />
              <p className="text-xs text-muted-foreground">{t("roadmap.releaseNotes.store.pasteHint")}</p>
            </>
          ) : null}
        </div>
      ) : null}

      <AddStoreLocaleDialog
        open={adding}
        onOpenChange={setAdding}
        existing={saved}
        onAdd={(locale) => {
          setPending(locale);
          setSelected(locale);
          setDraft("");
          setBase({ updatedAt: null });
          setConflict(false);
          setEditing(true);
        }}
      />
      <ConfirmActionDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t("roadmap.releaseNotes.store.removeTitle", { language: languageName })}
        text={t("roadmap.releaseNotes.store.removeText")}
        confirmLabel={t("roadmap.releaseNotes.store.remove")}
        onConfirm={() => {
          if (current) remove.mutate(current);
        }}
      />
    </section>
  );
}

/** "Sürüm notu" tab of a release: the internal note and the store "What's New" texts per language. */
export function PlanReleaseNotes({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const query = useReleaseNotes(item.id, item.kind === "release");
  const errorText = useReleaseErrorText();
  const identifiers = useMemo(
    () => new Set(item.issues.map((issue) => issue.identifier).filter((value): value is string => Boolean(value))),
    [item.issues],
  );

  if (query.isLoading) return <p className="text-sm text-muted-foreground">{t("roadmap.releaseNotes.loading")}</p>;
  if (query.isError || !query.data) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-5">
        <p className="text-sm font-medium text-destructive">{t("roadmap.releaseNotes.loadError")}</p>
        {query.error ? <p className="text-sm text-muted-foreground">{errorText(query.error)}</p> : null}
        <Button type="button" variant="outline" onClick={() => void query.refetch()}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <InternalNoteCard item={item} notes={query.data} identifiers={identifiers} />
      {/* Fork (release-work), 2026-11-30: a web, backend, server or panel release never goes to a store. */}
      {hasStoreReview(planPlatform(item)) ? <StoreNotesCard item={item} notes={query.data} /> : null}
    </div>
  );
}
