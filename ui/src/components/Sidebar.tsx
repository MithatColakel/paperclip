import {
  Activity,
  BadgeCheck,
  Building2,
  Clapperboard,
  ClipboardList,
  DoorOpen,
  Map as MapIcon,
  Inbox,
  ListChecks,
  CircleCheck,
  Target,
  LayoutDashboard,
  DollarSign,
  History,
  Search,
  SquarePen,
  Network,
  Boxes,
  Repeat,
  Layers,
  GitBranch,
  Package,
  Settings,
  FolderOpen,
  Unplug,
  MessagesSquare,
  MessageCircle,
  GanttChartSquare,
  LayoutGrid,
  Users,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { SidebarSection } from "./SidebarSection";
import { SidebarNavItem } from "./SidebarNavItem";
import { SidebarAgents } from "./SidebarAgents";
import { SidebarProjects } from "./SidebarProjects";
import { SidebarStarredProjects } from "./SidebarStarredProjects";
import { useAgentChatEnabled } from "@/hooks/useAgentChatEnabled";
import { SidebarRecentTasks } from "./SidebarRecentTasks";
import { useDialogActions } from "../context/DialogContext";
import { useCompany } from "../context/CompanyContext";
import { useSidebar } from "../context/SidebarContext";
import { attentionApi } from "../api/attention";
import { heartbeatsApi } from "../api/heartbeats";
import { instanceSettingsApi } from "../api/instanceSettings";
import { queryKeys } from "../lib/queryKeys";
import { attentionBadgeCount } from "../lib/attention";
import { useInboxBadge } from "../hooks/useInboxBadge";
import { useDecisionCenterBadge } from "../hooks/useDecisionCenter";
import { useRequestCounts } from "../hooks/useRequestCounts";
// Fork (UI tour B6): with rooms the old Decisions page is "Sistem uyarıları", for owners and admins.
import { useDecisionsOnlyInCenter } from "../lib/fork-decisions";
import { SystemAlertsNavItem } from "./departments/decisions/links/SystemAlerts";
// Fork (UI tour A2): inside the fork shell (Layout's ForkShellProvider) the fork's menu replaces the nav below.
import { useForkShell } from "./departments/nav/useForkShell";
import { ForkSidebar } from "./departments/nav/ForkSidebar";
import { useForkTranslation } from "../i18n";
// Fork (finance): the costs row's label while Finans is on.
import { useAgentCostsLabel } from "../hooks/useBusinessFinanceAccess";
import { useStreamlinedUiEnabled } from "../hooks/useStreamlinedUiEnabled";
import { usePublishSharedQueryData, useSharedPollingQuery } from "../hooks/useSharedPolling";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn, SIDEBAR_RAIL_HIDDEN_LABEL } from "../lib/utils";
import { PluginSlotOutlet } from "@/plugins/slots";
import { PluginLauncherOutlet } from "@/plugins/launchers";
import { SidebarCompanyMenu } from "./SidebarCompanyMenu";
import { primarySidebarStyles } from "./primary-sidebar-styles";

