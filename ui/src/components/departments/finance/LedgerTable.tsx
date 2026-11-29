import type { ReactNode } from "react";
import type { BusinessLedgerEntryView, BusinessSourceView } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import { useFinanceFormat } from "./finance-format";
import type { FinanceTone } from "./finance-model";
import { entryNoteKeys, entryTypeKey, type EntryTypeKey } from "./entries-model";
import {
  entryAmountClass,
  entryAmountText,
  entryCampaignText,
  entryLineText,
  entryProductText,
  entrySourceText,
} from "./entries-text";

const TYPE_TONE: Record<EntryTypeKey, FinanceTone> = { income: "ok", expense: "neutral", correction: "progress" };

/** "Gelir", "Gider" or "Düzeltme" (replacement and adjustment rows). */
export function EntryTypePill({ entry }: { entry: Pick<BusinessLedgerEntryView, "direction" | "entryKind"> }) {
  const { t } = useForkTranslation();
  const type = entryTypeKey(entry);
  return (
    <FinancePill tone={TYPE_TONE[type]} data-entry-type={type}>
      {t(`financeEntries.table.types.${type}`)}
    </FinancePill>
  );
}

/** "Kesin", "Tahmini" (a last-known exchange rate reads as estimated, §3.5) or "İptal edildi". */
export function EntryStatusPill({ entry }: { entry: Pick<BusinessLedgerEntryView, "effectiveCertainty" | "voidedAt"> }) {
  const { t } = useForkTranslation();
  if (entry.voidedAt !== null) {
    return (
      <FinancePill tone="danger" data-entry-status="voided">
        {t("financeEntries.table.status.voided")}
      </FinancePill>
    );
  }
  return (
    <FinancePill tone={entry.effectiveCertainty === "estimated" ? "warn" : "neutral"} data-entry-status={entry.effectiveCertainty}>
      {t(`financeEntries.table.status.${entry.effectiveCertainty}`)}
    </FinancePill>
  );
}

function Cell({ className, label, children }: { className?: string; label?: string; children: ReactNode }) {
  return (
    <span className={cn("min-w-0", className)}>
      {label ? <span className="sr-only">{label}: </span> : null}
      {children}
    </span>
  );
}

