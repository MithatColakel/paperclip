/**
 * Fork (finance, phase 3): sample data for the "60 günden sonrası" tests, in the server's shape
 * (`GET /returns/long-term`). The curves are the draft FinansUzunVade's samples on the doc's generic campaign names
 * (the Getiri fixtures' campaigns, products "Örnek uygulama A/B"); never a real company's figures.
 */
import type { BusinessLongTermView } from "@paperclipai/shared";
import type { LongTermRow } from "./long-term-model";

const AGES = [60, 120, 180, 270, 365] as const;

/** The sample's Adapty sources (one per product). */
export const LONG_TERM_SOURCE_A = "3a000000-0000-4000-8000-0000000000a1";
export const LONG_TERM_SOURCE_B = "3a000000-0000-4000-8000-0000000000b1";

/**
 * A row from its five values (60 days, 4, 6, 9 and 12 months) and how many of them, from the first, were measured; the
 * rest are forecasts with the given multiplier (or no value when null).
 */
export function longTermRow(input: {
  campaignId: string;
  name: string;
  values: ReadonlyArray<string | null>;
  measured: number;
  verdict60: LongTermRow["verdict60"];
  expected12?: LongTermRow["expected12"];
  reasonNoForecast?: LongTermRow["reasonNoForecast"];
  multiplier?: "campaign" | "product";
  projectId?: string | null;
  channel?: string;
  areaId?: string | null;
  brandSearch?: boolean;
  monthSpendCents?: string;
  historyDays?: number | null;
}): LongTermRow {
  return {
    campaignId: input.campaignId,
    name: input.name,
    points: AGES.map((ageDays, index) => {
      const ratio = input.values[index] ?? null;
      const measured = ratio !== null && index < input.measured;
      return { ageDays, ratio, measured, multiplier: ratio !== null && !measured ? (input.multiplier ?? "campaign") : null };
    }),
    verdict60: input.verdict60,
    expected12: input.expected12 ?? null,
    reasonNoForecast: input.reasonNoForecast ?? null,
    // Decision 7 of the phase-3 integration: the server always sends these.
    projectId: input.projectId ?? null,
    channel: input.channel ?? "apple_ads",
    areaId: input.areaId ?? null,
    brandSearch: input.brandSearch ?? false,
    monthSpendCents: input.monthSpendCents ?? "0",
    historyDays: input.historyDays ?? null,
  };
}

/**
 * The draft's six campaigns (Körfez ülkeleri of product A and B, Marka aramaları, Türkiye, ABD genel arama, Birleşik
 * Krallık), one younger than six months with a 60-day value ("Almanya"), one forecast from its product's cohorts on a
 * product the viewer may not read ("Hollanda"), and one whose product has no cohort of 12 months ("İsveç").
 */
export function sampleLongTermRows(): LongTermRow[] {
  const ad = { channel: "apple_ads", brandSearch: false } as const;
  return [
    longTermRow({
      ...ad,
      campaignId: "camp-gulf-a",
      name: "Körfez ülkeleri",
      projectId: "project-a",
      values: ["1.7100", "2.0500", "2.3500", "2.6500", "2.9000"],
      measured: 3,
      verdict60: "profitable",
      expected12: { ratio: "2.9000", verdict: "profitable", multiplier: "campaign" },
      historyDays: 400,
    }),
    longTermRow({
      ...ad,
      campaignId: "camp-brand",
      name: "Marka aramaları",
      projectId: "project-a",
      brandSearch: true,
      values: ["3.9000", "4.5500", "5.1000", "5.7000", "6.2000"],
      measured: 3,
      verdict60: "profitable",
      expected12: { ratio: "6.2000", verdict: "profitable", multiplier: "campaign" },
      historyDays: 300,
    }),
    longTermRow({
      ...ad,
      campaignId: "camp-tr",
      name: "Türkiye",
      projectId: "project-a",
      values: ["0.9200", "1.0600", "1.1800", "1.2800", "1.3500"],
      measured: 1,
      verdict60: "borderline",
      expected12: { ratio: "1.3500", verdict: "profitable", multiplier: "campaign" },
      historyDays: 200,
    }),
    longTermRow({
      ...ad,
      campaignId: "camp-abd",
      name: "ABD genel arama",
      projectId: "project-a",
      values: ["0.5800", "0.6500", "0.7100", "0.7600", "0.8000"],
      measured: 1,
      verdict60: "losing",
      expected12: { ratio: "0.8000", verdict: "borderline", multiplier: "campaign" },
      historyDays: 250,
    }),
    longTermRow({
      ...ad,
      campaignId: "camp-uk",
      name: "Birleşik Krallık",
      projectId: "project-b",
      values: ["1.4800", "1.7400", "1.9500", "2.2000", "2.4000"],
      measured: 3,
      verdict60: "profitable",
      expected12: { ratio: "2.4000", verdict: "profitable", multiplier: "campaign" },
      historyDays: 380,
    }),
    longTermRow({
      ...ad,
      campaignId: "camp-gulf-b",
      name: "Körfez ülkeleri",
      projectId: "project-b",
      values: [null, null, null, null, null],
      measured: 0,
      verdict60: "early",
      reasonNoForecast: "history_too_short",
      historyDays: 9,
    }),
    longTermRow({
      ...ad,
      campaignId: "camp-de",
      name: "Almanya",
      projectId: "project-b",
      values: ["1.1500", "1.3000", null, null, null],
      measured: 2,
      verdict60: "profitable",
      reasonNoForecast: "history_too_short",
      historyDays: 130,
    }),
    longTermRow({
      ...ad,
      campaignId: "camp-nl",
      name: "Hollanda",
      projectId: "project-c",
      values: ["1.0400", "1.2000", "1.3100", "1.4200", "1.5000"],
      measured: 1,
      multiplier: "product",
      verdict60: "profitable",
      expected12: { ratio: "1.5000", verdict: "profitable", multiplier: "product" },
      historyDays: 200,
    }),
    longTermRow({
      ...ad,
      campaignId: "camp-se",
      name: "İsveç",
      projectId: "project-b",
      values: ["1.2000", "1.3500", "1.4100", null, null],
      measured: 3,
      verdict60: "profitable",
      reasonNoForecast: "no_multiplier",
      historyDays: 220,
    }),
  ];
}

export function sampleLongTermView(overrides: Partial<BusinessLongTermView> = {}): BusinessLongTermView {
  return {
    month: "2026-11",
    asOfDay: "2026-11-27",
    basis: "net",
    rows: sampleLongTermRows(),
    rules: { minHistoryDays: 180, verdictDays: 60, profitableMin: "1.0000", borderlineMin: "0.8000" },
    products: [
      { projectId: "project-a", name: "Örnek uygulama A" },
      { projectId: "project-b", name: "Örnek uygulama B" },
      // A product the viewer may not read: the server sends no name.
      { projectId: "project-c", name: null },
    ],
    // Decision 2 of the phase-3 integration: both Adapty sources' long-term reads succeeded.
    reads: [
      { sourceId: LONG_TERM_SOURCE_A, projectId: "project-a", state: "ok", code: null, failedAt: null, readAt: "2026-11-28T04:10:00.000Z" },
      { sourceId: LONG_TERM_SOURCE_B, projectId: "project-b", state: "ok", code: null, failedAt: null, readAt: "2026-11-28T04:12:00.000Z" },
    ],
    ...overrides,
  };
}
