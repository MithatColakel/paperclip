import { describe, expect, it } from "vitest";
import {
  BUSINESS_ATTENTION_SEVERITY, attentionItems, type BusinessAttentionAreaInput, type BusinessAttentionInput,
  type BusinessAttentionSourceInput,
} from "../business-finance.js";
import { AREA_A, AREA_B, AREA_CREATIVE, AS_OF, ID_1, ID_2, MONTH, NBSP, usd } from "./test-fixtures.js";

const source = (fields: Partial<BusinessAttentionSourceInput> & { sourceId: string; name: string }): BusinessAttentionSourceInput => ({
  mode: "device_push",
  displayStatus: "connected",
  statusCode: null,
  lastDataDay: AS_OF,
  expiresInDays: null,
  ...fields,
});
const area = (fields: Partial<BusinessAttentionAreaInput> & { areaId: string; name: string }): BusinessAttentionAreaInput => ({
  paceStatus: "on_track",
  planCents: usd(1000),
  spentCents: usd(500),
  spentPercent: "50",
  forecastCents: usd(900),
  overByCents: null,
  fillDay: null,
  filled: false,
  warn: false,
  cardNeeded: false,
  openOverrunInteractionId: null,
  ...fields,
});
const INTERACTION = "99999999-9999-4999-8999-999999999999";

/** The sample month (doc §4.3): area A will exceed with an open card, B will exceed without one, Kreatif warns. */
function sampleInput(overrides: Partial<BusinessAttentionInput> = {}): BusinessAttentionInput {
  return {
    month: MONTH,
    asOfDay: AS_OF,
    lateSourceWarningEnabled: true,
    sources: [
      source({ sourceId: ID_1, name: "Adapty · Örnek uygulama B", mode: "server_pull", displayStatus: "error", statusCode: "auth_rejected", lastDataDay: "2026-11-20" }),
      source({ sourceId: ID_2, name: "Apple Ads · Örnek uygulama B", displayStatus: "late", lastDataDay: "2026-11-25" }),
      source({ sourceId: "33333333-3333-4333-8333-333333333333", name: "Apple Ads · Örnek uygulama A" }),
      source({ sourceId: "44444444-4444-4444-8444-444444444444", name: "Adapty · Örnek uygulama A", mode: "server_pull", displayStatus: "expiring", expiresInDays: 9 }),
    ],
    areas: [
      area({
        areaId: AREA_A, name: "Apple Ads · Örnek uygulama A", paceStatus: "will_exceed", planCents: usd(4500), spentCents: usd(4180),
        spentPercent: "93", forecastCents: usd(4640), overByCents: usd(140), fillDay: "2026-11-30", warn: true, openOverrunInteractionId: INTERACTION,
      }),
      area({
        areaId: AREA_B, name: "Apple Ads · Örnek uygulama B", paceStatus: "will_exceed", planCents: usd(2500), spentCents: usd(2240),
        spentPercent: "90", forecastCents: "265666.6666667", overByCents: "15666.6666667", fillDay: "2026-11-29", warn: true, cardNeeded: true,
      }),
      area({ areaId: AREA_CREATIVE, name: "Kreatif üretim", planCents: usd(800), spentCents: usd(680), spentPercent: "85", forecastCents: usd(750), warn: true }),
    ],
    reminders: [{ recurringKey: "servers:ornek-sunucu-firmasi", vendor: "Örnek sunucu firması", category: "servers", lastEnteredDay: "2026-10-12" }],
    fxEstimatedEntries: 2,
    ...overrides,
  };
}

