import { useEffect, useRef, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import type {
  ArchivedDepartmentSummary,
  DepartmentSettingsResponse,
  DepartmentSummary,
  DepartmentsResponse,
  SkippedRoomPerson,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";
import { RoomDot } from "../../../components/departments/rooms/RoomVisuals";
import { useForkTranslation } from "../../../i18n";
import { ArchivedRooms, RoutingTable, SectionCard, SkippedPeople, TimingCard, peopleNames } from "./RoomSettingsParts";
import { roomAgentCount } from "./room-form";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm text-foreground">{children}</dd>
    </div>
  );
}

type MoveDirection = -1 | 1;

function moveButtonId(roomId: string, delta: MoveDirection) {
  return `room-move-${delta < 0 ? "up" : "down"}-${roomId}`;
}

function RoomRow({
  room,
  index,
  total,
  canManage,
  canEdit,
  ownerNames,
  skipped,
  busy,
  onMove,
}: {
  room: DepartmentSummary;
  index: number;
  total: number;
  canManage: boolean;
  /** Fork (2026-12-03): the viewer may change this room (an owner or admin, or its Responsible person). */
  canEdit: boolean;
  ownerNames: string | null;
  /** People of this room who do not count (left the company, or viewers named as deciders). */
  skipped: readonly SkippedRoomPerson[];
  busy: boolean;
  onMove: (room: DepartmentSummary, delta: MoveDirection) => void;
}) {
  const { t } = useForkTranslation();
  const skippedIds = new Set(skipped.map((person) => person.userId));
  const deciders = room.members.filter((member) => member.role === "decider" && !skippedIds.has(member.userId));
  const members = room.members.filter((member) => member.role === "member" && !skippedIds.has(member.userId));
  const agentCount = roomAgentCount([room]);
  // While a move is saved the buttons stay focusable (a disabled button loses focus); extra clicks wait.
  const moveButton = (delta: MoveDirection) => {
    const atEdge = delta < 0 ? index === 0 : index === total - 1;
    return (
      <Button
        type="button"
        id={moveButtonId(room.id, delta)}
        variant="ghost"
        size="icon-sm"
        className="size-11 sm:size-9"
        disabled={atEdge}
        aria-disabled={busy || undefined}
        aria-label={t(delta < 0 ? "roomSettings.rooms.moveUp" : "roomSettings.rooms.moveDown", { room: room.name })}
        onClick={() => {
          if (!busy) onMove(room, delta);
        }}
      >
        {delta < 0 ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
      </Button>
    );
  };
  return (
    <li className="flex flex-col gap-3 border-t border-border py-4 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <RoomDot color={room.color} />
            <h3 className="truncate text-sm font-semibold text-foreground">{room.name}</h3>
          </div>
          {room.description ? <p className="text-sm text-muted-foreground">{room.description}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          {canManage ? (
            <>
              {moveButton(-1)}
              {moveButton(1)}
            </>
          ) : null}
          <Button asChild variant="outline" size="sm" className="min-h-11 sm:min-h-9">
            <Link
              to={`/company/settings/rooms?room=${encodeURIComponent(room.id)}`}
              aria-label={t(canEdit ? "roomSettings.rooms.editLabel" : "roomSettings.rooms.viewLabel", { room: room.name })}
            >
              {t(canEdit ? "roomSettings.rooms.edit" : "roomSettings.rooms.view")}
            </Link>
          </Button>
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Fact label={t("roomSettings.rooms.deciders")}>
          {deciders.length > 0 ? (
            <>
              {peopleNames(deciders) ?? "—"}
              {deciders.length > 1 ? (
                <span className="block text-xs text-muted-foreground">{t("roomSettings.rooms.firstAnswer")}</span>
              ) : null}
            </>
          ) : (
            <span className="text-muted-foreground">
              {ownerNames
                ? t("roomSettings.rooms.noDeciders", { owners: ownerNames })
                : t("roomSettings.rooms.noDecidersGeneric")}
            </span>
          )}
          <SkippedPeople people={skipped.filter((person) => person.role === "decider")} />
        </Fact>
        <Fact label={t("roomSettings.rooms.members")}>
          {members.length > 0 ? peopleNames(members) ?? "—" : <span className="text-muted-foreground">{t("roomSettings.rooms.none")}</span>}
          <SkippedPeople people={skipped.filter((person) => person.role === "member")} />
        </Fact>
        <Fact label={t("roomSettings.rooms.lead")}>
          {room.leadAgent ? room.leadAgent.name : <span className="text-muted-foreground">{t("roomSettings.rooms.none")}</span>}
        </Fact>
        <Fact label={t("roomSettings.rooms.agents")}>{t("roomSettings.rooms.agentCount", { count: agentCount })}</Fact>
        <Fact label={t("roomSettings.rooms.products")}>
          {room.projects.length > 0 ? (
            room.projects.map((project) => project.name).join(", ")
          ) : (
            <span className="text-muted-foreground">{t("roomSettings.rooms.none")}</span>
          )}
        </Fact>
        <Fact label={t("roomSettings.rooms.types")}>
          {room.categories.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {room.categories.map((category) => (
                <li key={category} className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                  {t(`categories.${category}`)}
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-muted-foreground">{t("roomSettings.rooms.noTypes")}</span>
          )}
        </Fact>
      </dl>
      <Link
        to={`/rooms/${encodeURIComponent(room.key)}?tab=rules`}
        className="self-start text-xs font-medium text-foreground underline-offset-4 hover:underline"
      >
        {room.standingRules.length > 0
          ? t("roomSettings.rooms.rules", { count: room.standingRules.length })
          : t("roomSettings.rooms.rulesNone")}
      </Link>
    </li>
  );
}

/** Settings › Odalar when the company has rooms. */
export function RoomsOverview({
  list,
  settings,
  reordering,
  restoringId,
  onMove,
  onAddRoom,
  onRestore,
}: {
  list: DepartmentsResponse;
  settings: DepartmentSettingsResponse;
  reordering: boolean;
  restoringId: string | null;
  onMove: (room: DepartmentSummary, delta: MoveDirection) => void;
  onAddRoom: () => void;
  onRestore: (room: ArchivedDepartmentSummary) => void;
}) {
  const { t } = useForkTranslation();
  const ownerNames = peopleNames(settings.owners);
  const rooms = list.departments;
  const skippedPeople = settings.skippedRoomPeople ?? [];
  // After a move the room's row sits in its new place: keep the keyboard on its arrow (the other arrow
  // when that one now stands at the edge and is disabled), so the person can move it again.
  const pendingFocus = useRef<{ roomId: string; delta: MoveDirection } | null>(null);
  const order = rooms.map((room) => room.id).join(",");
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const same = document.getElementById(moveButtonId(target.roomId, target.delta)) as HTMLButtonElement | null;
    const other = document.getElementById(moveButtonId(target.roomId, target.delta < 0 ? 1 : -1)) as HTMLButtonElement | null;
    (same && !same.disabled ? same : other)?.focus();
  }, [order]);
  return (
    <div className="flex flex-col gap-6">
      <SectionCard
        title={t("roomSettings.rooms.title")}
        description={t("roomSettings.rooms.summary", {
          rooms: t("roomSettings.rooms.roomCount", { count: rooms.length }),
          agents: t("roomSettings.rooms.agentCount", { count: roomAgentCount(rooms) }),
        })}
        actions={
          settings.canManage ? (
            <Button type="button" className="min-h-11 sm:min-h-9" size="sm" onClick={onAddRoom}>
              <Plus aria-hidden="true" />
              {t("roomSettings.rooms.add")}
            </Button>
          ) : null
        }
      >
        <ol aria-label={t("roomSettings.rooms.title")} className="flex flex-col">
          {rooms.map((room, index) => (
            <RoomRow
              key={room.id}
              room={room}
              index={index}
              total={rooms.length}
              canManage={settings.canManage}
              canEdit={settings.canManage || (settings.manageableRoomIds ?? []).includes(room.id)}
              ownerNames={ownerNames}
              skipped={skippedPeople.filter((person) => person.departmentId === room.id)}
              busy={reordering}
              onMove={(target, delta) => {
                pendingFocus.current = { roomId: target.id, delta };
                onMove(target, delta);
              }}
            />
          ))}
        </ol>
      </SectionCard>

      <SectionCard title={t("roomSettings.routing.title")} description={t("roomSettings.routing.subtitle")}>
        <RoutingTable rows={settings.routing} owners={settings.owners} timing={settings.timing} caption={t("roomSettings.routing.title")} />
        <p className="text-xs text-muted-foreground">{t("roomSettings.routing.ownerNote")}</p>
      </SectionCard>

      <TimingCard timing={settings.timing} />

      <ArchivedRooms rooms={settings.archivedDepartments} canManage={settings.canManage} busyId={restoringId} onRestore={onRestore} />
    </div>
  );
}
