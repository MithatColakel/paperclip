import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import type { AttentionItem } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { attentionApi } from "../../../api/attention";
import { useForkTranslation } from "../../../i18n";
import { useDecisionsOnlyInCenter } from "../../../lib/fork-decisions";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { systemAlertItems } from "../decisions/links/decision-link-model";
import { useViewerIsOwnerOrAdmin } from "../setup/useCanSetUpRooms";

/** How many alerts the section lists; the rest are one click away on the full page. */
export const SYSTEM_ALERTS_SHOWN = 5;

/**
 * The feed is shared with the sidebar's old Decisions row (it polls each minute while that
 * experimental page is on). On its own this section reads it again only every few minutes and
 * when the window comes back into focus, as the feed is large.
 */
const ALERTS_REFRESH_MS = 5 * 60_000;
const ALERTS_STALE_MS = 60_000;

const KNOWN_KINDS = new Set([
  "failed_run",
  "recovery_action",
  "join_request",
  "budget_alert",
  "blocker_attention",
  "agent_error_alert",
  "resource_wait_alert",
  "review",
  "decision",
  "issue_thread_interaction",
  "productivity_review",
  "approval",
]);

const URGENT_KINDS = new Set(["failed_run", "agent_error_alert", "recovery_action"]);

/**
 * The stuck-work alerts the old "Kararlar" page kept: everything in the
 * attention feed except the approvals and questions the Karar merkezi answers
 * (the same rule as "Sistem uyarıları"), open ones only, in the feed's order.
 */
export function stuckWorkAlerts(items: readonly AttentionItem[]): AttentionItem[] {
  return systemAlertItems([...items], true).filter((item) => !item.dismissal?.isActive);
}

/** "5 dk önce" / "5 min ago" in the viewer's language. */
export function alertAge(iso: string, now: number, language: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const minutes = Math.round((time - now) / 60_000);
  const format = new Intl.RelativeTimeFormat(language === "tr" ? "tr-TR" : "en-US", { numeric: "auto" });
  if (Math.abs(minutes) < 60) return format.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return format.format(hours, "hour");
  return format.format(Math.round(hours / 24), "day");
}

/**
 * Fork (UX list A4): "Sistem uyarıları" on Ajanların işleri, for owners and
 * admins. It reads the attention feed the old Decisions page and its menu row
 * read (same query), so failed runs, recovery, join requests, budget alerts and
 * blocked work show in the flow; "Hepsini gör" opens that page, which stays.
 * Without rooms that page also lists approvals and questions, so the link
 * then carries no count.
 */
export function SystemAlertsSection({ companyId }: { companyId: string }) {
  const { t, i18n } = useForkTranslation();
  const ownerOrAdmin = useViewerIsOwnerOrAdmin(companyId);
  // With rooms the old page keeps only these alerts (the Karar merkezi answers the rest).
  const samePageRule = useDecisionsOnlyInCenter(companyId);
  const feed = useQuery({
    queryKey: queryKeys.attention(companyId),
    queryFn: () => attentionApi.list(companyId),
    enabled: ownerOrAdmin === true && Boolean(companyId),
    staleTime: ALERTS_STALE_MS,
    refetchInterval: ALERTS_REFRESH_MS,
    retry: false,
  });
  const alerts = useMemo(() => (feed.data ? stuckWorkAlerts(feed.data.items ?? []) : []), [feed.data]);
  if (ownerOrAdmin !== true) return null;
  const now = feed.data?.generatedAt ? Date.parse(feed.data.generatedAt) : Date.now();
  const morePages = Boolean(feed.data?.nextCursor);
  const countedLink = samePageRule && !morePages;

  return (
    <section
      aria-labelledby="fork-system-alerts-title"
      data-testid="system-alerts-section"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="fork-system-alerts-title" className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <BellRing aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {t("nav2.alerts.title")}
          {alerts.length > 0 ? (
            <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">{alerts.length}</span>
          ) : null}
        </h2>
        <p className="text-xs leading-snug text-muted-foreground">{t("nav2.alerts.subtitle")}</p>
      </div>

      {feed.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : feed.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-destructive">{t("nav2.alerts.loadError")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void feed.refetch()}>
            {t("nav2.alerts.retry")}
          </Button>
        </div>
      ) : alerts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("nav2.alerts.empty")}</p>
      ) : (
        <ul className="flex flex-col" aria-label={t("nav2.alerts.listLabel")}>
          {alerts.slice(0, SYSTEM_ALERTS_SHOWN).map((item) => {
            const kind = KNOWN_KINDS.has(item.sourceKind) ? item.sourceKind : "other";
            const title = item.subject.title || item.relatedIssue?.title || item.whyNow || t(`nav2.alerts.kinds.${kind}`);
            const href = item.subject.href ?? item.relatedIssue?.href ?? null;
            return (
              <li key={item.id} className="flex flex-col gap-0.5 border-t border-border py-2 first:border-t-0">
                <span
                  className={cn(
                    "text-xs font-medium",
                    URGENT_KINDS.has(item.sourceKind) ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {t(`nav2.alerts.kinds.${kind}`)}
                  {item.activityAt ? ` · ${alertAge(item.activityAt, now, i18n.language)}` : ""}
                </span>
                {href ? (
                  <Link to={href} className="text-sm text-foreground underline-offset-4 wrap-anywhere hover:underline">
                    {title}
                  </Link>
                ) : (
                  <span className="text-sm text-foreground wrap-anywhere">{title}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {alerts.length > 0 || morePages ? (
        <Link
          to="/decisions"
          className="inline-flex min-h-11 items-center self-start text-sm font-medium text-foreground underline-offset-4 hover:underline sm:min-h-6"
        >
          {countedLink ? t("nav2.alerts.seeAll", { count: alerts.length }) : t("nav2.alerts.seeAllPlain")}
        </Link>
      ) : null}
    </section>
  );
}
