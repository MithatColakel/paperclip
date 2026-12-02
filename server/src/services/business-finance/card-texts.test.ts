import { describe, expect, it } from "vitest";
import { DECISION_CARD_LIMITS, lintDecisionCard } from "@paperclipai/shared";
import {
  budgetRequestCardTexts,
  campaignBudgetRequestCardTexts,
  cleanCardName,
  connectionPermissionText,
  connectionRequestCardTexts,
  cutText,
  fitName,
  overrunCardTexts,
  type BudgetRequestCardInput,
  type CampaignBudgetRequestCardInput,
  type FinanceCardTexts,
  type OverrunCardInput,
} from "./card-texts.js";

/**
 * Fork (finance): the Turkish card texts of doc/business-finance.md §10.2, §10.3 and §10.5: the templates, the §3.3
 * number format (no-break space before `$`, a suffix only after `$`, U+2212), names cut with an ellipsis to the card
 * limits while numbers stay whole, and every generated card passing `lintDecisionCard`. Synthetic names and figures.
 */

const NBSP = "\u00a0";
const usd = (dollars: number) => `${dollars * 100}.0000000`;

function lint(texts: FinanceCardTexts, category: "budget" | "access_security") {
  return lintDecisionCard({
    kind: "request_confirmation",
    payload: { version: 1, prompt: texts.card.question, acceptLabel: texts.acceptLabel, rejectLabel: texts.rejectLabel },
    category,
    card: texts.card,
  });
}

function fitsLimits(texts: FinanceCardTexts) {
  expect(texts.card.question.length).toBeLessThanOrEqual(DECISION_CARD_LIMITS.question);
  expect(texts.card.what.length).toBeLessThanOrEqual(DECISION_CARD_LIMITS.what);
  expect(texts.card.why.length).toBeLessThanOrEqual(DECISION_CARD_LIMITS.why);
  expect(texts.card.ifYes.length).toBeLessThanOrEqual(DECISION_CARD_LIMITS.ifYes);
  expect(texts.card.ifNo.length).toBeLessThanOrEqual(DECISION_CARD_LIMITS.ifNo);
  expect((texts.card.technicalDetails ?? "").length).toBeLessThanOrEqual(DECISION_CARD_LIMITS.technicalDetails);
}

const request: BudgetRequestCardInput = {
  areaName: "Apple Ads · Örnek uygulama A",
  channel: "apple_ads",
  month: "2026-12",
  currentPlanCents: usd(4500),
  carriedOverFrom: "2026-11",
  requestedCents: usd(6000),
  reason: "Kârlı iki kampanya günlük tavana takılıyor.",
  campaigns: [
    { name: "Örnek kampanya 1", monthSpendCents: usd(1620), brandSearch: false },
    { name: "Örnek marka araması", monthSpendCents: usd(380), brandSearch: true },
  ],
  monthStatus: { month: "2026-11", planCents: usd(4500), spentCents: usd(4180), forecastCents: usd(4640), fillDay: "2026-11-30" },
  expectedEffect: null,
  expected: { newSubscribersPerMonth: 250, ratio60Min: "1.2000" },
  previousRequests: [{ month: "2026-10", fromCents: usd(3500), toCents: usd(4500), result: "running" }],
  requesterName: "Karar veren 1",
  draftedByAgentName: "Büyüme analisti",
};

