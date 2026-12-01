import { describe, expect, it } from "vitest";
import { addDays, dayDiff } from "@paperclipai/shared";
import {
  BUSINESS_PULL_BACKOFF_CAP_MS,
  BusinessPullError,
  backfillProgress,
  businessPullFailure,
  businessPullFailureShowsError,
  businessPullRetryAt,
  clipPullWindowsToHistory,
  monthAlignPullWindows,
  nextDailyPullAt,
  nextResendFrom,
  pullOutageGap,
  pullOutageGapFrom,
  pullResendFrom,
  pullWindows,
  regularPullFrom,
  widenPullWindows,
  type BusinessPullWindow,
} from "./pull-schedule.js";

const at = (iso: string) => new Date(iso);
const iso = (date: Date) => date.toISOString();
const MINUTE = 60_000;

describe("nextDailyPullAt (§8.4)", () => {
  it("reads 07:00 in Istanbul as 04:00 UTC", () => {
    expect(iso(nextDailyPullAt("Europe/Istanbul", "07:00", at("2026-11-28T03:59:30.000Z")))).toBe("2026-11-28T04:00:00.000Z");
  });

  it("is strictly after the given instant", () => {
    expect(iso(nextDailyPullAt("Europe/Istanbul", "07:00", at("2026-11-28T04:00:00.000Z")))).toBe("2026-11-29T04:00:00.000Z");
    expect(iso(nextDailyPullAt("Europe/Istanbul", "07:00", at("2026-11-28T03:59:59.999Z")))).toBe("2026-11-28T04:00:00.000Z");
  });

  it("is computed from now, not from a missed slot", () => {
    // A server that was down at 07:00 and back at 15:00 local pulls once now and next at tomorrow's 07:00.
    expect(iso(nextDailyPullAt("Europe/Istanbul", "07:00", at("2026-11-28T12:00:00.000Z")))).toBe("2026-11-29T04:00:00.000Z");
    expect(iso(nextDailyPullAt("Europe/Istanbul", "10:59", at("2026-11-28T12:00:00.000Z")))).toBe("2026-11-29T07:59:00.000Z");
  });

  it("is DST-safe across the New York fall-back (a 25-hour day)", () => {
    expect(iso(nextDailyPullAt("America/New_York", "07:00", at("2026-10-31T11:00:00.000Z")))).toBe("2026-11-01T12:00:00.000Z");
    expect(iso(nextDailyPullAt("America/New_York", "07:00", at("2026-11-01T12:00:00.000Z")))).toBe("2026-11-02T12:00:00.000Z");
  });

  it("is DST-safe across the Berlin spring-forward and skips a wall time inside the gap", () => {
    expect(iso(nextDailyPullAt("Europe/Berlin", "07:00", at("2026-03-28T06:00:00.000Z")))).toBe("2026-03-29T05:00:00.000Z");
    // 02:30 does not exist on 2026-03-29 in Berlin: the next reading is on 2026-03-30.
    expect(iso(nextDailyPullAt("Europe/Berlin", "02:30", at("2026-03-28T12:00:00.000Z")))).toBe("2026-03-30T00:30:00.000Z");
  });

  it("takes the earlier reading on a fall-back day, then the later one", () => {
    expect(iso(nextDailyPullAt("Europe/Berlin", "02:30", at("2026-10-24T12:00:00.000Z")))).toBe("2026-10-25T00:30:00.000Z");
    expect(iso(nextDailyPullAt("Europe/Berlin", "02:30", at("2026-10-25T00:30:00.000Z")))).toBe("2026-10-25T01:30:00.000Z");
  });

  it("throws for an unknown zone or a malformed time", () => {
    expect(() => nextDailyPullAt("Mars/Olympus_Mons", "07:00", at("2026-11-28T00:00:00.000Z"))).toThrow(RangeError);
    expect(() => nextDailyPullAt("Europe/Istanbul", "7:00", at("2026-11-28T00:00:00.000Z"))).toThrow(/HH:MM/);
    expect(() => nextDailyPullAt("Europe/Istanbul", "24:00", at("2026-11-28T00:00:00.000Z"))).toThrow(/HH:MM/);
  });
});

