import { useEffect, useId, useState, type ReactNode } from "react";
import {
  Activity,
  BadgeCheck,
  Boxes,
  ChartLine,
  CheckCheck,
  Building2,
  ChevronRight,
  CircleCheck,
  Clapperboard,
  ClipboardList,
  DollarSign,
  FolderOpen,
  GitBranch,
  History,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  Layers,
  ListChecks,
  Map as MapIcon,
  MessageCircle,
  MessagesSquare,
  MoreHorizontal,
  Package,
  Repeat,
  Search,
  SquarePen,
  Target,
  Unplug,
  Users,
} from "lucide-react";
import type { AttentionFeed, DepartmentSummary } from "@paperclipai/shared";
import { useLocation } from "@/lib/router";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PluginSlotOutlet } from "@/plugins/slots";
import { PluginLauncherOutlet } from "@/plugins/launchers";
import { useForkTranslation } from "../../../i18n";
// Fork (Kararlarım): the person's decisions in every company, counted once a minute.
import { useMyDecisionCounts } from "../../../hooks/useMyDecisionCounts";
import { useRequestCounts } from "../../../hooks/useRequestCounts";
import { MY_DECISIONS_PATH } from "../decisions/my-decisions-model";
// Fork (finance): the "Finans" row, "Finans'ı kur" and the agent-costs row (doc/business-finance.md §11.2).
import { useBusinessFinanceAccess } from "../../../hooks/useBusinessFinanceAccess";
import { agentCostsLabelOn, financeMenuTarget, financeSetupTarget } from "../finance/finance-model";
import { toCompanyRelativePath } from "../../../lib/company-routes";
import { FORK_HOME_PATH, UPSTREAM_HOME_PATH } from "../../../lib/fork-home";
import { cn, SIDEBAR_RAIL_HIDDEN_LABEL } from "../../../lib/utils";
import { SidebarCompanyMenu } from "../../SidebarCompanyMenu";
import { SidebarNavItem, useSidebarNavExpanded } from "../../SidebarNavItem";
import { SidebarSection } from "../../SidebarSection";
import { SidebarStarredProjects } from "../../SidebarStarredProjects";
import { primarySidebarStyles } from "../../primary-sidebar-styles";
import { SystemAlertsNavItem } from "../decisions/links/SystemAlerts";
import { ROOMS_SETUP_PATH } from "../setup/useCanSetUpRooms";
import {
  FORK_NAV_SHOW_INBOX,
  forkMenuPlan,
  inboxBadgeView,
  isMoreRoute,
  type ForkMenuRow,
} from "./fork-nav-model";
import type { ForkShell } from "./useForkShell";

/** What the upstream sidebar already computed (flags, badges, plugin context); the fork menu reuses it. */
export interface ForkSidebarUpstream {
  inboxBadge: { inbox: number; failedRuns: number };
  /** Upstream's Combined Inbox + Task List flag: the inbox is a view of Tasks and its badge rides there. */
  combinedInboxTasks: boolean;
  agentChatEnabled: boolean;
  showWorkspacesLink: boolean;
  showStatusCards: boolean;
  showGoalsLink: boolean;
  showCases: boolean;
  /** The old Decisions page (experimental flag); with rooms it is "Sistem uyarıları". */
  showDecisions: boolean;
  forkSystemAlerts: boolean;
  attentionFeed: AttentionFeed | null | undefined;
  attentionCount: number;
  conferenceRoomChatEnabled: boolean;
  pluginContext: { companyId: string | null; companyPrefix: string | null };
  /** The collapsed icon rail. */
  rail: boolean;
  onNewTask: () => void;
}

function RoomIcon({ color }: { color: string | null }) {
  return (
    <span aria-hidden="true" className="flex size-4 items-center justify-center">
      <span
        className="size-2.5 rounded-full bg-muted-foreground"
        style={color ? { backgroundColor: color } : undefined}
      />
    </span>
  );
}

/**
 * A light count after a menu row's label (a room's waiting decisions, the
 * inbox's unread items). Screen readers hear the count with its noun ("2 karar
 * bekliyor"), not a bare number; the icon rail shows a dot instead (`badge`).
 */
function LightCount({ count, noun }: { count: number; noun: string }) {
  return (
    <Badge
      variant="ghost"
      data-slot="fork-nav-light-count"
      className="ml-auto shrink-0 bg-muted px-1.5 text-(length:--text-nano) leading-none text-muted-foreground"
    >
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{`${count} ${noun}`}</span>
    </Badge>
  );
}

/** Long room names wrap onto a second line instead of being cut ("Pazarlama ve Büyüme"). */
const ROOM_LABEL_CLASS = "line-clamp-2 whitespace-normal";