describe("budget request card (§10.2)", () => {
  it("asks to raise, lower or set the plan with the suffix only after $", () => {
    const raise = budgetRequestCardTexts(request);
    expect(raise.card.question).toBe(`Apple Ads · Örnek uygulama A Aralık bütçesi 4.500${NBSP}$'dan 6.000${NBSP}$'a çıksın mı?`);
    expect(raise.card.what).toBe(`Aylık bütçe 6.000${NBSP}$ olur. Artış şu kampanyalara gider: Örnek kampanya 1, Örnek marka araması.`);
    expect(raise.card.why).toBe("Kârlı iki kampanya günlük tavana takılıyor.");
    expect(raise.card.ifYes).toBe(
      `Aralık planı 6.000${NBSP}$ olur. Harcama tavanını reklam panelinde doğru cihazdan bir kişi ya da uygulamanın ajanı değiştirir.`,
    );
    expect(raise.card.ifNo).toBe(`Aralık bütçesi 4.500${NBSP}$ kalır.`);
    expect([raise.acceptLabel, raise.rejectLabel]).toEqual(["Onayla", "Reddet"]);
    expect(raise.taskTitle).toBe("Bütçe isteği: Apple Ads · Örnek uygulama A · Aralık 2026");
    expect(raise.title).toBe(raise.taskTitle);
    expect(raise.taskDescription.split("\n")[0]).toContain("yalnız bir Finans karar kartını taşır");

    const lower = budgetRequestCardTexts({ ...request, requestedCents: usd(3000) });
    expect(lower.card.question).toBe(`Apple Ads · Örnek uygulama A Aralık bütçesi 4.500${NBSP}$'dan 3.000${NBSP}$'a insin mi?`);
    // A decrease names no campaigns as receiving an increase.
    expect(lower.card.what).toBe(`Aylık bütçe 3.000${NBSP}$ olur.`);

    const first = budgetRequestCardTexts({ ...request, currentPlanCents: null, carriedOverFrom: null });
    expect(first.card.question).toBe(`Apple Ads · Örnek uygulama A için Aralık bütçesi 6.000${NBSP}$ olsun mu?`);
    expect(first.card.ifNo).toBe("Aralık için onaylı bütçe olmaz.");

    const same = budgetRequestCardTexts({ ...request, requestedCents: usd(4500) });
    expect(same.card.question).toBe(`Apple Ads · Örnek uygulama A için Aralık bütçesi 4.500${NBSP}$ olsun mu?`);
    for (const texts of [raise, lower, first, same]) {
      fitsLimits(texts);
      expect(lint(texts, "budget")).toEqual([]);
    }
  });

  it("lists every number in the technical details and names the requester and the agent draft", () => {
    const details = budgetRequestCardTexts(request).card.technicalDetails ?? "";
    expect(details).toContain(`Mevcut plan: 4.500${NBSP}$ (Kasım 2026 bütçesi geçerli)`);
    expect(details).toContain(`İstenen: 6.000${NBSP}$`);
    expect(details).toContain(`Fark: +1.500${NBSP}$`);
    expect(details).toContain(`Kasım 2026 durumu: plan 4.500${NBSP}$, harcanan 4.180${NBSP}$, ay sonu tahmini 4.640${NBSP}$, dolma günü 30 Kasım`);
    expect(details).toContain(`- Örnek kampanya 1: Kasım harcaması 1.620,00${NBSP}$`);
    expect(details).toContain("- Örnek marka araması: Kasım harcaması 380,00");
    expect(details).toContain("Dikkat: marka araması");
    expect(details).toContain("Beklenen etki: hesaplanmadı");
    expect(details).toContain(`Beklenen sonuç: ayda 250 yeni ücretli abone; 60 günde her 1 $ için en az 1,20${NBSP}$`);
    expect(details).toContain(`- Ekim 2026: 3.500${NBSP}$ → 4.500${NBSP}$ · Sürüyor`);
    expect(details).toContain("İsteyen: Karar veren 1 · ajan taslağından: Büyüme analisti");
    const withEffect = budgetRequestCardTexts({ ...request, expectedEffect: { increaseCents: usd(1500), revenue60Cents: usd(2600) } });
    expect(withEffect.card.technicalDetails).toContain(`Beklenen etki (tahmini): +1.500${NBSP}$ harcama, 60 günde yaklaşık 2.600${NBSP}$ gelir`);
  });

  it("drops the ad-panel sentence for areas without an ad panel", () => {
    const creative = budgetRequestCardTexts({ ...request, areaName: "Kreatif üretim", channel: "creative", campaigns: [] });
    expect(creative.card.ifYes).toBe(`Aralık planı 6.000${NBSP}$ olur.`);
    expect(creative.card.what).toBe(`Aylık bütçe 6.000${NBSP}$ olur.`);
  });

  it("cuts long names with an ellipsis but never a number, and keeps one plain question", () => {
    const longName = `Apple Ads · ${"Çok uzun bir ürün adı ".repeat(8)}`;
    const texts = budgetRequestCardTexts({
      ...request,
      areaName: longName,
      reason: "Neden ".repeat(80),
      campaigns: Array.from({ length: 20 }, (_, index) => ({ name: `Kampanya numarası ${"x".repeat(20)} ${index}`, monthSpendCents: usd(10), brandSearch: false })),
    });
    fitsLimits(texts);
    expect(texts.card.question).toContain("…");
    expect(texts.card.question.endsWith(`Aralık bütçesi 4.500${NBSP}$'dan 6.000${NBSP}$'a çıksın mı?`)).toBe(true);
    expect(texts.card.what.startsWith(`Aylık bütçe 6.000${NBSP}$ olur. Artış şu kampanyalara gider: `)).toBe(true);
    expect(texts.card.what.endsWith("….")).toBe(true);
    expect(texts.card.why.endsWith("…")).toBe(true);
    expect(lint(texts, "budget")).toEqual([]);

    // A question mark or a task-identifier look-alike in a name would break the card rules.
    const odd = budgetRequestCardTexts({ ...request, areaName: "Reklam? VPN-12 alanı\nikinci satır" });
    expect(odd.card.question).not.toMatch(/\b[A-Z][A-Z0-9]{1,9}-\d+\b/);
    expect((odd.card.question.match(/\?/g) ?? []).length).toBe(1);
    expect(odd.card.question).toContain("Reklam VPN‑12 alanı ikinci satır");
    expect(lint(odd, "budget")).toEqual([]);
  });
});

