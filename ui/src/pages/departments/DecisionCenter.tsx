import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Inbox, SearchX } from "lucide-react";
import { useNavigate, useSearchParams } from "@/lib/router";
import { departmentsApi } from "../../api/departments";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { cn } from "../../lib/utils";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { DecisionCenterCard, type DecisionCardHandle } from "../../components/departments/DecisionCenterCard";
import { DecisionFilters } from "../../components/departments/decisions/DecisionFilters";
import { DecisionShortcuts } from "../../components/departments/decisions/DecisionShortcuts";
import { DecisionTodayRail } from "../../components/departments/decisions/DecisionTodayRail";
import { DecisionHistory } from "../../components/departments/decisions/DecisionHistory";
import { parseHistoryDays, writeHistoryDays } from "../../components/departments/decisions/decision-history-model";
import {
  DECISION_LIST_TABS,
  activeFilterCount,
  cardsOfTab,
  decisionDetailPath,
  decisionKey,
  isCardTab,
  ownerFinanceCardCount,
  parseDecisionListQuery,
  roomOptions,
  roomPowersFor,
  todayCounts,
  typeOptions,
  visibleDecisions,
  writeDecisionListQuery,
  type DecisionListQuery,
} from "../../components/departments/decisions/decision-list-model";
import {
  nextFocusIndex,
  type DecisionShortcut,
  type PendingAnswer,
} from "../../components/departments/decisions/decision-shortcuts";
import { useDecisionShortcuts } from "../../components/departments/decisions/useDecisionShortcuts";
// Fork (UI tour A3): without rooms every decision goes to the owners; a one-line band says so.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";

/** The clock overdue cards are judged by; it moves once a minute. */
function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/**
 * Karar merkezi: decisions routed to rooms by type, answered in one place
 * (fork, UI tour B1-B3). Tabs, filters and order live in the address bar; J /
 * K / A / R / D / Enter / ? work on the list. B5: the "Verdiğim kararlar" tab
 * (`?tab=history&days=`) lists the decisions the viewer gave and what
 * happened since, with "Takipte" on top; the card filters, the keyboard and
 * the right column belong to the card tabs.
 */
