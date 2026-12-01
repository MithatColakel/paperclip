/**
 * Fork (finance): the `BusinessSourceView` cards of `GET /sources` and of every route that answers with a source
 * (doc/business-finance.md §6.2.4, §7.2).
 *
 * The cards are built with a fixed number of company-scoped queries whatever the number of sources. Secret
 * metadata is read through the source's system binding (`system` / `business-finance-source:<sourceId>`): only the
 * secret's status, version and rotation time are selected, never a value or version material. Statuses are
 * computed at read time (`computeSourceDisplayStatus` in `sources.ts`); AI cost is read from `cost_events` (H8).
 * Decisions D7 and D8 of the phase 1a review: `secret.testedVersionMatches` (the stored passing "Dene" against the
 * key's current vault version, `businessSourceTestHolds`) and `device.lastCheck` (the last check of the setup that
 * holds the key the card shows). Decision 6: while an outage gap (or a device's owed days) is read again, the days the
 * re-read has not reached yet count neither in `coverage` nor in `backfill` (`unreadGapDays`). Decision 8 of the
 * phase-1b integration (2026-11-29): the manual cards count rows a person typed, but not a replacement of an Adapty or
 * Apple Ads row (`ledger-provenance.ts`), the same rows Kayıtlar's manual source filter lists.
 * Fork (finance) AppsFlyer (doc §8.9): an AppsFlyer card names its app (`providerApp`: the typed id, and the name and
 * currency the last passing "Dene" read), and its coverage reads its attribution rows, since it writes no ledger row.
 * Fork (finance) AdMob and DigitalOcean (doc §8.10, §8.11): an AdMob card names its app the same way; a DigitalOcean card
 * carries its project names, the recurring invoice it replaces, this and last UTC month's rows and what the last "Dene"
 * or pull learnt (`digitalocean`); the replaced invoice stops reminding on the manual expenses card.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import {
  activityLog,
  agents,
  aiAccountHosts,
  businessAttributionDays,
  businessDecisionLinks,
  businessDeviceSetups,
  businessLedgerEntries,
  businessMonthCloses,
  businessSourceKeys,
  companySecretBindings,
  companySecrets,
  costEvents,
  projects,
} from "@paperclipai/db";
import {
  BUSINESS_DEVICE_SCHEDULE_UTC,
  BUSINESS_INGEST_LIMITS,
  BUSINESS_SOURCE_SERVICE_KEYS,
  addDays,
  asOfDay as financeAsOfDay,
  businessAddMonths,
  businessDayStartUtc,
  businessMonthDays,
  businessMonthFirstDay,
  businessMonthOfDay,
  dayDiff,
  isBusinessDay,
  localDay,
  normalizeCents,
  recurringReminders,
  sumCents,
  type BusinessDay,
  type BusinessLedgerCategory,
  type BusinessMonth,
  type BusinessMonthDays,
  type BusinessSecretOrigin,
  type BusinessSourceKeyState,
  type BusinessSourceMode,
  type BusinessSourceSchedule,
  type BusinessSourceService,
  type BusinessSourcesResponse,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { openDeviceSetupWhere } from "./device-setup.js";
import { notReplacingSourceRowSql } from "./ledger-provenance.js";
import { backfillProgress, resendProgress } from "./pull-schedule.js";
import { loadBusinessCoveredRecurringKeys } from "./source-coverage.js";
// The source's binding (target `system` / `business-finance-source:<sourceId>`, path `business_finance.api_key`)
// and the tested-version rule are owned by the key-entry code; the cards read through the same definitions.
import { BUSINESS_SOURCE_SECRET_CONFIG_PATH, businessSourceSecretTarget, businessSourceTestHolds } from "./source-credentials.js";
import {
  canonicalTimeZone,
  computeSourceDisplayStatus,
  financeTimeZone,
  listBusinessSources,
  type BusinessDataSourceRow,
  type FinanceDbExecutor,
} from "./sources.js";

/** Recurring invoices older than this are not reminded (§4.1.3 keeps no bound; a year and a month is plenty). */
const REMINDER_HISTORY_DAYS = 400;
/** Re-read requests read back for the progress of the waiting re-reads (newest first; requests are rare). */
const RESEND_REQUEST_LOOKBACK = 200;
const MANUAL_ENTRY_KINDS = ["manual", "replacement"] as const;

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function secretOrigin(value: string | null): BusinessSecretOrigin | null {
  return value === "created" || value === "selected" ? value : null;
}

// ---------------------------------------------------------------------------
// §6.2.4 BusinessSourceView
// ---------------------------------------------------------------------------

export interface BusinessSourceViewContext {
  /** The company's settings (for the finance time zone); null reads as the defaults. */
  settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null;
  /** The month of `coverage`, `monthTotals` and `reminders`. */
  month: BusinessMonth;
  now: Date;
}

interface ViewClock {
  timeZone: string;
  today: BusinessDay;
  asOf: BusinessDay;
  monthDays: BusinessMonthDays;
}

