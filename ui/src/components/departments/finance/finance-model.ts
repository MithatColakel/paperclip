/**
 * Fork (finance): the rules of the Finans screens, kept free of React so every role, status and phase can be
 * tested (doc/business-finance.md §11). Which tabs exist, where a person lands, how a source reads on its card,
 * which days its strip marks and which step each connection flow opens on.
 */
import type { CSSProperties } from "react";
import {
  BUSINESS_CREATABLE_SOURCE_SERVICES,
  BUSINESS_DEVICE_CHECK_CODES,
  BUSINESS_DEVICE_SETUP_STEPS,
  BUSINESS_FINANCE_TABS,
  BUSINESS_SOURCE_KEY_STATES,
  BUSINESS_SOURCE_LATE_AFTER_HOURS,
  addDays,
  businessAddMonths,
  businessMonthFirstDay,
  businessMonthOfDay,
  businessResendRange,
  dayDiff,
  isBusinessDay,
  isBusinessDeviceSetupOpen,
  isBusinessMonth,
  type BusinessBackfillChoice,
  type BusinessDay,
  type BusinessDeviceSetupStep,
  type BusinessDeviceSetupView,
  type BusinessDeviceStepState,
  type BusinessFinanceAccess,
  type BusinessFinanceRole,
  type BusinessFinanceTab,
  type BusinessMonth,
  type BusinessSecretOption,
  type BusinessSourceDisplayStatus,
  type BusinessSourceKeyState,
  type BusinessSourceMode,
  type BusinessSourceView,
} from "@paperclipai/shared";

/** The module's root inside the company tree (`/:prefix/finance`); it opens the person's first page. */
export const FINANCE_PATH = "/finance";
export const FINANCE_SOURCES_PATH = "/finance/sources";
/** Genel bakış (phase 1b): the owner's company P&L, and their first page. */
export const FINANCE_OVERVIEW_PATH = "/finance/overview";
/** Tüm şirketler (phase 1b): the P&L of every company the person owns; not a tab (`GET /api/me/business-finance/summary`). */
export const FINANCE_COMPANIES_PATH = "/finance/companies";
/** Bütçe (phase 1b): areas against their monthly budgets; the first page of a marketing decider. */
export const FINANCE_BUDGET_PATH = "/finance/budget";
/** Kayıtlar (phase 1b): the ledger; `?new=expense|income` opens the entry dialog and `?entry=<id>` a row's panel. */
export const FINANCE_ENTRIES_PATH = "/finance/entries";
/** Ayarlar (phase 1b): areas, targets, P&L costs, who sees what, warnings, the device kit pin and exchange rates. */
export const FINANCE_SETTINGS_PATH = "/finance/settings";
/** Kurulum (phase 1b): the four setup steps and "Kurulumu başlat"; owners only, not a tab (behind the Ayarlar gate). */
export const FINANCE_SETUP_PATH = "/finance/setup";
/**
 * Getiri (phase 2): each campaign's return and verdict; owners and marketing deciders. `?campaign=<row id>` selects a
 * row, `?product=<project id>` filters, `?month=` picks the period. The tab still shows only while
 * `access.features.returns` is on (`financeVisibleTabs`).
 */
export const FINANCE_RETURNS_PATH = "/finance/returns";
/**
 * Fork (finance, phase 3): Nakit, the owner's cash view (`cash`, not `kasa`: "Kasa" names the secret store).
 * `?month=` picks the month, `?scenario=proposal` the month's budget proposal. The tab shows only while
 * `access.features.cash` is on (`financeVisibleTabs`).
 */
export const FINANCE_CASH_PATH = "/finance/cash";
/**
 * Fork (finance, phase 3): Ay kapanışı of one month, `/finance/close/<YYYY-MM>`; owners only. Not a tab: it sits under
 * Genel bakış (the header shows that tab with the crumb "{Ay YYYY} kapanışı") and opens only while
 * `access.features.monthClose` is on.
 */
export const FINANCE_CLOSE_PATH = "/finance/close";

/** Fork (finance, phase 3): the company-relative path of a month's close page. */
export function financeClosePath(month: BusinessMonth): string {
  return `${FINANCE_CLOSE_PATH}/${encodeURIComponent(month)}`;
}

/**
 * Tabs that have a page in this build, with their company-relative path. A later phase adds its tab here and its
 * route in `App.tsx`; the header, the index redirect, `FinanceRoute` and the menu row follow without other changes.
 */
export const FINANCE_TAB_PAGES: Readonly<Partial<Record<BusinessFinanceTab, string>>> = {
  overview: FINANCE_OVERVIEW_PATH,
  budget: FINANCE_BUDGET_PATH,
  // Fork (finance, phase 2): Getiri; hidden until the returns feature is on (TAB_FEATURE below).
  returns: FINANCE_RETURNS_PATH,
  // Fork (finance, phase 3): Nakit; hidden until the cash feature is on (TAB_FEATURE below).
  cash: FINANCE_CASH_PATH,
  entries: FINANCE_ENTRIES_PATH,
  sources: FINANCE_SOURCES_PATH,
  settings: FINANCE_SETTINGS_PATH,
};

/** Kurulum (phase 1b): "Finans'ı kur", the off notice and the all-companies page open it. */
export const FINANCE_SETUP_PAGE: string | null = FINANCE_SETUP_PATH;

type FinancePages = Readonly<Partial<Record<BusinessFinanceTab, string>>>;
type AccessLike = Partial<Pick<BusinessFinanceAccess, "enabled" | "role" | "tabs" | "features">> | null | undefined;

/** Phase gates of the tabs whose content belongs to a later phase (§11.3). */
const TAB_FEATURE: Partial<Record<BusinessFinanceTab, keyof BusinessFinanceAccess["features"]>> = {
  returns: "returns",
  cash: "cash",
};

function featureOn(access: AccessLike, tab: BusinessFinanceTab): boolean {
  const feature = TAB_FEATURE[tab];
  if (!feature) return true;
  return access?.features?.[feature] === true;
}

