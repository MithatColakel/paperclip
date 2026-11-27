import { useId, useState } from "react";
import type { RoadmapItemDetail } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { usePlanUpdate } from "./use-plan-mutations";

type NoteField = "summary" | "notes";

const LIMITS: Record<NoteField, number> = { summary: 2000, notes: 50_000 };

function NoteCard({ item, field }: { item: RoadmapItemDetail; field: NoteField }) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const update = usePlanUpdate(item.id);
  const fieldId = useId();
  const value = item[field] ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const title = field === "summary" ? t("roadmap.item.notes.summary") : t("roadmap.item.notes.notes");

  const save = () => {
    const text = draft.trim() ? (field === "summary" ? draft.trim() : draft) : null;
    update.mutate(
      field === "summary" ? { summary: text } : { notes: text },
      {
        onSuccess: () => {
          setEditing(false);
          pushToast({ title: t("roadmap.item.notes.saved"), tone: "success" });
        },
        onError: (error) => {
          const message = error instanceof Error ? error.message : String(error);
          pushToast({ title: t("roadmap.item.notes.saveError", { message }), tone: "error" });
        },
      },
    );
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-sm font-semibold text-foreground">
            {editing ? <label htmlFor={fieldId}>{title}</label> : title}
          </h2>
          {field === "notes" ? <p className="text-xs text-muted-foreground">{t("roadmap.item.notes.notesHelp")}</p> : null}
        </div>
        {!editing ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={field === "summary" ? t("roadmap.item.notes.editSummary") : t("roadmap.item.notes.editNotes")}
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
          >
            {t("roadmap.item.notes.edit")}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <div className="flex flex-col gap-3">
          <Textarea
            id={fieldId}
            rows={field === "summary" ? 4 : 10}
            value={draft}
            maxLength={LIMITS[field]}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={() => setEditing(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="button" className="h-11 sm:h-10" disabled={update.isPending} onClick={save}>
              {t("roadmap.item.notes.save")}
            </Button>
          </div>
        </div>
      ) : value ? (
        <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">{value}</p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("roadmap.item.notes.empty")}</p>
      )}
    </section>
  );
}

/** The plan's summary and free notes, both editable. */
export function PlanNotes({ item }: { item: RoadmapItemDetail }) {
  return (
    <div className="flex flex-col gap-4">
      <NoteCard item={item} field="summary" />
      <NoteCard item={item} field="notes" />
    </div>
  );
}
