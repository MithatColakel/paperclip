/**
 * Fork (finance): the Turkish texts of the finance decision cards and their host tasks (doc/business-finance.md
 * §10.1–§10.3, §10.5). Pure: no database.
 *
 * Built only from numbers the server computed and froze (H2). Amounts go through the shared formatters with the
 * Turkish locale (§3.3): whole dollars on the card, two decimals for campaign rows in the technical details, U+2212
 * for a minus and a no-break space before `$`. A suffix is attached only after `$` ("4.500 $'dan 6.000 $'a"); days
 * read "{gün} tarihinde" ("30 Kasım tarihinde"), never "30 Kas'ta". Names are cleaned (no line breaks or question
 * marks, a task-identifier look-alike gets a no-break hyphen so `lintDecisionCard` reads one plain question) and cut
 * with an ellipsis so every field fits `DECISION_CARD_LIMITS` (question 100, what and why 300, ifYes and ifNo 240);
 * numbers are never cut. `technicalDetails` (shown collapsed) carries every number as plain lines.
 */
import {
  BUSINESS_AD_CHANNELS,
  BUSINESS_SOURCE_SERVICES,
  BUSINESS_STOP_CARD_COOLDOWN_DAYS,
  DECISION_CARD_LIMITS,
  compareCents,
  formatCount,
  formatDayLong,
  formatMoneyCents,
  formatMonthLabel,
  formatMonthName,
  formatPercent,
  formatRatio,
  businessSourceNeedsOwnerInput,
  subtractCents,
  type BusinessAreaChannel,
  type BusinessBudgetExpected,
  type BusinessRequestResult,
  type BusinessSourceService,
  type BusinessVerdict,
  type DecisionCard,
} from "@paperclipai/shared";

/** Everything a finance card needs besides its route: the host task, the interaction and the card itself. */
export interface FinanceCardTexts {
  taskTitle: string;
  taskDescription: string;
  /** The interaction's title (the thread line). */
  title: string;
  card: DecisionCard;
  acceptLabel: string;
  rejectLabel: string;
}

const LOCALE = { locale: "tr" } as const;
const ELLIPSIS = "…";
const TASK_IDENTIFIER_LOOKALIKE = /\b([A-Z][A-Z0-9]{1,9})-(\d+)\b/g;
const NON_BREAKING_HYPHEN = "‑";

const VERDICT_TR: Record<BusinessVerdict, string> = { profitable: "Kârlı", borderline: "Sınırda", losing: "Zararda", early: "Erken" };
const REQUEST_RESULT_TR: Record<BusinessRequestResult, string> = {
  met: "Tuttu",
  partial: "Kısmen",
  missed: "Tutmadı",
  running: "Sürüyor",
  not_started: "Başlamadı",
  not_evaluated: "Ölçülmedi",
};

/** Whole dollars, Turkish ("4.500 $"). */
function money(cents: string): string {
  return formatMoneyCents(cents, LOCALE);
}
/** Two decimals, Turkish ("1.620,00 $"). */
function moneyExact(cents: string): string {
  return formatMoneyCents(cents, { ...LOCALE, decimals: 2 });
}