function viewClock(context: BusinessSourceViewContext): ViewClock {
  const timeZone = financeTimeZone(context.settings);
  return {
    timeZone,
    today: localDay(context.now, timeZone),
    asOf: financeAsOfDay(context.now, timeZone),
    monthDays: businessMonthDays(context.month, financeAsOfDay(context.now, timeZone)),
  };
}

function scheduleOf(row: BusinessDataSourceRow, timeZone: string): BusinessSourceSchedule {
  switch (row.mode as BusinessSourceMode) {
    case "server_pull":
      return { kind: "server_daily", localTime: row.pullLocalTime, timeZone };
    case "device_push":
      return { kind: "device_daily", utcTime: BUSINESS_DEVICE_SCHEDULE_UTC };
    case "manual":
      return { kind: "manual_monthly" };
    default:
      return { kind: "continuous" };
  }
}

/**
 * Coverage of the view month (§7.2): days 1..asOfDay (the whole month for a past month). A day is covered when it
 * is not after `last_data_day`, not before the source's first data and not one of `unreadDays` (days of an outage gap
 * the re-read has not reached yet, review 1a decision 6); `missingDays` are those unread days and the days after
 * `last_data_day`. A source that never delivered has no missing days (nothing to resume from).
 */
export function sourceCoverage(
  lastDataDay: BusinessDay | null,
  firstDataDay: BusinessDay | null,
  monthDays: BusinessMonthDays,
  unreadDays: readonly BusinessDay[] = [],
): { daysSoFar: number; daysWithData: number; missingDays: BusinessDay[] } {
  const through = monthDays.throughDay;
  if (through === null) return { daysSoFar: 0, daysWithData: 0, missingDays: [] };
  const daysSoFar = dayDiff(through, monthDays.firstDay) + 1;
  if (!lastDataDay) return { daysSoFar, daysWithData: 0, missingDays: [] };
  const coveredFrom = firstDataDay && firstDataDay > monthDays.firstDay ? firstDataDay : monthDays.firstDay;
  const coveredTo = lastDataDay < through ? lastDataDay : through;
  const unread = [...new Set(unreadDays)].filter((day) => day >= coveredFrom && day <= coveredTo).sort();
  const daysWithData = coveredTo >= coveredFrom ? dayDiff(coveredTo, coveredFrom) + 1 - unread.length : 0;
  // Unread days lie on or before `last_data_day`, so they come before the days after it.
  const missingDays: BusinessDay[] = [...unread];
  const afterLast = addDays(lastDataDay, 1);
  for (let day = afterLast > monthDays.firstDay ? afterLast : monthDays.firstDay; day <= through; day = addDays(day, 1)) {
    missingDays.push(day);
  }
  return { daysSoFar, daysWithData, missingDays };
}

function sameZone(a: string | null, b: string): boolean {
  if (!a) return true;
  return (canonicalTimeZone(a) ?? a) === (canonicalTimeZone(b) ?? b);
}

interface ViewLookups {
  projectNames: Map<string, string>;
  secrets: Map<string, { secretId: string; status: string; latestVersion: number; lastRotatedAt: Date | null; deletedAt: Date | null }>;
  /** Per device source: the key the card shows (the active one, else the newest pending one). */
  keys: Map<string, { id: string; state: BusinessSourceKeyState; fingerprint: string }>;
  /** Per device source: the last check of the setup that holds the shown key (`code` null on a pass). */
  lastChecks: Map<string, { at: Date; code: string | null }>;
  setups: Map<string, { id: string; agentId: string | null; deviceId: string | null }>;
  agentNames: Map<string, string>;
  deviceNames: Map<string, string>;
  firstDataDays: Map<string, BusinessDay>;
  manualTotals: Map<"income" | "expense", { entryCount: number; usdCents: string }>;
  internalTotals: { entryCount: number; usdCents: string } | null;
  reminders: BusinessSourceView["reminders"];
  connectionRequests: Array<{ interactionId: string; sourceId: string | null; requestedService: string | null; requestedProjectId: string | null }>;
  /** Days asked by `business_finance.resend_requested`, newest request first, per source with a re-read waiting. */
  resendRequests: Map<string, BusinessDay[]>;
  /** Per source with a re-read waiting: days of a system-logged gap the re-read has not read yet (decision 6). */
  unreadGapDays: Map<string, BusinessDay[]>;
  /** Fork (finance) DigitalOcean: this source's month rows (dated the 1st) of the current and the previous UTC month. */
  serverMonths: Map<string, Map<BusinessDay, string>>;
}

const ZERO_TOTALS = { entryCount: 0, usdCents: normalizeCents("0") };

