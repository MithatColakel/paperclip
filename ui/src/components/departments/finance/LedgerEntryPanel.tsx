import { useId, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, FileText, History, Link2, Paperclip, Plus } from "lucide-react";
import {
  businessCategoryMeta,
  businessMonthOfDay,
  formatMoneyCents,
  formatRateValue,
  type BusinessLedgerEntryDetail,
  type BusinessLedgerEntryView,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { ErrorNote, ToneBox } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import { FINANCE_SOURCES_PATH, financeTabPath } from "./finance-model";
// Fork (finance, phase 2): the campaign's Getiri link and verdict.
import { CampaignReturnsLink } from "./ReturnsBits";
import {
  absCents,
  entryCanCorrect,
  entryHistoryPoints,
  entryIsManual,
  entrySignedUsdCents,
  entryValueChange,
  isVirtualEntryId,
} from "./entries-model";
import {
  entryAmountClass,
  entryAmountText,
  entryCampaignText,
  entryLineText,
  entryProductText,
  entrySourceText,
  groupLabel,
} from "./entries-text";
import { EntryStatusPill, EntryTypePill } from "./LedgerTable";

type Translate = (key: string, options?: Record<string, unknown>) => string;

interface TimelineItem {
  key: string;
  title: string;
  when: string | null;
  value?: string;
  old?: boolean;
  pending?: boolean;
  text: string;
}

function signedMoney(entry: BusinessLedgerEntryView, usdCents: string, fmt: FinanceFormat): string {
  return formatMoneyCents(entrySignedUsdCents({ direction: entry.direction, usdCents }), { locale: fmt.locale, decimals: 2, sign: "always" });
}

/** "Kaydın geçmişi": how the row arrived, every later value a source sent, its void, and what it still waits for. */
function timelineItems(
  entry: BusinessLedgerEntryView,
  detail: BusinessLedgerEntryDetail | null,
  context: { t: Translate; fmt: FinanceFormat; timeZone: string; sourceName: string },
): TimelineItem[] {
  const { t, fmt, timeZone, sourceName } = context;
  if (entry.virtual) {
    return [{ key: "virtual", title: t("financeEntries.panel.history.added"), when: null, text: t("financeEntries.panel.history.agentCost", { day: fmt.day(entry.day) }) }];
  }
  const manual = entryIsManual(entry);
  const { points } = detail
    ? entryHistoryPoints(detail)
    : { points: [{ at: entry.firstReceivedAt, usdCents: entry.usdCents, amountCents: entry.amountCents, first: true }] };
  const revised = points.length > 1;
  const items: TimelineItem[] = points.map((point, index) => {
    let title: string;
    let text: string;
    if (point.first && manual) {
      title = t(entry.entryKind === "replacement" ? "financeEntries.panel.history.enteredCorrection" : "financeEntries.panel.history.entered");
      text = entry.enteredBy
        ? t("financeEntries.panel.history.enteredBy", { name: entry.enteredBy.name })
        : t("financeEntries.panel.history.enteredUnknown");
    } else if (point.first) {
      title = t(revised ? "financeEntries.panel.history.firstArrived" : "financeEntries.panel.history.arrived");
      text = t(entry.source?.mode === "device_push" ? "financeEntries.panel.history.fromDevice" : "financeEntries.panel.history.fromPull", {
        source: sourceName,
      });
    } else {
      title = t("financeEntries.panel.history.revised");
      text = t("financeEntries.panel.history.revisedText");
    }
    return {
      key: `point-${index}`,
      title,
      when: point.at ? fmt.when(point.at, timeZone) : null,
      value: signedMoney(entry, point.usdCents, fmt),
      old: index < points.length - 1 || entry.voidedAt !== null,
      text,
    };
  });
  if (entry.voidedAt !== null) {
    items.push({
      key: "voided",
      title: t("financeEntries.panel.history.voided"),
      when: fmt.when(entry.voidedAt, timeZone),
      text: entry.voidReason ? t("financeEntries.panel.history.voidedReason", { reason: entry.voidReason }) : "",
    });
  } else if (manual && entry.certainty === "estimated") {
    const income = entry.direction === "income";
    items.push({
      key: "pending",
      pending: true,
      title: t(income ? "financeEntries.panel.history.pendingMonthEnd" : "financeEntries.panel.history.pendingInvoice"),
      when: t("financeEntries.panel.history.waiting"),
      text: t(income ? "financeEntries.panel.history.pendingMonthEndText" : "financeEntries.panel.history.pendingInvoiceText"),
    });
  }
  return items;
}

/** The note under the history (draft "histNote"). */
function historyNotes(
  entry: BusinessLedgerEntryView,
  detail: BusinessLedgerEntryDetail | null,
  source: BusinessSourceView | undefined,
  context: { t: Translate; fmt: FinanceFormat },
): string[] {
  const { t, fmt } = context;
  if (entry.virtual) return [t("financeEntries.panel.notes.agentCost")];
  const notes: string[] = [];
  if (entryIsManual(entry)) {
    notes.push(t("financeEntries.panel.notes.manual"));
    if (entry.recurring) notes.push(t("financeEntries.panel.notes.recurring"));
    if (entry.direction === "income" && entry.certainty === "estimated") notes.push(t("financeEntries.panel.notes.estimatedIncome"));
  } else {
    const change = detail ? entryValueChange(detail) : null;
    notes.push(
      change
        ? t("financeEntries.panel.notes.latest", { amount: signedMoney(entry, entry.usdCents, fmt) })
        : t("financeEntries.panel.notes.resend"),
    );
    const missing = source?.displayStatus === "late" ? source.coverage?.missingDays ?? [] : [];
    if (missing.length > 0) notes.push(t("financeEntries.panel.notes.late", { days: fmt.days(missing) }));
  }
  const lost = detail ? entryHistoryPoints(detail).olderLost : 0;
  if (lost > 0) notes.push(t("financeEntries.panel.history.olderLost", { count: lost, n: fmt.count(lost) }));
  return notes;
}

function LinkRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 border-t border-border py-2 text-sm leading-snug">
      <dt className="w-24 shrink-0 text-(length:--text-compact) text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-foreground">{children}</dd>
    </div>
  );
}

