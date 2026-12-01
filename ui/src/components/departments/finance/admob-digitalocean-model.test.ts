import { describe, expect, it } from "vitest";
import {
  BUSINESS_GOOGLE_OAUTH_RESULTS,
  BUSINESS_SOURCE_SERVICE_KEYS,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { FORK_NAMESPACE, i18n } from "../../../i18n";
import {
  admobCredentialsLookValid,
  admobCredentialsRefused,
  appIdFieldTexts,
  digitaloceanCardLines,
  googleOauthResultParam,
  isGoogleAuthorizationUrl,
  isGoogleClientId,
  manualOverlapDetails,
  overlapCategoryLabel,
  parseProjectNames,
  replacedKeyLabel,
  replacedKeyOptions,
  reportZoneLabel,
  sameProjectNames,
  serviceReportZone,
} from "./admob-digitalocean-model";
import { buildFinanceFormat } from "./finance-format";
import { sourceCodeText } from "./finance-errors";
import { keyFlowProfile } from "./key-flow-profiles";
import { sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance) AdMob/DigitalOcean (doc §8.10, §8.11): the screens' pure rules: the report zones, the app id field, the
 * project names typed one per line, the replaced recurring invoice, the DigitalOcean card's months, Google's sign-in
 * (the callback's result, the sign-in address, the pasted credentials) and the manual rows of `manual_overlap`. All
 * names and figures are made up.
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;
const tr = i18n.getFixedT("tr", FORK_NAMESPACE) as unknown as Translate;
const en = i18n.getFixedT("en", FORK_NAMESPACE) as unknown as Translate;
const fmtTr = buildFinanceFormat("tr", tr);
const fmtEn = buildFinanceFormat("en", en);

const DO_VIEW: NonNullable<BusinessSourceView["digitalocean"]> = {
  projectNames: ["Örnek proje A", "Örnek proje B"],
  replacesRecurringKey: "servers:digitalocean",
  estimateAvailable: true,
  invoicedMonth: "2026-11",
  currentMonth: { month: "2026-12", usdCents: "1240.0000000" },
  previousMonth: { month: "2026-11", usdCents: "3980.0000000" },
};

function refusal(status: number, code: string, details?: unknown) {
  return new ApiError("Refused", status, { error: "Refused", code, ...(details === undefined ? {} : { details }) });
}

describe("report zones", () => {
  it("names AdMob's Los Angeles days and the UTC days of AppsFlyer and DigitalOcean, from the shared map", () => {
    expect(reportZoneLabel("America/Los_Angeles")).toBe("Los Angeles");
    expect(reportZoneLabel("UTC")).toBe("UTC");
    expect(serviceReportZone("admob")).toBe("Los Angeles");
    expect(serviceReportZone("appsflyer")).toBe("UTC");
    expect(serviceReportZone("digitalocean")).toBe("UTC");
    expect(serviceReportZone("adapty")).toBeNull();
  });
});

describe("the app id field", () => {
  it("takes AdMob's own texts and length, and keeps AppsFlyer's", () => {
    expect(appIdFieldTexts("admob")).toMatchObject({ label: "financeAdmob.add.appId", taken: "financeAdmob.add.appIdTaken", maxLength: 52 });
    expect(appIdFieldTexts("appsflyer")).toMatchObject({ label: "financeAttribution.add.appId", taken: null, maxLength: 32 });
    expect(tr(appIdFieldTexts("admob").taken!)).toBe("Bu AdMob uygulaması bu şirkette başka bir kaynakta kullanılıyor.");
  });
});

describe("DigitalOcean project names", () => {
  it("reads one name per line as the server cleans them, blank lines skipped and repeats counted once", () => {
    expect(parseProjectNames(" Örnek proje A \n\nÖrnek proje B\r\nÖrnek proje A\n")).toEqual({ ok: true, names: ["Örnek proje A", "Örnek proje B"] });
    // Case is kept: DigitalOcean's spelling decides.
    expect(parseProjectNames("örnek proje a")).toEqual({ ok: true, names: ["örnek proje a"] });
  });

  it("refuses an empty list, more than ten names, a name over 175 characters and an invisible character", () => {
    expect(parseProjectNames(" \n \n")).toEqual({ ok: false, problem: "empty" });
    expect(parseProjectNames(Array.from({ length: 11 }, (_, index) => `Örnek ${index}`).join("\n"))).toEqual({ ok: false, problem: "tooMany" });
    expect(parseProjectNames(Array.from({ length: 10 }, (_, index) => `Örnek ${index}`).join("\n")).ok).toBe(true);
    expect(parseProjectNames("a".repeat(176))).toEqual({ ok: false, problem: "tooLong" });
    expect(parseProjectNames("a".repeat(175)).ok).toBe(true);
    expect(parseProjectNames("Örnek\tproje")).toEqual({ ok: false, problem: "invalid" });
    expect(tr("financeDigitalocean.add.problems.tooMany", { max: 10 })).toBe("En çok 10 proje adı yazılır.");
  });

  it("compares the sets of names, whatever their order", () => {
    expect(sameProjectNames(["A", "B"], ["B", "A"])).toBe(true);
    expect(sameProjectNames(["A"], ["A", "B"])).toBe(false);
    expect(sameProjectNames(["A", "B"], ["A", "C"])).toBe(false);
  });
});

describe("the replaced recurring invoice", () => {
  const manual = sourceView(
    { id: "manual-expenses", name: "Elle girilen giderler", service: "manual_expenses", mode: "manual" },
    {
      reminders: [
        { recurringKey: "servers:ornek-bulut", vendor: "Örnek Bulut", category: "servers", lastEnteredDay: "2026-10-01" },
        { recurringKey: "tools:ornek-arac", vendor: "Örnek Araç", category: "tools", lastEnteredDay: "2026-10-01" },
        { recurringKey: "servers:digitalocean", vendor: "DigitalOcean", category: "servers", lastEnteredDay: "2026-10-01" },
      ],
    },
  );

  it("offers the default key, the reminders' server keys and the current key, with the reminders' vendors", () => {
    expect(replacedKeyOptions([])).toEqual([{ key: "servers:digitalocean", vendor: null }]);
    expect(replacedKeyOptions([manual], "servers:eski-sunucu")).toEqual([
      { key: "servers:digitalocean", vendor: "DigitalOcean" },
      { key: "servers:ornek-bulut", vendor: "Örnek Bulut" },
      { key: "servers:eski-sunucu", vendor: null },
    ]);
  });

  it("names a key by its category and vendor, else by the key's vendor part", () => {
    const options = replacedKeyOptions([manual]);
    expect(replacedKeyLabel("servers:ornek-bulut", options, tr)).toBe("Sunucular · Örnek Bulut");
    expect(replacedKeyLabel("servers:digitalocean", replacedKeyOptions([]), tr)).toBe("Sunucular · digitalocean");
    expect(replacedKeyLabel("servers:digitalocean", replacedKeyOptions([]), en)).toBe("Servers · digitalocean");
  });
});

describe("the DigitalOcean card", () => {
  // Amounts carry a no-break space before the sign ("12,40 $"); read as a plain space here.
  const plain = (text: string) => text.replace(/\u00a0/g, " ");
  const texts = (view: typeof DO_VIEW, replaced: string | null = "Sunucular · digitalocean") =>
    digitaloceanCardLines(view, replaced, tr, fmtTr).map((line) => plain(line.text));

  it("names the projects, the invoice it replaces, its UTC months, this month's estimate and last month's invoice", () => {
    expect(texts(DO_VIEW)).toEqual([
      "DigitalOcean projeleri: Örnek proje A, Örnek proje B",
      "Yerini aldığı fatura: Sunucular · digitalocean",
      "Ay sınırı: UTC",
      "Aralık 2026 (tahmin): 12,40 $",
      "Kasım 2026 (fatura): 39,80 $",
    ]);
    expect(digitaloceanCardLines(DO_VIEW, null, en, fmtEn).map((line) => plain(line.text))).toEqual([
      "DigitalOcean projects: Örnek proje A, Örnek proje B",
      "Invoice it replaces: none",
      "Month boundary: UTC",
      "December 2026 (estimate): $12.40",
      "November 2026 (invoice): $39.80",
    ]);
  });

  it("says this month's amount comes only with the invoice without a preview or a row, and an awaited invoice", () => {
    const noPreview = { ...DO_VIEW, estimateAvailable: false, invoicedMonth: "2026-10" };
    expect(texts(noPreview)).toEqual([
      "DigitalOcean projeleri: Örnek proje A, Örnek proje B",
      "Yerini aldığı fatura: Sunucular · digitalocean",
      "Ay sınırı: UTC",
      "Aralık 2026: bu ayın tutarı yalnız faturayla gelir.",
      "Kasım 2026 (tahmin; fatura bekleniyor): 39,80 $",
      "Son fatura: Ekim 2026",
    ]);
    const empty = {
      ...DO_VIEW,
      estimateAvailable: null,
      invoicedMonth: null,
      currentMonth: { month: "2026-12", usdCents: null },
      previousMonth: { month: "2026-11", usdCents: null },
    };
    expect(texts(empty, null).slice(3)).toEqual(["Aralık 2026: bu ayın tutarı yalnız faturayla gelir.", "Kasım 2026: henüz kayıt yok"]);
  });
});

describe("Google's sign-in", () => {
  it("reads only the results the callback sends", () => {
    for (const result of BUSINESS_GOOGLE_OAUTH_RESULTS) expect(googleOauthResultParam(result)).toBe(result);
    for (const value of ["", "ok", "CONNECTED", null, undefined]) expect(googleOauthResultParam(value)).toBeNull();
  });

  it("has a Turkish and an English text for every result", () => {
    for (const lng of ["tr", "en"]) {
      const missing = BUSINESS_GOOGLE_OAUTH_RESULTS.filter((result) => typeof i18n.getResource(lng, "fork", `financeAdmob.google.${result}`) !== "string");
      expect(missing, lng).toEqual([]);
    }
  });

  it("opens Google's own https sign-in page only", () => {
    expect(isGoogleAuthorizationUrl("https://accounts.google.com/o/oauth2/v2/auth?client_id=ornek&state=ornek")).toBe(true);
    expect(isGoogleAuthorizationUrl("http://accounts.google.com/o/oauth2/v2/auth")).toBe(false);
    expect(isGoogleAuthorizationUrl("https://accounts.google.com.example.test/o/oauth2/v2/auth")).toBe(false);
    expect(isGoogleAuthorizationUrl("https://example.test/?next=https://accounts.google.com")).toBe(false);
    expect(isGoogleAuthorizationUrl("javascript:alert(1)")).toBe(false);
    expect(isGoogleAuthorizationUrl("not a url")).toBe(false);
  });

  it("checks a client id's form and the pasted credentials' shape, without keeping either", () => {
    expect(isGoogleClientId("123-ornek.apps.googleusercontent.com")).toBe(true);
    expect(isGoogleClientId("123-ornek")).toBe(false);
    const good = JSON.stringify({ v: 1, clientId: "123-ornek.apps.googleusercontent.com", clientSecret: "ornek-gizli", refreshToken: "ornek-yenileme" });
    expect(admobCredentialsLookValid(good)).toBe(true);
    expect(admobCredentialsLookValid(JSON.stringify({ v: 2, clientId: "123-ornek.apps.googleusercontent.com", clientSecret: "x", refreshToken: "y" }))).toBe(false);
    expect(admobCredentialsLookValid(JSON.stringify({ v: 1, clientId: "123-ornek.apps.googleusercontent.com", clientSecret: "x" }))).toBe(false);
    expect(admobCredentialsLookValid(JSON.stringify({ v: 1, clientId: "ornek", clientSecret: "x", refreshToken: "y" }))).toBe(false);
    expect(admobCredentialsLookValid("{not json")).toBe(false);
    expect(admobCredentialsLookValid("[1]")).toBe(false);
    expect(admobCredentialsRefused(refusal(400, "invalid_body", { field: "credentials", reason: "admob_credentials" }))).toBe(true);
    expect(admobCredentialsRefused(refusal(400, "invalid_body", { field: "expiresAt" }))).toBe(false);
  });
});

describe("activation over manual rows", () => {
  const entry = { entryId: "entry-1", day: "2026-11-03", category: "in_app_ads", projectId: "project-a", vendor: "Örnek ağ", usdCents: "4210.0000000" };

  it("reads the rows of a 409 manual_overlap, and nothing from another refusal", () => {
    expect(manualOverlapDetails(refusal(409, "manual_overlap", { sourceId: "admob-a", from: "2026-06-01", total: 3, entries: [entry] }))).toEqual({
      sourceId: "admob-a",
      from: "2026-06-01",
      total: 3,
      entries: [entry],
    });
    // A total below the rows listed reads as the rows themselves.
    expect(manualOverlapDetails(refusal(409, "manual_overlap", { sourceId: "admob-a", from: "2026-06-01", total: 0, entries: [entry] }))?.total).toBe(1);
    expect(manualOverlapDetails(refusal(409, "manual_overlap", { entries: [] }))).toBeNull();
    expect(manualOverlapDetails(refusal(409, "manual_overlap", { entries: [{ ...entry, entryId: 7 }] }))).toBeNull();
    expect(manualOverlapDetails(refusal(409, "manual_overlap"))).toBeNull();
    expect(manualOverlapDetails(refusal(409, "source_not_tested", { entries: [entry] }))).toBeNull();
    expect(manualOverlapDetails(new Error("network"))).toBeNull();
  });

  it("names a row's line in the UI language, or the server's word for an unknown one", () => {
    expect(overlapCategoryLabel("in_app_ads", tr)).toBe("Uygulama içi reklam geliri");
    expect(overlapCategoryLabel("servers", en)).toBe("Servers");
    expect(overlapCategoryLabel("ornek_kalem", tr)).toBe("ornek_kalem");
  });

  it("voids with a fixed reason that carries no figure", () => {
    for (const t of [tr, en]) {
      for (const service of ["AdMob", "DigitalOcean"]) expect(t("finance.key.overlap.reason", { service })).not.toMatch(/\d/);
    }
    expect(tr("finance.key.overlap.reason", { service: "AdMob" })).toBe("Yerini AdMob kaynağı aldı");
  });
});

describe("service wording of source codes", () => {
  it("asks an AdMob source to connect with Google again, and words DigitalOcean's broad token", () => {
    expect(sourceCodeText("auth_rejected", null, tr, "admob")).toContain("Google'a yeniden bağlan.");
    expect(sourceCodeText("auth_rejected", null, tr, "adapty")).toBe("Sağlayıcı anahtarı reddetti. Anahtarı kontrol edip yeniden gir.");
    expect(sourceCodeText("app_not_found", null, tr, "admob")).toContain("son 90 günde");
    expect(sourceCodeText("app_not_found", null, tr, "appsflyer")).toContain("AppsFlyer");
    expect(sourceCodeText("scope_too_broad", null, tr, "digitalocean")).toContain("billing:read");
    expect(sourceCodeText("project_not_found", null, en)).toContain("DigitalOcean");
    expect(sourceCodeText("auth_rejected", null, en, "admob")).toContain("Connect with Google again.");
  });
});

describe("key flow texts", () => {
  it("reads every service's key flow lines from existing Turkish and English texts", () => {
    for (const service of BUSINESS_SOURCE_SERVICE_KEYS) {
      const profile = keyFlowProfile(service);
      const keys = [
        ...(profile.steps ?? []),
        profile.stepsSummary,
        ...(profile.timeZoneValue ? [profile.timeZoneValue] : []),
        profile.testIntro,
        ...(profile.testNote ? [profile.testNote] : []),
        ...profile.brings,
        profile.schedule,
        ...(profile.sideNote ? [profile.sideNote] : []),
        profile.whereText,
        profile.lastRule,
      ];
      for (const lng of ["tr", "en"]) {
        const missing = keys.filter((key) => typeof i18n.getResource(lng, "fork", key) !== "string");
        expect(missing, `${service} ${lng}`).toEqual([]);
      }
    }
    expect(keyFlowProfile("admob").expiry).toBe("none");
    expect(keyFlowProfile("digitalocean").expiry).toBe("required");
    expect(keyFlowProfile("adapty").expiry).toBe("optional");
    expect(tr(keyFlowProfile("admob").timeZoneValue!, { zone: "Los Angeles" })).toBe("Los Angeles (AdMob'un gün sınırı)");
    expect(tr(keyFlowProfile("digitalocean").timeZoneValue!, { zone: "UTC" })).toBe("UTC (DigitalOcean'ın ay sınırı)");
  });
});
