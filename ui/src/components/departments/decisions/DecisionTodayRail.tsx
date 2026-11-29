import { DECISION_CATEGORIES, type DecisionCenterResponse, type DepartmentSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { RoomChip } from "../RoomChip";
import { NO_VALUE, OWNERS_VALUE, type DecisionTodayCounts, type DecisionUrgencyFilter, type RoomPowers } from "./decision-list-model";

interface DecisionTodayRailProps {
  today: DecisionTodayCounts;
  departments: readonly DepartmentSummary[];
  counts: DecisionCenterResponse["counts"] | undefined;
  /**
   * Fork (finance, decision 6): finance cards of the whole list that go to the company's owners. They have a row of
   * their own ("Sahip kararları") and are counted out of "Odaya yönlenmemiş", where the server counts them.
   */
  ownersCount?: number;
  /** The room filter (a room key, NO_VALUE or null). */
  selectedRoom: string | null;
  /** The filtered room's powers; null when no single room is filtered. */
  roomPowers: RoomPowers | null;
  /** "Bugün": show the viewer's own cards, with this urgency filter (null: all of them). */
  onShowMine: (urgency: DecisionUrgencyFilter | null) => void;
  /** "Odalarda bekleyenler": filter by this room, or clear the room filter (null). */
  onPickRoom: (room: string | null) => void;
}

function deciderNames(department: DepartmentSummary) {
  return department.members
    .filter((member) => member.role === "decider")
    .map((member) => member.name ?? "—")
    .join(", ");
}

const SECTION = "flex flex-col gap-2 rounded-xl border border-border bg-card p-4";

/**
 * "Neden bana geldi?": each open room with the decision types it takes, from the
 * room list (names and types come from data, plan §2.4), in the company's room order.
 */
export function roomsWithTheirTypes(
  departments: readonly Pick<DepartmentSummary, "id" | "name" | "categories" | "archivedAt">[],
) {
  return departments
    .filter((department) => !department.archivedAt)
    .map((department) => ({
      id: department.id,
      name: department.name,
      categories: DECISION_CATEGORIES.filter((category) => department.categories.includes(category)),
    }))
    .filter((entry) => entry.categories.length > 0);
}

/** The decision center's right column (fork, UI tour B3). */
export function DecisionTodayRail({
  today,
  departments,
  counts,
  ownersCount = 0,
  selectedRoom,
  roomPowers,
  onShowMine,
  onPickRoom,
}: DecisionTodayRailProps) {
  const { t } = useForkTranslation();
  // Fork (finance, decision 6): what is left of the server's "no room" count once the owners' finance cards have a row.
  const unroutedCount = counts ? Math.max(0, counts.unrouted - ownersCount) : 0;
  const tiles = [
    { key: "waiting", value: today.waiting, urgency: null, label: t("decisionCenter.today.waiting"), tone: "" },
    {
      key: "urgent",
      value: today.urgent,
      urgency: "urgent" as const,
      label: t("decisionCenter.today.urgent"),
      tone: today.urgent > 0 ? "text-destructive" : "",
    },
    {
      key: "overdue",
      value: today.overdue,
      urgency: "overdue" as const,
      label: t("decisionCenter.today.overdue"),
      tone: today.overdue > 0 ? "text-destructive" : "",
    },
  ];
  const openRooms = departments.filter((department) => !department.archivedAt);
  const roomTypes = roomsWithTheirTypes(departments);

  return (
    <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0" aria-label={t("decisionCenter.rail.label")}>
      <section className={SECTION} aria-labelledby="decision-today-title">
        <h2 id="decision-today-title" className="text-sm font-semibold text-foreground">
          {t("decisionCenter.today.title")}
        </h2>
        <div className="grid grid-cols-3 gap-2">
          {tiles.map((tile) => (
            <button
              key={tile.key}
              type="button"
              onClick={() => onShowMine(tile.urgency)}
              aria-label={t(`decisionCenter.today.show.${tile.key}`, { count: tile.value })}
              className="flex min-h-11 flex-col items-start gap-0.5 rounded-lg bg-muted px-3 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className={cn("text-2xl font-semibold text-foreground", tile.tone)}>{tile.value}</span>
              <span className="text-xs text-muted-foreground">{tile.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className={SECTION} aria-labelledby="decision-rooms-title">
        <h2 id="decision-rooms-title" className="text-sm font-semibold text-foreground">
          {t("decisionCenter.waitingInRooms")}
        </h2>
        <ul className="flex flex-col">
          {openRooms.map((department) => {
            const selected = selectedRoom === department.key;
            return (
              <li key={department.id} className="border-t border-border first:border-t-0">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onPickRoom(selected ? null : department.key)}
                  className={cn(
                    "flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-1 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                    selected && "bg-accent",
                  )}
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <RoomChip name={department.name} color={department.color} className="self-start" />
                    <span className="truncate text-xs text-muted-foreground">
                      {deciderNames(department) || t("decisionCenter.noDeciders")}
                    </span>
                  </span>
                  <span className="text-sm font-semibold text-foreground">{counts?.byDepartment[department.key] ?? 0}</span>
                </button>
              </li>
            );
          })}
          {/* Fork (finance, decision 6): finance cards that go to the company's owners, apart from cards with no room. */}
          {ownersCount > 0 ? (
            <li className="border-t border-border first:border-t-0">
              <button
                type="button"
                aria-pressed={selectedRoom === OWNERS_VALUE}
                onClick={() => onPickRoom(selectedRoom === OWNERS_VALUE ? null : OWNERS_VALUE)}
                className={cn(
                  "flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-1 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                  selectedRoom === OWNERS_VALUE && "bg-accent",
                )}
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <RoomChip name={t("financeHistory.card.ownersGroup")} color={null} className="self-start" />
                  <span className="truncate text-xs text-muted-foreground">{t("financeHistory.card.owners")}</span>
                </span>
                <span className="text-sm font-semibold text-foreground">{ownersCount}</span>
              </button>
            </li>
          ) : null}
          {counts && unroutedCount > 0 ? (
            <li className="border-t border-border">
              <button
                type="button"
                aria-pressed={selectedRoom === NO_VALUE}
                onClick={() => onPickRoom(selectedRoom === NO_VALUE ? null : NO_VALUE)}
                className={cn(
                  "flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-1 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                  selectedRoom === NO_VALUE && "bg-accent",
                )}
              >
                <span className="text-xs text-muted-foreground">{t("decisionCenter.unrouted")}</span>
                <span className="text-sm font-semibold text-foreground">{unroutedCount}</span>
              </button>
            </li>
          ) : null}
        </ul>
      </section>

      <section className={cn(SECTION, "gap-1.5 text-sm leading-relaxed")}>
        <h2 className="font-semibold text-foreground">{t("decisionCenter.whyMe")}</h2>
        <p className="text-muted-foreground">{t("decisionCenter.whyMeIntro")}</p>
        {roomTypes.length > 0 ? (
          <ul className="flex flex-col gap-1 text-muted-foreground" aria-label={t("decisionCenter.whyMeListLabel")}>
            {roomTypes.map((entry) => (
              <li key={entry.id}>
                <span className="font-medium text-foreground">{entry.name}</span>
                {": "}
                {entry.categories.map((category) => t(`categories.${category}`)).join(", ")}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-muted-foreground">{t("decisionCenter.whyMeElse")}</p>
      </section>
      <section className={cn(SECTION, "gap-1.5 text-sm leading-relaxed")}>
        <h2 className="font-semibold text-foreground">{t("decisionCenter.timeRules")}</h2>
        <p className="text-muted-foreground">{t("decisionCenter.timeRulesText")}</p>
      </section>

      {roomPowers ? (
        <section className={cn(SECTION, "text-sm leading-relaxed")} aria-labelledby="decision-room-powers-title">
          <h2 id="decision-room-powers-title" className="font-semibold text-foreground">
            {t("decisionCenter.roomPowers.title", { room: roomPowers.name })}
          </h2>
          {roomPowers.categories.length > 0 ? (
            <>
              <p className="text-muted-foreground">{t("decisionCenter.roomPowers.categories")}</p>
              <ul className="flex flex-wrap gap-1.5">
                {roomPowers.categories.map((category) => (
                  <li key={category} className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                    {t(`categories.${category}`)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-muted-foreground">{t("decisionCenter.roomPowers.noCategories")}</p>
          )}
          <p className="text-foreground">{t("decisionCenter.roomPowers.rules", { count: roomPowers.activeRules })}</p>
          <Link
            to={`/rooms/${encodeURIComponent(roomPowers.key)}?tab=rules`}
            className="self-start font-medium text-foreground underline-offset-4 hover:underline"
          >
            {t("decisionCenter.roomPowers.openRules")}
          </Link>
        </section>
      ) : null}
    </aside>
  );
}
