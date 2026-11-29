/**
 * Fork (finance): the words of "Dikkat isteyenler" in the UI language (doc §4.1.4; phase-1b integration, decision 11).
 * The server sends each item's kind and the values its texts were built from (`params`, `calc-attention.ts`); the
 * screen words the item from them in Turkish or English with the shared formatters (§3.3). The server's Turkish
 * `title` and `detail` stay only as the fallback: for a kind this build does not word and for an item whose values are
 * missing or malformed. Phase 2's `unmapped_spend` and `stop_card` are worded here since the phase-2 integration.
 * Pure, so every kind is tested without React.
 */
import {
  BUSINESS_LEDGER_CATEGORY_KEYS,
  formatCount,
  formatDayShort,
  formatMoneyCents,
  formatMonthName,
  formatPercent,
  formatRatio,
  isBusinessDay,
  isBusinessMonth,
  type BusinessAttentionItem,
  type BusinessDay,
  type BusinessFinanceLocale,
  type BusinessLedgerCategory,
} from "@paperclipai/shared";
import { categoryLabel } from "./entries-text";

type Translate = (key: string, options?: Record<string, unknown>) => string;
type Params = NonNullable<BusinessAttentionItem["params"]>;

export interface AttentionText {
  title: string;
  detail: string;
}

const KEY = "financeOverview.attention.items";
/** A cents string as the server writes it (`numeric(24,7)`), checked before it reaches a formatter that throws. */
const CENTS = /^-?\d{1,18}(?:\.\d{1,7})?$/;

/** A missing value (`undefined` or `null`) as null; anything else the reader could not use as `false`. */
type Read<T> = T | null | false;

