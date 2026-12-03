import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink } from "lucide-react";
import {
  DECISION_CATEGORIES,
  companyRoleCanDecide,
  type DecisionCenterPerson,
  type DecisionTiming,
  type DecisionUrgency,
  type DepartmentSettingsMemberRole,
  type DepartmentSummary,
  type DepartmentsResponse,
  type SkippedRoomPerson,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { accessApi } from "../../../api/access";
import { agentsApi } from "../../../api/agents";
import { projectsApi } from "../../../api/projects";
import { roomSettingsApi } from "../../../api/roomSettings";
import { PersonAvatar, RoomDot } from "../../../components/departments/rooms/RoomVisuals";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ArchiveRoomDialog } from "./ArchiveRoomDialog";
import { ColorPicker, SectionCard, TimingCard, peopleNames } from "./RoomSettingsParts";
import {
  ROOM_DESCRIPTION_MAX,
  ROOM_NAME_MAX,
  RoomSaveError,
  agentPlacement,
  allowedRoomChanges,
  answeringDeciderCount,
  categoryHint,
  companyRoleKey,
  draftFromRoom,
  draftsEqual,
  errorText,
  hasChanges,
  lockedForSorumlu,
  projectPlacement,
  roomChanges,
  saveRoomChanges,
  setLead,
  setPersonRole,
  toggleAgent,
  toggleCategory,
  toggleProject,
  validateDraft,
  type PersonRole,
  type RoomDraft,
  type RoomEditAccess,
  type RoomSaveStep,
} from "./room-form";

interface PersonRow {
  userId: string;
  name: string;
  /** No longer an active member of the company. */
  inactive: boolean;
  /** Their company role, when the page knows it (room managers see it). */
  companyRole: string | null;
  /** A viewer: may be a member of the room, not a decider. */
  cannotDecide: boolean;
}

function Hint({ tone = "muted", children }: { tone?: "muted" | "change" | "blocked"; children: string }) {
  return (
    <span
      className={cn(
        "block text-xs",
        tone === "muted" && "text-muted-foreground",
        tone === "change" && "font-medium text-foreground",
        tone === "blocked" && "text-destructive",
      )}
    >
      {children}
    </span>
  );
}

function CheckRow({
  id,
  checked,
  disabled,
  onChange,
  label,
  badge,
  hint,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  badge?: string | null;
  hint?: ReactNode;
}) {
  const hintId = `${id}-hint`;
  return (
    <li className="flex items-start gap-3 border-t border-border py-2.5 first:border-t-0">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        onCheckedChange={(value) => onChange(value === true)}
        className="mt-0.5 size-5 sm:size-4"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Label htmlFor={id} className={cn("flex flex-wrap items-center gap-2 text-sm", disabled && "cursor-not-allowed")}>
          <span className="font-medium text-foreground">{label}</span>
          {badge ? (
            <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-foreground">{badge}</span>
          ) : null}
        </Label>
        {hint ? <div id={hintId}>{hint}</div> : null}
      </div>
    </li>
  );
}

/**
 * While the room has unsaved edits, leaving the page asks first: reloading or
 * closing the tab (the browser's own prompt) and following a link (the
 * sidebar, the back link, the room's page). The browser's back button is not
 * caught: the app's router has no navigation blocker.
 */
function useLeaveGuard(dirty: boolean, message: string) {
  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement) || (anchor.target && anchor.target !== "_self")) return;
      let next: URL;
      let current: URL;
      try {
        next = new URL(anchor.href, window.location.href);
        current = new URL(window.location.href);
      } catch {
        return;
      }
      if (next.origin !== current.origin) return;
      if (next.pathname === current.pathname && next.search === current.search) return;
      if (window.confirm(message)) return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, message]);
}

function QueryProblem({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useForkTranslation();
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-foreground">{text}</span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {t("common.retry")}
      </Button>
    </div>
  );
}

/**
 * Settings › Odalar › one room: name, colour, description and place; who
 * decides and who is a member; the lead and the agents; the products; the
 * decision types it decides; its rules; archiving. One "Kaydet" sends only
 * what changed. Fork (owner decision 2026-12-03): the room's Responsible
 * person (Sorumlu) changes its name, description, colour, room lead, agents
 * and products of no other room; people, decision types, place and archiving
 * stay with owners and admins. Everyone else sees it read-only.
 */
