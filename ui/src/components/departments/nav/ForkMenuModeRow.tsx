import { PanelLeft } from "lucide-react";
import { useCompany } from "../../../context/CompanyContext";
import { useForkTranslation } from "../../../i18n";
import { useForkShellActive } from "../../../lib/fork-home";
import { cn } from "../../../lib/utils";
import { defaultMenuMode, type ForkMenuMode } from "./fork-nav-model";
import { useForkShell } from "./useForkShell";

const MODES: readonly ForkMenuMode[] = ["simple", "full"];

/**
 * Fork (UI tour A2, plan §2.2): "Menü: Sade / Tam" in the account menu. The
 * choice is this person's, kept in this browser; picking the role's own
 * default forgets the choice. Renders nothing outside the fork shell.
 */
export function ForkMenuModeRow() {
  // The account menu also renders outside the fork shell (its own tests, other shells): nothing is read there.
  return useForkShellActive() ? <MenuModeRow /> : null;
}

function MenuModeRow() {
  const { t } = useForkTranslation();
  const { selectedCompanyId } = useCompany();
  const shell = useForkShell(selectedCompanyId);
  if (!shell.active || !shell.userId) return null;

  return (
    <div
      className="flex h-(--profile-popover-row-height) w-full items-center gap-(--profile-popover-row-gap) rounded-lg px-2.5 text-(length:--text-compact) font-medium text-foreground"
      title={t("nav2.menuMode.note")}
      data-testid="fork-menu-mode-row"
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
        <PanelLeft className="size-4" aria-hidden="true" />
      </span>
      <span className="shrink-0">{t("nav2.menuMode.label")}</span>
      <span
        className="ml-auto flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5"
        role="group"
        aria-label={t("nav2.menuMode.label")}
      >
        {MODES.map((mode) => {
          const active = shell.menuMode === mode;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (active) return;
                // The role's own default needs no stored choice.
                shell.setMenuMode(mode === defaultMenuMode(shell.role) ? null : mode);
              }}
              className={cn(
                "rounded px-2 py-0.5 text-xs font-medium transition-colors",
                active ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`nav2.menuMode.${mode}`)}
            </button>
          );
        })}
      </span>
    </div>
  );
}
