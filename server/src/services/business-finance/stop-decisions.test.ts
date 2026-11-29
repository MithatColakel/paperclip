import { describe, expect, it } from "vitest";
import { DECISION_CARD_LIMITS, lintDecisionCard } from "@paperclipai/shared";
import { stopCardTexts, type StopCardInput } from "./card-texts.js";
import { readStopCardDetails, stopCardAnswer, stopCardReopenAfter, stopCardReopenAfterOf, stopCardSettledDetails } from "./stop-decisions.js";

/**
 * Fork (finance, phase 2): the pure parts of the stop-or-continue card (doc/business-finance.md §10.4): what an answer
 * means, the 14-day wait after "Devam et", the frozen details and the Turkish card texts with their variants. Synthetic
 * names and figures only.
 */

const NBSP = "\u00a0";
const cents = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;
const ANSWERED = new Date("2026-11-28T10:00:00.000Z");

const base: StopCardInput = {
  campaignName: "Örnek kampanya ABD",
  productName: "Örnek uygulama A",
  channelLabel: "Apple Ads",
  month: "2026-11",
  monthSpendCents: cents(1350),
  // The last 30 days (decision 5 of the phase-2 integration): more than the month so far on 27 November.
  last30SpendCents: cents(1500),
  paidSubscribers: 37,
  costPerSubscriberCents: "3648.6486486",
  verdictDays: 60,
  verdictRatio: "0.5800",
  targetRatio: "1.0000",
  borderlineRatio: "0.8000",
  ratios: { d7: "0.1400", d30: "0.4200", d60: "0.5800" },
  paybackDay: null,
  lifetimeSpendCents: cents(4400),
  startDay: "2026-09-01",
  ageDays: 88,
  brandSearch: false,
  otherCampaigns: [{ name: "Örnek kampanya 1", costPerSubscriberCents: cents(12) }],
  openerName: "Karar veren 1",
  openerKind: "user",
};

describe("stop card answers (§10.4)", () => {
  it("reads Durdur as stop, Devam et and a change-it as keep, and an ending without an answer as none", () => {
    expect(stopCardAnswer("approved")).toBe("stop");
    expect(stopCardAnswer("rejected")).toBe("keep");
    expect(stopCardAnswer("changes_requested")).toBe("keep");
    expect(stopCardAnswer("expired")).toBeNull();
    expect(stopCardAnswer("cancelled")).toBeNull();
    expect(stopCardAnswer("open")).toBeNull();
  });

  it("lets a new card open 14 days after a Devam et", () => {
    expect(stopCardReopenAfter(ANSWERED).toISOString()).toBe("2026-12-12T10:00:00.000Z");
  });

  it("keeps the frozen numbers and adds the answer, and the wait only for a keep", () => {
    const frozen = { verdict: "losing", ratio60: "0.5800", monthSpendCents: cents(1350) };
    expect(stopCardSettledDetails(frozen, "approved", ANSWERED)).toEqual({ answer: "stop", details: { ...frozen, answer: "stop" } });
    expect(stopCardSettledDetails(frozen, "rejected", ANSWERED)).toEqual({
      answer: "keep",
      details: { ...frozen, answer: "keep", reopenAfter: "2026-12-12T10:00:00.000Z" },
    });
    expect(stopCardSettledDetails(frozen, "expired", ANSWERED)).toEqual({ answer: null, details: frozen });
    expect(stopCardSettledDetails(null, "cancelled", ANSWERED)).toEqual({ answer: null, details: {} });
  });

  it("reads the wait from the recorded instant, else from the answer time; only a keep holds a campaign back", () => {
    expect(stopCardReopenAfterOf({ state: "rejected", details: { reopenAfter: "2026-12-20T00:00:00.000Z" }, outcomeAt: ANSWERED })?.toISOString()).toBe(
      "2026-12-20T00:00:00.000Z",
    );
    expect(stopCardReopenAfterOf({ state: "changes_requested", details: {}, outcomeAt: ANSWERED })?.toISOString()).toBe("2026-12-12T10:00:00.000Z");
    expect(stopCardReopenAfterOf({ state: "rejected", details: { reopenAfter: "not a date" }, outcomeAt: null })).toBeNull();
    expect(stopCardReopenAfterOf({ state: "approved", details: { reopenAfter: "2026-12-20T00:00:00.000Z" }, outcomeAt: ANSWERED })).toBeNull();
    expect(stopCardReopenAfterOf({ state: "expired", details: {}, outcomeAt: ANSWERED })).toBeNull();
  });

  it("reads frozen stop details defensively and refuses rows without them", () => {
    expect(readStopCardDetails({})).toBeNull();
    expect(readStopCardDetails(["x"])).toBeNull();
    const details = readStopCardDetails({
      verdict: "losing",
      ratio60: "0.5800",
      monthSpendCents: "135000",
      month: "2026-11",
      targetRatio: "1.0000",
      ratios: { d7: "0.1400", d30: 3, d60: "0.5800" },
      otherCampaigns: [{ campaignId: "c-1", costPerSubscriberCents: "1200" }, { name: "no id" }],
      answer: "keep",
      reopenAfter: "2026-12-12T10:00:00.000Z",
      last30SpendCents: "150000",
    });
    expect(details).toMatchObject({
      verdict: "losing",
      monthSpendCents: cents(1350),
      last30SpendCents: cents(1500),
      verdictDays: 60,
      borderlineRatio: "0.8000",
      ratios: { d7: "0.1400", d30: null, d60: "0.5800" },
      paidSubscribers: null,
      otherCampaigns: [{ campaignId: "c-1", costPerSubscriberCents: cents(12) }],
      answer: "keep",
      reopenAfter: "2026-12-12T10:00:00.000Z",
    });
  });
});

