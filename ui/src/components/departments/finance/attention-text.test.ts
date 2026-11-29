import { describe, expect, it } from "vitest";
import type { BusinessAttentionItem } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { attentionText, attentionWords } from "./attention-text";
import { attentionItems, usd } from "./overview-test-fixtures";

/**
 * Fork (finance): "Dikkat isteyenler" worded by the screen from each item's kind and values, in Turkish and English
 * (phase-1b integration, decision 11). The server's Turkish title and detail show only when the screen cannot word an
 * item: a phase-2 kind, or values that are missing or malformed.
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;
const tr = i18n.getFixedT("tr", "fork") as unknown as Translate;
const en = i18n.getFixedT("en", "fork") as unknown as Translate;
/** Text with the no-break space between an amount and "$" (doc §3.3) read as a plain space. */
const plain = (value: string) => value.replace(/ /g, " ");

function item(kind: BusinessAttentionItem["kind"], params: BusinessAttentionItem["params"], link: BusinessAttentionItem["link"] = { path: "/finance" }): BusinessAttentionItem {
  return { kind, severity: "normal", title: "Sunucunun başlığı", detail: "Sunucunun ayrıntısı", link, params };
}

function words(entry: BusinessAttentionItem, t: Translate, locale: "tr" | "en") {
  const result = attentionText(entry, t, locale);
  return { title: plain(result.title), detail: plain(result.detail) };
}

const source = { sourceId: "apple-b", sourceName: "Apple Ads · Örnek uygulama B", statusCode: null };
const area = {
  areaId: "area-a",
  areaName: "Apple Ads · Örnek uygulama A",
  planCents: usd(4500),
  spentCents: usd(4180),
  spentPercent: "93",
  forecastCents: usd(4640),
  fillDay: "2026-11-30",
};

