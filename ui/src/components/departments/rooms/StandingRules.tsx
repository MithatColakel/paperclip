import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { DepartmentStandingRule, DepartmentSummary } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { agentIntegrationKeys } from "../../../api/agentIntegrations";
import { ApiError } from "../../../api/client";
import { roomsApi, type StandingRuleRecord } from "../../../api/rooms";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { partitionRules } from "./room-helpers";

const RULE_MAX_LENGTH = 2000;

function isForbidden(error: unknown) {
  return error instanceof ApiError && error.status === 403;
}

function toRule(record: StandingRuleRecord): DepartmentStandingRule {
  return {
    id: record.id,
    body: record.body,
    createdByUserId: record.createdByUserId ?? null,
    createdAt: record.createdAt ?? new Date().toISOString(),
    archivedAt: record.archivedAt ?? null,
  };
}

interface StandingRulesProps {
  room: Pick<DepartmentSummary, "id" | "standingRules" | "archivedStandingRules">;
  /** False when the viewer may not change rules; null while unknown (the server decides). */
  canManage: boolean | null;
}

interface RuleRowProps {
  rule: DepartmentStandingRule;
  on: boolean;
  textId: string;
  editable: boolean;
  busy: boolean;
  onSwitch: (rule: DepartmentStandingRule, on: boolean) => void;
  switchRef: (element: HTMLButtonElement | null) => void;
}

function RuleRow({ rule, on, textId, editable, busy, onSwitch, switchRef }: RuleRowProps) {
  const { t } = useForkTranslation();
  return (
    <li className="flex items-start justify-between gap-4 border-t border-border py-3 first:border-t-0">
      <p
        id={textId}
        className={on ? "min-w-0 text-sm leading-relaxed text-foreground wrap-anywhere" : "min-w-0 text-sm leading-relaxed text-muted-foreground wrap-anywhere"}
      >
        {rule.body}
      </p>
      <span className="flex shrink-0 items-center gap-2 pt-0.5 text-xs text-muted-foreground">
        <span aria-hidden="true">{on ? t("rooms.rules.on") : t("rooms.rules.off")}</span>
        {/*
          The switch's name is the rule itself; its state says on or off. A wider touch area keeps it
          easy to hit. While it saves it stays focusable (a disabled button would drop the focus) and
          ignores further presses.
        */}
        <ToggleSwitch
          ref={switchRef}
          checked={on}
          aria-labelledby={textId}
          aria-busy={busy || undefined}
          aria-disabled={busy || undefined}
          disabled={!editable}
          className="after:absolute after:-inset-3"
          onCheckedChange={(next) => {
            if (!busy) onSwitch(rule, next);
          }}
        />
      </span>
    </li>
  );
}

/**
 * Kurallar: the room's standing rules, each with an on/off switch. The rules
 * that are on go to the room's agents and its lead agent in every run (the
 * "Odanın kalıcı kuralları" part of their run brief; a very long list sends the
 * newest and says how many are left out) and stay readable in the room list
 * (GET departments). A switched-off rule is not sent; it moves to
 * "Kapalı kurallar", where it can be switched back on. Owners and the room's
 * deciders change rules; everyone else sees them.
 */
