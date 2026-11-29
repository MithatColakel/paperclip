/**
 * Fork (finance): the attention list of Genel bakış, "Dikkat isteyenler" (doc §4.1.4), as a pure rule. The summary
 * service loads the source cards, the budgets view, the recurring invoice reminders and the count of rows priced with a
 * last-known rate, and this file turns them into items ordered by severity (`BUSINESS_ATTENTION_KINDS`). Public through
 * `../business-finance.ts`.
 *
 * The screens word each item from its `kind` and `params` in the UI language, Turkish or English (decision 11 of the
 * phase-1b integration, 2026-11-29); `params` therefore carries every value a text needs, and every item has it. The
 * Turkish `title` and `detail` built here, like the server's card texts (§10.1, §3.3: no suffix on a variable except
 * after `$`, "4.500 $'ın 4.180 $'ı", dates as "{gün} tarihinde"), are only the fallback of a screen that does not know
 * the kind. Phase-2 kinds: `unmapped_spend` reads `unmappedSpend` (campaign mapping); `stop_card` reads `stopCards`
 * (phase-2 integration, 2026-11-29: open stop cards, and losing ad campaigns that need one).
 */
import { compareCents, normalizeCents, type MoneyInput } from "../money.js";
import {
  BUSINESS_ATTENTION_KINDS, BUSINESS_ATTENTION_SEVERITY, businessCategoryMeta, type BusinessAttentionKind,
  type BusinessBudgetPaceStatus, type BusinessDay, type BusinessLedgerCategory, type BusinessMonth,
  type BusinessPercent, type BusinessSourceDisplayStatus, type BusinessSourceMode,
} from "./constants.js";
import { formatCount, formatDayShort, formatMoneyCents, formatMonthName, formatPercent, formatRatio } from "./format.js";
import { dayDiff, isCurrentBusinessMonth } from "./time.js";

/** One "Dikkat isteyenler" row of `GET /summary` (§6.3.4). */
export interface BusinessAttentionItem {
  kind: BusinessAttentionKind;
  severity: "high" | "normal";
  /** Turkish fallback text (the server's card-text rule, §10.1); screens word the item from `kind` and `params`. */
  title: string;
  detail: string;
  /** A company-relative screen path ("/finance/sources"); an open card adds its interaction. */
  link: { path: string; interactionId?: string };
  /**
   * The values the texts were built from (ids, names, cents strings, days, counts), from which the screens word the
   * item in their language (decision 11). `attentionItems` always sets it.
   */
  params?: Record<string, string | number | boolean | null>;
}

/** A source card as the summary reads it (`BusinessSourceView` fields). */
export interface BusinessAttentionSourceInput {
  sourceId: string;
  name: string;
  mode: BusinessSourceMode;
  displayStatus: BusinessSourceDisplayStatus;
  statusCode: string | null;
  lastDataDay: BusinessDay | null;
  expiresInDays: number | null;
}
/** A budget area of the viewed month (`BusinessBudgetsView.areas` fields). */
export interface BusinessAttentionAreaInput {
  areaId: string;
  name: string;
  paceStatus: BusinessBudgetPaceStatus;
  planCents: MoneyInput | null;
  spentCents: MoneyInput;
  spentPercent: BusinessPercent | null;
  forecastCents: MoneyInput;
  overByCents: MoneyInput | null;
  fillDay: BusinessDay | null;
  filled: boolean;
  warn: boolean;
  cardNeeded: boolean;
  /** The area's open overrun card, if any. */
  openOverrunInteractionId: string | null;
}
/** A recurring invoice without an entry this month (§4.1.3). */
export interface BusinessAttentionReminderInput {
  recurringKey: string;
  vendor: string;
  category: BusinessLedgerCategory;
  lastEnteredDay: BusinessDay;
}
export interface BusinessAttentionInput {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  /** `late_source_warning_enabled` (the "Gecikti" status itself never switches off). */
  lateSourceWarningEnabled: boolean;
  sources: readonly BusinessAttentionSourceInput[];
  /** Budget items are listed for the current month only (the pace rules speak of the month in progress). */
  areas: readonly BusinessAttentionAreaInput[];
  reminders: readonly BusinessAttentionReminderInput[];
  /** Non-voided rows of the month priced with a last-known rate (`fx_estimated`). */
  fxEstimatedEntries: number;
  /**
   * Phase 2 (campaign mapping): the month's ad spend without an area, Bütçe's "Alana bağlı değil" line, and how many ad
   * campaigns it comes from (`loadBusinessUnmappedAdSpend` on the server); omitted or null when there is none.
   */
  unmappedSpend?: { spentCents: MoneyInput; campaignCount: number } | null;
  /**
   * Phase 2 (stop cards, §4.1.4 `stop_card`): every open stop card (`linkId` and `interactionId` set), and the losing
   * ad campaigns of the month that need one (`linkId` null: stop cards on, no open card, no "Durdur" answer and no
   * "Devam et" wait), with Getiri's numbers when the list was read. The server sends the open cards first.
   */
  stopCards?: readonly BusinessAttentionStopInput[] | null;
}

