import { useQuery } from "@tanstack/react-query";
import type { RoadmapItemDetail } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";
import { releaseKeys, releasesApi } from "../../../api/releases";
import { useForkTranslation } from "../../../i18n";
import { CreativeCard } from "../creative/CreativeCard";
import { planName } from "./roadmap-format";

/**
 * "Kreatifler": the videos, pictures and designs made for this release or
 * campaign (creative items whose source is this plan). Each card opens the
 * piece in the creative pipeline.
 */
export function PlanCreatives({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: releaseKeys.creatives(item.companyId, item.id),
    queryFn: () => releasesApi.creatives(item.companyId, item.id),
  });
  const pieces = query.data?.items ?? [];

  return (
    <section aria-labelledby="plan-creatives" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="plan-creatives" className="flex items-center gap-2 text-sm font-semibold text-foreground">
            {t("roadmap.item.creatives.title")}
            {query.isSuccess ? (
              <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">{pieces.length}</span>
            ) : null}
          </h2>
          <p className="text-xs text-muted-foreground">
            {item.kind === "release" ? t("roadmap.item.creatives.textRelease") : t("roadmap.item.creatives.textCampaign")}
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
          <Link to="/creative">{t("roadmap.item.creatives.open")}</Link>
        </Button>
      </div>
      {query.isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {query.isError ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm font-medium text-destructive">{t("roadmap.item.creatives.loadError")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
      {query.isSuccess && pieces.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("roadmap.item.creatives.empty")}</p>
      ) : null}
      {pieces.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {pieces.map((piece) => (
            <li key={piece.id} className="flex">
              <div className="flex-1">
                <CreativeCard item={piece} sourceLabel={planName(item)} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