describe("attention words (decision 11)", () => {
  it("words a source in error, with and without a last data day", () => {
    expect(words(item("source_error", { ...source, lastDataDay: "2026-11-24" }), tr, "tr")).toEqual({
      title: "Apple Ads · Örnek uygulama B: veri gelmiyor",
      detail: "Kaynak Hata durumunda; son veri günü 24 Kas. Nedeni ve yapılacak iş Kaynaklar'da.",
    });
    expect(words(item("source_error", { ...source, lastDataDay: null }), en, "en")).toEqual({
      title: "Apple Ads · Örnek uygulama B: no data is coming in",
      detail: "The source is in error; no data has arrived yet. The cause and what to do are on Sources.",
    });
  });

  it("words a late source by its missing days", () => {
    const late = item("source_late", { ...source, lastDataDay: "2026-11-25", missingDays: 2 });
    expect(words(late, tr, "tr")).toEqual({
      title: "Apple Ads · Örnek uygulama B 2 gündür veri göndermedi",
      detail: "Son veri günü 25 Kas; sonraki günlerin rakamları eksik, gerçek tutar biraz farklı olabilir.",
    });
    expect(words(late, en, "en").title).toBe("Apple Ads · Örnek uygulama B has sent no data for 2 days");
    expect(words(item("source_late", { ...source, lastDataDay: "2026-11-26", missingDays: 1 }), en, "en").title).toBe(
      "Apple Ads · Örnek uygulama B has sent no data for 1 day",
    );
    expect(words(item("source_late", { ...source, lastDataDay: null, missingDays: null }), tr, "tr")).toEqual({
      title: "Apple Ads · Örnek uygulama B veri göndermedi",
      detail: "Bu kaynaktan henüz veri gelmedi; rakamları eksik.",
    });
  });

  it("words an expiring key: soon, today, or within a number of days", () => {
    const expiring = (expiresInDays: number | null) => item("source_expiring", { ...source, lastDataDay: null, expiresInDays });
    expect(words(expiring(9), tr, "tr")).toEqual({
      title: "Apple Ads · Örnek uygulama B anahtarının süresi doluyor",
      detail: "Anahtarın süresi 9 gün içinde doluyor; yenilenmezse bu kaynaktan rakam gelmez.",
    });
    expect(words(expiring(0), en, "en").detail).toBe("The key expires today; unless it is renewed, no figures come from this source.");
    expect(words(expiring(null), en, "en").detail).toBe("The key expires soon; unless it is renewed, no figures come from this source.");
    expect(words(expiring(1), en, "en").detail).toBe("The key expires within 1 day; unless it is renewed, no figures come from this source.");
  });

  it("words an overrun with its fill day and the owner's card", () => {
    const overrun = item(
      "budget_overrun",
      { ...area, overByCents: usd(140), filled: false, cardNeeded: true, interactionId: "card-1" },
      { path: "/decision-center/interaction/card-1", interactionId: "card-1" },
    );
    expect(words(overrun, tr, "tr")).toEqual({
      title: "Apple Ads · Örnek uygulama A bütçesi 30 Kas tarihinde dolacak",
      detail: "4.500 $'ın 4.180 $'ı harcandı; ay sonu tahmini 4.640 $. Kart sende: 140 $ ek ver ya da tavanı koru.",
    });
    expect(words(overrun, en, "en")).toEqual({
      title: "Apple Ads · Örnek uygulama A: the budget runs out on Nov 30",
      detail: "$4,180 of $4,500 spent; month-end forecast $4,640. The card is yours: give $140 more or keep the cap.",
    });
    // No card yet: the owner may open one from Bütçe; a filled budget says it ran out; no fill day says it will go over.
    const noCard = item("budget_overrun", { ...area, overByCents: usd(140), filled: true, cardNeeded: true, interactionId: null });
    expect(words(noCard, tr, "tr")).toEqual({
      title: "Apple Ads · Örnek uygulama A bütçesi 30 Kas tarihinde doldu",
      detail: "4.500 $'ın 4.180 $'ı harcandı; ay sonu tahmini 4.640 $. Aşım kartı açılmadı; Bütçe'den açabilirsin.",
    });
    const quiet = item("budget_overrun", { ...area, fillDay: null, overByCents: usd(140), filled: false, cardNeeded: false, interactionId: null });
    expect(words(quiet, en, "en")).toEqual({
      title: "Apple Ads · Örnek uygulama A will go over its budget",
      detail: "$4,180 of $4,500 spent; month-end forecast $4,640.",
    });
  });

  it("words a budget at its warning level, with the share when the server sent one", () => {
    expect(words(item("budget_warn", area), tr, "tr")).toEqual({
      title: "Apple Ads · Örnek uygulama A bütçesi uyarı eşiğine geldi",
      detail: "4.500 $'ın 4.180 $'ı harcandı (%93); ay sonu tahmini 4.640 $.",
    });
    expect(words(item("budget_warn", { ...area, spentPercent: null }), en, "en")).toEqual({
      title: "Apple Ads · Örnek uygulama A: the budget reached its warning level",
      detail: "$4,180 of $4,500 spent; month-end forecast $4,640.",
    });
  });

  it("words a missing invoice with its line in the UI language", () => {
    const invoice = item("missing_invoice", { recurringKey: "servers:ornek-sunucu", vendor: "Örnek sunucu", category: "servers", lastEnteredDay: "2026-10-25" });
    expect(words(invoice, tr, "tr")).toEqual({
      title: "Örnek sunucu faturası girilmedi",
      detail: "Sunucular · son kayıt 25 Eki. Her ay tekrarlanan bu gider kendiliğinden yazılmaz; Kayıtlar'dan gir.",
    });
    expect(words(invoice, en, "en")).toEqual({
      title: "Örnek sunucu: invoice not entered",
      detail: "Servers · last entry Oct 25. This monthly cost isn't entered by itself; enter it in Entries.",
    });
  });

  it("words the rows priced with a last-known rate, one or many", () => {
    expect(words(item("fx_estimated", { entryCount: 3 }), tr, "tr").title).toBe("3 kayıt son bilinen kurla çevrildi");
    expect(words(item("fx_estimated", { entryCount: 3 }), tr, "tr").detail).toContain("bu kayıtlar son bilinen kurla");
    expect(words(item("fx_estimated", { entryCount: 1 }), en, "en")).toEqual({
      title: "1 entry was converted at the last known rate",
      detail:
        "The day's rate wasn't entered, so this entry was converted to dollars at the last known rate and counts as estimated. Once you enter the day's rate in Settings › Rates, it is recalculated.",
    });
    expect(words(item("fx_estimated", { entryCount: 1200 }), tr, "tr").title).toBe("1.200 kayıt son bilinen kurla çevrildi");
  });

  // Phase-2 integration: ad spend without an area is worded in the UI language from its values.
  it("words ad spend that no budget area counts, with and without its campaigns", () => {
    expect(words(item("unmapped_spend", { month: "2026-11", spentCents: usd(820), campaignCount: 2 }), tr, "tr")).toEqual({
      title: "820 $ reklam harcaması bir alana bağlı değil",
      detail:
        "2 reklam kampanyasının harcaması hiçbir bütçe alanında sayılmıyor. Kampanyaları ürünlerinin alanına bağla ya da o kanal ve ürün için bir alan aç.",
    });
    expect(words(item("unmapped_spend", { month: "2026-11", spentCents: usd(820), campaignCount: 1 }), en, "en")).toEqual({
      title: "$820 of ad spend is not tied to an area",
      detail: "The spend of 1 ad campaign counts in no budget area. Tie the campaign to its product's area, or open an area for that channel and product.",
    });
    expect(words(item("unmapped_spend", { month: "2026-11", spentCents: usd(820), campaignCount: 0 }), en, "en").detail).toBe(
      "This spend counts in no budget area. Open an area for that channel and product.",
    );
    // Values it cannot use leave the server's text.
    const unusable: Array<Record<string, string | number>> = [{ spentCents: "820 $", campaignCount: 1 }, { spentCents: usd(820), campaignCount: "2" }, { campaignCount: 2 }];
    for (const params of unusable) {
      expect(attentionWords(item("unmapped_spend", params), tr, "tr"), JSON.stringify(params)).toBeNull();
    }
  });

  // Phase-2 integration: open stop cards and losing ad campaigns without one (`stopItems` in calc-attention.ts).
  it("words an open stop card and a losing campaign that needs one, in both languages", () => {
    const stop = {
      campaignId: "camp-abd",
      campaignName: "ABD genel arama",
      linkId: "link-stop",
      interactionId: "int-stop",
      cardOpen: true,
      month: "2026-11",
      monthSpendCents: usd(2240),
      verdictRatio: "0.5800",
      verdictDays: 60,
      targetRatio: "1.0000",
    };
    const open = item("stop_card", stop, { path: "/finance/returns?campaign=camp-abd", interactionId: "int-stop" });
    expect(words(open, tr, "tr")).toEqual({
      title: "ABD genel arama reklamı için durdurma kararı bekleniyor",
      detail: "Kasım harcaması 2.240 $; 60 günde her 1 $ 0,58 $ getiriyor, hedef en az 1,00 $. Kart Karar merkezinde cevaplanır.",
    });
    expect(words(open, en, "en")).toEqual({
      title: "A stop decision is waiting for the ABD genel arama ad",
      detail: "November spend $2,240; each $1 brings back $0.58 in 60 days, against a target of at least $1.00. The card is answered in the Decision Center.",
    });
    const losing = item("stop_card", { ...stop, linkId: null, interactionId: null, cardOpen: false, verdictDays: 45 }, { path: "/finance/returns?campaign=camp-abd" });
    expect(words(losing, tr, "tr")).toEqual({
      title: "ABD genel arama reklamı zararda",
      detail: "Kasım harcaması 2.240 $; 45 günde her 1 $ 0,58 $ getiriyor, hedef en az 1,00 $. Durdurma kartı açılmadı; Getiri'den açabilirsin.",
    });
    // Without the measured ratio the spend stands alone.
    expect(words(item("stop_card", { ...stop, cardOpen: false, linkId: null, interactionId: null, verdictRatio: null }), en, "en").detail).toBe(
      "November spend $2,240. No stop card has been opened; you can open one from Returns.",
    );
    // Values it cannot use leave the server's text.
    for (const params of [{ ...stop, month: "Kasım" }, { ...stop, monthSpendCents: "2.240 $" }, { ...stop, verdictRatio: "0,58" }, { ...stop, campaignName: " " }]) {
      expect(attentionWords(item("stop_card", params), tr, "tr"), JSON.stringify(params)).toBeNull();
    }
  });

  it("keeps the server's text for a phase-2 kind and for values it cannot use", () => {
    const fallback = { title: "Sunucunun başlığı", detail: "Sunucunun ayrıntısı" };
    for (const entry of [
      item("stop_card", { campaignName: "Örnek kampanya" }),
      item("source_late", undefined),
      item("source_late", { ...source, sourceName: "  ", lastDataDay: null, missingDays: null }),
      item("source_error", { ...source, lastDataDay: "27 Kasım" }),
      item("source_late", { ...source, lastDataDay: "2026-11-25", missingDays: "2" }),
      item("budget_overrun", { ...area, spentCents: "4.180 $", overByCents: null, filled: false, cardNeeded: false, interactionId: null }),
      item("budget_warn", { ...area, planCents: null }),
      item("missing_invoice", { recurringKey: "x", vendor: "Örnek sunucu", category: "made_up", lastEnteredDay: "2026-10-25" }),
      item("fx_estimated", { entryCount: 0 }),
    ]) {
      expect(attentionWords(entry, tr, "tr"), `${entry.kind} ${JSON.stringify(entry.params)}`).toBeNull();
      expect(attentionText(entry, en, "en")).toEqual(fallback);
    }
  });

  it("words the sample month's items, and leaves the stop card and the item without values to the server", () => {
    const [late, overrun, stop, invoice, rates] = attentionItems() as [
      BusinessAttentionItem,
      BusinessAttentionItem,
      BusinessAttentionItem,
      BusinessAttentionItem,
      BusinessAttentionItem,
    ];
    expect(words(late, tr, "tr").detail).not.toBe(late.detail);
    expect(words(overrun, tr, "tr").detail).toContain("Kart sende: 140 $ ek ver ya da tavanı koru.");
    expect(words(invoice, en, "en").title).toBe("Örnek sunucu: invoice not entered");
    expect(attentionWords(stop, tr, "tr")).toBeNull();
    expect(attentionText(rates, en, "en")).toEqual({ title: rates.title, detail: rates.detail });
  });
});