const LINK_CLASS = "font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground";

/**
 * Fork (finance): the selected row of Kayıtlar (draft FinansKayitlar "Seçili kayıt"): its history ("İlk gelen değer →
 * Düzeltilmiş değer" when a source corrected it), what it belongs to (area and budget, campaign, P&L line, source,
 * rate, the row it replaces or that replaces it), its invoice, and "Düzeltme kaydı ekle". Stored rows are read with
 * `GET /entries/:id`; a virtual AI-cost row has no detail and shows what the list sent.
 */
export function LedgerEntryPanel({
  companyId,
  entryId,
  listEntry,
  sourcesById,
  timeZone,
  onSelectEntry,
  onCorrect,
}: {
  companyId: string;
  entryId: string;
  /** The row as the current page listed it, shown at once while the detail loads. */
  listEntry: BusinessLedgerEntryView | null;
  sourcesById: ReadonlyMap<string, BusinessSourceView>;
  timeZone: string;
  onSelectEntry: (entryId: string) => void;
  onCorrect: (entry: BusinessLedgerEntryView, focus: "attachment" | null) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const virtual = isVirtualEntryId(entryId);
  const detailQuery = useQuery({
    queryKey: queryKeys.businessFinance.entry(companyId, entryId),
    queryFn: () => businessFinanceApi.entry(companyId, entryId),
    enabled: !virtual,
  });
  const detail = virtual ? null : detailQuery.data ?? null;
  const entry: BusinessLedgerEntryView | null = detail ?? listEntry;

  if (!entry) {
    return (
      <section aria-label={t("financeEntries.panel.label")} data-entry-panel={entryId} className="rounded-xl border border-border px-5 py-5">
        {detailQuery.isError ? (
          <ErrorNote>{t("financeEntries.panel.loadError", { reason: financeErrorText(detailQuery.error, t) })}</ErrorNote>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {t("financeEntries.panel.loading")}
          </p>
        )}
      </section>
    );
  }

  const line = entryLineText(entry, t);
  const campaign = entryCampaignText(entry);
  const source = entrySourceText(entry, sourcesById, t);
  const sourceView = entry.source?.id ? sourcesById.get(entry.source.id) : undefined;
  const amount = entryAmountText(entry, fmt);
  const manual = entryIsManual(entry);
  const voided = entry.voidedAt !== null;
  const title = campaign.main ? `${line.main} · ${campaign.main}` : line.main;
  const meta = [
    fmt.day(entry.day),
    line.sub,
    entryProductText(entry, t),
    entry.country,
    t("financeEntries.panel.sourceMeta", { name: source.main }),
  ]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join(" · ");
  const change = detail ? entryValueChange(detail) : null;
  const firstLabel = detail && entryHistoryPoints(detail).olderLost > 0 ? "financeEntries.panel.history.oldestKept" : "financeEntries.panel.history.first";
  const items = timelineItems(entry, detail, { t, fmt, timeZone, sourceName: source.main });
  const notes = historyNotes(entry, detail, sourceView, { t, fmt });
  const budgetPath = financeTabPath("budget");
  const overviewPath = financeTabPath("overview");
  const income = entry.direction === "income";
  const deduction = income && entry.category !== null && businessCategoryMeta(entry.category).sign === -1;
  const monthLabel = fmt.month(businessMonthOfDay(entry.day));
  const pnlLine = detail?.links.pnlLine ?? null;
  const pnlText = t(income ? "financeEntries.panel.links.pnlIncome" : "financeEntries.panel.links.pnlExpense", {
    label: groupLabel(pnlLine?.group ?? entry.pnlGroup, t),
  });
  const budgetText = detail?.links.areaBudget
    ? t("financeEntries.panel.links.budgetLine", {
        month: fmt.month(detail.links.areaBudget.month),
        plan: fmt.money(detail.links.areaBudget.planCents),
        spent: fmt.money(detail.links.areaBudget.spentCents),
      })
    : entry.area
      ? detail
        ? t("financeEntries.panel.links.noBudget")
        : t("financeEntries.panel.links.reading")
      : income
        ? t(deduction ? "financeEntries.panel.links.deductionNoBudget" : "financeEntries.panel.links.incomeNoBudget")
        : t("financeEntries.panel.links.notMarketing");
  const chain = (detail?.replacementChain ?? []).filter((item) => item.id !== entry.id);

  return (
    <section
      aria-labelledby={titleId}
      data-entry-panel={entry.id}
      className="flex flex-col gap-5 rounded-xl border border-border bg-card px-5 py-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{t("financeEntries.panel.label")}</span>
          <h2 id={titleId} className="text-base font-semibold leading-snug text-foreground">
            {title}
          </h2>
          <span className="text-(length:--text-compact) text-muted-foreground">{meta}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <EntryTypePill entry={entry} />
          <EntryStatusPill entry={entry} />
          <span className="flex flex-col items-end">
            <span
              data-entry-panel-amount=""
              className={cn("text-2xl font-semibold tabular-nums", voided ? "text-muted-foreground line-through" : entryAmountClass(amount.tone))}
            >
              {amount.usd}
            </span>
            {amount.original ? <span className="text-xs tabular-nums text-muted-foreground">{amount.original}</span> : null}
          </span>
        </div>
      </div>

      {voided ? (
        <ToneBox tone="danger" role="status" data-entry-voided="" className="flex flex-col gap-1 px-4 py-3 text-sm">
          <span className="font-semibold">
            {t("financeEntries.panel.voided.title", { day: fmt.day(fmt.dayOf(entry.voidedAt, timeZone) ?? entry.day) })}
          </span>
          {entry.voidReason ? (
            <span className="text-foreground">{t("financeEntries.panel.voided.reason", { reason: entry.voidReason })}</span>
          ) : null}
          {entry.replacedByEntryId ? (
            <button
              type="button"
              className={cn("self-start text-left", LINK_CLASS)}
              onClick={() => onSelectEntry(entry.replacedByEntryId!)}
            >
              {t("financeEntries.panel.voided.openReplacement")}
            </button>
          ) : (
            <span className="text-foreground">{t("financeEntries.panel.voided.noReplacement")}</span>
          )}
        </ToneBox>
      ) : null}

      {detailQuery.isError && !virtual ? (
        <ErrorNote>{t("financeEntries.panel.loadError", { reason: financeErrorText(detailQuery.error, t) })}</ErrorNote>
      ) : null}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-col gap-3 lg:flex-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <History aria-hidden="true" className="size-4 text-muted-foreground" />
            {t("financeEntries.panel.history.title")}
          </h3>
          {change ? (
            <div data-entry-change="" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-border bg-muted/40 px-3.5 py-3">
              <span className="flex flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">{t(firstLabel)}</span>
                <span className="text-lg font-semibold tabular-nums text-muted-foreground line-through">
                  {signedMoney(entry, change.firstUsdCents, fmt)}
                </span>
              </span>
              <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
              <span className="flex flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">{t("financeEntries.panel.history.current")}</span>
                <span className="text-lg font-semibold tabular-nums text-foreground">{signedMoney(entry, change.currentUsdCents, fmt)}</span>
              </span>
              <span className="min-w-0 flex-1 basis-56 text-(length:--text-compact) leading-relaxed text-foreground">
                {t("financeEntries.panel.history.diff", {
                  amount: formatMoneyCents(absCents(change.diffUsdCents), { locale: fmt.locale, decimals: 2 }),
                })}
              </span>
            </div>
          ) : null}
          <ol className="flex flex-col">
            {items.map((item, index) => (
              <li key={item.key} data-entry-history={item.key} className="flex gap-3">
                <span aria-hidden="true" className="flex flex-col items-center">
                  <span
                    className={cn(
                      "mt-1.5 size-2.5 shrink-0 rounded-full border-2",
                      item.pending ? "border-muted-foreground bg-background" : item.old ? "border-muted-foreground bg-muted-foreground" : "border-foreground bg-foreground",
                    )}
                  />
                  <span className={cn("mt-1 w-0.5 flex-1", index === items.length - 1 ? "bg-transparent" : "bg-border")} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 pb-4">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="flex flex-wrap items-baseline gap-2">
                      <span className="text-sm font-semibold text-foreground">{item.title}</span>
                      {item.value ? (
                        <span className={cn("text-sm font-semibold tabular-nums", item.old ? "text-muted-foreground line-through" : "text-foreground")}>
                          {item.value}
                        </span>
                      ) : null}
                    </span>
                    {item.when ? <span className="text-xs tabular-nums text-muted-foreground">{item.when}</span> : null}
                  </span>
                  {item.text ? <span className="text-(length:--text-compact) leading-relaxed text-foreground">{item.text}</span> : null}
                </span>
              </li>
            ))}
          </ol>
          {notes.map((note) => (
            <p key={note} className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
              {note}
            </p>
          ))}
        </div>

        <div className="flex min-w-0 flex-col gap-5 lg:flex-1">
          <div className="flex flex-col">
            <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-foreground">
              <Link2 aria-hidden="true" className="size-4 text-muted-foreground" />
              {t("financeEntries.panel.links.title")}
            </h3>
            <dl className="flex flex-col">
              <LinkRow label={t("financeEntries.panel.links.area")}>
                {entry.area ? (
                  budgetPath ? (
                    <Link to={budgetPath} className={LINK_CLASS}>
                      {entry.area.name}
                    </Link>
                  ) : (
                    <span>{entry.area.name}</span>
                  )
                ) : (
                  <span className="text-muted-foreground">{t("financeEntries.panel.links.noArea")}</span>
                )}
              </LinkRow>
              <LinkRow label={t("financeEntries.panel.links.campaign")}>
                {/* Fork (finance, phase 2): the campaign links to its Getiri row with its verdict once returns ship. */}
                {entry.campaign ? (
                  <CampaignReturnsLink companyId={companyId} campaign={entry.campaign} month={businessMonthOfDay(entry.day)} />
                ) : null}
                {entry.roadmapItem ? (
                  <Link to={`/roadmap/${encodeURIComponent(entry.roadmapItem.id)}`} className={LINK_CLASS}>
                    {entry.roadmapItem.title}
                  </Link>
                ) : null}
                {!entry.campaign && !entry.roadmapItem ? (
                  <span className="text-muted-foreground">{t("financeEntries.panel.links.noCampaign")}</span>
                ) : null}
              </LinkRow>
              <LinkRow label={t("financeEntries.panel.links.budget")}>
                <span>{budgetText}</span>
              </LinkRow>
              <LinkRow label={t("financeEntries.panel.links.pnl")}>
                {overviewPath ? (
                  <Link to={overviewPath} className={LINK_CLASS}>
                    {pnlText}
                  </Link>
                ) : (
                  <span>{pnlText}</span>
                )}
                {pnlLine ? (
                  <span className="text-muted-foreground">
                    {t("financeEntries.panel.links.pnlMonth", { month: monthLabel, amount: fmt.money(pnlLine.monthCents) })}
                  </span>
                ) : null}
              </LinkRow>
              <LinkRow label={t("financeEntries.panel.links.source")}>
                {!manual && !entry.virtual ? (
                  <Link to={FINANCE_SOURCES_PATH} className={LINK_CLASS}>
                    {source.main}
                  </Link>
                ) : (
                  <span>{source.main}</span>
                )}
                <span className="text-muted-foreground">{source.sub}</span>
              </LinkRow>
              {entry.currency !== "USD" ? (
                <LinkRow label={t("financeEntries.panel.links.rate")}>
                  <span className="tabular-nums">
                    {t("financeEntries.panel.links.rateLine", {
                      currency: entry.currency,
                      rate: formatRateValue(entry.fxRate, { locale: fmt.locale }),
                    })}
                  </span>
                  {entry.fxEstimated ? <span className="text-muted-foreground">{t("financeEntries.panel.links.rateEstimated")}</span> : null}
                </LinkRow>
              ) : null}
              {entry.replacesEntryId ? (
                <LinkRow label={t("financeEntries.panel.links.replaces")}>
                  <button type="button" className={LINK_CLASS} onClick={() => onSelectEntry(entry.replacesEntryId!)}>
                    {t("financeEntries.panel.links.openEntry")}
                  </button>
                </LinkRow>
              ) : null}
              {entry.replacedByEntryId && !voided ? (
                <LinkRow label={t("financeEntries.panel.links.replacedBy")}>
                  <button type="button" className={LINK_CLASS} onClick={() => onSelectEntry(entry.replacedByEntryId!)}>
                    {t("financeEntries.panel.links.openEntry")}
                  </button>
                </LinkRow>
              ) : null}
              {chain.length > 0 ? (
                <LinkRow label={t("financeEntries.panel.links.chain")}>
                  <span className="flex flex-col items-start gap-1">
                    {chain.map((item) => (
                      <button key={item.id} type="button" className={cn("text-left", LINK_CLASS)} onClick={() => onSelectEntry(item.id)}>
                        {[fmt.day(item.day), entryAmountText(item, fmt).usd, t(item.voidedAt ? "financeEntries.table.status.voided" : `financeEntries.table.status.${item.effectiveCertainty}`)].join(" · ")}
                      </button>
                    ))}
                  </span>
                </LinkRow>
              ) : null}
            </dl>
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Paperclip aria-hidden="true" className="size-4 text-muted-foreground" />
              {t("financeEntries.panel.attachment.title")}
            </h3>
            {entry.attachment ? (
              <div data-entry-file="" className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border px-3 py-2.5">
                <span className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
                    <FileText className="size-4 text-muted-foreground" />
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="break-words text-sm font-medium text-foreground">{entry.attachment.filename}</span>
                    <span className="text-xs text-muted-foreground">
                      {entry.enteredBy
                        ? t("financeEntries.panel.attachment.meta", {
                            type: attachmentType(entry.attachment.contentType),
                            name: entry.enteredBy.name,
                          })
                        : attachmentType(entry.attachment.contentType)}
                    </span>
                  </span>
                </span>
                <Button asChild size="sm" variant="outline">
                  <a href={`/api/assets/${encodeURIComponent(entry.attachment.assetId)}/content`} target="_blank" rel="noopener noreferrer">
                    {t("financeEntries.panel.attachment.open")}
                  </a>
                </Button>
              </div>
            ) : entry.virtual ? (
              <p className="text-(length:--text-compact) leading-relaxed text-foreground">
                {t("financeEntries.panel.attachment.agent")}{" "}
                <Link to="/costs" className={LINK_CLASS}>
                  {t("financeEntries.panel.attachment.agentLink")}
                </Link>
              </p>
            ) : manual ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-3">
                <span className="min-w-0 flex-1 basis-44 text-(length:--text-compact) leading-relaxed text-foreground">
                  {t(income ? "financeEntries.panel.attachment.noneIncome" : "financeEntries.panel.attachment.none")}
                </span>
                {entryCanCorrect(entry) ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => onCorrect(entry, "attachment")}>
                    <Plus aria-hidden="true" />
                    {t("financeEntries.panel.attachment.add")}
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="text-(length:--text-compact) leading-relaxed text-foreground">
                {t("financeEntries.panel.attachment.auto")}{" "}
                <Link to={FINANCE_SOURCES_PATH} className={LINK_CLASS}>
                  {t("financeEntries.panel.attachment.autoLink")}
                </Link>
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border pt-4">
        <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
          {t(entry.virtual ? "financeEntries.panel.footerVirtual" : "financeEntries.panel.footer")}
        </span>
        {entryCanCorrect(entry) ? (
          <Button type="button" variant="outline" onClick={() => onCorrect(entry, null)}>
            <Plus aria-hidden="true" />
            {t("financeEntries.panel.correct")}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** "PDF", "JPG" or "PNG" from the stored content type. */
function attachmentType(contentType: string): string {
  const type = contentType.toLowerCase();
  if (type === "application/pdf") return "PDF";
  if (type === "image/jpeg") return "JPG";
  if (type === "image/png") return "PNG";
  return type;
}