const overrun: OverrunCardInput = {
  areaName: "Apple Ads · Örnek uygulama A",
  channel: "apple_ads",
  month: "2026-11",
  planCents: usd(4500),
  carriedOverFrom: null,
  spentCents: usd(4200),
  spentPercent: "93",
  forecastCents: "462857.1428571",
  overByCents: usd(129),
  newAmountCents: usd(4629),
  fillDay: "2026-11-30",
  filled: false,
  paceCentsPerDay: "14285.7142857",
  dataThroughDay: "2026-11-27",
  missingDays: 0,
  openerName: "Büyüme analisti",
  openerKind: "agent",
};

describe("overrun card (§10.3)", () => {
  it("asks for the extra amount and freezes the numbers in the texts", () => {
    const texts = overrunCardTexts(overrun);
    expect(texts.card.question).toBe(`Apple Ads · Örnek uygulama A bütçesi ay bitmeden dolacak: 129${NBSP}$ ek verilsin mi?`);
    expect(texts.card.what).toBe(`4.500${NBSP}$'ın 4.200${NBSP}$'ı harcandı; bu hızla 30 Kasım tarihinde dolar.`);
    expect(texts.card.why).toBe(`Ay sonu tahmini 4.629${NBSP}$; son 7 günün harcama hızıyla hesaplandı.`);
    expect(texts.card.ifYes).toBe(`Tavan 4.629${NBSP}$ olur, reklamlar ay sonuna kadar sürer. Tavanı reklam panelinde bir kişi değiştirir.`);
    expect(texts.card.ifNo).toBe(`Tavan 4.500${NBSP}$ kalır; dolunca reklamlar ay sonuna kadar durur.`);
    expect([texts.acceptLabel, texts.rejectLabel]).toEqual([`129${NBSP}$ ek ver`, "Tavanı koru"]);
    expect(texts.taskTitle).toBe("Bütçe aşımı: Apple Ads · Örnek uygulama A · Kasım 2026");
    const details = texts.card.technicalDetails ?? "";
    expect(details).toContain(`Harcanan: 4.200${NBSP}$ (%93)`);
    expect(details).toContain(`Günlük hız (son 7 gün): 142,86${NBSP}$`);
    expect(details).toContain(`Aşım: 129${NBSP}$ (tam dolara yukarı yuvarlandı)`);
    expect(details).toContain("Açan: Büyüme analisti · ay sonu tahmini bütçeyi aştığı için");
    fitsLimits(texts);
    expect(lint(texts, "budget")).toEqual([]);
  });

  it("says a used-up plan filled, names a carried-over plan, and has a neutral text outside ad channels", () => {
    const filled = overrunCardTexts({ ...overrun, filled: true, fillDay: "2026-11-25", spentCents: usd(4600) });
    expect(filled.card.question).toBe(`Apple Ads · Örnek uygulama A bütçesi doldu: 129${NBSP}$ ek verilsin mi?`);
    expect(filled.card.what).toBe(`4.500${NBSP}$'ın 4.600${NBSP}$'ı harcandı; bütçe 25 Kasım tarihinde doldu.`);
    const store = overrunCardTexts({ ...overrun, areaName: "Mağaza sayfası çalışması", channel: "store_page", carriedOverFrom: "2026-10", openerName: null, openerKind: "user" });
    expect(store.card.ifYes).toBe(`Tavan 4.629${NBSP}$ olur; bu alanda harcama ay sonuna kadar sürebilir.`);
    expect(store.card.ifNo).toBe(`Tavan 4.500${NBSP}$ kalır; bu ay için ek harcama onaylanmaz.`);
    expect(store.card.technicalDetails).toContain("(Ekim 2026 bütçesi geçerli)");
    expect(store.card.technicalDetails).toContain("Açan: sahip");
    const noDay = overrunCardTexts({ ...overrun, fillDay: null });
    expect(noDay.card.what).toBe(`4.500${NBSP}$'ın 4.200${NBSP}$'ı harcandı.`);
    for (const texts of [filled, store, noDay]) expect(lint(texts, "budget")).toEqual([]);
  });
});

