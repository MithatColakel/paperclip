import { describe, expect, it } from "vitest";
import {
  BUSINESS_DEVICE_AVAILABILITY,
  BUSINESS_DEVICE_CANDIDATE_BLOCKED_REASONS,
  BUSINESS_DEVICE_KIT_FAILURE_CODES,
  BUSINESS_FINANCE_ERROR_CODES,
  BUSINESS_FINANCE_TABS,
  BUSINESS_SECRET_OPTION_BLOCKED_REASONS,
  BUSINESS_SOURCE_DISPLAY_STATUSES,
  BUSINESS_SOURCE_ERROR_CODES,
  BUSINESS_SOURCE_SERVICE_KEYS,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { financeErrorReason, financeErrorText, keyRefusalText, sourceCodeText } from "./finance-errors";
import { buildFinanceFormat } from "./finance-format";
import {
  DEVICE_RECHECK_BRIDGE_MS,
  agentCostsLabelOn,
  backfillChoiceRange,
  dayRuns,
  dayStripCells,
  deviceCheckNotice,
  deviceCheckRuleStates,
  deviceKitDrift,
  deviceLiveConnectionDuringSetup,
  deviceProviderReminder,
  deviceRecheckAnswered,
  deviceRecheckAskFor,
  deviceSetupActivated,
  deviceSetupDisconnected,
  deviceSetupKeepsSending,
  deviceSetupRefreshes,
  deviceShowsChooser,
  deviceSourceError,
  deviceStepRows,
  financeGate,
  financeHomePath,
  financeMenuTarget,
  financeMonthOptions,
  financeOffForOwner,
  financeSetupTarget,
  FINANCE_SETUP_PAGE,
  FINANCE_TAB_PAGES,
  sourcesOffTileNote,
  financeTabPath,
  financeVisibleTabs,
  initialKeyFlowStep,
  keyFlowRefreshes,
  keyFlowStepAfterRefusal,
  keyStepSecretId,
  keyTestHeld,
  keyTestStale,
  lateRuleHours,
  resendDefaultFrom,
  resendFromProblem,
  resendRange,
  resendRunning,
  resendShowsProgress,
  setupLastCheck,
  setupRecheckTask,
  sourceCanDisconnect,
  sourceCanRecheck,
  sourceCanResend,
  sourceCheckBlocked,
  sourceCheckSignature,
  sourceFlowPath,
  financeAddSourceParam,
  financeAddSourcePath,
  sourceKeyStopped,
  sourceLastCheck,
  sourceRecheckNeedsOpenSetup,
  sourceRecheckOffer,
  sourceResendProgress,
  sourceResetupRunning,
  sourcesPageRefreshes,
  summarizeSources,
} from "./finance-model";
import { checkView, deviceView, financeAccess, sampleDays, setupView, sourceView } from "./finance-test-fixtures";

/** Pages of a later build (phase 1b adds Genel bakış and Bütçe). */
const LATER_PAGES = { overview: "/finance/overview", budget: "/finance/budget", sources: "/finance/sources" } as const;
/**
 * The pages of the phase-1a build (Kaynaklar only). The rules below are checked against this explicit map, so a later
 * phase that registers its tab in `FINANCE_TAB_PAGES` does not change what they prove; the registry itself is checked
 * where a tab is registered (Bütçe: "a marketing decider lands on Bütçe" below).
 */
const PHASE_1A_PAGES = { sources: "/finance/sources" } as const;

const tr = i18n.getFixedT("tr", "fork") as unknown as (key: string, options?: Record<string, unknown>) => string;
const en = i18n.getFixedT("en", "fork") as unknown as (key: string, options?: Record<string, unknown>) => string;

describe("finance tabs and where a person lands", () => {
  it("shows only the tabs the server allows that have a page in this build", () => {
    expect(financeVisibleTabs(financeAccess(), PHASE_1A_PAGES)).toEqual(["sources"]);
    expect(financeVisibleTabs(financeAccess(), LATER_PAGES)).toEqual(["overview", "budget", "sources"]);
    // A marketing decider sees Bütçe once it exists, nothing before.
    const decider = financeAccess({ role: "marketing_decider", tabs: ["budget"] });
    expect(financeVisibleTabs(decider, PHASE_1A_PAGES)).toEqual([]);
    expect(financeVisibleTabs(decider, LATER_PAGES)).toEqual(["budget"]);
    expect(financeVisibleTabs(null)).toEqual([]);
    expect(financeVisibleTabs({ tabs: undefined } as never)).toEqual([]);
  });

  it("hides the tabs of a later phase until its feature ships", () => {
    // Phases 2 and 3 have shipped (BUSINESS_FINANCE_FEATURES, decision 1 of the phase-3 integration), but a feature
    // switched off still hides its tab: here Nakit while `cash` is off. Month close and beyond-60-days have no tab of
    // their own; their pages open from Genel bakış, Kaynaklar and Getiri (§11.1).
    const phase3Off = { ...financeAccess().features, monthClose: false, cash: false, longTerm: false };
    const access = financeAccess({ tabs: ["returns", "cash", "sources"], features: phase3Off });
    const pages = { returns: "/finance/returns", cash: "/finance/cash", sources: "/finance/sources" };
    expect(financeVisibleTabs(access, pages)).toEqual(["returns", "sources"]);
    const shipped = financeAccess({ tabs: ["returns", "cash", "sources"], features: { ...phase3Off, cash: true } });
    expect(financeVisibleTabs(shipped, pages)).toEqual(["returns", "cash", "sources"]);
    // A phase switched off hides its tab even when the server lists it.
    const returnsOff = financeAccess({ tabs: ["returns", "cash", "sources"], features: { ...phase3Off, returns: false } });
    expect(financeVisibleTabs(returnsOff, pages)).toEqual(["sources"]);
    // This build registers Getiri and, since phase 3, Nakit; Nakit's tab still waits for the cash feature.
    expect(financeVisibleTabs(access)).toEqual(["returns", "sources"]);
    expect(financeTabPath("cash")).toBe("/finance/cash");
    expect(financeVisibleTabs(shipped)).toEqual(["returns", "cash", "sources"]);
  });

  it("opens a page, sends to the first allowed tab, or explains why there is nothing", () => {
    expect(financeGate(financeAccess(), "sources")).toEqual({ kind: "open" });
    expect(financeGate(financeAccess(), "overview", PHASE_1A_PAGES)).toEqual({ kind: "redirect", to: "/finance/sources" });
    expect(financeGate(financeAccess(), null, PHASE_1A_PAGES)).toEqual({ kind: "redirect", to: "/finance/sources" });
    expect(financeGate(financeAccess(), null, LATER_PAGES)).toEqual({ kind: "redirect", to: "/finance/overview" });
    // Owners work while the module is off (Kurulum); everyone else does not.
    expect(financeGate(financeAccess({ enabled: false }), "sources")).toEqual({ kind: "open" });
    expect(financeGate(financeAccess({ enabled: false, role: "marketing_decider", tabs: ["budget"] }), null)).toEqual({ kind: "off" });
    expect(financeGate(financeAccess({ role: "marketing_decider", tabs: ["budget"] }), "sources", PHASE_1A_PAGES)).toEqual({ kind: "noPage" });
    expect(financeGate(financeAccess({ role: "none", tabs: [] }), "sources")).toEqual({ kind: "noAccess" });
    expect(financeGate(financeAccess({ role: "agent_reader", tabs: [] }), null)).toEqual({ kind: "noAccess" });
    expect(financeHomePath(financeAccess({ role: "marketing_decider", tabs: ["budget"] }), LATER_PAGES)).toBe("/finance/budget");
  });
});

describe("the menu entries (doc §11.2)", () => {
  it("shows the Finans row only when the module is on, to owners and marketing deciders with a page", () => {
    expect(financeMenuTarget(financeAccess(), PHASE_1A_PAGES)).toBe("/finance/sources");
    expect(financeMenuTarget(financeAccess(), LATER_PAGES)).toBe("/finance/overview");
    expect(financeMenuTarget(financeAccess({ enabled: false }))).toBeNull();
    expect(financeMenuTarget(financeAccess({ role: "marketing_decider", tabs: ["budget"] }), PHASE_1A_PAGES)).toBeNull();
    expect(financeMenuTarget(financeAccess({ role: "marketing_decider", tabs: ["budget"] }), LATER_PAGES)).toBe("/finance/budget");
    expect(financeMenuTarget(financeAccess({ role: "none", tabs: [] }))).toBeNull();
    expect(financeMenuTarget(financeAccess({ role: "agent_reader", tabs: ["budget"] }), LATER_PAGES)).toBeNull();
    // Unknown access: nothing appears and then disappears.
    expect(financeMenuTarget(null)).toBeNull();
  });

  it("offers Finans'ı kur to owners while the module is off", () => {
    // Phase 1b: Kurulum exists, so "Finans'ı kur" opens it whatever tabs the build has (in 1a: the first page).
    expect(financeSetupTarget(financeAccess({ enabled: false }), PHASE_1A_PAGES)).toBe("/finance/setup");
    expect(financeSetupTarget(financeAccess({ enabled: false }))).toBe(FINANCE_SETUP_PAGE);
    expect(FINANCE_SETUP_PAGE).toBe("/finance/setup");
    expect(financeSetupTarget(financeAccess())).toBeNull();
    expect(financeSetupTarget(financeAccess({ enabled: false, role: "marketing_decider", tabs: ["budget"] }))).toBeNull();
    expect(financeSetupTarget(null)).toBeNull();
  });

  it("renames the costs row only while the module is on", () => {
    expect(agentCostsLabelOn(financeAccess())).toBe(true);
    expect(agentCostsLabelOn(financeAccess({ enabled: false }))).toBe(false);
    expect(agentCostsLabelOn(financeAccess({ role: "none", tabs: [] }))).toBe(true);
    expect(agentCostsLabelOn(null)).toBe(false);
  });
});

describe("sources", () => {
  const pull = { id: "s-pull", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" } as const;
  const push = { id: "s-push", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" } as const;

  it("links each source to its flow and offers a disconnect while a key exists", () => {
    expect(sourceFlowPath(sourceView(pull))).toBe("/finance/sources/s-pull/connect");
    expect(sourceFlowPath(sourceView(push))).toBe("/finance/sources/s-push/device-setup");
    // Fork (finance, owner request 2026-11-30): Kaynaklar with "Kaynak ekle" open on a service.
    expect(financeAddSourcePath("appsflyer")).toBe("/finance/sources?add=appsflyer");
    expect(financeAddSourceParam("apple_ads")).toBe("apple_ads");
    for (const value of [null, undefined, "", "meta_ads", "manual_expenses", "APPSFLYER", "appsflyer "]) expect(financeAddSourceParam(value)).toBeNull();
    expect(sourceFlowPath(sourceView({ id: "m", name: "M", service: "manual_income", mode: "manual" }))).toBeNull();
    expect(sourceCanDisconnect(sourceView(pull))).toBe(true);
    expect(sourceCanDisconnect(sourceView(pull, { displayStatus: "not_connected" }))).toBe(false);
    expect(sourceCanDisconnect(sourceView({ id: "c", name: "C", service: "paperclip_costs", mode: "internal" }))).toBe(false);
  });

  it("counts the four tiles; a late source is still connected", () => {
    const summary = summarizeSources([
      sourceView(pull),
      sourceView(push, { displayStatus: "late" }),
      sourceView({ ...pull, id: "s-b" }, { displayStatus: "setting_up" }),
      sourceView({ ...push, id: "s-e" }, { displayStatus: "error" }),
      sourceView({ id: "costs", name: "Yapay zekâ", service: "paperclip_costs", mode: "internal" }),
      sourceView({ id: "inc", name: "Gelir", service: "manual_income", mode: "manual" }),
    ]);
    expect(summary.alive.map((source) => source.id)).toEqual(["s-pull", "s-push", "costs"]);
    expect(summary.aliveByMode).toEqual({ server_pull: 1, device_push: 1, internal: 1 });
    expect(summary.late.map((source) => source.id)).toEqual(["s-push"]);
    expect(summary.error.map((source) => source.id)).toEqual(["s-e"]);
    expect(summary.off.map((source) => source.id)).toEqual(["s-b", "s-e"]);
    expect(summary.manual.map((source) => source.id)).toEqual(["inc"]);
  });

  it("says there is no source yet on the Bağlı değil tile, never that every source is connected (1b polish)", () => {
    const costs = sourceView({ id: "costs", name: "Yapay zekâ", service: "paperclip_costs", mode: "internal" });
    const income = sourceView({ id: "inc", name: "Gelir", service: "manual_income", mode: "manual" });
    expect(sourcesOffTileNote(summarizeSources([]))).toBe("noSource");
    // Paperclip's own cost source and the manual ones are no connection the owner made.
    expect(sourcesOffTileNote(summarizeSources([costs, income]))).toBe("noSource");
    expect(sourcesOffTileNote(summarizeSources([costs, sourceView(pull)]))).toBe("allConnected");
    expect(sourcesOffTileNote(summarizeSources([sourceView(push, { displayStatus: "late" })]))).toBe("allConnected");
    expect(sourcesOffTileNote(summarizeSources([sourceView(pull), sourceView(push, { displayStatus: "not_connected" })]))).toBe("list");
  });

  it("registers Ayarlar for owners only (1b); a marketing decider is sent to Bütçe", () => {
    expect(FINANCE_TAB_PAGES.settings).toBe("/finance/settings");
    expect(financeGate(financeAccess(), "settings")).toEqual({ kind: "open" });
    expect(financeGate(financeAccess({ enabled: false }), "settings")).toEqual({ kind: "open" });
    expect(financeGate(financeAccess({ role: "marketing_decider", tabs: ["budget"] }), "settings")).toEqual({
      kind: "redirect",
      to: "/finance/budget",
    });
  });

  it("marks each day of the month: full, missing after the last data day, none before the first data", () => {
    const cells = dayStripCells({ daysSoFar: 27, daysWithData: 22, missingDays: ["2026-11-26", "2026-11-27"] }, "2026-11");
    expect(cells).toHaveLength(27);
    expect(cells.slice(0, 3).map((cell) => cell.state)).toEqual(["none", "none", "none"]);
    expect(cells[3]).toEqual({ day: "2026-11-04", state: "full" });
    expect(cells.slice(-2).map((cell) => cell.state)).toEqual(["missing", "missing"]);
    expect(dayStripCells(null, "2026-11")).toEqual([]);
    expect(dayRuns(["2026-11-27", "2026-11-26", "2026-11-03"])).toEqual([
      { from: "2026-11-03", to: "2026-11-03" },
      { from: "2026-11-26", to: "2026-11-27" },
    ]);
  });

  it("opens the key flow on the steps, on Dene, on Geçmişi doldur after a held test, or on the connected view", () => {
    expect(initialKeyFlowStep(sourceView(pull, { displayStatus: "not_connected" }))).toBe(1);
    // The server always sends the flag (decision 9): null without a stored pass.
    const saved = { configured: true, origin: "created" as const, latestVersion: 1, lastRotatedAt: null, testedVersionMatches: null };
    expect(initialKeyFlowStep(sourceView(pull, { displayStatus: "setting_up", secret: saved }))).toBe(3);
    const tested = sourceView(pull, {
      displayStatus: "setting_up",
      secret: { ...saved, testedVersionMatches: true },
      lastTestOkAt: "2026-11-27T09:00:00.000Z",
    });
    expect(initialKeyFlowStep(tested)).toBe(4);
    expect(keyTestHeld(tested)).toBe(true);
    expect(keyTestHeld({ ...tested, displayStatus: "connected" })).toBe(false);
    expect(initialKeyFlowStep(sourceView(pull, { displayStatus: "late", secret: saved }))).toBe("done");
    // D7: a pass held for an earlier key version (rotated on the vault page since) is not held: Dene again.
    const rotated = { ...tested, secret: { ...saved, testedVersionMatches: false } };
    expect(keyTestHeld(rotated)).toBe(false);
    expect(keyTestStale(rotated)).toBe(true);
    expect(initialKeyFlowStep(rotated)).toBe(3);
    expect([keyTestHeld(tested), keyTestStale(tested), initialKeyFlowStep(tested)]).toEqual([true, false, 4]);
    // An older server sends no flag at all (undefined): the held pass is kept (the server's activation still checks
    // the version), as it is with a null flag.
    const olderSecret = { configured: true, origin: "created", latestVersion: 1, lastRotatedAt: null } as unknown as BusinessSourceView["secret"];
    const older = { ...tested, secret: olderSecret };
    expect([keyTestHeld(older), keyTestStale(older), initialKeyFlowStep(older)]).toEqual([true, false, 4]);
    const unknown = { ...tested, secret: saved };
    expect([keyTestHeld(unknown), keyTestStale(unknown), initialKeyFlowStep(unknown)]).toEqual([true, false, 4]);
  });

  it("saves only a vault entry the owner picked (review 1a #4): nothing is chosen by default", () => {
    const options = [
      { secretId: "secret-finance", selectable: true },
      { secretId: "secret-agent", selectable: false },
    ];
    expect(keyStepSecretId(null, options)).toBeNull();
    expect(keyStepSecretId("secret-finance", options)).toBe("secret-finance");
    // An entry that cannot be picked, or is no longer listed, is never saved.
    expect(keyStepSecretId("secret-agent", options)).toBeNull();
    expect(keyStepSecretId("secret-gone", options)).toBeNull();
  });

  it("names each source's own late limit, or the range when they differ", () => {
    expect(lateRuleHours([])).toEqual({ min: 36, max: 36 });
    expect(lateRuleHours([sourceView(pull), sourceView(push)])).toEqual({ min: 36, max: 36 });
    expect(lateRuleHours([sourceView(pull, { lateAfterHours: 30 }), sourceView(push, { lateAfterHours: 48 })])).toEqual({ min: 30, max: 48 });
    // Typed-in and internal sources have no late limit; a view without the value reads as the default.
    expect(
      lateRuleHours([
        sourceView({ id: "m", name: "M", service: "manual_income", mode: "manual" }, { lateAfterHours: 700 }),
        sourceView(pull, { lateAfterHours: undefined as unknown as number }),
      ]),
    ).toEqual({ min: 36, max: 36 });
  });

  it("follows a re-read on the card and refreshes only while a server pull still reads", () => {
    const running = sourceView(pull, { resend: { from: "2026-10-01", doneDays: 20, totalDays: 58 } });
    expect(sourceResendProgress(running)).toEqual({ from: "2026-10-01", doneDays: 20, totalDays: 58 });
    expect(resendRunning(running)).toBe(true);
    expect(resendRunning(sourceView(pull, { resend: { from: "2026-10-01", doneDays: 58, totalDays: 58 } }))).toBe(false);
    // A device re-read moves only while the device sends (its morning run): nothing to poll for, even part way.
    expect(resendRunning(sourceView(push, { resend: { from: "2026-11-10", doneDays: 0, totalDays: 18 } }))).toBe(false);
    expect(resendRunning(sourceView(push, { resend: { from: "2026-10-01", doneDays: 31, totalDays: 58 } }))).toBe(false);
    expect(sourceResendProgress(sourceView(pull))).toBeNull();
    expect(sourceResendProgress(sourceView(pull, { resend: undefined as unknown as null }))).toBeNull();
  });

  it("shows a re-read's progress once days are read again, for a device as for a server pull", () => {
    expect(resendShowsProgress({ from: "2026-10-01", doneDays: 31, totalDays: 58 })).toBe(true);
    expect(resendShowsProgress({ from: "2026-10-01", doneDays: 0, totalDays: 58 })).toBe(false);
    expect(resendShowsProgress({ from: "2026-11-27", doneDays: 0, totalDays: 0 })).toBe(false);
    expect(resendShowsProgress(null)).toBe(false);
  });

  it("suggests the last six months and lists twelve months in the period menu", () => {
    expect(backfillChoiceRange("6m", "2026-11-27")).toEqual({ from: "2026-06", to: "2026-11" });
    // Review 1a #13: on the 1st (asOfDay is the last day of the month before) the server fills from yesterday's month,
    // so the labels count from it too: 1 Dec fills June–November, never July–December.
    expect(backfillChoiceRange("6m", "2026-11-30")).toEqual({ from: "2026-06", to: "2026-11" });
    expect(backfillChoiceRange("12m", "2026-11-30")).toEqual({ from: "2025-12", to: "2026-11" });
    expect(backfillChoiceRange("month", "2026-11-30")).toEqual({ from: "2026-11", to: "2026-11" });
    expect(backfillChoiceRange("6m", "2026-12-31")).toEqual({ from: "2026-07", to: "2026-12" });
    const months = financeMonthOptions("2026-11-27");
    expect(months[0]).toBe("2026-11");
    expect(months).toHaveLength(12);
    expect(months[11]).toBe("2025-12");
  });
});

describe("re-reading a source from a day (Şu günden yeniden çek)", () => {
  const pull = { id: "s-pull", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" } as const;
  const push = { id: "s-push", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" } as const;

  it("is offered on connected (late and expiring included) and failed connections only", () => {
    for (const status of ["connected", "late", "expiring", "error"] as const) {
      expect(sourceCanResend(sourceView(pull, { displayStatus: status })), status).toBe(true);
      expect(sourceCanResend(sourceView(push, { displayStatus: status })), status).toBe(true);
    }
    expect(sourceCanResend(sourceView(pull, { displayStatus: "not_connected" }))).toBe(false);
    expect(sourceCanResend(sourceView(pull, { displayStatus: "setting_up" }))).toBe(false);
    expect(sourceCanResend(sourceView(push, { displayStatus: "setting_up" }))).toBe(false);
    expect(sourceCanResend(sourceView({ id: "m", name: "M", service: "manual_income", mode: "manual" }))).toBe(false);
    expect(sourceCanResend(sourceView({ id: "c", name: "C", service: "paperclip_costs", mode: "internal" }))).toBe(false);
  });

  it("starts on the first day of the current finance month, never after yesterday", () => {
    expect(resendDefaultFrom("2026-11-27")).toBe("2026-11-01");
    // On 1 December yesterday is 30 November: the month that just ended starts the re-read.
    expect(resendDefaultFrom("2026-11-30")).toBe("2026-11-01");
    expect(resendDefaultFrom("2026-12-01")).toBe("2026-12-01");
  });

  it("allows yesterday back to the device's 88 days or the batch writer's 400 days (the server's own rule)", () => {
    expect(resendRange("device_push", "2026-11-27")).toEqual({ min: "2026-09-01", max: "2026-11-27", days: 88 });
    expect(resendRange("server_pull", "2026-11-27")).toEqual({ min: "2025-10-24", max: "2026-11-27", days: 400 });
  });

  it("names what is wrong with a typed day", () => {
    const range = resendRange("device_push", "2026-11-27");
    expect(resendFromProblem("2026-11-01", range)).toBeNull();
    expect(resendFromProblem("2026-11-27", range)).toBeNull();
    expect(resendFromProblem("2026-09-01", range)).toBeNull();
    expect(resendFromProblem("", range)).toBe("empty");
    expect(resendFromProblem("2026-02-30", range)).toBe("invalid");
    expect(resendFromProblem("2026-11-28", range)).toBe("future");
    expect(resendFromProblem("2026-08-31", range)).toBe("tooOld");
  });
});

describe("device setup after a disconnect", () => {
  const key = { publicKeyPem: "-----BEGIN PUBLIC KEY-----\nornek\n-----END PUBLIC KEY-----", fingerprint: "a".repeat(64), reused: false };

  it("treats a connected setup of a disconnected source as history and opens the device choice", () => {
    const connected = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"]);
    expect(deviceSetupDisconnected("not_connected", connected)).toBe(true);
    expect(deviceSetupDisconnected("connected", connected)).toBe(false);
    expect(deviceSetupDisconnected("late", connected)).toBe(false);
    // Review 1a #12: an activated setup still waiting for its first send is closed `cancelled` by the disconnect; its
    // passed check tells it from a setup cancelled before its key ever worked.
    expect(deviceSetupDisconnected("not_connected", setupView("cancelled", [], { check: checkView() }))).toBe(true);
    expect(deviceSetupDisconnected("not_connected", setupView("cancelled", []))).toBe(false);
    expect(deviceSetupDisconnected("not_connected", setupView("cancelled", [], { check: checkView({ passed: false, code: "account_count" }) }))).toBe(false);
    expect(deviceShowsChooser(connected, false, "not_connected")).toBe(true);
    expect(deviceShowsChooser(connected, false, "connected")).toBe(false);
    expect(deviceStepRows(connected, false, "not_connected").map((row) => row.state)).toEqual([
      "current", "waiting", "waiting", "waiting", "waiting", "waiting", "waiting",
    ]);
  });

  it("reminds about the provider user once Apple got a public key and the setup is over", () => {
    expect(deviceProviderReminder("not_connected", setupView("connected", [], { providerKey: key }))).toBe(true);
    expect(deviceProviderReminder("not_connected", setupView("cancelled", [], { providerKey: key }))).toBe(true);
    expect(deviceProviderReminder("not_connected", setupView("cancelled", []))).toBe(false);
    // An open setup or a working connection needs no reminder.
    expect(deviceProviderReminder("not_connected", setupView("provider_done", [], { providerKey: key }))).toBe(false);
    expect(deviceProviderReminder("connected", setupView("connected", [], { providerKey: key }))).toBe(false);
    expect(deviceProviderReminder("not_connected", null)).toBe(false);
  });

  it("knows when a setup that is over still has a key that sends (review 1a #12)", () => {
    const activeKey = { keyId: "key-1", fingerprint: "f".repeat(64), state: "active" as const };
    for (const status of ["cancelled", "expired", "superseded"] as const) {
      expect(deviceSetupKeepsSending("connected", setupView(status, [], { deviceKey: activeKey })), status).toBe(true);
    }
    expect(deviceSetupKeepsSending("error", setupView("cancelled", [], { deviceKey: activeKey }))).toBe(true);
    // A revoked or waiting key sends nothing, a disconnected source neither, and an open setup is not over.
    expect(deviceSetupKeepsSending("connected", setupView("cancelled", [], { deviceKey: { ...activeKey, state: "revoked" } }))).toBe(false);
    expect(deviceSetupKeepsSending("setting_up", setupView("cancelled", [], { deviceKey: { ...activeKey, state: "pending" } }))).toBe(false);
    expect(deviceSetupKeepsSending("not_connected", setupView("cancelled", [], { deviceKey: activeKey }))).toBe(false);
    expect(deviceSetupKeepsSending("connected", setupView("active", [], { deviceKey: activeKey }))).toBe(false);
    expect(deviceSetupKeepsSending("connected", null)).toBe(false);
  });
});

describe("device setup steps", () => {
  it("opens the device choice without a setup, while restarting, and after a setup ended unconnected", () => {
    expect(deviceShowsChooser(null, false)).toBe(true);
    expect(deviceShowsChooser(setupView("keys_reported", []), false)).toBe(false);
    expect(deviceShowsChooser(setupView("keys_reported", []), true)).toBe(true);
    expect(deviceShowsChooser(setupView("cancelled", []), false)).toBe(true);
    expect(deviceShowsChooser(setupView("connected", []), false)).toBe(false);
    expect(deviceStepRows(null, false).map((row) => row.state)).toEqual([
      "current", "waiting", "waiting", "waiting", "waiting", "waiting", "waiting",
    ]);
  });

  it("marks the steps done earlier on this device (§9.12) and ignores the note on a step that is not done", () => {
    const reused = setupView("active", ["done", "done", "done", "done", "done", "done", "current"], {}, [
      "public_key",
      "provider_user",
      "device_ids",
    ]);
    expect(deviceStepRows(reused, false).filter((row) => row.reused).map((row) => row.key)).toEqual([
      "public_key",
      "provider_user",
      "device_ids",
    ]);
    const odd = setupView("keys_reported", ["done", "done", "current"], {}, ["public_key"]);
    expect(deviceStepRows(odd, false).some((row) => row.reused)).toBe(false);
    expect(deviceStepRows(null, false).some((row) => row.reused)).toBe(false);
  });

  it("warns about the kit only when it differs from the expected one", () => {
    const drift = { expectedVersion: "1.1.0", expectedSha256: null, reportedVersion: "1.0.9", reportedSha256: "c".repeat(64), matches: false };
    expect(deviceKitDrift(setupView("keys_reported", []))).toBeNull();
    expect(deviceKitDrift(setupView("keys_reported", [], { kitDrift: drift }))).toEqual(drift);
    expect(deviceKitDrift(setupView("keys_reported", [], { kitDrift: { ...drift, matches: true } }))).toBeNull();
    expect(deviceKitDrift(null)).toBeNull();
  });

  it("renders the server's step states", () => {
    const setup = setupView("check_failed", ["done", "done", "done", "done", "done", "blocked", "waiting"]);
    expect(deviceStepRows(setup, false).map((row) => `${row.key}:${row.state}`)).toEqual([
      "choose_device:done",
      "device_setup:done",
      "public_key:done",
      "provider_user:done",
      "device_ids:done",
      "check:blocked",
      "schedule:waiting",
    ]);
  });
});

describe("the device's last check and Tekrar kontrol et (decision 12(a))", () => {
  const push = { id: "s-push", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" } as const;
  const at = "2026-11-27T09:00:00.000Z";
  const failedRead = { passed: false, code: "read_failed", at, keyState: "active" } as const;
  const tooBroad = { passed: false, code: "scope_too_broad", at, keyState: "pending" } as const;

  it("keeps a source sending after read_failed on an activated key; any other failed check waits for a passing one", () => {
    expect(deviceCheckNotice(null)).toBeNull();
    expect(deviceCheckNotice({ passed: true, code: null, at, keyState: "active" })).toBeNull();
    expect(deviceCheckNotice(failedRead)).toEqual({ kind: "kept", code: "read_failed", at });
    // On a key that never became active (a setup in progress) the same code is a failed check.
    expect(deviceCheckNotice({ ...failedRead, keyState: "pending" })).toEqual({ kind: "failed", code: "read_failed", at });
    expect(deviceCheckNotice(tooBroad)).toEqual({ kind: "failed", code: "scope_too_broad", at });
    expect(deviceCheckNotice({ passed: false, code: "account_count", at, keyState: "pending" })?.kind).toBe("failed");
    // The two stopping codes stop whatever key state a check names.
    expect(deviceCheckNotice({ ...tooBroad, keyState: "active" })?.kind).toBe("failed");
    expect(deviceCheckNotice({ passed: false, code: null, at, keyState: "active" })?.kind).toBe("failed");
  });

  it("reads a card's last failed check from the source's code and the device key's state (no time on the card)", () => {
    expect(sourceLastCheck(sourceView(push, { statusCode: "read_failed", device: deviceView() }))).toEqual({ ...failedRead, at: null });
    expect(sourceLastCheck(sourceView(push, { displayStatus: "setting_up", statusCode: "scope_too_broad", device: deviceView({ keyState: "pending" }) }))).toEqual(
      { ...tooBroad, at: null },
    );
    // No failed check (a pass clears the code), another kind of code, no device block, or a server pull: nothing.
    expect(sourceLastCheck(sourceView(push, { device: deviceView() }))).toBeNull();
    expect(sourceLastCheck(sourceView(push, { displayStatus: "error", statusCode: "key_revoked", device: deviceView({ keyState: "revoked" }) }))).toBeNull();
    expect(sourceLastCheck(sourceView(push, { statusCode: "read_failed" }))).toBeNull();
    expect(sourceLastCheck(sourceView({ id: "a", name: "A", service: "adapty", mode: "server_pull" }, { statusCode: "read_failed", device: deviceView() }))).toBeNull();
    // The card's signature changes when a failure appears or clears.
    expect(sourceCheckSignature(sourceView(push, { device: deviceView() }))).toBe("");
    expect(sourceCheckSignature(sourceView(push, { statusCode: "read_failed", device: deviceView() }))).toBe("|failed|read_failed|active");
  });

  it("reads the time and result of the card's last check when the device block carries them (D8)", () => {
    const passed = sourceView(push, { device: deviceView({ lastCheck: { at, passed: true, code: null } }) });
    expect(sourceLastCheck(passed)).toEqual({ passed: true, code: null, at, keyState: "active" });
    expect(deviceCheckNotice(sourceLastCheck(passed))).toBeNull();
    const kept = sourceView(push, { statusCode: "read_failed", device: deviceView({ lastCheck: { at, passed: false, code: "read_failed" } }) });
    expect(sourceLastCheck(kept)).toEqual(failedRead);
    // A newer check changes the signature even when it passes on a healthy source, so a card's "asked" note can end.
    const later = sourceView(push, { device: deviceView({ lastCheck: { at: "2026-11-28T09:00:00.000Z", passed: true, code: null } }) });
    expect(sourceCheckSignature(later)).not.toBe(sourceCheckSignature(passed));
    expect(sourceLastCheck(sourceView(push, { device: deviceView({ lastCheck: null }) }))).toBeNull();
  });

  it("treats a source a failed check stopped as stopped, whether it reads Kuruluyor or Hata (D2)", () => {
    const stopped = (displayStatus: "setting_up" | "error", statusCode = "scope_too_broad") =>
      sourceView(push, { displayStatus, statusCode, device: deviceView({ keyState: "pending" }) });
    for (const status of ["setting_up", "error"] as const) {
      expect(sourceCheckBlocked(stopped(status)), status).toBe(true);
      expect(sourceCanRecheck(stopped(status)), status).toBe(true);
    }
    expect(sourceCheckBlocked(stopped("error", "account_count"))).toBe(true);
    // A later failed read on the stopped key keeps it stopped.
    expect(sourceCheckBlocked(stopped("error", "read_failed"))).toBe(true);
    // A refused batch is Hata but not a stopped key; a revoked key needs a new setup.
    expect(sourceCheckBlocked(sourceView(push, { displayStatus: "error", statusCode: "fx_rate_missing", device: deviceView() }))).toBe(false);
    expect(sourceCanRecheck(sourceView(push, { displayStatus: "error", statusCode: "scope_too_broad", device: deviceView({ keyState: "revoked" }) }))).toBe(false);
  });

  it("reads the setup's last check with the state of the setup's device key", () => {
    const deviceKey = { keyId: "key-1", fingerprint: "f".repeat(64), state: "active" as const };
    expect(setupLastCheck(setupView("connected", [], { check: checkView({ passed: false, code: "read_failed", readOk: false }), deviceKey }))).toEqual(
      { passed: false, code: "read_failed", at: "2026-11-27T09:00:00.000Z", keyState: "active" },
    );
    // A check that names its own key state wins over the key row.
    const named = { ...checkView({ passed: false, code: "scope_too_broad" }), keyState: "pending" } as NonNullable<ReturnType<typeof checkView>>;
    expect(setupLastCheck(setupView("connected", [], { check: named, deviceKey }))?.keyState).toBe("pending");
    expect(setupLastCheck(setupView("keys_reported", []))).toBeNull();
    expect(setupLastCheck(null)).toBeNull();
  });

  it("offers Tekrar kontrol et on device sources whose key works, and on one a failed check stopped", () => {
    for (const status of ["connected", "late", "expiring", "error"] as const) {
      expect(sourceCanRecheck(sourceView(push, { displayStatus: status, device: deviceView() })), status).toBe(true);
    }
    // A revoked key (disconnect or rotation gone wrong) needs a new setup, not a check.
    expect(sourceCanRecheck(sourceView(push, { displayStatus: "error", device: deviceView({ keyState: "revoked" }) }))).toBe(false);
    expect(sourceCanRecheck(sourceView(push, { displayStatus: "setting_up", statusCode: "scope_too_broad", device: deviceView({ keyState: "pending" }) }))).toBe(true);
    // A setup still in progress without a failed check goes through its own screen.
    expect(sourceCanRecheck(sourceView(push, { displayStatus: "setting_up", device: deviceView({ keyState: "pending" }) }))).toBe(false);
    expect(sourceCanRecheck(sourceView(push, { displayStatus: "not_connected", device: null }))).toBe(false);
    expect(sourceCanRecheck(sourceView({ id: "a", name: "A", service: "adapty", mode: "server_pull" }))).toBe(false);
  });

  it("refreshes the setup page while the setup is open or a re-check of a connected setup is on its way", () => {
    const now = 1_000_000;
    const connected = setupView("connected", [], { check: checkView(), run: { state: "succeeded", waitReason: null } });
    expect(deviceSetupActivated(connected)).toBe(true);
    expect(deviceSetupActivated(setupView("active", []))).toBe(true);
    expect(deviceSetupActivated(setupView("check_failed", []))).toBe(false);
    expect(deviceSetupRefreshes(setupView("provider_done", []), null, now)).toBe(true);
    expect(deviceSetupRefreshes(connected, null, now)).toBe(false);
    for (const state of ["queued", "running", "waiting"] as const) {
      expect(deviceSetupRefreshes({ ...connected, run: { state, waitReason: null } }, null, now), state).toBe(true);
    }
    // Asked moments ago: until the run shows up or a new check arrives, at most for the bridge.
    const ask = { setupId: connected.id, askedAt: now, previousCheckAt: connected.check!.at };
    const noRun = { ...connected, run: { state: null, waitReason: null } };
    expect(deviceSetupRefreshes(noRun, ask, now + 5_000)).toBe(true);
    expect(deviceSetupRefreshes(noRun, ask, now + DEVICE_RECHECK_BRIDGE_MS)).toBe(false);
    // A re-check asked for another setup (before a restart) does not carry over.
    expect(deviceRecheckAskFor(noRun, ask)).toEqual(ask);
    expect(deviceRecheckAskFor(noRun, { ...ask, setupId: "setup-old" })).toBeNull();
    expect(deviceRecheckAskFor(null, ask)).toBeNull();
    expect(deviceSetupRefreshes(noRun, { ...ask, setupId: "setup-old" }, now + 5_000)).toBe(false);
    const answered = { ...noRun, check: checkView({ at: "2026-11-28T09:00:00.000Z" }) };
    expect(deviceRecheckAnswered(setupLastCheck(answered), ask)).toBe(true);
    expect(deviceRecheckAnswered(setupLastCheck(noRun), ask)).toBe(false);
    expect(deviceSetupRefreshes(answered, ask, now + 5_000)).toBe(false);
    // A closed setup never polls, even with a stale wait on its old task.
    expect(deviceSetupRefreshes(setupView("cancelled", [], { run: { state: "waiting", waitReason: null } }), ask, now)).toBe(false);
    expect(deviceSetupRefreshes(null, ask, now)).toBe(false);
  });

  it("marks a check rule passed only when it was evaluated and passed (review 1a #11)", () => {
    expect(deviceCheckRuleStates(checkView())).toEqual({ read: "passed", accounts: "passed", roles: "passed" });
    // The server evaluates read → account count → roles and keeps the first failing code.
    expect(deviceCheckRuleStates(checkView({ passed: false, code: "read_failed", readOk: false }))).toEqual({
      read: "failed", accounts: "not_checked", roles: "not_checked",
    });
    expect(deviceCheckRuleStates(checkView({ passed: false, code: "account_count" }))).toEqual({
      read: "passed", accounts: "failed", roles: "not_checked",
    });
    expect(deviceCheckRuleStates(checkView({ passed: false, code: "scope_too_broad" }))).toEqual({
      read: "passed", accounts: "passed", roles: "failed",
    });
    // A failure whose rule is unknown claims nothing after the read.
    expect(deviceCheckRuleStates(checkView({ passed: false, code: null }))).toEqual({ read: "passed", accounts: "not_checked", roles: "not_checked" });
  });

  it("names the source's own error on the setup page, leaving check codes to the check notes (review 1a #10)", () => {
    expect(deviceSourceError(sourceView(push, { displayStatus: "error", statusCode: "fx_rate_missing", message: "x" }))).toEqual({
      code: "fx_rate_missing", message: "x",
    });
    expect(deviceSourceError(sourceView(push, { displayStatus: "error", statusCode: "scope_too_broad" }))).toBeNull();
    expect(deviceSourceError(sourceView(push, { displayStatus: "connected", statusCode: "read_failed" }))).toBeNull();
  });

  it("links the setup's latest re-check task and names a working connection during a new setup (D8, review 1a #6)", () => {
    const task = { issueId: "issue-15", identifier: "TES-15", status: "done" };
    expect(setupRecheckTask(setupView("connected", [], { recheckTask: task }))).toEqual(task);
    expect(setupRecheckTask(setupView("connected", []))).toBeNull();
    expect(setupRecheckTask(null)).toBeNull();
    const live = sourceView(push, { device: deviceView() });
    expect(deviceLiveConnectionDuringSetup(live, setupView("task_queued", []))).toBe(true);
    expect(deviceLiveConnectionDuringSetup(live, setupView("keys_reported", []))).toBe(true);
    // The shown setup is the live one, or no key sends yet.
    expect(deviceLiveConnectionDuringSetup(live, setupView("connected", []))).toBe(false);
    expect(deviceLiveConnectionDuringSetup(live, setupView("active", []))).toBe(false);
    expect(deviceLiveConnectionDuringSetup(sourceView(push, { displayStatus: "setting_up", device: deviceView({ keyState: "pending" }) }), setupView("task_queued", []))).toBe(false);
  });
});

describe("Tekrar kontrol et during a re-setup (decision 2, round 6)", () => {
  const push = { id: "s-push", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" } as const;
  const at = "2026-11-27T09:00:00.000Z";
  // A key that sends, a key a failed re-check stopped (Hata, D2), the same stop on an older server ("Kuruluyor" after
  // data), and a first setup whose own check failed (no earlier key).
  const working = sourceView(push, { device: deviceView(), openSetupId: "setup-2" });
  const stopped = sourceView(push, {
    displayStatus: "error",
    statusCode: "scope_too_broad",
    openSetupId: "setup-2",
    device: deviceView({ keyState: "pending" }),
  });
  const stoppedOlder = sourceView(push, {
    displayStatus: "setting_up",
    statusCode: "account_count",
    lastSuccessAt: "2026-11-20T05:00:00.000Z",
    openSetupId: "setup-2",
    device: deviceView({ keyState: "pending" }),
  });
  const first = sourceView(push, {
    displayStatus: "setting_up",
    openSetupId: "setup-1",
    device: deviceView({ keyState: "pending", lastCheck: { at, passed: false, code: "account_count" } }),
  });

  it("reads the open setup only when it runs beside a key of an earlier setup", () => {
    expect([sourceKeyStopped(stopped), sourceKeyStopped(stoppedOlder), sourceKeyStopped(first)]).toEqual([true, true, false]);
    expect(sourceRecheckNeedsOpenSetup(working)).toBe(true);
    expect(sourceRecheckNeedsOpenSetup(stopped)).toBe(true);
    expect(sourceRecheckNeedsOpenSetup(stoppedOlder)).toBe(true);
    // A first setup has no earlier key to tell apart; no setup open: nothing to read.
    expect(sourceRecheckNeedsOpenSetup(first)).toBe(false);
    expect(sourceRecheckNeedsOpenSetup({ ...working, openSetupId: null })).toBe(false);
  });

  it("links to the setup page while a re-setup has not activated its key, and offers the re-check otherwise", () => {
    for (const status of ["task_queued", "keys_reported", "provider_done", "check_failed"] as const) {
      expect(sourceResetupRunning(working, setupView(status, [])), status).toBe(true);
      expect(sourceRecheckOffer(working, setupView(status, [])), status).toBe("resetup");
      expect(sourceRecheckOffer(stopped, setupView(status, [])), status).toBe("resetup");
      expect(sourceRecheckOffer(stoppedOlder, setupView(status, [])), status).toBe("resetup");
    }
    // The open setup activated its key (it holds the key that sends or was stopped): the card's re-check checks it.
    expect(sourceRecheckOffer(working, setupView("active", []))).toBe("recheck");
    expect(sourceRecheckOffer(stopped, setupView("active", []))).toBe("recheck");
    // The setup closed since the card was read: the server picks the setup to check.
    expect(sourceRecheckOffer(working, setupView("cancelled", []))).toBe("recheck");
    expect(sourceRecheckOffer(working, null)).toBe("recheck");
    // While the open setup is read (or could not be read), nothing is offered yet.
    expect(sourceRecheckOffer(working, undefined)).toBe("wait");
    // A first setup's failed check is checked again from the card, as before.
    expect(sourceResetupRunning(first, setupView("check_failed", []))).toBe(false);
    expect(sourceRecheckOffer(first, undefined)).toBe("recheck");
    // A revoked key needs a new setup: nothing to check.
    const revoked = sourceView(push, { displayStatus: "error", openSetupId: "setup-2", device: deviceView({ keyState: "revoked" }) });
    expect(sourceRecheckOffer(revoked, setupView("task_queued", []))).toBe("none");
  });
});

describe("Finance off on the setup pages (decision 10, round 6)", () => {
  const pull = { id: "s-pull", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" } as const;

  it("shows owners the off notice and refreshes no history fill while the module is off", () => {
    expect(financeOffForOwner(financeAccess({ enabled: false }))).toBe(true);
    expect(financeOffForOwner(financeAccess())).toBe(false);
    expect(financeOffForOwner(financeAccess({ enabled: false, role: "marketing_decider" }))).toBe(false);
    expect(financeOffForOwner(null)).toBe(false);
    const filling = sourceView(pull, { backfill: { from: "2025-12-01", cursor: "2026-09-08", doneDays: 82, totalDays: 365 } });
    expect(keyFlowRefreshes(financeAccess(), filling)).toBe(true);
    expect(keyFlowRefreshes(financeAccess({ enabled: false }), filling)).toBe(false);
    expect(keyFlowRefreshes(financeAccess(), sourceView(pull, { backfill: { ...filling.backfill!, doneDays: 365 } }))).toBe(false);
    expect(keyFlowRefreshes(null, filling)).toBe(false);
  });

  it("refreshes Kaynaklar for a server pull's re-read only while the module is on", () => {
    const rereading = [sourceView(pull, { resend: { from: "2026-11-01", doneDays: 10, totalDays: 26 } })];
    expect(sourcesPageRefreshes(financeAccess(), rereading)).toBe(true);
    expect(sourcesPageRefreshes(financeAccess({ enabled: false }), rereading)).toBe(false);
    expect(sourcesPageRefreshes(financeAccess(), [sourceView(pull)])).toBe(false);
    expect(sourcesPageRefreshes(financeAccess(), undefined)).toBe(false);
  });
});

describe("activation refusals in the key flow", () => {
  const refusal = (code: string, details?: Record<string, unknown>) =>
    new ApiError("No", 409, { error: "No", code, ...(details ? { details } : {}) });

  it("sends the owner back to Dene, or to the key step when the designated key itself is refused", () => {
    expect(keyFlowStepAfterRefusal("source_not_tested")).toBe(3);
    for (const code of ["secret_missing", "binding_missing", "business_finance_secret_shared"]) {
      expect(keyFlowStepAfterRefusal(code), code).toBe(2);
    }
    expect(keyFlowStepAfterRefusal("source_wrong_mode")).toBeNull();
    expect(keyFlowStepAfterRefusal(null)).toBeNull();
  });

  it("names why the key was refused with the code's text, a gone or inactive vault key told apart", () => {
    expect(financeErrorReason(refusal("secret_missing", { reason: "inactive" }))).toBe("inactive");
    expect(financeErrorReason(refusal("secret_missing"))).toBeNull();
    expect(financeErrorReason(new TypeError("Failed to fetch"))).toBeNull();
    expect(keyRefusalText(refusal("secret_missing", { reason: "inactive" }), tr)).toBe("Kasadaki anahtar etkin değil; anahtarı yeniden gir.");
    expect(keyRefusalText(refusal("secret_missing", { reason: "missing" }), tr)).toBe("Kasadaki anahtar bulunamadı; anahtarı yeniden gir.");
    expect(keyRefusalText(refusal("binding_missing"), tr)).toBe("Anahtar bu kaynağa bağlı değil; anahtarı yeniden kaydet.");
    expect(keyRefusalText(refusal("business_finance_secret_shared"), en)).toBe(
      "This key is bound to an agent or another use; create a separate key for Finance.",
    );
  });
});

describe("texts", () => {
  it("names a typed source name that cleans to nothing with its own text (decision 8, round 6)", () => {
    const invalid = new ApiError("Invalid", 422, { error: "Invalid", code: "source_name_invalid" });
    expect(financeErrorText(invalid, tr)).toBe(
      "Bu ad yalnız izin verilmeyen işaretlerden oluşuyor. Harf ya da rakam içeren bir ad yaz ya da alanı boş bırak.",
    );
    expect(financeErrorText(invalid, en)).toBe(
      "This name has only characters that are not allowed. Type a name with letters or digits, or leave the field empty.",
    );
  });

  it("has a Turkish and an English text for every code, status, tab and service", () => {
    const keys = [
      ...Object.keys(BUSINESS_FINANCE_ERROR_CODES).map((code) => `finance.errors.codes.${code}`),
      ...BUSINESS_SOURCE_ERROR_CODES.map((code) => `finance.sourceErrors.${code}`),
      ...BUSINESS_DEVICE_KIT_FAILURE_CODES.map((code) => `finance.kitFailures.${code}`),
      ...BUSINESS_DEVICE_CANDIDATE_BLOCKED_REASONS.map((reason) => `finance.device.choose_device.blocked.${reason}`),
      ...BUSINESS_DEVICE_AVAILABILITY.map((value) => `finance.device.choose_device.availability.${value}`),
      ...BUSINESS_SECRET_OPTION_BLOCKED_REASONS.map((reason) => `finance.key.s2.reasons.${reason}`),
      ...BUSINESS_SOURCE_DISPLAY_STATUSES.map((status) => `finance.status.${status}`),
      ...BUSINESS_FINANCE_TABS.flatMap((tab) => [`finance.tabs.${tab}.label`, `finance.tabs.${tab}.subtitle`]),
      ...BUSINESS_SOURCE_SERVICE_KEYS.map((service) => `finance.card.brings.${service}`),
    ];
    for (const lng of ["tr", "en"]) {
      // Read each language's own bundle: `i18n.exists` would also count a key that only falls back to English.
      const missing = keys.filter((key) => typeof i18n.getResource(lng, "fork", key) !== "string");
      expect(missing, lng).toEqual([]);
    }
  });

  it("shows a refused request with its code's text, never a bare failure", () => {
    const refused = new ApiError("Forbidden", 403, { error: "Owner only", code: "business_finance_owner_required" });
    expect(financeErrorText(refused, tr)).toBe("Bunu yalnız şirketin sahibi yapabilir.");
    expect(financeErrorText(refused, en)).toBe("Only the company's owner can do this.");
    expect(financeErrorText(new ApiError("Too many", 429, { error: "Too many" }), tr)).toContain("Bir dakika");
    expect(financeErrorText(new ApiError("Boom", 500, { error: "Boom" }), tr)).toContain("hata 500");
    expect(financeErrorText(new TypeError("Failed to fetch"), tr)).toContain("Sunucuya ulaşılamadı");
    expect(sourceCodeText("auth_rejected", "ignored", tr)).toBe("Sağlayıcı anahtarı reddetti. Anahtarı kontrol edip yeniden gir.");
    expect(sourceCodeText("something_new", "Sunucunun metni", tr)).toBe("Sunucunun metni");
  });

  it("words the phase-3 refusals by their code, and a cash refusal by its reason where that changes the step (decision 6)", () => {
    const refusal = (status: number, code: string, details?: Record<string, unknown>) =>
      new ApiError("No", status, { error: "No", code, ...(details ? { details } : {}) });
    // A month that ends before the typed balance's day must not ask for a balance that already exists.
    const after = refusal(409, "cash_balance_missing", { reason: "balance_after_month", balanceDay: "2026-12-01" });
    expect(financeErrorText(after, tr)).toBe(
      "Banka bakiyesi bu aydan sonraki bir güne girildi; bu ay o bakiyeden hesaplanamaz. Bakiyenin girildiği ayı ya da sonrasını aç.",
    );
    expect(financeErrorText(after, en)).toBe(
      "The bank balance was entered for a day after this month, so this month can't start from it. Open the balance's month or a later one.",
    );
    expect(financeErrorText(refusal(409, "cash_balance_missing"), tr)).toBe("Önce banka bakiyesini gir.");
    expect(financeErrorText(refusal(409, "cash_balance_missing", { reason: "something_new" }), tr)).toBe("Önce banka bakiyesini gir.");
    // A reason belongs to its own code only.
    expect(financeErrorText(refusal(409, "month_closed", { reason: "balance_after_month" }), tr)).toBe("Bu ay kapatıldı.");
    // The 400s that had no code before decision 6.
    expect(financeErrorText(refusal(400, "invalid_body", { issues: [] }), tr)).toBe("Gönderilen bilgilerden bazıları bu işlem için geçersiz.");
    expect(financeErrorText(refusal(400, "cash_balance_day_out_of_range", { field: "day", min: "2025-10-27", max: "2026-12-01" }), en)).toBe(
      "The balance's day is outside the allowed range: it can't be after today or too far back.",
    );
  });

  it("names a provider key another source of the company already uses (one Mac, one Apple Ads source)", () => {
    const inUse = new ApiError("In use", 409, { error: "In use", code: "device_provider_key_in_use" });
    expect(financeErrorText(inUse, tr)).toBe(
      "Bu Apple anahtarı bu şirkette başka bir kaynakta kullanılıyor. Bir Mac yalnız bir Apple Ads kaynağına bağlanır.",
    );
    expect(financeErrorText(inUse, en)).toBe(
      "This Apple key is already used by another source in this company. One Mac connects to only one Apple Ads source.",
    );
    // A setup the kit could not finish for this reason names it the same way.
    expect(sourceCodeText("device_provider_key_in_use", null, tr)).toBe(
      "Bu Apple anahtarı bu şirkette başka bir kaynakta kullanılıyor. Bir Mac yalnız bir Apple Ads kaynağına bağlanır.",
    );
  });

  it("writes times in the finance time zone as today, yesterday or a day", () => {
    const fmt = buildFinanceFormat("tr", tr);
    const now = new Date("2026-11-28T10:00:00.000Z"); // 13:00 in Istanbul
    expect(fmt.when("2026-11-28T04:02:00.000Z", "Europe/Istanbul", now)).toBe("bugün 07:02");
    expect(fmt.when("2026-11-27T04:02:00.000Z", "Europe/Istanbul", now)).toBe("dün 07:02");
    expect(fmt.when("2026-11-25T02:08:00.000Z", "Europe/Istanbul", now)).toBe("25 Kas 05:08");
    expect(fmt.days(sampleDays(26, 27))).toBe("26–27 Kas");
    expect(fmt.money("2611000.0000000")).toBe("26.110 $");
    expect(fmt.monthRange("2026-06", "2026-11")).toBe("Haziran–Kasım 2026");
    expect(buildFinanceFormat("en", en).monthRange("2026-09", "2027-02")).toBe("September 2026 – February 2027");
  });
});