describe("stop card texts (§10.4)", () => {
  it("fills the §10.4 templates with Turkish numbers and passes the card lint", () => {
    const texts = stopCardTexts(base);
    expect(texts.card).toMatchObject({
      question: "Örnek uygulama A · Örnek kampanya ABD reklamı durdurulsun mu?",
      what: "“Örnek kampanya ABD” kampanyası reklam panelinde durdurulur.",
      why: `Kasım harcaması 1.350${NBSP}$, 37 ücretli abone (abone başı 36,49${NBSP}$); 60 günde her 1 $ 0,58${NBSP}$ getiriyor, hedef en az 1,00${NBSP}$.`,
      // "A month" is the last 30 days, never the month so far (decision 5).
      ifYes: `Kampanya durur; ayda yaklaşık 1.500${NBSP}$ harcanmaz. Durdurmayı doğru cihazdan bir kişi ya da uygulamanın ajanı yapar.`,
      ifNo: "Yayında kalır; 14 gün sonra yeniden ölçülür.",
    });
    // Early in a month the month so far is small; the clause still reads the last 30 days.
    expect(stopCardTexts({ ...base, month: "2026-12", monthSpendCents: cents(100) }).card.ifYes).toContain(`ayda yaklaşık 1.500${NBSP}$`);
    expect(texts).toMatchObject({
      acceptLabel: "Durdur",
      rejectLabel: "Devam et",
      // The host task's title reaches an activity row agents read: product and channel only, never the campaign (H11).
      taskTitle: "Durdurma kararı: Örnek uygulama A · Apple Ads",
      title: "Durdurma kararı: Örnek uygulama A · Örnek kampanya ABD",
    });
    expect(texts.taskDescription).toContain("Finans › Getiri");
    const lines = texts.card.technicalDetails?.split("\n") ?? [];
    expect(lines).toEqual(
      expect.arrayContaining([
        "Durdurma kararı",
        `Kasım 2026 harcaması: 1.350,00${NBSP}$`,
        "Ücretli abone (kurulum günü Kasım 2026 içinde): 37",
        `Her 1 $ kaç $ getirdi: 7 günde 0,14${NBSP}$ · 30 günde 0,42${NBSP}$ · 60 günde 0,58${NBSP}$`,
        `Hüküm: Zararda (60 günde 0,58${NBSP}$; Kârlı en az 1,00${NBSP}$, Sınırda en az 0,80${NBSP}$)`,
        "Geri ödeme: 60 günde dönmüyor",
        `Toplam harcama: 4.400${NBSP}$; ilk harcama 1 Eylül tarihinde, 88 gündür yayında`,
        `- Örnek kampanya 1: 12,00${NBSP}$`,
        "Açan: Karar veren 1 · Getiri'de hüküm Zararda çıktığı için",
      ]),
    );
    const payload = { version: 1 as const, prompt: texts.card.question, acceptLabel: texts.acceptLabel, rejectLabel: texts.rejectLabel };
    expect(lintDecisionCard({ kind: "request_confirmation", payload, category: "marketing", card: texts.card })).toEqual([]);
  });

  it("words no data, no paid subscriber, another verdict age, no product and a brand-search campaign", () => {
    expect(stopCardTexts({ ...base, paidSubscribers: null, costPerSubscriberCents: null }).card.why).toBe(
      `Kasım harcaması 1.350${NBSP}$, ücretli abone verisi yok; 60 günde her 1 $ 0,58${NBSP}$ getiriyor, hedef en az 1,00${NBSP}$.`,
    );
    expect(stopCardTexts({ ...base, paidSubscribers: 0, costPerSubscriberCents: null }).card.why).toContain("ücretli abone gelmedi;");
    expect(stopCardTexts({ ...base, verdictDays: 45 }).card.why).toContain("45 günde her 1 $");
    const noProduct = stopCardTexts({ ...base, productName: null, otherCampaigns: [] });
    expect(noProduct.card.question).toBe("Örnek kampanya ABD reklamı durdurulsun mu?");
    expect(noProduct.taskTitle).toBe("Durdurma kararı: Apple Ads");
    expect(noProduct.card.technicalDetails).toContain("Ürün: —");
    expect(noProduct.card.technicalDetails).not.toContain("kârlı kampanyaların");
    expect(stopCardTexts({ ...base, brandSearch: true }).card.technicalDetails).toContain("Dikkat: marka araması");
    expect(stopCardTexts({ ...base, openerName: null, openerKind: "agent" }).card.technicalDetails).toContain("Açan: ajan ·");
  });

  it("cuts long names, never the numbers, and keeps one plain question", () => {
    const long = "Uzun kampanya adı ".repeat(12).trim();
    const texts = stopCardTexts({ ...base, campaignName: `${long}? VPN-12`, productName: "Örnek uygulama A" });
    expect(texts.card.question.length).toBeLessThanOrEqual(DECISION_CARD_LIMITS.question);
    expect(texts.card.question.endsWith("… reklamı durdurulsun mu?")).toBe(true);
    expect(texts.card.what.length).toBeLessThanOrEqual(DECISION_CARD_LIMITS.what);
    expect(texts.card.why).toContain(`1.350${NBSP}$`);
    const payload = { version: 1 as const, prompt: texts.card.question, acceptLabel: texts.acceptLabel, rejectLabel: texts.rejectLabel };
    expect(lintDecisionCard({ kind: "request_confirmation", payload, category: "marketing", card: texts.card })).toEqual([]);
  });
});
