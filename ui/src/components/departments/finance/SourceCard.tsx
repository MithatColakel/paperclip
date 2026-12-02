import { useState, type CSSProperties } from "react";
import {
  AlertTriangle,
  Bot,
  CalendarDays,
  ChartLine,
  CircleDollarSign,
  Database,
  Download,
  FileText,
  Globe,
  Hourglass,
  KeyRound,
  Laptop,
  Megaphone,
  Pencil,
  RotateCcw,
  Server,
  ShieldCheck,
  Smartphone,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { BusinessDay, BusinessMonth, BusinessSourceService, BusinessSourceView } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { DayStrip } from "./DayStrip";
import { DigitaloceanSourceBlock } from "./DigitaloceanSourceParts";
import type { ReplacedKeyOption } from "./admob-digitalocean-model";
import { ErrorNote, SourceStatusPill, ToneBox } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import {
  dayStripCells,
  financeTabPath,
  financeToneIconColor,
  resendShowsProgress,
  sourceCanDisconnect,
  sourceFlowPath,
  sourceResendProgress,
  sourceShowsPill,
} from "./finance-model";
import {
  sourceBringsText,
  sourceCheckStopped,
  sourceDayBoundaryText,
  sourceKeyText,
  sourceLastCheckLine,
  sourceResendText,
  sourceScheduleText,
  sourceStatusText,
  sourceStripLabel,
  sourceWarnings,
  sourceWayText,
  type SourceTextContext,
} from "./source-text";

const SERVICE_ICON: Record<BusinessSourceService, LucideIcon> = {
  adapty: ChartLine,
  apple_ads: Megaphone,
  meta_ads: Megaphone,
  google_ads: Megaphone,
  tiktok_ads: Megaphone,
  manual_income: Smartphone,
  manual_expenses: FileText,
  paperclip_costs: Bot,
  app_store_payouts: FileText,
  appsflyer: Megaphone, // Fork (finance) AppsFlyer (doc §8.9).
  admob: CircleDollarSign, // Fork (finance) AdMob/DigitalOcean (doc §8.10): in-app ad income.
  digitalocean: Server, // Fork (finance) AdMob/DigitalOcean (doc §8.11): server cost.
};

const WAY_ICON: Record<BusinessSourceView["mode"], LucideIcon> = {
  server_pull: Download,
  device_push: Laptop,
  manual: Pencil,
  internal: Database,
};

/**
 * Fork (finance): one source on Kaynaklar (doc §11.1, draft FinansKaynaklar): name, how its numbers arrive, where its
 * key lives, its status, what it brings, the month's day strip, warnings and the actions. "Bağlantıyı kes" is one
 * step and final; a disconnected source is connected again through its flow (no "Geri al", §11.4 #2). Owners may ask a
 * connected or failed source to read its numbers again from a day ("Şu günden yeniden çek"); the card then shows that
 * re-read's progress. A device source whose key works, or whose failed check stopped it (D2: "Hata", "Gönderim
 * durdu"), offers "Tekrar kontrol et": a fixed task for the device's agent that runs the kit's check again (decision
 * 12(a), 2026-11-28). The device's last check shows with its time and result (D8: "Son kontrol: … · geçti"). During a
 * re-setup the card offers no re-check: it says a new setup runs and links to the setup page (decision 2, round 6).
 * Fork (finance) AppsFlyer (doc §8.9): an AppsFlyer card names its app (the id the owner typed, and its name and
 * currency once "Dene" read them) and says its days end at midnight UTC. Fork (finance) AdMob/DigitalOcean (doc §8.10,
 * §8.11): an AdMob card does the same with its Los Angeles days; a DigitalOcean card names its projects, the manual
 * invoice it replaces, its UTC months and this and last month's amounts, and lets the owner change the projects and
 * the invoice (`digitalocean.edit`).
 */
export function SourceCard({
  source,
  month,
  timeZone,
  disconnected,
  disconnecting,
  disconnectError,
  onDisconnect,
  onResend = null,
  resendRequestedFrom = null,
  onRecheck = null,
  rechecking = false,
  recheckAsked = false,
  recheckError = null,
  resetup = null,
  digitalocean = null,
  onArchive = null,
  archiving = false,
  archiveError = null,
}: {
  source: BusinessSourceView;
  month: BusinessMonth;
  timeZone: string;
  /** Disconnected on this page: the card says so and reminds about the provider. */
  disconnected: boolean;
  disconnecting: boolean;
  disconnectError: unknown;
  onDisconnect: () => void;
  /** Opens "Şu günden yeniden çek"; null hides the action (not an owner, or the source has nothing to read again). */
  onResend?: (() => void) | null;
  /** The first day of a re-read requested on this page, until the card's own progress tells more. */
  resendRequestedFrom?: BusinessDay | null;
  /** "Tekrar kontrol et"; null hides it (not an owner, or not a device source whose check can run again). */
  onRecheck?: (() => void) | null;
  rechecking?: boolean;
  /** A re-check task was opened from this page and its result has not arrived yet. */
  recheckAsked?: boolean;
  /** Why the re-check could not open, as text (the page maps the refusal). */
  recheckError?: string | null;
  /**
   * Decision 2: a re-setup runs beside a key of an earlier setup (`keepsSending`: that key still sends); the card links
   * to the setup page, where the new key is checked, instead of offering "Tekrar kontrol et".
   */
  resetup?: { keepsSending: boolean } | null;
  /**
   * Fork (finance) AdMob/DigitalOcean: a DigitalOcean card's choices of the manual recurring invoice it replaces (the
   * company's `servers:` keys) and, for owners, where its projects and invoice are changed.
   */
  digitalocean?: { options: readonly ReplacedKeyOption[]; edit: { companyId: string } | null } | null;
  /** Fork (owner 2026-12-03) "Kaynağı kaldır" after an inline confirmation; null hides it (not an owner, or it takes data). */
  onArchive?: (() => void) | null;
  archiving?: boolean;
  archiveError?: unknown;
}) {
  const [confirmArchive, setConfirmArchive] = useState(false);
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const ctx: SourceTextContext = { t, fmt, timeZone, disconnected };
  const Icon = SERVICE_ICON[source.service] ?? FileText;
  const WayIcon = WAY_ICON[source.mode] ?? Database;
  const flow = sourceFlowPath(source);
  const late = source.displayStatus === "late";
  // A failed check that stopped a sending device source is drawn like an error (its pill stays the server's status).
  const failed = source.displayStatus === "error" || sourceCheckStopped(source);
  const notConnected = source.displayStatus === "not_connected";
  const cells = source.mode === "manual" ? [] : dayStripCells(source.coverage, month);
  const notes = sourceWarnings(source, ctx);
  // D8: the device's last check, with its time and result, when the card carries them.
  const lastCheckLine = sourceLastCheckLine(source, ctx);
  const reminders = source.service === "manual_expenses" ? source.reminders ?? [] : [];
  const entriesPath = financeTabPath("entries");
  const manualEntryPath =
    entriesPath && source.mode === "manual"
      ? `${entriesPath}?new=${source.service === "manual_income" ? "income" : "expense"}`
      : null;
  const canDisconnect = sourceCanDisconnect(source);
  const resend = sourceResendProgress(source);
  const resendPercent = resend && resend.totalDays > 0 ? Math.min(100, Math.round((resend.doneDays / resend.totalDays) * 100)) : 0;
  const resendText = resend
    ? sourceResendText(source, resend, ctx)
    : resendRequestedFrom
      ? t(source.mode === "device_push" ? "finance.card.resend.requestedDevice" : "finance.card.resend.requestedServer", {
          day: fmt.day(resendRequestedFrom),
        })
      : null;
  const cardStyle: CSSProperties | undefined = late
    ? { borderColor: "var(--status-task-todo)" }
    : failed
      ? { borderColor: "var(--status-task-blocked)" }
      : undefined;

  return (
    <article
      data-finance-source={source.id}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4"
      style={cardStyle}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
            <Icon className="size-4 text-muted-foreground" />
          </span>
          <h3 className="min-w-0 flex-1 text-sm font-semibold leading-snug text-foreground">{source.name}</h3>
        </div>
        <div className="flex flex-col gap-1.5 text-(length:--text-compact) leading-snug">
          <span className="flex items-start gap-1.5 font-semibold text-foreground">
            <WayIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0">{sourceWayText(source, t)}</span>
          </span>
          <span className="flex items-start gap-1.5 text-muted-foreground">
            <KeyRound aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0">{sourceKeyText(source, t)}</span>
          </span>
          {source.providerApp ? (
            <span data-finance-provider-app="" className="flex items-start gap-1.5 text-muted-foreground">
              <Globe aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="flex min-w-0 flex-col">
                <span className="break-all">{t("financeAttribution.card.appId", { appId: source.providerApp.appId })}</span>
                {source.providerApp.appName && source.providerApp.currency ? (
                  <span>{t("financeAttribution.card.appName", { name: source.providerApp.appName, currency: source.providerApp.currency })}</span>
                ) : source.providerApp.appName ? (
                  <span>{t("financeAttribution.card.appNameOnly", { name: source.providerApp.appName })}</span>
                ) : source.providerApp.currency ? (
                  <span>{t("financeAttribution.card.currencyOnly", { currency: source.providerApp.currency })}</span>
                ) : null}
                <span>{sourceDayBoundaryText(source.service, t)}</span>
              </span>
            </span>
          ) : null}
          {source.digitalocean ? (
            <DigitaloceanSourceBlock source={source} options={digitalocean?.options ?? []} edit={digitalocean?.edit ?? null} />
          ) : null}
          {sourceShowsPill(source) ? (
            <span
              data-finance-status-line=""
              className={cn("flex flex-wrap items-start gap-1.5", late || failed ? "text-foreground" : "text-muted-foreground")}
            >
              <SourceStatusPill status={source.displayStatus} />
              <span className={cn("min-w-0", (late || failed) && "font-medium")}>{sourceStatusText(source, ctx)}</span>
            </span>
          ) : reminders.length > 0 ? (
            <span data-finance-status-line="" className="flex items-start gap-1.5 font-medium text-foreground">
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0"
                style={{ color: financeToneIconColor("warn") }}
              />
              <span className="min-w-0">
                {t("finance.card.reminders", {
                  count: reminders.length,
                  vendors: reminders.map((reminder) => reminder.vendor).join(", "),
                })}
              </span>
            </span>
          ) : (
            <span data-finance-status-line="" className="flex items-start gap-1.5 text-muted-foreground">
              <CalendarDays aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0">{sourceScheduleText(source, t)}</span>
            </span>
          )}
          {lastCheckLine ? (
            <span data-finance-last-check-line="" className="flex items-start gap-1.5 text-muted-foreground">
              <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0">{lastCheckLine}</span>
            </span>
          ) : null}
        </div>
      </div>

      <p className="border-t border-border pt-2.5 text-(length:--text-compact) leading-snug text-muted-foreground">
        {sourceBringsText(source, ctx)}
      </p>

      {cells.length > 0 ? <DayStrip cells={cells} label={sourceStripLabel(source, month, ctx)} /> : null}

      {notes.length > 0 ? (
        <ToneBox tone="warn" className="flex flex-col gap-1 px-2.5 py-2 text-(length:--text-compact) leading-snug">
          {notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </ToneBox>
      ) : null}

      {resendText ? (
        <div
          role="status"
          data-finance-resend={resend ? "progress" : "requested"}
          className="flex flex-col gap-1.5 rounded-lg border border-border bg-background px-2.5 py-2 text-(length:--text-compact) leading-snug text-foreground"
        >
          <span className="flex items-start gap-1.5">
            <RotateCcw aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0">{resendText}</span>
          </span>
          {resendShowsProgress(resend) ? (
            <div aria-hidden="true" className="h-1.5 rounded-full bg-muted">
              <div className="h-1.5 rounded-full bg-foreground" style={{ width: `${resendPercent}%` }} />
            </div>
          ) : null}
        </div>
      ) : null}

      {recheckAsked ? (
        <p
          role="status"
          data-finance-recheck="asked"
          className="flex items-start gap-1.5 rounded-lg border border-border bg-background px-2.5 py-2 text-(length:--text-compact) leading-snug text-foreground"
        >
          <Hourglass aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0">{t("finance.card.recheck.asked")}</span>
        </p>
      ) : null}

      {resetup && flow ? (
        <p
          role="status"
          data-finance-resetup={resetup.keepsSending ? "keeps-sending" : ""}
          className="flex items-start gap-1.5 rounded-lg border border-border bg-background px-2.5 py-2 text-(length:--text-compact) leading-snug text-foreground"
        >
          <Wrench aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            {t(resetup.keepsSending ? "finance.card.resetup.keepsSending" : "finance.card.resetup.text")}{" "}
            <Link to={flow} className="font-medium underline underline-offset-4">
              {t("finance.card.resetup.open")}
            </Link>
          </span>
        </p>
      ) : null}

      {recheckError ? <ErrorNote>{recheckError}</ErrorNote> : null}
      {disconnectError ? <ErrorNote>{financeErrorText(disconnectError, t)}</ErrorNote> : null}
      {archiveError ? <ErrorNote>{financeErrorText(archiveError, t)}</ErrorNote> : null}
      {onArchive && confirmArchive ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-finance-archive-confirm="">
          <span className="text-muted-foreground">{t("finance.card.archiveNote")}</span>
          <Button type="button" size="sm" variant="destructive" disabled={archiving} onClick={onArchive}>
            {archiving ? t("finance.card.actions.archiving") : t("finance.card.actions.archiveConfirm")}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={archiving} onClick={() => setConfirmArchive(false)}>
            {t("finance.card.actions.archiveCancel")}
          </Button>
        </div>
      ) : null}

      {flow || canDisconnect || manualEntryPath || onResend || onRecheck || onArchive ? (
        <div className="mt-auto flex flex-wrap items-center gap-2">
          {flow ? (
            <Button asChild size="sm" variant={notConnected ? "default" : "outline"}>
              <Link to={flow}>
                {notConnected
                  ? t("finance.card.actions.connect")
                  : t(source.mode === "device_push" ? "finance.card.actions.openDevice" : "finance.card.actions.openKey")}
              </Link>
            </Button>
          ) : null}
          {onRecheck ? (
            <Button type="button" size="sm" variant="outline" disabled={rechecking} onClick={onRecheck}>
              {rechecking ? t("finance.card.actions.rechecking") : t("finance.card.actions.recheck")}
            </Button>
          ) : null}
          {onResend ? (
            <Button type="button" size="sm" variant="outline" onClick={onResend}>
              {t("finance.card.actions.resend")}
            </Button>
          ) : null}
          {manualEntryPath ? (
            <Button asChild size="sm" variant="outline">
              <Link to={manualEntryPath}>
                {t(source.service === "manual_income" ? "finance.card.actions.income" : "finance.card.actions.expense")}
              </Link>
            </Button>
          ) : null}
          {canDisconnect ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="text-destructive"
              disabled={disconnecting}
              onClick={onDisconnect}
            >
              {disconnecting ? t("finance.card.actions.disconnecting") : t("finance.card.actions.disconnect")}
            </Button>
          ) : null}
          {onArchive && !confirmArchive ? (
            <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirmArchive(true)}>
              {t("finance.card.actions.archive")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
