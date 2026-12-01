/**
 * Fork (finance): the words of a source on Kaynaklar (doc §7.2, draft FinansKaynaklar), shared by the source card and
 * the late banner. Every value goes through the shared formatters; no suffix is attached to a value (§3.3).
 */
import type { BusinessSourceService, BusinessSourceView } from "@paperclipai/shared";
import { serviceReportZone } from "./admob-digitalocean-model";
import { sourceCodeText } from "./finance-errors";
import type { FinanceFormat } from "./finance-format";
import {
  deviceCheckNotice,
  resendShowsProgress,
  sourceCheckBlocked,
  sourceKeyStopped,
  sourceLastCheck,
  type DeviceCheckNotice,
} from "./finance-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface SourceTextContext {
  t: Translate;
  fmt: FinanceFormat;
  /** The finance time zone; times are shown in it. */
  timeZone: string;
  /** Disconnected on this page (the card then says so). */
  disconnected: boolean;
}

export function sourceWayText(source: BusinessSourceView, t: Translate): string {
  if (source.mode === "device_push" && source.device?.deviceName) {
    return t("finance.ways.deviceNamed", { device: source.device.deviceName });
  }
  return t(`finance.ways.${source.mode}`);
}

export function sourceKeyText(source: BusinessSourceView, t: Translate): string {
  switch (source.mode) {
    case "server_pull":
      return t(source.secret?.configured ? "finance.card.key.vault" : "finance.card.key.missing");
    case "device_push":
      return t(
        source.device?.keyState === "active" || source.device?.keyState === "pending"
          ? "finance.card.key.device"
          : "finance.card.key.deviceMissing",
      );
    case "manual":
      return t("finance.card.key.none");
    default:
      return t("finance.card.key.internal");
  }
}

export function sourceScheduleText(source: BusinessSourceView, t: Translate): string | null {
  const schedule = source.schedule;
  switch (schedule.kind) {
    case "server_daily":
      return t("finance.card.schedule.server", { time: schedule.localTime });
    case "device_daily":
      return t("finance.card.schedule.device", { time: schedule.utcTime });
    case "continuous":
      return t("finance.card.schedule.continuous");
    default:
      return source.service === "manual_expenses"
        ? t("finance.card.schedule.manualExpenses")
        : t("finance.card.schedule.manualIncome");
  }
}

/** "son veri bugün 07:02", or with the data day ("son veri günü 24 Kas · geldi 25 Kas 05:08", §11.4 #38). */
function arrivalText(source: BusinessSourceView, ctx: SourceTextContext, withDataDay: boolean): string {
  const { t, fmt, timeZone } = ctx;
  if (!source.lastSuccessAt) return t("finance.card.noData");
  const when = fmt.when(source.lastSuccessAt, timeZone);
  if (withDataDay && source.lastDataDay) return t("finance.card.lastDataDay", { day: fmt.day(source.lastDataDay), when });
  return t("finance.card.lastData", { when });
}

function coverageText(source: BusinessSourceView, ctx: SourceTextContext): string | null {
  if (!source.coverage || source.coverage.daysSoFar <= 0) return null;
  return ctx.t("finance.card.coverage", {
    done: ctx.fmt.count(source.coverage.daysWithData),
    total: ctx.fmt.count(source.coverage.daysSoFar),
  });
}

/** What a late source is missing: "26–27 Kas eksik · son veri günü 25 Kas · geldi 25 Kas 05:08". */
export function sourceLateText(source: BusinessSourceView, ctx: SourceTextContext): string {
  const parts: string[] = [];
  const missing = source.coverage?.missingDays ?? [];
  if (missing.length > 0) parts.push(ctx.t("finance.card.missing", { days: ctx.fmt.days(missing) }));
  parts.push(arrivalText(source, ctx, true));
  return parts.join(" · ");
}

/**
 * A late source in a task's text: absolute days only, because "bugün" would be wrong once the task is read later.
 * "Apple Ads · Örnek uygulama A: 26–27 Kas eksik · son veri günü 25 Kas."
 */
export function sourceLateTaskLine(source: BusinessSourceView, ctx: SourceTextContext): string {
  const parts: string[] = [];
  const missing = source.coverage?.missingDays ?? [];
  if (missing.length > 0) parts.push(ctx.t("finance.card.missing", { days: ctx.fmt.days(missing) }));
  parts.push(
    source.lastDataDay
      ? ctx.t("finance.card.lastDataDayOnly", { day: ctx.fmt.day(source.lastDataDay) })
      : ctx.t("finance.card.noData"),
  );
  return ctx.t("finance.sources.lateBanner.detail", { name: source.name, text: parts.join(" · ") });
}