export function RoomEditor({
  companyId,
  room,
  list,
  owners,
  timing,
  access,
  memberRoles,
  skippedRoomPeople,
  onBack,
}: {
  companyId: string;
  room: DepartmentSummary;
  list: DepartmentsResponse;
  owners: readonly DecisionCenterPerson[];
  timing: Record<DecisionUrgency, DecisionTiming>;
  /** Who is editing: an owner or admin, the room's Responsible person, or nobody (read-only). */
  access: RoomEditAccess;
  /** Company roles of the active people (sent to room managers only). */
  memberRoles: readonly DepartmentSettingsMemberRole[];
  /** People of the active rooms who do not count (left, or viewers named as deciders). */
  skippedRoomPeople: readonly SkippedRoomPerson[];
  onBack: () => void;
}) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const ids = {
    name: useId(),
    description: useId(),
    color: useId(),
    position: useId(),
    lead: useId(),
    people: useId(),
    agents: useId(),
    products: useId(),
    types: useId(),
    footer: useId(),
  };
  const roomIds = useMemo(() => list.departments.map((entry) => entry.id), [list.departments]);
  const position = Math.max(0, roomIds.indexOf(room.id));
  const baseDraft = useMemo(() => draftFromRoom(room, position), [room, position]);
  const [draft, setDraft] = useState<RoomDraft>(baseDraft);
  const lastBase = useRef(baseDraft);
  const resetOnNextData = useRef(false);
  const [saveError, setSaveError] = useState<{ text: string; done: RoomSaveStep[] } | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);

  // New data from the server: take it, unless the person has edits of their own (then keep them).
  useEffect(() => {
    const previous = lastBase.current;
    lastBase.current = baseDraft;
    if (resetOnNextData.current) {
      resetOnNextData.current = false;
      setDraft(baseDraft);
      return;
    }
    setDraft((current) => (draftsEqual(current, previous) ? baseDraft : current));
  }, [baseDraft]);

  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
  });
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
  });
  const directoryQuery = useQuery({
    queryKey: queryKeys.access.companyUserDirectory(companyId),
    queryFn: () => accessApi.listUserDirectory(companyId),
  });

  const collator = useMemo(() => new Intl.Collator(i18n.language === "tr" ? "tr-TR" : "en-US"), [i18n.language]);

  // Who cannot decide: viewers by their company role (room managers get the roles), and the people
  // this room names as deciders whom the server already skips as viewers (for everyone else).
  const roleOf = useMemo(() => new Map(memberRoles.map((entry) => [entry.userId, entry.membershipRole])), [memberRoles]);
  const cannotDecide = useMemo(() => {
    const ids = new Set(memberRoles.filter((entry) => !companyRoleCanDecide(entry.membershipRole)).map((entry) => entry.userId));
    for (const person of skippedRoomPeople) {
      if (person.departmentId === room.id && person.reason === "cannot_decide") ids.add(person.userId);
    }
    return ids;
  }, [memberRoles, room.id, skippedRoomPeople]);

  const people: PersonRow[] = useMemo(() => {
    const rows = new Map<string, PersonRow>();
    for (const entry of directoryQuery.data?.users ?? []) {
      rows.set(entry.principalId, {
        userId: entry.principalId,
        name: entry.user?.name?.trim() || entry.user?.email?.trim() || entry.principalId,
        inactive: false,
        companyRole: roleOf.get(entry.principalId) ?? null,
        cannotDecide: cannotDecide.has(entry.principalId),
      });
    }
    if (directoryQuery.data) {
      for (const member of room.members) {
        if (!rows.has(member.userId)) {
          rows.set(member.userId, {
            userId: member.userId,
            name: member.name ?? member.userId,
            inactive: true,
            companyRole: null,
            cannotDecide: false,
          });
        }
      }
    }
    return [...rows.values()].sort((a, b) => collator.compare(a.name, b.name));
  }, [cannotDecide, collator, directoryQuery.data, roleOf, room.members]);

  // Terminated agents and archived products are offered only while the room has them (or the edit does).
  const agents = useMemo(
    () =>
      (agentsQuery.data ?? [])
        .filter(
          (agent) =>
            agent.status !== "terminated"
            || baseDraft.agentIds.includes(agent.id)
            || draft.agentIds.includes(agent.id)
            || draft.leadAgentId === agent.id,
        )
        .sort((a, b) => collator.compare(a.name, b.name)),
    [agentsQuery.data, baseDraft.agentIds, collator, draft.agentIds, draft.leadAgentId],
  );
  const products = useMemo(() => {
    if (!projectsQuery.data) return [];
    const listed = projectsQuery.data
      .filter((project) => !project.archivedAt || baseDraft.projectIds.includes(project.id) || draft.projectIds.includes(project.id))
      .map((project) => ({ id: project.id, name: project.name }));
    // The product list leaves archived products out; the room still names its own.
    for (const project of room.projects) {
      if (!listed.some((entry) => entry.id === project.id)) listed.push({ id: project.id, name: project.name });
    }
    return listed.sort((a, b) => collator.compare(a.name, b.name));
  }, [baseDraft.projectIds, collator, draft.projectIds, projectsQuery.data, room.projects]);

  const canManage = access === "admin";
  const canEdit = access !== "none";
  // A Responsible person never sends people, decision types or the room's place.
  const changes = useMemo(() => allowedRoomChanges(roomChanges(room, draft, roomIds), access), [access, draft, room, roomIds]);
  const dirty = hasChanges(changes);
  const activeUserIds = useMemo(
    () => new Set((directoryQuery.data?.users ?? []).map((entry) => entry.principalId)),
    [directoryQuery.data],
  );
  const problems = useMemo(
    () =>
      directoryQuery.data
        ? validateDraft(draft, {
          activeUserIds,
          nameOf: (userId) => people.find((person) => person.userId === userId)?.name ?? userId,
          cannotDecide,
        })
        : validateDraft(draft, { activeUserIds: new Set(Object.keys(draft.members)), nameOf: (userId) => userId }),
    [activeUserIds, cannotDecide, directoryQuery.data, draft, people],
  );
  const nameProblem = problems.find((problem) => problem.field === "name");
  const ownerNames = peopleNames(owners);
  const answering = answeringDeciderCount(draft, {
    activeUserIds: directoryQuery.data ? activeUserIds : new Set(Object.keys(draft.members)),
    cannotDecide,
  });

  const save = useMutation({
    mutationFn: () => saveRoomChanges({ companyId, roomId: room.id, changes }, roomSettingsApi),
    onSuccess: async () => {
      setSaveError(null);
      resetOnNextData.current = true;
      pushToast({ title: t("roomSettings.editor.saved", { room: draft.name.trim() || room.name }), tone: "success" });
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    onError: async (failure) => {
      const cause = failure instanceof RoomSaveError ? failure.failure : failure;
      const text = errorText(cause);
      setSaveError({
        text: t(`roomSettings.errors.${text.key}`, text.values),
        done: failure instanceof RoomSaveError ? failure.done : [],
      });
      // Whatever was saved shows at once; the rest stays as an edit to try again.
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
  });

  const readOnly = !canEdit;
  const busy = save.isPending;
  const canSave = canEdit && dirty && problems.length === 0 && !busy;
  useLeaveGuard(canEdit && dirty, t("roomSettings.editor.leaveConfirm"));
  const lead = draft.leadAgentId ? agentPlacement(draft.leadAgentId, draft, room, list) : null;
  const leadName = draft.leadAgentId ? agents.find((agent) => agent.id === draft.leadAgentId)?.name ?? room.leadAgent?.name ?? null : null;

  return (
    <div className="flex flex-col gap-6 pb-24">
      <header className="flex flex-col gap-3">
        <Link
          to="/company/settings/rooms"
          className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-medium text-muted-foreground hover:text-foreground sm:min-h-0"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {t("roomSettings.editor.back")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <RoomDot color={draft.color} className="size-3" />
            <h1
              tabIndex={-1}
              data-room-settings-heading=""
              className="truncate text-lg font-semibold text-foreground outline-none"
            >
              {draft.name.trim() || room.name}
            </h1>
          </div>
          <Link
            to={`/rooms/${encodeURIComponent(room.key)}`}
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-foreground underline-offset-4 hover:underline sm:min-h-0"
          >
            {t("roomSettings.editor.openRoom")}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </Link>
        </div>
        {readOnly ? (
          <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">{t("roomSettings.readOnly")}</p>
        ) : access === "sorumlu" ? (
          <p data-testid="room-editor-sorumlu-note" className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
            {t("roomSettings.editor.sorumluNote")}
          </p>
        ) : null}
      </header>

      <fieldset disabled={readOnly || busy} className="flex min-w-0 flex-col gap-6">
        <legend className="sr-only">{t("roomSettings.editor.legend", { room: room.name })}</legend>

        <SectionCard title={t("roomSettings.editor.details.title")}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.name}>{t("roomSettings.editor.details.name")}</Label>
              <Input
                id={ids.name}
                value={draft.name}
                maxLength={ROOM_NAME_MAX + 20}
                aria-invalid={nameProblem ? true : undefined}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
              {nameProblem ? <Hint tone="blocked">{t(`roomSettings.editor.problems.${nameProblem.key}`)}</Hint> : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.position}>{t("roomSettings.editor.details.position")}</Label>
              <NativeSelect
                id={ids.position}
                className="min-h-11 sm:min-h-9"
                value={String(draft.position)}
                disabled={!canManage}
                aria-describedby={!canManage ? `${ids.position}-admin` : undefined}
                onChange={(event) => setDraft({ ...draft, position: Number(event.target.value) })}
              >
                {roomIds.map((id, index) => (
                  <option key={id} value={String(index)}>
                    {t("roomSettings.editor.details.positionOption", { position: index + 1, total: roomIds.length })}
                  </option>
                ))}
              </NativeSelect>
              {!canManage && canEdit ? (
                <span id={`${ids.position}-admin`}>
                  <Hint>{t("roomSettings.editor.adminOnly")}</Hint>
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-2">
              <Label htmlFor={ids.description}>{t("roomSettings.editor.details.description")}</Label>
              <Textarea
                id={ids.description}
                value={draft.description}
                rows={2}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
              {draft.description.trim().length > ROOM_DESCRIPTION_MAX ? (
                <Hint tone="blocked">{t("roomSettings.editor.problems.descriptionTooLong")}</Hint>
              ) : (
                <Hint>{t("roomSettings.editor.details.descriptionHint")}</Hint>
              )}
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-2">
              <span id={ids.color} className="text-sm font-medium text-foreground">
                {t("roomSettings.editor.details.color")}
              </span>
              <ColorPicker
                value={draft.color}
                labelId={ids.color}
                disabled={readOnly || busy}
                onChange={(color) => setDraft({ ...draft, color })}
              />
            </div>
          </div>
        </SectionCard>

        <SectionCard title={t("roomSettings.editor.people.title")} description={t("roomSettings.editor.people.subtitle")}>
          {!canManage && canEdit ? <Hint>{t("roomSettings.editor.adminOnly")}</Hint> : null}
          {directoryQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : directoryQuery.isError ? (
            <QueryProblem text={t("roomSettings.editor.people.loadError")} onRetry={() => void directoryQuery.refetch()} />
          ) : people.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("roomSettings.editor.people.empty")}</p>
          ) : (
            <ul className="flex flex-col">
              {people.map((person) => {
                const role: PersonRole = draft.members[person.userId] ?? "none";
                const selectId = `${ids.people}-${person.userId}`;
                const hintId = `${selectId}-hint`;
                const viewerDecides = person.cannotDecide && role === "decider";
                const hints: ReactNode[] = [];
                if (person.inactive) hints.push(<Hint key="inactive" tone="blocked">{t("roomSettings.editor.people.inactive")}</Hint>);
                if (person.companyRole) {
                  hints.push(
                    <Hint key="role">
                      {t("roomSettings.editor.people.companyRole", {
                        role: t(`companyRoles.${companyRoleKey(person.companyRole)}`),
                      })}
                    </Hint>,
                  );
                }
                if (person.cannotDecide) {
                  hints.push(
                    <Hint key="viewer" tone={viewerDecides ? "blocked" : "muted"}>
                      {t("roomSettings.editor.people.viewerCannotDecide")}
                    </Hint>,
                  );
                }
                return (
                  <li key={person.userId} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-2.5 first:border-t-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <PersonAvatar name={person.name} />
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium text-foreground">{person.name}</span>
                        {hints.length > 0 ? <div id={hintId}>{hints}</div> : null}
                      </div>
                    </div>
                    <NativeSelect
                      id={selectId}
                      className="min-h-11 w-full sm:min-h-9 sm:w-48"
                      value={role}
                      aria-label={t("roomSettings.editor.people.roleLabel", { name: person.name })}
                      aria-describedby={hints.length > 0 ? hintId : undefined}
                      aria-invalid={person.inactive || viewerDecides ? true : undefined}
                      disabled={!canManage}
                      onChange={(event) => setDraft(setPersonRole(draft, person.userId, event.target.value as PersonRole))}
                    >
                      <option value="none">{t("roomSettings.editor.people.none")}</option>
                      <option value="decider" disabled={(person.inactive || person.cannotDecide) && role !== "decider"}>
                        {t("roomSettings.editor.people.decider")}
                      </option>
                      <option value="member" disabled={person.inactive && role !== "member"}>
                        {t("roomSettings.editor.people.member")}
                      </option>
                    </NativeSelect>
                  </li>
                );
              })}
            </ul>
          )}
          {answering === 0 ? (
            <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
              {ownerNames
                ? t("roomSettings.editor.people.noDecider", { owners: ownerNames })
                : t("roomSettings.editor.people.noDeciderGeneric")}
            </p>
          ) : answering > 1 ? (
            <p className="text-xs text-muted-foreground">{t("roomSettings.editor.people.twoDeciders")}</p>
          ) : null}
        </SectionCard>

        <SectionCard title={t("roomSettings.editor.agents.title")} description={t("roomSettings.editor.agents.subtitle")}>
          {agentsQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : agentsQuery.isError ? (
            <QueryProblem text={t("roomSettings.editor.agents.loadError")} onRetry={() => void agentsQuery.refetch()} />
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.lead}>{t("roomSettings.editor.agents.lead")}</Label>
                <NativeSelect
                  id={ids.lead}
                  className="min-h-11 sm:min-h-9 md:w-96"
                  value={draft.leadAgentId ?? ""}
                  onChange={(event) => setDraft(setLead(draft, event.target.value || null))}
                >
                  <option value="">{t("roomSettings.editor.agents.noLead")}</option>
                  {agents.map((agent) => {
                    const placement = agentPlacement(agent.id, draft, room, list);
                    // A Responsible person picks a lead only among this room's agents and agents of no room.
                    const otherRoom = !canManage && placement.currentRoom && placement.currentRoom.id !== room.id ? placement.currentRoom : null;
                    return (
                      <option key={agent.id} value={agent.id} disabled={Boolean(placement.leadsOtherRoom) || Boolean(otherRoom)}>
                        {placement.leadsOtherRoom
                          ? t("roomSettings.editor.agents.leadOptionTaken", { name: agent.name, room: placement.leadsOtherRoom.name })
                          : otherRoom
                            ? t("roomSettings.editor.agents.leadOptionOtherRoom", { name: agent.name, room: otherRoom.name })
                            : agent.name}
                      </option>
                    );
                  })}
                </NativeSelect>
                {lead?.movesIn && lead.currentRoom && leadName ? (
                  <Hint tone="change">{t("roomSettings.editor.agents.leadMovesIn", { name: leadName, room: lead.currentRoom.name })}</Hint>
                ) : (
                  <Hint>{t("roomSettings.editor.agents.leadHint")}</Hint>
                )}
              </div>
              {agents.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("roomSettings.editor.agents.empty")}</p>
              ) : (
                <ul aria-label={t("roomSettings.editor.agents.listLabel")} className="flex flex-col">
                  {agents.map((agent) => {
                    const placement = agentPlacement(agent.id, draft, room, list);
                    const blocked = Boolean(placement.leadsOtherRoom);
                    // Fork (2026-12-03): a Responsible person does not take agents from other rooms.
                    const sorumluLocked = !canManage && lockedForSorumlu(placement, room.id);
                    let hint: ReactNode = null;
                    if (placement.isLead) hint = <Hint>{t("roomSettings.editor.agents.leadLocked")}</Hint>;
                    else if (sorumluLocked) hint = <Hint>{t("roomSettings.editor.agents.otherRoomLocked", { room: placement.currentRoom!.name })}</Hint>;
                    else if (blocked) hint = <Hint tone="blocked">{t("roomSettings.editor.agents.leadsOther", { room: placement.leadsOtherRoom!.name })}</Hint>;
                    else if (placement.movesIn && placement.currentRoom) hint = <Hint tone="change">{t("roomSettings.editor.agents.movesIn", { room: placement.currentRoom.name })}</Hint>;
                    else if (placement.leaves) hint = <Hint tone="change">{t("roomSettings.editor.agents.leaves")}</Hint>;
                    else if (placement.currentRoom && placement.currentRoom.id !== room.id) hint = <Hint>{t("roomSettings.editor.agents.now", { room: placement.currentRoom.name })}</Hint>;
                    return (
                      <CheckRow
                        key={agent.id}
                        id={`${ids.agents}-${agent.id}`}
                        checked={placement.checked}
                        disabled={placement.isLead || sorumluLocked || (blocked && !placement.checked)}
                        onChange={(checked) => setDraft(toggleAgent(draft, agent.id, checked))}
                        label={agent.name}
                        badge={placement.isLead ? t("roomSettings.editor.agents.isLead") : null}
                        hint={hint}
                      />
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </SectionCard>

        <SectionCard title={t("roomSettings.editor.products.title")} description={t("roomSettings.editor.products.subtitle")}>
          {projectsQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : projectsQuery.isError ? (
            <QueryProblem text={t("roomSettings.editor.products.loadError")} onRetry={() => void projectsQuery.refetch()} />
          ) : products.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("roomSettings.editor.products.empty")}</p>
          ) : (
            <ul aria-label={t("roomSettings.editor.products.listLabel")} className="flex flex-col">
              {products.map((project) => {
                const placement = projectPlacement(project.id, draft, room, list);
                const sorumluLocked = !canManage && lockedForSorumlu(placement, room.id);
                let hint: ReactNode = null;
                if (sorumluLocked) hint = <Hint>{t("roomSettings.editor.products.otherRoomLocked", { room: placement.currentRoom!.name })}</Hint>;
                else if (placement.movesIn && placement.currentRoom) hint = <Hint tone="change">{t("roomSettings.editor.products.movesIn", { room: placement.currentRoom.name })}</Hint>;
                else if (placement.leaves) hint = <Hint tone="change">{t("roomSettings.editor.products.leaves")}</Hint>;
                else if (placement.currentRoom && placement.currentRoom.id !== room.id) hint = <Hint>{t("roomSettings.editor.products.now", { room: placement.currentRoom.name })}</Hint>;
                return (
                  <CheckRow
                    key={project.id}
                    id={`${ids.products}-${project.id}`}
                    checked={placement.checked}
                    disabled={sorumluLocked}
                    onChange={(checked) => setDraft(toggleProject(draft, project.id, checked))}
                    label={project.name}
                    hint={hint}
                  />
                );
              })}
            </ul>
          )}
        </SectionCard>

        <SectionCard id={ids.types} title={t("roomSettings.editor.types.title")} description={t("roomSettings.editor.types.subtitle")}>
          {!canManage && canEdit ? <Hint>{t("roomSettings.editor.adminOnly")}</Hint> : null}
          <ul aria-label={t("roomSettings.editor.types.title")} className="flex flex-col">
            {DECISION_CATEGORIES.map((category) => {
              const hint = categoryHint(category, draft, room.id, list);
              let text: string | null = null;
              let tone: "muted" | "change" = "muted";
              if (hint.kind === "takenIn") {
                text = t("roomSettings.editor.types.takenIn", { room: hint.from.name });
                tone = "change";
              } else if (hint.kind === "claimed") {
                text = t("roomSettings.editor.types.claimed");
                tone = "change";
              } else if (hint.kind === "released") {
                text = t("roomSettings.editor.types.released");
                tone = "change";
              } else if (hint.kind === "elsewhere") {
                text = t("roomSettings.editor.types.elsewhere", { room: hint.from.name });
              } else if (hint.kind === "free") {
                text = t("roomSettings.editor.types.free");
              }
              return (
                <CheckRow
                  key={category}
                  id={`${ids.types}-${category}`}
                  checked={draft.categories.includes(category)}
                  disabled={!canManage}
                  onChange={(checked) => setDraft(toggleCategory(draft, category, checked))}
                  label={t(`categories.${category}`)}
                  hint={text ? <Hint tone={tone}>{text}</Hint> : null}
                />
              );
            })}
          </ul>
        </SectionCard>
      </fieldset>

      <TimingCard timing={timing} />

      <SectionCard title={t("roomSettings.editor.rules.title")} description={t("roomSettings.editor.rules.hint")}>
        {room.standingRules.length > 0 ? (
          <ul
            aria-label={t("roomSettings.editor.rules.listLabel")}
            className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed text-foreground"
          >
            {room.standingRules.map((rule) => (
              <li key={rule.id} className="wrap-anywhere">
                {rule.body}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-foreground">
            {room.standingRules.length > 0
              ? t("roomSettings.editor.rules.count", { count: room.standingRules.length })
              : t("roomSettings.editor.rules.none")}
          </p>
          <Button asChild variant="outline" size="sm" className="min-h-11 sm:min-h-9">
            <Link to={`/rooms/${encodeURIComponent(room.key)}?tab=rules`}>{t("roomSettings.editor.rules.open")}</Link>
          </Button>
        </div>
      </SectionCard>

      {canManage ? (
        <SectionCard title={t("roomSettings.editor.archive.title")} description={t("roomSettings.editor.archive.text")}>
          {/* Archiving judges the saved room: unsaved edits (a type just ticked, say) would be dropped. */}
          {dirty ? <Hint tone="change">{t("roomSettings.editor.archive.saveFirst")}</Hint> : null}
          <Button
            type="button"
            variant="outline"
            className="min-h-11 self-start text-destructive sm:min-h-9"
            disabled={busy || dirty}
            onClick={() => setArchiveOpen(true)}
          >
            {t("roomSettings.editor.archive.button")}
          </Button>
        </SectionCard>
      ) : null}

      {canEdit ? (
        <div
          id={ids.footer}
          className="sticky bottom-(--tc-composer-bottom) z-10 -mx-1 flex flex-col gap-2 rounded-xl border border-border bg-background/95 p-3 shadow-sm backdrop-blur md:bottom-0"
        >
          {saveError ? (
            <p role="alert" className="text-sm text-destructive">
              {saveError.done.length > 0
                ? t("roomSettings.editor.partial", {
                  done: saveError.done.map((step) => t(`roomSettings.editor.steps.${step}`)).join(", "),
                  error: saveError.text,
                })
                : saveError.text}
            </p>
          ) : null}
          {problems.length > 0 ? (
            <ul className="flex flex-col gap-0.5 text-sm text-destructive">
              {problems.map((problem) => (
                <li key={problem.key}>
                  {problem.field === "members"
                    ? t(`roomSettings.editor.problems.${problem.key}`, { names: problem.names.join(", ") })
                    : t(`roomSettings.editor.problems.${problem.key}`)}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              className="min-h-11 sm:min-h-10"
              disabled={busy}
              onClick={() => {
                setDraft(baseDraft);
                setSaveError(null);
                onBack();
              }}
            >
              {t("roomSettings.editor.cancel")}
            </Button>
            <span className="hidden text-sm text-muted-foreground sm:inline" aria-live="polite">
              {busy ? t("roomSettings.editor.saving") : dirty ? t("roomSettings.editor.unsaved") : t("roomSettings.editor.noChanges")}
            </span>
            <Button type="button" className="min-h-11 sm:min-h-10" disabled={!canSave} onClick={() => save.mutate()}>
              {busy ? t("roomSettings.editor.saving") : t("roomSettings.editor.save")}
            </Button>
          </div>
        </div>
      ) : null}

      {canManage ? (
        <ArchiveRoomDialog
          open={archiveOpen}
          onOpenChange={setArchiveOpen}
          companyId={companyId}
          room={room}
          onArchived={onBack}
          onGoToTypes={() => {
            // Runs once the dialog has closed (and given focus back): the first type the room still
            // decides gets the focus, so a keyboard user can untick it right away. The jump is
            // instant: a smooth scroll can be cut short (or never run) and leave the focus off screen.
            const section = document.getElementById(ids.types);
            section?.scrollIntoView?.({ block: "start" });
            const target =
              section?.querySelector<HTMLElement>("button[role='checkbox'][aria-checked='true']:not(:disabled)")
              ?? section?.querySelector<HTMLElement>("button[role='checkbox']:not(:disabled)");
            target?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </div>
  );
}
