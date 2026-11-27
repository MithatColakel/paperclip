/**
 * Fork: agent permissions ("ajan izinleri"). Each agent can hold its own key for
 * an outside system (DigitalOcean, Apple Ads, AppsFlyer, ...). The key lives in
 * the company's secret store and reaches only that agent's runs, as an
 * environment variable. Keys are never shared between agents.
 *
 * Systems without a key (Adapty: a device sign-in; GitHub: the Paperclip GitHub
 * connection) are granted as a recorded permission with no stored value.
 *
 * Besides the built-in catalog below, a company can define its own systems
 * ("Başka bir sistem tanımla", `company_integration_definitions`). Their keys
 * start with `custom-`; the server merges them into the catalog it returns.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The built-in catalog's systems. Company-defined systems use `custom-<slug>` keys. */
export const AGENT_INTEGRATION_KEYS = [
  "digitalocean",
  "apple_ads",
  "appsflyer",
  "app_store_connect",
  "adapty",
  "github",
  "firebase",
  "cloudflare",
] as const;
export type BuiltInAgentIntegrationKey = (typeof AGENT_INTEGRATION_KEYS)[number];

/** Keys of company-defined systems start with this, so they never clash with built-in keys. */
export const CUSTOM_AGENT_INTEGRATION_KEY_PREFIX = "custom-";
export type CustomAgentIntegrationKey = `custom-${string}`;

/** A built-in system or a company-defined one. */
export type AgentIntegrationKey = BuiltInAgentIntegrationKey | CustomAgentIntegrationKey;

/**
 * A company-defined system's key: the prefix and a lowercase slug, safe in a
 * URL path. The database refuses any other key
 * (`company_integration_definitions_key_check`).
 */
export const CUSTOM_AGENT_INTEGRATION_KEY_PATTERN = /^custom-[a-z0-9]+([_-][a-z0-9]+)*$/;
export const CUSTOM_AGENT_INTEGRATION_KEY_MAX_LENGTH = 64;

export function isBuiltInAgentIntegrationKey(value: string): value is BuiltInAgentIntegrationKey {
  return (AGENT_INTEGRATION_KEYS as readonly string[]).includes(value);
}

export function isCustomAgentIntegrationKey(value: string): value is CustomAgentIntegrationKey {
  return value.length <= CUSTOM_AGENT_INTEGRATION_KEY_MAX_LENGTH && CUSTOM_AGENT_INTEGRATION_KEY_PATTERN.test(value);
}

export function isAgentIntegrationKey(value: string): value is AgentIntegrationKey {
  return isBuiltInAgentIntegrationKey(value) || isCustomAgentIntegrationKey(value);
}

export const AGENT_INTEGRATION_KEY_TYPES = [
  "api_token",
  "oauth_client",
  "device_session",
  "paperclip_connection",
  "service_account",
  /** A company-defined system with no variables: only the permission is recorded. */
  "recorded_permission",
] as const;
export type AgentIntegrationKeyType = (typeof AGENT_INTEGRATION_KEY_TYPES)[number];

/**
 * How Paperclip can try a stored key. `none`: no automatic check.
 * `env_binding`: no provider call; the check passes when every required
 * variable is bound to the agent (company-defined systems).
 */
export const AGENT_INTEGRATION_TESTS = ["digitalocean_account", "cloudflare_token_verify", "env_binding", "none"] as const;
export type AgentIntegrationTest = (typeof AGENT_INTEGRATION_TESTS)[number];

/** Status shown on an agent, computed from the stored grant and its expiry. */
export const AGENT_INTEGRATION_DISPLAY_STATUSES = [
  "not_connected",
  "partial",
  "connected",
  "expiring",
  "error",
] as const;
export type AgentIntegrationDisplayStatus = (typeof AGENT_INTEGRATION_DISPLAY_STATUSES)[number];

/** Status stored on a grant row. `partial`: key saved, not proven yet. */
export const AGENT_INTEGRATION_GRANT_STATUSES = ["partial", "connected", "error", "revoked"] as const;
export type AgentIntegrationGrantStatus = (typeof AGENT_INTEGRATION_GRANT_STATUSES)[number];

/** A connected grant whose expiry is this close shows as `expiring`. */
export const AGENT_INTEGRATION_EXPIRING_DAYS = 14;

/** Check message stored for systems Paperclip cannot try automatically. */
export const AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE = "Otomatik deneme yok";

export const AGENT_INTEGRATION_LIMITS_MAX = { items: 20, itemLength: 300, noteLength: 1000 } as const;
/** Largest accepted value: a service account JSON or a PEM key fits easily. */
export const AGENT_INTEGRATION_VALUE_MAX_LENGTH = 20_000;

// ---------------------------------------------------------------------------
// Messages: a stable code and its parameters, next to the stored Turkish text
// ---------------------------------------------------------------------------

/**
 * Codes of the people-facing texts the server writes (status reasons, check
 * results, the revoke reminder). The server keeps the Turkish text as stored
 * fallback; screens show the code in the viewer's language.
 *
 * Parameters: `names` (comma-separated variable names), `system` (a system
 * name), `status` (an HTTP status), `days` (whole days).
 */
export const AGENT_INTEGRATION_MESSAGE_CODES = [
  // Status reasons
  "unmanaged_env",
  "missing_env",
  "expired",
  "expiring",
  "partial_untested",
  "check_failed",
  // Check results
  "no_auto_test",
  "provider_ok",
  "provider_rejected",
  "provider_forbidden_account",
  "provider_rate_limited",
  "provider_server_error",
  "provider_unexpected",
  "provider_unreachable",
  "token_expired",
  "token_disabled",
  "token_inactive",
  "key_record_missing",
  "key_not_in_env",
  "key_binding_missing",
  "key_secret_inactive",
  "key_version_unavailable",
  "key_read_failed",
  "bindings_ok",
  "bindings_missing",
  // Revoke reminder
  "revoked_keyed",
  "revoked_keyless",
] as const;
export type AgentIntegrationMessageCode = (typeof AGENT_INTEGRATION_MESSAGE_CODES)[number];
export type AgentIntegrationMessageParams = Record<string, string | number>;