describe("businessPullRetryAt (§8.5)", () => {
  const now = at("2026-11-28T04:00:00.000Z");
  const transient = businessPullFailure("provider_unavailable");

  it("backs off 5, 10, 20, 40, 80, 160, 320 minutes, then 6 hours", () => {
    const delays = [0, 1, 2, 3, 4, 5, 6, 7, 8, 20].map((count) => (businessPullRetryAt(transient, count, now)!.getTime() - now.getTime()) / MINUTE);
    expect(delays).toEqual([5, 10, 20, 40, 80, 160, 320, 360, 360, 360]);
  });

  it("honors Retry-After up to 24 hours and never shortens the backoff", () => {
    const delay = (retryAfterMs: number, count = 0) =>
      businessPullRetryAt(businessPullFailure("rate_limited", { retryAfterMs }), count, now)!.getTime() - now.getTime();
    expect(delay(2 * 3_600_000)).toBe(2 * 3_600_000);
    expect(delay(48 * 3_600_000)).toBe(24 * 3_600_000);
    expect(delay(60_000, 3)).toBe(40 * MINUTE);
  });

  it("stops on a permanent failure and goes straight to the cap for a shape or request problem", () => {
    expect(businessPullRetryAt(businessPullFailure("auth_rejected"), 0, now)).toBeNull();
    expect(businessPullRetryAt(businessPullFailure("secret_shared"), 3, now)).toBeNull();
    for (const code of ["bad_request", "response_shape", "response_too_large"] as const) {
      expect(businessPullRetryAt(businessPullFailure(code), 0, now)!.getTime() - now.getTime()).toBe(BUSINESS_PULL_BACKOFF_CAP_MS);
    }
  });

  it("classifies codes as the §8.5 table does and keeps the message free of provider text", () => {
    expect(businessPullFailure("auth_rejected")).toMatchObject({ permanent: true, code: "auth_rejected" });
    for (const code of ["secret_missing", "secret_inactive", "binding_missing", "secret_shared", "currency_changed", "timezone_changed"] as const) {
      expect(businessPullFailure(code).permanent).toBe(true);
    }
    for (const code of ["rate_limited", "provider_unavailable", "fx_rate_missing", "key_read_failed"] as const) {
      expect(businessPullFailure(code)).toMatchObject({ permanent: false });
      expect(businessPullFailure(code).capImmediately).toBeUndefined();
    }
    expect(businessPullFailure("response_shape")).toMatchObject({ permanent: false, capImmediately: true });
    // "Hata" for a permanent failure and for refused data; a provider that is only unavailable stays connected.
    for (const code of ["auth_rejected", "response_shape", "bad_request", "response_too_large", "fx_rate_missing", "currency_changed"] as const) {
      expect(businessPullFailureShowsError(businessPullFailure(code))).toBe(true);
    }
    for (const code of ["rate_limited", "provider_unavailable", "key_read_failed"] as const) {
      expect(businessPullFailureShowsError(businessPullFailure(code))).toBe(false);
    }
    const error = new BusinessPullError(businessPullFailure("rate_limited", { retryAfterMs: 120_000 }));
    expect(error.failure.retryAfterMs).toBe(120_000);
    expect(error.message).toBe(businessPullFailure("rate_limited").message);
  });
});

