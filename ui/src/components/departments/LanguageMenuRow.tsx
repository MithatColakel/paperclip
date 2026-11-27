import { Languages } from "lucide-react";
import { setUiLanguage, useForkTranslation } from "../../i18n";
import { UI_LANGUAGES, type UiLanguage } from "../../i18n/language";
import { cn } from "../../lib/utils";

/**
 * Language row for the bottom-left account menu (fork): Türkçe / English.
 * The choice is per person and only changes this person's screens.
 */
export function LanguageMenuRow() {
  const { t, i18n } = useForkTranslation();
  const current: UiLanguage = i18n.language === "tr" ? "tr" : "en";

  return (
    <div
      className="flex h-(--profile-popover-row-height) w-full items-center gap-(--profile-popover-row-gap) rounded-lg px-2.5 text-(length:--text-compact) font-medium text-foreground"
      title={t("language.note")}
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
        <Languages className="size-4" aria-hidden="true" />
      </span>
      <span className="shrink-0">{t("language.label")}</span>
      <span className="ml-auto flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5" role="group" aria-label={t("language.label")}>
        {UI_LANGUAGES.map((language) => {
          const active = language === current;
          return (
            <button
              key={language}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (!active) void setUiLanguage(language);
              }}
              className={cn(
                "rounded px-2 py-0.5 text-xs font-medium transition-colors",
                active ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`language.${language}`)}
            </button>
          );
        })}
      </span>
    </div>
  );
}