export function isAgentIntegrationMessageCode(value: unknown): value is AgentIntegrationMessageCode {
  return typeof value === "string" && (AGENT_INTEGRATION_MESSAGE_CODES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

export interface AgentIntegrationText {
  tr: string;
  en: string;
}

export interface AgentIntegrationTextList {
  tr: string[];
  en: string[];
}

export interface AgentIntegrationEnvVar {
  /** Environment variable the agent's runs receive, e.g. DIGITALOCEAN_ACCESS_TOKEN. */
  name: string;
  label: AgentIntegrationText;
  /** True: stored as a company secret. False: an identifier stored as a plain value. */
  secret: boolean;
}

export interface AgentIntegrationCatalogEnvVar extends AgentIntegrationEnvVar {
  /** A grant needs a value for every required variable; built-in variables are all required. */
  required: boolean;
  help?: AgentIntegrationText;
}

/**
 * Suggested limits, already split: what the agent may do on its own, and what
 * needs a person's decision first. The grant wizard starts from these lists.
 */
export interface AgentIntegrationRecommendedLimits {
  allowed: AgentIntegrationText[];
  needsDecision: AgentIntegrationText[];
}

/** Where a system comes from: the built-in catalog or the company's own definitions. */
export type AgentIntegrationSource = "builtin" | "company";

export interface AgentIntegrationCatalogEntry {
  key: AgentIntegrationKey;
  name: string;
  purpose: AgentIntegrationText;
  keyType: AgentIntegrationKeyType;
  /** Empty for systems granted without a key (device sign-in, Paperclip connection, recorded permission). */
  envVars: AgentIntegrationCatalogEnvVar[];
  /** Short steps to create the key at the provider: what to tick, what never to tick, expiry. */
  instructions: AgentIntegrationTextList;
  recommendedLimits: AgentIntegrationRecommendedLimits;
  /** Suggested key lifetime. A grant without an explicit expiry gets this many days. */
  renewDays: number | null;
  test: AgentIntegrationTest;
  /** Skill that teaches the agent to use this system, when one exists. */
  skillKey: string | null;
  source: AgentIntegrationSource;
  /** `company_integration_definitions.id` of a company-defined system. */
  definitionId: string | null;
  /** A company-defined system that was archived; listed only while a grant still uses it. */
  archived: boolean;
}

// Company-defined systems ("Başka bir sistem tanımla"), stored in
// `company_integration_definitions`. Their grants use the definition's key.

export type CompanyIntegrationEnvVarDefinition = AgentIntegrationCatalogEnvVar;

/** A row of `company_integration_definitions`. Never holds a key value. */
export interface CompanyIntegrationDefinition {
  id: string;
  companyId: string;
  /** `custom-<slug>` */
  key: CustomAgentIntegrationKey;
  name: string;
  description: string | null;
  envVars: CompanyIntegrationEnvVarDefinition[];
  instructions: AgentIntegrationTextList;
  recommendedLimits: AgentIntegrationRecommendedLimits;
  renewDays: number | null;
  createdByUserId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

type BuiltInCatalogSeed = Omit<AgentIntegrationCatalogEntry, "key" | "envVars" | "source" | "definitionId" | "archived"> & {
  key: BuiltInAgentIntegrationKey;
  envVars: AgentIntegrationEnvVar[];
};

const BUILT_IN_CATALOG: readonly BuiltInCatalogSeed[] = [
  {
    key: "digitalocean",
    name: "DigitalOcean",
    purpose: {
      tr: "Sunucuları, App Platform uygulamalarını ve veritabanlarını görmek; izin verilen işlerde düzeltmek.",
      en: "See servers, App Platform apps and databases, and fix them where allowed.",
    },
    keyType: "api_token",
    envVars: [
      {
        name: "DIGITALOCEAN_ACCESS_TOKEN",
        label: { tr: "Erişim anahtarı (token)", en: "Access token" },
        secret: true,
      },
    ],
    instructions: {
      tr: [
        "cloud.digitalocean.com'a gir ve doğru takımı (team) seç.",
        "Sol menüden API'yi aç; Tokens sekmesinde Generate New Token'a bas.",
        "Anahtara ajanın adını ver (ör. paperclip-backendengineer). Her ajana ayrı anahtar aç, başka ajanla paylaşma.",
        "Expiration için 90 gün seç; No expiry seçme.",
        "Full Access yerine Custom Scopes seç. Yalnız ajanın işine yarayan kaynaklarda read ve update kutularını işaretle (ör. App Platform için app).",
        "account satırında yalnız read kutusunu işaretle; Paperclip anahtarı bununla dener.",
        "Hiçbir kaynakta delete kutusunu işaretleme; ssh_key ve billing izinlerini verme.",
        "Generate Token'a bas. Anahtar yalnız bir kez görünür; hemen kopyalayıp buraya yapıştır.",
      ],
      en: [
        "Sign in to cloud.digitalocean.com and pick the right team.",
        "Open API in the left menu; on the Tokens tab press Generate New Token.",
        "Name the token after the agent (e.g. paperclip-backendengineer). One token per agent; never share it with another agent.",
        "Set Expiration to 90 days; do not choose No expiry.",
        "Choose Custom Scopes, not Full Access. Tick only read and update on the resources the agent needs (e.g. app for App Platform).",
        "On the account row tick read only; Paperclip uses it to check the token.",
        "Never tick delete on any resource; do not grant ssh_key or billing.",
        "Press Generate Token. The token is shown once; copy it and paste it here right away.",
      ],
    },
    recommendedLimits: {
      allowed: [
        { tr: "Uygulamaları, sunucuları ve kayıtları (log) okuma", en: "Reading apps, servers and logs" },
        {
          tr: "App Platform uygulamasını yeniden başlatma ve yeniden yayınlama (deploy)",
          en: "Restarting and redeploying an App Platform app",
        },
      ],
      needsDecision: [
        {
          tr: "Yeni sunucu, veritabanı veya yük dengeleyici açma (para tutar)",
          en: "Creating a server, database or load balancer (it costs money)",
        },
        { tr: "Silme, boyut değiştirme ve DNS değişikliği", en: "Deleting, resizing and DNS changes" },
      ],
    },
    renewDays: 90,
    test: "digitalocean_account",
    skillKey: null,
  },
  {
    key: "apple_ads",
    name: "Apple Ads",
    purpose: {
      tr: "Apple Ads (Search Ads) kampanya, anahtar kelime ve arama terimi raporlarını okumak.",
      en: "Read Apple Ads (Search Ads) campaign, keyword and search term reports.",
    },
    keyType: "oauth_client",
    envVars: [
      { name: "APPLE_ADS_CLIENT_ID", label: { tr: "Client ID", en: "Client ID" }, secret: false },
      { name: "APPLE_ADS_TEAM_ID", label: { tr: "Team ID", en: "Team ID" }, secret: false },
      { name: "APPLE_ADS_KEY_ID", label: { tr: "Key ID", en: "Key ID" }, secret: false },
      { name: "APPLE_ADS_ORG_ID", label: { tr: "Hesap numarası (orgId)", en: "Organization ID (orgId)" }, secret: false },
      {
        name: "APPLE_ADS_PRIVATE_KEY",
        label: { tr: "Özel anahtar (private-key.pem içeriği)", en: "Private key (private-key.pem contents)" },
        secret: true,
      },
    ],
    instructions: {
      tr: [
        "Apple Ads hesabında yönetici olarak Account Settings → User Management'ı aç; ajan için ayrı bir Apple hesabı (e-posta) davet et.",
        "Rol: yalnız rapor okuyacaksa API Account Read Only; kampanya değiştirecekse API Account Manager. Account Admin verme.",
        "Davet edilen hesapla girip daveti kabul et.",
        "Bilgisayarda özel anahtar üret: openssl ecparam -genkey -name prime256v1 -noout -out private-key.pem",
        "Açık anahtarı çıkar: openssl ec -in private-key.pem -pubout -out public-key.pem",
        "Aynı hesapla Account Settings → API sayfasına public-key.pem içeriğini yapıştırıp kaydet; görünen clientId, teamId ve keyId'yi kopyala.",
        "orgId'yi sağ üstteki hesap menüsünden al.",
        "Bu bilgileri ve private-key.pem içeriğini buraya yapıştır; sonra private-key.pem dosyasını bilgisayardan sil.",
        "Bu anahtarla üretilen giriş belgesi en fazla 180 gün geçerlidir; 180 günde bir yenile.",
      ],
      en: [
        "As an admin of the Apple Ads account open Account Settings → User Management and invite a separate Apple Account (email) for the agent.",
        "Role: API Account Read Only for reports only; API Account Manager only if it will change campaigns. Never Account Admin.",
        "Sign in as the invited account and accept the invitation.",
        "Create a private key on a computer: openssl ecparam -genkey -name prime256v1 -noout -out private-key.pem",
        "Extract the public key: openssl ec -in private-key.pem -pubout -out public-key.pem",
        "With the same account paste public-key.pem into Account Settings → API and save; copy the clientId, teamId and keyId shown.",
        "Take the orgId from the account menu at the top right.",
        "Paste these values and the contents of private-key.pem here, then delete private-key.pem from the computer.",
        "The client secret made from this key is valid for at most 180 days; renew every 180 days.",
      ],
    },
    recommendedLimits: {
      allowed: [
        {
          tr: "Kampanya, anahtar kelime ve arama terimi raporlarını okuma ve özetleme",
          en: "Reading and summarizing campaign, keyword and search term reports",
        },
      ],
      needsDecision: [
        {
          tr: "Teklif, bütçe, yeni kampanya, durdurma veya başlatma değişikliği",
          en: "Bid, budget, new campaign, pause or resume changes",
        },
      ],
    },
    renewDays: 180,
    test: "none",
    skillKey: null,
  },
  {
    key: "appsflyer",
    name: "AppsFlyer",
    purpose: {
      tr: "Kurulum, kaynak (attribution) ve maliyet raporlarını okumak.",
      en: "Read install, attribution and cost reports.",
    },
    keyType: "api_token",
    envVars: [
      {
        name: "APPSFLYER_API_TOKEN",
        label: { tr: "API anahtarı (V2 token)", en: "API token (V2)" },
        secret: true,
      },
    ],
    instructions: {
      tr: [
        "Bu adımı AppsFlyer hesabında admin yetkisi olan kişi yapmalı.",
        "AppsFlyer'da sağ üstteki hesap menüsünden Security center'ı aç.",
        "AppsFlyer API tokens bölümünde yeni anahtar oluştur; adına ajanın adını yaz.",
        "İzin seçimi sorulursa yalnız rapor API'lerini seç (Pull API, Master API, Cohort API). Ayar değiştiren API'leri seçme.",
        "Anahtarı kopyalayıp buraya yapıştır.",
      ],
      en: [
        "An admin of the AppsFlyer account must do this.",
        "In AppsFlyer open Security center from the account menu at the top right.",
        "Under AppsFlyer API tokens create a new token named after the agent.",
        "If asked for permissions, pick only reporting APIs (Pull API, Master API, Cohort API). Do not pick APIs that change settings.",
        "Copy the token and paste it here.",
      ],
    },
    recommendedLimits: {
      allowed: [{ tr: "Raporları okuma ve özetleme", en: "Reading and summarizing reports" }],
      needsDecision: [
        {
          tr: "AppsFlyer'da ayar, bağlantı veya kitle (audience) değişikliği",
          en: "Settings, integration or audience changes in AppsFlyer",
        },
      ],
    },
    renewDays: null,
    test: "none",
    skillKey: null,
  },
  {
    key: "app_store_connect",
    name: "App Store Connect",
    purpose: {
      tr: "Derlemeleri, TestFlight ve inceleme durumunu, satış raporlarını görmek; izin verilirse derleme yüklemek.",
      en: "See builds, TestFlight and review status and sales reports; upload builds where allowed.",
    },
    keyType: "api_token",
    envVars: [
      { name: "APP_STORE_CONNECT_ISSUER_ID", label: { tr: "Issuer ID", en: "Issuer ID" }, secret: false },
      { name: "APP_STORE_CONNECT_KEY_ID", label: { tr: "Key ID", en: "Key ID" }, secret: false },
      {
        name: "APP_STORE_CONNECT_PRIVATE_KEY",
        label: { tr: "Özel anahtar (.p8 dosyasının içeriği)", en: "Private key (.p8 file contents)" },
        secret: true,
      },
    ],
    instructions: {
      tr: [
        "appstoreconnect.apple.com'da Users and Access → Integrations → App Store Connect API'yi aç (Account Holder veya Admin gerekir).",
        "Team Keys sekmesinde Generate API Key (+) düğmesine bas; adına ajanın adını yaz.",
        "Access için işe yeten en düşük rolü seç: rapor için Sales, TestFlight ve derleme için Developer, uygulama bilgisini değiştirecekse App Manager. Admin ve Finance seçme.",
        "Bir ajana yalnız tek bir Apple ekibinin (team) anahtarını ver.",
        "Download API Key ile .p8 dosyasını indir; bu dosya yalnız bir kez indirilebilir.",
        "Sayfanın üstündeki Issuer ID'yi ve anahtarın Key ID'sini kopyala.",
        ".p8 dosyasının tüm içeriğini (BEGIN/END PRIVATE KEY satırlarıyla) buraya yapıştır; sonra dosyayı bilgisayardan sil.",
      ],
      en: [
        "In appstoreconnect.apple.com open Users and Access → Integrations → App Store Connect API (Account Holder or Admin needed).",
        "On the Team Keys tab press Generate API Key (+) and name it after the agent.",
        "For Access pick the lowest role that does the job: Sales for reports, Developer for TestFlight and builds, App Manager only to change app details. Never Admin or Finance.",
        "Give an agent the key of one Apple team only.",
        "Download the .p8 file with Download API Key; it can be downloaded only once.",
        "Copy the Issuer ID at the top of the page and the key's Key ID.",
        "Paste the whole .p8 file (with the BEGIN/END PRIVATE KEY lines) here, then delete the file from the computer.",
      ],
    },
    recommendedLimits: {
      allowed: [
        {
          tr: "Derlemeleri, TestFlight ve inceleme durumunu, raporları okuma",
          en: "Reading builds, TestFlight and review status, and reports",
        },
      ],
      needsDecision: [
        {
          tr: "İncelemeye gönderme, yayına alma, fiyat ve abonelik değişikliği",
          en: "Submitting for review, releasing, price and subscription changes",
        },
      ],
    },
    renewDays: null,
    test: "none",
    skillKey: null,
  },
  {
    key: "adapty",
    name: "Adapty",
    purpose: {
      tr: "Paywall, akış (flow), ürün ve placement ayarlarını Adapty CLI ile görmek ve taslak hazırlamak.",
      en: "See paywalls, flows, products and placements with the Adapty CLI and prepare drafts.",
    },
    keyType: "device_session",
    envVars: [],
    instructions: {
      tr: [
        "Adapty'de bu iş için anahtar kullanılmaz; ajan, çalıştığı cihazda Adapty CLI ile oturum açar.",
        "Adapty'de ajan için uygulamaya özel Developer rolüyle üye davet et; sahibin hesabını paylaşma.",
        "Ajanın çalıştığı cihazda Adapty CLI ile giriş yap ve ekrandaki cihaz kodunu tarayıcıda onayla.",
        "Giriş bitince burada izni ver. Paperclip bir anahtar saklamaz, yalnız iznin verildiğini kaydeder.",
      ],
      en: [
        "Adapty uses no key here; the agent signs in with the Adapty CLI on the device it runs on.",
        "Invite a member for the agent with an app-scoped Developer role; do not share the owner's account.",
        "On the agent's device sign in with the Adapty CLI and confirm the device code in a browser.",
        "When the sign-in is done, grant the permission here. Paperclip stores no key; it records the permission.",
      ],
    },
    recommendedLimits: {
      allowed: [
        {
          tr: "Taslak akış ve paywall hazırlama, önizleme alma",
          en: "Preparing draft flows and paywalls and taking previews",
        },
      ],
      needsDecision: [
        {
          tr: "Yayına alma (publish), placement, fiyat ve teklif değişikliği",
          en: "Publishing, placement, price and offer changes",
        },
      ],
    },
    renewDays: null,
    test: "none",
    skillKey: null,
  },
  {
    key: "github",
    name: "GitHub",
    purpose: {
      tr: "Kod deposunu okumak, dal (branch) açmak ve pull request göndermek.",
      en: "Read the repository, open branches and send pull requests.",
    },
    keyType: "paperclip_connection",
    envVars: [],
    instructions: {
      tr: [
        "GitHub erişimi anahtarla değil, Paperclip'in GitHub bağlantısıyla verilir; her çalışmada kısa ömürlü bir giriş üretilir.",
        "Paperclip'te GitHub bağlantısını kur ve yalnız ajanın çalışacağı depoları (repository) seç.",
        "Ajana kişisel erişim anahtarı (personal access token) verme.",
        "Bağlantı hazır olunca burada izni ver. Paperclip burada anahtar saklamaz.",
      ],
      en: [
        "GitHub access comes from Paperclip's GitHub connection, not a key; each run gets a short-lived sign-in.",
        "Set up the GitHub connection in Paperclip and select only the repositories the agent works in.",
        "Do not give the agent a personal access token.",
        "When the connection is ready, grant the permission here. Paperclip stores no key for it here.",
      ],
    },
    recommendedLimits: {
      allowed: [
        {
          tr: "Kodu okuma, kendi dalını açıp gönderme (push), pull request açma",
          en: "Reading code, pushing its own branches and opening pull requests",
        },
      ],
      needsDecision: [
        {
          tr: "main dalına doğrudan gönderme ve pull request'i birleştirme (merge); birleştirme kararı insanda",
          en: "Pushing straight to main and merging pull requests; merging is a human decision",
        },
      ],
    },
    renewDays: null,
    test: "none",
    skillKey: "paperclipai/bundled/software-development/github-pr-workflow",
  },
  {
    key: "firebase",
    name: "Firebase",
    purpose: {
      tr: "Remote Config, Analytics ve Crashlytics verilerini okumak.",
      en: "Read Remote Config, Analytics and Crashlytics data.",
    },
    keyType: "service_account",
    envVars: [
      { name: "FIREBASE_PROJECT_ID", label: { tr: "Proje kimliği (Project ID)", en: "Project ID" }, secret: false },
      {
        name: "FIREBASE_SERVICE_ACCOUNT_JSON",
        label: { tr: "Hizmet hesabı anahtarı (JSON dosyasının içeriği)", en: "Service account key (JSON file contents)" },
        secret: true,
      },
    ],
    instructions: {
      tr: [
        "console.cloud.google.com'da Firebase projesini seç; IAM & Admin → Service Accounts → Create service account'a bas. Adına ajanın adını yaz.",
        "Yalnız gereken okuma rollerini ver (ör. Firebase Remote Config Viewer, Firebase Analytics Viewer, Firebase Crashlytics Viewer). Owner, Editor ve Firebase Admin verme.",
        "Remote Config değiştirmesi gerekirse Firebase Remote Config Admin rolünü yalnız karar verildikten sonra ekle.",
        "Hizmet hesabında Keys → Add key → Create new key → JSON seç; dosya iner.",
        "Dosyanın tüm içeriğini ve proje kimliğini (Project ID) buraya yapıştır; sonra dosyayı bilgisayardan sil.",
      ],
      en: [
        "In console.cloud.google.com pick the Firebase project; IAM & Admin → Service Accounts → Create service account, named after the agent.",
        "Grant only the read roles it needs (e.g. Firebase Remote Config Viewer, Firebase Analytics Viewer, Firebase Crashlytics Viewer). Never Owner, Editor or Firebase Admin.",
        "Add Firebase Remote Config Admin only after a decision, if it must change Remote Config.",
        "On the service account choose Keys → Add key → Create new key → JSON; a file downloads.",
        "Paste the whole file and the Project ID here, then delete the file from the computer.",
      ],
    },
    recommendedLimits: {
      allowed: [
        {
          tr: "Remote Config, Analytics ve Crashlytics verilerini okuma",
          en: "Reading Remote Config, Analytics and Crashlytics data",
        },
      ],
      needsDecision: [
        {
          tr: "Remote Config yayınlama, kullanıcı verisi silme ve kural değişikliği",
          en: "Publishing Remote Config, deleting user data and rule changes",
        },
      ],
    },
    renewDays: 90,
    test: "none",
    skillKey: null,
  },
  {
    key: "cloudflare",
    name: "Cloudflare",
    purpose: {
      tr: "Alan adı (DNS) kayıtlarını, önbelleği ve Workers/Pages durumunu görmek; izin verilirse değiştirmek.",
      en: "See DNS records, cache and Workers/Pages status; change them where allowed.",
    },
    keyType: "api_token",
    envVars: [
      {
        name: "CLOUDFLARE_API_TOKEN",
        label: { tr: "API anahtarı (token)", en: "API token" },
        secret: true,
      },
    ],
    instructions: {
      tr: [
        "dash.cloudflare.com'da sağ üstten My Profile → API Tokens sayfasını aç.",
        "Create Token → Create Custom Token ile başla; adına ajanın adını yaz.",
        "Permissions bölümüne yalnız gerekenleri ekle (ör. Zone → DNS → Read, Zone → Zone → Read). Edit izinlerini yalnız karar verildiyse ekle.",
        "Zone Resources'ta All zones yerine yalnız ajanın çalışacağı alan adlarını (Specific zone) seç.",
        "TTL bölümünde bitiş tarihi koy (90 gün).",
        "Global API Key'i asla kullanma ve buraya yapıştırma.",
        "Continue to summary → Create Token'a bas. Anahtar yalnız bir kez görünür; kopyalayıp buraya yapıştır.",
      ],
      en: [
        "In dash.cloudflare.com open My Profile → API Tokens from the top right.",
        "Start with Create Token → Create Custom Token and name it after the agent.",
        "Add only the permissions it needs (e.g. Zone → DNS → Read, Zone → Zone → Read). Add Edit permissions only after a decision.",
        "Under Zone Resources pick only the zones the agent works on (Specific zone), not All zones.",
        "Set an end date under TTL (90 days).",
        "Never use the Global API Key and never paste it here.",
        "Press Continue to summary → Create Token. The token is shown once; copy it and paste it here.",
      ],
    },
    recommendedLimits: {
      allowed: [
        {
          tr: "DNS kayıtlarını, önbellek ve Workers/Pages durumunu okuma",
          en: "Reading DNS records, cache and Workers/Pages status",
        },
      ],
      needsDecision: [
        {
          tr: "DNS kaydı ekleme veya silme, önbellek temizleme ve güvenlik (WAF) ayarı değişikliği",
          en: "Adding or deleting DNS records, purging cache and security (WAF) changes",
        },
      ],
    },
    renewDays: 90,
    test: "cloudflare_token_verify",
    skillKey: null,
  },
];

/** The built-in catalog. The server merges each company's own systems after these. */
export const AGENT_INTEGRATION_CATALOG: readonly AgentIntegrationCatalogEntry[] = BUILT_IN_CATALOG.map((entry) => ({
  ...entry,
  envVars: entry.envVars.map((envVar) => ({ ...envVar, required: true })),
  source: "builtin" as const,
  definitionId: null,
  archived: false,
}));

/** A built-in system by key; company-defined systems come from the server's merged catalog. */
export function getAgentIntegration(key: string): AgentIntegrationCatalogEntry | null {
  return AGENT_INTEGRATION_CATALOG.find((entry) => entry.key === key) ?? null;
}

/** Adapty, GitHub and company systems without variables: granted as a recorded permission, nothing is stored. */
export function isKeylessAgentIntegration(entry: { envVars: ReadonlyArray<unknown> }): boolean {
  return entry.envVars.length === 0;
}

/** Every variable name of the built-in catalog; a company-defined system may not reuse one. */
export const BUILT_IN_AGENT_INTEGRATION_ENV_NAMES: readonly string[] = AGENT_INTEGRATION_CATALOG.flatMap((entry) =>
  entry.envVars.map((envVar) => envVar.name),
);

/** The catalog entry of a company-defined system. Its key type and check follow from its variables. */
export function agentIntegrationEntryFromDefinition(
  definition: Pick<
    CompanyIntegrationDefinition,
    "id" | "key" | "name" | "description" | "envVars" | "instructions" | "recommendedLimits" | "renewDays" | "archivedAt"
  >,
): AgentIntegrationCatalogEntry {
  const description = definition.description?.trim() ?? "";
  const hasVariables = definition.envVars.length > 0;
  return {
    key: definition.key,
    name: definition.name,
    purpose: { tr: description, en: description },
    keyType: hasVariables ? "api_token" : "recorded_permission",
    envVars: definition.envVars.map((envVar) => ({ ...envVar })),
    instructions: { tr: [...definition.instructions.tr], en: [...definition.instructions.en] },
    recommendedLimits: {
      allowed: definition.recommendedLimits.allowed.map((item) => ({ ...item })),
      needsDecision: definition.recommendedLimits.needsDecision.map((item) => ({ ...item })),
    },
    renewDays: definition.renewDays,
    test: hasVariables ? "env_binding" : "none",
    skillKey: null,
    source: "company",
    definitionId: definition.id,
    archived: definition.archivedAt !== null,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The status shown on an agent. A grant past its expiry shows `error`; a
 * connected grant expiring within {@link AGENT_INTEGRATION_EXPIRING_DAYS} days
 * shows `expiring`.
 */
export function agentIntegrationDisplayStatus(input: {
  grantStatus: AgentIntegrationGrantStatus | null | undefined;
  expiresAt: Date | string | null | undefined;
  now?: Date;
}): AgentIntegrationDisplayStatus {
  const status = input.grantStatus;
  if (!status || status === "revoked") return "not_connected";
  if (status === "error") return "error";
  const nowMs = (input.now ?? new Date()).getTime();
  const expiresAtMs = input.expiresAt ? new Date(input.expiresAt).getTime() : null;
  const hasExpiry = expiresAtMs !== null && Number.isFinite(expiresAtMs);
  if (hasExpiry && expiresAtMs! <= nowMs) return "error";
  if (status === "partial") return "partial";
  if (hasExpiry && expiresAtMs! - nowMs <= AGENT_INTEGRATION_EXPIRING_DAYS * DAY_MS) return "expiring";
  return "connected";
}

// ---------------------------------------------------------------------------
// Variable names of company-defined systems
// ---------------------------------------------------------------------------

/** A company-defined variable name: upper case, digits and `_`, 2–64 characters. */
export const CUSTOM_AGENT_INTEGRATION_ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;

/**
 * Names a grant must never write into an agent's environment: Paperclip's own
 * runtime values, the AI providers' credentials, the managed GitHub token, the
 * process basics, and names that change how a program starts or what it loads
 * (shell start files, git, package managers, language runtimes, trust stores,
 * cluster and container targets). A grant writes into `adapterConfig.env`, so
 * such a name could override what a run depends on or run code in it.
 */
export const AGENT_INTEGRATION_RESERVED_ENV_PREFIXES = [
  "PAPERCLIP_",
  "ANTHROPIC_",
  "CLAUDE_",
  "OPENAI_",
  "CODEX_",
  "LD_",
  "DYLD_",
  "GIT_",
  "NPM_CONFIG_",
  "PIP_",
  "BASH_FUNC_",
  "XDG_",
] as const;

export const AGENT_INTEGRATION_RESERVED_ENV_NAMES: readonly string[] = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "PWD",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "TERM",
  "TZ",
  "NODE_OPTIONS",
  "NODE_PATH",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "PYTHONPATH",
  "PYTHONHOME",
  "SSH_AUTH_SOCK",
  "BASH_ENV",
  "ENV",
  "PROMPT_COMMAND",
  "PS4",
  "IFS",
  "SHELLOPTS",
  "BASHOPTS",
  "ZDOTDIR",
  "EDITOR",
  "VISUAL",
  "PAGER",
  "JAVA_TOOL_OPTIONS",
  "JDK_JAVA_OPTIONS",
  "PERL5OPT",
  "PERL5LIB",
  "PERLLIB",
  "RUBYOPT",
  "RUBYLIB",
  "PYTHONSTARTUP",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "CURL_CA_BUNDLE",
  "REQUESTS_CA_BUNDLE",
  "KUBECONFIG",
  "DOCKER_HOST",
  "DOCKER_CONFIG",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
  "COPILOT_GITHUB_TOKEN",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GEMINI_BASE_URL",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "OPENROUTER_API_KEY",
  "XAI_API_KEY",
  "XAI_BASE_URL",
  "HERMES_HOME",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_BEARER_TOKEN_BEDROCK",
  "AWS_PROFILE",
  "AWS_DEFAULT_PROFILE",
  "AWS_SHARED_CREDENTIALS_FILE",
  "AWS_CONFIG_FILE",
  "AWS_WEB_IDENTITY_TOKEN_FILE",
  "AWS_ROLE_ARN",
  "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
  "AWS_CONTAINER_CREDENTIALS_FULL_URI",
];

export function isReservedAgentIntegrationEnvName(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    AGENT_INTEGRATION_RESERVED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix)) ||
    AGENT_INTEGRATION_RESERVED_ENV_NAMES.includes(upper)
  );
}

/**
 * Names that look like a key. The server's strict secret mode refuses a plain
 * value under such a name, so a company-defined variable like this must be
 * secret. The secret service's sensitive-name rule, plus any `TOKEN` and a
 * trailing `_KEY`, which that rule lets through.
 */
export const AGENT_INTEGRATION_SENSITIVE_ENV_NAME_PATTERN =
  /(api[-_]?key|access[-_]?token|auth(?:_?token)?|authorization|bearer|secret|passwd|password|credential|jwt|private[-_]?key|cookie|connectionstring|token|(?:^|_)key$)/i;

export function looksLikeSecretEnvName(name: string): boolean {
  return AGENT_INTEGRATION_SENSITIVE_ENV_NAME_PATTERN.test(name);
}

const TURKISH_FOLD: Record<string, string> = { ç: "c", ğ: "g", ı: "i", i̇: "i", ö: "o", ş: "s", ü: "u" };

/** `custom-<slug>` from a system name, e.g. "Sentry Hata Kayıtları" → "custom-sentry-hata-kayitlari". */
export function customAgentIntegrationKeyFromName(name: string): CustomAgentIntegrationKey {
  const folded = name
    .toLocaleLowerCase("tr-TR")
    .replace(/[çğıöşü]|i̇/g, (letter) => TURKISH_FOLD[letter] ?? letter)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
  const slug = folded
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, CUSTOM_AGENT_INTEGRATION_KEY_MAX_LENGTH - CUSTOM_AGENT_INTEGRATION_KEY_PREFIX.length - 4)
    .replace(/-+$/g, "");
  return `${CUSTOM_AGENT_INTEGRATION_KEY_PREFIX}${slug || "system"}`;
}

