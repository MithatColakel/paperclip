import { useQuery } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import { accessApi } from "../../../api/access";
import { isInstanceAdminAccess } from "../../../hooks/useIsInstanceAdmin";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";

/**
 * Fork (read-only Sunucu pages, owner decision 2026-12-03): the settings menu's
 * Sunucu group (Erişim, Eklentiler, Adaptörler, Deneysel) is shown to the
 * company's owners and admins too, but only the server admin (an instance
 * admin or the local board) changes those pages. Everyone else sees them
 * read-only, and the server shows them nothing of a company they do not
 * belong to.
 */
export interface ServerSettingsAccess {
  /** True once the board access snapshot (`GET /cli-auth/me`) answered or failed. */
  loaded: boolean;
  /** Whether the viewer is the server admin, who may change these pages. */
  canChange: boolean;
}

/**
 * Whether the viewer may change the Sunucu pages, from the same board access
 * snapshot `useIsInstanceAdmin` reads. Until it is known the pages stay
 * read-only, so nobody can press a control the server would refuse. Only
 * decides what to offer; the server stays the judge.
 */
export function useServerSettingsAccess(): ServerSettingsAccess {
  const boardAccess = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    retry: false,
    staleTime: 30_000,
  });
  return {
    loaded: boardAccess.isSuccess || boardAccess.isError,
    canChange: isInstanceAdminAccess(boardAccess.data),
  };
}

/** What the read-only note adds to its first line. */
export type ServerSettingsReadOnlyScope = "access" | "plugins";

/**
 * The note at the top of a Sunucu page the viewer may only read: who changes
 * it and, where the page holds company data, that only the viewer's own
 * companies appear.
 */
export function ServerSettingsReadOnlyNote({ scope }: { scope?: ServerSettingsReadOnlyScope }) {
  const { t } = useForkTranslation();
  return (
    <div
      role="note"
      data-testid="server-settings-read-only"
      className="flex max-w-3xl items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground"
    >
      <Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="space-y-1">
        <p>{t("nav2.settings.serverReadOnly.note")}</p>
        {scope === "access" ? (
          <p className="text-muted-foreground">{t("nav2.settings.serverReadOnly.accessScope")}</p>
        ) : null}
        {scope === "plugins" ? (
          <p className="text-muted-foreground">{t("nav2.settings.serverReadOnly.pluginScope")}</p>
        ) : null}
      </div>
    </div>
  );
}