export function DecisionCenter() {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => parseDecisionListQuery(searchParams), [searchParams]);
  const cardTab = isCardTab(query.tab);
  const historyDays = parseHistoryDays(searchParams.get("days"));
  const now = useMinuteClock();
  /** The card the shortcuts act on (moved with J / K, or where the focus went with a click or Tab). */
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  /** The focused card shows a ring only when the keyboard moved there, never after a click. */
  const [ringVisible, setRingVisible] = useState(false);
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const cardHandles = useRef(new Map<string, DecisionCardHandle>());
  const lastFocusIndex = useRef(-1);
  /** True while J / K moves the focus, so the card's own focus event does not count as a click. */
  const movingFocus = useRef(false);

  useEffect(() => {
    setBreadcrumbs([{ label: t("decisionCenter.title") }]);
  }, [setBreadcrumbs, t]);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  // Every card once; the tabs and filters are applied here, in the browser. It refreshes
  // every minute like the menu's count (useDecisionCenterBadge), so new and newly urgent
  // decisions show up without a reload; the focused card and an open question are kept
  // by the card's key across refreshes.
  const centerQuery = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, "all"),
    queryFn: () => departmentsApi.decisionCenter(companyId, "all"),
    enabled: Boolean(selectedCompanyId),
    refetchInterval: 60_000,
  });

  const departments = useMemo(() => departmentsQuery.data?.departments ?? [], [departmentsQuery.data]);
  const counts = centerQuery.data?.counts;
  const items = useMemo(() => centerQuery.data?.items ?? [], [centerQuery.data]);
  const tabItems = useMemo(() => cardsOfTab(items, query.tab), [items, query.tab]);
  const visible = useMemo(() => visibleDecisions(items, query, now), [items, query, now]);
  const today = useMemo(() => todayCounts(items, now), [items, now]);
  const rooms = useMemo(() => roomOptions(departments, tabItems, query.room), [departments, tabItems, query.room]);
  const types = useMemo(() => typeOptions(tabItems, query.type), [tabItems, query.type]);
  const roomPowers = useMemo(() => roomPowersFor(departments, query.room), [departments, query.room]);
  // Fork (finance, decision 6): finance cards that go to the owners get their own row in the rail.
  const ownersCount = useMemo(() => ownerFinanceCardCount(items), [items]);
  const filtersSet = activeFilterCount(query) > 0;

  const update = useCallback(
    (patch: Partial<DecisionListQuery>) => {
      setPending(null);
      const next = writeDecisionListQuery(searchParams, patch);
      // The history window (`days`) belongs to the history tab.
      if (patch.tab && isCardTab(patch.tab)) next.delete("days");
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  /** J / K: the card gets the keyboard focus and a ring, and any open question is dropped. */
  const moveFocusTo = useCallback((key: string) => {
    setFocusedKey(key);
    setRingVisible(true);
    setPending(null);
    movingFocus.current = true;
    try {
      cardHandles.current.get(key)?.focus();
    } finally {
      movingFocus.current = false;
    }
  }, []);

  /** A click or Tab into a card: the shortcuts act on it; the ring shows only for Tab. */
  const focusWithin = useCallback(
    (key: string, fromKeyboard: boolean) => {
      if (movingFocus.current) return;
      if (key !== focusedKey) {
        setFocusedKey(key);
        setPending(null);
      }
      setRingVisible(fromKeyboard);
    },
    [focusedKey],
  );

  // A card that left the list (answered, or filtered out) hands the focus to the one now in its place.
  useEffect(() => {
    if (focusedKey === null) return;
    const index = visible.findIndex((item) => decisionKey(item) === focusedKey);
    if (index >= 0) {
      lastFocusIndex.current = index;
      return;
    }
    setPending(null);
    const fallback = visible[Math.min(lastFocusIndex.current, visible.length - 1)];
    if (!fallback) {
      setFocusedKey(null);
      return;
    }
    const key = decisionKey(fallback);
    setFocusedKey(key);
    // Only when the focus was lost with the card; never pull it away from where the person is.
    if (typeof document !== "undefined" && (document.activeElement === document.body || !document.activeElement)) {
      movingFocus.current = true;
      try {
        cardHandles.current.get(key)?.focus();
      } finally {
        movingFocus.current = false;
      }
    }
  }, [focusedKey, visible]);

  const onShortcut = useCallback(
    (shortcut: DecisionShortcut) => {
      if (shortcut === "help") {
        setShortcutsOpen(true);
        return;
      }
      if (shortcut === "next" || shortcut === "previous") {
        const current = focusedKey ? visible.findIndex((item) => decisionKey(item) === focusedKey) : -1;
        const index = nextFocusIndex(current, visible.length, shortcut);
        if (index !== null) moveFocusTo(decisionKey(visible[index]!));
        return;
      }
      const focused = focusedKey ? visible.find((item) => decisionKey(item) === focusedKey) : undefined;
      if (!focused || !focusedKey) return;
      const handle = cardHandles.current.get(focusedKey);
      if (shortcut === "cancel") {
        setPending(null);
        return;
      }
      if (shortcut === "confirm") {
        if (pending) handle?.answer(pending);
        setPending(null);
        return;
      }
      if (shortcut === "open") {
        navigate(decisionDetailPath(focused));
        return;
      }
      const actions = handle?.keyboardActions();
      if (!handle || !actions) return;
      if (shortcut === "approve" && actions.approve) {
        setRingVisible(true);
        setPending("approve");
      }
      if (shortcut === "reject" && actions.reject) {
        setRingVisible(true);
        if (actions.rejectNeedsNote) handle.openNote("reject");
        else setPending("reject");
      }
      if (shortcut === "change" && actions.change) handle.openNote("change");
    },
    [focusedKey, moveFocusTo, navigate, pending, visible],
  );

  useDecisionShortcuts({
    enabled: cardTab && !shortcutsOpen && visible.length > 0,
    pending,
    onShortcut,
  });

  const tabs = useMemo(
    () =>
      DECISION_LIST_TABS.map((key) => ({
        key,
        // UI tour A3: without rooms "Tüm odalar" is simply "Hepsi".
        label: !enabled && key === "all" ? t("nav2.center.all") : t(`decisionCenter.tabs.${key}`),
        count: counts && isCardTab(key) ? counts[key] : null,
      })),
    [counts, enabled, t],
  );

  if (!selectedCompanyId || departmentsQuery.isLoading) {
    return <PageSkeleton />;
  }

  if (departmentsQuery.isError) {
    return <EmptyState icon={Inbox} title={t("decisionCenter.loadError")} message="" />;
  }

  const listEmpty = !centerQuery.isLoading && !centerQuery.isError && tabItems.length === 0;
  const filteredEmpty = !centerQuery.isLoading && !centerQuery.isError && tabItems.length > 0 && visible.length === 0;

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      {!enabled ? <RoomlessBand companyId={companyId} /> : null}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-semibold text-foreground">{t("decisionCenter.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("decisionCenter.subtitle")}</p>
        </div>
        {/* The "Kısayollar" button and the list it opens; "?" opens the same list. */}
        {cardTab ? <DecisionShortcuts open={shortcutsOpen} onOpenChange={setShortcutsOpen} /> : null}
      </header>

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("decisionCenter.tabs.label")}>
        {tabs.map((tab) => {
          const active = tab.key === query.tab;
          return (
            <button
              key={tab.key}
              type="button"
              aria-pressed={active}
              onClick={() => update({ tab: tab.key })}
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors sm:min-h-9",
                active
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-background text-foreground hover:bg-accent",
              )}
            >
              {tab.label}
              {tab.count !== null ? <span className="font-semibold">{tab.count}</span> : null}
            </button>
          );
        })}
      </div>

      {!cardTab ? (
        <DecisionHistory
          companyId={companyId}
          days={historyDays}
          onDaysChange={(days) => setSearchParams(writeHistoryDays(searchParams, days), { replace: true })}
        />
      ) : (
        <>
      {/* UI tour A3: no room filters (and no room column) without rooms. */}
      {enabled ? <DecisionFilters query={query} rooms={rooms} types={types} onChange={update} /> : null}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <section className="flex min-w-0 flex-1 flex-col gap-4" aria-label={t("decisionCenter.listLabel")}>
          {centerQuery.isLoading ? <PageSkeleton /> : null}
          {centerQuery.isError ? (
            <EmptyState
              icon={Inbox}
              title={t("decisionCenter.loadError")}
              message=""
              action={t("common.retry")}
              hideActionIcon
              onAction={() => void centerQuery.refetch()}
            />
          ) : null}
          {listEmpty ? (
            query.tab === "mine" ? (
              <EmptyState
                icon={CheckCircle2}
                title={t("decisionCenter.allDoneTitle")}
                message={t("decisionCenter.allDoneText")}
                action={items.length > 0 ? t("decisionCenter.seeAllRooms") : undefined}
                hideActionIcon
                onAction={items.length > 0 ? () => update({ tab: "all" }) : undefined}
              />
            ) : (
              <EmptyState
                icon={CheckCircle2}
                title={t("decisionCenter.emptyAllTitle")}
                message={t("decisionCenter.emptyAllText")}
              />
            )
          ) : null}
          {filteredEmpty ? (
            <EmptyState
              icon={SearchX}
              title={t("decisionCenter.filters.emptyTitle")}
              message={t("decisionCenter.filters.emptyText")}
              action={filtersSet ? t("decisionCenter.filters.clear") : undefined}
              hideActionIcon
              onAction={filtersSet ? () => update({ room: null, type: null, urgency: null }) : undefined}
            />
          ) : null}
          {visible.map((item) => {
            const key = decisionKey(item);
            const isFocused = key === focusedKey;
            return (
              <DecisionCenterCard
                key={key}
                ref={(handle) => {
                  if (handle) cardHandles.current.set(key, handle);
                  return () => {
                    cardHandles.current.delete(key);
                  };
                }}
                item={item}
                roomless={!enabled}
                focused={isFocused && ringVisible}
                pendingAnswer={isFocused ? pending : null}
                onConfirmAnswer={() => {
                  if (pending) cardHandles.current.get(key)?.answer(pending);
                  setPending(null);
                }}
                onCancelAnswer={() => setPending(null)}
                onFocusWithin={(fromKeyboard) => focusWithin(key, fromKeyboard)}
              />
            );
          })}
        </section>

        {enabled ? (
        <DecisionTodayRail
          today={today}
          departments={departments}
          counts={counts}
          ownersCount={ownersCount}
          selectedRoom={query.room}
          roomPowers={roomPowers}
          onShowMine={(urgency) => update({ tab: "mine", urgency })}
          onPickRoom={(room) => update({ room })}
        />
        ) : null}
      </div>
        </>
      )}
    </div>
  );
}
