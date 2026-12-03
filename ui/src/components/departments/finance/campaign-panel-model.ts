/**
 * Fork (finance campaign panel, owner 2026-12-03): the pure rules of Getiri's campaign panel: the install-day window a
 * person picks ("zaman aralığı lazım"), kept in the URL (`?window=`), and the labels of the curve's bars.
 */
import { addDays, dayDiff, isBusinessDay, type BusinessDay } from "@paperclipai/shared";

/** The longest window the server takes (`BUSINESS_RETURN_DETAIL_MAX_WINDOW_DAYS`). */
export const CAMPAIGN_WINDOW_MAX_DAYS = 366;

export const CAMPAIGN_WINDOW_PRESETS = ["default", "d30", "d60", "d90", "all", "custom"] as const;
export type CampaignWindowPreset = (typeof CAMPAIGN_WINDOW_PRESETS)[number];

export interface CampaignWindowChoice {
  preset: CampaignWindowPreset;
  /** The custom window's days (`custom` only). */
  from: BusinessDay | null;
  to: BusinessDay | null;
}

export const DEFAULT_CAMPAIGN_WINDOW: CampaignWindowChoice = { preset: "default", from: null, to: null };

const PRESET_DAYS: Partial<Record<CampaignWindowPreset, number>> = { d30: 30, d60: 60, d90: 90 };

/** Whether `from`–`to` is a window the server takes: real days, in order, at most 366 days. */
export function campaignWindowValid(from: string | null | undefined, to: string | null | undefined): boolean {
  if (!from || !to || !isBusinessDay(from) || !isBusinessDay(to) || from > to) return false;
  return dayDiff(to, from) + 1 <= CAMPAIGN_WINDOW_MAX_DAYS;
}

/**
 * The window to ask the server for; null = the server's default (the last 120 days, from the campaign's start when it
 * is younger). "Başından beri" starts at the campaign's first day with spend, at most 366 days back.
 */
export function campaignWindowQuery(
  choice: CampaignWindowChoice,
  context: { asOfDay: BusinessDay; startDay: BusinessDay | null },
): { from: BusinessDay; to: BusinessDay } | null {
  const days = PRESET_DAYS[choice.preset];
  if (days) return { from: addDays(context.asOfDay, -(days - 1)), to: context.asOfDay };
  if (choice.preset === "all") {
    const earliest = addDays(context.asOfDay, -(CAMPAIGN_WINDOW_MAX_DAYS - 1));
    const from = context.startDay && context.startDay > earliest ? context.startDay : earliest;
    return from <= context.asOfDay ? { from, to: context.asOfDay } : null;
  }
  if (choice.preset === "custom" && campaignWindowValid(choice.from, choice.to)) {
    return { from: choice.from as BusinessDay, to: choice.to as BusinessDay };
  }
  return null;
}

/** `?window=` → the choice: a preset name, or `YYYY-MM-DD..YYYY-MM-DD` for a custom window; anything else = default. */
export function parseCampaignWindowParam(value: string | null | undefined): CampaignWindowChoice {
  if (!value) return DEFAULT_CAMPAIGN_WINDOW;
  if ((CAMPAIGN_WINDOW_PRESETS as readonly string[]).includes(value) && value !== "custom") {
    return { preset: value as CampaignWindowPreset, from: null, to: null };
  }
  const match = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(value);
  if (match && campaignWindowValid(match[1], match[2])) return { preset: "custom", from: match[1]!, to: match[2]! };
  return DEFAULT_CAMPAIGN_WINDOW;
}

/** The choice → `?window=` (null for the default, which leaves the parameter out). */
export function campaignWindowParam(choice: CampaignWindowChoice): string | null {
  if (choice.preset === "default") return null;
  if (choice.preset === "custom") return campaignWindowValid(choice.from, choice.to) ? `${choice.from}..${choice.to}` : null;
  return choice.preset;
}

/** The install days a bar counted, for its label under the age: one day, a range, or none. */
export function curveBarDays(point: { installFromDay?: BusinessDay | null; installThroughDay?: BusinessDay | null }):
  | { kind: "none" }
  | { kind: "day"; day: BusinessDay }
  | { kind: "range"; from: BusinessDay; to: BusinessDay } {
  const from = point.installFromDay ?? null;
  const to = point.installThroughDay ?? null;
  if (!from || !to) return { kind: "none" };
  return from === to ? { kind: "day", day: from } : { kind: "range", from, to };
}

/** The campaign's age in days on the last complete day (its start counts as day 1); null without a start. */
export function campaignAgeDays(startDay: BusinessDay | null | undefined, asOfDay: BusinessDay): number | null {
  if (!startDay || startDay > asOfDay) return null;
  return dayDiff(asOfDay, startDay) + 1;
}