/** An agent's Adapty request of product B (the key flow). */
const KEY_REQUEST = {
  service: "adapty",
  productName: "Örnek uygulama B",
  flow: "key_entry" as const,
  deviceName: null,
  reason: "Getiri hesabı için gelir verisi gerekiyor.",
  requesterName: "Büyüme analisti",
  existingSourceState: null,
};

describe("connection request card (§10.5)", () => {
  it("writes the device flow and the key flow, with the agent's reason or the default", () => {
    const device = connectionRequestCardTexts({
      service: "apple_ads",
      productName: "Örnek uygulama A",
      flow: "device_setup",
      deviceName: "Örnek Mac",
      reason: null,
      requesterName: "Örnek uygulama A cihaz ajanı",
      existingSourceState: "not_connected",
    });
    expect(device.card.question).toBe("Örnek uygulama A için Apple Ads okuma bağlantısı kurulsun mu?");
    expect(device.card.what).toBe("Uygulamanın kendi cihazında yalnız okuyan bir Apple Ads bağlantısı kurulur. Anahtar cihazda kalır.");
    expect(device.card.why).toBe("Bu veri bugün Finans'a gelmiyor.");
    expect(device.card.ifYes).toBe("Cihazda kurulum akışı açılır; adımlardan biri sende: sağlayıcıda API kullanıcısını açmak.");
    expect(device.card.ifNo).toBe("Bu veri gelmez; ilgili rakamlar elle girilir ya da boş kalır.");
    expect([device.acceptLabel, device.rejectLabel]).toEqual(["Kurulumu başlat", "Şimdi değil"]);
    expect(device.taskTitle).toBe("Bağlantı isteği: Apple Ads · Örnek uygulama A");
    expect(device.card.technicalDetails).toContain("Yetki: Apple Ads API kullanıcısı (okuma; yazma yetkisi de olabilir, Finans yalnız okur)");
    expect(device.card.technicalDetails).toContain("Cihaz: Örnek Mac");
    expect(device.card.technicalDetails).toContain("Mevcut kaynak: Bağlı değil");

    const key = connectionRequestCardTexts({
      service: "adapty",
      productName: "Örnek uygulama B",
      flow: "key_entry",
      deviceName: null,
      reason: "Getiri hesabı için gelir verisi gerekiyor.",
      requesterName: "Büyüme analisti",
      existingSourceState: null,
    });
    expect(key.card.question).toBe("Örnek uygulama B için Adapty okuma bağlantısı kurulsun mu?");
    expect(key.card.what).toBe("Paperclip'in her sabah çektiği bir Adapty bağlantısı kurulur. Anahtar kasada durur; hiçbir ajan görmez.");
    expect(key.card.why).toBe("Getiri hesabı için gelir verisi gerekiyor.");
    expect(key.card.ifYes).toBe("Anahtar girişi akışı açılır; anahtarı yalnız sen yazarsın.");
    expect(key.card.technicalDetails).toContain("Akış: Anahtar girişi");
    expect(key.card.technicalDetails).toContain("Mevcut kaynak: yok");
    expect(connectionPermissionText("adapty")).toBe("uygulamaya özel, yalnız Finans'ın kullandığı ayrı anahtar");
    for (const texts of [device, key]) {
      fitsLimits(texts);
      expect(lint(texts, "access_security")).toEqual([]);
    }
    // An agent's card names no guide and says nothing about people: its texts are unchanged by people's requests.
    expect(key.card.technicalDetails).toContain("İsteyen: Büyüme analisti · ajanlar anahtar isteyemez, yalnız bağlantı ister");
    expect(key.card.technicalDetails).not.toContain("Nasıl bağlanır");
    expect(connectionRequestCardTexts({ ...KEY_REQUEST, requester: "agent" })).toEqual(connectionRequestCardTexts(KEY_REQUEST));
  });

  // Fork (finance, owner request 2026-11-30): a marketing decider (a person) asks the owners too.
  it("names the person, the service and the product, says the connection is optional and points to the guide", () => {
    const person = connectionRequestCardTexts({ ...KEY_REQUEST, reason: null, requesterName: "Örnek Karar Veren", requester: "person" });
    expect(person.card.question).toBe("Örnek uygulama B için Adapty okuma bağlantısı kurulsun mu?");
    expect(person.card.what).toBe("Paperclip'in her sabah çektiği bir Adapty bağlantısı kurulur. Anahtar kasada durur; hiçbir ajan görmez.");
    expect(person.card.why).toBe("Örnek Karar Veren bu verinin Finans'a gelmesini istiyor. Bağlamak isteğe bağlı; bağlanmazsa Finans olduğu gibi çalışır.");
    // An approval creates product B's Adapty source, so the key flow opens.
    expect(person.card.ifYes).toBe("Anahtar girişi akışı açılır; anahtarı yalnız sen yazarsın.");
    expect(person.taskTitle).toBe("Bağlantı isteği: Adapty · Örnek uygulama B");
    expect(person.card.technicalDetails).toContain("Ürün: Örnek uygulama B");
    expect(person.card.technicalDetails).toContain("İsteyen: Örnek Karar Veren · pazarlama kararlarını veren kişi; anahtar istemez, yalnız bağlantı ister");
    expect(person.card.technicalDetails).toContain('Nasıl bağlanır: Finans › Kaynaklar › Kaynak ekle › Adapty › "Nasıl bağlanır?"');
    expect(person.card.technicalDetails).toContain("Bağlamak isteğe bağlı; bağlanmazsa Finans ve projeler olduğu gibi çalışır.");
    expect([person.acceptLabel, person.rejectLabel]).toEqual(["Kurulumu başlat", "Şimdi değil"]);

    // No product: the owner picks it in "Kaynak ekle"; the person's own note (numbers allowed) is the why.
    const companyInput = {
      service: "appsflyer",
      productName: null,
      flow: "key_entry" as const,
      deviceName: null,
      reason: "Kampanyaların kurulum sayılarını 2 uygulama için görmek istiyoruz.",
      requesterName: "Örnek Karar Veren",
      existingSourceState: null,
      requester: "person" as const,
    };
    const company = connectionRequestCardTexts(companyInput);
    expect(company.card.question).toBe("AppsFlyer okuma bağlantısı kurulsun mu?");
    expect(company.card.why).toBe("Kampanyaların kurulum sayılarını 2 uygulama için görmek istiyoruz.");
    expect(company.card.ifYes).toBe("Kaynaklar'da Kaynak ekle ile ürünü seçip AppsFlyer kaynağını eklersin; anahtarı yalnız sen yazarsın.");
    expect(company.taskTitle).toBe("Bağlantı isteği: AppsFlyer");
    expect(company.card.technicalDetails).toContain("Ürün: seçilmedi; sahip Kaynak ekle'de seçer");
    // AppsFlyer with a product but no source: its app id is typed only in "Kaynak ekle", so no flow opens on approval.
    const appsflyer = connectionRequestCardTexts({ ...companyInput, productName: "Örnek uygulama A", reason: null });
    expect(appsflyer.card.ifYes).toBe(company.card.ifYes);
    expect(connectionRequestCardTexts({ ...companyInput, productName: "Örnek uygulama A", existingSourceState: "not_connected" }).card.ifYes)
      .toBe("Anahtar girişi akışı açılır; anahtarı yalnız sen yazarsın.");

    // Apple Ads without a product: the device flow starts from "Kaynak ekle".
    const apple = connectionRequestCardTexts({ ...companyInput, service: "apple_ads", flow: "device_setup" as const, reason: null });
    expect(apple.card.what).toBe("Uygulamanın kendi cihazında yalnız okuyan bir Apple Ads bağlantısı kurulur. Anahtar cihazda kalır.");
    expect(apple.card.ifYes).toBe(
      "Kaynaklar'da Kaynak ekle ile ürünü seçip cihazda kurulumu başlatırsın; adımlardan biri sende: sağlayıcıda API kullanıcısını açmak.",
    );
    expect(apple.card.technicalDetails).toContain("Cihaz: henüz seçilmedi");
    for (const texts of [person, company, appsflyer, apple]) {
      fitsLimits(texts);
      expect(lint(texts, "access_security")).toEqual([]);
    }
    // A long product name is cut in the question; a long note in the why.
    const long = connectionRequestCardTexts({ ...KEY_REQUEST, productName: "Ö".repeat(150), reason: "N".repeat(400), requester: "person" });
    fitsLimits(long);
    expect(lint(long, "access_security")).toEqual([]);
  });
});