/** One `stop_card` item's input: an ad campaign with an open stop card, or a losing one that needs a card. */
export interface BusinessAttentionStopInput {
  campaignId: string;
  name: string;
  /** The open card (both set), or null when no card is open yet. */
  linkId: string | null;
  interactionId: string | null;
  /** The month of `monthSpendCents` (the month of the last complete day, as on the stop card). */
  month: BusinessMonth;
  monthSpendCents: MoneyInput;
  /** The ratio at `verdictDays` and the profitable minimum the verdict used. */
  verdictRatio: string | null;
  verdictDays: number;
  targetRatio: string;
}

const TR = { locale: "tr" } as const;
const money = (cents: MoneyInput | null | undefined) => formatMoneyCents(cents, TR);
const day = (value: BusinessDay) => formatDayShort(value, "tr");
const SOURCES_PATH = "/finance/sources";
const BUDGET_PATH = "/finance/budget";
const RETURNS_PATH = "/finance/returns";

function item(
  kind: BusinessAttentionKind,
  title: string,
  detail: string,
  link: BusinessAttentionItem["link"],
  params: NonNullable<BusinessAttentionItem["params"]>,
): BusinessAttentionItem {
  return { kind, severity: BUSINESS_ATTENTION_SEVERITY[kind], title, detail, link, params };
}

/** "The source's flow" of an expiring credential: the key page of a server pull, the setup page of a device. */
function sourceFlowPath(source: BusinessAttentionSourceInput): string {
  if (source.mode === "server_pull") return `${SOURCES_PATH}/${source.sourceId}/connect`;
  if (source.mode === "device_push") return `${SOURCES_PATH}/${source.sourceId}/device-setup`;
  return SOURCES_PATH;
}

function sourceItems(input: BusinessAttentionInput): BusinessAttentionItem[] {
  const items: BusinessAttentionItem[] = [];
  for (const source of input.sources) {
    const base = { sourceId: source.sourceId, sourceName: source.name, statusCode: source.statusCode, lastDataDay: source.lastDataDay };
    if (source.displayStatus === "error") {
      const last = source.lastDataDay ? `son veri günü ${day(source.lastDataDay)}` : "henüz veri gelmedi";
      items.push(item("source_error", `${source.name}: veri gelmiyor`, `Kaynak Hata durumunda; ${last}. Nedeni ve yapılacak iş Kaynaklar'da.`, { path: SOURCES_PATH }, base));
    } else if (source.displayStatus === "late" && input.lateSourceWarningEnabled) {
      const missing = source.lastDataDay ? Math.max(0, dayDiff(input.asOfDay, source.lastDataDay)) : null;
      const title = missing && missing > 0
        ? `${source.name} ${formatCount(missing, TR)} gündür veri göndermedi`
        : `${source.name} veri göndermedi`;
      const detail = source.lastDataDay
        ? `Son veri günü ${day(source.lastDataDay)}; sonraki günlerin rakamları eksik, gerçek tutar biraz farklı olabilir.`
        : "Bu kaynaktan henüz veri gelmedi; rakamları eksik.";
      items.push(item("source_late", title, detail, { path: SOURCES_PATH }, { ...base, missingDays: missing }));
    } else if (source.displayStatus === "expiring") {
      const days = source.expiresInDays;
      const detail = days === null
        ? "Anahtarın süresi yakında doluyor; yenilenmezse bu kaynaktan rakam gelmez."
        : days <= 0
          ? "Anahtarın süresi bugün doluyor; yenilenmezse bu kaynaktan rakam gelmez."
          : `Anahtarın süresi ${formatCount(days, TR)} gün içinde doluyor; yenilenmezse bu kaynaktan rakam gelmez.`;
      items.push(item("source_expiring", `${source.name} anahtarının süresi doluyor`, detail, { path: sourceFlowPath(source) }, { ...base, expiresInDays: days }));
    }
  }
  return items;
}