/** A name ready for a card: one line, no question mark, no task-identifier look-alike, never empty. */
export function cleanCardName(raw: string | null | undefined): string {
  const cleaned = (raw ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/[?？]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(TASK_IDENTIFIER_LOOKALIKE, `$1${NON_BREAKING_HYPHEN}$2`);
  return cleaned.length > 0 ? cleaned : "—";
}

/** Cuts a text to `max` characters (UTF-16 units, as zod counts them) with an ellipsis, never inside a pair. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  for (const char of Array.from(text)) {
    if (out.length + char.length > max - ELLIPSIS.length) break;
    out += char;
  }
  return `${out.trimEnd()}${ELLIPSIS}`;
}

/** Fills `build(name)` into `max` by cutting only the name; the rest of the template (numbers) stays whole. */
export function fitName(build: (name: string) => string, name: string, max: number): string {
  const full = build(name);
  if (full.length <= max) return full;
  const room = max - build("").length;
  return build(room > ELLIPSIS.length ? cutText(name, room) : ELLIPSIS);
}

/** A list of names joined with commas, cut as a whole. */
function fitNames(build: (names: string) => string, names: string[], max: number): string {
  return fitName(build, names.map(cleanCardName).join(", "), max);
}

function isAdChannel(channel: BusinessAreaChannel): boolean {
  return (BUSINESS_AD_CHANNELS as readonly string[]).includes(channel);
}

const HOST_TASK_RULE = "Bu görev yalnız bir Finans karar kartını taşır; üzerinde çalışılmaz ve kimseye atanmaz.";

function hostTaskDescription(where: string): string {
  return [
    HOST_TASK_RULE,
    "Kartı Karar merkezinde cevaplayın; cevaplar kesindir (geri alınmaz, karşı tutar yazılmaz).",
    `Sonuç ${where} ekranında görünür. Ajanlar sonucu Finans'ın kendi okuma yollarından öğrenir.`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// §10.2 Budget request ("Bütçe ve para")
// ---------------------------------------------------------------------------

export interface BudgetRequestCardInput {
  areaName: string;
  channel: BusinessAreaChannel;
  month: string;
  /** The area's effective plan for the month when the request opened (carried over from an earlier month, or null). */
  currentPlanCents: string | null;
  carriedOverFrom: string | null;
  requestedCents: string;
  /** The requester's own words (a person's text). */
  reason: string;
  campaigns: Array<{ name: string; monthSpendCents: string; brandSearch: boolean; ratio60?: string | null; verdict?: BusinessVerdict | null }>;
  /** The current month's status of the area (Bütçe's numbers when the request opened). */
  monthStatus: { month: string; planCents: string | null; spentCents: string; forecastCents: string; fillDay: string | null };
  expectedEffect: { increaseCents: string; revenue60Cents: string } | null;
  expected: BusinessBudgetExpected;
  previousRequests: Array<{ month: string; fromCents: string | null; toCents: string; result: BusinessRequestResult }>;
  requesterName: string | null;
  draftedByAgentName: string | null;
}

export function budgetRequestCardTexts(input: BudgetRequestCardInput): FinanceCardTexts {
  const area = cleanCardName(input.areaName);
  const monthName = formatMonthName(input.month, "tr");
  const monthLabel = formatMonthLabel(input.month, "tr");
  const requested = money(input.requestedCents);
  const current = input.currentPlanCents;
  const direction = current === null ? 0 : compareCents(input.requestedCents, current);
  const question =
    current === null || direction === 0
      ? fitName((name) => `${name} için ${monthName} bütçesi ${requested} olsun mu?`, area, DECISION_CARD_LIMITS.question)
      : fitName(
          // Vowel harmony of the question particle: "çıksın mı?", "insin mi?".
          (name) => `${name} ${monthName} bütçesi ${money(current)}'dan ${requested}'a ${direction > 0 ? "çıksın mı" : "insin mi"}?`,
          area,
          DECISION_CARD_LIMITS.question,
        );
  const base = `Aylık bütçe ${requested} olur.`;
  const what =
    direction > 0 || current === null
      ? input.campaigns.length > 0
        ? fitNames((names) => `${base} Artış şu kampanyalara gider: ${names}.`, input.campaigns.map((campaign) => campaign.name), DECISION_CARD_LIMITS.what)
        : base
      : base;
  const why = cutText(input.reason.replace(/\s+/g, " ").trim() || "—", DECISION_CARD_LIMITS.why);
  const ifYes = isAdChannel(input.channel)
    ? `${monthName} planı ${requested} olur. Harcama tavanını reklam panelinde doğru cihazdan bir kişi ya da uygulamanın ajanı değiştirir.`
    : `${monthName} planı ${requested} olur.`;
  const ifNo = current === null ? `${monthName} için onaylı bütçe olmaz.` : `${monthName} bütçesi ${money(current)} kalır.`;

  const lines: string[] = [
    "Bütçe isteği",
    `Alan: ${area}`,
    `Ay: ${monthLabel}`,
    current === null
      ? "Mevcut plan: yok"
      : `Mevcut plan: ${money(current)}${input.carriedOverFrom ? ` (${formatMonthLabel(input.carriedOverFrom, "tr")} bütçesi geçerli)` : ""}`,
    `İstenen: ${requested}`,
    `Fark: ${formatMoneyCents(subtractCents(input.requestedCents, current ?? "0"), { ...LOCALE, sign: "always" })}`,
    `${formatMonthLabel(input.monthStatus.month, "tr")} durumu: plan ${input.monthStatus.planCents === null ? "yok" : money(input.monthStatus.planCents)}, harcanan ${money(input.monthStatus.spentCents)}, ay sonu tahmini ${money(input.monthStatus.forecastCents)}, dolma günü ${input.monthStatus.fillDay ? formatDayLong(input.monthStatus.fillDay, "tr") : "—"}`,
  ];
  if (input.campaigns.length > 0) {
    lines.push("Artışın gideceği kampanyalar:");
    const spendMonth = formatMonthName(input.monthStatus.month, "tr");
    for (const campaign of input.campaigns) {
      const parts = [`${spendMonth} harcaması ${moneyExact(campaign.monthSpendCents)}`];
      if (campaign.ratio60) parts.push(`60 günde her 1 $ → ${formatRatio(campaign.ratio60, LOCALE)}`);
      if (campaign.ratio60 && campaign.verdict) parts.push(`hüküm ${VERDICT_TR[campaign.verdict]}`);
      if (campaign.brandSearch) parts.push("Dikkat: marka araması (bir kısmı reklamsız da gelirdi)");
      lines.push(`- ${cleanCardName(campaign.name)}: ${parts.join("; ")}`);
    }
  }
  lines.push(
    input.expectedEffect
      ? `Beklenen etki (tahmini): ${formatMoneyCents(input.expectedEffect.increaseCents, { ...LOCALE, sign: "always" })} harcama, 60 günde yaklaşık ${money(input.expectedEffect.revenue60Cents)} gelir`
      : "Beklenen etki: hesaplanmadı (işaretli kampanyaların 60 günlük getirisi yok)",
  );
  const targets: string[] = [];
  if (typeof input.expected.newSubscribersPerMonth === "number") targets.push(`ayda ${input.expected.newSubscribersPerMonth} yeni ücretli abone`);
  if (input.expected.ratio60Min) targets.push(`60 günde her 1 $ için en az ${formatRatio(input.expected.ratio60Min, LOCALE)}`);
  lines.push(`Beklenen sonuç: ${targets.length > 0 ? targets.join("; ") : "yazılmadı"}`);
  if (input.previousRequests.length > 0) {
    lines.push("Bu alanın önceki istekleri:");
    for (const previous of input.previousRequests) {
      const from = previous.fromCents === null ? "yok" : money(previous.fromCents);
      lines.push(`- ${formatMonthLabel(previous.month, "tr")}: ${from} → ${money(previous.toCents)} · ${REQUEST_RESULT_TR[previous.result]}`);
    }
  }
  lines.push(
    `İsteyen: ${cleanCardName(input.requesterName ?? "—")}${input.draftedByAgentName ? ` · ajan taslağından: ${cleanCardName(input.draftedByAgentName)}` : ""}`,
  );

  const taskTitle = cutText(`Bütçe isteği: ${area} · ${monthLabel}`, 200);
  return {
    taskTitle,
    taskDescription: hostTaskDescription("Finans › Bütçe"),
    title: taskTitle,
    card: { question, what, why, ifYes, ifNo, technicalDetails: cutText(lines.join("\n"), DECISION_CARD_LIMITS.technicalDetails) },
    acceptLabel: "Onayla",
    rejectLabel: "Reddet",
  };
}

// ---------------------------------------------------------------------------
// §10.2 A Paperclip campaign's own budget request (phase-2 integration, 2026-11-29)
// ---------------------------------------------------------------------------

export interface CampaignBudgetRequestCardInput {
  campaignTitle: string;
  productName: string | null;
  /** The campaign's approved budget when the request opened, or null. */
  currentPlanCents: string | null;
  requestedCents: string;
  /** The requester's own words (a person's text). */
  reason: string;
  /** The campaign's money when the request opened (§4.9, `computeBusinessCampaignMoney`). */
  startDay: string | null;
  endDay: string | null;
  asOfDay: string;
  manualCents: string;
  agentCents: string;
  adCents: string;
  budgetUsePercent: string | null;
  revenueCents: string;
  ratio: string | null;
  paybackDay: number | null;
  verdict: BusinessVerdict;
  targetRatio: string | null;
  expected: BusinessBudgetExpected;
  requesterName: string | null;
  draftedByAgentName: string | null;
}

/**
 * §10.2 for a Paperclip campaign's own budget (one budget for the whole campaign, no month): "{kampanya} kampanya bütçesi
 * {mevcut} $'dan {istenen} $'a çıksın mı?" (or "insin mi?"), "{kampanya} kampanyası için bütçe {istenen} $ olsun mu?"
 * without an approved budget, with "Onayla" / "Reddet". The budget pays for the preparation: manual entries and agent
 * cost count against it, the linked ad campaigns' spend stays in their area's budget (§4.9). The host task's title names
 * the product only, never the campaign, because it goes into the upstream `issue.created` activity row (H11); the card
 * and its thread line name the campaign.
 */
export function campaignBudgetRequestCardTexts(input: CampaignBudgetRequestCardInput): FinanceCardTexts {
  const campaign = cleanCardName(input.campaignTitle);
  const product = input.productName ? cleanCardName(input.productName) : null;
  const requested = money(input.requestedCents);
  const current = input.currentPlanCents;
  const direction = current === null ? 0 : compareCents(input.requestedCents, current);
  const question =
    current === null || direction === 0
      ? fitName((name) => `${name} kampanyası için bütçe ${requested} olsun mu?`, campaign, DECISION_CARD_LIMITS.question)
      : fitName(
          (name) => `${name} kampanya bütçesi ${money(current)}'dan ${requested}'a ${direction > 0 ? "çıksın mı" : "insin mi"}?`,
          campaign,
          DECISION_CARD_LIMITS.question,
        );
  const what = `Kampanyanın toplam bütçesi ${requested} olur.`;
  const why = cutText(input.reason.replace(/\s+/g, " ").trim() || "—", DECISION_CARD_LIMITS.why);
  const ifYes = `Kampanya bütçesi ${requested} olur; elle girilen giderler ve ajan maliyeti bu bütçeye sayılır, reklam harcaması alanının bütçesinde kalır.`;
  const ifNo = current === null ? "Kampanyanın onaylı bütçesi olmaz." : `Kampanya bütçesi ${money(current)} kalır.`;
  const day = (value: string | null, missing: string) => (value ? formatDayLong(value, "tr") : missing);
  const spent = `elle girilen ${money(input.manualCents)}, ajan maliyeti ${money(input.agentCents)}`;
  const targets: string[] = [];
  if (typeof input.expected.newSubscribersPerMonth === "number") targets.push(`ayda ${input.expected.newSubscribersPerMonth} yeni ücretli abone`);
  if (input.expected.ratio60Min) targets.push(`60 günde her 1 $ için en az ${formatRatio(input.expected.ratio60Min, LOCALE)}`);
  const lines = [
    "Kampanya bütçesi isteği",
    `Kampanya: ${campaign}`,
    `Ürün: ${product ?? "—"}`,
    `Tarihler: ${day(input.startDay, "başlangıç yok")} – ${day(input.endDay, "bitiş yok")}`,
    current === null ? "Mevcut bütçe: yok" : `Mevcut bütçe: ${money(current)}`,
    `İstenen: ${requested}`,
    `Fark: ${formatMoneyCents(subtractCents(input.requestedCents, current ?? "0"), { ...LOCALE, sign: "always" })}`,
    `${formatDayLong(input.asOfDay, "tr")} tarihine kadar bütçeye sayılan: ${spent}${input.budgetUsePercent ? ` (bütçenin ${formatPercent(input.budgetUsePercent, LOCALE)})` : ""}`,
    `Bağlı reklam kampanyalarının harcaması: ${money(input.adCents)} (alanlarının bütçesine sayılır)`,
    `Ekranların geliri: ${money(input.revenueCents)}${input.ratio ? `; harcanan her 1 $ için ${formatRatio(input.ratio, LOCALE)}` : ""}`,
    `Geri ödeme: ${input.paybackDay === null ? "henüz yok" : `${input.paybackDay}. gün`}`,
    `Hüküm: ${VERDICT_TR[input.verdict]}${input.targetRatio ? `; kampanyanın hedefi ${formatRatio(input.targetRatio, LOCALE)}` : ""}`,
    `Beklenen sonuç: ${targets.length > 0 ? targets.join("; ") : "yazılmadı"}`,
    `İsteyen: ${cleanCardName(input.requesterName ?? "—")}${input.draftedByAgentName ? ` · ajan taslağından: ${cleanCardName(input.draftedByAgentName)}` : ""}`,
  ];
  const taskTitle = cutText(`Kampanya bütçesi isteği${product ? `: ${product}` : ""}`, 200);
  return {
    taskTitle,
    taskDescription: hostTaskDescription("Yol haritası › kampanya › Para"),
    title: cutText(`Kampanya bütçesi isteği: ${campaign}`, 200),
    card: { question, what, why, ifYes, ifNo, technicalDetails: cutText(lines.join("\n"), DECISION_CARD_LIMITS.technicalDetails) },
    acceptLabel: "Onayla",
    rejectLabel: "Reddet",
  };
}

// ---------------------------------------------------------------------------
// §10.3 Overrun ("Bütçe ve para")
// ---------------------------------------------------------------------------

export interface OverrunCardInput {
  areaName: string;
  channel: BusinessAreaChannel;
  month: string;
  planCents: string;
  carriedOverFrom: string | null;
  spentCents: string;
  spentPercent: string | null;
  forecastCents: string;
  /** Rounded up to whole dollars. */
  overByCents: string;
  newAmountCents: string;
  fillDay: string | null;
  /** The plan is already used up (`fillDay` is the day it filled). */
  filled: boolean;
  paceCentsPerDay: string;
  dataThroughDay: string;
  missingDays: number;
  openerName: string | null;
  openerKind: "user" | "agent";
}

export function overrunCardTexts(input: OverrunCardInput): FinanceCardTexts {
  const area = cleanCardName(input.areaName);
  const monthLabel = formatMonthLabel(input.month, "tr");
  const plan = money(input.planCents);
  const overBy = money(input.overByCents);
  const newAmount = money(input.newAmountCents);
  const question = fitName(
    (name) => (input.filled ? `${name} bütçesi doldu: ${overBy} ek verilsin mi?` : `${name} bütçesi ay bitmeden dolacak: ${overBy} ek verilsin mi?`),
    area,
    DECISION_CARD_LIMITS.question,
  );
  const spentLine = `${plan}'ın ${money(input.spentCents)}'ı harcandı`;
  const what = input.fillDay
    ? input.filled
      ? `${spentLine}; bütçe ${formatDayLong(input.fillDay, "tr")} tarihinde doldu.`
      : `${spentLine}; bu hızla ${formatDayLong(input.fillDay, "tr")} tarihinde dolar.`
    : `${spentLine}.`;
  const why = `Ay sonu tahmini ${money(input.forecastCents)}; son 7 günün harcama hızıyla hesaplandı.`;
  const ad = isAdChannel(input.channel);
  const ifYes = ad
    ? `Tavan ${newAmount} olur, reklamlar ay sonuna kadar sürer. Tavanı reklam panelinde bir kişi değiştirir.`
    : `Tavan ${newAmount} olur; bu alanda harcama ay sonuna kadar sürebilir.`;
  const ifNo = ad
    ? `Tavan ${plan} kalır; dolunca reklamlar ay sonuna kadar durur.`
    : `Tavan ${plan} kalır; bu ay için ek harcama onaylanmaz.`;
  const opener = input.openerName ? cleanCardName(input.openerName) : input.openerKind === "agent" ? "ajan" : "sahip";
  const lines = [
    "Bütçe aşımı",
    `Alan: ${area}`,
    `Ay: ${monthLabel}`,
    `Plan: ${plan}${input.carriedOverFrom ? ` (${formatMonthLabel(input.carriedOverFrom, "tr")} bütçesi geçerli)` : ""}`,
    `Harcanan: ${money(input.spentCents)}${input.spentPercent ? ` (${formatPercent(input.spentPercent, LOCALE)})` : ""}`,
    `Son veri günü: ${formatDayLong(input.dataThroughDay, "tr")}${input.missingDays > 0 ? `; eksik gün: ${input.missingDays}` : ""}`,
    `Günlük hız (son 7 gün): ${moneyExact(input.paceCentsPerDay)}`,
    `Ay sonu tahmini: ${money(input.forecastCents)}`,
    `Aşım: ${overBy} (tam dolara yukarı yuvarlandı)`,
    `Yeni tavan: ${newAmount}`,
    `Dolma günü: ${input.fillDay ? `${formatDayLong(input.fillDay, "tr")}${input.filled ? " (doldu)" : ""}` : "—"}`,
    `Açan: ${opener} · ay sonu tahmini bütçeyi aştığı için`,
  ];
  const taskTitle = cutText(`Bütçe aşımı: ${area} · ${monthLabel}`, 200);
  return {
    taskTitle,
    taskDescription: hostTaskDescription("Finans › Bütçe"),
    title: taskTitle,
    card: { question, what, why, ifYes, ifNo, technicalDetails: lines.join("\n") },
    acceptLabel: `${overBy} ek ver`,
    rejectLabel: "Tavanı koru",
  };
}

// ---------------------------------------------------------------------------
// §10.5 Connection request ("Erişim ve güvenlik")
// ---------------------------------------------------------------------------

export type ConnectionCardFlow = "key_entry" | "device_setup";

/** The permission line of the money block and the card (§7.6). */
export function connectionPermissionText(service: string): string {
  // Owner 2026-12-02: read and write roles are both fine; Finance only reads, and agents change nothing without approval.
  if (service === "apple_ads") return "Apple Ads API kullanıcısı (okuma; yazma yetkisi de olabilir, Finans yalnız okur)";
  // Fork (finance) AdMob and DigitalOcean (doc §8.10, §8.11).
  if (service === "admob") return "Google'da yalnız AdMob raporlarını okuma izni (admob.report), sahibin kendi Google Cloud istemcisiyle";
  if (service === "digitalocean") return "yalnız billing:read kapsamlı, süresi olan özel DigitalOcean anahtarı";
  return "uygulamaya özel, yalnız Finans'ın kullandığı ayrı anahtar";
}

export function connectionServiceLabel(service: string): string {
  return (BUSINESS_SOURCE_SERVICES as Record<string, { tr: string } | undefined>)[service]?.tr ?? service;
}

export interface ConnectionCardInput {
  service: string;
  /** The product; null only for a person's request that names none (the owner picks it in "Kaynak ekle"). */
  productName: string | null;
  flow: ConnectionCardFlow;
  deviceName: string | null;
  /** The agent's reason (checked to hold no digit), or the person's own note, or null. */
  reason: string | null;
  requesterName: string | null;
  /** The stored state of an existing source for that service and product, or null when there is none. */
  existingSourceState: string | null;
  /**
   * Fork (finance, owner request 2026-11-30): who asked. Left out, an agent asked, and the card reads exactly as before;
   * a person's card (a marketing decider) names the person, says the connection is optional and points to the guide.
   */
  requester?: "agent" | "person";
}

const SOURCE_STATE_TR: Record<string, string> = {
  not_connected: "Bağlı değil",
  setting_up: "Kuruluyor",
  connected: "Bağlı",
  error: "Hata",
};

export function connectionRequestCardTexts(input: ConnectionCardInput): FinanceCardTexts {
  if (input.requester === "person") return personConnectionRequestCardTexts(input);
  const service = connectionServiceLabel(input.service);
  const product = cleanCardName(input.productName);
  const device = input.flow === "device_setup";
  const question = fitName((name) => `${name} için ${service} okuma bağlantısı kurulsun mu?`, product, DECISION_CARD_LIMITS.question);
  const what = device
    ? `Uygulamanın kendi cihazında yalnız okuyan bir ${service} bağlantısı kurulur. Anahtar cihazda kalır.`
    : `Paperclip'in her sabah çektiği bir ${service} bağlantısı kurulur. Anahtar kasada durur; hiçbir ajan görmez.`;
  const reason = input.reason?.replace(/\s+/g, " ").trim() ?? "";
  const why = reason.length > 0 ? cutText(reason, DECISION_CARD_LIMITS.why) : "Bu veri bugün Finans'a gelmiyor.";
  const ifYes = device
    ? "Cihazda kurulum akışı açılır; adımlardan biri sende: sağlayıcıda API kullanıcısını açmak."
    : "Anahtar girişi akışı açılır; anahtarı yalnız sen yazarsın.";
  const ifNo = "Bu veri gelmez; ilgili rakamlar elle girilir ya da boş kalır.";
  const lines = [
    "Bağlantı isteği",
    `Sistem: ${service}`,
    `Ürün: ${product}`,
    `Yetki: ${connectionPermissionText(input.service)}`,
    `Cihaz: ${device ? (input.deviceName ? cleanCardName(input.deviceName) : "henüz seçilmedi") : "—"}`,
    `Akış: ${device ? "Cihazda kurulum" : "Anahtar girişi"}`,
    `Mevcut kaynak: ${input.existingSourceState ? SOURCE_STATE_TR[input.existingSourceState] ?? input.existingSourceState : "yok"}`,
    `İsteyen: ${cleanCardName(input.requesterName ?? "ajan")} · ajanlar anahtar isteyemez, yalnız bağlantı ister`,
  ];
  const taskTitle = cutText(`Bağlantı isteği: ${service} · ${product}`, 200);
  return {
    taskTitle,
    taskDescription: hostTaskDescription("Finans › Kaynaklar"),
    title: taskTitle,
    card: { question, what, why, ifYes, ifNo, technicalDetails: lines.join("\n") },
    acceptLabel: "Kurulumu başlat",
    rejectLabel: "Şimdi değil",
  };
}

/**
 * Fork (finance, owner request 2026-11-30): the card of a person's request (a marketing decider asks the owners). It
 * names the person, the service and the product (or says the owner picks the product), says that connecting is optional
 * and where the guide is ("Nasıl bağlanır?" in "Kaynak ekle"); the flow, the permission and the buttons are the agent
 * card's. An approval creates the source only for a named product whose source needs nothing more (§10.5): without a
 * product, or for AppsFlyer (its app id), "Kurulumu başlat" says the owner adds it in "Kaynak ekle".
 */
function personConnectionRequestCardTexts(input: ConnectionCardInput): FinanceCardTexts {
  const service = connectionServiceLabel(input.service);
  const product = input.productName === null ? null : cleanCardName(input.productName);
  const requester = cleanCardName(input.requesterName ?? "Pazarlama kararlarını veren bir kişi");
  const device = input.flow === "device_setup";
  const question = product === null
    ? `${service} okuma bağlantısı kurulsun mu?`
    : fitName((name) => `${name} için ${service} okuma bağlantısı kurulsun mu?`, product, DECISION_CARD_LIMITS.question);
  const what = device
    ? `Uygulamanın kendi cihazında yalnız okuyan bir ${service} bağlantısı kurulur. Anahtar cihazda kalır.`
    : `Paperclip'in her sabah çektiği bir ${service} bağlantısı kurulur. Anahtar kasada durur; hiçbir ajan görmez.`;
  const note = input.reason?.replace(/\s+/g, " ").trim() ?? "";
  const why = note.length > 0
    ? cutText(note, DECISION_CARD_LIMITS.why)
    : fitName(
      (name) => `${name} bu verinin Finans'a gelmesini istiyor. Bağlamak isteğe bağlı; bağlanmazsa Finans olduğu gibi çalışır.`,
      requester,
      DECISION_CARD_LIMITS.why,
    );
  // The flow opens on the product's source (an existing one, or the one an approval creates); otherwise the owner adds it.
  const flowOpens = product !== null
    && (input.existingSourceState !== null || !businessSourceNeedsOwnerInput(input.service as BusinessSourceService));
  const ifYes = flowOpens
    ? device
      ? "Cihazda kurulum akışı açılır; adımlardan biri sende: sağlayıcıda API kullanıcısını açmak."
      : "Anahtar girişi akışı açılır; anahtarı yalnız sen yazarsın."
    : device
      ? "Kaynaklar'da Kaynak ekle ile ürünü seçip cihazda kurulumu başlatırsın; adımlardan biri sende: sağlayıcıda API kullanıcısını açmak."
      : `Kaynaklar'da Kaynak ekle ile ürünü seçip ${service} kaynağını eklersin; anahtarı yalnız sen yazarsın.`;
  const ifNo = "Bu veri gelmez; ilgili rakamlar elle girilir ya da boş kalır.";
  const lines = [
    "Bağlantı isteği",
    `Sistem: ${service}`,
    `Ürün: ${product ?? "seçilmedi; sahip Kaynak ekle'de seçer"}`,
    `Yetki: ${connectionPermissionText(input.service)}`,
    `Cihaz: ${device ? (input.deviceName ? cleanCardName(input.deviceName) : "henüz seçilmedi") : "—"}`,
    `Akış: ${device ? "Cihazda kurulum" : "Anahtar girişi"}`,
    `Mevcut kaynak: ${input.existingSourceState ? SOURCE_STATE_TR[input.existingSourceState] ?? input.existingSourceState : "yok"}`,
    `İsteyen: ${requester} · pazarlama kararlarını veren kişi; anahtar istemez, yalnız bağlantı ister`,
    `Nasıl bağlanır: Finans › Kaynaklar › Kaynak ekle › ${service} › "Nasıl bağlanır?"`,
    "Bağlamak isteğe bağlı; bağlanmazsa Finans ve projeler olduğu gibi çalışır.",
  ];
  const taskTitle = cutText(product === null ? `Bağlantı isteği: ${service}` : `Bağlantı isteği: ${service} · ${product}`, 200);
  return {
    taskTitle,
    taskDescription: hostTaskDescription("Finans › Kaynaklar"),
    title: taskTitle,
    card: { question, what, why, ifYes, ifNo, technicalDetails: lines.join("\n") },
    acceptLabel: "Kurulumu başlat",
    rejectLabel: "Şimdi değil",
  };
}

// ---------------------------------------------------------------------------
// §10.4 Stop or continue ("Pazarlama", phase 2)
// ---------------------------------------------------------------------------

export interface StopCardInput {
  campaignName: string;
  productName: string | null;
  /** "Apple Ads", … (the channel's label). */
  channelLabel: string;
  /** The month of `monthSpendCents` (the month of the last complete day). */
  month: string;
  monthSpendCents: string;
  /** Spend of the last 30 complete days: the "ayda yaklaşık" clause (decision 5 of the phase-2 integration). */
  last30SpendCents: string;
  /** Null while Adapty sent no paid-subscriber row for the campaign (no data, not zero). */
  paidSubscribers: number | null;
  costPerSubscriberCents: string | null;
  /** The measurement age of the verdict (`verdict_days`, 60 by default) and the ratio at that age. */
  verdictDays: number;
  verdictRatio: string;
  /** The profitable minimum (the area's own target or the settings value) and the borderline minimum. */
  targetRatio: string;
  borderlineRatio: string;
  ratios: { d7: string | null; d30: string | null; d60: string | null };
  paybackDay: number | null;
  lifetimeSpendCents: string;
  startDay: string | null;
  ageDays: number;
  brandSearch: boolean;
  /** Profitable campaigns of the same product with their cost per paid subscriber (the drafts' comparison). */
  otherCampaigns: Array<{ name: string; costPerSubscriberCents: string | null }>;
  openerName: string | null;
  openerKind: "user" | "agent";
}

/**
 * §10.4: "{ürün} · {kampanya} reklamı durdurulsun mu?" with "Durdur" / "Devam et". Paperclip changes nothing in the ad
 * panel (H4): `ifYes` says a person or the app's agent stops the campaign there. The paid-subscriber clause has a
 * variant for no data and for none.
 */
export function stopCardTexts(input: StopCardInput): FinanceCardTexts {
  const campaign = cleanCardName(input.campaignName);
  const product = input.productName ? cleanCardName(input.productName) : null;
  const subject = product ? `${product} · ${campaign}` : campaign;
  const question = fitName((name) => `${name} reklamı durdurulsun mu?`, subject, DECISION_CARD_LIMITS.question);
  const what = fitName((name) => `“${name}” kampanyası reklam panelinde durdurulur.`, campaign, DECISION_CARD_LIMITS.what);
  const monthName = formatMonthName(input.month, "tr");
  const monthLabel = formatMonthLabel(input.month, "tr");
  const spend = money(input.monthSpendCents);
  const subscribers =
    input.paidSubscribers === null
      ? "ücretli abone verisi yok"
      : input.paidSubscribers === 0
        ? "ücretli abone gelmedi"
        : `${formatCount(input.paidSubscribers, LOCALE)} ücretli abone${input.costPerSubscriberCents ? ` (abone başı ${moneyExact(input.costPerSubscriberCents)})` : ""}`;
  const why = cutText(
    `${monthName} harcaması ${spend}, ${subscribers}; ${input.verdictDays} günde her 1 $ ${formatRatio(input.verdictRatio, LOCALE)} getiriyor, hedef en az ${formatRatio(input.targetRatio, LOCALE)}.`,
    DECISION_CARD_LIMITS.why,
  );
  // Fork (finance) phase-2 integration, decision 5: "a month" is the last 30 days, never the month so far.
  const ifYes = `Kampanya durur; ayda yaklaşık ${money(input.last30SpendCents)} harcanmaz. Durdurmayı doğru cihazdan bir kişi ya da uygulamanın ajanı yapar.`;
  const ifNo = `Yayında kalır; ${BUSINESS_STOP_CARD_COOLDOWN_DAYS} gün sonra yeniden ölçülür.`;
  const ratio = (value: string | null) => formatRatio(value, LOCALE);
  const opener = input.openerName ? cleanCardName(input.openerName) : input.openerKind === "agent" ? "ajan" : "sahip";
  const lines = [
    "Durdurma kararı",
    `Kampanya: ${campaign}`,
    `Ürün: ${product ?? "—"}`,
    `Kanal: ${input.channelLabel}`,
    `${monthLabel} harcaması: ${moneyExact(input.monthSpendCents)}`,
    `Ücretli abone (kurulum günü ${monthLabel} içinde): ${input.paidSubscribers === null ? "veri yok" : formatCount(input.paidSubscribers, LOCALE)}`,
    `Abone başı maliyet: ${input.costPerSubscriberCents ? moneyExact(input.costPerSubscriberCents) : "—"}`,
    `Her 1 $ kaç $ getirdi: 7 günde ${ratio(input.ratios.d7)} · 30 günde ${ratio(input.ratios.d30)} · 60 günde ${ratio(input.ratios.d60)}`,
    `Hüküm: ${VERDICT_TR.losing} (${input.verdictDays} günde ${ratio(input.verdictRatio)}; Kârlı en az ${ratio(input.targetRatio)}, Sınırda en az ${ratio(input.borderlineRatio)})`,
    `Geri ödeme: ${input.paybackDay === null ? "60 günde dönmüyor" : `${input.paybackDay}. gün`}`,
    `Toplam harcama: ${money(input.lifetimeSpendCents)}${input.startDay ? `; ilk harcama ${formatDayLong(input.startDay, "tr")} tarihinde, ${input.ageDays} gündür yayında` : ""}`,
  ];
  if (input.brandSearch) lines.push("Dikkat: marka araması (bir kısmı reklamsız da gelirdi); toplam getiriyle birlikte okunur.");
  if (input.otherCampaigns.length > 0) {
    lines.push("Aynı üründe kârlı kampanyaların abone başı maliyeti:");
    for (const other of input.otherCampaigns) {
      lines.push(`- ${cleanCardName(other.name)}: ${other.costPerSubscriberCents ? moneyExact(other.costPerSubscriberCents) : "—"}`);
    }
  }
  lines.push(
    `Açan: ${opener} · Getiri'de hüküm ${VERDICT_TR.losing} çıktığı için`,
    "Paperclip reklam panelinde hiçbir şeyi değiştirmez; durdurmayı bir kişi ya da uygulamanın ajanı yapar.",
  );
  // The host task's title goes into the upstream `issue.created` activity row, which agents read: it names the product and
  // the channel, never the campaign (H11). The card and its thread line name the campaign.
  const taskTitle = cutText(`Durdurma kararı: ${product ? `${product} · ` : ""}${input.channelLabel}`, 200);
  return {
    taskTitle,
    taskDescription: hostTaskDescription("Finans › Getiri"),
    title: cutText(`Durdurma kararı: ${subject}`, 200),
    card: { question, what, why, ifYes, ifNo, technicalDetails: cutText(lines.join("\n"), DECISION_CARD_LIMITS.technicalDetails) },
    acceptLabel: "Durdur",
    rejectLabel: "Devam et",
  };
}