export function Sidebar({ children }: { children?: ReactNode }) {
  const { openNewIssue } = useDialogActions();
  const { enabled: agentChatEnabled } = useAgentChatEnabled();
  // Every labeled section is collapsible (session-scoped, default open) —
  // one policy across static nav groups and the data-driven sections.
  const [workOpen, setWorkOpen] = useState(true);
  const [organizationOpen, setOrganizationOpen] = useState(true);
  const { selectedCompanyId, selectedCompany } = useCompany();
  const { collapsed, peeking } = useSidebar();
  const { enabled: streamlinedUiEnabled } = useStreamlinedUiEnabled();
  const rail = collapsed && !peeking;
  const inboxBadge = useInboxBadge(selectedCompanyId);
  const decisionCenter = useDecisionCenterBadge(selectedCompanyId);
  // Fork (Talepler, 2026-12-04): requests waiting for the signed-in person.
  const requestCounts = useRequestCounts(selectedCompanyId);
  // Fork (UI tour B6): lib/fork-decisions.ts switch and the company's rooms.
  const forkSystemAlerts = useDecisionsOnlyInCenter(selectedCompanyId);
  // Fork (UI tour A2): role, rooms and decision counts for the fork's menu; reads nothing outside the fork shell.
  const forkShell = useForkShell(selectedCompanyId, streamlinedUiEnabled);
  const { t: forkT } = useForkTranslation();
  // Fork (finance): with Finans on the costs row reads "Ajan maliyeti" (doc/business-finance.md §11.2); only the
  // legacy nav below has that row, so the access is read for it alone.
  const agentCostsLabel = useAgentCostsLabel(selectedCompanyId, { enabled: !forkShell.active && !streamlinedUiEnabled });
  const { data: experimentalSettings } = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  const liveRunsQueryKey = queryKeys.liveRuns(selectedCompanyId!);
  const sharedLiveRuns = useSharedPollingQuery({
    companyId: selectedCompanyId,
    resourceKey: "live-runs",
    queryKey: liveRunsQueryKey,
    enabled: !!selectedCompanyId,
    // Event-sourced via LiveUpdatesProvider (GitHub issue 9627) + reconnect reconcile — no
    // interval poll needed. Polling here also re-armed React Query's timer on
    // every live-event cache write, a major source of steady-state churn.
    refetchInterval: false,
    leaderOnly: true,
  });
  const { data: liveRuns, dataUpdatedAt: liveRunsUpdatedAt } = useQuery({
    queryKey: liveRunsQueryKey,
    queryFn: () => heartbeatsApi.liveRunsForCompany(selectedCompanyId!),
    enabled: sharedLiveRuns.enabled,
    refetchInterval: sharedLiveRuns.refetchInterval,
  });
  usePublishSharedQueryData(sharedLiveRuns, liveRuns, liveRunsUpdatedAt);
  const liveRunCount = liveRuns?.length ?? 0;
  const liveIssueIds = new Set(
    (liveRuns ?? []).flatMap((run) => run.issueId ? [run.issueId] : []),
  );
  // PAP-670 splits the nav reorganization across two experimental flags.
  // Agent Chat: Chat leads Work as one row with its own agent rail (the
  // streamlined shell only — the legacy shell keeps per-agent rows), and
  // Workspaces leaves to make room. Combined Inbox + Task List: Inbox becomes
  // views inside Tasks, so its row goes and its badge rides on Tasks.
  const chatRail = agentChatEnabled && streamlinedUiEnabled;
  // The merged Tasks page only exists in the streamlined shell, so the legacy
  // shell keeps its Inbox row even with the flag on.
  const combinedInboxTasks = streamlinedUiEnabled && experimentalSettings?.enableCombinedInboxTasks === true;
  const showWorkspacesLink = !chatRail && experimentalSettings?.enableIsolatedWorkspaces === true;
  const showStatusCards = experimentalSettings?.enableStatusCards === true;
  const goalsLinkPending = experimentalSettings === undefined;
  const showGoalsLink = experimentalSettings?.enableGoalsSidebarLink === true;
  // Decisions (attention home) is an experimental surface (PAP-13481): the nav
  // item is hidden entirely until the flag is enabled (same no-flash pattern as
  // showWorkspacesLink — it defaults hidden, so no placeholder is needed).
  const showDecisions = experimentalSettings?.enableDecisions === true;
  const { data: attentionFeed } = useQuery({
    queryKey: queryKeys.attention(selectedCompanyId!),
    queryFn: () => attentionApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId && showDecisions,
    refetchInterval: 60_000,
  });
  const attentionCount = attentionBadgeCount(attentionFeed);
  const showCases = experimentalSettings?.enableCases === true;
  // Conference Room Chat flag (PAP-136/PAP-137): the Conference Room nav item
  // is a new surface, hidden entirely while the flag is off (same no-flash
  // pattern as showWorkspacesLink above).
  const conferenceRoomChatEnabled = experimentalSettings?.enableConferenceRoomChat === true;

  const pluginContext = {
    companyId: selectedCompanyId,
    companyPrefix: selectedCompany?.issuePrefix ?? null,
  };

  // Fork (UI tour A2): the fork's left menu reuses the flags and badges above; upstream's nav stays for the switch off.
  if (forkShell.active) {
    return (
      <ForkSidebar
        shell={forkShell}
        upstream={{
          inboxBadge,
          combinedInboxTasks,
          agentChatEnabled,
          showWorkspacesLink,
          showStatusCards,
          showGoalsLink,
          showCases,
          showDecisions,
          forkSystemAlerts,
          attentionFeed,
          attentionCount,
          conferenceRoomChatEnabled,
          pluginContext,
          rail,
          onNewTask: () => openNewIssue(),
        }}
      >
        {children}
      </ForkSidebar>
    );
  }

  return (
    <aside
      className={cn(
        "w-full h-full min-h-0 flex flex-col",
        streamlinedUiEnabled
          ? primarySidebarStyles.surface
          : "border-r border-border bg-background",
      )}
    >
      {/* Top bar: company name, aligned with top sections and borderless.
          Search deliberately does NOT live here:
          the header's spare width goes to the workspace/organization name,
          which is the user's orientation anchor and truncates otherwise.
          Search is the first nav item below instead. */}
      <div className="flex h-(--sz-60px) shrink-0 items-center gap-1 px-3">
        <SidebarCompanyMenu />
      </div>

      <nav className={primarySidebarStyles.nav}>
        <div className={primarySidebarStyles.group}>
          {/* New Task button aligned with nav items */}
          {(() => {
            const newTaskButton = (
              <button
                onClick={() => openNewIssue()}
                data-slot="icon-button"
                aria-label={rail ? forkT("nav.newTask") : undefined}
                className={cn(
                  "flex items-center gap-2.5 mx-2 rounded-lg px-2 py-1.5 pointer-coarse:py-1 text-(length:--text-compact) font-medium text-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                <SquarePen className="h-4 w-4 shrink-0" />
                <span className={rail ? SIDEBAR_RAIL_HIDDEN_LABEL : "truncate"}>{forkT("nav.newTask")}</span>
              </button>
            );
            return rail ? (
              <Tooltip>
                <TooltipTrigger asChild>{newTaskButton}</TooltipTrigger>
                <TooltipContent side="right">{forkT("nav.newTask")}</TooltipContent>
              </Tooltip>
            ) : (
              newTaskButton
            );
          })()}
          {/* Search moved out of the header so the workspace name keeps the
              width; a nav row also keeps search reachable from the
              collapsed rail, where the old header icon was dropped entirely.
              Cmd/Ctrl+K remains the keyboard path (command palette). */}
          <SidebarNavItem to="/search" label={forkT("nav.search")} icon={Search} />
          <SidebarNavItem to="/dashboard" label={forkT("nav.dashboard")} icon={LayoutDashboard} liveCount={liveRunCount} />
          {!combinedInboxTasks ? (
            <SidebarNavItem
              to="/inbox"
              label={forkT("nav.inbox")}
              icon={Inbox}
              badge={inboxBadge.inbox}
              badgeLabel="unread"
              badgeTone={inboxBadge.failedRuns > 0 ? "danger" : "default"}
              alert={inboxBadge.failedRuns > 0}
            />
          ) : null}
          {/* Fork (Talepler, 2026-12-04): the people's request board, with what waits for the viewer. */}
          <SidebarNavItem
            to="/requests"
            label={forkT("nav.requests")}
            icon={ClipboardList}
            badge={requestCounts.waitingOnMe}
            badgeLabel={forkT("requests.badge")}
          />
          {/* Fork (owner, 2026-12-03): Creative and Routines are followed most often, so they sit right below Inbox. */}
          {decisionCenter.enabled ? (
            <SidebarNavItem to="/creative" label={forkT("nav.creative")} icon={Clapperboard} />
          ) : null}
          <SidebarNavItem to="/routines" label={forkT("nav.routines")} icon={Repeat} />
          {agentChatEnabled && !chatRail ? <SidebarNavItem to="/chats" label={forkT("nav.chat")} icon={MessageCircle} /> : null}
          {decisionCenter.enabled ? (
            <>
              <SidebarNavItem to="/building" label={forkT("nav.building")} icon={Building2} />
              <SidebarNavItem
                to="/decision-center"
                label={forkT("nav.decisionCenter")}
                icon={BadgeCheck}
                badge={decisionCenter.mine}
                badgeLabel="decisions"
              />
              <SidebarNavItem to="/roadmap" label={forkT("nav.roadmap")} icon={MapIcon} />
              <SidebarNavItem to="/agent-work" label={forkT("nav.agentWork")} icon={Activity} />
            </>
          ) : null}
          {showDecisions && !forkSystemAlerts ? (
            <SidebarNavItem
              to="/decisions"
              label={forkT("nav.decisions")}
              icon={ListChecks}
              badge={attentionCount}
              badgeLabel="decisions"
            />
          ) : null}
          {showDecisions && forkSystemAlerts ? <SystemAlertsNavItem companyId={selectedCompanyId} feed={attentionFeed} /> : null}
          {showStatusCards ? (
            <SidebarNavItem to="/status" label={forkT("nav.status")} icon={LayoutGrid} textBadge="beta" />
          ) : null}
          {conferenceRoomChatEnabled ? (
            <SidebarNavItem to="/board-chat" label={forkT("nav.conferenceRoom")} icon={MessagesSquare} />
          ) : null}
        </div>

        {decisionCenter.enabled && decisionCenter.departments.length > 0 ? (
          <SidebarSection label={forkT("nav.rooms")}>
            {decisionCenter.departments.map((department) => (
              <SidebarNavItem
                key={department.id}
                to={`/rooms/${department.key}`}
                label={department.name}
                icon={DoorOpen}
                badge={decisionCenter.pendingByRoom[department.key] ?? 0}
                badgeLabel="decisions"
              />
            ))}
          </SidebarSection>
        ) : null}
        <SidebarSection label={forkT("nav.work")} collapsible={{ open: workOpen, onOpenChange: setWorkOpen }}>
          {/* Agent Chat: Chat leads the Work group as a single row — the
              agents you talk to live in the Chat surface's own secondary rail
              (ChatContextualSidebar), not in the primary nav. */}
          {chatRail ? (
            <SidebarNavItem to="/chats" label={forkT("nav.chat")} icon={MessageCircle} />
          ) : null}
          {/* Combined Inbox + Task List: Inbox is a view inside Tasks, so the
              unread/failed-run badge rides on Tasks. */}
          {combinedInboxTasks ? (
            <SidebarNavItem
              to="/issues"
              label={forkT("nav.tasks")}
              icon={CircleCheck}
              badge={inboxBadge.inbox}
              badgeLabel="unread"
              badgeTone={inboxBadge.failedRuns > 0 ? "danger" : "default"}
              alert={inboxBadge.failedRuns > 0}
            />
          ) : (
            <SidebarNavItem to="/issues" label={forkT("nav.tasks")} icon={CircleCheck} />
          )}
          {streamlinedUiEnabled ? (
            <>
              <SidebarNavItem to="/projects" label={forkT("nav.projects")} icon={FolderOpen} />
              <SidebarStarredProjects />
            </>
          ) : null}
          <SidebarNavItem to="/artifacts" label={forkT("nav.artifacts")} icon={Package} />
          {showCases ? (
            <SidebarNavItem to="/cases" label={forkT("nav.cases")} icon={Layers} textBadge="beta" />
          ) : null}
          {showGoalsLink ? (
            <SidebarNavItem to="/goals" label={forkT("nav.goals")} icon={Target} />
          ) : goalsLinkPending ? (
            <div
              data-testid="sidebar-goals-placeholder"
              className="h-8 pointer-coarse:h-7"
              aria-hidden="true"
            />
          ) : null}
          {showWorkspacesLink ? (
            <SidebarNavItem to="/workspaces" label={forkT("nav.workspaces")} icon={GitBranch} />
          ) : null}
          <PluginSlotOutlet
            errorBehavior="hidden"
            slotTypes={["sidebar"]}
            context={pluginContext}
            className="flex flex-col gap-0.5"
            itemClassName="text-(length:--text-compact) font-medium"
            missingBehavior="placeholder"
          />
          <PluginLauncherOutlet
            errorBehavior="hidden"
            placementZones={["sidebar"]}
            context={pluginContext}
            className="flex flex-col gap-0.5"
            itemClassName="text-(length:--text-compact) font-medium"
          />
        </SidebarSection>

        {streamlinedUiEnabled ? (
          <SidebarSection
            label={forkT("nav.orgSection")}
            collapsible={{ open: organizationOpen, onOpenChange: setOrganizationOpen }}
          >
            <SidebarNavItem to="/agents" label={forkT("nav.agents")} icon={Users} />
            <SidebarNavItem to="/skills" label={forkT("nav.skills")} icon={Boxes} />
            <SidebarNavItem to="/apps" label={forkT("nav.connectors")} icon={Unplug} />
            <SidebarNavItem to="/activity" label={forkT("nav.audit")} icon={History} />
          </SidebarSection>
        ) : null}

        {children ?? (streamlinedUiEnabled ? <SidebarAgents streamlined /> : null)}

        {streamlinedUiEnabled ? (
          <SidebarRecentTasks companyId={selectedCompanyId} liveIssueIds={liveIssueIds} />
        ) : (
          <>
            <SidebarProjects />
            <SidebarAgents />
            <SidebarSection
              label={forkT("nav.organization")}
              collapsible={{ open: organizationOpen, onOpenChange: setOrganizationOpen }}
            >
              <SidebarNavItem to="/org" label={forkT("nav.orgChart")} icon={Network} />
              <SidebarNavItem to="/apps" label={forkT("nav.connectors")} icon={Unplug} />
              <SidebarNavItem to="/timeline" label={forkT("nav.timeline")} icon={GanttChartSquare} />
              {/* Fork (finance): "Ajan maliyeti" while Finans is on. */}
              <SidebarNavItem to="/costs" label={agentCostsLabel ?? forkT("nav.costs")} icon={DollarSign} />
              <SidebarNavItem to="/activity" label={forkT("nav.activity")} icon={History} />
              <SidebarNavItem to="/activity/commentary" label={forkT("nav.commentary")} icon={History} />
              <SidebarNavItem to="/company/settings" label={forkT("nav.settings")} icon={Settings} />
            </SidebarSection>
          </>
        )}

        <PluginSlotOutlet
          errorBehavior="hidden"
          slotTypes={["sidebarPanel"]}
          context={pluginContext}
          className="flex flex-col gap-3"
          itemClassName="rounded-lg border border-border p-3"
          missingBehavior="placeholder"
        />
      </nav>
    </aside>
  );
}
