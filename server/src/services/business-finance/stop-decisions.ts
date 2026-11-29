/**
 * Fork (finance, phase 2): what the answer of a stop-or-continue card means (doc/business-finance.md §10.4, §10.6).
 * Pure: no database, so the answer hook (`decision-hook.ts`) and the card opener (`stop-cards.ts`) share it without an
 * import cycle.
 *
 * - "Durdur" (the card approved) marks the campaign's decision stopped: the link keeps `answer: "stop"`, and Getiri
 *   reads "Durduruldu (karar)". Paperclip changes nothing in the ad panel (H4); a person or the app's agent stops it there.
 * - "Devam et" (rejected; a "change it" keeps the campaign running too) is `answer: "keep"` and starts the wait of
 *   `BUSINESS_STOP_CARD_COOLDOWN_DAYS` (14) days: `reopenAfter` = the answer's time + 14 × 24 hours. A new card for the
 *   campaign before then answers 409 `stop_card_too_soon`.
 * - A card that ended without an answer (expired, cancelled: settle-on-read) records neither, so a new card may open at
 *   once.
 * `readStopCardDetails` reads the numbers a card froze when it opened (`BusinessStopCardDetails`).
 */
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_STOP_CARD_COOLDOWN_DAYS,
  normalizeCents,
  type BusinessRatio,
  type BusinessStopLinkDetails,
  type BusinessVerdict,
} from "@paperclipai/shared";

/** "stop" = "Durdur", "keep" = "Devam et". */
export type BusinessStopAnswer = "stop" | "keep";

const DAY_MS = 86_400_000;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The answer a settled stop card's state stands for; null for an ending without an answer. */
export function stopCardAnswer(state: string): BusinessStopAnswer | null {
  if (state === "approved") return "stop";
  if (state === "rejected" || state === "changes_requested") return "keep";
  return null;
}

/** When a "Devam et" answered at `answeredAt` lets a new card open (§10.4: 14 days later). */
export function stopCardReopenAfter(answeredAt: Date): Date {
  return new Date(answeredAt.getTime() + BUSINESS_STOP_CARD_COOLDOWN_DAYS * DAY_MS);
}

/**
 * The link's details once its ending is recorded: the numbers frozen when the card opened, plus `answer` and, for a
 * "Devam et", `reopenAfter` (an ISO instant). An ending without an answer leaves the details as they were.
 */
export function stopCardSettledDetails(
  details: unknown,
  state: string,
  answeredAt: Date,
): { answer: BusinessStopAnswer | null; details: Record<string, unknown> } {
  const next = { ...asRecord(details) };
  const answer = stopCardAnswer(state);
  if (answer) next.answer = answer;
  if (answer === "keep") next.reopenAfter = stopCardReopenAfter(answeredAt).toISOString();
  return { answer, details: next };
}

/**
 * When a settled card lets the next one open: a "Devam et" card's recorded `reopenAfter`, else its answer time plus 14
 * days (a card settled before the field existed); null for a card that does not hold the campaign back.
 */
export function stopCardReopenAfterOf(link: { state: string; details: unknown; outcomeAt: Date | null }): Date | null {
  if (stopCardAnswer(link.state) !== "keep") return null;
  const recorded = asRecord(link.details).reopenAfter;
  if (typeof recorded === "string") {
    const parsed = new Date(recorded);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return link.outcomeAt ? stopCardReopenAfter(link.outcomeAt) : null;
}

/**
 * Numbers frozen when a stop card opened (`business_decision_links.details`): the three of `BusinessStopLinkDetails`
 * (`ratio60` is the 60-day ratio) plus what the card texts and the money block read. `answer` and `reopenAfter` are
 * added by the answer hook.
 */
export interface BusinessStopCardDetails extends BusinessStopLinkDetails {
  month: string;
  asOfDay: string;
  projectId: string | null;
  verdictDays: number;
  /** The ratio at `verdictDays` (the one the verdict read); equals `ratio60` with the default 60 days. */
  verdictRatio: BusinessRatio | null;
  targetRatio: BusinessRatio;
  borderlineRatio: BusinessRatio;
  ratios: { d7: BusinessRatio | null; d30: BusinessRatio | null; d60: BusinessRatio | null };
  paybackDay: number | null;
  paidSubscribers: number | null;
  costPerSubscriberCents: string | null;
  lifetimeSpendCents: string;
  /** Spend of the last 30 complete days (decision 5 of the phase-2 integration); absent on a card frozen before it. */
  last30SpendCents?: string;
  startDay: string | null;
  ageDays: number;
  otherCampaigns: Array<{ campaignId: string; costPerSubscriberCents: string | null }>;
  answer?: BusinessStopAnswer;
  reopenAfter?: string;
}

/** The stop details of a link, or null when the row does not hold them (never trusted blindly: H2). */
export function readStopCardDetails(details: unknown): BusinessStopCardDetails | null {
  const value = asRecord(details);
  const text = (key: string) => (typeof value[key] === "string" ? (value[key] as string) : null);
  const ratioOrNull = (raw: unknown) => (typeof raw === "string" ? raw : null);
  const month = text("month");
  const monthSpendCents = text("monthSpendCents");
  const targetRatio = text("targetRatio");
  if (!month || !monthSpendCents || !targetRatio) return null;
  const ratios = asRecord(value.ratios);
  const others = Array.isArray(value.otherCampaigns) ? value.otherCampaigns : [];
  const answer: BusinessStopAnswer | null = value.answer === "stop" ? "stop" : value.answer === "keep" ? "keep" : null;
  const reopenAfter = text("reopenAfter");
  const last30SpendCents = text("last30SpendCents");
  try {
    return {
      verdict: (text("verdict") ?? "losing") as BusinessVerdict,
      ratio60: ratioOrNull(value.ratio60),
      monthSpendCents: normalizeCents(monthSpendCents),
      month,
      asOfDay: text("asOfDay") ?? "",
      projectId: text("projectId"),
      verdictDays: typeof value.verdictDays === "number" ? value.verdictDays : BUSINESS_FINANCE_SETTINGS_DEFAULTS.verdictDays,
      verdictRatio: ratioOrNull(value.verdictRatio),
      targetRatio,
      borderlineRatio: text("borderlineRatio") ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.verdictBorderlineMin,
      ratios: { d7: ratioOrNull(ratios.d7), d30: ratioOrNull(ratios.d30), d60: ratioOrNull(ratios.d60) },
      paybackDay: typeof value.paybackDay === "number" ? value.paybackDay : null,
      paidSubscribers: typeof value.paidSubscribers === "number" ? value.paidSubscribers : null,
      costPerSubscriberCents: text("costPerSubscriberCents") ? normalizeCents(text("costPerSubscriberCents") as string) : null,
      lifetimeSpendCents: normalizeCents(text("lifetimeSpendCents") ?? "0"),
      ...(last30SpendCents ? { last30SpendCents: normalizeCents(last30SpendCents) } : {}),
      startDay: text("startDay"),
      ageDays: typeof value.ageDays === "number" ? value.ageDays : 0,
      otherCampaigns: others.flatMap((entry) => {
        const other = asRecord(entry);
        if (typeof other.campaignId !== "string") return [];
        return [{ campaignId: other.campaignId, costPerSubscriberCents: typeof other.costPerSubscriberCents === "string" ? normalizeCents(other.costPerSubscriberCents) : null }];
      }),
      ...(answer ? { answer } : {}),
      ...(reopenAfter ? { reopenAfter } : {}),
    };
  } catch {
    return null;
  }
}