/** Field limits of a company-defined system. */
export const COMPANY_INTEGRATION_DEFINITION_LIMITS = {
  nameLength: 80,
  descriptionLength: 500,
  envVars: 10,
  labelLength: 120,
  helpLength: 300,
  instructionItems: 20,
  instructionLength: 500,
  renewDaysMax: 3650,
} as const;

// ---------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------

export interface AgentIntegrationLimits {
  /** What the agent may do on its own with this key. */
  allowed: string[];
  /** What needs a person's decision first. */
  needsDecision: string[];
  note?: string;
}

export interface AgentIntegrationGrantView {
  id: string;
  agentId: string;
  integrationKey: AgentIntegrationKey;
  status: AgentIntegrationGrantStatus;
  limits: AgentIntegrationLimits;
  /** The integration's variables and whether each is in the agent's environment now. Never a value. */
  envVars: Array<{ name: string; secret: boolean; required: boolean; inAgentEnv: boolean }>;
  expiresAt: string | null;
  lastCheckedAt: string | null;
  lastCheckOk: boolean | null;
  /** Stored Turkish text of the last check. */
  lastCheckMessage: string | null;
  /** Stable code of the last check message; null when the stored text is not a known message. */
  lastCheckCode: AgentIntegrationMessageCode | null;
  lastCheckParams: AgentIntegrationMessageParams | null;
  grantedBy: { userId: string | null; name: string | null };
  createdAt: string;
  updatedAt: string;
}

