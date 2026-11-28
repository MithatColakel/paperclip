import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lightbulb } from "lucide-react";
import type { DecisionDetail } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { authApi } from "../../../../api/auth";
import { roomsApi } from "../../../../api/rooms";
import { useToastActions } from "../../../../context/ToastContext";
import { useForkTranslation } from "../../../../i18n";
import { queryKeys } from "../../../../lib/queryKeys";
import {
  categoryWord,
  delegationDismissalKey,
  delegationRuleDraft,
  delegationSuggestion,
  isDelegationDismissed,
  readDelegationDismissal,
  writeDelegationDismissal,
} from "./decision-detail-model";

/**
 * B7 "Bu türü odaya bırak": after the viewer approved their last decisions of
 * this room and type, a quiet suggestion opens a draft standing rule. The
 * viewer edits it and saves it only with an explicit confirm (Vazgeç left,
 * Kuralı kaydet right), through the room's existing standing-rule endpoint.
 * "Şimdi değil" is remembered in this browser for this run of approvals.
 * `onClosed` is called when the suggestion goes away (dismissed or saved), so
 * the page can move the keyboard focus to what follows it.
 */
export function DelegationSuggestion({ detail, onClosed }: { detail: DecisionDetail; onClosed?: () => void }) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const fieldId = useId();
  const helpId = useId();
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const openRef = useRef<HTMLButtonElement | null>(null);
  /** Set when the draft is closed with Vazgeç, so the focus goes back to the button that opened it. */
  const returnFocus = useRef(false);
  const [closed, setClosed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const hint = delegationSuggestion(detail);
  const session = useQuery({ queryKey: queryKeys.auth.session, queryFn: () => authApi.getSession(), enabled: Boolean(hint) });
  const userId = session.data?.user?.id ?? session.data?.session?.userId ?? null;
  const storageKey = hint ? delegationDismissalKey(userId, hint) : null;
  const dismissed = hint && storageKey ? isDelegationDismissed(readDelegationDismissal(storageKey), hint) : false;

  useEffect(() => {
    if (editing) {
      fieldRef.current?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      openRef.current?.focus();
    }
  }, [editing]);

  const save = useMutation({
    mutationFn: (body: string) => roomsApi.createStandingRule(hint!.room.id, body),
    onSuccess: async () => {
      setEditing(false);
      setClosed(true);
      onClosed?.();
      pushToast({ title: t("decisionDetail.delegation.saved"), body: draft.trim(), tone: "success" });
      // The room's rules (here and on the room page) come under ["departments"].
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ title: t("decisionDetail.delegation.error", { message }), tone: "error" });
    },
  });

  // Wait for the viewer's session, so a dismissed suggestion does not flash before it is known.
  if (!hint || closed || dismissed || session.isLoading) return null;
  const category = categoryWord(t, hint.category, i18n.language);

  return (
    <aside
      aria-label={t("decisionDetail.delegation.title", { room: hint.room.name })}
      className="flex flex-col gap-3 rounded-xl border border-dashed border-border bg-muted/40 p-4 text-sm"
    >
      <div className="flex items-start gap-3">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium text-foreground">{t("decisionDetail.delegation.title", { room: hint.room.name })}</p>
          <p className="text-muted-foreground">
            {t("decisionDetail.delegation.text", { category, count: hint.approvedInARow })}
          </p>
        </div>
      </div>

      {editing ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const body = draft.trim();
            if (body.length > 0 && !save.isPending) save.mutate(body);
          }}
        >
          <label htmlFor={fieldId} className="font-medium text-foreground">
            {t("decisionDetail.delegation.label")}
          </label>
          <Textarea
            id={fieldId}
            ref={fieldRef}
            value={draft}
            rows={4}
            aria-describedby={helpId}
            onChange={(event) => setDraft(event.target.value)}
          />
          <p id={helpId} className="text-xs text-muted-foreground">
            {t("decisionDetail.delegation.help")}
          </p>
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={save.isPending}
              onClick={() => {
                returnFocus.current = true;
                setEditing(false);
              }}
            >
              {t("decisionDetail.delegation.cancel")}
            </Button>
            <Button type="submit" className="min-h-11" disabled={save.isPending || draft.trim().length === 0}>
              {t("decisionDetail.delegation.save")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2 sm:pl-7">
          <Button
            ref={openRef}
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => {
              setDraft(delegationRuleDraft(t, hint, i18n.language));
              setEditing(true);
            }}
          >
            {t("decisionDetail.delegation.open")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => {
              if (storageKey) writeDelegationDismissal(storageKey, hint.streakEndsAt);
              setClosed(true);
              onClosed?.();
            }}
          >
            {t("decisionDetail.delegation.dismiss")}
          </Button>
        </div>
      )}
    </aside>
  );
}
