import { useId, type ReactNode } from "react";
import { Check, Clock } from "lucide-react";
import {
  compareCents,
  formatMonthName,
  formatPercent,
  type BusinessDay,
  type BusinessMonth,
  type BusinessMonthClose,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { ErrorNote, FinancePill } from "./FinanceBits";
import { MONTH_CLOSE_CHECKS, missingDaysRequest, monthCloseProgress, type MonthCloseCheck } from "./close-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import { financeToneIconColor, financeToneStyle } from "./finance-model";

export type MonthCloseInvoiceRow = BusinessMonthClose["checklist"]["invoices"][number];

export interface MonthCloseChecklistProps {
  close: BusinessMonthClose;
  month: BusinessMonth;
  /** A closed month shows each check as it stood, with no action. */
  locked: boolean;
  asOfDay: BusinessDay | null;
  /** `GET /sources?month=` of the month: each source's way, missing days and re-read. */
  sourcesById: ReadonlyMap<string, BusinessSourceView>;
  /** False while `GET /sources` has not answered: no source row offers or explains a re-read yet. */
  sourcesLoaded: boolean;
  sourcesError: unknown;
  onRetrySources: () => void;
  /** Kaynaklar of the month. */
  sourcesHref: string;
  resend: {
    pendingId: string | null;
    /** The first day asked on this page, per source, until the server shows the re-read. */
    asked: Readonly<Record<string, BusinessDay>>;
    errors: Readonly<Record<string, unknown>>;
    onAsk: (sourceId: string, from: BusinessDay) => void;
  };
  dismiss: {
    pendingKey: string | null;
    errors: Readonly<Record<string, unknown>>;
    onDismiss: (row: MonthCloseInvoiceRow) => void;
  };
  onEnterInvoice: (row: MonthCloseInvoiceRow) => void;
  onEnterInAppAds: () => void;
  /** Kayıtlar filtered to the month's estimated in-app ad income, where an estimated row is made final. */
  inAppAdsHref: string | null;
}

function StateIcon({ done }: { done: boolean }) {
  const Icon = done ? Check : Clock;
  return <Icon aria-hidden="true" className="size-4 shrink-0" style={{ color: financeToneIconColor(done ? "ok" : "warn") }} />;
}

function Row({
  done,
  name,
  detail,
  pill,
  actions,
  note,
  rowKey,
}: {
  done: boolean;
  name: string;
  detail?: string | null;
  pill: string;
  actions?: ReactNode;
  note?: ReactNode;
  rowKey: string;
}) {
  return (
    <li data-finance-close-row={rowKey} data-state={done ? "done" : "open"} className="flex flex-col gap-1.5 border-t border-border px-5 py-2.5">
      <div className="flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm">
        <StateIcon done={done} />
        <span className="min-w-0 flex-1 basis-40 font-medium text-foreground">{name}</span>
        {detail ? <span className="text-(length:--text-compact) tabular-nums text-muted-foreground">{detail}</span> : null}
        <FinancePill tone={done ? "ok" : "warn"}>{pill}</FinancePill>
        {actions}
      </div>
      {note}
    </li>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <li className="border-t border-border px-5 py-3 text-(length:--text-compact) leading-relaxed text-muted-foreground">{children}</li>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="pl-6.5 text-xs leading-relaxed text-muted-foreground">{children}</p>;
}

function Card({ check, index, done, children }: { check: MonthCloseCheck; index: number; done: boolean; children: ReactNode }) {
  const { t } = useForkTranslation();
  const titleId = useId();
  return (
    <article
      aria-labelledby={titleId}
      data-finance-close-check={check}
      data-state={done ? "done" : "open"}
      className="flex flex-col overflow-hidden rounded-xl border bg-card"
      style={done ? undefined : { borderColor: "var(--status-task-icon-todo)" }}
    >
      <div className="flex min-h-14 items-center gap-3 bg-muted/40 px-5 py-2.5">
        <span
          aria-hidden="true"
          className="status-chip status-chip-strong flex size-6 shrink-0 items-center justify-center rounded-full border text-(length:--text-compact) font-semibold"
          style={financeToneStyle(done ? "ok" : "warn")}
        >
          {index + 1}
        </span>
        <h3 id={titleId} className="min-w-0 flex-1 text-sm font-semibold text-foreground">
          {t(`financeClose.checklist.groups.${check}`)}
        </h3>
        <FinancePill tone={done ? "ok" : "warn"} className="font-semibold">
          {done ? t("financeClose.checklist.done") : t("financeClose.checklist.open")}
        </FinancePill>
      </div>
      <ul className="flex flex-col">{children}</ul>
    </article>
  );
}

function SourceRows(props: MonthCloseChecklistProps) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const { close, month, locked, asOfDay, sourcesById, resend } = props;
  if (close.checklist.sources.length === 0) return <EmptyRow>{t("financeClose.checklist.sources.empty")}</EmptyRow>;
  return (
    <>
      {close.checklist.sources.map((row) => {
        const source = sourcesById.get(row.sourceId) ?? null;
        const request = row.complete || locked || !props.sourcesLoaded ? null : missingDaysRequest(month, source, asOfDay);
        const askedFrom = resend.asked[row.sourceId] ?? null;
        const error = resend.errors[row.sourceId];
        const askedText = askedFrom
          ? t(source?.mode === "device_push" ? "financeClose.checklist.sources.askedDevice" : "financeClose.checklist.sources.askedServer", {
              day: fmt.day(askedFrom),
            })
          : null;
        let action: ReactNode = null;
        let note: ReactNode = null;
        if (request?.kind === "running") {
          note = (
            <Note>
              {request.resend.doneDays > 0
                ? t("financeClose.checklist.sources.running", { total: fmt.count(request.resend.totalDays), done: fmt.count(request.resend.doneDays) })
                : t("financeClose.checklist.sources.waiting", { day: fmt.day(request.resend.from) })}
            </Note>
          );
        } else if (request?.kind === "ask" && askedText) {
          note = <Note>{askedText}</Note>;
        } else if (request?.kind === "ask") {
          const from = request.from;
          action = (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={resend.pendingId !== null}
              onClick={() => resend.onAsk(row.sourceId, from)}
            >
              {resend.pendingId === row.sourceId ? t("financeClose.checklist.sources.asking") : t("financeClose.checklist.sources.ask")}
            </Button>
          );
        } else if (request?.kind === "tooOld") {
          note = <Note>{t("financeClose.checklist.sources.tooOld", { days: fmt.count(request.days) })}</Note>;
        } else if (request?.kind === "unavailable" && !props.sourcesError) {
          note = (
            <Note>
              {t("financeClose.checklist.sources.unavailable")}{" "}
              <Link to={props.sourcesHref} className="font-medium text-foreground underline underline-offset-4">
                {t("financeClose.checklist.sources.openSources")}
              </Link>
            </Note>
          );
        }
        return (
          <Row
            key={row.sourceId}
            rowKey={`source:${row.sourceId}`}
            done={row.complete}
            name={row.name}
            detail={t("financeClose.checklist.sources.days", { days: fmt.count(row.daysWithData), total: fmt.count(row.daysInMonth) })}
            pill={row.complete ? t("financeClose.checklist.sources.complete") : t("financeClose.checklist.sources.incomplete")}
            actions={action}
            note={
              <>
                {note}
                {error !== undefined ? <ErrorNote className="pl-6.5 text-xs">{financeErrorText(error, t)}</ErrorNote> : null}
              </>
            }
          />
        );
      })}
      {props.sourcesError && !locked && close.checklist.sources.some((row) => !row.complete) ? (
        <li className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-2.5">
          <ErrorNote className="text-xs">
            {t("financeClose.checklist.sources.readError", { reason: financeErrorText(props.sourcesError, t) })}
          </ErrorNote>
          <Button type="button" size="sm" variant="outline" onClick={props.onRetrySources}>
            {t("finance.common.retry")}
          </Button>
        </li>
      ) : null}
    </>
  );
}

function InvoiceRows(props: MonthCloseChecklistProps) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const { close, locked, dismiss } = props;
  if (close.checklist.invoices.length === 0) return <EmptyRow>{t("financeClose.checklist.invoices.empty")}</EmptyRow>;
  return (
    <>
      {close.checklist.invoices.map((row) => {
        const done = row.entered || row.dismissed;
        const error = dismiss.errors[row.recurringKey];
        return (
          <Row
            key={row.recurringKey}
            rowKey={`invoice:${row.recurringKey}`}
            done={done}
            name={row.vendor}
            detail={row.usdCents ? fmt.money(row.usdCents) : null}
            pill={
              row.entered
                ? t("financeClose.checklist.invoices.entered")
                : row.dismissed
                  ? t("financeClose.checklist.invoices.dismissed")
                  : t("financeClose.checklist.invoices.pending")
            }
            actions={
              !done && !locked ? (
                <span className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="link" className="px-1" onClick={() => props.onEnterInvoice(row)}>
                    {t("financeClose.checklist.invoices.enter")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={dismiss.pendingKey !== null}
                    onClick={() => dismiss.onDismiss(row)}
                  >
                    {dismiss.pendingKey === row.recurringKey
                      ? t("financeClose.checklist.invoices.dismissing")
                      : t("financeClose.checklist.invoices.dismiss")}
                  </Button>
                </span>
              ) : null
            }
            note={error !== undefined ? <ErrorNote className="pl-6.5 text-xs">{financeErrorText(error, t)}</ErrorNote> : null}
          />
        );
      })}
    </>
  );
}

function StoreReportRows({ close }: MonthCloseChecklistProps) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  if (close.checklist.storeReports.length === 0) return <EmptyRow>{t("financeClose.checklist.storeReports.empty")}</EmptyRow>;
  return (
    <>
      {close.checklist.storeReports.map((row) => (
        <Row
          key={row.sourceId}
          rowKey={`store:${row.sourceId}`}
          done={row.received}
          name={row.name}
          detail={
            row.received && row.diffPercent !== null
              ? t("financeClose.checklist.storeReports.diff", { percent: formatPercent(row.diffPercent, { locale: fmt.locale, sign: "always" }) })
              : null
          }
          pill={row.received ? t("financeClose.checklist.storeReports.received") : t("financeClose.checklist.storeReports.pending")}
        />
      ))}
    </>
  );
}