/** One catalog entry merged with the agent's active grant. */
export interface AgentIntegrationState extends AgentIntegrationCatalogEntry {
  status: AgentIntegrationDisplayStatus;
  /** Short plain-Turkish reason shown next to the status (fallback text). */
  statusMessage: string | null;
  statusCode: AgentIntegrationMessageCode | null;
  statusParams: AgentIntegrationMessageParams | null;
  grant: AgentIntegrationGrantView | null;
  /** This integration's variable names already in the agent's environment without a grant. */
  unmanagedEnvVars: string[];
}

export interface AgentIntegrationsResponse {
  companyId: string;
  agentId: string;
  agentName: string;
  /** True for company owners and admins: they give, test, renew and take back permissions. */
  canManage: boolean;
  integrations: AgentIntegrationState[];
}

export interface AgentIntegrationMatrixCell {
  status: AgentIntegrationDisplayStatus;
  grantId: string | null;
  expiresAt: string | null;
}

export interface CompanyAgentIntegrationsResponse {
  companyId: string;
  canManage: boolean;
  /** The company's catalog: built-in systems, then its own active definitions. */
  integrations: AgentIntegrationCatalogEntry[];
  agents: Array<{
    agentId: string;
    name: string;
    role: string;
    status: string;
    /** Keyed by system key; every system of `integrations` has a cell. */
    integrations: Record<string, AgentIntegrationMatrixCell>;
  }>;
}

