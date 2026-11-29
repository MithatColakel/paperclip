/**
 * Fork (finance): how a ledger row reads on Kayıtlar (draft FinansKayitlar): its line, product, campaign and source in
 * the UI language. Names come from the server (areas, products, campaigns, sources, people); labels from
 * `finance-entries.json` (`financeEntries.*`).
 */
import {
  formatCurrencyCents,
  formatMoneyCents,
  type BusinessLedgerCategory,
  type BusinessLedgerEntryView,
  type BusinessPnlGroup,
  type BusinessSourceView,
} from "@paperclipai/shared";
import type { FinanceFormat } from "./finance-format";
import { entryAmountTone, entrySignedAmountCents, entrySignedUsdCents, type EntryAmountTone } from "./entries-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function categoryLabel(category: BusinessLedgerCategory, t: Translate): string {
  return t(`financeEntries.categories.${category}`);
}

export function groupLabel(group: BusinessPnlGroup, t: Translate): string {
  return t(`financeEntries.groups.${group}`);
}

/** "Alan / kalem": the area, else the line, with a sub-line (the category, the vendor, the subscription kind). */
export function entryLineText(entry: BusinessLedgerEntryView, t: Translate): { main: string; sub: string | null } {
  if (entry.virtual || entry.category === null) {
    return { main: groupLabel(entry.pnlGroup, t), sub: entry.virtual ? t("financeEntries.table.agentCostSub") : null };
  }
  const category = categoryLabel(entry.category, t);
  if (entry.area) return { main: entry.area.name, sub: [category, entry.vendor].filter(Boolean).join(" · ") };
  const subscription = [
    entry.subscriptionKind ? t(`financeEntries.table.subscriptionKinds.${entry.subscriptionKind}`) : null,
    entry.acquisition ? t(`financeEntries.table.acquisitions.${entry.acquisition}`) : null,
  ].filter(Boolean);
  if (subscription.length > 0) return { main: category, sub: subscription.join(" · ") };
  const detail = [entry.vendor, entry.note].filter((part) => typeof part === "string" && part.trim() !== "").join(" · ");
  return { main: category, sub: detail || null };
}

export function entryProductText(entry: BusinessLedgerEntryView, t: Translate): string {
  return entry.project?.name ?? t("financeEntries.table.shared");
}

/** One "Kampanya" column for the ad campaign and the Paperclip campaign (the second as a sub-line when both exist). */
export function entryCampaignText(entry: BusinessLedgerEntryView): { main: string | null; sub: string | null } {
  if (entry.campaign) return { main: entry.campaign.name, sub: entry.roadmapItem?.title ?? null };
  return { main: entry.roadmapItem?.title ?? null, sub: null };
}

/** "Kaynak": the source with how it sends ("Paperclip çeker · her sabah 07:00"), or who typed the row. */
export function entrySourceText(
  entry: BusinessLedgerEntryView,
  sourcesById: ReadonlyMap<string, BusinessSourceView>,
  t: Translate,
): { main: string; sub: string } {
  if (entry.virtual || entry.source?.mode === "internal") {
    return { main: t("financeEntries.table.internalSource"), sub: t("financeEntries.table.ways.internal") };
  }
  if (entry.writerKind === "user" || !entry.source) {
    return {
      main: entry.enteredBy ? t("financeEntries.table.manualBy", { name: entry.enteredBy.name }) : t("financeEntries.table.manual"),
      sub: t("financeEntries.table.ways.manual"),
    };
  }
  const schedule = entry.source.id ? sourcesById.get(entry.source.id)?.schedule : undefined;
  if (entry.source.mode === "device_push") {
    return {
      main: entry.source.name,
      sub:
        schedule?.kind === "device_daily"
          ? t("financeEntries.table.ways.deviceDaily", { time: schedule.utcTime })
          : t("financeEntries.table.ways.device"),
    };
  }
  return {
    main: entry.source.name,
    sub:
      schedule?.kind === "server_daily"
        ? t("financeEntries.table.ways.pullDaily", { time: schedule.localTime })
        : t("financeEntries.table.ways.pull"),
  };
}

/** The row's USD with its sign ("+212,70 $", "−44,10 $") and, for another currency, the original amount. */
export function entryAmountText(
  entry: BusinessLedgerEntryView,
  fmt: Pick<FinanceFormat, "locale">,
): { usd: string; original: string | null; tone: EntryAmountTone } {
  return {
    usd: formatMoneyCents(entrySignedUsdCents(entry), { locale: fmt.locale, decimals: 2, sign: "always" }),
    original:
      entry.currency === "USD" ? null : formatCurrencyCents(entrySignedAmountCents(entry), entry.currency, { locale: fmt.locale, sign: "always" }),
    tone: entryAmountTone(entry),
  };
}

/** The amount's colour: money in (the status green), an income deduction (destructive), money out (plain). */
export function entryAmountClass(tone: EntryAmountTone): string {
  if (tone === "deduction") return "text-destructive";
  return tone === "in" ? "text-(--status-task-icon-done)" : "text-foreground";
}