function budgetItems(input: BusinessAttentionInput): BusinessAttentionItem[] {
  if (!isCurrentBusinessMonth(input.month, input.asOfDay)) return [];
  const items: BusinessAttentionItem[] = [];
  for (const area of input.areas) {
    const amounts = {
      areaId: area.areaId,
      areaName: area.name,
      planCents: area.planCents === null ? null : String(area.planCents),
      spentCents: String(area.spentCents),
      spentPercent: area.spentPercent,
      forecastCents: String(area.forecastCents),
      fillDay: area.fillDay,
    };
    const spentLine = `${money(area.planCents)}'ın ${money(area.spentCents)}'ı harcandı; ay sonu tahmini ${money(area.forecastCents)}.`;
    if (area.paceStatus === "will_exceed") {
      const title = area.fillDay
        ? `${area.name} bütçesi ${day(area.fillDay)} tarihinde ${area.filled ? "doldu" : "dolacak"}`
        : `${area.name} bütçesini aşacak`;
      const cardLine = area.openOverrunInteractionId
        ? ` Kart sende: ${money(area.overByCents)} ek ver ya da tavanı koru.`
        : area.cardNeeded
          ? " Aşım kartı açılmadı; Bütçe'den açabilirsin."
          : "";
      const link = area.openOverrunInteractionId
        ? { path: `/decision-center/interaction/${area.openOverrunInteractionId}`, interactionId: area.openOverrunInteractionId }
        : { path: BUDGET_PATH };
      items.push(item("budget_overrun", title, `${spentLine}${cardLine}`, link, {
        ...amounts,
        overByCents: area.overByCents === null ? null : String(area.overByCents),
        filled: area.filled,
        cardNeeded: area.cardNeeded,
        interactionId: area.openOverrunInteractionId,
      }));
    } else if (area.warn) {
      const share = area.spentPercent === null ? "" : ` (${formatPercent(area.spentPercent, TR)})`;
      items.push(item(
        "budget_warn",
        `${area.name} bütçesi uyarı eşiğine geldi`,
        `${money(area.planCents)}'ın ${money(area.spentCents)}'ı harcandı${share}; ay sonu tahmini ${money(area.forecastCents)}.`,
        { path: BUDGET_PATH },
        amounts,
      ));
    }
  }
  return items;
}

function reminderItems(input: BusinessAttentionInput): BusinessAttentionItem[] {
  return input.reminders.map((reminder) => item(
    "missing_invoice",
    `${reminder.vendor} faturası girilmedi`,
    `${businessCategoryMeta(reminder.category).tr} · son kayıt ${day(reminder.lastEnteredDay)}. Her ay tekrarlanan bu gider kendiliğinden yazılmaz; Kayıtlar'dan gir.`,
    // Decision 7 (2026-11-29): Kayıtlar opens "Gider gir" prefilled from the reminder its key names.
    { path: `/finance/entries?new=expense&recurringKey=${encodeURIComponent(reminder.recurringKey)}` },
    { recurringKey: reminder.recurringKey, vendor: reminder.vendor, category: reminder.category, lastEnteredDay: reminder.lastEnteredDay },
  ));
}

function fxItems(input: BusinessAttentionInput): BusinessAttentionItem[] {
  if (input.fxEstimatedEntries <= 0) return [];
  return [item(
    "fx_estimated",
    `${formatCount(input.fxEstimatedEntries, TR)} kayıt son bilinen kurla çevrildi`,
    "O günün kuru girilmediği için bu kayıtlar son bilinen kurla dolara çevrildi ve Tahmini sayılıyor. Kayıtlar'da listelenir; günün kurunu Ayarlar › Kurlar'dan gir.",
    // Decision 7 (2026-11-29), narrowed by review 1b #16: Kayıtlar filtered to exactly the rows counted here, those
    // priced with a last-known rate (`fxEstimated=1` → `fxEstimatedOnly`), not every estimated row of the month.
    { path: "/finance/entries?fxEstimated=1" },
    { entryCount: input.fxEstimatedEntries },
  )];
}

/**
 * Phase 2: ad spend of the viewed month that no budget area counts (§4.1.4 `unmapped_spend`, the same amount as Bütçe's
 * "Alana bağlı değil" line). Its campaigns are mapped to their product's area, or an area of their channel and product
 * is opened (which takes the rows at once, decision B). The link opens the mapping list on Getiri, "Alana bağlı olmayan
 * kampanyalar" (`?mapping=1`, phase-2 integration 2026-11-29; it linked Bütçe before), on that month.
 */
