import { PageTabBar } from "@/components/PageTabBar";
import { Tabs } from "@/components/ui/tabs";
import { useCloudInstance } from "@/hooks/useCloudInstance";
import { useHiddenSettings } from "@/hooks/useHiddenSettings";
import { useIsInstanceAdmin } from "@/hooks/useIsInstanceAdmin";
import { INSTANCE_SETTINGS_PATH_PREFIX } from "@/lib/instance-settings";
import { useLocation, useNavigate } from "@/lib/router";
import { useForkTranslation } from "@/i18n";
import { useCompany } from "@/context/CompanyContext";
// Fork (read-only Sunucu pages): the same rule as the desktop settings menu (ForkSettingsSidebar).
import { useViewerIsOwnerOrAdmin } from "@/components/departments/setup/useCanSetUpRooms";

const items = [
  { value: "general", label: "General", href: "/company/settings" },
  { value: "export", label: "Export", href: "/company/export" },
  { value: "import", label: "Import", href: "/company/import" },
  { value: "members", label: "Members", href: "/company/settings/members" },
  // Fork (room setup): rooms and who decides what; the label is localized below.
  { value: "rooms", label: "Rooms", href: "/company/settings/rooms" },
  // Fork: every agent's own keys at a glance; the label is localized below.
  { value: "agent-permissions", label: "Agent permissions", href: "/company/settings/agent-permissions" },
  { value: "secrets", label: "Secrets", href: "/company/settings/secrets" },
  { value: "instance-profile", label: "Profile", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/profile` },
  { value: "instance-environments", label: "Environments", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/environments` },
  // Fork: every member's Claude accounts and devices; the instance page is for instance admins.
  { value: "claude-accounts", label: "Claude accounts", href: "/company/settings/claude-accounts" },
  { value: "devices", label: "Devices", href: "/company/settings/devices" },
  { value: "instance-ai-accounts", label: "Devices & Claude accounts", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/ai-accounts` },
  { value: "connections", label: "Connections", href: "/company/settings/connections" },
  { value: "instance-access", label: "Access", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/access` },
  { value: "instance-experimental", label: "Experimental", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/experimental` },
  { value: "instance-plugins", label: "Plugins", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/plugins` },
  { value: "instance-adapters", label: "Adapters", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/adapters` },
] as const;

type CompanySettingsTab = (typeof items)[number]["value"];

/**
 * Fork (read-only Sunucu pages): the server tabs, shown to the company's owners
 * and admins and to the server admin, as in the desktop settings menu; only the
 * server admin changes them. Their fork labels follow the viewer's language.
 */
const serverTabLabelKey: Partial<Record<CompanySettingsTab, string>> = {
  "instance-access": "nav2.settings.items.access",
  "instance-experimental": "nav2.settings.items.experimental",
  "instance-plugins": "nav2.settings.items.plugins",
  "instance-adapters": "nav2.settings.items.adapters",
};

/** Tab values suppressed when their page is operator-hidden. */
const hiddenSettingKeyByTab: Partial<Record<CompanySettingsTab, string>> = {
  export: "company.export",
  import: "company.import",
  members: "company.members",
  secrets: "company.secrets",
  "instance-profile": "instance.profile",
  "instance-environments": "instance.environments",
  "instance-access": "instance.access",
  "instance-experimental": "instance.experimental",
  "instance-plugins": "instance.plugins",
  "instance-adapters": "instance.adapters",
};

export function getCompanySettingsTab(pathname: string): CompanySettingsTab {
  if (pathname.includes("/company/settings/connections")) {
    return "connections";
  }

  if (pathname.includes("/company/settings/agent-permissions")) {
    return "agent-permissions";
  }

  if (pathname.includes("/company/settings/rooms")) {
    return "rooms";
  }

  if (pathname.includes(`${INSTANCE_SETTINGS_PATH_PREFIX}/profile`)) {
    return "instance-profile";
  }

  if (pathname.includes(`${INSTANCE_SETTINGS_PATH_PREFIX}/environments`)) {
    return "instance-environments";
  }

  if (pathname.includes(`${INSTANCE_SETTINGS_PATH_PREFIX}/ai-accounts`)) {
    return "instance-ai-accounts";
  }

  if (pathname.includes("/company/settings/claude-accounts")) {
    return "claude-accounts";
  }

  if (pathname.includes("/company/settings/devices")) {
    return "devices";
  }

  if (pathname.includes(`${INSTANCE_SETTINGS_PATH_PREFIX}/access`)) {
    return "instance-access";
  }

  if (pathname.includes(`${INSTANCE_SETTINGS_PATH_PREFIX}/experimental`)) {
    return "instance-experimental";
  }

  if (pathname.includes(`${INSTANCE_SETTINGS_PATH_PREFIX}/plugins`)) {
    return "instance-plugins";
  }

  if (pathname.includes(`${INSTANCE_SETTINGS_PATH_PREFIX}/adapters`)) {
    return "instance-adapters";
  }

  if (pathname.includes(`${INSTANCE_SETTINGS_PATH_PREFIX}/general`)) {
    return "general";
  }

  if (pathname.includes("/company/settings/environments")) {
    return "instance-environments";
  }

  if (pathname.includes("/company/export")) {
    return "export";
  }

  if (pathname.includes("/company/import")) {
    return "import";
  }

  if (pathname.includes("/company/settings/members") || pathname.includes("/company/settings/access")) {
    return "members";
  }

  if (pathname.includes("/company/settings/invites")) {
    // Invites live on the Members page now; the old URL redirects there.
    return "members";
  }

  if (pathname.includes("/company/settings/secrets")) {
    return "secrets";
  }

  return "general";
}

export function CompanySettingsNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t: forkT } = useForkTranslation();
  const { hidden: hiddenSettings } = useHiddenSettings();
  // Import is floored server-side on cloud-managed instances (403 cloud_managed), so the
  // tab is suppressed there rather than dead-ending.
  const isCloud = Boolean(useCloudInstance());
  // Every device and account across companies: only instance admins get that tab.
  const isInstanceAdmin = useIsInstanceAdmin();
  const { selectedCompanyId } = useCompany();
  const ownerOrAdmin = useViewerIsOwnerOrAdmin(selectedCompanyId);
  const showServerTabs = isInstanceAdmin || ownerOrAdmin === true;
  const activeTab = getCompanySettingsTab(location.pathname);
  const visibleItems = items.filter((item) => {
    if (item.value === "import" && isCloud) return false;
    if (item.value === "instance-ai-accounts" && !isInstanceAdmin) return false;
    if (serverTabLabelKey[item.value] && !showServerTabs) return false;
    const hiddenKey = hiddenSettingKeyByTab[item.value];
    return !hiddenKey || !hiddenSettings.has(hiddenKey);
  });

  function handleTabChange(value: string) {
    const nextTab = visibleItems.find((item) => item.value === value);
    if (!nextTab || nextTab.value === activeTab) return;
    navigate(nextTab.href);
  }

  return (
    <Tabs value={activeTab} onValueChange={handleTabChange}>
      <PageTabBar
        items={visibleItems.map(({ value, label }) => ({
          value,
          label:
            value === "agent-permissions"
              ? forkT("permissions.settingsNav")
              : value === "rooms"
                ? forkT("roomSettings.nav")
                : serverTabLabelKey[value]
                  ? forkT(serverTabLabelKey[value]!)
                  : label,
        }))}
        value={activeTab}
        onValueChange={handleTabChange}
        align="start"
      />
    </Tabs>
  );
}