/** Roles that see Finans in the menu (owners and marketing deciders, §11.2). */
export function seesFinance(role: BusinessFinanceRole | null | undefined): boolean {
  return role === "owner" || role === "marketing_decider";
}

/** The tabs a person sees: allowed by the server (`access.tabs`), built, and switched on for its phase. */
export function financeVisibleTabs(access: AccessLike, pages: FinancePages = FINANCE_TAB_PAGES): BusinessFinanceTab[] {
  if (!access || !Array.isArray(access.tabs)) return [];
  const allowed = new Set<string>(access.tabs);
  return BUSINESS_FINANCE_TABS.filter((tab) => allowed.has(tab) && Boolean(pages[tab]) && featureOn(access, tab));
}

export function financeTabPath(tab: BusinessFinanceTab, pages: FinancePages = FINANCE_TAB_PAGES): string | null {
  return pages[tab] ?? null;
}

/** The first page a person may open (owners: Genel bakış once it exists; marketing deciders: Bütçe). */
export function financeHomePath(access: AccessLike, pages: FinancePages = FINANCE_TAB_PAGES): string | null {
  const first = financeVisibleTabs(access, pages)[0];
  return first ? financeTabPath(first, pages) : null;
}

export type FinanceGate =
  | { kind: "open" }
  | { kind: "redirect"; to: string }
  /** Role `none` (and agents): "Bu sayfayı görme iznin yok". */
  | { kind: "noAccess" }
  /** The module is off and the person is not an owner. */
  | { kind: "off" }
  /** The person may see Finans but none of their tabs has a page in this build. */
  | { kind: "noPage" };

/** What `FinanceRoute` does for a tab (`null`: the module's root). The server still enforces every rule. */
export function financeGate(access: AccessLike, tab: BusinessFinanceTab | null, pages: FinancePages = FINANCE_TAB_PAGES): FinanceGate {
  if (!access || !seesFinance(access.role)) return { kind: "noAccess" };
  if (access.enabled !== true && access.role !== "owner") return { kind: "off" };
  const visible = financeVisibleTabs(access, pages);
  if (tab && visible.includes(tab)) return { kind: "open" };
  const home = financeHomePath(access, pages);
  return home ? { kind: "redirect", to: home } : { kind: "noPage" };
}

/**
 * The "Finans" menu row's target, or null when the row stays hidden: the module is on, the person is an owner or a
 * marketing decider and one of their tabs has a page. While the access is unknown it is null, so nothing appears and
 * then disappears.
 */
export function financeMenuTarget(access: AccessLike, pages: FinancePages = FINANCE_TAB_PAGES): string | null {
  if (!access || access.enabled !== true || !seesFinance(access.role)) return null;
  return financeHomePath(access, pages);
}

/** "Finans'ı kur" under "Daha fazla": owners only, while the module is off (§11.2). */
export function financeSetupTarget(access: AccessLike, pages: FinancePages = FINANCE_TAB_PAGES): string | null {
  if (!access || access.role !== "owner" || access.enabled !== false) return null;
  return FINANCE_SETUP_PAGE ?? financeHomePath(access, pages) ?? FINANCE_PATH;
}

/** The costs row reads "Ajan maliyeti" while the module is on (§11.2). */
export function agentCostsLabelOn(access: AccessLike): boolean {
  return access?.enabled === true;
}

/**
 * Decision 10 (round 6): while the module is off, owners see "Finans bu şirkette kapalı" on Kaynaklar, both setup
 * pages and the phase-1b pages (non-owners do not reach them while it is off, `financeGate`); since phase 1b its
 * "Finans'ı kur" opens Kurulum, which turns the module on.
 */
export function financeOffForOwner(access: AccessLike): boolean {
  return access?.role === "owner" && access.enabled === false;
}

/** `?month=` of a finance page; anything that is not a month reads as the current month (null). */
export function parseFinanceMonth(value: string | null | undefined): BusinessMonth | null {
  return isBusinessMonth(value) ? value : null;
}

/** The current month of the finance time zone: the month of "today" (`asOfDay + 1`, §3.4). */
export function currentFinanceMonth(asOfDay: BusinessDay): BusinessMonth {
  return businessMonthOfDay(addDays(asOfDay, 1));
}

