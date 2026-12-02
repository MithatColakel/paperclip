import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, Clock, FileText, KeyRound, Laptop, Lock, Plug, Plus, Repeat } from "lucide-react";
import type { BusinessDay, BusinessGoogleOauthResult, BusinessSourceService, BusinessSourceView } from "@paperclipai/shared";
import { Link, useNavigate, useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { AddSourceDialog, type CreatableSourceService } from "../../../components/departments/finance/AddSourceDialog";
// Fork (finance) AdMob/DigitalOcean (doc §8.10, §8.11): Google's unknown sign-in lands here; DigitalOcean's invoice choices.
import { GoogleOauthNotice } from "../../../components/departments/finance/AdmobKeyFlowParts";
import {
  GOOGLE_RESULT_PARAM,
  googleOauthResultParam,
  replacedKeyOptions,
} from "../../../components/departments/finance/admob-digitalocean-model";
import { ErrorNote, SideSection, ToneBox } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { MonthCloseSection } from "../../../components/departments/finance/MonthCloseLink";
import { ResendDialog } from "../../../components/departments/finance/ResendDialog";
import { SourceCard } from "../../../components/departments/finance/SourceCard";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { useFinanceFormat } from "../../../components/departments/finance/finance-format";
import {
  sourceCanArchive,
  FINANCE_ADD_SOURCE_PARAM,
  dayStripCells,
  financeAddSourceParam,
  financeHueStyle,
  financeOffForOwner,
  financeTabPath,
  financeToneIconColor,
  lateRuleHours,
  parseFinanceMonth,
  sourceCanResend,
  sourceCheckSignature,
  sourceFlowPath,
  sourceRecheckNeedsOpenSetup,
  sourceRecheckOffer,
  sourceResendProgress,
  sourcesOffTileNote,
  sourcesPageRefreshes,
  summarizeSources,
} from "../../../components/departments/finance/finance-model";
import {
  sourceLateTaskLine,
  sourceLateText,
  type SourceTextContext,
} from "../../../components/departments/finance/source-text";
import { useDialogActions } from "../../../context/DialogContext";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

/** Card order on the page: connections first (as in the draft), typed-in sources, then Paperclip's own record. */
const SERVICE_ORDER: readonly BusinessSourceService[] = [
  "adapty",
  "apple_ads",
  "meta_ads",
  "google_ads",
  "tiktok_ads",
  // Fork (finance) AppsFlyer, AdMob/DigitalOcean: connections too, before the typed-in sources.
  "appsflyer",
  "admob",
  "digitalocean",
  "app_store_payouts",
  "manual_income",
  "manual_expenses",
  "paperclip_costs",
];

function orderSources(sources: readonly BusinessSourceView[]): BusinessSourceView[] {
  const rank = (source: BusinessSourceView) => {
    const index = SERVICE_ORDER.indexOf(source.service);
    return index === -1 ? SERVICE_ORDER.length : index;
  };
  return [...sources].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

function withMonth(params: URLSearchParams, month: string | null): URLSearchParams {
  const next = new URLSearchParams(params);
  if (month) next.set("month", month);
  else next.delete("month");
  return next;
}

/** "Tekrar kontrol et" found no setup to run the check for (a device source always has one; kept for safety). */
class RecheckWithoutSetup extends Error {}

function without<T>(record: Readonly<Record<string, T>>, id: string): Readonly<Record<string, T>> {
  if (!(id in record)) return record;
  const next = { ...record };
  delete next[id];
  return next;
}

function Tile({
  tileKey,
  label,
  value,
  note,
  valueColor,
  icon,
}: {
  tileKey: string;
  label: string;
  value: string;
  note: string;
  valueColor?: string;
  icon?: ReactNode;
}) {
  return (
    <div data-finance-tile={tileKey} className="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-5 py-4">
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="text-2xl font-semibold text-foreground" style={valueColor ? { color: valueColor } : undefined}>
        {value}
      </span>
      <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{note}</span>
    </div>
  );
}

function RuleRow({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 border-t border-border py-2.5 text-(length:--text-compact) leading-relaxed text-foreground">
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground">
        {icon}
      </span>
      <span>{children}</span>
    </div>
  );
}

function WhoRow({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col gap-0.5 border-t border-border py-2.5">
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{text}</span>
    </div>
  );
}

type SourceCardProps = Parameters<typeof SourceCard>[0];

/**
 * One card with its "Tekrar kontrol et" offer. Decision 2 (round 6): when a device source holds a key of an earlier
 * setup and has an open setup, the card first reads that setup (`GET /sources/:id/setup`, the cache the setup page
 * shares). While it is a re-setup that has not activated its key, the card offers no re-check and links to the setup
 * page, where the new key is checked; a setup it could not read is said with its reason, and nothing is offered.
 */
function SourceCardSlot({
  companyId,
  owner,
  onRecheck,
  recheckError,
  ...card
}: Omit<SourceCardProps, "onRecheck" | "resetup"> & { companyId: string; owner: boolean; onRecheck: () => void }) {
  const { t } = useForkTranslation();
  const source = card.source;
  const needsSetup = owner && sourceRecheckNeedsOpenSetup(source);
  const setupQuery = useQuery({
    queryKey: queryKeys.businessFinance.sourceSetup(companyId, source.id),
    queryFn: () => businessFinanceApi.sourceSetup(companyId, source.id),
    enabled: needsSetup,
  });
  const offer = owner ? sourceRecheckOffer(source, setupQuery.isSuccess ? setupQuery.data.setup : undefined) : "none";
  const setupError =
    needsSetup && setupQuery.isError
      ? t("finance.card.resetup.loadError", { reason: financeErrorText(setupQuery.error, t) })
      : null;
  return (
    <SourceCard
      {...card}
      onRecheck={offer === "recheck" ? onRecheck : null}
      resetup={offer === "resetup" ? { keepsSending: source.device?.keyState === "active" } : null}
      recheckError={recheckError ?? setupError}
    />
  );
}

function SourcesView({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { openNewIssue } = useDialogActions();
  const listId = useId();
  const howToId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const month = parseFinanceMonth(searchParams.get("month"));
  const [adding, setAdding] = useState<{ service: CreatableSourceService | null } | null>(null);
  // Fork (finance, owner request 2026-11-30): `?add=<service>` (an optional connection's "Bağla" in a room, an approved
  // request without a source) opens "Kaynak ekle" on that service once; the address drops it so closing stays closed.
  const addParam = financeAddSourceParam(searchParams.get(FINANCE_ADD_SOURCE_PARAM));
  useEffect(() => {
    if (!addParam) return;
    setAdding({ service: addParam });
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete(FINANCE_ADD_SOURCE_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [addParam, setSearchParams]);
  // Fork (finance) AdMob/DigitalOcean: a Google sign-in Paperclip could not place (an unknown or expired state) comes back
  // here with `?google=state_invalid`; it is said once and dropped from the address.
  const googleParam = searchParams.get(GOOGLE_RESULT_PARAM);
  const [googleResult, setGoogleResult] = useState<BusinessGoogleOauthResult | null>(() => googleOauthResultParam(googleParam));
  useEffect(() => {
    if (googleParam === null) return;
    setGoogleResult(googleOauthResultParam(googleParam));
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete(GOOGLE_RESULT_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [googleParam, setSearchParams]);
  const [disconnected, setDisconnected] = useState<ReadonlySet<string>>(() => new Set());
  const [disconnectErrors, setDisconnectErrors] = useState<Readonly<Record<string, unknown>>>({});
  // Fork (owner 2026-12-03) "Kaynağı kaldır": why a removal failed, per source.
  const [archiveErrors, setArchiveErrors] = useState<Readonly<Record<string, unknown>>>({});
  // "Şu günden yeniden çek": the source whose dialog is open, and the first day asked on this page per source.
  const [resending, setResending] = useState<BusinessSourceView | null>(null);
  const [resendRequested, setResendRequested] = useState<Readonly<Record<string, BusinessDay>>>({});
  // "Tekrar kontrol et" on device cards: per source, what the card showed of its last check when the re-check was asked
  // here (a change means a result arrived), and why one could not open.
  const [recheckAsked, setRecheckAsked] = useState<Readonly<Record<string, string>>>({});
  const [recheckErrors, setRecheckErrors] = useState<Readonly<Record<string, unknown>>>({});

  const sourcesQuery = useQuery({
    queryKey: queryKeys.businessFinance.sources(companyId, month),
    queryFn: () => businessFinanceApi.sources(companyId, month),
    // A server pull's re-read moves while the page is open and Finance is on; nothing is polled once it is done, while
    // Finance is off (no pull runs) or once the page is left.
    refetchInterval: (query) => (sourcesPageRefreshes(access, query.state.data?.sources) ? 15_000 : false),
  });
  const data = sourcesQuery.data;

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) }),
    [companyId, queryClient],
  );

  const disconnect = useMutation({
    mutationFn: (sourceId: string) => businessFinanceApi.disconnect(companyId, sourceId, {}),
    onMutate: (sourceId) => {
      setDisconnectErrors((current) => {
        const next = { ...current };
        delete next[sourceId];
        return next;
      });
    },
    onSuccess: async (_view, sourceId) => {
      setDisconnected((current) => new Set(current).add(sourceId));
      // A re-read or a re-check asked earlier on this page ends with the connection.
      setResendRequested((current) => without(current, sourceId));
      setRecheckAsked((current) => without(current, sourceId));
      setRecheckErrors((current) => without(current, sourceId));
      await invalidate();
    },
    onError: (error, sourceId) => setDisconnectErrors((current) => ({ ...current, [sourceId]: error })),
  });

  const archive = useMutation({
    mutationFn: (sourceId: string) => businessFinanceApi.archive(companyId, sourceId),
    onMutate: (sourceId) => setArchiveErrors((current) => without(current, sourceId)),
    onSuccess: async () => {
      await invalidate();
    },
    onError: (error, sourceId) => setArchiveErrors((current) => ({ ...current, [sourceId]: error })),
  });

  const recheck = useMutation({
    // Review 1a #6: a setup the server names for the source: its open setup, else the setup `GET /sources/:id/setup`
    // shows (the open one, else the one holding the live key; never a guessed newest one). The recheck route only
    // reads the source from it and runs the check on the setup the server targets (the open setup when it can be
    // checked, else the one holding the live key), so a new setup that waits for its keys never blocks it.
    mutationFn: async (source: BusinessSourceView) => {
      const setupId = source.openSetupId ?? (await businessFinanceApi.sourceSetup(companyId, source.id)).setup?.id ?? null;
      if (!setupId) throw new RecheckWithoutSetup();
      return businessFinanceApi.recheck(companyId, setupId);
    },
    onMutate: (source) => setRecheckErrors((current) => without(current, source.id)),
    onSuccess: async (_setup, source) => {
      setRecheckAsked((current) => ({ ...current, [source.id]: sourceCheckSignature(source) }));
      await invalidate();
    },
    onError: (error, source) => setRecheckErrors((current) => ({ ...current, [source.id]: error })),
  });
  const recheckErrorText = (error: unknown): string | null =>
    error === undefined || error === null
      ? null
      : error instanceof RecheckWithoutSetup
        ? t("finance.card.recheck.noSetup")
        : financeErrorText(error, t);

  const sources = useMemo(() => orderSources(data?.sources ?? []), [data?.sources]);
  const summary = useMemo(() => summarizeSources(sources), [sources]);
  // Once a card carries the server's own re-read state (`source.resend`), the note asked on this page has done its job;
  // dropping it keeps a finished re-read from reading as "requested" again.
  useEffect(() => {
    setResendRequested((current) => {
      const done = sources
        .filter((source) => source.id in current && sourceResendProgress(source) !== null)
        .map((source) => source.id);
      if (done.length === 0) return current;
      const next = { ...current };
      for (const id of done) delete next[id];
      return next;
    });
    // A re-check's note ends when the card's last check changes (a failure appears or clears); a pass on a healthy
    // source changes nothing on the card, so its note stays and points to the setup screen.
    setRecheckAsked((current) => {
      const done = sources
        .filter((source) => source.id in current && sourceCheckSignature(source) !== current[source.id])
        .map((source) => source.id);
      if (done.length === 0) return current;
      const next = { ...current };
      for (const id of done) delete next[id];
      return next;
    });
  }, [sources]);
  // Each source's own late limit (§7.2); the side panel names it, or the range when the sources differ.
  const lateHours = useMemo(() => lateRuleHours(sources), [sources]);
  const timeZone = data?.financeTimeZone ?? "UTC";
  const ctx: SourceTextContext = { t, fmt, timeZone, disconnected: false };
  const showsBefore = useMemo(
    () => (data ? sources.some((source) => dayStripCells(source.coverage, data.month).some((cell) => cell.state === "none")) : false),
    [data, sources],
  );

  const period: FinancePeriod | null = data
    ? {
        month: data.month,
        asOfDay: data.asOfDay,
        onChange: (next) => setSearchParams(withMonth(searchParams, next), { replace: true }),
      }
    : null;

  const openLateTask = () => {
    const late = summary.late;
    const first = late[0];
    if (!first) return;
    const lines = late.map((source) => {
      const advice =
        source.mode === "device_push"
          ? t("finance.sources.lateBanner.taskDevice", { device: source.device?.deviceName ?? source.name })
          : t("finance.sources.lateBanner.taskServer");
      return `${sourceLateTaskLine(source, ctx)} ${advice}`;
    });
    openNewIssue({
      title: t("finance.sources.lateBanner.taskTitle", { count: late.length, names: first.name }),
      description: lines.join("\n\n"),
      ...(late.length === 1 && first.projectId ? { projectId: first.projectId } : {}),
    });
  };

  const aliveNote = (() => {
    const parts: string[] = [];
    const byMode = summary.aliveByMode;
    if (byMode.server_pull > 0) parts.push(t("finance.sources.tiles.byPull", { count: byMode.server_pull }));
    if (byMode.device_push > 0) parts.push(t("finance.sources.tiles.byDevice", { count: byMode.device_push }));
    if (byMode.internal > 0) parts.push(t("finance.sources.tiles.byInternal", { count: byMode.internal }));
    return parts.length > 0 ? parts.join(" · ") : t("finance.sources.tiles.noneAlive");
  })();
  const lateNote = (() => {
    const [only, ...rest] = summary.late;
    if (!only) return t("finance.sources.tiles.lateNone");
    if (rest.length > 0) return summary.late.map((source) => source.name).join(", ");
    const missing = only.coverage?.missingDays ?? [];
    return missing.length > 0
      ? t("finance.sources.tiles.lateOne", { name: only.name, missing: fmt.days(missing) })
      : t("finance.sources.tiles.lateOneNoDays", { name: only.name });
  })();
  // Fork (finance, phase 1b polish): with no source yet the tile says so instead of "Bütün kaynaklar bağlı".
  const offTile = sourcesOffTileNote(summary);
  const offNote =
    offTile === "list"
      ? summary.off
          .map((source) =>
            source.displayStatus === "not_connected" ? source.name : `${source.name} (${t(`finance.status.${source.displayStatus}`)})`,
          )
          .join(", ")
      : offTile === "allConnected"
        ? t("finance.sources.tiles.offNone")
        : t("finance.sources.tiles.offEmpty");
  const manualNote =
    summary.manual.length > 0 ? summary.manual.map((source) => source.name).join("; ") : t("finance.sources.tiles.manualNone");

  const owner = access.role === "owner";
  // Links of the draft to pages of phase 1b; they show once those pages exist.
  const entriesPath = financeTabPath("entries");
  const settingsPath = financeTabPath("settings");

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <FinanceHeader access={access} tab="sources" period={period} />

      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("finance.off.sources")} /> : null}
      {googleResult ? <GoogleOauthNotice result={googleResult} /> : null}

      {sourcesQuery.isLoading && !data ? (
        <PageSkeleton variant="dashboard" />
      ) : !data ? (
        <EmptyState
          icon={Plug}
          title={t("finance.sources.loadError")}
          message={financeErrorText(sourcesQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void sourcesQuery.refetch()}
        />
      ) : (
        <>
          {sourcesQuery.isError ? (
            <ErrorNote>{financeErrorText(sourcesQuery.error, t)}</ErrorNote>
          ) : null}

          {summary.error.length > 0 ? (
            <ToneBox
              tone="danger"
              role="status"
              aria-label={t("finance.sources.errorBanner.label")}
              data-finance-banner="error"
              className="flex items-start gap-3 px-5 py-4"
            >
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              <div className="flex min-w-0 flex-col gap-1">
                <h2 className="text-sm font-semibold">
                  {t("finance.sources.errorBanner.title", {
                    count: summary.error.length,
                    names: summary.error.map((source) => source.name).join(", "),
                  })}
                </h2>
                <p className="text-sm leading-relaxed text-foreground">{t("finance.sources.errorBanner.text")}</p>
              </div>
            </ToneBox>
          ) : null}

          {summary.late.length > 0 ? (
            <ToneBox
              tone="warn"
              role="status"
              aria-label={t("finance.sources.lateBanner.label")}
              data-finance-banner="late"
              // Fork (finance, phase 1b polish): on a phone "Görev aç" sits under the text instead of squeezing it.
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="text-sm font-semibold">
                    {t("finance.sources.lateBanner.title", {
                      count: summary.late.length,
                      names: summary.late.map((source) => source.name).join(", "),
                    })}
                  </h2>
                  {summary.late.map((source) => (
                    <p key={source.id} className="text-sm leading-relaxed text-foreground">
                      {t("finance.sources.lateBanner.detail", { name: source.name, text: sourceLateText(source, ctx) })}
                    </p>
                  ))}
                </div>
              </div>
              <Button type="button" onClick={openLateTask} className="self-start sm:shrink-0" data-finance-late-task="">
                <Plus aria-hidden="true" />
                {t("finance.sources.lateBanner.openTask")}
              </Button>
            </ToneBox>
          ) : null}

          <section aria-label={t("finance.sources.tiles.label")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile
              tileKey="connected"
              label={t("finance.sources.tiles.connected")}
              value={fmt.count(summary.alive.length)}
              note={aliveNote}
              valueColor={summary.alive.length > 0 ? financeToneIconColor("ok") : undefined}
            />
            <Tile
              tileKey="late"
              label={t("finance.sources.tiles.late")}
              value={fmt.count(summary.late.length)}
              note={lateNote}
              valueColor={summary.late.length > 0 ? financeToneIconColor("warn") : undefined}
              icon={<Clock aria-hidden="true" className="size-3.5" style={{ color: financeToneIconColor("warn") }} />}
            />
            <Tile
              tileKey="off"
              label={t("finance.sources.tiles.off")}
              value={fmt.count(summary.off.length)}
              note={offNote}
            />
            <Tile
              tileKey="manual"
              label={t("finance.sources.tiles.manual")}
              value={fmt.count(summary.manual.length)}
              note={manualNote}
            />
          </section>

          <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
            <div className="flex min-w-0 flex-1 flex-col gap-6">
              <section aria-labelledby={listId} className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id={listId} className="text-base font-semibold text-foreground">
                    {t("finance.sources.list.title")}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {sources.length > 0 ? (
                      <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="status-fill size-2.5 rounded-xs"
                            style={financeHueStyle("--status-task-icon-done")}
                          />
                          {t("finance.sources.list.full")}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="size-2.5 rounded-xs border bg-background"
                            style={{ borderColor: "var(--status-task-icon-todo)" }}
                          />
                          {t("finance.sources.list.missing")}
                        </span>
                        {showsBefore ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span aria-hidden="true" className="size-2.5 rounded-xs bg-muted" />
                            {t("finance.sources.list.before")}
                          </span>
                        ) : null}
                        <span>{t("finance.sources.list.perDay")}</span>
                      </span>
                    ) : null}
                    <Button type="button" size="sm" variant="outline" onClick={() => setAdding({ service: null })}>
                      <Plus aria-hidden="true" />
                      {t("finance.sources.list.add")}
                    </Button>
                  </div>
                </div>
                {sources.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border" data-finance-empty="">
                    <EmptyState
                      icon={Plug}
                      title={t("finance.sources.empty.title")}
                      message={t("finance.sources.empty.text")}
                      action={t("finance.sources.empty.action")}
                      onAction={() => setAdding({ service: null })}
                    />
                  </div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {sources.map((source) => (
                      <SourceCardSlot
                        key={source.id}
                        companyId={companyId}
                        owner={owner}
                        source={source}
                        month={data.month}
                        timeZone={timeZone}
                        disconnected={disconnected.has(source.id)}
                        disconnecting={disconnect.isPending && disconnect.variables === source.id}
                        disconnectError={disconnectErrors[source.id] ?? null}
                        onDisconnect={() => disconnect.mutate(source.id)}
                        onArchive={owner && sourceCanArchive(source) ? () => archive.mutate(source.id) : null}
                        archiving={archive.isPending && archive.variables === source.id}
                        archiveError={archiveErrors[source.id] ?? null}
                        onResend={owner && sourceCanResend(source) ? () => setResending(source) : null}
                        resendRequestedFrom={resendRequested[source.id] ?? null}
                        onRecheck={() => recheck.mutate(source)}
                        rechecking={recheck.isPending && recheck.variables?.id === source.id}
                        recheckAsked={source.id in recheckAsked}
                        recheckError={recheckErrorText(recheckErrors[source.id])}
                        digitalocean={
                          source.digitalocean
                            ? {
                                options: replacedKeyOptions(sources, source.digitalocean.replacesRecurringKey),
                                edit: owner ? { companyId } : null,
                              }
                            : null
                        }
                      />
                    ))}
                  </div>
                )}
              </section>

              <section aria-labelledby={howToId} className="flex flex-col gap-3.5 rounded-xl border border-border bg-card px-5 py-4">
                <div className="flex flex-col gap-1">
                  <h2 id={howToId} className="text-base font-semibold text-foreground">
                    {t("finance.sources.howTo.title")}
                  </h2>
                  <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
                    {t("finance.sources.howTo.intro")}
                  </p>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {(
                    [
                      { service: "adapty", icon: KeyRound, title: "keyTitle", text: "keyText", way: "keyWay" },
                      { service: "apple_ads", icon: Laptop, title: "deviceTitle", text: "deviceText", way: "deviceWay" },
                    ] as const
                  ).map((flow) => (
                    <div key={flow.service} className="flex items-start gap-2.5 rounded-lg bg-muted/50 px-3.5 py-3">
                      <span
                        aria-hidden="true"
                        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground text-background"
                      >
                        <flow.icon className="size-3" />
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-semibold text-foreground">{t(`finance.sources.howTo.${flow.title}`)}</span>
                        <span className="text-(length:--text-compact) leading-snug text-foreground">
                          {t(`finance.sources.howTo.${flow.text}`)}
                        </span>
                        <span className="text-xs leading-snug text-muted-foreground">{t(`finance.sources.howTo.${flow.way}`)}</span>
                        <button
                          type="button"
                          onClick={() => setAdding({ service: flow.service })}
                          className="self-start pt-1 text-(length:--text-compact) font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {t("finance.sources.howTo.open")}
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
                <p className="border-t border-border pt-3 text-(length:--text-compact) leading-relaxed text-muted-foreground">
                  {t("finance.sources.howTo.footer")}
                </p>
              </section>
              {/* Fork (finance, phase 3): the draft's month-end comparison moved to Ay kapanışı (§11.4 #21); its link. */}
              <MonthCloseSection access={access} month={data.month} asOfDay={data.asOfDay} />
            </div>

            <aside aria-label={t("finance.sources.rules.title")} className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
              <SideSection title={t("finance.sources.rules.title")} muted>
                <RuleRow icon={<Laptop className="size-4" />}>{t("finance.sources.rules.apple")}</RuleRow>
                <RuleRow icon={<FileText className="size-4" />}>{t("finance.sources.rules.noAgents")}</RuleRow>
                <RuleRow icon={<KeyRound className="size-4" />}>{t("finance.sources.rules.keys")}</RuleRow>
                <RuleRow icon={<Repeat className="size-4" />}>{t("finance.sources.rules.resend")}</RuleRow>
                <RuleRow icon={<Lock className="size-4" />}>{t("finance.sources.rules.ledger")}</RuleRow>
                {entriesPath ? (
                  <Link to={entriesPath} className="pt-2 text-(length:--text-compact) font-medium text-foreground underline-offset-4 hover:underline">
                    {t("finance.sources.rules.openEntries")}
                  </Link>
                ) : null}
              </SideSection>
              <SideSection title={t("finance.sources.who.title")}>
                <WhoRow title={t("finance.sources.who.server")} text={t("finance.sources.who.serverText")} />
                <WhoRow title={t("finance.sources.who.devices")} text={t("finance.sources.who.devicesText")} />
                <WhoRow title={t("finance.sources.who.owner")} text={t("finance.sources.who.ownerText")} />
                <WhoRow title={t("finance.sources.who.agents")} text={t("finance.sources.who.agentsText")} />
              </SideSection>
              <SideSection title={t("finance.sources.lateRule.title")}>
                <p className="flex items-start gap-2.5 text-(length:--text-compact) leading-relaxed text-muted-foreground">
                  <Bell aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span data-finance-late-rule="">
                    {lateHours.min === lateHours.max
                      ? t("finance.sources.lateRule.text", { hours: fmt.count(lateHours.min) })
                      : t("finance.sources.lateRule.textRange", { min: fmt.count(lateHours.min), max: fmt.count(lateHours.max) })}
                  </span>
                </p>
                {settingsPath ? (
                  <Link to={settingsPath} className="text-(length:--text-compact) font-medium text-foreground underline-offset-4 hover:underline">
                    {t("finance.sources.lateRule.openSettings")}
                  </Link>
                ) : null}
              </SideSection>
            </aside>
          </div>
        </>
      )}

      <AddSourceDialog
        open={adding !== null}
        onOpenChange={(open) => {
          if (!open) setAdding(null);
        }}
        companyId={companyId}
        sources={sources}
        initialService={adding?.service ?? null}
        onCreated={(source) => {
          setAdding(null);
          const flow = sourceFlowPath(source);
          if (flow) navigate(flow);
        }}
      />

      {data ? (
        <ResendDialog
          open={resending !== null}
          onOpenChange={(open) => {
            if (!open) setResending(null);
          }}
          companyId={companyId}
          source={resending}
          asOfDay={data.asOfDay}
          onRequested={(source, from) => {
            setResending(null);
            setResendRequested((current) => ({ ...current, [source.id]: from }));
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Fork (finance): Kaynaklar, `/:prefix/finance/sources` (doc §11.1, draft FinansKaynaklar). Where every number
 * comes from, whether each source is healthy, which days are missing and who runs each source. Owner only.
 */
export function FinanceSourcesPage() {
  return <FinanceRoute tab="sources">{(context) => <SourcesView {...context} />}</FinanceRoute>;
}