export interface AgentIntegrationRevokeResponse {
  integration: AgentIntegrationState;
  /** Plain-Turkish reminder, e.g. to delete the key at the provider too. */
  message: string;
  messageCode: AgentIntegrationMessageCode;
  messageParams: AgentIntegrationMessageParams | null;
}

/** The run brief every run of the agent receives (`GET /agents/:agentId/integrations/brief`). */
export interface AgentIntegrationBriefResponse {
  companyId: string;
  agentId: string;
  agentName: string;
  /**
   * Exactly the text the agent's runs get: the run brief, the permission summary followed by the active
   * standing rules of the agent's rooms; null when there is neither (runs then get nothing).
   */
  text: string | null;
  /** Number of systems in the permission summary. */
  systems: number;
}

/** A company-defined system with who uses it. */
export interface CompanyIntegrationDefinitionView extends CompanyIntegrationDefinition {
  /** Agents holding an active permission for it. */
  agents: Array<{ agentId: string; name: string }>;
}

export interface CompanyIntegrationDefinitionsResponse {
  companyId: string;
  canManage: boolean;
  definitions: CompanyIntegrationDefinitionView[];
}

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

export const builtInAgentIntegrationKeySchema = z.enum(AGENT_INTEGRATION_KEYS);
/** A built-in key or a company-defined `custom-<slug>` key. */
export const agentIntegrationKeySchema = z
  .string()
  .refine((value): value is AgentIntegrationKey => isAgentIntegrationKey(value), "Unknown integration key");