describe("pullWindows (§8.4)", () => {
  const span = (windows: BusinessPullWindow[]) => windows.map((w) => `${w.kind}:${w.from}..${w.to}`);

  it("re-reads the last 7 days on a normal run and on the first pull", () => {
    const normal = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-11-26", backfillFrom: null, backfillCursor: null });
    expect(span(normal)).toEqual(["regular:2026-11-21..2026-11-27"]);
    const first = pullWindows({ asOfDay: "2026-11-27", lastDataDay: null, backfillFrom: null, backfillCursor: null });
    expect(span(first)).toEqual(["regular:2026-11-21..2026-11-27"]);
  });

  it("extends back to the day after the last data after an outage, in chunks of at most 31 days, oldest first", () => {
    const twentyDays = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-11-07", backfillFrom: null, backfillCursor: null });
    expect(span(twentyDays)).toEqual(["regular:2026-11-08..2026-11-27"]);
    const fiftyDays = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-10-08", backfillFrom: null, backfillCursor: null });
    expect(span(fiftyDays)).toEqual(["regular:2026-10-09..2026-11-08", "regular:2026-11-09..2026-11-27"]);
  });

  it("never reaches more than 92 days back in the regular window and reads the older outage days as resend windows", () => {
    const capped = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-01-01", backfillFrom: null, backfillCursor: null });
    expect(span(capped)).toEqual([
      "regular:2026-08-28..2026-09-27",
      "regular:2026-09-28..2026-10-28",
      "regular:2026-10-29..2026-11-27",
      "resend:2026-01-02..2026-02-01",
      "resend:2026-02-02..2026-03-04",
      "resend:2026-03-05..2026-04-04",
      "resend:2026-04-05..2026-05-05",
      "resend:2026-05-06..2026-06-05",
      "resend:2026-06-06..2026-07-06",
      "resend:2026-07-07..2026-08-06",
      "resend:2026-08-07..2026-08-27",
    ]);
    expect(regularPullFrom({ asOfDay: "2026-11-27", lastDataDay: "2026-01-01" })).toBe("2026-08-28");
  });

  it("reads an outage longer than 92 days even when the backfill cursor is already below the asked history", () => {
    // review1a #2: fully backfilled to 2025-12-01, stopped after 2026-01-01, reactivated with "6m" (from 2026-06-01).
    const input = { asOfDay: "2026-11-27", lastDataDay: "2026-01-01", backfillFrom: "2026-06-01", backfillCursor: "2025-12-01" };
    const windows = pullWindows(input);
    expect(windows.filter((window) => window.kind === "backfill")).toEqual([]);
    // Every day from the day after the last data to yesterday is in exactly one window.
    const days = windows.flatMap((window) => {
      const covered: string[] = [];
      for (let day = window.from; day <= window.to; day = addDays(day, 1)) covered.push(day);
      return covered;
    }).sort();
    expect(days).toHaveLength(dayDiff("2026-11-27", "2026-01-02") + 1);
    expect(new Set(days).size).toBe(days.length);
    expect(days[0]).toBe("2026-01-02");
    expect(days.at(-1)).toBe("2026-11-27");
    expect(pullOutageGapFrom(input)).toBe("2026-01-02");
    // The cursor the pull stores after a claim of six windows (three regular, three resend), and after the last one.
    const start = pullResendFrom(input);
    expect(start).toBe("2026-01-02");
    expect(nextResendFrom({ resendFrom: start, windows, fetched: 0 })).toBe("2026-01-02");
    expect(nextResendFrom({ resendFrom: start, windows, fetched: 3 })).toBe("2026-01-02");
    expect(nextResendFrom({ resendFrom: start, windows, fetched: 6 })).toBe("2026-04-05");
    expect(nextResendFrom({ resendFrom: start, windows, fetched: windows.length })).toBeNull();
  });

  it("finds an outage gap only before the capped regular window, never before the oldest writable day", () => {
    const day0 = { asOfDay: "2026-11-27", oldestDay: "2025-10-24" };
    expect(pullOutageGapFrom({ ...day0, lastDataDay: null })).toBeNull();
    expect(pullOutageGapFrom({ ...day0, lastDataDay: "2026-11-26" })).toBeNull();
    // Up to 92 days the regular window itself starts at the day after the last data.
    expect(pullOutageGapFrom({ ...day0, lastDataDay: "2026-08-27" })).toBeNull();
    expect(pullOutageGapFrom({ ...day0, lastDataDay: "2026-08-26" })).toBe("2026-08-27");
    expect(pullWindows({ ...day0, lastDataDay: "2026-08-26", backfillFrom: null, backfillCursor: null }).filter((window) => window.kind === "resend"))
      .toEqual([{ kind: "resend", from: "2026-08-27", to: "2026-08-27" }]);
    // Days the batch writer refuses (older than UTC today − 400) are never planned.
    expect(pullOutageGapFrom({ ...day0, lastDataDay: "2025-06-30" })).toBe("2025-10-24");
    // The owner's earlier re-read day wins; a later one waits inside the gap's re-read.
    expect(pullResendFrom({ ...day0, lastDataDay: "2026-01-01", resendFrom: "2025-12-15" })).toBe("2025-12-15");
    expect(pullResendFrom({ ...day0, lastDataDay: "2026-01-01", resendFrom: "2026-10-01" })).toBe("2026-01-02");
    expect(pullResendFrom({ ...day0, lastDataDay: "2026-11-26", resendFrom: "2026-10-01" })).toBe("2026-10-01");
    expect(pullResendFrom({ ...day0, lastDataDay: "2026-11-26", resendFrom: null })).toBeNull();
  });

  it("fills history newest to oldest after the regular window and resumes from the cursor", () => {
    const fresh = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-11-26", backfillFrom: "2026-06-01", backfillCursor: null });
    expect(span(fresh)).toEqual([
      "regular:2026-11-21..2026-11-27",
      "backfill:2026-10-21..2026-11-20",
      "backfill:2026-09-20..2026-10-20",
      "backfill:2026-08-20..2026-09-19",
      "backfill:2026-07-20..2026-08-19",
      "backfill:2026-06-19..2026-07-19",
      "backfill:2026-06-01..2026-06-18",
    ]);
    const resumed = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-11-26", backfillFrom: "2026-06-01", backfillCursor: "2026-08-20" });
    expect(span(resumed)).toEqual([
      "regular:2026-11-21..2026-11-27",
      "backfill:2026-07-20..2026-08-19",
      "backfill:2026-06-19..2026-07-19",
      "backfill:2026-06-01..2026-06-18",
    ]);
    const done = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-11-26", backfillFrom: "2026-06-01", backfillCursor: "2026-06-01" });
    expect(span(done)).toEqual(["regular:2026-11-21..2026-11-27"]);
  });

  it("combines an outage with backfill chunks without a gap or an overlap", () => {
    const windows = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-10-08", backfillFrom: "2026-09-01", backfillCursor: null });
    expect(span(windows)).toEqual([
      "regular:2026-10-09..2026-11-08",
      "regular:2026-11-09..2026-11-27",
      "backfill:2026-09-08..2026-10-08",
      "backfill:2026-09-01..2026-09-07",
    ]);
  });

  it("chunks windows by a smaller maxWindowDays option and refuses one above 31", () => {
    const windows = pullWindows({ asOfDay: "2026-11-27", lastDataDay: "2026-11-10", backfillFrom: "2026-11-01", backfillCursor: null, maxWindowDays: 7 });
    expect(span(windows)).toEqual([
      "regular:2026-11-11..2026-11-17",
      "regular:2026-11-18..2026-11-24",
      "regular:2026-11-25..2026-11-27",
      "backfill:2026-11-04..2026-11-10",
      "backfill:2026-11-01..2026-11-03",
    ]);
    expect(() => pullWindows({ asOfDay: "2026-11-27", lastDataDay: null, backfillFrom: null, backfillCursor: null, maxWindowDays: 32 })).toThrow();
  });

  it("reports backfill progress as days reached over days asked for", () => {
    expect(backfillProgress({ asOfDay: "2026-11-27", lastDataDay: "2026-11-26", backfillFrom: "2026-06-01", backfillCursor: "2026-08-20" }))
      .toEqual({ doneDays: 100, totalDays: 180 });
    expect(backfillProgress({ asOfDay: "2026-11-27", lastDataDay: null, backfillFrom: "2026-06-01", backfillCursor: null }))
      .toEqual({ doneDays: 0, totalDays: 180 });
    expect(backfillProgress({ asOfDay: "2026-11-27", lastDataDay: "2026-11-27", backfillFrom: null, backfillCursor: null })).toBeNull();
  });

  it("does not count the days an outage gap's re-read has not reached as backfilled (review 1a decision 6)", () => {
    // The review's case: backfilled to 2025-12-01, then an outage; the re-read stands at 2026-04-05 and the gap ends 08-27.
    const unread: string[] = [];
    for (let day = "2026-04-05"; day <= "2026-08-27"; day = addDays(day, 1)) unread.push(day);
    const input = { asOfDay: "2026-11-27", lastDataDay: "2026-11-27", backfillFrom: "2026-06-01", backfillCursor: "2025-12-01" };
    expect(backfillProgress(input)).toEqual({ doneDays: 180, totalDays: 180 });
    // 2026-06-01..2026-08-27 are asked for and not read yet: 88 days.
    expect(backfillProgress(input, unread)).toEqual({ doneDays: 92, totalDays: 180 });
    // Only unread days inside the done range count, each once.
    expect(backfillProgress({ ...input, backfillCursor: "2026-08-20" }, ["2026-08-19", "2026-08-25", "2026-08-25"]))
      .toEqual({ doneDays: 99, totalDays: 180 });
  });

  it("names an outage gap's first and last day (review 1a decision 6)", () => {
    const day0 = { asOfDay: "2026-11-27", oldestDay: "2025-10-24" };
    expect(pullOutageGap({ ...day0, lastDataDay: "2026-01-01" })).toEqual({ from: "2026-01-02", to: "2026-08-27" });
    expect(pullOutageGap({ ...day0, lastDataDay: "2026-08-26" })).toEqual({ from: "2026-08-27", to: "2026-08-27" });
    expect(pullOutageGap({ ...day0, lastDataDay: "2025-06-30" })).toEqual({ from: "2025-10-24", to: "2026-08-27" });
    expect(pullOutageGap({ ...day0, lastDataDay: "2026-08-27" })).toBeNull();
    expect(pullOutageGap({ ...day0, lastDataDay: null })).toBeNull();
  });
});

