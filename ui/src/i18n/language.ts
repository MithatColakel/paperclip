/**
 * Per-person interface language (fork). Turkish and English are maintained;
 * everything else falls back to English. The choice is stored in this
 * browser; a server-side profile preference can later seed it.
 */
export const UI_LANGUAGES = ["tr", "en"] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];

export const UI_LANGUAGE_STORAGE_KEY = "paperclip.uiLanguage";

export function isUiLanguage(value: unknown): value is UiLanguage {
  return value === "tr" || value === "en";
}

export function readStoredUiLanguage(): UiLanguage | null {
  try {
    const value = window.localStorage.getItem(UI_LANGUAGE_STORAGE_KEY);
    return isUiLanguage(value) ? value : null;
  } catch {
    return null;
  }
}

export function storeUiLanguage(language: UiLanguage) {
  try {
    window.localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Private windows or blocked storage: the choice lasts for this page only.
  }
}

export function detectUiLanguage(): UiLanguage {
  if (typeof window === "undefined") return "en";
  const stored = readStoredUiLanguage();
  if (stored) return stored;
  const browser = typeof navigator !== "undefined" ? navigator.language ?? "" : "";
  return browser.toLowerCase().startsWith("tr") ? "tr" : "en";
}