/**
 * A device source's last check when it failed (decision 12(a)): `kept` = `read_failed` on an activated key, the source
 * keeps sending; `failed` = the key waits for a passing check. Only while the source has a key at all.
 */
export function sourceCheckNotice(source: BusinessSourceView): DeviceCheckNotice | null {
  if (source.mode !== "device_push" || source.displayStatus === "not_connected") return null;
  return deviceCheckNotice(sourceLastCheck(source));
}

/**
 * A failed check stopped a source that had been sending: it reads "Gönderim durdu" and its card is drawn as failed.
 * Before its first data the same check reads "Kontrol geçmedi" (the setup is still going). D2: a stopped source the
 * server shows as "Hata" reads "Gönderim durdu" too. The rule is `sourceKeyStopped` (the card's re-setup note uses it).
 */
export function sourceCheckStopped(source: BusinessSourceView): boolean {
  return sourceKeyStopped(source);
}

/** D8: "Son kontrol: bugün 05:02 · geçti" when the card carries the time of the device's last check; else null. */
export function sourceLastCheckLine(source: BusinessSourceView, ctx: SourceTextContext): string | null {
  if (source.displayStatus === "not_connected") return null;
  const check = sourceLastCheck(source);
  if (!check?.at) return null;
  return ctx.t(check.passed ? "finance.card.lastCheck.passed" : "finance.card.lastCheck.failed", {
    when: ctx.fmt.when(check.at, ctx.timeZone),
  });
}

/** The status line next to the pill (§7.2 statuses in words). */
export function sourceStatusText(source: BusinessSourceView, ctx: SourceTextContext): string {
  const { t } = ctx;
  switch (source.displayStatus) {
    case "not_connected":
      if (ctx.disconnected) {
        return t(source.mode === "device_push" ? "finance.card.disconnectedDevice" : "finance.card.disconnectedServer");
      }
      return t("finance.card.notConnected");
    case "setting_up": {
      const notice = sourceCheckNotice(source);
      if (notice?.kind === "failed") {
        const reason = sourceCodeText(notice.code, null, t);
        return t(sourceCheckStopped(source) ? "finance.card.checkStopped" : "finance.card.checkFailed", { reason });
      }
      return t(source.mode === "device_push" ? "finance.card.settingUpDevice" : "finance.card.settingUpServer");
    }
    case "error":
      // D2: a check that stopped the device key reads as stopped, with the check code's text.
      if (sourceCheckStopped(source)) {
        return t("finance.card.checkStopped", { reason: sourceCodeText(source.statusCode, null, t) });
      }
      // Fork (finance) AdMob/DigitalOcean: a service's own wording of a code (AdMob: "Google'a yeniden bağlan").
      return sourceCodeText(source.statusCode, source.message, t, source.service);
    case "late":
      return sourceLateText(source, ctx);
    default: {
      const parts: string[] = [];
      if (source.displayStatus === "expiring" && source.expiresInDays !== null) {
        parts.push(t("finance.card.expiresIn", { count: source.expiresInDays }));
      }
      const schedule = sourceScheduleText(source, t);
      if (schedule) parts.push(schedule);
      if (source.mode !== "internal" && source.mode !== "manual") parts.push(arrivalText(source, ctx, false));
      const coverage = coverageText(source, ctx);
      if (coverage) parts.push(coverage);
      return parts.join(" · ");
    }
  }
}

export function sourceBringsText(source: BusinessSourceView, ctx: SourceTextContext): string {
  const { t, fmt } = ctx;
  const base = t(`finance.card.brings.${source.service}`);
  if (!source.monthTotals) return base;
  if (source.service === "manual_expenses") {
    const count = source.monthTotals.entryCount;
    return `${base} ${t("finance.card.monthEntries", { count, entries: fmt.count(count) })}`;
  }
  if (source.service === "manual_income" || source.service === "paperclip_costs") {
    return `${base} ${t("finance.card.monthTotal", { amount: fmt.money(source.monthTotals.usdCents) })}`;
  }
  return base;
}

/** Fork (finance) AdMob/DigitalOcean: where the owner takes the access back after "Bağlantıyı kes". */
const SERVER_REVOKE_TEXTS: Partial<Record<BusinessSourceService, string>> = {
  admob: "financeAdmob.card.revoke",
  digitalocean: "financeDigitalocean.card.revoke",
};

/**
 * Fork (finance) AppsFlyer, AdMob: "Gün sınırı: UTC" or "Gün sınırı: Los Angeles", for a service whose report days are
 * not the finance time zone's (`BUSINESS_SOURCE_REPORT_TIME_ZONES`); null otherwise.
 */