function text(params: Params, key: string): string | null {
  const value = params[key];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function day(params: Params, key: string): Read<BusinessDay> {
  const value = params[key];
  if (value === null || value === undefined) return null;
  return typeof value === "string" && isBusinessDay(value) ? value : false;
}

function whole(params: Params, key: string): Read<number> {
  const value = params[key];
  if (value === null || value === undefined) return null;
  return typeof value === "number" && Number.isInteger(value) ? value : false;
}

function cents(params: Params, key: string): Read<string> {
  const value = params[key];
  if (value === null || value === undefined) return null;
  return typeof value === "string" && CENTS.test(value) ? value : false;
}

function category(params: Params, key: string): BusinessLedgerCategory | null {
  const value = params[key];
  return typeof value === "string" && (BUSINESS_LEDGER_CATEGORY_KEYS as readonly string[]).includes(value)
    ? (value as BusinessLedgerCategory)
    : null;
}

interface Words {
  t: Translate;
  locale: BusinessFinanceLocale;
  money: (value: string) => string;
  day: (value: BusinessDay) => string;
  count: (value: number) => string;
}

function sourceError(params: Params, words: Words): AttentionText | null {
  const name = text(params, "sourceName");
  const last = day(params, "lastDataDay");
  if (!name || last === false) return null;
  return {
    title: words.t(`${KEY}.source_error.title`, { name }),
    detail: last ? words.t(`${KEY}.source_error.detail`, { day: words.day(last) }) : words.t(`${KEY}.source_error.detailNoData`),
  };
}

function sourceLate(params: Params, words: Words): AttentionText | null {
  const name = text(params, "sourceName");
  const last = day(params, "lastDataDay");
  const missing = whole(params, "missingDays");
  if (!name || last === false || missing === false) return null;
  return {
    title:
      missing !== null && missing > 0
        ? words.t(`${KEY}.source_late.title`, { name, count: missing, n: words.count(missing) })
        : words.t(`${KEY}.source_late.titleNoCount`, { name }),
    detail: last ? words.t(`${KEY}.source_late.detail`, { day: words.day(last) }) : words.t(`${KEY}.source_late.detailNoData`),
  };
}

function sourceExpiring(params: Params, words: Words): AttentionText | null {
  const name = text(params, "sourceName");
  const days = whole(params, "expiresInDays");
  if (!name || days === false) return null;
  const detail =
    days === null
      ? words.t(`${KEY}.source_expiring.detailSoon`)
      : days <= 0
        ? words.t(`${KEY}.source_expiring.detailToday`)
        : words.t(`${KEY}.source_expiring.detail`, { count: days, n: words.count(days) });
  return { title: words.t(`${KEY}.source_expiring.title`, { name }), detail };
}

/** "4.500 $'ın 4.180 $'ı harcandı; ay sonu tahmini 4.640 $." (with the share when the server sent one). */
function spentLine(params: Params, words: Words, withShare: boolean): string | null {
  const plan = cents(params, "planCents");
  const spent = cents(params, "spentCents");
  const forecast = cents(params, "forecastCents");
  if (!plan || !spent || !forecast) return null;
  const values = { plan: words.money(plan), spent: words.money(spent), forecast: words.money(forecast) };
  const share = withShare ? params.spentPercent : null;
  if (typeof share === "string" && CENTS.test(share)) {
    return words.t(`${KEY}.spentShare`, { ...values, percent: formatPercent(share, { locale: words.locale }) });
  }
  return words.t(`${KEY}.spent`, values);
}

function budgetOverrun(item: BusinessAttentionItem, params: Params, words: Words): AttentionText | null {
  const name = text(params, "areaName");
  const fill = day(params, "fillDay");
  const over = cents(params, "overByCents");
  const spent = spentLine(params, words, false);
  if (!name || fill === false || over === false || !spent) return null;
  const title = fill
    ? words.t(params.filled === true ? `${KEY}.budget_overrun.titleFilled` : `${KEY}.budget_overrun.titleFills`, { name, day: words.day(fill) })
    : words.t(`${KEY}.budget_overrun.titleOver`, { name });
  // An open overrun card is the owner's to answer (overrun cards go to the company's owners, §10.3).
  const openCard = Boolean(item.link.interactionId) || Boolean(text(params, "interactionId"));
  const card = openCard
    ? over
      ? words.t(`${KEY}.budget_overrun.cardOpen`, { over: words.money(over) })
      : words.t(`${KEY}.budget_overrun.cardOpenNoAmount`)
    : params.cardNeeded === true
      ? words.t(`${KEY}.budget_overrun.cardNeeded`)
      : "";
  return { title, detail: card ? `${spent} ${card}` : spent };
}

function budgetWarn(params: Params, words: Words): AttentionText | null {
  const name = text(params, "areaName");
  const detail = spentLine(params, words, true);
  if (!name || !detail) return null;
  return { title: words.t(`${KEY}.budget_warn.title`, { name }), detail };
}

function missingInvoice(params: Params, words: Words): AttentionText | null {
  const vendor = text(params, "vendor");
  const line = category(params, "category");
  const last = day(params, "lastEnteredDay");
  if (!vendor || !line || !last) return null;
  return {
    title: words.t(`${KEY}.missing_invoice.title`, { vendor }),
    detail: words.t(`${KEY}.missing_invoice.detail`, { category: categoryLabel(line, words.t), day: words.day(last) }),
  };
}

function fxEstimated(params: Params, words: Words): AttentionText | null {
  const entries = whole(params, "entryCount");
  if (!entries || entries <= 0) return null;
  const values = { count: entries, n: words.count(entries) };
  return { title: words.t(`${KEY}.fx_estimated.title`, values), detail: words.t(`${KEY}.fx_estimated.detail`, values) };
}

/** Phase 2: ad spend no budget area counts (`{ month, spentCents, campaignCount }`, `calc-attention.ts`). */
function unmappedSpend(params: Params, words: Words): AttentionText | null {
  const spent = cents(params, "spentCents");
  const campaigns = whole(params, "campaignCount");
  if (!spent || campaigns === false || (campaigns !== null && campaigns < 0)) return null;
  const count = campaigns ?? 0;
  return {
    title: words.t(`${KEY}.unmapped_spend.title`, { amount: words.money(spent) }),
    detail:
      count > 0
        ? words.t(`${KEY}.unmapped_spend.detail`, { count, n: words.count(count) })
        : words.t(`${KEY}.unmapped_spend.detailNoCampaign`),
  };
}

/** A month the server wrote ("2026-11"). */
function month(params: Params, key: string): string | null {
  const value = params[key];
  return typeof value === "string" && isBusinessMonth(value) ? value : null;
}

/**
 * Phase-2 integration: an open stop card, or a losing ad campaign that has none yet (`{ campaignName, cardOpen, month,
 * monthSpendCents, verdictRatio, verdictDays, targetRatio, … }`, `stopItems` in `calc-attention.ts`). The ratio clause
 * shows only with the three values the card's `why` uses ("60 günde her 1 $ 0,58 $ getiriyor, hedef en az 1,00 $").
 */
function stopCard(item: BusinessAttentionItem, params: Params, words: Words): AttentionText | null {
  const name = text(params, "campaignName");
  const spentMonth = month(params, "month");
  const spent = cents(params, "monthSpendCents");
  const ratio = cents(params, "verdictRatio");
  const target = cents(params, "targetRatio");
  const days = whole(params, "verdictDays");
  if (!name || !spentMonth || !spent || ratio === false || target === false || days === false) return null;
  const open = params.cardOpen === true || Boolean(item.link.interactionId);
  const values = { month: formatMonthName(spentMonth, words.locale), amount: words.money(spent) };
  const spendLine =
    ratio && target && days && days > 0
      ? words.t(`${KEY}.stop_card.spentRatio`, {
          ...values,
          days,
          ratio: formatRatio(ratio, { locale: words.locale }),
          target: formatRatio(target, { locale: words.locale }),
        })
      : words.t(`${KEY}.stop_card.spent`, values);
  return {
    title: words.t(open ? `${KEY}.stop_card.titleOpen` : `${KEY}.stop_card.titleLosing`, { name }),
    detail: `${spendLine} ${words.t(open ? `${KEY}.stop_card.cardOpen` : `${KEY}.stop_card.cardNeeded`)}`,
  };
}

/** The item's words in this language, or null when this build cannot word it from its values. */
export function attentionWords(item: BusinessAttentionItem, t: Translate, locale: BusinessFinanceLocale): AttentionText | null {
  const params = item.params;
  if (!params || typeof params !== "object") return null;
  const words: Words = {
    t,
    locale,
    money: (value) => formatMoneyCents(value, { locale }),
    day: (value) => formatDayShort(value, locale),
    count: (value) => formatCount(value, { locale }),
  };
  switch (item.kind) {
    case "source_error":
      return sourceError(params, words);
    case "source_late":
      return sourceLate(params, words);
    case "source_expiring":
      return sourceExpiring(params, words);
    case "budget_overrun":
      return budgetOverrun(item, params, words);
    case "budget_warn":
      return budgetWarn(params, words);
    case "missing_invoice":
      return missingInvoice(params, words);
    case "fx_estimated":
      return fxEstimated(params, words);
    case "unmapped_spend":
      return unmappedSpend(params, words);
    case "stop_card":
      return stopCard(item, params, words);
    default:
      // A kind this build does not know keeps the server's words.
      return null;
  }
}

/** What an attention row shows: the UI's own words, else the server's Turkish text (decision 11). */
export function attentionText(item: BusinessAttentionItem, t: Translate, locale: BusinessFinanceLocale): AttentionText {
  return attentionWords(item, t, locale) ?? { title: item.title, detail: item.detail };
}
