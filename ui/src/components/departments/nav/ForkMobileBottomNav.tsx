import { useState, type ReactNode } from "react";
import { BadgeCheck, House, Inbox, Menu, MessageCircle, Plus, SquarePen, type LucideIcon } from "lucide-react";
import { NavLink, useLocation } from "@/lib/router";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCompany } from "../../../context/CompanyContext";
import { useDialogActions } from "../../../context/DialogContext";
import { useSidebar } from "../../../context/SidebarContext";
import { useForkTranslation } from "../../../i18n";
// Fork (Kararlarım): with more than one company, "Kararlar" counts and opens every company's decisions.
import { useMyDecisionCounts } from "../../../hooks/useMyDecisionCounts";
import { MY_DECISIONS_PATH } from "../decisions/my-decisions-model";
import { toCompanyRelativePath } from "../../../lib/company-routes";
import { FORK_HOME_PATH } from "../../../lib/fork-home";
import { SIDEBAR_SCROLL_RESET_STATE } from "../../../lib/navigation-scroll";
import { cn } from "../../../lib/utils";
import { FORK_NAV_SHOW_INBOX, isOwnerOrAdminRole } from "./fork-nav-model";
import { useForkShell } from "./useForkShell";

const ITEM_CLASS =
  "relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-md text-(length:--text-nano) font-medium transition-colors";

function ItemIcon({ icon: Icon, active, badge }: { icon: LucideIcon; active?: boolean; badge?: ReactNode }) {
  return (
    <span className="relative">
      <Icon aria-hidden="true" className={cn("h-(--sz-18px) w-(--sz-18px)", active && "stroke-(length:--sw-2_3)")} />
      {badge}
    </span>
  );
}

function CountBadge({ count, light = false }: { count: number; light?: boolean }) {
  if (count <= 0) return null;
  return (
    <Badge
      variant="ghost"
      className={cn(
        "absolute -right-2 -top-2 px-1.5 text-(length:--text-nano) leading-none",
        light ? "border border-border bg-background text-foreground" : "bg-primary text-primary-foreground",
      )}
    >
      {count > 99 ? "99+" : count}
    </Badge>
  );
}

function NavTab({
  to,
  label,
  icon,
  badge,
  alsoActiveOn = [],
}: {
  to: string;
  label: string;
  icon: LucideIcon;
  badge?: ReactNode;
  /** Company-relative pages (and their sub-pages) where the tab also shows as the current one. */
  alsoActiveOn?: readonly string[];
}) {
  const location = useLocation();
  const relative = toCompanyRelativePath(location.pathname);
  const onRelatedPage = alsoActiveOn.some((path) => relative === path || relative.startsWith(`${path}/`));
  return (
    <NavLink
      to={to}
      state={SIDEBAR_SCROLL_RESET_STATE}
      className={({ isActive }) =>
        cn(ITEM_CLASS, isActive || onRelatedPage ? "text-foreground" : "text-muted-foreground hover:text-foreground")
      }
    >
      {({ isActive }) => (
        <>
          <ItemIcon icon={icon} active={isActive || onRelatedPage} badge={badge} />
          <span className="truncate">{label}</span>
        </>
      )}
    </NavLink>
  );
}

/** One thing "+" adds. */
interface NewEntry {
  key: string;
  label: string;
  text: string;
  icon: LucideIcon;
  run: () => void;
}

/**
 * Fork (UI tour A5): the phone's bottom menu inside the fork shell. Ana sayfa
 * opens Bina; Kararlar carries the waiting decisions (with more than one
 * company: every company's, on the Kararlarım page); "+" adds a task straight
 * away while that is the only thing it adds (with a second one, such as "Sorun
 * bildir", it opens a small sheet); the fourth tab is Sohbet for people who may
 * chat, otherwise the inbox; Menü opens the usual drawer.
 */