export function sourceDayBoundaryText(service: BusinessSourceService, t: Translate): string | null {
  const zone = serviceReportZone(service);
  return zone ? t("finance.card.dayBoundary", { zone }) : null;
}

/** Amber notes under the card: what happens next, and what the owner still does at the provider. */
export function sourceWarnings(source: BusinessSourceView, ctx: SourceTextContext): string[] {
  const { t, fmt, timeZone } = ctx;
  const list: string[] = [];
  const device = source.mode === "device_push";
  if (ctx.disconnected && source.displayStatus === "not_connected") {
    // §7.5: the provider key stays valid at the provider until its API user is removed (Apple Ads by name).
    list.push(
      t(
        !device
          ? SERVER_REVOKE_TEXTS[source.service] ?? "finance.card.warn.revokeServer"
          : source.service === "apple_ads"
            ? "finance.card.warn.revokeDeviceApple"
            : "finance.card.warn.revokeDevice",
      ),
    );
  }
  if (source.displayStatus === "late") {
    if (device) list.push(t("finance.card.warn.lateDevice"));
    else if (source.failureCount > 0) list.push(t("finance.card.warn.failures", { count: source.failureCount }));
    else list.push(t("finance.card.warn.lateServer"));
  }
  if (source.displayStatus === "expiring" && source.expiresAt) {
    const day = fmt.dayOf(source.expiresAt, timeZone);
    if (day) list.push(t(device ? "finance.card.warn.expiringDevice" : "finance.card.warn.expiringServer", { day: fmt.day(day) }));
  }
  // The device's last check (decision 12(a)): `read_failed` on an activated key is only a warning; a check that left
  // the key waiting says what to fix before "Tekrar kontrol et". The card carries no check time (the setup screen does).
  const notice = sourceCheckNotice(source);
  const apple = source.service === "apple_ads";
  if (notice?.kind === "kept") {
    list.push(t(apple ? "finance.card.warn.checkReadFailedApple" : "finance.card.warn.checkReadFailed"));
  } else if (notice?.kind === "failed" && sourceCheckBlocked(source) && notice.code !== "read_failed") {
    list.push(t(apple ? "finance.card.warn.checkStoppedApple" : "finance.card.warn.checkStopped"));
  }
  // Fork (finance) AppsFlyer (doc §8.9): its card states its UTC day boundary already (`providerApp`), so no warning.
  // Fork (finance) AdMob/DigitalOcean: the same for every service with its own report zone (Los Angeles days, UTC months).
  if (
    source.providerLocks?.timeZoneDiffersFromFinance
    && source.providerLocks.timeZone
    && !source.providerApp
    && serviceReportZone(source.service) === null
  ) {
    list.push(t("finance.card.warn.timeZone", { timeZone: source.providerLocks.timeZone }));
  }
  return list;
}

/**
 * A re-read on the card ("Şu günden yeniden çek", `source.resend`): both kinds count the days read again once some are
 * (a server pull pull by pull, a device chunk by chunk); before that a server pull waits in line and a device waits for
 * its next send.
 */
export function sourceResendText(
  source: Pick<BusinessSourceView, "mode">,
  resend: NonNullable<BusinessSourceView["resend"]>,
  ctx: Pick<SourceTextContext, "t" | "fmt">,
): string {
  const { t, fmt } = ctx;
  const day = fmt.day(resend.from);
  const device = source.mode === "device_push";
  if (!resendShowsProgress(resend)) return t(device ? "finance.card.resend.waitingDevice" : "finance.card.resend.waitingServer", { day });
  return t(device ? "finance.card.resend.progressDevice" : "finance.card.resend.progress", {
    day,
    done: fmt.count(resend.doneDays),
    total: fmt.count(resend.totalDays),
  });
}

/** The day strip's text alternative: "Kasım 2026: 27 günün 25 günü tam; 26–27 Kas eksik". */
export function sourceStripLabel(source: BusinessSourceView, month: string, ctx: SourceTextContext): string {
  const coverage = source.coverage;
  if (!coverage) return "";
  const values = {
    month: ctx.fmt.month(month),
    done: ctx.fmt.count(coverage.daysWithData),
    total: ctx.fmt.count(coverage.daysSoFar),
  };
  return coverage.missingDays.length > 0
    ? ctx.t("finance.card.strip.labelMissing", { ...values, missing: ctx.fmt.days(coverage.missingDays) })
    : ctx.t("finance.card.strip.label", values);
}