describe("campaign budget request card (§10.2, phase-2 integration)", () => {
  const base: CampaignBudgetRequestCardInput = {
    campaignTitle: "Örnek kampanya",
    productName: "Örnek uygulama A",
    currentPlanCents: usd(600),
    requestedCents: usd(900),
    reason: "Yılbaşı videoları için ek hazırlık.",
    startDay: "2026-11-20",
    endDay: null,
    asOfDay: "2026-11-27",
    manualCents: usd(70),
    agentCents: usd(340),
    adCents: usd(150),
    budgetUsePercent: "68",
    revenueCents: usd(3260),
    ratio: "5.8214",
    paybackDay: 1,
    verdict: "early",
    targetRatio: "3.0000",
    expected: { newSubscribersPerMonth: 40 },
    requesterName: "Karar veren",
    draftedByAgentName: "Büyüme analisti",
  };

  it("asks for the whole campaign's budget, names the product but never the campaign in the task title, and lints clean", () => {
    const texts = campaignBudgetRequestCardTexts(base);
    expect(texts.card).toMatchObject({
      question: `Örnek kampanya kampanya bütçesi 600${NBSP}$'dan 900${NBSP}$'a çıksın mı?`,
      what: `Kampanyanın toplam bütçesi 900${NBSP}$ olur.`,
      why: "Yılbaşı videoları için ek hazırlık.",
      ifYes: `Kampanya bütçesi 900${NBSP}$ olur; elle girilen giderler ve ajan maliyeti bu bütçeye sayılır, reklam harcaması alanının bütçesinde kalır.`,
      ifNo: `Kampanya bütçesi 600${NBSP}$ kalır.`,
    });
    expect(texts.taskTitle).toBe("Kampanya bütçesi isteği: Örnek uygulama A");
    expect(texts.taskTitle).not.toContain("Örnek kampanya");
    expect(texts.title).toBe("Kampanya bütçesi isteği: Örnek kampanya");
    expect([texts.acceptLabel, texts.rejectLabel]).toEqual(["Onayla", "Reddet"]);
    const details = String(texts.card.technicalDetails);
    for (const line of [
      "Tarihler: 20 Kasım – bitiş yok",
      `Fark: +300${NBSP}$`,
      `bütçeye sayılan: elle girilen 70${NBSP}$, ajan maliyeti 340${NBSP}$ (bütçenin %68)`,
      `Bağlı reklam kampanyalarının harcaması: 150${NBSP}$`,
      `Ekranların geliri: 3.260${NBSP}$; harcanan her 1 $ için 5,82${NBSP}$`,
      "Geri ödeme: 1. gün",
      `Hüküm: Erken; kampanyanın hedefi 3,00${NBSP}$`,
      "Beklenen sonuç: ayda 40 yeni ücretli abone",
      "İsteyen: Karar veren · ajan taslağından: Büyüme analisti",
    ]) {
      expect(details, line).toContain(line);
    }
    fitsLimits(texts);
    expect(lint(texts, "budget")).toEqual([]);
  });

  it("words a decrease, a first budget and a campaign without a product", () => {
    expect(campaignBudgetRequestCardTexts({ ...base, requestedCents: usd(400) }).card.question)
      .toBe(`Örnek kampanya kampanya bütçesi 600${NBSP}$'dan 400${NBSP}$'a insin mi?`);
    const first = campaignBudgetRequestCardTexts({ ...base, currentPlanCents: null, productName: null, budgetUsePercent: null, ratio: null });
    expect(first.card.question).toBe(`Örnek kampanya kampanyası için bütçe 900${NBSP}$ olsun mu?`);
    expect(first.card.ifNo).toBe("Kampanyanın onaylı bütçesi olmaz.");
    expect(first.taskTitle).toBe("Kampanya bütçesi isteği");
    expect(String(first.card.technicalDetails)).toContain("Mevcut bütçe: yok");
    expect(String(first.card.technicalDetails)).not.toContain("bütçenin %");
    const long = campaignBudgetRequestCardTexts({ ...base, campaignTitle: "Çok uzun bir kampanya adı ".repeat(8) });
    fitsLimits(long);
    expect(long.card.question).toMatch(/…/);
    expect(long.card.question).toContain(`600${NBSP}$'dan 900${NBSP}$'a çıksın mı?`);
  });
});

describe("card text helpers", () => {
  it("cleans names and cuts texts and names without splitting a character", () => {
    expect(cleanCardName("  Örnek \t uygulama?\nA  ")).toBe("Örnek uygulama A");
    expect(cleanCardName("ABC-123 alanı")).toBe("ABC‑123 alanı");
    expect(cleanCardName("")).toBe("—");
    expect(cutText("abcdef", 6)).toBe("abcdef");
    expect(cutText("abcdefgh", 6)).toBe("abcde…");
    expect(cutText("ab😀😀😀", 5)).toBe("ab😀…");
    expect(fitName((name) => `${name} 4.500 $`, "Uzun ad", 10)).toBe("U… 4.500 $");
    expect(fitName((name) => `${name} 4.500 $`, "Uzun ad", 8)).toBe("… 4.500 $");
    expect(fitName((name) => `${name} ok`, "kısa", 10)).toBe("kısa ok");
  });
});