function InAppAdsRow(props: MonthCloseChecklistProps) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const ads = props.close.checklist.inAppAds;
  const hasEstimate = compareCents(ads.estimatedCents, "0") !== 0;
  const name = ads.final
    ? t("financeClose.checklist.inAppAds.final", { final: fmt.money(ads.finalCents ?? ads.estimatedCents), estimated: fmt.money(ads.estimatedCents) })
    : hasEstimate
      ? t("financeClose.checklist.inAppAds.estimated", { estimated: fmt.money(ads.estimatedCents) })
      : t("financeClose.checklist.inAppAds.none");
  const action =
    ads.final || props.locked ? null : hasEstimate ? (
      props.inAppAdsHref ? (
        <Link to={props.inAppAdsHref} className="text-(length:--text-compact) font-medium text-foreground underline underline-offset-4">
          {t("financeClose.checklist.inAppAds.finalize")}
        </Link>
      ) : null
    ) : (
      <Button type="button" size="sm" variant="outline" onClick={props.onEnterInAppAds}>
        {t("financeClose.checklist.inAppAds.enter")}
      </Button>
    );
  return (
    <Row
      rowKey="in-app-ads"
      done={ads.final}
      name={name}
      pill={ads.final ? t("financeClose.checklist.inAppAds.done") : t("financeClose.checklist.inAppAds.pending")}
      actions={action}
    />
  );
}

