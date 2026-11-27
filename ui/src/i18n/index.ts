import i18n, { type InitOptions, type Resource, type TOptions } from "i18next";
import { initReactI18next, useTranslation as useReactI18nextTranslation } from "react-i18next";

import { mergeForkMessages } from "./fork-messages";
import { detectUiLanguage, storeUiLanguage, type UiLanguage } from "./language";
import { DEFAULT_LOCALE, i18nextResources, supportedLocales } from "./locales";

/**
 * Fork screens keep their copy in their own namespace so the upstream
 * 40-locale catalog (which must stay key-identical across every locale) is
 * not touched. Only Turkish and English are maintained; other locales fall
 * back to English.
 */
export const FORK_NAMESPACE = "fork";

/**
 * One file per area under `fork/<lang>/<area>.json`; each file's top-level keys
 * are merged into the fork namespace (area files never share a top-level key).
 */
const forkEn = mergeForkMessages(
  import.meta.glob("./fork/en/*.json", { eager: true, import: "default" }) as Record<string, Record<string, unknown>>,
);
const forkTr = mergeForkMessages(
  import.meta.glob("./fork/tr/*.json", { eager: true, import: "default" }) as Record<string, Record<string, unknown>>,
);

const resources: Resource = Object.fromEntries(
  Object.entries(i18nextResources).map(([locale, bundles]) => [
    locale,
    {
      ...bundles,
      ...(locale === "en" ? { [FORK_NAMESPACE]: forkEn } : {}),
      ...(locale === "tr" ? { [FORK_NAMESPACE]: forkTr } : {}),
    },
  ]),
) as Resource;

const initialLanguage = detectUiLanguage();

const i18nextOptions: InitOptions = {
  resources,
  lng: initialLanguage,
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: supportedLocales,
  ns: ["translation", FORK_NAMESPACE],
  defaultNS: "translation",
  interpolation: { escapeValue: false },
  returnObjects: false,
  initAsync: false,
};

void i18n.use(initReactI18next).init(i18nextOptions).catch((error: unknown) => {
  console.error("Failed to initialize i18next", error);
});

if (typeof document !== "undefined") {
  document.documentElement.lang = initialLanguage;
}

export function t(key: string, options: TOptions = {}) {
  return i18n.t(key, options);
}

/** Switch the interface language for this person and remember it in this browser. */
export async function setUiLanguage(language: UiLanguage) {
  storeUiLanguage(language);
  await i18n.changeLanguage(language);
  if (typeof document !== "undefined") {
    document.documentElement.lang = language;
  }
}

export const useTranslation = useReactI18nextTranslation;

/** Translation hook for fork screens (Turkish and English). */
export function useForkTranslation() {
  return useReactI18nextTranslation(FORK_NAMESPACE);
}

export { i18n };