async function loadViewLookups(
  executor: FinanceDbExecutor,
  companyId: string,
  rows: BusinessDataSourceRow[],
  clock: ViewClock,
  now: Date,
): Promise<ViewLookups> {
  const ids = rows.map((row) => row.id);
  const pullRows = rows.filter((row) => row.mode === "server_pull");
  const deviceRows = rows.filter((row) => row.mode === "device_push");
  const automaticIds = rows.filter((row) => row.mode === "server_pull" || row.mode === "device_push").map((row) => row.id);
  // AppsFlyer (doc §8.9): attribution sources hold no ledger row; their first data day is their first attribution day.
  const attributionIds = rows.filter((row) => row.service === "appsflyer").map((row) => row.id);
  const projectIds = [...new Set(rows.map((row) => row.projectId).filter((id): id is string => Boolean(id)))];
  const lookups: ViewLookups = {
    projectNames: new Map(),
    secrets: new Map(),
    keys: new Map(),
    lastChecks: new Map(),
    setups: new Map(),
    agentNames: new Map(),
    deviceNames: new Map(),
    firstDataDays: new Map(),
    manualTotals: new Map(),
    internalTotals: null,
    reminders: [],
    connectionRequests: [],
    resendRequests: new Map(),
    unreadGapDays: new Map(),
    serverMonths: new Map(),
  };

  if (projectIds.length > 0) {
    const found = await executor
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), inArray(projects.id, projectIds)));
    for (const project of found) lookups.projectNames.set(project.id, project.name);
  }

  if (pullRows.length > 0) {
    // Metadata only, through the designating system binding; the value lives in company_secret_versions,
    // which this query never touches.
    const targetToSource = new Map(pullRows.map((row) => [businessSourceSecretTarget(row.id).targetId, row.id]));
    const bound = await executor
      .select({
        targetId: companySecretBindings.targetId,
        secretId: companySecrets.id,
        status: companySecrets.status,
        latestVersion: companySecrets.latestVersion,
        lastRotatedAt: companySecrets.lastRotatedAt,
        deletedAt: companySecrets.deletedAt,
      })
      .from(companySecretBindings)
      .innerJoin(
        companySecrets,
        and(eq(companySecrets.id, companySecretBindings.secretId), eq(companySecrets.companyId, companyId)),
      )
      .where(
        and(
          eq(companySecretBindings.companyId, companyId),
          eq(companySecretBindings.targetType, "system"),
          inArray(companySecretBindings.targetId, [...targetToSource.keys()]),
          eq(companySecretBindings.configPath, BUSINESS_SOURCE_SECRET_CONFIG_PATH),
        ),
      );
    for (const binding of bound) {
      const sourceId = targetToSource.get(binding.targetId);
      if (sourceId) lookups.secrets.set(sourceId, binding);
    }
  }

  if (deviceRows.length > 0) {
    const deviceIds = deviceRows.map((row) => row.id);
    const keys = await executor
      .select({
        id: businessSourceKeys.id,
        sourceId: businessSourceKeys.sourceId,
        state: businessSourceKeys.state,
        fingerprint: businessSourceKeys.fingerprint,
      })
      .from(businessSourceKeys)
      .where(
        and(
          eq(businessSourceKeys.companyId, companyId),
          inArray(businessSourceKeys.sourceId, deviceIds),
          inArray(businessSourceKeys.state, ["active", "pending"]),
        ),
      )
      .orderBy(desc(businessSourceKeys.createdAt));
    // The active key wins; otherwise the newest pending key (a setup in progress, or a key a failed re-check stopped).
    for (const key of keys) {
      const current = lookups.keys.get(key.sourceId);
      if (!current || (current.state !== "active" && key.state === "active")) {
        lookups.keys.set(key.sourceId, { id: key.id, state: key.state as BusinessSourceKeyState, fingerprint: key.fingerprint });
      }
    }
    // The last check of the setup that names the shown key (a key made by rotation took its setup over, §9.7). Another
    // setup's check, such as a re-setup's failed one while the old key keeps sending, belongs to that setup's screen.
    const shownKeys = new Map([...lookups.keys].map(([sourceId, key]) => [key.id, sourceId]));
    if (shownKeys.size > 0) {
      const checked = await executor
        .select({
          sourceId: businessDeviceSetups.sourceId,
          deviceKeyId: businessDeviceSetups.deviceKeyId,
          lastCheckAt: businessDeviceSetups.lastCheckAt,
          lastCheckCode: businessDeviceSetups.lastCheckCode,
        })
        .from(businessDeviceSetups)
        .where(
          and(
            eq(businessDeviceSetups.companyId, companyId),
            inArray(businessDeviceSetups.sourceId, deviceIds),
            inArray(businessDeviceSetups.deviceKeyId, [...shownKeys.keys()]),
            isNotNull(businessDeviceSetups.lastCheckAt),
          ),
        )
        .orderBy(desc(businessDeviceSetups.lastCheckAt));
      for (const setup of checked) {
        const sourceId = setup.deviceKeyId ? shownKeys.get(setup.deviceKeyId) : undefined;
        if (!sourceId || sourceId !== setup.sourceId || !setup.lastCheckAt || lookups.lastChecks.has(sourceId)) continue;
        lookups.lastChecks.set(sourceId, { at: setup.lastCheckAt, code: setup.lastCheckCode });
      }
    }
    // A setup that has not activated reads as expired past its expiry (§7.4.5), so it is not the open setup; an
    // `active` one never expires (the device setup rule, `openDeviceSetupWhere`).
    const setups = await executor
      .select({
        id: businessDeviceSetups.id,
        sourceId: businessDeviceSetups.sourceId,
        agentId: businessDeviceSetups.agentId,
        deviceId: businessDeviceSetups.deviceId,
      })
      .from(businessDeviceSetups)
      .where(
        and(
          eq(businessDeviceSetups.companyId, companyId),
          inArray(businessDeviceSetups.sourceId, deviceIds),
          openDeviceSetupWhere(now),
        ),
      )
      .orderBy(desc(businessDeviceSetups.createdAt));
    for (const setup of setups) {
      if (!lookups.setups.has(setup.sourceId)) lookups.setups.set(setup.sourceId, setup);
    }
    const agentIds = new Set<string>();
    const hostIds = new Set<string>();
    for (const row of deviceRows) {
      const setup = lookups.setups.get(row.id);
      const agentId = row.deviceAgentId ?? setup?.agentId ?? null;
      const hostId = row.deviceId ?? setup?.deviceId ?? null;
      if (agentId) agentIds.add(agentId);
      if (hostId) hostIds.add(hostId);
    }
    if (agentIds.size > 0) {
      const found = await executor
        .select({ id: agents.id, name: agents.name })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), inArray(agents.id, [...agentIds])));
      for (const agent of found) lookups.agentNames.set(agent.id, agent.name);
    }
    if (hostIds.size > 0) {
      // Devices are instance-level (AGENTS.md §5.1); only the names of devices this company's sources use are read.
      const found = await executor
        .select({ id: aiAccountHosts.id, name: aiAccountHosts.name })
        .from(aiAccountHosts)
        .where(inArray(aiAccountHosts.id, [...hostIds]));
      for (const host of found) lookups.deviceNames.set(host.id, host.name);
    }
  }

  if (automaticIds.length > 0) {
    const found = await executor
      .select({ sourceId: businessLedgerEntries.sourceId, firstDay: sql<string>`min(${businessLedgerEntries.day})::text` })
      .from(businessLedgerEntries)
      .where(and(eq(businessLedgerEntries.companyId, companyId), inArray(businessLedgerEntries.sourceId, automaticIds)))
      .groupBy(businessLedgerEntries.sourceId);
    for (const entry of found) if (entry.sourceId && entry.firstDay) lookups.firstDataDays.set(entry.sourceId, entry.firstDay);
  }
  if (attributionIds.length > 0) {
    const t = businessAttributionDays;
    const found = await executor
      .select({ sourceId: t.sourceId, firstDay: sql<string>`min(${t.day})::text` })
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.sourceId, attributionIds)))
      .groupBy(t.sourceId);
    for (const entry of found) if (entry.sourceId && entry.firstDay) lookups.firstDataDays.set(entry.sourceId, entry.firstDay);
  }

  const { monthDays } = clock;
  const through = monthDays.throughDay;
  if (rows.some((row) => row.mode === "manual") && through !== null) {
    const totals = await executor
      .select({
        direction: businessLedgerEntries.direction,
        entryCount: sql<number>`count(*)::int`,
        usdCents: sql<string>`coalesce(sum(${businessLedgerEntries.usdCents}), 0)::text`,
      })
      .from(businessLedgerEntries)
      .where(
        and(
          eq(businessLedgerEntries.companyId, companyId),
          inArray(businessLedgerEntries.entryKind, [...MANUAL_ENTRY_KINDS]),
          // Decision 8: a replacement of an Adapty or Apple Ads row is a corrected source figure, not a manual entry.
          notReplacingSourceRowSql(),
          isNull(businessLedgerEntries.voidedAt),
          gte(businessLedgerEntries.day, monthDays.firstDay),
          lte(businessLedgerEntries.day, through),
        ),
      )
      .groupBy(businessLedgerEntries.direction);
    for (const total of totals) {
      if (total.direction === "income" || total.direction === "expense") {
        lookups.manualTotals.set(total.direction, { entryCount: Number(total.entryCount), usdCents: normalizeCents(total.usdCents) });
      }
    }
  }

  if (rows.some((row) => row.service === "manual_expenses")) {
    lookups.reminders = await loadReminders(executor, companyId, clock);
  }

  // Fork (finance) DigitalOcean (doc §8.11): its rows of this and last UTC month, for the card.
  const serverIds = rows.filter((row) => row.service === "digitalocean").map((row) => row.id);
  if (serverIds.length > 0) {
    const months = digitaloceanCardMonths(now);
    const found = await executor
      .select({ sourceId: businessLedgerEntries.sourceId, day: businessLedgerEntries.day, usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text` })
      .from(businessLedgerEntries)
      .where(and(
        eq(businessLedgerEntries.companyId, companyId),
        inArray(businessLedgerEntries.sourceId, serverIds),
        eq(businessLedgerEntries.entryKind, "source"),
        isNull(businessLedgerEntries.voidedAt),
        inArray(businessLedgerEntries.day, [businessMonthFirstDay(months.current), businessMonthFirstDay(months.previous)]),
      ))
      .groupBy(businessLedgerEntries.sourceId, businessLedgerEntries.day);
    for (const row of found) {
      if (!row.sourceId) continue;
      const map = lookups.serverMonths.get(row.sourceId) ?? new Map<BusinessDay, string>();
      map.set(row.day, normalizeCents(row.usdCents));
      lookups.serverMonths.set(row.sourceId, map);
    }
  }

  if (rows.some((row) => row.mode === "internal")) {
    lookups.internalTotals = through === null ? { ...ZERO_TOTALS } : await loadAgentCostTotals(executor, companyId, clock.timeZone, monthDays.firstDay, through);
  }

  if (ids.length > 0) {
    lookups.connectionRequests = await executor
      .select({
        interactionId: businessDecisionLinks.interactionId,
        sourceId: businessDecisionLinks.sourceId,
        requestedService: businessDecisionLinks.requestedService,
        requestedProjectId: businessDecisionLinks.requestedProjectId,
      })
      .from(businessDecisionLinks)
      .where(
        and(
          eq(businessDecisionLinks.companyId, companyId),
          eq(businessDecisionLinks.kind, "connection_request"),
          eq(businessDecisionLinks.state, "open"),
          isNotNull(businessDecisionLinks.interactionId),
        ),
      )
      .then((links) => links.map((link) => ({ ...link, interactionId: link.interactionId as string })));
  }

  // "Şu günden yeniden çek": the stored `resend_from` is a cursor that moves forward while a server pull re-reads, so
  // the day the owner asked for is read back from the request's activity row (ids and the day only, H11).
  const resendIds = rows.filter((row) => row.resendFrom !== null).map((row) => row.id);
  const gapRanges = new Map<string, Array<{ from: BusinessDay; to: BusinessDay }>>();
  if (resendIds.length > 0) {
    const requests = await executor
      .select({ sourceId: activityLog.entityId, actorType: activityLog.actorType, details: activityLog.details })
      .from(activityLog)
      .where(
        and(
          eq(activityLog.companyId, companyId),
          eq(activityLog.entityType, "business_data_source"),
          inArray(activityLog.entityId, resendIds),
          eq(activityLog.action, "business_finance.resend_requested"),
        ),
      )
      .orderBy(desc(activityLog.createdAt))
      .limit(RESEND_REQUEST_LOOKBACK);
    for (const request of requests) {
      const day = request.details?.from;
      if (!isBusinessDay(day)) continue;
      const list = lookups.resendRequests.get(request.sourceId) ?? [];
      list.push(day);
      lookups.resendRequests.set(request.sourceId, list);
      // The system's rows name an outage gap or a device's owed days (`to`: the last day); the owner's re-read days
      // are held already.
      const to = request.details?.to;
      if (request.actorType === "system" && isBusinessDay(to) && to >= day) {
        gapRanges.set(request.sourceId, [...(gapRanges.get(request.sourceId) ?? []), { from: day, to }]);
      }
    }
  }
  lookups.unreadGapDays = await loadUnreadGapDays(executor, companyId, rows, gapRanges);
  return lookups;
}

/**
 * Days of a system-logged gap (`gapRanges`: an outage longer than the server pull's 92 days, or days a device batch
 * skipped) from the re-read cursor (`resend_from`) on that hold no ledger row of the source yet: the re-read has not
 * reached them, so the card does not count them as covered (review 1a decision 6). A day the re-read wrote holds at
 * least one row (a zeroed one counts), so a finished gap and the owner's re-read of held days add none. One
 * company-scoped query, only when a source with a waiting re-read has such a gap.
 */
async function loadUnreadGapDays(
  executor: FinanceDbExecutor,
  companyId: string,
  rows: BusinessDataSourceRow[],
  gapRanges: Map<string, Array<{ from: BusinessDay; to: BusinessDay }>>,
): Promise<Map<string, BusinessDay[]>> {
  const unread = new Map<string, BusinessDay[]>();
  const candidates = new Map<string, Set<BusinessDay>>();
  for (const row of rows) {
    const cursor = row.resendFrom;
    if (!cursor) continue;
    const days = new Set<BusinessDay>();
    for (const range of gapRanges.get(row.id) ?? []) {
      // A range is at most the batch writer's 400 days; a longer one is cut there.
      let day = range.from > cursor ? range.from : cursor;
      for (let count = 0; day <= range.to && count <= BUSINESS_INGEST_LIMITS.maxPastDays; count++) {
        days.add(day);
        day = addDays(day, 1);
      }
    }
    if (days.size > 0) candidates.set(row.id, days);
  }
  if (candidates.size === 0) return unread;
  const all = [...candidates.values()].flatMap((days) => [...days]);
  const held = await executor
    .selectDistinct({ sourceId: businessLedgerEntries.sourceId, day: businessLedgerEntries.day })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        inArray(businessLedgerEntries.sourceId, [...candidates.keys()]),
        gte(businessLedgerEntries.day, all.reduce((a, b) => (a < b ? a : b))),
        lte(businessLedgerEntries.day, all.reduce((a, b) => (a > b ? a : b))),
      ),
    );
  const heldDays = new Set(held.map((entry) => `${entry.sourceId}|${entry.day}`));
  // AppsFlyer (doc §8.9): a gap day an attribution source read holds an attribution row instead of a ledger row.
  const attributionCandidates = rows.filter((row) => row.service === "appsflyer" && candidates.has(row.id)).map((row) => row.id);
  if (attributionCandidates.length > 0) {
    const t = businessAttributionDays;
    const days = await executor
      .selectDistinct({ sourceId: t.sourceId, day: t.day })
      .from(t)
      .where(and(
        eq(t.companyId, companyId),
        inArray(t.sourceId, attributionCandidates),
        gte(t.day, all.reduce((a, b) => (a < b ? a : b))),
        lte(t.day, all.reduce((a, b) => (a > b ? a : b))),
      ));
    for (const entry of days) heldDays.add(`${entry.sourceId}|${entry.day}`);
  }
  for (const [sourceId, days] of candidates) {
    const left = [...days].filter((day) => !heldDays.has(`${sourceId}|${day}`)).sort();
    if (left.length > 0) unread.set(sourceId, left);
  }
  return unread;
}

/**
 * AI and agent cost of the view month (H8: read from `cost_events`, never copied): the sum inside the month window
 * of the finance time zone, and the number of days with cost (the virtual daily rows of Kayıtlar). The day
 * boundaries are computed here with `Intl` and passed as instants, so the database never needs the zone name.
 */
async function loadAgentCostTotals(
  executor: FinanceDbExecutor,
  companyId: string,
  timeZone: string,
  firstDay: BusinessDay,
  throughDay: BusinessDay,
): Promise<{ entryCount: number; usdCents: string }> {
  const starts: Date[] = [];
  for (let day = firstDay; day <= throughDay; day = addDays(day, 1)) starts.push(businessDayStartUtc(day, timeZone));
  const end = businessDayStartUtc(addDays(throughDay, 1), timeZone);
  const thresholds = sql.join(
    starts.map((start) => sql`${start.toISOString()}::timestamptz`),
    sql`, `,
  );
  const buckets = await executor
    .select({
      bucket: sql<number>`width_bucket(${costEvents.occurredAt}, array[${thresholds}])`,
      usdCents: sql<string>`coalesce(sum(${costEvents.costCents}), 0)::text`,
    })
    .from(costEvents)
    .where(and(eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, starts[0]!), sql`${costEvents.occurredAt} < ${end.toISOString()}::timestamptz`))
    .groupBy(sql`1`);
  return { entryCount: buckets.length, usdCents: sumCents(buckets.map((bucket) => bucket.usdCents)) };
}

/** §4.1.3 recurring invoice reminders of the view month, for the `manual_expenses` card. */
async function loadReminders(
  executor: FinanceDbExecutor,
  companyId: string,
  clock: ViewClock,
): Promise<BusinessSourceView["reminders"]> {
  const { monthDays, today } = clock;
  const entries = await executor
    .select({
      recurringKey: businessLedgerEntries.recurringKey,
      recurring: businessLedgerEntries.recurring,
      vendor: businessLedgerEntries.vendor,
      category: businessLedgerEntries.category,
      day: businessLedgerEntries.day,
      usdCents: businessLedgerEntries.usdCents,
      createdAt: businessLedgerEntries.createdAt,
    })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        inArray(businessLedgerEntries.entryKind, [...MANUAL_ENTRY_KINDS]),
        notReplacingSourceRowSql(),
        eq(businessLedgerEntries.direction, "expense"),
        isNull(businessLedgerEntries.voidedAt),
        isNotNull(businessLedgerEntries.vendor),
        gte(businessLedgerEntries.day, addDays(monthDays.firstDay, -REMINDER_HISTORY_DAYS)),
        lte(businessLedgerEntries.day, monthDays.lastDay),
      ),
    );
  if (entries.length === 0) return [];
  const dismissed = await executor
    .select({ keys: businessMonthCloses.dismissedReminders })
    .from(businessMonthCloses)
    .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.month, monthDays.month)))
    .then((rows) => rows[0]?.keys ?? []);
  // Fork (finance) DigitalOcean (design note §2.4): the invoice a connected DigitalOcean source replaces stops reminding.
  const covered = await loadBusinessCoveredRecurringKeys(executor, companyId, monthDays.month);
  if (covered.length > 0) dismissed.push(...covered.filter((key) => !dismissed.includes(key)));
  return recurringReminders(
    monthDays.month,
    today,
    entries.map((entry) => ({
      recurringKey: entry.recurringKey,
      recurring: entry.recurring,
      vendor: entry.vendor,
      category: entry.category as BusinessLedgerCategory,
      day: entry.day,
      usdCents: entry.usdCents,
      createdAt: entry.createdAt.toISOString(),
    })),
    dismissed,
  ).map((reminder) => ({
    recurringKey: reminder.recurringKey,
    vendor: reminder.vendor,
    category: reminder.category,
    lastEnteredDay: reminder.lastEnteredDay,
  }));
}

function toSourceView(row: BusinessDataSourceRow, lookups: ViewLookups, clock: ViewClock, now: Date): BusinessSourceView {
  const mode = row.mode as BusinessSourceMode;
  const service = row.service as BusinessSourceService;
  const status = computeSourceDisplayStatus(row, now);
  const isAutomatic = mode === "server_pull" || mode === "device_push";

  let secret: BusinessSourceView["secret"] = null;
  if (mode === "server_pull") {
    const binding = lookups.secrets.get(row.id);
    const bound = binding && row.secretId && binding.secretId === row.secretId ? binding : null;
    const testStored = row.lastTestOkAt !== null && row.lastTestSecretVersion !== null;
    secret = {
      configured: Boolean(bound && bound.status === "active" && !bound.deletedAt),
      origin: secretOrigin(row.secretOrigin),
      latestVersion: bound?.latestVersion ?? null,
      lastRotatedAt: iso(bound?.lastRotatedAt),
      // D7: the rule activation applies; a key the source no longer designates through its binding never matches.
      testedVersionMatches: testStored ? businessSourceTestHolds(row, bound?.latestVersion ?? null) : null,
    };
  }

  let device: BusinessSourceView["device"] = null;
  let openSetupId: string | null = null;
  if (mode === "device_push") {
    const setup = lookups.setups.get(row.id) ?? null;
    openSetupId = setup?.id ?? null;
    const agentId = row.deviceAgentId ?? setup?.agentId ?? null;
    const hostId = row.deviceId ?? setup?.deviceId ?? null;
    const key = lookups.keys.get(row.id) ?? null;
    const check = key ? (lookups.lastChecks.get(row.id) ?? null) : null;
    device = {
      agentId,
      agentName: agentId ? (lookups.agentNames.get(agentId) ?? null) : null,
      deviceName: hostId ? (lookups.deviceNames.get(hostId) ?? null) : null,
      keyState: key?.state ?? null,
      keyFingerprint: key?.fingerprint ?? null,
      // D8: the card's "son kontrol"; a setup stores a null code on a pass (§9.5).
      lastCheck: check ? { at: check.at.toISOString(), passed: check.code === null, code: check.code } : null,
    };
  }

  // Decision 6: days of an outage gap the re-read has not reached yet are neither covered nor backfilled.
  const unreadGapDays = lookups.unreadGapDays.get(row.id) ?? [];
  let backfill: BusinessSourceView["backfill"] = null;
  if (mode === "server_pull" && row.backfillFrom) {
    const progress = backfillProgress({
      asOfDay: clock.asOf,
      lastDataDay: row.lastDataDay,
      backfillFrom: row.backfillFrom,
      backfillCursor: row.backfillCursor,
    }, unreadGapDays);
    if (progress) backfill = { from: row.backfillFrom, cursor: row.backfillCursor, ...progress };
  }

  let resend: BusinessSourceView["resend"] = null;
  if (isAutomatic && row.resendFrom) {
    // The newest request at or before the cursor started the re-read that is running now.
    const startedFrom = (lookups.resendRequests.get(row.id) ?? []).find((day) => day <= row.resendFrom!) ?? null;
    resend = resendProgress({ asOfDay: clock.asOf, resendFrom: row.resendFrom, startedFrom });
  }

  let firstDataDay = lookups.firstDataDays.get(row.id) ?? null;
  if (row.backfillCursor && (!firstDataDay || row.backfillCursor < firstDataDay)) firstDataDay = row.backfillCursor;

  let monthTotals: BusinessSourceView["monthTotals"] = null;
  if (service === "manual_expenses") monthTotals = { ...(lookups.manualTotals.get("expense") ?? ZERO_TOTALS) };
  else if (service === "manual_income") monthTotals = { ...(lookups.manualTotals.get("income") ?? ZERO_TOTALS) };
  else if (mode === "manual") monthTotals = { ...ZERO_TOTALS };
  else if (mode === "internal") monthTotals = { ...(lookups.internalTotals ?? ZERO_TOTALS) };

  const request = lookups.connectionRequests.find(
    (link) =>
      link.sourceId === row.id
      || (row.projectId !== null && link.requestedService === row.service && link.requestedProjectId === row.projectId),
  );

  return {
    id: row.id,
    key: row.key,
    name: row.name,
    mode,
    service,
    projectId: row.projectId,
    projectName: row.projectId ? (lookups.projectNames.get(row.projectId) ?? null) : null,
    displayStatus: status.displayStatus,
    statusCode: status.statusCode,
    message: status.statusCode === "credential_expired" && row.statusCode !== "credential_expired" ? null : row.lastError,
    secret,
    expiresAt: iso(row.expiresAt),
    expiresInDays: row.expiresAt ? dayDiff(localDay(row.expiresAt, clock.timeZone), clock.today) : null,
    schedule: scheduleOf(row, clock.timeZone),
    lastSuccessAt: iso(row.lastSuccessAt),
    lastDataDay: row.lastDataDay,
    nextPullAt: iso(row.nextPullAt),
    failureCount: row.failureCount,
    coverage: isAutomatic ? sourceCoverage(row.lastDataDay, firstDataDay, clock.monthDays, unreadGapDays) : null,
    backfill,
    lateAfterHours: row.lateAfterHours,
    lastTestOkAt: mode === "server_pull" ? iso(row.lastTestOkAt) : null,
    resend,
    device,
    providerLocks: {
      currency: row.providerCurrency,
      timeZone: row.providerTimeZone,
      timeZoneDiffersFromFinance: !sameZone(row.providerTimeZone, clock.timeZone),
    },
    monthTotals,
    reminders: service === "manual_expenses" ? lookups.reminders : [],
    openSetupId,
    openConnectionRequest: request ? { interactionId: request.interactionId } : null,
    providerApp: providerAppOf(row),
    digitalocean: digitaloceanOf(row, lookups, now),
  };
}

/** Fork (finance) DigitalOcean: the card's months, this and last UTC month (its bill's months). */
function digitaloceanCardMonths(now: Date): { current: BusinessMonth; previous: BusinessMonth } {
  const current = businessMonthOfDay(localDay(now, "UTC"));
  return { current, previous: businessAddMonths(current, -1) };
}

/**
 * Fork (finance) DigitalOcean (doc §8.11): the project names, the replaced recurring invoice, this and last UTC month's
 * rows, and from `scope_proof` (kind `digitalocean_projects`, written by "Dene" and the pull) the last invoiced month
 * and whether the daily invoice preview could be read. Null for every other service.
 */
function digitaloceanOf(row: BusinessDataSourceRow, lookups: ViewLookups, now: Date): BusinessSourceView["digitalocean"] {
  if (row.service !== "digitalocean") return null;
  const months = digitaloceanCardMonths(now);
  const rows = lookups.serverMonths.get(row.id);
  const proof = row.scopeProof && row.scopeProof.kind === "digitalocean_projects" ? row.scopeProof : null;
  const invoicedMonth = typeof proof?.invoicedMonth === "string" && /^\d{4}-\d{2}$/.test(proof.invoicedMonth) ? proof.invoicedMonth : null;
  return {
    projectNames: row.providerProjectNames ?? [],
    replacesRecurringKey: row.replacesRecurringKey,
    estimateAvailable: typeof proof?.estimateAvailable === "boolean" ? proof.estimateAvailable : null,
    invoicedMonth,
    currentMonth: { month: months.current, usdCents: rows?.get(businessMonthFirstDay(months.current)) ?? null },
    previousMonth: { month: months.previous, usdCents: rows?.get(businessMonthFirstDay(months.previous)) ?? null },
  };
}

/**
 * Fork (finance) AppsFlyer (doc §8.9): the app of an AppsFlyer source: the typed id, and the name and currency the last
 * passing "Dene" stored (`scope_proof`, kind `appsflyer_app`); the currency falls back to the one the first batch locked.
 */
function providerAppOf(row: BusinessDataSourceRow): BusinessSourceView["providerApp"] {
  if ((row.service !== "appsflyer" && row.service !== "admob") || !row.providerAppId) return null;
  // AdMob (doc §8.10): its "Dene" keeps the app's name and the account currency the same way (`admob_app`).
  const kind = row.service === "admob" ? "admob_app" : "appsflyer_app";
  const proof = row.scopeProof && row.scopeProof.kind === kind ? row.scopeProof : null;
  const appName = typeof proof?.appName === "string" && proof.appName ? proof.appName : null;
  const currency = typeof proof?.currency === "string" && /^[A-Z]{3}$/.test(proof.currency) ? proof.currency : row.providerCurrency;
  return { appId: row.providerAppId, appName, currency: currency ?? null };
}

const SERVICE_ORDER = new Map<string, number>(BUSINESS_SOURCE_SERVICE_KEYS.map((service, index) => [service, index]));

function compareViews(a: BusinessSourceView, b: BusinessSourceView): number {
  const byService = (SERVICE_ORDER.get(a.service) ?? 99) - (SERVICE_ORDER.get(b.service) ?? 99);
  if (byService !== 0) return byService;
  const byProject = (a.projectName ?? "").localeCompare(b.projectName ?? "", "tr");
  return byProject !== 0 ? byProject : a.name.localeCompare(b.name, "tr");
}

/** `BusinessSourceView` cards of the given rows (all of one company), in card order. */
export async function buildSourceViews(
  executor: FinanceDbExecutor,
  companyId: string,
  rows: BusinessDataSourceRow[],
  context: BusinessSourceViewContext,
): Promise<BusinessSourceView[]> {
  const own = rows.filter((row) => row.companyId === companyId);
  if (own.length === 0) return [];
  const clock = viewClock(context);
  const lookups = await loadViewLookups(executor, companyId, own, clock, context.now);
  return own.map((row) => toSourceView(row, lookups, clock, context.now)).sort(compareViews);
}

/** One source card (create, update, and the later key-entry and device-setup routes). */
export async function buildSourceView(
  executor: FinanceDbExecutor,
  companyId: string,
  row: BusinessDataSourceRow,
  context: BusinessSourceViewContext,
): Promise<BusinessSourceView> {
  const [view] = await buildSourceViews(executor, companyId, [row], context);
  if (!view) throw financeError("not_found", "Kaynak bulunamadı");
  return view;
}

/** `GET /sources?month=` (§6.2.4). */
export async function listBusinessSourceViews(
  executor: FinanceDbExecutor,
  companyId: string,
  context: BusinessSourceViewContext,
): Promise<BusinessSourcesResponse> {
  const clock = viewClock(context);
  const rows = await listBusinessSources(executor, companyId);
  return {
    month: context.month,
    asOfDay: clock.asOf,
    financeTimeZone: clock.timeZone,
    sources: await buildSourceViews(executor, companyId, rows, context),
  };
}