const ROW_CLASS =
  "flex items-center gap-2.5 mx-2 rounded-lg px-2 py-1.5 pointer-coarse:py-1 text-(length:--text-compact) font-medium text-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";

/**
 * Fork (UI tour A2, UX list A): the company shell's left menu. Decisions first,
 * then Bina, the roadmap, the agents' work, the inbox (for now), chat, the
 * plugins' rows (Mac Fleet) and the rooms with their waiting decisions.
 * Paperclip's other pages wait in a collapsed "Daha fazla" group for owners and
 * admins, at their usual addresses. Everyone else gets the simple menu.
 */
export function ForkSidebar({
  shell,
  upstream,
  children,
}: {
  shell: ForkShell;
  upstream: ForkSidebarUpstream;
  children?: ReactNode;
}) {
  const { t } = useForkTranslation();
  const location = useLocation();
  // Fork (finance): Finans access in this company; while it is unknown none of its rows show.
  const { access: financeAccess } = useBusinessFinanceAccess(shell.companyId);
  const financeTarget = financeMenuTarget(financeAccess);
  const financeSetup = financeSetupTarget(financeAccess);
  const agentCosts = agentCostsLabelOn(financeAccess);
  // Fork (finance): /costs and /finance count as "Daha fazla" pages only while their row is in that group.
  const onMoreRoute = isMoreRoute(toCompanyRelativePath(location.pathname), {
    agentCosts,
    financeSetup: financeSetup !== null,
  });
  const [moreOpen, setMoreOpen] = useState(onMoreRoute);
  const moreId = useId();
  // The icon rail, exactly as SidebarNavItem decides it (a takeover keeps full labels).
  const forceExpanded = useSidebarNavExpanded();
  const rail = upstream.rail && !forceExpanded;
  const myDecisions = useMyDecisionCounts();
  // Fork (Talepler, 2026-12-04): requests waiting for the signed-in person (the menu count is the first version's only notice).
  const requestCounts = useRequestCounts(shell.companyId);

  // Opening one of the pages under "Daha fazla" (a link, the palette, the back button) shows where it is.
  useEffect(() => {
    if (onMoreRoute) setMoreOpen(true);
  }, [onMoreRoute]);

  const plan = forkMenuPlan<DepartmentSummary>({
    role: shell.menuRole,
    mode: shell.menuMode,
    rooms: shell.rooms,
    hasRooms: shell.hasRooms,
    userId: shell.userId,
    agentChatEnabled: upstream.agentChatEnabled,
    showInbox: FORK_NAV_SHOW_INBOX,
    showFinance: financeTarget !== null,
  });
  const full = plan.rows.includes("plugins");
  const inbox = inboxBadgeView(upstream.inboxBadge);
  // Upstream's Combined Inbox + Task List flag makes the inbox a view of Tasks: the "Görevler" row then
  // stands in the inbox's place, with its count, instead of hiding under "Daha fazla".
  const tasksRowInMain = upstream.combinedInboxTasks && plan.rows.includes("inbox");
  const tasksWithInboxBadge = (
    <SidebarNavItem
      to="/issues"
      label={t("nav.tasks")}
      icon={CircleCheck}
      badge={upstream.inboxBadge.inbox}
      badgeLabel={t("nav2.badge.unread")}
      badgeTone={upstream.inboxBadge.failedRuns > 0 ? "danger" : "default"}
      alert={upstream.inboxBadge.failedRuns > 0}
    />
  );

  const rowNode = (row: ForkMenuRow): ReactNode => {
    switch (row) {
      case "decisionCenter":
        return (
          <SidebarNavItem
            key={row}
            to="/decision-center"
            label={t("nav.decisionCenter")}
            icon={BadgeCheck}
            badge={shell.pendingMine}
            badgeLabel={t("nav2.badge.decisions")}
          />
        );
      case "requests":
        return (
          <SidebarNavItem
            key={row}
            to="/requests"
            label={t("nav.requests")}
            icon={ClipboardList}
            badge={requestCounts.waitingOnMe}
            badgeLabel={t("requests.badge")}
          />
        );
      case "building":
        return <SidebarNavItem key={row} to={FORK_HOME_PATH} label={t("nav.building")} icon={Building2} />;
      case "roadmap":
        return <SidebarNavItem key={row} to="/roadmap" label={t("nav.roadmap")} icon={MapIcon} />;
      case "finance":
        // Fork (finance): owners open their first Finans page (Genel bakış once it exists), marketing deciders Bütçe.
        return financeTarget ? (
          <SidebarNavItem key={row} to={financeTarget} label={t("finance.nav.menuRow")} icon={ChartLine} />
        ) : null;
      case "agentWork":
        return <SidebarNavItem key={row} to="/agent-work" label={t("nav.agentWork")} icon={Activity} />;
      case "inbox":
        if (tasksRowInMain) return <div key={row} className="contents">{tasksWithInboxBadge}</div>;
        return (
          <SidebarNavItem
            key={row}
            to="/inbox"
            label={t("nav.inbox")}
            icon={Inbox}
            // Red count while a run failed; otherwise a light count, which the icon rail shows as a dot.
            badge={inbox && (inbox.tone === "danger" || rail) ? inbox.count : undefined}
            badgeTone={inbox?.tone === "danger" ? "danger" : "default"}
            badgeLabel={t("nav2.badge.unread")}
            alert={upstream.inboxBadge.failedRuns > 0}
            trailing={
              inbox?.tone === "light" && !rail ? <LightCount count={inbox.count} noun={t("nav2.badge.unread")} /> : undefined
            }
          />
        );
      case "creative":
        return <SidebarNavItem key={row} to="/creative" label={t("nav.creative")} icon={Clapperboard} />;
      case "routines":
        return <SidebarNavItem key={row} to="/routines" label={t("nav.routines")} icon={Repeat} />;
      case "chat":
        return <SidebarNavItem key={row} to="/chats" label={t("nav.chat")} icon={MessageCircle} />;
      case "plugins":
        // The plugins' own rows (Mac Fleet), with Paperclip's slots unchanged.
        return (
          <div key={row} className="contents">
            <PluginSlotOutlet
              errorBehavior="hidden"
              slotTypes={["sidebar"]}
              context={upstream.pluginContext}
              className="flex flex-col gap-0.5"
              itemClassName="text-(length:--text-compact) font-medium"
              missingBehavior="placeholder"
            />
            <PluginLauncherOutlet
              errorBehavior="hidden"
              placementZones={["sidebar"]}
              context={upstream.pluginContext}
              className="flex flex-col gap-0.5"
              itemClassName="text-(length:--text-compact) font-medium"
            />
          </div>
        );
    }
  };

  const newTaskButton = (
    <button
      type="button"
      onClick={upstream.onNewTask}
      data-slot="icon-button"
      aria-label={rail ? t("nav.newTask") : undefined}
      className={ROW_CLASS}
    >
      <SquarePen className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className={rail ? SIDEBAR_RAIL_HIDDEN_LABEL : "truncate"}>{t("nav.newTask")}</span>
    </button>
  );

  return (
    <aside
      data-fork-nav=""
      data-menu-role={shell.role ?? (shell.accessFailed ? "unknown" : "")}
      data-menu-rooms={shell.hasRooms === null ? "" : String(shell.hasRooms)}
      className={cn("w-full h-full min-h-0 flex flex-col", primarySidebarStyles.surface)}
    >
      <div className="flex h-(--sz-60px) shrink-0 items-center gap-1 px-3">
        <SidebarCompanyMenu />
      </div>

      <nav className={primarySidebarStyles.nav} aria-label={t("nav2.menuLabel")}>
        <div className={primarySidebarStyles.group}>
          {rail ? (
            <Tooltip>
              <TooltipTrigger asChild>{newTaskButton}</TooltipTrigger>
              <TooltipContent side="right">{t("nav.newTask")}</TooltipContent>
            </Tooltip>
          ) : (
            newTaskButton
          )}
          <SidebarNavItem to="/search" label={t("nav.search")} icon={Search} />
        </div>

        {/* Kararlarım: every company's waiting decisions together, for people in more than one company. */}
        {myDecisions.active ? (
          <div className={primarySidebarStyles.group} data-fork-nav-group="all-companies">
            <SidebarNavItem
              to={MY_DECISIONS_PATH}
              label={t("myDecisions.navLabel")}
              // Wraps onto a second line like a long room name instead of being cut.
              labelClassName={ROOM_LABEL_CLASS}
              icon={CheckCheck}
              badge={myDecisions.total}
              badgeLabel={t("myDecisions.menu.badgeNoun", { count: myDecisions.total })}
            />
          </div>
        ) : null}

        <div className={primarySidebarStyles.group} data-fork-nav-group="main">
          {plan.rows.map(rowNode)}
        </div>

        {plan.rooms.kind !== "none" ? (
          <SidebarSection label={t("nav.rooms")}>
            {plan.rooms.kind === "list" ? (
              plan.rooms.rooms.map((room) => {
                const pending = shell.pendingByRoom[room.key] ?? 0;
                return (
                  <SidebarNavItem
                    key={room.id}
                    to={`/rooms/${room.key}`}
                    label={room.name}
                    labelClassName={ROOM_LABEL_CLASS}
                    iconNode={<RoomIcon color={room.color} />}
                    // A light count; the icon rail shows it as a dot.
                    trailing={
                      pending > 0 && !rail ? (
                        <LightCount count={pending} noun={t("nav2.rooms.pendingNoun", { count: pending })} />
                      ) : undefined
                    }
                    badge={rail ? pending : undefined}
                    badgeLabel={t("nav2.rooms.pendingNoun", { count: pending })}
                  />
                );
              })
            ) : plan.rooms.kind === "setup" ? (
              <SidebarNavItem to={ROOMS_SETUP_PATH} label={t("nav2.rooms.setUp")} icon={LayoutGrid} />
            ) : (
              <p
                data-testid="fork-nav-rooms-not-set-up"
                className={cn(
                  "mx-2 px-2 py-1.5 text-(length:--text-compact) text-muted-foreground",
                  rail && "sr-only",
                )}
              >
                {t("nav2.rooms.notSetUp")}
              </p>
            )}
          </SidebarSection>
        ) : null}

        {plan.more ? (
          <div className={primarySidebarStyles.group} data-fork-nav-group="more">
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-controls={moreId}
              aria-label={rail ? t("nav2.more") : undefined}
              onClick={() => setMoreOpen((open) => !open)}
              className={ROW_CLASS}
            >
              <MoreHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className={rail ? SIDEBAR_RAIL_HIDDEN_LABEL : "min-w-0 flex-1 truncate text-left"}>{t("nav2.more")}</span>
              {rail ? null : (
                <ChevronRight
                  aria-hidden="true"
                  className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", moreOpen && "rotate-90")}
                />
              )}
            </button>
            <div id={moreId} hidden={!moreOpen} className={primarySidebarStyles.group}>
              {/* Fork (finance): while Finans is off, its owners set it up from here (the menu row stays hidden). */}
              {financeSetup ? (
                <SidebarNavItem to={financeSetup} label={t("finance.nav.setup")} icon={ChartLine} />
              ) : null}
              {tasksRowInMain ? null : upstream.combinedInboxTasks ? (
                tasksWithInboxBadge
              ) : (
                <SidebarNavItem to="/issues" label={t("nav.tasks")} icon={CircleCheck} />
              )}
              <SidebarNavItem to="/projects" label={t("nav.projects")} icon={FolderOpen} />
              <SidebarStarredProjects />
              {upstream.showDecisions ? (
                upstream.forkSystemAlerts ? (
                  <SystemAlertsNavItem companyId={shell.companyId} feed={upstream.attentionFeed} />
                ) : (
                  <SidebarNavItem
                    to="/decisions"
                    label={t("nav.decisions")}
                    icon={ListChecks}
                    badge={upstream.attentionCount}
                    badgeLabel={t("nav2.badge.decisions")}
                  />
                )
              ) : null}
              {upstream.showStatusCards ? (
                <SidebarNavItem to="/status" label={t("nav.status")} icon={LayoutGrid} textBadge="beta" />
              ) : null}
              {upstream.conferenceRoomChatEnabled ? (
                <SidebarNavItem to="/board-chat" label={t("nav.conferenceRoom")} icon={MessagesSquare} />
              ) : null}
              <SidebarNavItem to="/artifacts" label={t("nav.artifacts")} icon={Package} />
              {upstream.showCases ? (
                <SidebarNavItem to="/cases" label={t("nav.cases")} icon={Layers} textBadge="beta" />
              ) : null}
              {upstream.showGoalsLink ? <SidebarNavItem to="/goals" label={t("nav.goals")} icon={Target} /> : null}
              {upstream.showWorkspacesLink ? (
                <SidebarNavItem to="/workspaces" label={t("nav.workspaces")} icon={GitBranch} />
              ) : null}
              <SidebarNavItem to="/agents" label={t("nav.agents")} icon={Users} />
              {/* Fork (finance): with Finans on, Paperclip's costs page is the agents' cost ("Ajan maliyeti"). */}
              {agentCosts ? <SidebarNavItem to="/costs" label={t("nav.agentCosts")} icon={DollarSign} /> : null}
              <SidebarNavItem to="/skills" label={t("nav.skills")} icon={Boxes} />
              <SidebarNavItem to="/apps" label={t("nav.connectors")} icon={Unplug} />
              <SidebarNavItem to="/activity" label={t("nav.audit")} icon={History} />
              <SidebarNavItem to={UPSTREAM_HOME_PATH} label={t("nav2.oldDashboard")} icon={LayoutDashboard} />
            </div>
          </div>
        ) : null}

        {children}

        {full ? (
          <PluginSlotOutlet
            errorBehavior="hidden"
            slotTypes={["sidebarPanel"]}
            context={upstream.pluginContext}
            className="flex flex-col gap-3"
            itemClassName="rounded-lg border border-border p-3"
            missingBehavior="placeholder"
          />
        ) : null}
      </nav>
    </aside>
  );
}