// Fork (finance) AppsFlyer (doc §8.9): a range of 2 days or less shares AppsFlyer's one-call-a-minute bucket, so the
// provider asks for windows of at least 3 days.
describe("widenPullWindows (AppsFlyer's minimum range)", () => {
  const asOfDay = "2026-11-27";

  it("grows a short window to later days first, then earlier ones, and leaves long windows alone", () => {
    const windows: BusinessPullWindow[] = [
      { kind: "regular", from: "2026-10-27", to: "2026-11-26" },
      { kind: "regular", from: "2026-11-27", to: "2026-11-27" },
      { kind: "resend", from: "2026-08-01", to: "2026-08-01" },
      { kind: "backfill", from: "2026-06-01", to: "2026-06-02" },
    ];
    expect(widenPullWindows(windows, 3, { asOfDay })).toEqual([
      { kind: "regular", from: "2026-10-27", to: "2026-11-26" },
      // Nothing after yesterday: the window grows back.
      { kind: "regular", from: "2026-11-25", to: "2026-11-27" },
      // A resend or backfill window keeps its first day, so the cursors that read first days do not move.
      { kind: "resend", from: "2026-08-01", to: "2026-08-03" },
      { kind: "backfill", from: "2026-06-01", to: "2026-06-03" },
    ]);
    for (const window of widenPullWindows(windows, 3, { asOfDay })) expect(dayDiff(window.to, window.from) + 1).toBeGreaterThanOrEqual(3);
  });

  it("never starts before the oldest day the batch writer accepts, and refuses a size outside 1 to 31", () => {
    const short: BusinessPullWindow[] = [{ kind: "regular", from: "2026-11-27", to: "2026-11-27" }];
    expect(widenPullWindows(short, 3, { asOfDay, oldestDay: "2026-11-26" })).toEqual([{ kind: "regular", from: "2026-11-26", to: "2026-11-27" }]);
    expect(widenPullWindows(short, 1, { asOfDay })).toEqual(short);
    expect(() => widenPullWindows(short, 0, { asOfDay })).toThrow();
    expect(() => widenPullWindows(short, 32, { asOfDay })).toThrow();
    // A real claim: an outage of 33 days ends in a 2-day chunk, which grows back into the chunk before it.
    const outage = pullWindows({ asOfDay, lastDataDay: addDays(asOfDay, -34), backfillFrom: null, backfillCursor: null });
    expect(outage.map((window) => [window.from, window.to])).toEqual([["2026-10-25", "2026-11-24"], ["2026-11-25", "2026-11-27"]]);
    const twoDays = pullWindows({ asOfDay, lastDataDay: addDays(asOfDay, -33), backfillFrom: null, backfillCursor: null });
    expect(widenPullWindows(twoDays, 3, { asOfDay }).map((window) => [window.from, window.to]))
      .toEqual([["2026-10-26", "2026-11-25"], ["2026-11-25", "2026-11-27"]]);
  });
});