function unmappedItems(input: BusinessAttentionInput): BusinessAttentionItem[] {
  const unmapped = input.unmappedSpend;
  if (!unmapped || compareCents(unmapped.spentCents, 0) <= 0) return [];
  const detail = unmapped.campaignCount > 0
    ? `${formatCount(unmapped.campaignCount, TR)} reklam kampanyasının harcaması hiçbir bütçe alanında sayılmıyor. Kampanyayı ürününün alanına bağla ya da o kanal ve ürün için bir alan aç.`
    : "Bu harcama hiçbir bütçe alanında sayılmıyor. O kanal ve ürün için bir alan aç.";
  const path = isCurrentBusinessMonth(input.month, input.asOfDay)
    ? `${RETURNS_PATH}?mapping=1`
    : `${RETURNS_PATH}?month=${input.month}&mapping=1`;
  return [item(
    "unmapped_spend",
    `${money(unmapped.spentCents)} reklam harcaması bir alana bağlı değil`,
    detail,
    { path },
    { month: input.month, spentCents: normalizeCents(unmapped.spentCents), campaignCount: unmapped.campaignCount },
  )];
}

/**
 * Phase 2 (§4.1.4 `stop_card`, §10.4): an open stop card waits in the Decision Center (its interaction on the link), and a
 * losing ad campaign that has no card yet asks for one; both link the campaign's Getiri row, where the card is opened
 * (`POST /campaign-stops`) or followed. The server decides which campaigns need a card (see `stopCards`).
 */
function stopItems(input: BusinessAttentionInput): BusinessAttentionItem[] {
  return (input.stopCards ?? []).map((stop) => {
    const open = stop.linkId !== null && stop.interactionId !== null;
    const ratio = stop.verdictRatio === null
      ? ""
      : `; ${stop.verdictDays} günde her 1 $ ${formatRatio(stop.verdictRatio, TR)} getiriyor, hedef en az ${formatRatio(stop.targetRatio, TR)}`;
    const spendLine = `${formatMonthName(stop.month, "tr")} harcaması ${money(stop.monthSpendCents)}${ratio}.`;
    // Phase-2 review #4: the campaign's row is in the month of its numbers (the month of the last complete day). On the
    // 1st that is the previous month, which Getiri does not open by default, so the link names it, as `unmappedItems` does.
    const path = isCurrentBusinessMonth(stop.month, input.asOfDay)
      ? `${RETURNS_PATH}?campaign=${stop.campaignId}`
      : `${RETURNS_PATH}?month=${stop.month}&campaign=${stop.campaignId}`;
    const link: BusinessAttentionItem["link"] = open ? { path, interactionId: stop.interactionId as string } : { path };
    return item(
      "stop_card",
      open ? `${stop.name} reklamı için durdurma kararı bekleniyor` : `${stop.name} reklamı zararda`,
      open ? `${spendLine} Kart Karar merkezinde cevaplanır.` : `${spendLine} Durdurma kartı açılmadı; Getiri'den açabilirsin.`,
      link,
      {
        campaignId: stop.campaignId,
        campaignName: stop.name,
        cardOpen: open,
        linkId: open ? stop.linkId : null,
        interactionId: open ? stop.interactionId : null,
        month: stop.month,
        monthSpendCents: normalizeCents(stop.monthSpendCents),
        verdictRatio: stop.verdictRatio,
        verdictDays: stop.verdictDays,
        targetRatio: stop.targetRatio,
      },
    );
  });
}

/**
 * §4.1.4, most severe first: source errors, overruns of the current month, stop cards (phase 2), late sources (while
 * the late warning is on), expiring credentials, missing recurring invoices, budget warnings (spent at the warning
 * percent, not over), rows priced with a last-known rate, ad spend without an area (phase 2). Within a kind, in the
 * order of the inputs.
 */
export function attentionItems(input: BusinessAttentionInput): BusinessAttentionItem[] {
  const items = [
    ...sourceItems(input), ...budgetItems(input), ...stopItems(input), ...reminderItems(input), ...fxItems(input), ...unmappedItems(input),
  ];
  const rank = (kind: BusinessAttentionKind) => BUSINESS_ATTENTION_KINDS.indexOf(kind);
  return items
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => rank(a.entry.kind) - rank(b.entry.kind) || a.index - b.index)
    .map(({ entry }) => entry);
}
