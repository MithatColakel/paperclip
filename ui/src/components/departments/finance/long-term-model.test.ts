import { describe, expect, it } from "vitest";
import { BUSINESS_LONG_TERM_POINT_AGES, formatRatio } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { longTermRowSub } from "./LongTermBits";
import { longTermStoryText } from "./LongTermDetail";
import { noForecastNote } from "./LongTermTable";
import {
  FINANCE_LONG_TERM_PATH,
  longTermAgeMonths,
  longTermBars,
  longTermCell,
  longTermCells,
  longTermExpected,
  longTermExpectedCell,
  longTermHref,
  longTermMinHistory,
  longTermProduct,
  longTermReadIssues,
  longTermReadSource,
  longTermStory,
  ratioCameBack,
  selectedLongTermRow,
} from "./long-term-model";
import { LONG_TERM_SOURCE_A, LONG_TERM_SOURCE_B, longTermRow, sampleLongTermRows, sampleLongTermView } from "./long-term-test-fixtures";

/**
 * Fork (finance, phase 3): the rules of "60 günden sonrası" (doc §6.5, draft FinansUzunVade): which ages a row shows
 * and whether each was measured or forecast, the expected 12-month verdict next to the 60-day one (never replacing
 * it), why a row has no forecast (the 180-day threshold first), the display bars, the line under a campaign's name and
 * the sentence under the chart.
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;
const tr = i18n.getFixedT("tr", "fork") as unknown as Translate;
const en = i18n.getFixedT("en", "fork") as unknown as Translate;

const rows = () => sampleLongTermRows();
const byId = (id: string) => rows().find((row) => row.campaignId === id)!;

describe("the long-term ages and links", () => {
  it("reads 60 days, then 4, 6, 9 and 12 months", () => {
    expect([...BUSINESS_LONG_TERM_POINT_AGES]).toEqual([60, 120, 180, 270, 365]);
    expect(BUSINESS_LONG_TERM_POINT_AGES.map(longTermAgeMonths)).toEqual([null, 4, 6, 9, 12]);
  });

  it("links the page with the period and the campaign", () => {
    expect(FINANCE_LONG_TERM_PATH).toBe("/finance/returns/long-term");
    expect(longTermHref()).toBe("/finance/returns/long-term");
    expect(longTermHref({ month: "2026-10", campaignId: "camp-tr" })).toBe("/finance/returns/long-term?month=2026-10&campaign=camp-tr");
    expect(longTermHref({ month: null, campaignId: "camp-tr" })).toBe("/finance/returns/long-term?campaign=camp-tr");
  });

  it("words the minimum history in months (180 days = 6 months)", () => {
    expect(longTermMinHistory({ minHistoryDays: 180 })).toEqual({ days: 180, months: 6 });
    expect(longTermMinHistory({ minHistoryDays: 365 })).toEqual({ days: 365, months: 12 });
  });
});

describe("cells: measured or forecast", () => {
  it("marks each age measured only where the server measured a value", () => {
    expect(longTermCells(byId("camp-tr")).map((cell) => [cell.ageDays, cell.ratio, cell.measured, cell.back])).toEqual([
      [60, "0.9200", true, false],
      [120, "1.0600", false, true],
      [180, "1.1800", false, true],
      [270, "1.2800", false, true],
      [365, "1.3500", false, true],
    ]);
    // A forecast on the product's cohorts says so; a measured value never does.
    expect(longTermCells(byId("camp-nl")).map((cell) => cell.fromProduct)).toEqual([false, true, true, true, true]);
    expect(longTermCells(byId("camp-tr")).some((cell) => cell.fromProduct)).toBe(false);
  });

  it("reads an age the server did not send, or sent without a value, as no value", () => {
    const row = longTermRow({ campaignId: "c", name: "C", values: ["1.2000"], measured: 1, verdict60: "profitable" });
    expect(longTermCell(row, 180)).toEqual({ ageDays: 180, ratio: null, measured: false, back: false, fromProduct: false });
    expect(longTermCell({ points: [] }, 60)).toEqual({ ageDays: 60, ratio: null, measured: false, back: false, fromProduct: false });
    // A value flagged measured without a ratio is still no value.
    expect(longTermCell({ points: [{ ageDays: 120, ratio: null, measured: true, multiplier: null }] }, 120).measured).toBe(false);
  });

  it("says the spend came back at 1,00 $ and above, exactly", () => {
    expect(ratioCameBack("1.0000")).toBe(true);
    expect(ratioCameBack("0.9999")).toBe(false);
    expect(ratioCameBack("2.9")).toBe(true);
    expect(ratioCameBack(null)).toBe(false);
    expect(ratioCameBack("not a number")).toBe(false);
  });
});

describe("the expected 12-month verdict and why there is none", () => {
  it("takes the server's verdict and says when it differs from the 60-day one", () => {
    expect(longTermExpected(byId("camp-gulf-a"))).toEqual({ kind: "verdict", verdict: "profitable", ratio: "2.9000", changed: false, fromProduct: false });
    expect(longTermExpected(byId("camp-tr"))).toEqual({ kind: "verdict", verdict: "profitable", ratio: "1.3500", changed: true, fromProduct: false });
    expect(longTermExpected(byId("camp-abd"))).toMatchObject({ kind: "verdict", verdict: "borderline", changed: true });
    expect(longTermExpected(byId("camp-nl"))).toMatchObject({ kind: "verdict", fromProduct: true });
  });

  it("has no forecast for a new campaign (Erken), one younger than the minimum history or one without 12-month cohorts", () => {
    expect(longTermExpected(byId("camp-gulf-b"))).toEqual({ kind: "early" });
    expect(longTermExpected(byId("camp-de"))).toEqual({ kind: "none", reason: "history_too_short" });
    expect(longTermExpected(byId("camp-se"))).toEqual({ kind: "none", reason: "no_multiplier" });
    expect(longTermExpected({ expected12: null, verdict60: "losing", reasonNoForecast: null })).toEqual({ kind: "none", reason: null });
  });

  it("puts the forecast behind the expected verdict in the table's 12-month column, never a measured value", () => {
    expect(longTermExpectedCell(byId("camp-tr"))).toEqual({ ageDays: 365, ratio: "1.3500", measured: false, back: true, fromProduct: false });
    expect(longTermExpectedCell(byId("camp-nl"))).toMatchObject({ ratio: "1.5000", fromProduct: true });
    expect(longTermExpectedCell(byId("camp-de"))).toEqual({ ageDays: 365, ratio: null, measured: false, back: false, fromProduct: false });
    const mature = longTermRow({ campaignId: "y", name: "Y", values: ["1.2000", "1.5000", "1.7000", "1.9000", "2.1000"], measured: 5, verdict60: "profitable", expected12: { ratio: "1.8000", verdict: "profitable", multiplier: "campaign" } });
    expect(longTermCell(mature, 365)).toMatchObject({ ratio: "2.1000", measured: true });
    expect(longTermExpectedCell(mature)).toMatchObject({ ratio: "1.8000", measured: false });
  });

  it("words the reason under the table's pill: 6 months of history first", () => {
    const history = longTermMinHistory({ minHistoryDays: 180 });
    expect(noForecastNote(longTermExpected(byId("camp-de")), history, tr)).toBe("En az 6 aylık geçmiş gerekir");
    expect(noForecastNote(longTermExpected(byId("camp-se")), history, tr)).toBe("12 aya varan kuşak yok");
    expect(noForecastNote({ kind: "none", reason: "no_ratio60" }, history, tr)).toBe("60 günlük değer yok");
    expect(noForecastNote({ kind: "none", reason: null }, history, tr)).toBeNull();
    expect(noForecastNote({ kind: "early" }, history, tr)).toBeNull();
    expect(noForecastNote(longTermExpected(byId("camp-tr")), history, tr)).toBeNull();
    expect(noForecastNote(longTermExpected(byId("camp-de")), history, en)).toBe("Needs at least 6 months of history");
  });
});

describe("the chart's bars", () => {
  it("draws every age on one scale with headroom above the tallest bar and the 1,00 $ line", () => {
    const { bars, targetPercent } = longTermBars(byId("camp-tr"));
    // Tallest value 1,35 $ × 1,12 = 1,512: the line sits at 1 ÷ 1,512.
    expect(targetPercent).toBe(66);
    expect(bars.map((bar) => bar.heightPercent)).toEqual([61, 70, 78, 85, 89]);
    expect(bars.map((bar) => bar.measured)).toEqual([true, false, false, false, false]);
  });

  it("keeps the 1,00 $ line in view when every value is below it, and draws no bar without a value", () => {
    const losing = longTermBars(byId("camp-abd"));
    expect(losing.targetPercent).toBe(89);
    expect(losing.bars[0]?.heightPercent).toBe(52);
    expect(longTermBars(byId("camp-de")).bars.map((bar) => bar.heightPercent)).toEqual([79, 89, 0, 0, 0]);
    expect(longTermBars(byId("camp-gulf-b")).bars.every((bar) => bar.heightPercent === 0)).toBe(true);
  });
});

describe("the sentence under the chart", () => {
  it("says the spend comes back at 60 days, with the measured 6-month and the forecast 12-month values", () => {
    expect(longTermStory(byId("camp-gulf-a"))).toEqual({
      opening: { kind: "back60" },
      sixMonths: "2.3500",
      twelveMeasured: null,
      expected12: "2.9000",
      noForecast: null,
      fromProduct: false,
    });
  });

  it("names the later month in which a forecast brings the spend back", () => {
    expect(longTermStory(byId("camp-tr"))).toMatchObject({ opening: { kind: "backLater", months: 4, measured: false }, sixMonths: null });
  });

  it("names a measured later month, and a 12-month value that stays below 1,00 $", () => {
    const measured = longTermRow({ campaignId: "m", name: "M", values: ["0.9000", "0.9500", "1.0200", "1.1000", "1.2000"], measured: 5, verdict60: "borderline" });
    expect(longTermStory(measured)).toMatchObject({
      opening: { kind: "backLater", months: 6, measured: true },
      sixMonths: "1.0200",
      twelveMeasured: "1.2000",
      expected12: null,
    });
    expect(longTermStory(byId("camp-abd"))?.opening).toEqual({ kind: "never", measured: false });
    const neverMeasured = longTermRow({ campaignId: "n", name: "N", values: ["0.4000", "0.5000", "0.6000", "0.7000", "0.7500"], measured: 5, verdict60: "losing" });
    expect(longTermStory(neverMeasured)?.opening).toEqual({ kind: "never", measured: true });
  });

  it("says only the 60-day result when nothing later is known, and keeps the reason there is no forecast", () => {
    const short = longTermRow({ campaignId: "s", name: "S", values: ["0.7000"], measured: 1, verdict60: "losing", reasonNoForecast: "history_too_short" });
    const none = { sixMonths: null, twelveMeasured: null, expected12: null, noForecast: "history_too_short", fromProduct: false };
    expect(longTermStory(short)).toEqual({ opening: { kind: "notBack60" }, ...none });
    expect(longTermStory(byId("camp-de"))).toEqual({ opening: { kind: "back60" }, ...none });
    expect(longTermStory(byId("camp-se"))).toMatchObject({ noForecast: "no_multiplier", sixMonths: "1.4100", expected12: null });
    expect(longTermStory(byId("camp-nl"))).toMatchObject({ noForecast: null, fromProduct: true });
  });

  it("has nothing to say without a 60-day value", () => {
    expect(longTermStory(byId("camp-gulf-b"))).toBeNull();
  });

  it("words the sentence in Turkish and English, with the shared ratio format", () => {
    // The sentence reads only `ratio` of the page's format: the shared `formatRatio`, as `useOverviewFormat` builds it.
    const say = (id: string, brand: boolean, locale: "tr" | "en" = "tr") =>
      longTermStoryText(
        longTermStory(byId(id))!,
        brand,
        { ratio: (value) => formatRatio(value ?? null, { locale }) },
        locale === "tr" ? tr : en,
      ).replace(/ /g, " ");
    expect(say("camp-gulf-a", false)).toBe(
      "Harcama 60 günde dönüyor. 6 ayda her 1 $ 2,35 $ getirdi. Tahmine göre 12 ayda her 1 $ 2,90 $ getiriyor.",
    );
    // The opening already says "tahmine göre": the 12-month sentence does not repeat it.
    expect(say("camp-tr", false)).toBe("Harcama 60 günde dönmüyor ama tahmine göre 4. ayda dönüyor. 12 ayda her 1 $ 1,35 $ getiriyor.");
    expect(say("camp-abd", false)).toBe("Harcama 60 günde dönmüyor; tahmine göre 12 ayda da dönmüyor. 12 ayda her 1 $ 0,80 $ getiriyor.");
    expect(say("camp-brand", true)).toBe(
      "Harcama 60 günde dönüyor. 6 ayda her 1 $ 5,10 $ getirdi. Tahmine göre 12 ayda her 1 $ 6,20 $ getiriyor. Dikkat: bu abonelerin bir kısmı reklam olmasa da gelirdi.",
    );
    expect(say("camp-de", false)).toBe("Harcama 60 günde dönüyor.");
    const backMeasured = longTermRow({ campaignId: "m", name: "M", values: ["0.9000", "1.0500", "1.1000", "1.2000", "1.3000"], measured: 5, verdict60: "borderline" });
    expect(
      longTermStoryText(longTermStory(backMeasured)!, false, { ratio: (value) => formatRatio(value ?? null, { locale: "tr" }) }, tr).replace(/ /g, " "),
    ).toBe("Harcama 60 günde dönmedi ama 4. ayda döndü. 6 ayda her 1 $ 1,10 $ getirdi. 12 ayda her 1 $ 1,30 $ getirdi.");
    // A campaign with a year of cohorts: the measured 12 months of older cohorts, then today's forecast as such.
    const mature = longTermRow({
      campaignId: "y",
      name: "Y",
      values: ["1.2000", "1.5000", "1.7000", "1.9000", "2.1000"],
      measured: 5,
      verdict60: "profitable",
      expected12: { ratio: "1.8000", verdict: "profitable", multiplier: "campaign" },
    });
    expect(
      longTermStoryText(longTermStory(mature)!, false, { ratio: (value) => formatRatio(value ?? null, { locale: "tr" }) }, tr).replace(/\u00a0/g, " "),
    ).toBe(
      "Harcama 60 günde dönüyor. 6 ayda her 1 $ 1,70 $ getirdi. 12 ayda her 1 $ 2,10 $ getirdi. Bugünkü 60 günlük değerle 12 ayda her 1 $ için 1,80 $ bekleniyor.",
    );
    expect(say("camp-tr", false, "en")).toBe(
      "The spend does not come back within 60 days, but by the forecast it does in month 4. In 12 months each $1 brings back $1.35.",
    );
  });
});

describe("the selected row and the line under its name", () => {
  it("selects the row the URL names, else the first", () => {
    expect(selectedLongTermRow(rows(), "camp-tr")?.campaignId).toBe("camp-tr");
    expect(selectedLongTermRow(rows(), "unknown")?.campaignId).toBe("camp-gulf-a");
    expect(selectedLongTermRow(rows(), null)?.campaignId).toBe("camp-gulf-a");
    expect(selectedLongTermRow([], "camp-tr")).toBeNull();
  });

  it("names the product from the view, hidden when the viewer may not read it, and the channel", () => {
    const products = sampleLongTermView().products;
    expect(longTermProduct(byId("camp-uk"), products)).toEqual({ kind: "named", name: "Örnek uygulama B" });
    expect(longTermProduct(byId("camp-nl"), products)).toEqual({ kind: "hidden" });
    expect(longTermProduct({ projectId: null }, products)).toEqual({ kind: "all" });
    // Decision 7 of the phase-3 integration: every row names its product; one the view does not list reads hidden.
    expect(longTermProduct({ projectId: "project-x" }, products)).toEqual({ kind: "hidden" });
    expect(longTermRowSub(byId("camp-gulf-a"), products, tr)).toBe("Örnek uygulama A · Apple Ads");
    expect(longTermRowSub(byId("camp-nl"), products, tr)).toBe("Görme iznin olmayan bir ürün · Apple Ads");
    expect(longTermRowSub({ projectId: null, channel: "meta" }, products, en)).toBe("Every product · Meta");
    // A channel without words of its own still leaves the product (never an empty line).
    expect(longTermRowSub({ projectId: "project-a", channel: "" }, products, tr)).toBe("Örnek uygulama A");
  });
});

describe("the long-term reads of each Adapty source (decision 2)", () => {
  it("lists only the sources whose reads are not verified yet or failed, in the server's order", () => {
    expect(longTermReadIssues(sampleLongTermView())).toEqual([]);
    const view = sampleLongTermView({
      reads: [
        { sourceId: LONG_TERM_SOURCE_A, projectId: "project-a", state: "unverified", code: null, failedAt: null, readAt: null },
        { sourceId: LONG_TERM_SOURCE_B, projectId: "project-b", state: "ok", code: null, failedAt: null, readAt: "2026-11-28T04:12:00.000Z" },
        { sourceId: "src-c", projectId: "project-c", state: "failed", code: "bad_request", failedAt: "2026-11-28T04:20:00.000Z", readAt: null },
      ],
    });
    expect(longTermReadIssues(view).map((read) => [read.sourceId, read.state, read.source])).toEqual([
      [LONG_TERM_SOURCE_A, "unverified", { kind: "named", name: "Örnek uygulama A" }],
      ["src-c", "failed", { kind: "hidden" }],
    ]);
  });

  it("names a read's source by its product: hidden for a product the viewer may not read, plain otherwise", () => {
    const products = sampleLongTermView().products;
    expect(longTermReadSource({ projectId: "project-b" }, products)).toEqual({ kind: "named", name: "Örnek uygulama B" });
    expect(longTermReadSource({ projectId: "project-c" }, products)).toEqual({ kind: "hidden" });
    expect(longTermReadSource({ projectId: null }, products)).toEqual({ kind: "plain" });
    // A product no row names is not in the view's list: no name, and never "hidden".
    expect(longTermReadSource({ projectId: "project-x" }, products)).toEqual({ kind: "plain" });
  });
});
