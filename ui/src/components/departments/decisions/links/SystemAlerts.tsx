import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import type { AttentionFeed } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { accessApi } from "../../../../api/access";
import { attentionApi } from "../../../../api/attention";
import { decisionQueuesApi } from "../../../../api/decisionQueues";
import { useForkTranslation } from "../../../../i18n";
import { useDecisionsOnlyInCenter, useForkQueryClient } from "../../../../lib/fork-decisions";
import { queryKeys } from "../../../../lib/queryKeys";
import { cn } from "../../../../lib/utils";
import { SidebarNavItem } from "../../../SidebarNavItem";
import { CenterDecisionLink } from "./CenterDecisionLink";
import {
  isOwnerOrAdmin,
  systemAlertBadgeCount,
  systemAlertQueueChips,
  systemAlertQueueCounts,
  systemAlertsQueuePath,
} from "./decision-link-model";

/** A queue updated within this time shows the "recent" dot, as on Paperclip's rail. */
const RECENT_QUEUE_MS = 24 * 60 * 60 * 1000;

/**
 * Fork hook for the old Decisions page and its queues (UI tour B6): with
 * rooms they become "Sistem uyarıları". Returns that title, or null while the
 * rule is off (the page stays as it is).
 */
export function useSystemAlertsTitle(companyId: string | null | undefined): string | null {
  const { t } = useForkTranslation();
  const active = useDecisionsOnlyInCenter(companyId);
  return active ? t("decisionLinks.systemAlerts.title") : null;
}

/** The line under the page title: approvals and questions moved to the Karar merkezi. */
export function SystemAlertsIntro() {
  const { t } = useForkTranslation();
  return (
    <div
      data-testid="system-alerts-intro"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm text-muted-foreground">{t("decisionLinks.systemAlerts.intro")}</p>
      <CenterDecisionLink
        to="/decision-center"
        label={t("decisionLinks.systemAlerts.openCenter")}
        variant="outline"
        className="shrink-0 self-start sm:self-auto"
      />
    </div>
  );
}

function QueueChip({
  href,
  active,
  label,
  count,
  recent = false,
}: {
  href: string;
  active: boolean;
  label: string;
  count?: number | null;
  recent?: boolean;
}) {
  const { t } = useForkTranslation();
  return (
    <Link
      to={href}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active
          ? "border-primary bg-primary/10 text-primary"
          : "border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
      aria-current={active ? "page" : undefined}
    >
      {recent ? (
        <>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
          <span className="sr-only">{t("decisionLinks.systemAlerts.recent")}</span>
        </>
      ) : null}
      <span className="truncate">{label}</span>
      {count != null && count > 0 ? (
        <span className="tabular-nums text-(length:--text-nano) text-muted-foreground">{count}</span>
      ) : null}
    </Link>
  );
}

/**
 * The queue chips of "Sistem uyarıları" and its queue pages, in place of
 * Paperclip's rail while the rule is on: each chip counts its system alerts,
 * and a queue whose every item moved to the Karar merkezi (such as Questions)
 * is left out. It reads the desk's own full feed (the same request the page
 * makes with no date filter), so on the desk nothing is read twice.
 */
export function SystemAlertsQueueRail({ companyId, activeQueueKey = null }: { companyId: string; activeQueueKey?: string | null }) {
  const { t } = useForkTranslation();
  const queues = useQuery({
    queryKey: queryKeys.decisionQueues.list(companyId),
    queryFn: () => decisionQueuesApi.list(companyId),
    enabled: Boolean(companyId),
  });
  const feed = useQuery({
    queryKey: [...queryKeys.attention(companyId), "with-dismissed", null, null],
    queryFn: () => attentionApi.list(companyId, { includeDismissed: true, all: true }),
    enabled: Boolean(companyId),
    // The desk has just read it when these chips mount: no second read for them.
    staleTime: 30_000,
  });
  const counts = useMemo(() => (feed.data ? systemAlertQueueCounts(feed.data.items ?? []) : null), [feed.data]);
  // Like Paperclip's rail, nothing until a queue exists; and no server counts while the feed loads.
  if (!queues.data || queues.data.length === 0 || feed.isPending) return null;
  const chips = systemAlertQueueChips(queues.data, counts, activeQueueKey);
  // Paperclip's rail never shows a lone "All" chip; neither does this one once every queue moved away.
  if (chips.length === 0) return null;
  const now = Date.now();
  return (
    <nav
      className="flex flex-wrap items-center gap-1.5"
      aria-label={t("decisionLinks.systemAlerts.queuesLabel")}
      data-decision-queue-rail
      data-testid="system-alerts-queue-rail"
    >
      <QueueChip href={systemAlertsQueuePath(null)} active={activeQueueKey == null} label={t("decisionLinks.systemAlerts.allQueues")} />
      {chips.map(({ queue, count }) => (
        <QueueChip
          key={queue.key}
          href={systemAlertsQueuePath(queue.key)}
          active={activeQueueKey === queue.key}
          label={queue.title}
          count={count}
          recent={now - new Date(queue.updatedAt).getTime() < RECENT_QUEUE_MS}
        />
      ))}
    </nav>
  );
}

/**
 * The sidebar row for the old Decisions page while the rule is on: "Sistem
 * uyarıları", only for company owners and admins, counting system alerts only.
 */
export function SystemAlertsNavItem({ companyId, feed }: { companyId: string | null; feed: AttentionFeed | null | undefined }) {
  const { t } = useForkTranslation();
  const { client, live } = useForkQueryClient();
  const access = useQuery(
    {
      queryKey: queryKeys.access.currentBoardAccess,
      queryFn: () => accessApi.getCurrentBoardAccess(),
      enabled: live && Boolean(companyId),
      retry: false,
      staleTime: 30_000,
    },
    client,
  );
  const badge = useMemo(() => {
    if (!feed) return 0;
    const now = feed.generatedAt ? new Date(feed.generatedAt).getTime() : Date.now();
    return systemAlertBadgeCount(feed.items ?? [], now);
  }, [feed]);
  if (isOwnerOrAdmin(access.data, companyId) !== true) return null;
  return (
    <SidebarNavItem
      to="/decisions"
      label={t("decisionLinks.systemAlerts.title")}
      icon={BellRing}
      badge={badge}
      badgeLabel="alerts"
    />
  );
}