describe("monthAlignPullWindows (DigitalOcean's whole months, doc §8.11.4)", () => {
  const months = (windows: readonly BusinessPullWindow[]) => windows.map((window) => `${window.kind}:${window.from}..${window.to}`);

  it("reads this month to yesterday and the previous month every day, oldest first", () => {
    const input = { asOfDay: "2026-12-09", lastDataDay: "2026-12-08", backfillFrom: null, backfillCursor: null };
    expect(months(monthAlignPullWindows(pullWindows(input), input))).toEqual([
      "regular:2026-11-01..2026-11-30",
      "regular:2026-12-01..2026-12-09",
    ]);
    // On the 1st (UTC yesterday is the month's last day) the regular window is that month; the one before is re-read too.
    const first = { asOfDay: "2026-11-30", lastDataDay: "2026-11-29", backfillFrom: null, backfillCursor: null };
    expect(months(monthAlignPullWindows(pullWindows(first), first))).toEqual([
      "regular:2026-10-01..2026-10-31",
      "regular:2026-11-01..2026-11-30",
    ]);
  });

  it("turns backfill chunks into whole months newest first, once each, and stops at the 400-day floor", () => {
    const input = { asOfDay: "2026-12-09", lastDataDay: null, backfillFrom: "2026-06-01", backfillCursor: null, oldestDay: "2025-11-04" };
    const aligned = monthAlignPullWindows(pullWindows(input), input);
    expect(months(aligned)).toEqual([
      "regular:2026-11-01..2026-11-30",
      "regular:2026-12-01..2026-12-09",
      "backfill:2026-10-01..2026-10-31",
      "backfill:2026-09-01..2026-09-30",
      "backfill:2026-08-01..2026-08-31",
      "backfill:2026-07-01..2026-07-31",
      "backfill:2026-06-01..2026-06-30",
    ]);
    // Every window is one month and starts on its 1st, so the backfill cursor stays a month's 1st and never skips one.
    for (const window of aligned) {
      expect(window.from.endsWith("-01"), window.from).toBe(true);
      expect(window.to.slice(0, 7)).toBe(window.from.slice(0, 7));
    }
    const cursor = { ...input, backfillCursor: "2026-09-01" };
    expect(months(monthAlignPullWindows(pullWindows(cursor), cursor)).filter((entry) => entry.startsWith("backfill"))).toEqual([
      "backfill:2026-08-01..2026-08-31",
      "backfill:2026-07-01..2026-07-31",
      "backfill:2026-06-01..2026-06-30",
    ]);
    // A month whose 1st is older than the batch writer's floor cannot be written whole: it is left out.
    const floor = { asOfDay: "2026-12-09", lastDataDay: null, backfillFrom: "2025-11-01", backfillCursor: null, oldestDay: "2025-11-04" };
    expect(months(monthAlignPullWindows(pullWindows(floor), floor)).at(-1)).toBe("backfill:2025-12-01..2025-12-31");
  });

  it("re-reads a re-read request's months oldest first, and keeps the re-read cursor on a month's 1st", () => {
    const input = { asOfDay: "2026-12-09", lastDataDay: "2026-12-08", backfillFrom: null, backfillCursor: null, resendFrom: "2026-08-17" };
    const aligned = monthAlignPullWindows(pullWindows(input), input);
    expect(months(aligned)).toEqual([
      "regular:2026-11-01..2026-11-30",
      "regular:2026-12-01..2026-12-09",
      "resend:2026-08-01..2026-08-31",
      "resend:2026-09-01..2026-09-30",
      "resend:2026-10-01..2026-10-31",
    ]);
    // After a claim read the regular months and August, the cursor is September's 1st; with all read, the re-read is done.
    expect(nextResendFrom({ resendFrom: pullResendFrom(input), windows: aligned, fetched: 3 })).toBe("2026-09-01");
    expect(nextResendFrom({ resendFrom: pullResendFrom(input), windows: aligned, fetched: aligned.length })).toBeNull();
  });
});