export function StandingRules({ room, canManage }: StandingRulesProps) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const formId = useId();
  /** Rules added or switched during this visit, shown at once (the room list refreshes later). */
  const [changes, setChanges] = useState<ReadonlyMap<string, DepartmentStandingRule>>(() => new Map());
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [forbidden, setForbidden] = useState(false);
  /** A switched rule moves to the other list; its switch keeps the focus there. */
  const switches = useRef(new Map<string, HTMLButtonElement>());
  const [focusRuleId, setFocusRuleId] = useState<string | null>(null);
  const editable = canManage !== false && !forbidden;
  const { on, off } = useMemo(
    () => partitionRules(room.standingRules, room.archivedStandingRules ?? [], changes),
    [room.standingRules, room.archivedStandingRules, changes],
  );

  useEffect(() => {
    if (!focusRuleId) return;
    switches.current.get(focusRuleId)?.focus();
    setFocusRuleId(null);
  }, [focusRuleId, on, off]);

  const refreshRooms = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["departments"] }),
      // Every agent's run brief holds the rules of its rooms that are on (the agent
      // Permissions tab reads it under agentIntegrationKeys.brief(agentId)).
      queryClient.invalidateQueries({ queryKey: [...agentIntegrationKeys.all, "brief"] }),
    ]);
  const remember = (rule: DepartmentStandingRule) => setChanges((current) => new Map(current).set(rule.id, rule));
  const setBusy = (id: string, busy: boolean) =>
    setBusyIds((current) => {
      const next = new Set(current);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });

  const errorText = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    return t("rooms.rules.error", { message });
  };

  const onError = (error: unknown) => {
    if (isForbidden(error)) {
      setForbidden(true);
      return;
    }
    pushToast({ title: errorText(error), tone: "error" });
  };

  const toggle = useMutation({
    mutationFn: ({ rule, on: next }: { rule: DepartmentStandingRule; on: boolean }) =>
      roomsApi.updateStandingRule(rule.id, { archived: !next }),
    onMutate: ({ rule }) => setBusy(rule.id, true),
    onSuccess: async (record, { rule, on: next }) => {
      remember({ ...rule, archivedAt: next ? null : (record.archivedAt ?? new Date().toISOString()) });
      setFocusRuleId(rule.id);
      pushToast({ title: next ? t("rooms.rules.switchedOn") : t("rooms.rules.switchedOff"), body: rule.body, tone: "success" });
      await refreshRooms();
    },
    onError,
    onSettled: (_result, _error, { rule }) => setBusy(rule.id, false),
  });

  const create = useMutation({
    mutationFn: (body: string) => roomsApi.createStandingRule(room.id, body),
    onSuccess: async (record) => {
      remember(toRule(record));
      setDraft("");
      setAdding(false);
      pushToast({ title: t("rooms.rules.added"), body: record.body, tone: "success" });
      await refreshRooms();
    },
    onError,
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = draft.trim();
    if (body.length === 0 || create.isPending) return;
    create.mutate(body);
  };

  const row = (rule: DepartmentStandingRule, isOn: boolean) => (
    <RuleRow
      key={rule.id}
      rule={rule}
      on={isOn}
      textId={`${formId}-rule-${rule.id}`}
      editable={editable}
      busy={busyIds.has(rule.id)}
      onSwitch={(target, next) => toggle.mutate({ rule: target, on: next })}
      switchRef={(element) => {
        if (element) switches.current.set(rule.id, element);
        else switches.current.delete(rule.id);
      }}
    />
  );

  return (
    <section aria-labelledby={`${formId}-title`} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-col gap-1">
        <h2 id={`${formId}-title`} className="text-base font-semibold text-foreground">
          {t("rooms.rules.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("rooms.rules.subtitle")}</p>
      </div>

      {on.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("rooms.rules.empty")}</p>
      ) : (
        <ul className="flex flex-col" aria-label={t("rooms.rules.onTitle")}>
          {on.map((rule) => row(rule, true))}
        </ul>
      )}

      {!editable ? (
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">{t("rooms.rules.noPermission")}</p>
      ) : adding ? (
        <form onSubmit={submit} className="flex flex-col gap-2 border-t border-border pt-4">
          <label htmlFor={`${formId}-new`} className="text-sm font-medium text-foreground">
            {t("rooms.rules.newLabel")}
          </label>
          <Textarea
            id={`${formId}-new`}
            value={draft}
            rows={3}
            maxLength={RULE_MAX_LENGTH}
            placeholder={t("rooms.rules.placeholder")}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="lg"
              className="min-h-11"
              onClick={() => {
                setAdding(false);
                setDraft("");
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              size="lg"
              className="min-h-11"
              disabled={create.isPending || draft.trim().length === 0}
            >
              {t("rooms.rules.save")}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="min-h-11 self-start"
          onClick={() => setAdding(true)}
        >
          <Plus aria-hidden="true" />
          {t("rooms.rules.add")}
        </Button>
      )}

      {off.length > 0 ? (
        <section aria-labelledby={`${formId}-off-title`} className="flex flex-col gap-1 border-t border-border pt-4">
          <h3 id={`${formId}-off-title`} className="text-sm font-semibold text-foreground">
            {t("rooms.rules.offTitle", { count: off.length })}
          </h3>
          <p className="text-sm text-muted-foreground">{t("rooms.rules.offSubtitle")}</p>
          <ul className="flex flex-col">{off.map((rule) => row(rule, false))}</ul>
        </section>
      ) : null}
    </section>
  );
}
