import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Cpu,
  Download,
  FlaskConical,
  Key,
  KeyRound,
  Laptop,
  LayoutGrid,
  Link2,
  MonitorCog,
  Puzzle,
  ServerCog,
  Shield,
  SlidersHorizontal,
  Upload,
  UserRoundCog,
  UserRoundPen,
  Users,
} from "lucide-react";
import type { PluginRecord } from "@paperclipai/shared";
import { NavLink } from "@/lib/router";
import { departmentsApi } from "../../../api/departments";
import { useCompany } from "../../../context/CompanyContext";
import { useForkTranslation } from "../../../i18n";
import { FORK_HOME_PATH } from "../../../lib/fork-home";
import { INSTANCE_SETTINGS_PATH_PREFIX } from "../../../lib/instance-settings";
import { SIDEBAR_SCROLL_RESET_STATE } from "../../../lib/navigation-scroll";
import { queryKeys } from "../../../lib/queryKeys";
import { ContextualSidebarFrame } from "../../ContextualSidebarFrame";
import { SidebarNavItem } from "../../SidebarNavItem";
import { SidebarSection } from "../../SidebarSection";
import { primarySidebarStyles } from "../../primary-sidebar-styles";
import { useViewerIsOwnerOrAdmin } from "../setup/useCanSetUpRooms";

/** A company settings page a plugin adds (upstream's `companySettingsPage` slots). */
export interface ForkSettingsPluginPage {
  pluginKey: string;
  id: string;
  displayName: string;
  routePath?: string | null;
}

/** What the upstream settings sidebar already worked out: the same visibility rules, unchanged. */
export interface ForkSettingsSidebarProps {
  /** Upstream's hidden-settings rule (`useHiddenSettings`). */
  showPage: (pageKey: string) => boolean;
  showPlugins: boolean;
  /** Instance admins (and the local board): "Bütün cihazlar ve hesaplar", as upstream. */
  isInstanceAdmin: boolean;
  /** Import is refused on cloud-managed instances, so its row stays hidden there. */
  isCloud: boolean;
  joinRequests: number;
  pluginPages: readonly ForkSettingsPluginPage[];
  plugins: readonly PluginRecord[];
}

/**
 * Fork (UI tour A4): the settings menu in four groups — Kişisel, Şirket,
 * Çalıştırma and Sunucu (the company's owners and admins and the instance
 * admins; Paperclip showed these rows to every board member) — with Turkish
 * and English names. "Uygulamaya dön" opens Bina, and "Odalar" carries a "Kur"
 * chip for owners and admins while the company has no rooms. Addresses and
 * Paperclip's rules for hidden pages stay as they are.
 */