/**
 * Fork (finance, phase 3): "Kontrol listesi" of Ay kapanışı (draft FinansAyKapanisi, doc §6.5): the four checks as
 * cards, each with its rows. Sources show their days with data and, while open, "Eksik günleri iste" (a re-read from
 * the first missing day, `POST /sources/:id/resend`); invoices show what was entered, "Gider gir" and "Girildi say"
 * (`POST …/reminders/:key/dismiss`); store reports their difference; in-app ad income its final figure, or the way to
 * enter or finalize it. A closed month shows the snapshot without actions.
 */
export function MonthCloseChecklist(props: MonthCloseChecklistProps) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const progress = monthCloseProgress(props.close.checklist);
  const rows: Record<MonthCloseCheck, ReactNode> = {
    sources: <SourceRows {...props} />,
    invoices: <InvoiceRows {...props} />,
    storeReports: <StoreReportRows {...props} />,
    inAppAds: <InAppAdsRow {...props} />,
  };
  return (
    <section aria-labelledby={titleId} data-finance-close-checklist="" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeClose.checklist.title")}
        </h2>
        <span className="text-(length:--text-compact) text-muted-foreground">
          {props.locked
            ? t("financeClose.checklist.subtitleClosed")
            : t("financeClose.checklist.subtitle", { month: formatMonthName(props.month, fmt.locale) })}
        </span>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {MONTH_CLOSE_CHECKS.map((check, index) => (
          <Card key={check} check={check} index={index} done={progress.checks[check]}>
            {rows[check]}
          </Card>
        ))}
      </div>
    </section>
  );
}