describe("reading from the history start (AdMob and DigitalOcean, design note §2.4)", () => {
  it("drops the windows before the start and starts a window across it at it", () => {
    const input = { asOfDay: "2026-12-02", lastDataDay: "2026-11-01", backfillFrom: "2026-12-01", backfillCursor: null };
    const windows = pullWindows(input);
    // The outage reaches back to 2 November; the source owns only its days from 1 December.
    expect(windows.map((window) => `${window.kind}:${window.from}..${window.to}`)).toEqual(["regular:2026-11-02..2026-12-02"]);
    expect(clipPullWindowsToHistory(windows, "2026-12-01")).toEqual([{ kind: "regular", from: "2026-12-01", to: "2026-12-02" }]);
    expect(clipPullWindowsToHistory([{ kind: "backfill", from: "2026-10-01", to: "2026-10-31" }], "2026-12-01")).toEqual([]);
    expect(clipPullWindowsToHistory(windows, null)).toEqual(windows);
  });

  it("never plans a month before the history start's month, not even the previous month", () => {
    const input = { asOfDay: "2026-12-15", lastDataDay: "2026-12-14", backfillFrom: "2026-12-01", backfillCursor: null };
    const aligned = monthAlignPullWindows(pullWindows(input), { ...input, historyFrom: "2026-12-01" });
    expect(aligned).toEqual([{ kind: "regular", from: "2026-12-01", to: "2026-12-15" }]);
    expect(monthAlignPullWindows(pullWindows(input), input).map((window) => window.from)).toEqual(["2026-11-01", "2026-12-01"]);
  });
});