describe("attentionItems (§4.1.4)", () => {
  it("lists the sample month's items most severe first, with the severity of each kind", () => {
    const items = attentionItems(sampleInput());
    expect(items.map((entry) => entry.kind)).toEqual([
      "source_error", "budget_overrun", "budget_overrun", "source_late", "source_expiring", "missing_invoice", "budget_warn", "fx_estimated",
    ]);
    for (const entry of items) expect(entry.severity).toBe(BUSINESS_ATTENTION_SEVERITY[entry.kind]);
    expect(items.slice(0, 3).every((entry) => entry.severity === "high")).toBe(true);
    expect(items.slice(3).every((entry) => entry.severity === "normal")).toBe(true);
  });

  it("words an overrun with its open card, and one without a card, in the card-text style", () => {
    const [a, b] = attentionItems(sampleInput()).filter((entry) => entry.kind === "budget_overrun");
    expect(a).toMatchObject({
      title: "Apple Ads · Örnek uygulama A bütçesi 30 Kas tarihinde dolacak",
      detail: `4.500${NBSP}$'ın 4.180${NBSP}$'ı harcandı; ay sonu tahmini 4.640${NBSP}$. Kart sende: 140${NBSP}$ ek ver ya da tavanı koru.`,
      link: { path: `/decision-center/interaction/${INTERACTION}`, interactionId: INTERACTION },
    });
    expect(a!.params).toMatchObject({ areaId: AREA_A, overByCents: usd(140), fillDay: "2026-11-30", interactionId: INTERACTION });
    expect(b).toMatchObject({
      title: "Apple Ads · Örnek uygulama B bütçesi 29 Kas tarihinde dolacak",
      detail: `2.500${NBSP}$'ın 2.240${NBSP}$'ı harcandı; ay sonu tahmini 2.657${NBSP}$. Aşım kartı açılmadı; Bütçe'den açabilirsin.`,
      link: { path: "/finance/budget" },
    });
    // A warning area that will exceed is listed once, as an overrun.
    expect(attentionItems(sampleInput()).filter((entry) => entry.params?.areaId === AREA_A)).toHaveLength(1);
    const filled = attentionItems(sampleInput({
      sources: [],
      areas: [area({ areaId: AREA_A, name: "Apple Ads · Örnek uygulama A", paceStatus: "will_exceed", fillDay: "2026-11-20", filled: true })],
    }));
    expect(filled[0]!.title).toBe("Apple Ads · Örnek uygulama A bütçesi 20 Kas tarihinde doldu");
  });

  it("words the source, reminder, warning and exchange-rate items and links each to its screen", () => {
    const items = attentionItems(sampleInput());
    const byKind = (kind: string) => items.find((entry) => entry.kind === kind)!;
    expect(byKind("source_error")).toMatchObject({
      title: "Adapty · Örnek uygulama B: veri gelmiyor",
      detail: "Kaynak Hata durumunda; son veri günü 20 Kas. Nedeni ve yapılacak iş Kaynaklar'da.",
      link: { path: "/finance/sources" },
      params: { sourceId: ID_1, statusCode: "auth_rejected" },
    });
    expect(byKind("source_late")).toMatchObject({
      title: "Apple Ads · Örnek uygulama B 2 gündür veri göndermedi",
      link: { path: "/finance/sources" },
      params: { missingDays: 2, lastDataDay: "2026-11-25" },
    });
    expect(byKind("source_expiring")).toMatchObject({
      title: "Adapty · Örnek uygulama A anahtarının süresi doluyor",
      detail: "Anahtarın süresi 9 gün içinde doluyor; yenilenmezse bu kaynaktan rakam gelmez.",
      link: { path: "/finance/sources/44444444-4444-4444-8444-444444444444/connect" },
    });
    expect(byKind("missing_invoice")).toMatchObject({
      title: "Örnek sunucu firması faturası girilmedi",
      detail: "Sunucular · son kayıt 12 Eki. Her ay tekrarlanan bu gider kendiliğinden yazılmaz; Kayıtlar'dan gir.",
      // Decision 7: Kayıtlar's "Gider gir" reads the reminder's key; no list filter rides along.
      link: { path: "/finance/entries?new=expense&recurringKey=servers%3Aornek-sunucu-firmasi" },
      params: { recurringKey: "servers:ornek-sunucu-firmasi", vendor: "Örnek sunucu firması", category: "servers", lastEnteredDay: "2026-10-12" },
    });
    expect(byKind("budget_warn")).toMatchObject({
      title: "Kreatif üretim bütçesi uyarı eşiğine geldi",
      detail: `800${NBSP}$'ın 680${NBSP}$'ı harcandı (%85); ay sonu tahmini 750${NBSP}$.`,
      link: { path: "/finance/budget" },
    });
    // Decision 7, narrowed by review 1b #16: exactly the rows priced with a last-known rate on Kayıtlar, where each one
    // shows its rate (not every estimated row of the month).
    expect(byKind("fx_estimated")).toMatchObject({ title: "2 kayıt son bilinen kurla çevrildi", link: { path: "/finance/entries?fxEstimated=1" }, params: { entryCount: 2 } });
    // Decision 11: the screens word every item from its kind and params, so each item carries them.
    expect(items.every((entry) => entry.params !== undefined && Object.keys(entry.params).length > 0)).toBe(true);
    // A device source's expiring credential opens its setup page.
    const device = attentionItems(sampleInput({
      sources: [source({ sourceId: ID_2, name: "Apple Ads · Örnek uygulama B", displayStatus: "expiring", expiresInDays: 0 })],
      areas: [],
    }));
    expect(device[0]).toMatchObject({ link: { path: `/finance/sources/${ID_2}/device-setup` }, detail: "Anahtarın süresi bugün doluyor; yenilenmezse bu kaynaktan rakam gelmez." });
  });

  it("leaves out late sources while the late warning is off, and budget items outside the current month", () => {
    const quiet = attentionItems(sampleInput({ lateSourceWarningEnabled: false, fxEstimatedEntries: 0, reminders: [] }));
    expect(quiet.map((entry) => entry.kind)).toEqual(["source_error", "budget_overrun", "budget_overrun", "source_expiring", "budget_warn"]);
    // October viewed on 28 Nov: the budget pace speaks of the month in progress only.
    const past = attentionItems(sampleInput({ month: "2026-10" }));
    expect(past.some((entry) => entry.kind === "budget_overrun" || entry.kind === "budget_warn")).toBe(false);
    expect(attentionItems(sampleInput({ sources: [], areas: [], reminders: [], fxEstimatedEntries: 0 }))).toEqual([]);
    // Connected, set-up and not connected sources need nothing.
    const calm = attentionItems(sampleInput({
      sources: [
        source({ sourceId: ID_1, name: "A", displayStatus: "connected" }),
        source({ sourceId: ID_2, name: "B", displayStatus: "setting_up", lastDataDay: null }),
        source({ sourceId: ID_2, name: "C", displayStatus: "not_connected", lastDataDay: null }),
      ],
      areas: [], reminders: [], fxEstimatedEntries: 0,
    }));
    expect(calm).toEqual([]);
  });

  it("lists the month's ad spend without an area last, linked to the mapping list on Getiri on that month (phase 2)", () => {
    const quiet = { sources: [], areas: [], reminders: [], fxEstimatedEntries: 0 };
    const items = attentionItems(sampleInput({ unmappedSpend: { spentCents: usd(1240), campaignCount: 2 } }));
    expect(items.at(-1)).toEqual({
      kind: "unmapped_spend",
      severity: "normal",
      title: `1.240${NBSP}$ reklam harcaması bir alana bağlı değil`,
      detail: "2 reklam kampanyasının harcaması hiçbir bütçe alanında sayılmıyor. Kampanyayı ürününün alanına bağla ya da o kanal ve ürün için bir alan aç.",
      // Phase-2 integration (2026-11-29): Getiri's "Alana bağlı olmayan kampanyalar", where the campaigns are mapped.
      link: { path: "/finance/returns?mapping=1" },
      params: { month: MONTH, spentCents: usd(1240), campaignCount: 2 },
    });
    expect(BUSINESS_ATTENTION_SEVERITY.unmapped_spend).toBe("normal");
    // A past month opens Getiri's mapping list on that month; spend that names no campaign asks for an area only.
    const past = attentionItems(sampleInput({ ...quiet, month: "2026-10", unmappedSpend: { spentCents: "4410.5", campaignCount: 0 } }));
    expect(past).toEqual([expect.objectContaining({
      kind: "unmapped_spend",
      detail: "Bu harcama hiçbir bütçe alanında sayılmıyor. O kanal ve ürün için bir alan aç.",
      link: { path: "/finance/returns?month=2026-10&mapping=1" },
      params: { month: "2026-10", spentCents: "4410.5000000", campaignCount: 0 },
    })]);
    // Nothing without an amount: no input, null, or zero.
    expect(attentionItems(sampleInput(quiet))).toEqual([]);
    expect(attentionItems(sampleInput({ ...quiet, unmappedSpend: null }))).toEqual([]);
    expect(attentionItems(sampleInput({ ...quiet, unmappedSpend: { spentCents: "0", campaignCount: 1 } }))).toEqual([]);
  });

  it("lists open stop cards and losing campaigns that need one right after the overruns, linked to their Getiri row (phase 2)", () => {
    const stop = {
      month: MONTH, monthSpendCents: usd(1240), verdictRatio: "0.5800", verdictDays: 60, targetRatio: "1.0000",
    };
    const items = attentionItems(sampleInput({
      stopCards: [
        { ...stop, campaignId: ID_1, name: "Örnek kampanya ABD", linkId: ID_2, interactionId: INTERACTION },
        { ...stop, campaignId: ID_2, name: "Örnek kampanya TR", linkId: null, interactionId: null, monthSpendCents: usd(940), verdictRatio: "0.7000" },
      ],
    }));
    expect(items.map((entry) => entry.kind)).toEqual([
      "source_error", "budget_overrun", "budget_overrun", "stop_card", "stop_card", "source_late", "source_expiring", "missing_invoice",
      "budget_warn", "fx_estimated",
    ]);
    const [open, needed] = items.filter((entry) => entry.kind === "stop_card");
    expect(BUSINESS_ATTENTION_SEVERITY.stop_card).toBe("high");
    expect(open).toEqual({
      kind: "stop_card",
      severity: "high",
      title: "Örnek kampanya ABD reklamı için durdurma kararı bekleniyor",
      detail: `Kasım harcaması 1.240${NBSP}$; 60 günde her 1 $ 0,58${NBSP}$ getiriyor, hedef en az 1,00${NBSP}$. Kart Karar merkezinde cevaplanır.`,
      link: { path: `/finance/returns?campaign=${ID_1}`, interactionId: INTERACTION },
      params: {
        campaignId: ID_1, campaignName: "Örnek kampanya ABD", cardOpen: true, linkId: ID_2, interactionId: INTERACTION, month: MONTH,
        monthSpendCents: usd(1240), verdictRatio: "0.5800", verdictDays: 60, targetRatio: "1.0000",
      },
    });
    expect(needed).toMatchObject({
      title: "Örnek kampanya TR reklamı zararda",
      detail: `Kasım harcaması 940${NBSP}$; 60 günde her 1 $ 0,70${NBSP}$ getiriyor, hedef en az 1,00${NBSP}$. Durdurma kartı açılmadı; Getiri'den açabilirsin.`,
      link: { path: `/finance/returns?campaign=${ID_2}` },
      params: { campaignId: ID_2, cardOpen: false, linkId: null, interactionId: null },
    });
    expect(needed!.link).not.toHaveProperty("interactionId");
    // A ratio the server could not read leaves the clause out; no input lists nothing.
    const quiet = { sources: [], areas: [], reminders: [], fxEstimatedEntries: 0 };
    const [unread] = attentionItems(sampleInput({ ...quiet, stopCards: [{ ...stop, campaignId: ID_1, name: "X", linkId: null, interactionId: null, verdictRatio: null }] }));
    expect(unread!.detail).toBe(`Kasım harcaması 1.240${NBSP}$. Durdurma kartı açılmadı; Getiri'den açabilirsin.`);
    expect(attentionItems(sampleInput({ ...quiet, stopCards: [] }))).toEqual([]);
    expect(attentionItems(sampleInput({ ...quiet, stopCards: null }))).toEqual([]);
  });

  it("links a stop card's Getiri row in the month of its numbers when that is not the current month (review #4)", () => {
    const stop = { month: "2026-11", monthSpendCents: usd(1240), verdictRatio: "0.5800", verdictDays: 60, targetRatio: "1.0000" };
    const quiet = { sources: [], areas: [], reminders: [], fxEstimatedEntries: 0 };
    const cards = [
      { ...stop, campaignId: ID_2, name: "Örnek kampanya TR", linkId: ID_1, interactionId: INTERACTION },
      { ...stop, campaignId: ID_1, name: "Örnek kampanya ABD", linkId: null, interactionId: null },
    ];
    // 1 December in the finance time zone: the summary shows December, while the last complete day (30 November, the last
    // day of the month) gives the numbers their month, November, which Getiri does not open by default.
    const first = attentionItems(sampleInput({ ...quiet, month: "2026-12", asOfDay: "2026-11-30", stopCards: cards }));
    expect(first.map((entry) => entry.link)).toEqual([
      { path: `/finance/returns?month=2026-11&campaign=${ID_2}`, interactionId: INTERACTION },
      { path: `/finance/returns?month=2026-11&campaign=${ID_1}` },
    ]);
    expect(first.map((entry) => entry.params?.month)).toEqual(["2026-11", "2026-11"]);
    // On 30 November (the last complete day the 29th) November is still the current month: no month in the link.
    const last = attentionItems(sampleInput({ ...quiet, month: "2026-11", asOfDay: "2026-11-29", stopCards: cards }));
    expect(last.map((entry) => entry.link.path)).toEqual([`/finance/returns?campaign=${ID_2}`, `/finance/returns?campaign=${ID_1}`]);
  });
});
