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
    expect(CONNECTION_GUIDES.map((entry) => entry.service)).toEqual(["adapty", "apple_ads", "appsflyer", "admob", "digitalocean"]);
    for (const entry of CONNECTION_GUIDES) {
      expect(Object.keys(BUSINESS_SOURCE_SERVICES)).toContain(entry.service);
      expect(BUSINESS_CREATABLE_SOURCE_SERVICES as readonly string[]).toContain(entry.service);
    }
    // Every service "Kaynak ekle" offers explains itself.
    for (const service of BUSINESS_CREATABLE_SOURCE_SERVICES) expect(connectionGuide(service), service).not.toBeNull();
    for (const service of ["manual_expenses", "manual_income", "paperclip_costs", "meta_ads", "nope", "", null, undefined]) {
      expect(connectionGuide(service)).toBeNull();
    }
    // AdMob is company income and DigitalOcean a server cost: neither is offered in the marketing room.
    expect(marketingGuideServices()).toEqual(["adapty", "apple_ads", "appsflyer"]);
    expect(guide("admob").marketing).toBe(false);
    expect(guide("digitalocean").marketing).toBe(false);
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
    // Fork (finance) AdMob/DigitalOcean: their provider steps are their key flows' step-1 lines.
    expect(guide("admob").provider.map((line) => line.key)).toEqual(
      ["a1", "a2", "a3", "a4", "a5"].map((step) => `financeAdmob.key.s1.${step}`),
    );
    expect(guide("digitalocean").provider.map((line) => line.key)).toEqual(
      ["a2", "a3", "a4"].map((step) => `financeDigitalocean.key.s1.${step}`),
    );
    expect(guide("digitalocean").who.key).toBe("financeDigitalocean.key.s1.a1");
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

  // Fork (finance) AdMob/DigitalOcean (doc §8.10, §8.11).
  it("walks AdMob from its app id to Google's sign-in, Dene and the history fill", () => {
    const admob = linesTr(guide("admob").paperclip, "admob");
    expect(admob[0]).toBe('Finans › Kaynaklar sayfasında "Kaynak ekle" düğmesine bas.');
    expect(admob[1]).toBe("Kaynak olarak AdMob, ürün olarak uygulamayı seç.");
    expect(admob[2]).toContain('"AdMob uygulama kimliği" alanına');
    expect(admob[3]).toBe('"Ekle ve bağla" düğmesine bas; bağlantı ekranı açılır.');
    expect(admob[4]).toBe(
      "\"Client ID\" ve \"Client secret\" alanlarını doldur, \"Google'a bağlan\" düğmesine bas ve Google'da AdMob hesabının girişiyle izin ver; Google seni bu ekrana geri getirir.",
    );
    expect(admob[5]?.startsWith('"Dene" düğmesine bas')).toBe(true);
    expect(admob[6]).toContain('"Bağla ve doldurmaya başla"');
    expect(admob.at(-1)).toContain("Kasada kayıtlı değeri kullan");
    const provider = linesTr(guide("admob").provider, "admob");
    expect(provider.join(" ")).toContain("AdMob API");
    expect(provider[2]).toContain('"In production"');
    expect(provider[2]).toContain("7 gün");
    expect(provider[3]).toContain("Web application");
    expect(guideLineText(guide("admob").who, tr, "AdMob")).toContain("AdMob hesabının Google girişi kimdeyse");
    expect(guideLineText(guide("admob").paperclip[4]!, en, "AdMob")).toContain('press "Connect with Google"');
  });

  it("walks DigitalOcean from the project names to the token and its expiry, Dene and the projects", () => {
    const steps = linesTr(guide("digitalocean").paperclip, "digitalocean");
    expect(steps[1]).toBe('Kaynak olarak DigitalOcean seç. Ürün isteğe bağlı: sunucular şirketin ortak gideriyse "Ortak" kalsın.');
    expect(steps[2]).toContain('"DigitalOcean proje adları" alanına');
    expect(steps[4]).toBe(
      'Anahtarı "Yeni anahtar yaz" alanına yapıştır, "Bitiş tarihi" alanına anahtarın bitiş tarihini yaz ve "Kaydet ve devam et" düğmesine bas.',
    );
    expect(steps).toContain("Dene'nin sonucunda seçilen projelerin faturada göründüğünü kontrol et; görünmeyen bir ad varsa adı düzeltip yeniden dene.");
    expect(steps.at(-1)).toContain('"Bağla ve doldurmaya başla"');
    expect(guideLineText(guide("digitalocean").who, tr, "DigitalOcean")).toContain("Owner ya da Biller");
    const provider = linesTr(guide("digitalocean").provider, "digitalocean").join(" ");
    expect(provider).toContain("Custom Scopes");
    expect(provider).toContain("billing:read");
    expect(provider).toContain("Expiration");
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
      service: "meta_ads",
      marketing: false,
      how: { key: "financeGuides.how" },
      brings: { key: "financeGuides.optional" },
      who: { key: "financeGuides.optional" },
      provider: [],
      paperclip: [],
      safety: [],
    };
    const guides = [...CONNECTION_GUIDES, later];
    expect(connectionGuide("meta_ads", guides)).toBe(later);
    expect(connectionGuide("meta_ads")).toBeNull();
    expect(marketingGuideServices(guides)).toEqual(["adapty", "apple_ads", "appsflyer"]);
    expect(guideServiceName("admob")).toBe("AdMob");
    expect(guideServiceName("ornek_servis")).toBe("ornek_servis");
  });
});
