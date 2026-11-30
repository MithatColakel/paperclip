import { describe, expect, it } from "vitest";
import { BUSINESS_CREATABLE_SOURCE_SERVICES, BUSINESS_SOURCE_SERVICES } from "@paperclipai/shared";
import { FORK_NAMESPACE, i18n } from "../../../i18n";
import {
  CONNECTION_GUIDES,
  connectionGuide,
  guideKeys,
  guideLineText,
  guideServiceName,
  marketingGuideServices,
  type ConnectionGuide,
} from "./connection-guides";

/**
 * Fork (finance, owner request 2026-11-30): the connection guides (doc §7.7) are data: one per service that needs a key
 * or a device, every line an existing i18n key in Turkish and English, the provider steps the connection flows' own
 * texts, the Paperclip steps naming the real buttons, and a service without a guide shows none.
 */

const tr = i18n.getFixedT("tr", FORK_NAMESPACE) as unknown as (key: string, options?: Record<string, unknown>) => string;
const en = i18n.getFixedT("en", FORK_NAMESPACE) as unknown as (key: string, options?: Record<string, unknown>) => string;
const guide = (service: string) => connectionGuide(service) as ConnectionGuide;
const linesTr = (lines: ConnectionGuide["paperclip"], service: string) => lines.map((line) => guideLineText(line, tr, guideServiceName(service)));

describe("connection guides", () => {
  it("has one guide per creatable service that needs a key or a device, and none for the others", () => {
    expect(CONNECTION_GUIDES.map((entry) => entry.service)).toEqual(["adapty", "apple_ads", "appsflyer"]);
    for (const entry of CONNECTION_GUIDES) {
      expect(Object.keys(BUSINESS_SOURCE_SERVICES)).toContain(entry.service);
      expect(BUSINESS_CREATABLE_SOURCE_SERVICES as readonly string[]).toContain(entry.service);
    }
    for (const service of ["manual_expenses", "manual_income", "paperclip_costs", "meta_ads", "nope", "", null, undefined]) {
      expect(connectionGuide(service)).toBeNull();
    }
    expect(marketingGuideServices()).toEqual(["adapty", "apple_ads", "appsflyer"]);
  });

  it("reads every line and every button it names from existing Turkish and English texts", () => {
    for (const entry of CONNECTION_GUIDES) {
      for (const key of guideKeys(entry)) {
        for (const lng of ["tr", "en"]) expect(i18n.exists(key, { ns: FORK_NAMESPACE, lng }), `${entry.service} ${lng}: ${key}`).toBe(true);
      }
      for (const line of [entry.how, entry.brings, entry.who, ...entry.provider, ...entry.paperclip, ...entry.safety]) {
        for (const t of [tr, en]) expect(guideLineText(line, t, guideServiceName(entry.service))).not.toMatch(/{{|}}/);
      }
    }
  });

  it("reuses the connection flows' own provider steps, so the guide and the flow never disagree", () => {
    expect(guide("adapty").provider.map((line) => line.key)).toEqual(["finance.key.s1.a1Generic", "finance.key.s1.a2", "finance.key.s1.a3"]);
    expect(guide("apple_ads").provider.map((line) => line.key)).toEqual(expect.arrayContaining([
      "finance.device.provider_user.i2",
      "finance.device.provider_user.i3",
      "finance.device.provider_user.i4",
    ]));
    expect(guide("appsflyer").provider.map((line) => line.key)).toEqual(expect.arrayContaining([
      "financeAttribution.key.s1.a2",
      "financeAttribution.key.s1.a3",
      "financeAttribution.key.s1.a4",
    ]));
    expect(guideLineText(guide("adapty").provider[0]!, tr, "Adapty")).toBe("Adapty panelinde uygulamanın ayarlarını (App settings) aç ve API keys bölümüne geç.");
    expect(guideLineText(guide("apple_ads").provider[2]!, tr, "Apple Ads")).toContain("Hesap Ayarları › Kullanıcı Yönetimi");
    expect(guideLineText(guide("appsflyer").who, tr, "AppsFlyer")).toContain("yönetici (admin)");
  });

  it("walks Finans › Kaynaklar › Kaynak ekle to Dene, or to the device check, with the screens' own labels", () => {
    const adapty = linesTr(guide("adapty").paperclip, "adapty");
    expect(adapty[0]).toBe('Finans › Kaynaklar sayfasında "Kaynak ekle" düğmesine bas.');
    expect(adapty[1]).toBe("Kaynak olarak Adapty, ürün olarak uygulamayı seç.");
    expect(adapty).toContain('"Ekle ve bağla" düğmesine bas; bağlantı ekranı açılır.');
    expect(adapty.some((line) => line.startsWith('"Dene" düğmesine bas'))).toBe(true);
    const appsflyer = linesTr(guide("appsflyer").paperclip, "appsflyer");
    expect(appsflyer[2]).toContain('"AppsFlyer uygulama kimliği" alanına');
    expect(appsflyer.at(-1)).toContain("Kasada kayıtlı değeri kullan");
    const apple = linesTr(guide("apple_ads").paperclip, "apple_ads");
    expect(apple).toContain('"Cihazı seç" adımında uygulamanın kendi Mac\'ine sabitlenmiş ajanı seç ve "Bu cihazda başlat" düğmesine bas.');
    expect(apple.at(-1)).toBe("\"Kontrol et\" geçince kaynak bağlanır; Mac rakamları her sabah 05:00 UTC'de gönderir.");
    // English names the English buttons.
    expect(guideLineText(guide("adapty").paperclip[0]!, en, "Adapty")).toBe('On Finance › Sources press "Add a source".');
  });

  it("says where the key stays and that it never goes to a chat or an agent, for every service", () => {
    for (const entry of CONNECTION_GUIDES) {
      const keys = entry.safety.map((line) => line.key);
      expect(keys, entry.service).toEqual(expect.arrayContaining(["financeGuides.safety.noChat", "financeGuides.safety.noAgent"]));
      expect(keys.includes("financeGuides.safety.vault") || keys.includes("financeGuides.safety.device"), entry.service).toBe(true);
    }
    expect(tr("financeGuides.optional")).toContain("Bağlamak isteğe bağlı");
  });

  it("takes a later service's guide as data only", () => {
    const later: ConnectionGuide = {
      service: "admob",
      marketing: false,
      how: { key: "financeGuides.how" },
      brings: { key: "financeGuides.optional" },
      who: { key: "financeGuides.optional" },
      provider: [],
      paperclip: [],
      safety: [],
    };
    const guides = [...CONNECTION_GUIDES, later];
    expect(connectionGuide("admob", guides)).toBe(later);
    expect(marketingGuideServices(guides)).toEqual(["adapty", "apple_ads", "appsflyer"]);
    expect(guideServiceName("admob")).toBe("admob");
  });
});