export const agentIntegrationDisplayStatusSchema = z.enum(AGENT_INTEGRATION_DISPLAY_STATUSES);
export const agentIntegrationGrantStatusSchema = z.enum(AGENT_INTEGRATION_GRANT_STATUSES);

const envVarNameSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/, "Use the variable names of the integration");
const credentialValueSchema = z.string().trim().min(1).max(AGENT_INTEGRATION_VALUE_MAX_LENGTH);
const limitItemSchema = z.string().trim().min(1).max(AGENT_INTEGRATION_LIMITS_MAX.itemLength);

export const agentIntegrationLimitsSchema = z
  .object({
    allowed: z.array(limitItemSchema).max(AGENT_INTEGRATION_LIMITS_MAX.items).default([]),
    needsDecision: z.array(limitItemSchema).max(AGENT_INTEGRATION_LIMITS_MAX.items).default([]),
    note: z.string().trim().min(1).max(AGENT_INTEGRATION_LIMITS_MAX.noteLength).optional(),
  })
  .strict();

/**
 * Request bodies keep key values under `credentials`: the HTTP failure log
 * redacts that whole subtree, so a rejected request never writes a key to disk.
 */
export const grantAgentIntegrationSchema = z
  .object({
    /** Variable name → value. Leave empty for systems without a key. */
    credentials: z.record(envVarNameSchema, credentialValueSchema).default({}),
    limits: agentIntegrationLimitsSchema.optional(),
    /** Omit to use the integration's renewDays; null for no expiry. */
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict();
export type GrantAgentIntegration = z.infer<typeof grantAgentIntegrationSchema>;

export const rotateAgentIntegrationSchema = z
  .object({
    /** The new values; a subset of the integration's variables is enough. */
    credentials: z
      .record(envVarNameSchema, credentialValueSchema)
      .refine((value) => Object.keys(value).length > 0, "Enter at least one new value"),
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict();
export type RotateAgentIntegration = z.infer<typeof rotateAgentIntegrationSchema>;

const LIMITS = COMPANY_INTEGRATION_DEFINITION_LIMITS;

/** A text in both languages; either may be empty (the server fills one from the other). */
function localizedTextSchema(maxLength: number) {
  return z
    .object({
      tr: z.string().trim().max(maxLength).default(""),
      en: z.string().trim().max(maxLength).default(""),
    })
    .strict();
}

const definitionEnvVarSchema = z
  .object({
    name: z
      .string()
      .trim()
      .regex(CUSTOM_AGENT_INTEGRATION_ENV_NAME_PATTERN, "Use A–Z, 0–9 and _, starting with a letter (2–64 characters)")
      .refine((name) => !isReservedAgentIntegrationEnvName(name), "This variable name is reserved"),
    label: localizedTextSchema(LIMITS.labelLength).optional(),
    secret: z.boolean(),
    required: z.boolean().default(true),
    help: localizedTextSchema(LIMITS.helpLength).optional(),
  })
  .strict();

const definitionLimitItemSchema = localizedTextSchema(AGENT_INTEGRATION_LIMITS_MAX.itemLength).refine(
  (item) => item.tr.length > 0 || item.en.length > 0,
  "Write the limit in at least one language",
);

const definitionInstructionsSchema = z
  .object({
    tr: z.array(z.string().trim().min(1).max(LIMITS.instructionLength)).max(LIMITS.instructionItems).default([]),
    en: z.array(z.string().trim().min(1).max(LIMITS.instructionLength)).max(LIMITS.instructionItems).default([]),
  })
  .strict();

const definitionRecommendedLimitsSchema = z
  .object({
    allowed: z.array(definitionLimitItemSchema).max(AGENT_INTEGRATION_LIMITS_MAX.items).default([]),
    needsDecision: z.array(definitionLimitItemSchema).max(AGENT_INTEGRATION_LIMITS_MAX.items).default([]),
  })
  .strict();

const definitionEnvVarsSchema = z
  .array(definitionEnvVarSchema)
  .max(LIMITS.envVars)
  .superRefine((envVars, ctx) => {
    const seen = new Set<string>();
    envVars.forEach((envVar, index) => {
      if (seen.has(envVar.name)) {
        ctx.addIssue({ code: "custom", message: `${envVar.name} is listed twice`, path: [index, "name"] });
      }
      seen.add(envVar.name);
      if (!envVar.secret && looksLikeSecretEnvName(envVar.name)) {
        ctx.addIssue({ code: "custom", message: `${envVar.name} looks like a key; mark it secret`, path: [index, "secret"] });
      }
    });
  });

const definitionFields = {
  name: z.string().trim().min(1).max(LIMITS.nameLength),
  description: z.string().trim().max(LIMITS.descriptionLength).nullable().optional(),
  envVars: definitionEnvVarsSchema,
  instructions: definitionInstructionsSchema,
  recommendedLimits: definitionRecommendedLimitsSchema,
  renewDays: z.number().int().min(1).max(LIMITS.renewDaysMax).nullable(),
};

export const createCompanyIntegrationDefinitionSchema = z
  .object({
    /** Optional; the server derives `custom-<slug>` from the name when it is left out. */
    key: z
      .string()
      .trim()
      .max(CUSTOM_AGENT_INTEGRATION_KEY_MAX_LENGTH)
      .regex(CUSTOM_AGENT_INTEGRATION_KEY_PATTERN, "Use custom- and a lowercase slug")
      .optional(),
    name: definitionFields.name,
    description: definitionFields.description,
    envVars: definitionFields.envVars.default([]),
    instructions: definitionFields.instructions.optional(),
    recommendedLimits: definitionFields.recommendedLimits.optional(),
    renewDays: definitionFields.renewDays.optional(),
  })
  .strict();
export type CreateCompanyIntegrationDefinition = z.infer<typeof createCompanyIntegrationDefinitionSchema>;

/** The key never changes; every other field may. */
export const updateCompanyIntegrationDefinitionSchema = z
  .object({
    name: definitionFields.name.optional(),
    description: definitionFields.description,
    envVars: definitionFields.envVars.optional(),
    instructions: definitionFields.instructions.optional(),
    recommendedLimits: definitionFields.recommendedLimits.optional(),
    renewDays: definitionFields.renewDays.optional(),
  })
  .strict();
export type UpdateCompanyIntegrationDefinition = z.infer<typeof updateCompanyIntegrationDefinitionSchema>;
