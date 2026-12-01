/**
 * Fork (finance, owner request 2026-11-30): "Bu tokenların girilme işini panelde direktif olarak yazalım. Nasıl
 * girileceği açıklansın. Projelerde zorunlu olmasın ama eklenmek istediğinde bildirilsin." One connection guide per
 * service that needs a key or a device, as data (doc/business-finance.md §7.7): what the source brings, who creates the
 * key (the role at the provider), the steps at the provider, the steps in Paperclip, the safety lines, and that
 * connecting is optional. "Kaynak ekle", the marketing room's "Bilgiler" tab and the connection card's money block all
 * show the same guide ("Nasıl bağlanır?", `ConnectionGuideDisclosure`).
 *
 * Every line is an i18n key of the fork namespace. The provider steps reuse the texts the connection flows already
 * show (`finance.key.s1.*` for Adapty, `finance.device.provider_user.*` for Apple Ads, `financeAttribution.key.s1.*` for
 * AppsFlyer); a Paperclip step names the real button or step through `refs` (other i18n keys), so the guide always says
 * what the screen says. Adding a service is data only: one entry here and its strings in `finance-guides.json`; a
 * service without an entry shows no guide. Fork (finance) AdMob/DigitalOcean (doc §8.10, §8.11): AdMob (the owner's own
 * Google Cloud client and "Google'a bağlan", `financeAdmob.key.s1.*`) and DigitalOcean (a billing:read token with an
 * expiry, `financeDigitalocean.key.s1.*`) are guides like the others, kept out of the marketing room (`marketing: false`:
 * AdMob is company income, DigitalOcean a server cost).
 */
import { BUSINESS_SOURCE_SERVICES } from "@paperclipai/shared";

/** One line of a guide: an i18n key, and the placeholders filled from other i18n keys (button and step labels). */
export interface GuideLine {
  key: string;
  refs?: Readonly<Record<string, string>>;
}

export interface ConnectionGuide {
  /** The Finans service key (`BUSINESS_SOURCE_SERVICES`). */
  service: string;
  /** Shown in the marketing room's "Bağlantılar ve veriler" while the company has not connected it. */
  marketing: boolean;
  /** How the connection works, in one line (the two ways of Kaynaklar's "Bir kaynak nasıl bağlanır"). */
  how: GuideLine;
  brings: GuideLine;
  /** Who creates the key or the user at the provider, by role. */
  who: GuideLine;
  /** The steps at the provider, in order. */
  provider: readonly GuideLine[];
  /** The steps in Paperclip, in order (Finans › Kaynaklar › Kaynak ekle → … → "Dene" or "Kontrol et"). */
  paperclip: readonly GuideLine[];
  safety: readonly GuideLine[];
}

const KEY_WAY: GuideLine = { key: "financeGuides.how", refs: { title: "finance.sources.howTo.keyTitle", text: "finance.sources.howTo.keyText" } };
const DEVICE_WAY: GuideLine = {
  key: "financeGuides.how",
  refs: { title: "finance.sources.howTo.deviceTitle", text: "finance.sources.howTo.deviceText" },
};

const OPEN_ADD: GuideLine = { key: "financeGuides.steps.openAdd", refs: { add: "finance.add.title" } };
const CHOOSE: GuideLine = { key: "financeGuides.steps.chooseService" };
const SUBMIT: GuideLine = { key: "financeGuides.steps.submit", refs: { submit: "finance.add.submit" } };
const PASTE_KEY: GuideLine = { key: "financeGuides.steps.pasteKey", refs: { fresh: "finance.key.s2.fresh", save: "finance.key.s2.save" } };
const TEST: GuideLine = { key: "financeGuides.steps.test", refs: { test: "finance.key.s3.run" } };
const FILL: GuideLine = { key: "financeGuides.steps.fill", refs: { start: "finance.key.s4.start" } };

const STEP_TEST_PROJECTS: GuideLine = { key: "financeGuides.steps.checkProjects" };

const NO_CHAT: GuideLine = { key: "financeGuides.safety.noChat" };
const NO_AGENT: GuideLine = { key: "financeGuides.safety.noAgent" };
const VAULT: GuideLine = { key: "financeGuides.safety.vault" };