export function ForkMobileBottomNav({
  visible,
  inboxCount,
  agentChatEnabled,
}: {
  visible: boolean;
  /** Upstream's inbox badge (without approvals inside the fork shell). */
  inboxCount: number;
  agentChatEnabled: boolean;
}) {
  const { t } = useForkTranslation();
  const { selectedCompanyId } = useCompany();
  const { openNewIssue } = useDialogActions();
  const { setSidebarOpen, sidebarOpen } = useSidebar();
  const shell = useForkShell(selectedCompanyId);
  const myDecisions = useMyDecisionCounts();
  const [sheetOpen, setSheetOpen] = useState(false);
  const role = shell.menuRole;
  const chatAllowed = agentChatEnabled && (isOwnerOrAdminRole(role) || role === "decider");
  // "Sorun bildir" joins this list once it is built; until then "+" opens the new task directly.
  const newEntries: NewEntry[] = [
    {
      key: "newTask",
      label: t("nav2.mobile.newTask"),
      text: t("nav2.mobile.newTaskText"),
      icon: SquarePen,
      run: () => openNewIssue(),
    },
  ];
  const onlyEntry = newEntries.length === 1 ? newEntries[0] : null;

  let fourth: ReactNode = null;
  if (role === null && (agentChatEnabled || FORK_NAV_SHOW_INBOX)) {
    // Keeps the bar evenly divided until it is known whether the person may chat.
    fourth = <span aria-hidden="true" />;
  } else if (chatAllowed) {
    fourth = <NavTab to="/chats" label={t("nav2.mobile.chat")} icon={MessageCircle} />;
  } else if (FORK_NAV_SHOW_INBOX) {
    fourth = (
      <NavTab to="/inbox" label={t("nav2.mobile.inbox")} icon={Inbox} badge={<CountBadge count={inboxCount} light />} />
    );
  }
  const columns = fourth ? 5 : 4;

  return (
    <nav
      className="mobile-bottom-nav fixed bottom-0 left-0 right-0 z-30 bg-muted md:hidden pb-(--sz-safe-bottom)"
      data-visible={visible}
      data-fork-mobile-nav=""
      inert={!visible}
      aria-label={t("nav2.mobile.label")}
    >
      <div className="grid h-16 px-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        <NavTab to={FORK_HOME_PATH} label={t("nav2.mobile.home")} icon={House} />
        <NavTab
          to={myDecisions.active ? MY_DECISIONS_PATH : "/decision-center"}
          label={t("nav2.mobile.decisions")}
          icon={BadgeCheck}
          badge={<CountBadge count={myDecisions.active ? myDecisions.total : shell.pendingMine} />}
          // Opening a full card from Kararlarım keeps "Kararlar" as the current tab.
          alsoActiveOn={myDecisions.active ? ["/decision-center"] : []}
        />
        {onlyEntry ? (
          <button
            type="button"
            onClick={onlyEntry.run}
            className={cn(ITEM_CLASS, "text-muted-foreground hover:text-foreground")}
          >
            <ItemIcon icon={Plus} />
            <span className="truncate">{t("nav.newTask")}</span>
          </button>
        ) : (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(true)}
            className={cn(ITEM_CLASS, "text-muted-foreground hover:text-foreground")}
          >
            <ItemIcon icon={Plus} />
            <span className="truncate">{t("nav2.mobile.new")}</span>
          </button>
        )}
        {fourth}
        <button
          type="button"
          aria-expanded={sidebarOpen}
          onClick={() => setSidebarOpen(true)}
          className={cn(ITEM_CLASS, "text-muted-foreground hover:text-foreground")}
        >
          <ItemIcon icon={Menu} />
          <span className="truncate">{t("nav2.mobile.menu")}</span>
        </button>
      </div>

      {onlyEntry ? null : (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent side="bottom" className="rounded-t-2xl pb-(--sz-safe-bottom)">
            <SheetHeader>
              <SheetTitle>{t("nav2.mobile.sheetTitle")}</SheetTitle>
              <SheetDescription>{t("nav2.mobile.sheetText")}</SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-2 px-4 pb-4">
              {newEntries.map((entry) => {
                const Icon = entry.icon;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => {
                      setSheetOpen(false);
                      entry.run();
                    }}
                    className="flex min-h-14 items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-accent"
                  >
                    <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium text-foreground">{entry.label}</span>
                      <span className="text-xs text-muted-foreground">{entry.text}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </nav>
  );
}
