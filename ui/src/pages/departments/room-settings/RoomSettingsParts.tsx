import { useId, type ReactNode } from "react";
import type {
  ArchivedDepartmentSummary,
  DecisionCenterPerson,
  DecisionRoutingRow,
  DecisionTiming,
  DecisionUrgency,
  SkippedDecider,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { RoomDot } from "../../../components/departments/rooms/RoomVisuals";
import { useForkTranslation } from "../../../i18n";
import { colorChoices, escalationAddsNobody } from "./room-form";

/** A titled card of the settings page. */
export function SectionCard({
  title,
  description,
  actions,
  children,
  id,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  const headingId = useId();
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={cn("flex flex-col gap-4 rounded-xl border border-border bg-card p-4 md:p-5", className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={headingId} className="text-base font-semibold text-foreground">
            {title}
          </h2>
          {description ? <p className="max-w-3xl text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** "Mithat, Kero" — or null when nobody is named. */
export function peopleNames(people: ReadonlyArray<{ name: string | null }>): string | null {
  const names = people.map((person) => person.name?.trim()).filter((name): name is string => Boolean(name));
  return names.length > 0 ? names.join(", ") : null;
}

/**
 * People a room names who do not count, one plain line each: they left the
 * company, or are viewers (who cannot decide). The router skips them too.
 */
export function SkippedPeople({ people }: { people: ReadonlyArray<SkippedDecider> }) {
  const { t } = useForkTranslation();
  if (people.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-col gap-0.5">
      {people.map((person) => (
        <li key={`${person.userId}:${person.reason}`} className="text-xs text-destructive">
          {t(person.reason === "left" ? "roomSettings.skipped.left" : "roomSettings.skipped.cannotDecide", {
            name: person.name?.trim() || person.userId,
          })}
        </li>
      ))}
    </ul>
  );
}

/** Who decides one decision type, in words. */
function DecidersCell({ row, owners }: { row: DecisionRoutingRow; owners: readonly DecisionCenterPerson[] }) {
  const { t } = useForkTranslation();
  if (row.decidedBy === "unrouted") return <span className="text-muted-foreground">{t("roomSettings.routing.unroutedDeciders")}</span>;
  const skipped = <SkippedPeople people={row.skippedDeciders ?? []} />;
  if (row.decidedBy === "owners") {
    const names = peopleNames(owners);
    return (
      <>
        <span>
          {names ? t("roomSettings.routing.ownersDecide", { owners: names }) : t("roomSettings.routing.ownersDecideGeneric")}
        </span>
        {skipped}
      </>
    );
  }
  return (
    <>
      <span className="font-medium text-foreground">{peopleNames(row.deciders) ?? "—"}</span>
      {skipped}
    </>
  );
}

/**
 * "Kim neye karar verir": decision type → room → who decides → what happens
 * when nobody answers. Rows come from the server (or the preset preview).
 */
export function RoutingTable({
  rows,
  owners,
  timing,
  caption,
}: {
  rows: readonly DecisionRoutingRow[];
  owners: readonly DecisionCenterPerson[];
  timing: Record<DecisionUrgency, DecisionTiming>;
  caption: string;
}) {
  const { t } = useForkTranslation();
  const ownerNames = peopleNames(owners);
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-160 border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">{t("roomSettings.routing.type")}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("roomSettings.routing.room")}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("roomSettings.routing.deciders")}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t("roomSettings.routing.fallback")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.category} className="border-t border-border align-top">
              <th scope="row" className="px-3 py-2.5 font-medium text-foreground">
                {t(`categories.${row.category}`)}
              </th>
              <td className="px-3 py-2.5">
                {row.department ? (
                  <span className="inline-flex items-center gap-2 text-foreground">
                    <RoomDot color={row.department.color} />
                    {row.department.name}
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t("roomSettings.routing.noRoom")}</span>
                )}
              </td>
              <td className="px-3 py-2.5">
                <DecidersCell row={row} owners={owners} />
              </td>
              <td className="px-3 py-2.5 text-muted-foreground">
                {escalationAddsNobody(row, owners)
                  ? t("roomSettings.routing.noFallback")
                  : ownerNames
                    ? t("roomSettings.routing.ownersFallback", { hours: timing.normal.ownerHours, owners: ownerNames })
                    : t("roomSettings.routing.ownersFallbackGeneric", { hours: timing.normal.ownerHours })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The fixed answer and escalation times (not stored per room). */
export function TimingCard({ timing }: { timing: Record<DecisionUrgency, DecisionTiming> }) {
  const { t } = useForkTranslation();
  return (
    <SectionCard
      title={t("roomSettings.timing.title")}
      actions={
        <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
          {t("roomSettings.timing.fixed")}
        </span>
      }
    >
      <ul className="flex flex-col gap-2 text-sm text-foreground">
        <li>{t("roomSettings.timing.normal", { answer: timing.normal.answerHours, owner: timing.normal.ownerHours })}</li>
        <li>{t("roomSettings.timing.urgent", { answer: timing.urgent.answerHours, owner: timing.urgent.ownerHours })}</li>
      </ul>
      <p className="text-xs text-muted-foreground">{t("roomSettings.timing.note")}</p>
    </SectionCard>
  );
}

/** Archived rooms, each with "Geri aç" for the people who manage rooms. */
export function ArchivedRooms({
  rooms,
  canManage,
  busyId,
  onRestore,
}: {
  rooms: readonly ArchivedDepartmentSummary[];
  canManage: boolean;
  busyId: string | null;
  onRestore: (room: ArchivedDepartmentSummary) => void;
}) {
  const { t, i18n } = useForkTranslation();
  if (rooms.length === 0) return null;
  const format = new Intl.DateTimeFormat(i18n.language === "tr" ? "tr-TR" : "en-US", { day: "numeric", month: "short", year: "numeric" });
  return (
    <SectionCard title={t("roomSettings.archived.title")} description={t("roomSettings.archived.subtitle")}>
      <ul className="flex flex-col">
        {rooms.map((room) => (
          <li key={room.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-2.5 first:border-t-0">
            <div className="flex min-w-0 items-center gap-2">
              <RoomDot color={room.color} />
              <span className="truncate text-sm font-medium text-foreground">{room.name}</span>
              <span className="text-xs text-muted-foreground">
                {t("roomSettings.archived.since", { date: format.format(new Date(room.archivedAt)) })}
              </span>
            </div>
            {canManage ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-9"
                disabled={busyId !== null}
                aria-label={t("roomSettings.archived.restoreLabel", { room: room.name })}
                onClick={() => onRestore(room)}
              >
                {t("roomSettings.archived.restore")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

const COLOR_KEY_STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * A room colour from the fixed palette (the colour is room data, not a design
 * value). A radio group: one Tab stop (the chosen colour, else the first), and
 * the arrow keys, Home and End move the choice.
 */
export function ColorPicker({
  value,
  onChange,
  labelId,
  disabled,
}: {
  value: string | null;
  onChange: (color: string) => void;
  labelId: string;
  disabled?: boolean;
}) {
  const { t } = useForkTranslation();
  const choices = colorChoices(value);
  const selectedIndex = choices.findIndex((choice) => value?.toLowerCase() === choice.value.toLowerCase());
  const tabStop = selectedIndex >= 0 ? selectedIndex : 0;
  const choose = (index: number, group: HTMLElement | null) => {
    const next = (index + choices.length) % choices.length;
    onChange(choices[next]!.value);
    group?.querySelectorAll<HTMLButtonElement>("button[role='radio']")[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      className="flex flex-wrap gap-2"
      onKeyDown={(event) => {
        if (disabled) return;
        const current = Math.max(0, choices.findIndex((choice) => choice.value === (event.target as HTMLElement).dataset.color));
        let next: number | null = null;
        if (event.key in COLOR_KEY_STEPS) next = current + COLOR_KEY_STEPS[event.key]!;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = choices.length - 1;
        if (next === null) return;
        event.preventDefault();
        choose(next, event.currentTarget);
      }}
    >
      {choices.map((choice, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={choice.value}
            type="button"
            role="radio"
            data-color={choice.value}
            aria-checked={selected}
            tabIndex={index === tabStop ? 0 : -1}
            aria-label={t(`roomSettings.colors.${choice.key}`)}
            title={t(`roomSettings.colors.${choice.key}`)}
            disabled={disabled}
            onClick={() => onChange(choice.value)}
            className={cn(
              "flex size-11 items-center justify-center rounded-full border transition-colors sm:size-9",
              selected ? "border-foreground ring-2 ring-ring" : "border-border hover:border-foreground",
              "disabled:cursor-not-allowed disabled:opacity-50",
            )}
          >
            <span aria-hidden="true" className="size-6 rounded-full sm:size-5" style={{ backgroundColor: choice.value }} />
          </button>
        );
      })}
    </div>
  );
}