export const CONNECTION_GUIDES: readonly ConnectionGuide[] = [
  {
    service: "adapty",
    marketing: true,
    how: KEY_WAY,
    brings: { key: "finance.card.brings.adapty" },
    who: { key: "financeGuides.who.adapty" },
    provider: [{ key: "finance.key.s1.a1Generic" }, { key: "finance.key.s1.a2" }, { key: "finance.key.s1.a3" }],
    paperclip: [OPEN_ADD, CHOOSE, SUBMIT, PASTE_KEY, TEST, FILL],
    safety: [NO_CHAT, NO_AGENT, VAULT],
  },
  {
    service: "apple_ads",
    marketing: true,
    how: DEVICE_WAY,
    brings: { key: "finance.card.brings.apple_ads" },
    who: { key: "financeGuides.who.apple_ads" },
    provider: [
      { key: "financeGuides.apple.ownMac" },
      { key: "finance.device.provider_user.i1Generic" },
      { key: "finance.device.provider_user.i2" },
      { key: "finance.device.provider_user.i3" },
      { key: "finance.device.provider_user.i4" },
      { key: "finance.device.provider_user.note" },
    ],
    paperclip: [
      OPEN_ADD,
      CHOOSE,
      SUBMIT,
      { key: "financeGuides.steps.chooseDevice", refs: { step: "finance.device.choose_device.title", start: "finance.device.choose_device.start" } },
      { key: "financeGuides.steps.deviceRuns", refs: { step: "finance.device.public_key.title" } },
      { key: "financeGuides.steps.providerUser", refs: { step: "finance.device.provider_user.title", done: "finance.device.provider_user.done" } },
      { key: "financeGuides.steps.deviceIds", refs: { step: "finance.device.device_ids.title" } },
      { key: "financeGuides.steps.check", refs: { step: "finance.device.check.title" } },
    ],
    safety: [NO_CHAT, NO_AGENT, { key: "financeGuides.safety.device" }],
  },
  {
    service: "appsflyer",
    marketing: true,
    how: KEY_WAY,
    brings: { key: "finance.card.brings.appsflyer" },
    who: { key: "financeAttribution.key.s1.a1" },
    provider: [
      { key: "financeAttribution.key.s1.a2" },
      { key: "financeGuides.appsflyer.menu" },
      { key: "financeAttribution.key.s1.a3" },
      { key: "financeAttribution.key.s1.a4" },
      { key: "financeAttribution.key.side.roi" },
    ],
    paperclip: [
      OPEN_ADD,
      CHOOSE,
      { key: "financeGuides.steps.appId", refs: { field: "financeAttribution.add.appId" } },
      SUBMIT,
      PASTE_KEY,
      TEST,
      FILL,
      { key: "financeAttribution.key.s1.a5" },
    ],
    safety: [NO_CHAT, NO_AGENT, VAULT, { key: "financeAttribution.key.side.r4" }],
  },
  {
    service: "admob",
    marketing: false,
    how: { key: "financeGuides.how", refs: { title: "finance.sources.howTo.keyTitle", text: "financeAdmob.guide.how" } },
    brings: { key: "finance.card.brings.admob" },
    who: { key: "financeAdmob.guide.who" },
    provider: [
      { key: "financeAdmob.key.s1.a1" },
      { key: "financeAdmob.key.s1.a2" },
      { key: "financeAdmob.key.s1.a3" },
      { key: "financeAdmob.key.s1.a4" },
      { key: "financeAdmob.key.s1.a5" },
    ],
    paperclip: [
      OPEN_ADD,
      CHOOSE,
      { key: "financeGuides.steps.admobAppId", refs: { field: "financeAdmob.add.appId" } },
      SUBMIT,
      {
        key: "financeGuides.steps.googleConnect",
        refs: { clientId: "financeAdmob.key.s2.clientId", clientSecret: "financeAdmob.key.s2.clientSecret", connect: "financeAdmob.key.s2.connect" },
      },
      TEST,
      FILL,
      { key: "financeAdmob.key.s1.a6" },
    ],
    safety: [NO_CHAT, NO_AGENT, VAULT, { key: "financeAdmob.key.side.r4" }],
  },
  {
    service: "digitalocean",
    marketing: false,
    how: KEY_WAY,
    brings: { key: "finance.card.brings.digitalocean" },
    who: { key: "financeDigitalocean.key.s1.a1" },
    provider: [
      { key: "financeDigitalocean.key.s1.a2" },
      { key: "financeDigitalocean.key.s1.a3" },
      { key: "financeDigitalocean.key.s1.a4" },
    ],
    paperclip: [
      OPEN_ADD,
      { key: "financeGuides.steps.chooseShared", refs: { shared: "financeDigitalocean.add.sharedName" } },
      { key: "financeGuides.steps.doProjects", refs: { field: "financeDigitalocean.add.projects" } },
      SUBMIT,
      {
        key: "financeGuides.steps.pasteKeyExpiry",
        refs: { fresh: "finance.key.s2.fresh", expiry: "finance.key.s2.expiry", save: "finance.key.s2.save" },
      },
      TEST,
      STEP_TEST_PROJECTS,
      FILL,
    ],
    safety: [NO_CHAT, NO_AGENT, VAULT, { key: "financeDigitalocean.key.side.r4" }],
  },
];

/** The guide of a service, or null for a service without one (manual and internal sources need no connection). */
export function connectionGuide(service: string | null | undefined, guides: readonly ConnectionGuide[] = CONNECTION_GUIDES): ConnectionGuide | null {
  if (!service) return null;
  return guides.find((guide) => guide.service === service) ?? null;
}

/** The services the marketing room offers while the company has not connected them, in the guides' order. */
export function marketingGuideServices(guides: readonly ConnectionGuide[] = CONNECTION_GUIDES): string[] {
  return guides.filter((guide) => guide.marketing).map((guide) => guide.service);
}

/** Every line of a guide, in the order the disclosure shows them. */
export function guideLines(guide: ConnectionGuide): GuideLine[] {
  return [guide.how, guide.brings, guide.who, ...guide.provider, ...guide.paperclip, ...guide.safety];
}

/** Every i18n key a guide reads, its lines' and their refs'. */
export function guideKeys(guide: ConnectionGuide): string[] {
  return [...new Set(guideLines(guide).flatMap((line) => [line.key, ...Object.values(line.refs ?? {})]))];
}

/** The service's name as Finans writes it ("Apple Ads"), the same in both languages. */
export function guideServiceName(service: string): string {
  const meta = (BUSINESS_SOURCE_SERVICES as Readonly<Record<string, { tr: string } | undefined>>)[service];
  return meta?.tr ?? service;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A line in the UI language: its refs resolved first, the service's name always available as `{{service}}`. */
export function guideLineText(line: GuideLine, t: Translate, serviceName: string): string {
  const values: Record<string, string> = { service: serviceName };
  for (const [name, key] of Object.entries(line.refs ?? {})) values[name] = t(key);
  return t(line.key, values);
}