function LedgerRow({
  entry,
  selected,
  onSelect,
  sourcesById,
}: {
  entry: BusinessLedgerEntryView;
  selected: boolean;
  onSelect: (entry: BusinessLedgerEntryView) => void;
  sourcesById: ReadonlyMap<string, BusinessSourceView>;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const line = entryLineText(entry, t);
  const campaign = entryCampaignText(entry);
  const source = entrySourceText(entry, sourcesById, t);
  const amount = entryAmountText(entry, fmt);
  const voided = entry.voidedAt !== null;
  const notes = entryNoteKeys(entry);
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        data-entry-row={entry.id}
        onClick={() => onSelect(entry)}
        className={cn(
          "flex w-full flex-wrap items-start gap-x-3 gap-y-1.5 px-3 py-2.5 text-left text-sm text-foreground outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset lg:flex-nowrap lg:items-center lg:gap-2.5 lg:px-4",
          selected && "bg-accent/50",
        )}
      >
        <Cell className="order-1 flex shrink-0 items-center gap-2 lg:order-none lg:w-20">
          <span
            aria-hidden="true"
            className={cn("h-8 w-1 shrink-0 rounded-full", selected ? "bg-foreground" : "bg-transparent")}
          />
          <span className="whitespace-nowrap text-(length:--text-compact) tabular-nums text-muted-foreground">{fmt.day(entry.day)}</span>
        </Cell>
        <Cell className="order-2 flex shrink-0 lg:order-none lg:w-20">
          <EntryTypePill entry={entry} />
        </Cell>
        <Cell className="order-4 flex basis-full flex-col gap-0.5 pl-3 lg:order-none lg:basis-auto lg:flex-2 lg:pl-0">
          <span className={cn("truncate", selected ? "font-semibold" : "font-medium", voided && "text-muted-foreground line-through")}>
            {line.main}
          </span>
          {line.sub ? <span className="truncate text-xs text-muted-foreground">{line.sub}</span> : null}
        </Cell>
        <Cell
          label={t("financeEntries.table.columns.product")}
          className="order-5 truncate pl-3 text-(length:--text-compact) text-muted-foreground lg:order-none lg:w-28 lg:shrink-0 lg:pl-0"
        >
          {entryProductText(entry, t)}
        </Cell>
        <Cell
          label={t("financeEntries.table.columns.campaign")}
          className="order-5 flex flex-col gap-0.5 text-(length:--text-compact) text-muted-foreground lg:order-none lg:flex-1"
        >
          <span className="truncate">{campaign.main ?? "—"}</span>
          {campaign.sub ? <span className="truncate text-xs">{campaign.sub}</span> : null}
        </Cell>
        <Cell
          label={t("financeEntries.table.columns.country")}
          className="order-5 shrink-0 text-(length:--text-compact) text-muted-foreground lg:order-none lg:w-10"
        >
          {entry.country ?? "—"}
        </Cell>
        <Cell className="order-3 ml-auto flex shrink-0 flex-col items-end gap-0.5 lg:order-none lg:ml-0 lg:w-28">
          <span
            data-entry-amount=""
            className={cn(
              "whitespace-nowrap font-semibold tabular-nums",
              voided ? "text-muted-foreground line-through" : entryAmountClass(amount.tone),
            )}
          >
            {amount.usd}
          </span>
          {amount.original ? <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{amount.original}</span> : null}
        </Cell>
        <Cell
          label={t("financeEntries.table.columns.source")}
          className="order-5 flex basis-full flex-col gap-0.5 pl-3 lg:order-none lg:basis-auto lg:flex-1 lg:pl-0"
        >
          <span className="truncate text-(length:--text-compact)">{source.main}</span>
          <span className="truncate text-xs text-muted-foreground">{source.sub}</span>
        </Cell>
        <Cell className="order-6 flex flex-col items-start gap-1 pl-3 lg:order-none lg:w-32 lg:shrink-0 lg:pl-0">
          <EntryStatusPill entry={entry} />
          {notes.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              {notes.map((note) => t(`financeEntries.table.notes.${note}`)).join(" · ")}
            </span>
          ) : null}
        </Cell>
      </button>
    </li>
  );
}

/**
 * Fork (finance): "Para defteri" of Kayıtlar (draft FinansKayitlar, doc §11.1). Each row is a button that opens its
 * panel (`aria-pressed`, a dark marker on the selected one). Wide screens show the draft's columns; on a phone a row
 * stacks: day, type and amount, then the line, then product, campaign, country, source and status.
 */
export function LedgerTable({
  entries,
  selectedId,
  onSelect,
  sourcesById,
  footer,
}: {
  entries: readonly BusinessLedgerEntryView[];
  selectedId: string | null;
  onSelect: (entry: BusinessLedgerEntryView) => void;
  sourcesById: ReadonlyMap<string, BusinessSourceView>;
  footer?: ReactNode;
}) {
  const { t } = useForkTranslation();
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div
        aria-hidden="true"
        className="hidden min-h-9 items-center gap-2.5 bg-muted/50 px-4 text-xs font-medium text-muted-foreground lg:flex"
      >
        <span className="w-20 shrink-0 pl-3">{t("financeEntries.table.columns.day")}</span>
        <span className="w-20 shrink-0">{t("financeEntries.table.columns.type")}</span>
        <span className="min-w-0 flex-2">{t("financeEntries.table.columns.line")}</span>
        <span className="w-28 shrink-0">{t("financeEntries.table.columns.product")}</span>
        <span className="min-w-0 flex-1">{t("financeEntries.table.columns.campaign")}</span>
        <span className="w-10 shrink-0">{t("financeEntries.table.columns.country")}</span>
        <span className="w-28 shrink-0 text-right">{t("financeEntries.table.columns.amount")}</span>
        <span className="min-w-0 flex-1">{t("financeEntries.table.columns.source")}</span>
        <span className="w-32 shrink-0">{t("financeEntries.table.columns.status")}</span>
      </div>
      <ul aria-label={t("financeEntries.table.title")} className="divide-y divide-border">
        {entries.map((entry) => (
          <LedgerRow
            key={entry.id}
            entry={entry}
            selected={entry.id === selectedId}
            onSelect={onSelect}
            sourcesById={sourcesById}
          />
        ))}
      </ul>
      {footer}
    </div>
  );
}