/** The period menu: the current month and the eleven before it, newest first. */
export function financeMonthOptions(asOfDay: BusinessDay, count = 12): BusinessMonth[] {
  const current = currentFinanceMonth(asOfDay);
  return Array.from({ length: count }, (_, index) => businessAddMonths(current, -index));
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

/**
 * Fork (finance, owner request 2026-11-30): Kaynaklar with "Kaynak ekle" open on a service (`?add=<service>`), where an
 * optional connection's "Bağla" and an approved request that has no source yet lead (doc §7.7).
 */
export const FINANCE_ADD_SOURCE_PARAM = "add";
export type FinanceCreatableService = (typeof BUSINESS_CREATABLE_SOURCE_SERVICES)[number];

export function financeAddSourcePath(service: FinanceCreatableService): string {
  return `${FINANCE_SOURCES_PATH}?${FINANCE_ADD_SOURCE_PARAM}=${encodeURIComponent(service)}`;
}

/** The service `?add=` names when Finans can add it in this build; anything else opens nothing. */
export function financeAddSourceParam(value: string | null | undefined): FinanceCreatableService | null {
  return value && (BUSINESS_CREATABLE_SOURCE_SERVICES as readonly string[]).includes(value) ? (value as FinanceCreatableService) : null;
}

/** The connection flow of a source: key entry for server pulls, device setup for device pushes. */
export function sourceFlowPath(source: Pick<BusinessSourceView, "id" | "mode">): string | null {
  const id = encodeURIComponent(source.id);
  if (source.mode === "server_pull") return `${FINANCE_SOURCES_PATH}/${id}/connect`;
  if (source.mode === "device_push") return `${FINANCE_SOURCES_PATH}/${id}/device-setup`;
  return null;
}

export type FinanceTone = "ok" | "progress" | "warn" | "danger" | "neutral";

/** Pill tones of the six source statuses (§7.2, resolution 1 of §11.4: "Hata" and "Süresi doluyor" are drawn too). */
export const SOURCE_STATUS_TONE: Record<BusinessSourceDisplayStatus, FinanceTone> = {
  connected: "ok",
  setting_up: "progress",
  late: "warn",
  error: "danger",
  expiring: "warn",
  not_connected: "neutral",
};

/** Status hues of the token layer (`ui/src/index.css`) behind each tone; `.status-chip` derives fill, text and border. */
const TONE_HUE: Record<FinanceTone, string> = {
  ok: "--status-task-done",
  progress: "--status-task-in_review",
  warn: "--status-task-todo",
  danger: "--status-task-blocked",
  neutral: "--status-task-backlog",
};

/** Points `.status-chip` / `.status-fill` at a status hue of the token layer, by its custom property name. */
export function financeHueStyle(cssVar: string): CSSProperties {
  return { "--sc": `var(${cssVar})` } as CSSProperties;
}

/** Points `.status-chip` / `.status-fill` at a tone's hue. */
export function financeToneStyle(tone: FinanceTone): CSSProperties {
  return financeHueStyle(TONE_HUE[tone]);
}

/** Icon-strength hue of a tone (a bare glyph or a hollow cell next to text needs the stronger AA hue). */
export function financeToneIconColor(tone: FinanceTone): string {
  if (tone === "ok") return "var(--status-task-icon-done)";
  if (tone === "warn") return "var(--status-task-icon-todo)";
  if (tone === "danger") return "var(--status-task-icon-blocked)";
  if (tone === "progress") return "var(--status-task-icon-in_review)";
  return "var(--status-task-icon-backlog)";
}

/** Manual sources show reminders instead of a pill (§7.2: they always read "connected"). */
export function sourceShowsPill(source: Pick<BusinessSourceView, "mode">): boolean {
  return source.mode !== "manual";
}

/** Sources that need a connection (the others are typed by the owner or read by Paperclip itself). */
export function sourceNeedsConnection(source: Pick<BusinessSourceView, "mode">): boolean {
  return source.mode === "server_pull" || source.mode === "device_push";
}

/** "Bağlantıyı kes" is offered while a key or a device key exists or is being set up. */
export function sourceCanDisconnect(source: Pick<BusinessSourceView, "mode" | "displayStatus">): boolean {
  return sourceNeedsConnection(source) && source.displayStatus !== "not_connected";
}

/**
 * Fork (owner 2026-12-03) "Kaynağı kaldır": a connection source that takes no data (not connected, or a device source
 * whose setup is still running) can leave Kaynaklar; its rows stay. The server re-checks it (409 otherwise).
 */
export function sourceCanArchive(source: Pick<BusinessSourceView, "mode" | "displayStatus">): boolean {
  if (!sourceNeedsConnection(source)) return false;
  return source.displayStatus === "not_connected" || (source.mode === "device_push" && source.displayStatus === "setting_up");
}

/**
 * The hours of the "Gecikme uyarısı" rule (§7.2). Each connection source has its own `lateAfterHours`: one value when
 * they agree (the default 36 h while there is no connection source), else the smallest and the largest.
 */
export function lateRuleHours(sources: readonly Pick<BusinessSourceView, "mode" | "lateAfterHours">[]): { min: number; max: number } {
  const hours = sources
    .filter((source) => sourceNeedsConnection(source))
    // A view without the value (an older server) reads as the default.
    .map((source) =>
      Number.isInteger(source.lateAfterHours) && source.lateAfterHours > 0 ? source.lateAfterHours : BUSINESS_SOURCE_LATE_AFTER_HOURS,
    );
  if (hours.length === 0) return { min: BUSINESS_SOURCE_LATE_AFTER_HOURS, max: BUSINESS_SOURCE_LATE_AFTER_HOURS };
  return { min: Math.min(...hours), max: Math.max(...hours) };
}

export interface SourcesSummary {
  /** Connections that are alive (connected, late or expiring), the internal source included. */
  alive: BusinessSourceView[];
  aliveByMode: Record<Extract<BusinessSourceMode, "server_pull" | "device_push" | "internal">, number>;
  late: BusinessSourceView[];
  error: BusinessSourceView[];
  /** Sources without a working connection: not connected, setting up or in error. */
  off: BusinessSourceView[];
  manual: BusinessSourceView[];
}

const ALIVE_STATUSES: readonly BusinessSourceDisplayStatus[] = ["connected", "late", "expiring"];

/** The four tiles of Kaynaklar ("Bağlı", "Gecikti", "Bağlı değil", "Elle girilen"). */
export function summarizeSources(sources: readonly BusinessSourceView[]): SourcesSummary {
  const summary: SourcesSummary = {
    alive: [],
    aliveByMode: { server_pull: 0, device_push: 0, internal: 0 },
    late: [],
    error: [],
    off: [],
    manual: [],
  };
  for (const source of sources) {
    if (source.mode === "manual") {
      summary.manual.push(source);
      continue;
    }
    if (ALIVE_STATUSES.includes(source.displayStatus)) {
      summary.alive.push(source);
      summary.aliveByMode[source.mode] += 1;
    } else {
      summary.off.push(source);
    }
    if (source.displayStatus === "late") summary.late.push(source);
    if (source.displayStatus === "error") summary.error.push(source);
  }
  return summary;
}

/**
 * What the "Bağlı değil" tile says (phase 1b polish): the sources without a working connection; that every
 * connection works; or, while no Adapty or Apple Ads source exists yet, that there is none (never "Bütün kaynaklar
 * bağlı" over nothing, Paperclip's own cost source included).
 */
export function sourcesOffTileNote(summary: Pick<SourcesSummary, "off" | "aliveByMode">): "list" | "allConnected" | "noSource" {
  if (summary.off.length > 0) return "list";
  return summary.aliveByMode.server_pull + summary.aliveByMode.device_push > 0 ? "allConnected" : "noSource";
}

export type DayCellState = "full" | "missing" | "none";
export interface DayCell {
  day: BusinessDay;
  state: DayCellState;
}

/**
 * One cell per day of the selected month so far (§7.2 coverage). Days after the last data day are missing; days
 * before the source's first data are "none" (the source did not exist yet); the rest are full.
 */
export function dayStripCells(
  coverage: BusinessSourceView["coverage"],
  month: BusinessMonth,
): DayCell[] {
  if (!coverage || !isBusinessMonth(month) || coverage.daysSoFar <= 0) return [];
  const first = businessMonthFirstDay(month);
  const missing = new Set(coverage.missingDays.filter((day) => isBusinessDay(day)));
  const leading = Math.max(0, coverage.daysSoFar - coverage.daysWithData - missing.size);
  return Array.from({ length: coverage.daysSoFar }, (_, index) => {
    const day = addDays(first, index);
    const state: DayCellState = missing.has(day) ? "missing" : index < leading ? "none" : "full";
    return { day, state };
  });
}

/** Consecutive runs of days ("26–27 Kas, 29 Kas" comes out as two runs). */
export function dayRuns(days: readonly BusinessDay[]): Array<{ from: BusinessDay; to: BusinessDay }> {
  const sorted = [...new Set(days.filter((day) => isBusinessDay(day)))].sort();
  const runs: Array<{ from: BusinessDay; to: BusinessDay }> = [];
  for (const day of sorted) {
    const last = runs[runs.length - 1];
    if (last && addDays(last.to, 1) === day) last.to = day;
    else runs.push({ from: day, to: day });
  }
  return runs;
}

// ---------------------------------------------------------------------------
// Key entry ("Anahtar girişi", §7.3)
// ---------------------------------------------------------------------------

export type KeyFlowStep = 1 | 2 | 3 | 4 | "done";

/**
 * Where the key flow opens: the steps text without a saved key; once a key is saved, "Dene" while it waits for a
 * passing test, or "Geçmişi doldur" when the server already holds one for the key's current version (`lastTestOkAt`,
 * cleared when a key is saved; D7: a key rotated on the vault page after its test needs a new "Dene"); the connected
 * view otherwise.
 */
export function initialKeyFlowStep(source: Pick<BusinessSourceView, "secret" | "displayStatus" | "lastTestOkAt">): KeyFlowStep {
  if (!source.secret?.configured || source.displayStatus === "not_connected") return 1;
  if (source.displayStatus === "setting_up") return keyTestHeld(source) ? 4 : 3;
  return "done";
}

/**
 * Whether the passing "Dene" the server keeps was made with the key's current vault version (D7, round 4's
 * tested-version rule): `false` once the key was rotated on the vault page after its test, which counts as untested;
 * `null` while the view does not say (no test held; an older server sends no flag at all, `undefined`, although the
 * type now requires it, decision 9), which keeps the held test.
 */
export function keyTestedVersionMatches(secret: BusinessSourceView["secret"] | null | undefined): boolean | null {
  const flag = secret?.testedVersionMatches;
  return typeof flag === "boolean" ? flag : null;
}

/** The server holds a passing "Dene" for the saved key's current version, on a source that is not activated yet. */
export function keyTestHeld(source: Pick<BusinessSourceView, "displayStatus" | "lastTestOkAt" | "secret">): boolean {
  return source.displayStatus === "setting_up" && Boolean(source.lastTestOkAt) && keyTestedVersionMatches(source.secret) !== false;
}

/** The held "Dene" passed on an earlier version of the key (rotated on the vault page since): it is run again. */
export function keyTestStale(source: Pick<BusinessSourceView, "displayStatus" | "lastTestOkAt" | "secret">): boolean {
  return source.displayStatus === "setting_up" && Boolean(source.lastTestOkAt) && keyTestedVersionMatches(source.secret) === false;
}

/**
 * The vault entry the key step saves (review 1a #4): only one the owner picked that is still listed and selectable.
 * Nothing is chosen by default (a new key is), so "Dene" never reads a secret the owner did not pick.
 */
export function keyStepSecretId(
  chosenSecretId: string | null,
  options: readonly Pick<BusinessSecretOption, "secretId" | "selectable">[],
): string | null {
  if (!chosenSecretId) return null;
  return options.some((option) => option.secretId === chosenSecretId && option.selectable) ? chosenSecretId : null;
}

/**
 * The months a "Geçmişi doldur" choice fills (§7.3 step 5), counted like the server's `backfillFromChoice`: from the
 * month of yesterday (`asOfDay`, the finance time zone), so the labels stay right on the 1st of a month (review 1a
 * #13). "Yalnız bu ay" is that one month; "Son 6 ay" and "Son 12 ay" reach five and eleven months further back.
 */
export function backfillChoiceRange(choice: BusinessBackfillChoice, asOfDay: BusinessDay): { from: BusinessMonth; to: BusinessMonth } {
  const to = businessMonthOfDay(asOfDay);
  const monthsBack = choice === "month" ? 0 : choice === "6m" ? 5 : 11;
  return { from: businessAddMonths(to, -monthsBack), to };
}

/** True while the history fill of a connected source still runs ("183 günün 41 günü tamam"). */
export function backfillRunning(source: Pick<BusinessSourceView, "backfill"> | null | undefined): boolean {
  const backfill = source?.backfill;
  return Boolean(backfill && backfill.totalDays > 0 && backfill.doneDays < backfill.totalDays);
}

/**
 * Whether the key page refreshes the card (every 15 s) for a running history fill: only while the module is on. While
 * it is off no pull runs, so the fill cannot move (decision 10); turning Finance on starts the refresh again.
 */
export function keyFlowRefreshes(access: AccessLike, source: Pick<BusinessSourceView, "backfill"> | null | undefined): boolean {
  return access?.enabled === true && backfillRunning(source);
}

/** Activation refusals whose cause is the designated key itself: gone or no longer active, unbound, or shared. */
const KEY_STEP_ACTIVATION_REFUSALS: readonly string[] = ["secret_missing", "binding_missing", "business_finance_secret_shared"];

/**
 * Where a refused "Bağla ve doldurmaya başla" sends the owner: back to "Dene" (3) when the server holds no passing test
 * of the key's current version (`source_not_tested`), back to the key step (2) when the designated key itself can no
 * longer be used (`secret_missing`, `binding_missing`, `business_finance_secret_shared`); null keeps "Geçmişi doldur".
 */
export function keyFlowStepAfterRefusal(code: string | null | undefined): 2 | 3 | null {
  if (code === "source_not_tested") return 3;
  return code && KEY_STEP_ACTIVATION_REFUSALS.includes(code) ? 2 : null;
}

// ---------------------------------------------------------------------------
// "Şu günden yeniden çek" (`POST /sources/:id/resend`, phase-0 decision of 2026-11-28)
// ---------------------------------------------------------------------------

/** Statuses whose stored connection is `connected` (late and expiring included) or `error`. */
const RESEND_STATUSES: readonly BusinessSourceDisplayStatus[] = ["connected", "late", "expiring", "error"];

/**
 * Whether a source offers "Şu günden yeniden çek": a server-pull or device source that is connected (late and expiring
 * included) or in error. A source without a key or a device key yet has nothing to read again.
 */
export function sourceCanResend(source: Pick<BusinessSourceView, "mode" | "displayStatus">): boolean {
  return sourceNeedsConnection(source) && RESEND_STATUSES.includes(source.displayStatus);
}

/**
 * The dialog's first day: the first day of the current finance month. On the 1st, yesterday belongs to the month that
 * just ended, and that month's first day is used, so the default never lies after yesterday.
 */
export function resendDefaultFrom(asOfDay: BusinessDay): BusinessDay {
  return businessMonthFirstDay(businessMonthOfDay(asOfDay));
}

/**
 * The days a re-read may start on, from the shared rule the server checks too (`businessResendRange`: at the latest
 * yesterday, at the earliest 88 days back for a device, Apple's report history, or 400 days for a server pull), and
 * how many days that allows, for the dialog's words.
 */
export function resendRange(mode: BusinessSourceMode, asOfDay: BusinessDay): { min: BusinessDay; max: BusinessDay; days: number } {
  const range = businessResendRange(mode, asOfDay);
  return { ...range, days: dayDiff(range.max, range.min) + 1 };
}

/**
 * A re-read that waits or runs (`source.resend`): the asked day, the days read again so far and the days up to
 * yesterday. A server pull moves `doneDays` pull by pull; a device moves it chunk by chunk as each accepted chunk
 * covers the asked day (doc §6.6.8), so a device re-read can stop part way until the device's next send.
 */
export function sourceResendProgress(source: Pick<BusinessSourceView, "resend">): BusinessSourceView["resend"] {
  const resend = source.resend;
  return resend && isBusinessDay(resend.from) ? resend : null;
}

/** The card shows the re-read as "{total} günün {done} günü tamam" with a bar once some days are read again. */
export function resendShowsProgress(resend: BusinessSourceView["resend"]): boolean {
  return Boolean(resend && resend.doneDays > 0 && resend.totalDays > 0);
}

/**
 * True while a server pull still reads days again (the page refreshes the card meanwhile). A device re-read moves
 * only while the device sends (its morning run), so nothing is polled for it; the page reads it again on focus.
 */
export function resendRunning(source: Pick<BusinessSourceView, "mode" | "resend">): boolean {
  const resend = sourceResendProgress(source);
  return source.mode === "server_pull" && Boolean(resend && resend.doneDays < resend.totalDays);
}

/**
 * Whether Kaynaklar refreshes its cards (every 15 s) for a server pull's re-read: only while the module is on. While it
 * is off no pull runs, so the re-read cannot move (the rule of decision 10 for the key page's history fill).
 */
export function sourcesPageRefreshes(
  access: AccessLike,
  sources: readonly Pick<BusinessSourceView, "mode" | "resend">[] | null | undefined,
): boolean {
  return access?.enabled === true && Boolean(sources?.some(resendRunning));
}

export type ResendFromProblem = "empty" | "invalid" | "future" | "tooOld";

/** Why a typed first day cannot be sent, or null when it can. */
export function resendFromProblem(value: string, range: { min: BusinessDay; max: BusinessDay }): ResendFromProblem | null {
  if (!value) return "empty";
  if (!isBusinessDay(value)) return "invalid";
  if (value > range.max) return "future";
  if (value < range.min) return "tooOld";
  return null;
}

// ---------------------------------------------------------------------------
// Device setup ("Cihazda kurulum", §7.4)
// ---------------------------------------------------------------------------

export interface DeviceStepRow {
  key: BusinessDeviceSetupStep;
  state: BusinessDeviceStepState;
  at: string | null;
  /** Done earlier on this device (`note: "reused"`, §9.12: steps 3–5 when the kit reused its key and ids). */
  reused: boolean;
}

/** Setups that ended without a connection and leave the device choice open again. */
const CLOSED_FOR_NEW_SETUP: readonly BusinessDeviceSetupView["status"][] = ["cancelled", "expired", "superseded"];

export function deviceSetupIsOpen(setup: Pick<BusinessDeviceSetupView, "status"> | null | undefined): boolean {
  return Boolean(setup && isBusinessDeviceSetupOpen(setup.status));
}

/**
 * A disconnect ended the device's connection: the source reads "Bağlı değil" while its last setup had connected (the
 * disconnect revoked the device key and leaves a finished setup as it was, doc §7.5), or had activated its key and
 * was waiting for the first send (the disconnect closes that open setup as `cancelled`; its last check passed). A new
 * setup starts from step 1.
 */
export function deviceSetupDisconnected(
  sourceStatus: BusinessSourceDisplayStatus | null | undefined,
  setup: (Pick<BusinessDeviceSetupView, "status"> & { check?: BusinessDeviceSetupView["check"] }) | null | undefined,
): boolean {
  if (sourceStatus !== "not_connected" || !setup) return false;
  return setup.status === "connected" || (setup.status === "cancelled" && setup.check?.passed === true);
}

/**
 * Review 1a #12: a setup that is over (cancelled, expired or replaced) whose device key still works: the device keeps
 * sending with it until "Bağlantıyı kes" (closing a setup never revokes a key it activated). The page says so instead
 * of only "Kurulum iptal edildi".
 */
export function deviceSetupKeepsSending(
  sourceStatus: BusinessSourceDisplayStatus | null | undefined,
  setup: Pick<BusinessDeviceSetupView, "status" | "deviceKey"> | null | undefined,
): boolean {
  if (!setup || sourceStatus === "not_connected") return false;
  return CLOSED_FOR_NEW_SETUP.includes(setup.status) && setup.deviceKey?.state === "active";
}

/**
 * Remind the owner to remove the API user at the provider (doc §7.5): the source is not connected and its last setup
 * reported a provider key (so a user may have been opened with it) and is no longer open. The provider key stays valid
 * there until that user is removed.
 */
export function deviceProviderReminder(
  sourceStatus: BusinessSourceDisplayStatus | null | undefined,
  setup: Pick<BusinessDeviceSetupView, "status" | "providerKey"> | null | undefined,
): boolean {
  return sourceStatus === "not_connected" && Boolean(setup?.providerKey) && !deviceSetupIsOpen(setup);
}

/**
 * The device choice (step 1) is open: no setup yet, the owner restarts, the last setup ended without connecting, or a
 * disconnect ended its connection (`sourceStatus`, see `deviceSetupDisconnected`).
 */
export function deviceShowsChooser(
  setup: Pick<BusinessDeviceSetupView, "status"> | null | undefined,
  choosing: boolean,
  sourceStatus?: BusinessSourceDisplayStatus | null,
): boolean {
  if (choosing || !setup) return true;
  return CLOSED_FOR_NEW_SETUP.includes(setup.status) || deviceSetupDisconnected(sourceStatus, setup);
}

/**
 * The seven steps as the server reports them (`setup.steps`), or, while the device is being chosen, step 1 current and
 * the rest waiting. Progress is driven by the device, never by a "next" button.
 */
export function deviceStepRows(
  setup: Pick<BusinessDeviceSetupView, "status" | "steps"> | null | undefined,
  choosing: boolean,
  sourceStatus?: BusinessSourceDisplayStatus | null,
): DeviceStepRow[] {
  if (deviceShowsChooser(setup, choosing, sourceStatus) || !setup) {
    return BUSINESS_DEVICE_SETUP_STEPS.map((key, index) => ({
      key,
      state: index === 0 ? "current" : "waiting",
      at: null,
      reused: false,
    }));
  }
  const byKey = new Map(setup.steps.map((step) => [step.key, step] as const));
  return BUSINESS_DEVICE_SETUP_STEPS.map((key) => {
    const step = byKey.get(key);
    const state = step?.state ?? "waiting";
    return { key, state, at: step?.at ?? null, reused: state === "done" && step?.note === "reused" };
  });
}

/** The kit-drift warning (phase-0 item 3): the kit the device reported differs from the one Ayarlar expects. */
export function deviceKitDrift(
  setup: Pick<BusinessDeviceSetupView, "kitDrift"> | null | undefined,
): NonNullable<BusinessDeviceSetupView["kitDrift"]> | null {
  const drift = setup?.kitDrift ?? null;
  return drift && drift.matches === false ? drift : null;
}

/** A step's body is shown while it is the current one or blocked; finished steps fold into their summary. */
export function deviceStepOpen(state: BusinessDeviceStepState): boolean {
  return state === "current" || state === "blocked";
}

// ---------------------------------------------------------------------------
// The device's last check and "Tekrar kontrol et" (server decisions on the kit, 2026-11-28, item 12(a))
// ---------------------------------------------------------------------------

/**
 * The device's last signed check (§9.5) as the screens read it: passed or not, its code, when (null when the view does
 * not say), and the state of the device key after it. `read_failed` on an activated key leaves the key active and the
 * source sending; `scope_too_broad` and `account_count` put the key back to pending and stop the source (D2: it reads
 * "Hata" with the check's code; an older server showed it as `setting_up`).
 */
export interface DeviceLastCheck {
  passed: boolean;
  code: string | null;
  at: string | null;
  keyState: BusinessSourceKeyState | null;
}

/** Check codes that stop a source whose key was active (the key goes back to pending). */
const DEVICE_CHECK_STOP_CODES: readonly string[] = ["scope_too_broad", "account_count"];

export type DeviceCheckNotice =
  /** Failed on an activated key that stayed active (`read_failed`): recorded and shown, the source keeps sending. */
  | { kind: "kept"; code: string | null; at: string | null }
  /** Failed, and the key waits for a passing check: nothing is sent until then (`code` says why). */
  | { kind: "failed"; code: string | null; at: string | null };

/** What the last check means for the source; null when it passed or there is none. */
export function deviceCheckNotice(check: DeviceLastCheck | null | undefined): DeviceCheckNotice | null {
  if (!check || check.passed) return null;
  const stops = check.keyState !== "active" || check.code === null || DEVICE_CHECK_STOP_CODES.includes(check.code);
  return { kind: stops ? "failed" : "kept", code: check.code, at: check.at };
}

type LastCheckFields = { passed?: unknown; code?: unknown; at?: unknown; keyState?: unknown };

function isKeyState(value: unknown): value is BusinessSourceKeyState {
  return typeof value === "string" && (BUSINESS_SOURCE_KEY_STATES as readonly string[]).includes(value);
}

/** A device check code (§9.5): the codes a failed check leaves on the source. */
function isDeviceCheckCode(code: string | null | undefined): code is (typeof BUSINESS_DEVICE_CHECK_CODES)[number] {
  return typeof code === "string" && (BUSINESS_DEVICE_CHECK_CODES as readonly string[]).includes(code);
}

/**
 * A device source's last check on its card. D8: the card's device block carries the last check of the setup that
 * holds the key (`device.lastCheck`: time, result and a failed check's code; always sent, null before that setup's
 * first check, decision 9). Without one it falls back to the
 * source's code: the server keeps a failed check's code on the source (`statusCode`: `read_failed` on a connected
 * source whose key stays active; `scope_too_broad`, `account_count` or a later `read_failed` on one a failed re-check
 * stopped) and a passing check clears it; that fallback knows only a failed check, with no time. The device key's
 * state is on the card. Null: no check known.
 */
export function sourceLastCheck(source: Pick<BusinessSourceView, "mode" | "device" | "statusCode">): DeviceLastCheck | null {
  if (source.mode !== "device_push" || !source.device) return null;
  const keyState = source.device.keyState ?? null;
  const stored = isDeviceCheckCode(source.statusCode) ? source.statusCode : null;
  const last: LastCheckFields | null | undefined = source.device.lastCheck;
  if (last && typeof last.at === "string" && typeof last.passed === "boolean") {
    const code = typeof last.code === "string" ? last.code : stored;
    return { passed: last.passed, code: last.passed ? null : code, at: last.at, keyState };
  }
  return stored ? { passed: false, code: stored, at: null, keyState } : null;
}

/** The setup's last check (`setup.check`) with the state of the device key: the check's own when it names one. */
export function setupLastCheck(setup: Pick<BusinessDeviceSetupView, "check" | "deviceKey"> | null | undefined): DeviceLastCheck | null {
  const check: LastCheckFields | null | undefined = setup?.check;
  if (!setup || !check || typeof check.passed !== "boolean" || typeof check.at !== "string") return null;
  return {
    passed: check.passed,
    code: typeof check.code === "string" ? check.code : null,
    at: check.at,
    keyState: isKeyState(check.keyState) ? check.keyState : setup.deviceKey?.state ?? null,
  };
}

/**
 * What a card shows of its device's last check, to tell when it changed: its time when the card carries one (D8: a
 * pass on a healthy source then changes it too), its result, code and the key's state.
 */
export function sourceCheckSignature(source: Pick<BusinessSourceView, "mode" | "device" | "statusCode">): string {
  const check = sourceLastCheck(source);
  return check ? `${check.at ?? ""}|${check.passed ? "passed" : "failed"}|${check.code ?? ""}|${check.keyState ?? ""}` : "";
}

/**
 * D2: a failed check stopped the device key (it waits, `pending`, for a passing check): nothing is sent until then.
 * The same whether the server shows the source as "Kuruluyor" or "Hata".
 */
export function sourceCheckBlocked(source: Pick<BusinessSourceView, "mode" | "displayStatus" | "device" | "statusCode">): boolean {
  if (source.mode !== "device_push" || source.device?.keyState !== "pending") return false;
  if (source.displayStatus !== "setting_up" && source.displayStatus !== "error") return false;
  return deviceCheckNotice(sourceLastCheck(source))?.kind === "failed";
}

/**
 * "Tekrar kontrol et" on a card: a device source whose key works (connected, late, expiring, or in error with an
 * active key), or one whose failed check stopped its key (D2; "Kuruluyor" or "Hata"). Owner only (the page decides
 * who sees it). During a re-setup the card links to the setup page instead (decision 2, `sourceRecheckOffer`).
 */
export function sourceCanRecheck(source: Pick<BusinessSourceView, "mode" | "displayStatus" | "device" | "statusCode">): boolean {
  if (source.mode !== "device_push") return false;
  if (source.device?.keyState === "active" && RESEND_STATUSES.includes(source.displayStatus)) return true;
  return sourceCheckBlocked(source);
}

type StoppedSourceFields = Pick<BusinessSourceView, "mode" | "displayStatus" | "device" | "statusCode" | "lastSuccessAt">;

/**
 * A failed check stopped a key that had been activated: it reads "Gönderim durdu" (D2: the server shows it as Hata; an
 * older server kept it "Kuruluyor", known by its earlier data). Before its first data, the same failed check is a
 * setup's own first check ("Kontrol geçmedi").
 */
export function sourceKeyStopped(source: StoppedSourceFields): boolean {
  return sourceCheckBlocked(source) && (source.displayStatus === "error" || Boolean(source.lastSuccessAt));
}

/** The source holds a key of an earlier setup: one that sends, or one a failed re-check stopped. */
function sourceHasEarlierKey(source: StoppedSourceFields): boolean {
  return (source.mode === "device_push" && source.device?.keyState === "active") || sourceKeyStopped(source);
}

/**
 * Decision 2 (round 6): the card reads the source's open setup (`GET /sources/:id/setup` returns it) before it offers
 * "Tekrar kontrol et" when that setup runs beside a key of an earlier setup: it may be a re-setup that has not activated
 * its own key yet.
 */
export function sourceRecheckNeedsOpenSetup(source: StoppedSourceFields & Pick<BusinessSourceView, "openSetupId">): boolean {
  return sourceCanRecheck(source) && Boolean(source.openSetupId) && sourceHasEarlierKey(source);
}

/**
 * Decision 2: a re-setup runs: the source's open setup has not activated its key yet (`task_queued`, `keys_reported`,
 * `provider_done`, `check_failed`) while a key of an earlier setup sends or was stopped. Once the new setup reported its
 * keys the server checks the new key, not the connection that still sends, so the card offers no "Tekrar kontrol et":
 * it says a re-setup runs and links to the setup page, where the new key is checked.
 */
export function sourceResetupRunning(
  source: StoppedSourceFields,
  setup: Pick<BusinessDeviceSetupView, "status"> | null | undefined,
): boolean {
  return sourceHasEarlierKey(source) && deviceSetupIsOpen(setup) && !deviceSetupActivated(setup);
}

/**
 * What a card offers for "Tekrar kontrol et": the button, the re-setup note with a link to the setup page (decision 2),
 * nothing yet while the open setup is read (`openSetup` undefined: being read, or the read failed), or nothing.
 * `openSetup` is the setup `GET /sources/:id/setup` returned; it is read only when `sourceRecheckNeedsOpenSetup`.
 */
export function sourceRecheckOffer(
  source: StoppedSourceFields & Pick<BusinessSourceView, "openSetupId">,
  openSetup: Pick<BusinessDeviceSetupView, "status"> | null | undefined,
): "recheck" | "resetup" | "wait" | "none" {
  if (!sourceCanRecheck(source)) return "none";
  if (!sourceRecheckNeedsOpenSetup(source)) return "recheck";
  if (openSetup === undefined) return "wait";
  return sourceResetupRunning(source, openSetup) ? "resetup" : "recheck";
}

/**
 * Review 1a #6: the setup page shows the setup the server returns (`GET /sources/:id/setup`: the open setup, else the
 * one holding the live key). While a new setup is open and has not activated its key, the source's active key (an
 * earlier setup's) keeps sending until the new key passes its check: the page says the connection still works.
 */
export function deviceLiveConnectionDuringSetup(
  source: Pick<BusinessSourceView, "mode" | "displayStatus" | "device">,
  setup: Pick<BusinessDeviceSetupView, "status"> | null | undefined,
): boolean {
  if (source.mode !== "device_push" || source.device?.keyState !== "active") return false;
  if (!RESEND_STATUSES.includes(source.displayStatus)) return false;
  return deviceSetupIsOpen(setup) && !deviceSetupActivated(setup);
}

/**
 * Review 1a #10: the source's own error for the device page (a refused batch, an expired credential or a revoked key
 * while the setup reads connected or waits for its first send). A device check code is told by the check's own notes.
 */
export function deviceSourceError(
  source: Pick<BusinessSourceView, "displayStatus" | "statusCode" | "message">,
): { code: string | null; message: string | null } | null {
  if (source.displayStatus !== "error" || isDeviceCheckCode(source.statusCode)) return null;
  return { code: source.statusCode, message: source.message };
}

export type DeviceCheckRuleState = "passed" | "failed" | "not_checked";

/**
 * Review 1a #11: what each rule of a device check showed. The server evaluates read → account count → roles and keeps
 * only the first failing code, so a rule reads passed only when it was evaluated and passed; the rules after the
 * failing one were not checked. A failure whose rule is unknown leaves the later rules not checked.
 */
export function deviceCheckRuleStates(
  check: Pick<NonNullable<BusinessDeviceSetupView["check"]>, "passed" | "code" | "readOk">,
): { read: DeviceCheckRuleState; accounts: DeviceCheckRuleState; roles: DeviceCheckRuleState } {
  if (check.passed) return { read: "passed", accounts: "passed", roles: "passed" };
  // The index of the failing rule in the server's order (read 0, accounts 1, roles 2); -1 when the code names none.
  const failing =
    !check.readOk || check.code === "read_failed" ? 0 : check.code === "account_count" ? 1 : check.code === "scope_too_broad" ? 2 : -1;
  const state = (index: number): DeviceCheckRuleState => {
    if (failing === -1) return index === 0 ? "passed" : "not_checked";
    return index < failing ? "passed" : index === failing ? "failed" : "not_checked";
  };
  return { read: state(0), accounts: state(1), roles: state(2) };
}

/** The setup's latest re-check task (D8: the setup view names it), linked from the setup page; null before the first. */
export function setupRecheckTask(
  setup: Pick<BusinessDeviceSetupView, "recheckTask"> | null | undefined,
): NonNullable<BusinessDeviceSetupView["recheckTask"]> | null {
  const task = setup?.recheckTask ?? null;
  return task && task.identifier ? task : null;
}

/** The setup activated its key: waiting for the first send (`active`) or sending (`connected`). */
export function deviceSetupActivated(setup: Pick<BusinessDeviceSetupView, "status"> | null | undefined): boolean {
  return setup?.status === "active" || setup?.status === "connected";
}

/** A re-check asked on this page: for which setup, when (the browser's clock) and the time of the check shown then. */
export interface DeviceRecheckAsk {
  setupId: string;
  askedAt: number;
  previousCheckAt: string | null;
}

/** The re-check asked for this setup; one asked for another setup (before a restart) does not carry over. */
export function deviceRecheckAskFor(
  setup: Pick<BusinessDeviceSetupView, "id"> | null | undefined,
  ask: DeviceRecheckAsk | null | undefined,
): DeviceRecheckAsk | null {
  return setup && ask && ask.setupId === setup.id ? ask : null;
}

/** How long the page keeps refreshing after "Tekrar kontrol et" while the re-check task's run has not shown up. */
export const DEVICE_RECHECK_BRIDGE_MS = 120_000;

/** A check other than the one shown when the owner asked has arrived (no clock comparison across machines). */
export function deviceRecheckAnswered(check: DeviceLastCheck | null, ask: DeviceRecheckAsk | null | undefined): boolean {
  return Boolean(ask && check && check.at !== ask.previousCheckAt);
}

/**
 * Whether the device page refreshes (every 10 s, only while it is open): the setup is open; or it is connected and
 * its re-check task is in line, running or waiting; or a re-check was asked moments ago and neither its run nor its
 * result has shown up yet.
 */
export function deviceSetupRefreshes(
  setup: Pick<BusinessDeviceSetupView, "id" | "status" | "run" | "check" | "deviceKey"> | null | undefined,
  ask: DeviceRecheckAsk | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!setup) return false;
  if (deviceSetupIsOpen(setup)) return true;
  if (setup.status !== "connected") return false;
  const run = setup.run?.state;
  if (run === "queued" || run === "running" || run === "waiting") return true;
  const own = deviceRecheckAskFor(setup, ask);
  return own !== null && !deviceRecheckAnswered(setupLastCheck(setup), own) && now - own.askedAt < DEVICE_RECHECK_BRIDGE_MS;
}