export function ForkSettingsSidebar({
  showPage,
  showPlugins,
  isInstanceAdmin,
  isCloud,
  joinRequests,
  pluginPages,
  plugins,
}: ForkSettingsSidebarProps) {
  const { t } = useForkTranslation();
  const { selectedCompanyId } = useCompany();
  const companyId = selectedCompanyId ?? "";
  const rooms = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
    staleTime: 60_000,
  });
  const roomsMissing = rooms.data?.enabled === false;
  // "Sunucu" (owner decision 2026-12-03): the company's owners and admins see these pages, read-only unless
  // they are the server admin; nobody sees another company's data there.
  const ownerOrAdmin = useViewerIsOwnerOrAdmin(selectedCompanyId);
  const showServerGroup = isInstanceAdmin || ownerOrAdmin === true;
  // Fork (2026-12-03): only people who can set the rooms up see the "Kur" chip.
  const showSetUpChip = roomsMissing && (isInstanceAdmin || ownerOrAdmin === true);
  const label = (key: string) => t(`nav2.settings.items.${key}`);
  const settingsPrefix = INSTANCE_SETTINGS_PATH_PREFIX;
  const showProfile = showPage("instance.profile");
  const routedPluginPages = pluginPages.filter((slot) => slot.routePath);

  return (
    <ContextualSidebarFrame
      surface="settings"
      title={t("nav2.settings.label")}
      showHeader={false}
      className={primarySidebarStyles.surface}
    >
      <div data-slot="settings-sidebar-header" className="flex h-(--sz-60px) shrink-0 items-center px-3">
        <div data-slot="settings-back-group" className={`${primarySidebarStyles.group} w-full`}>
          <SidebarNavItem to={FORK_HOME_PATH} label={t("nav2.settings.back")} icon={ArrowLeft} />
        </div>
      </div>
      <nav
        aria-label={t("nav2.settings.label")}
        data-slot="contextual-sidebar-nav"
        data-fork-settings-nav=""
        className={primarySidebarStyles.nav}
      >
        {showProfile ? (
          <SidebarSection label={t("nav2.settings.groups.personal")}>
            <SidebarNavItem to={`${settingsPrefix}/profile`} label={label("profile")} icon={UserRoundPen} end />
          </SidebarSection>
        ) : null}

        <SidebarSection label={t("nav2.settings.groups.company")}>
          <SidebarNavItem to="/company/settings" label={label("general")} icon={SlidersHorizontal} end />
          {showPage("company.members") ? (
            <SidebarNavItem
              to="/company/settings/members"
              label={label("members")}
              icon={Users}
              badge={joinRequests}
              end
            />
          ) : null}
          <SidebarNavItem
            to="/company/settings/rooms"
            label={label("rooms")}
            icon={LayoutGrid}
            // A slimmer chip than SidebarNavItem's text badge, so "Odalar" keeps its full name.
            trailing={
              showSetUpChip ? (
                <span
                  data-testid="settings-rooms-setup-chip"
                  className="ml-auto shrink-0 rounded bg-amber-100 px-1 py-0.5 text-(length:--text-nano) font-medium leading-none text-amber-800 dark:bg-amber-900/30 dark:text-amber-400"
                >
                  {t("nav2.settings.setUpChip")}
                </span>
              ) : undefined
            }
            trailingLabel={showSetUpChip ? t("nav2.settings.setUpChipLabel") : undefined}
            end
          />
          <SidebarNavItem
            to="/company/settings/agent-permissions"
            label={label("agentPermissions")}
            icon={Key}
            end
          />
          {routedPluginPages.map((slot) => (
            <SidebarNavItem
              key={`${slot.pluginKey}:${slot.id}`}
              to={`/company/settings/${slot.routePath}`}
              label={slot.displayName}
              icon={Puzzle}
              end
            />
          ))}
          {showPage("company.secrets") ? (
            <SidebarNavItem to="/company/settings/secrets" label={label("secrets")} icon={KeyRound} end />
          ) : null}
          <SidebarNavItem to="/company/settings/connections" label={label("connections")} icon={Link2} end />
          {showPage("company.export") ? (
            <SidebarNavItem to="/company/export" label={label("export")} icon={Download} />
          ) : null}
          {!isCloud && showPage("company.import") ? (
            <SidebarNavItem to="/company/import" label={label("import")} icon={Upload} end />
          ) : null}
        </SidebarSection>

        <SidebarSection label={t("nav2.settings.groups.running")}>
          <SidebarNavItem to="/company/settings/claude-accounts" label={label("claudeAccounts")} icon={UserRoundCog} end />
          <SidebarNavItem to="/company/settings/devices" label={label("devices")} icon={Laptop} end />
          {showPage("instance.environments") ? (
            <SidebarNavItem to={`${settingsPrefix}/environments`} label={label("environments")} icon={MonitorCog} end />
          ) : null}
        </SidebarSection>

        {showServerGroup ? (
          <SidebarSection label={t("nav2.settings.groups.server")}>
            {showPage("instance.access") ? (
              <SidebarNavItem to={`${settingsPrefix}/access`} label={label("access")} icon={Shield} end />
            ) : null}
            {showPlugins ? <SidebarNavItem to={`${settingsPrefix}/plugins`} label={label("plugins")} icon={Puzzle} /> : null}
            {showPlugins && plugins.length > 0 ? (
              <div className="ml-4 mt-1 flex flex-col gap-0.5 border-l border-border/70 pl-3">
                {plugins.map((plugin) => (
                  <NavLink
                    key={plugin.id}
                    to={`${settingsPrefix}/plugins/${plugin.id}`}
                    state={SIDEBAR_SCROLL_RESET_STATE}
                    className={({ isActive }) =>
                      [
                        "rounded-md px-2 py-1.5 text-xs transition-colors",
                        isActive
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                      ].join(" ")
                    }
                  >
                    {plugin.manifestJson.displayName ?? plugin.packageName}
                  </NavLink>
                ))}
              </div>
            ) : null}
            {showPage("instance.adapters") ? (
              <SidebarNavItem to={`${settingsPrefix}/adapters`} label={label("adapters")} icon={Cpu} />
            ) : null}
            {showPage("instance.experimental") ? (
              <SidebarNavItem to={`${settingsPrefix}/experimental`} label={label("experimental")} icon={FlaskConical} />
            ) : null}
            {isInstanceAdmin ? (
              <SidebarNavItem to={`${settingsPrefix}/ai-accounts`} label={label("allDevices")} icon={ServerCog} end />
            ) : null}
          </SidebarSection>
        ) : null}
      </nav>
    </ContextualSidebarFrame>
  );
}
