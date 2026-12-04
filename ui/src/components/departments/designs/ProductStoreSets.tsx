import { useQuery } from "@tanstack/react-query";
import { Images } from "lucide-react";
import type { CreativeItemSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { creativeApi, creativeKeys } from "../../../api/creative";
import { useForkTranslation } from "../../../i18n";
import { StagePill } from "../creative/CreativeChips";

/** Closed sets older than this stay off the product page. */
const CLOSED_WITHIN_DAYS = 60;

/** The product's picture sets (App Store screenshots and the like): pieces whose newest version is a set. */
export function productSets(items: readonly CreativeItemSummary[], projectId: string): CreativeItemSummary[] {
  return items.filter((item) => item.projectId === projectId && item.kind === "creative" && item.latestVersionSet);
}

/**
 * Fork (creative sets, owner 2026-12-04): "Mağaza görselleri" on a product's
 * designs page. Store and custom product page screenshots are made by the
 * product's designer as picture sets; each set is a creative piece, decided
 * picture by picture on its own page.
 */
export function ProductStoreSets({ companyId, projectId }: { companyId: string; projectId: string }) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: [...creativeKeys.list(companyId, CLOSED_WITHIN_DAYS), "project", projectId] as const,
    queryFn: () => creativeApi.list(companyId, { projectId, kind: "creative", closedWithinDays: CLOSED_WITHIN_DAYS }),
    enabled: Boolean(companyId && projectId),
  });
  const sets = productSets(query.data?.items ?? [], projectId);

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
      aria-labelledby="product-store-sets-title"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="product-store-sets-title" className="flex items-center gap-2 text-base font-semibold text-foreground">
          <Images aria-hidden="true" className="size-4" />
          {t("designs.storeSets.title")}
        </h2>
        <span className="text-xs text-muted-foreground">{t("designs.storeSets.hint")}</span>
      </div>
      {query.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t("designs.storeSets.loadError")}
        </p>
      ) : query.isLoading ? null : sets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("designs.storeSets.empty")}</p>
      ) : (
        <ul className="flex flex-col">
          {sets.map((item) => {
            const set = item.latestVersionSet!;
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-3 border-t border-border py-3 first:border-t-0">
                <div className="flex gap-1.5">
                  {set.first.map((picture) => (
                    <img
                      key={picture.attachmentId}
                      src={picture.url}
                      alt=""
                      loading="lazy"
                      className="h-20 w-auto rounded-md bg-muted"
                    />
                  ))}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Link
                    to={`/creative/${item.id}`}
                    className="break-words text-sm font-semibold text-foreground underline-offset-4 hover:underline"
                  >
                    {item.issue.title}
                  </Link>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <StagePill stage={item.stage} kind={item.kind} />
                    {item.latestVersion ? (
                      <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">v{item.latestVersion}</span>
                    ) : null}
                    <span className="text-muted-foreground">
                      {t("designs.storeSets.counts", { count: set.count, ok: set.okCount, fix: set.fixCount })}
                    </span>
                    {item.latestVersionDecisionPending ? (
                      <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
                        {t("designs.storeSets.waiting")}
                      </span>
                    ) : null}
                    {item.issue.assigneeAgentName ? (
                      <span className="text-muted-foreground">{item.issue.assigneeAgentName}</span>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
