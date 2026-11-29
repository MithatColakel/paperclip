import { useId, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import {
  DECISION_SORTS,
  DECISION_URGENCY_FILTERS,
  NO_VALUE,
  OWNERS_VALUE,
  activeFilterCount,
  type DecisionListQuery,
  type DecisionRoomOption,
} from "./decision-list-model";
import { useDialogReturnFocus } from "./useDialogReturnFocus";

interface DecisionFiltersProps {
  query: DecisionListQuery;
  rooms: readonly DecisionRoomOption[];
  types: readonly string[];
  onChange: (patch: Partial<DecisionListQuery>) => void;
}

const SELECT_CLASS =
  "rounded-lg border border-border bg-background px-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Room, type and urgency filters and the order (fork, UI tour B3); on a phone
 * they open in a sheet from the bottom, which gives the focus back to its
 * button when it closes.
 */
export function DecisionFilters({ query, rooms, types, onChange }: DecisionFiltersProps) {
  const { t } = useForkTranslation();
  const [sheetOpen, setSheetOpen] = useState(false);
  const returnFocus = useDialogReturnFocus();
  const active = activeFilterCount(query);
  const clear = () => onChange({ room: null, type: null, urgency: null });

  return (
    <>
      <div className="hidden flex-wrap items-end justify-between gap-3 sm:flex">
        <div className="flex flex-wrap items-end gap-3" role="group" aria-label={t("decisionCenter.filters.label")}>
          <FilterFields query={query} rooms={rooms} types={types} onChange={onChange} compact />
          {active > 0 ? (
            <Button type="button" variant="ghost" size="sm" onClick={clear}>
              {t("decisionCenter.filters.clear")}
            </Button>
          ) : null}
        </div>
        <SortField query={query} onChange={onChange} compact />
      </div>

      <div className="flex sm:hidden">
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full justify-center"
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onClick={(event) => {
            returnFocus.remember(event.currentTarget);
            setSheetOpen(true);
          }}
        >
          <SlidersHorizontal aria-hidden="true" />
          {active > 0
            ? t("decisionCenter.filters.openWithCount", { count: active })
            : t("decisionCenter.filters.open")}
        </Button>
      </div>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="bottom"
          className="max-h-(--sz-85vh) overflow-y-auto rounded-t-2xl"
          {...returnFocus.contentProps}
        >
          <SheetHeader>
            <SheetTitle>{t("decisionCenter.filters.title")}</SheetTitle>
            <SheetDescription>{t("decisionCenter.filters.sheetText")}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 px-4">
            <FilterFields query={query} rooms={rooms} types={types} onChange={onChange} />
            <SortField query={query} onChange={onChange} />
          </div>
          <SheetFooter className="flex-row items-center justify-between gap-2">
            <Button type="button" variant="outline" className="h-11" disabled={active === 0} onClick={clear}>
              {t("decisionCenter.filters.clear")}
            </Button>
            <Button type="button" className="h-11" onClick={() => setSheetOpen(false)}>
              {t("decisionCenter.filters.done")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}

function Field({ id, label, compact, children }: { id: string; label: string; compact?: boolean; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1", compact ? "min-w-36" : "w-full")}>
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

function FilterFields({
  query,
  rooms,
  types,
  onChange,
  compact = false,
}: DecisionFiltersProps & { compact?: boolean }) {
  const { t } = useForkTranslation();
  const id = useId();
  const sizing = compact ? "h-9" : "h-11 w-full";
  return (
    <>
      <Field id={`${id}-room`} label={t("decisionCenter.filters.room")} compact={compact}>
        <select
          id={`${id}-room`}
          className={cn(SELECT_CLASS, sizing)}
          value={query.room ?? ""}
          onChange={(event) => onChange({ room: event.target.value || null })}
        >
          <option value="">{t("decisionCenter.filters.all")}</option>
          {rooms.map((room) => (
            <option key={room.value} value={room.value}>
              {room.value === NO_VALUE
                ? t("decisionCenter.unrouted")
                : room.value === OWNERS_VALUE
                  ? // Fork (finance, decision 6): finance cards that go to the company's owners.
                    t("financeHistory.card.ownersGroup")
                  : room.name}
            </option>
          ))}
        </select>
      </Field>
      <Field id={`${id}-type`} label={t("decisionCenter.filters.type")} compact={compact}>
        <select
          id={`${id}-type`}
          className={cn(SELECT_CLASS, sizing)}
          value={query.type ?? ""}
          onChange={(event) =>
            onChange({ type: (event.target.value || null) as DecisionListQuery["type"] })
          }
        >
          <option value="">{t("decisionCenter.filters.all")}</option>
          {types.map((type) => (
            <option key={type} value={type}>
              {type === NO_VALUE ? t("decisionCenter.filters.noType") : t(`categories.${type}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field id={`${id}-urgency`} label={t("decisionCenter.filters.urgency")} compact={compact}>
        <select
          id={`${id}-urgency`}
          className={cn(SELECT_CLASS, sizing)}
          value={query.urgency ?? ""}
          onChange={(event) =>
            onChange({ urgency: (event.target.value || null) as DecisionListQuery["urgency"] })
          }
        >
          <option value="">{t("decisionCenter.filters.all")}</option>
          {DECISION_URGENCY_FILTERS.map((urgency) => (
            <option key={urgency} value={urgency}>
              {t(`decisionCenter.filters.urgencies.${urgency}`)}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

function SortField({
  query,
  onChange,
  compact = false,
}: Pick<DecisionFiltersProps, "query" | "onChange"> & { compact?: boolean }) {
  const { t } = useForkTranslation();
  const id = useId();
  return (
    <Field id={`${id}-sort`} label={t("decisionCenter.filters.sort")} compact={compact}>
      <select
        id={`${id}-sort`}
        className={cn(SELECT_CLASS, compact ? "h-9" : "h-11 w-full")}
        value={query.sort}
        onChange={(event) => onChange({ sort: event.target.value as DecisionListQuery["sort"] })}
      >
        {DECISION_SORTS.map((sort) => (
          <option key={sort} value={sort}>
            {t(`decisionCenter.filters.sorts.${sort}`)}
          </option>
        ))}
      </select>
    </Field>
  );
}
