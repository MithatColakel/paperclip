import { useQuery } from "@tanstack/react-query";
import { Link } from "@/lib/router";
import { creativeApi, creativeKeys } from "../../../../api/creative";
import { useForkTranslation } from "../../../../i18n";
import { CLOSED_VISIBLE_DAYS, stageLabelKey } from "../../creative/creative-model";
import { SectionError } from "../SectionError";
import { InfoNote, InfoSection } from "./RoomInfoBits";
import { creativeQueue } from "./room-info-model";

/**
 * Fork (room info): "Tasarım ve video sırası" of a room that decides creative or design work: the open pieces of the
 * creative pipeline by stage, how many wait for a decision, and the piece that has waited longest in the line. It reads
 * the pipeline's own list and cache (`GET /creative-items?closedWithinDays=`); old closed pieces never count as open.
 */
export function RoomCreativeQueueBlock({ companyId }: { companyId: string }) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: creativeKeys.list(companyId, CLOSED_VISIBLE_DAYS),
    queryFn: () => creativeApi.list(companyId, { closedWithinDays: CLOSED_VISIBLE_DAYS }),
  });
  const queue = query.data ? creativeQueue(query.data.items, new Date()) : null;
  const oldest = queue?.oldestWaiting ?? null;

  return (
    <InfoSection
      block="creative"
      title={t("roomInfo.creative.title")}
      subtitle={t("roomInfo.creative.subtitle")}
      links={[{ key: "creative", to: "/creative", text: t("roomInfo.creative.pipelineLink") }]}
    >
      {query.isError ? (
        <SectionError title={t("roomInfo.creative.loadError")} error={query.error} onRetry={() => void query.refetch()} />
      ) : !queue ? (
        <InfoNote note="loading">{t("roomInfo.loading")}</InfoNote>
      ) : queue.openCount === 0 ? (
        <InfoNote note="none">{t("roomInfo.creative.none")}</InfoNote>
      ) : (
        <div data-room-info-queue="" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-foreground">
            <span className="font-semibold">{t("roomInfo.creative.open", { count: queue.openCount })}</span>
            <span className="text-muted-foreground">
              {` · ${t("roomInfo.creative.kinds", { creative: queue.byKind.creative, design: queue.byKind.design })}`}
            </span>
          </p>
          <ul aria-label={t("roomInfo.creative.stagesLabel")} className="flex flex-wrap gap-2">
            {queue.byStage.map(({ stage, count }) => (
              <li
                key={stage}
                data-room-info-stage={stage}
                className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs text-foreground"
              >
                <span>{t(stageLabelKey(stage, "all"))}</span>
                <span className="font-semibold">{count}</span>
              </li>
            ))}
          </ul>
          {queue.decisionPending > 0 ? (
            <p data-room-info-decisions="" className="text-sm text-foreground">
              {t("roomInfo.creative.decisionPending", { count: queue.decisionPending })}
            </p>
          ) : null}
          {oldest ? (
            <div data-room-info-oldest={oldest.item.id} className="flex min-w-0 flex-col gap-0.5 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">{t("roomInfo.creative.oldest")}</span>
              <Link to={`/creative/${oldest.item.id}`} className="text-sm font-medium text-foreground wrap-anywhere hover:underline">
                {oldest.item.issue.title}
              </Link>
              <span className="text-xs text-muted-foreground">
                {[
                  t(stageLabelKey(oldest.item.stage, oldest.item.kind)),
                  oldest.days === 0 ? t("roomInfo.creative.waitingToday") : t("roomInfo.creative.waitingDays", { count: oldest.days }),
                ].join(" · ")}
              </span>
            </div>
          ) : null}
        </div>
      )}
    </InfoSection>
  );
}
