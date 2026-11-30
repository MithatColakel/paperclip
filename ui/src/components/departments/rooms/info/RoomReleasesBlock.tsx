import { useQuery } from "@tanstack/react-query";
import type { DepartmentSummary, RoadmapItemSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { roomsApi, roomsKeys } from "../../../../api/rooms";
import { useForkTranslation } from "../../../../i18n";
import { HueBar } from "../../finance/MoneyTabBits";
import { planPlatform } from "../../roadmap/roadmap-status";
import { SectionError } from "../SectionError";
import { formatDay, localeFor, parseIsoDay, roadmapItemName } from "../room-helpers";
import { InfoLinks, InfoNote, InfoSection } from "./RoomInfoBits";
import { productReleases, releaseRollout, type ReleaseRollout } from "./room-info-model";

function formatMoment(iso: string, language: string): string {
  return new Intl.DateTimeFormat(localeFor(language), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(
    new Date(iso),
  );
}

/** "Dağıtım: 45/45 node": how many servers already run a server release, from its `metadata.rollout`. */
function RolloutLine({ rollout }: { rollout: ReleaseRollout }) {
  const { t, i18n } = useForkTranslation();
  const complete = rollout.done === rollout.total;
  return (
    <div data-room-info-rollout="" className="flex flex-col gap-1">
      <span className="text-xs text-foreground">
        {t("roomInfo.releases.rollout", { done: rollout.done, total: rollout.total })}
        {rollout.checkedAt ? (
          <span className="text-muted-foreground">{` · ${t("roomInfo.releases.rolloutChecked", { when: formatMoment(rollout.checkedAt, i18n.language) })}`}</span>
        ) : null}
      </span>
      <HueBar width={(rollout.done / rollout.total) * 100} hue={complete ? "--status-task-done" : "--status-task-in_progress"} />
    </div>
  );
}

/** The live version or the next release of a product: name and status (to its page), platform, day and rollout. */
function ReleaseLine({ kind, item }: { kind: "live" | "next"; item: RoadmapItemSummary | null }) {
  const { t, i18n } = useForkTranslation();
  const label = t(`roomInfo.releases.${kind}`);
  if (!item) {
    return (
      <div data-room-info-release={kind} className="flex flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="text-sm text-muted-foreground">{t(kind === "live" ? "roomInfo.releases.liveNone" : "roomInfo.releases.nextNone")}</span>
      </div>
    );
  }
  const platform = planPlatform(item);
  const rollout = releaseRollout(item.metadata);
  const target = parseIsoDay(item.targetDate);
  const released = item.completedAt && Number.isFinite(Date.parse(item.completedAt)) ? new Date(item.completedAt) : null;
  const when =
    kind === "live"
      ? released
        ? t("roomInfo.releases.releasedOn", { date: formatDay(released, i18n.language) })
        : null
      : target
        ? t("rooms.overview.target", { date: formatDay(target, i18n.language) })
        : t("roomInfo.releases.noTarget");
  const details = [platform ? t(`roadmap.platforms.${platform}`) : null, when].filter(Boolean);
  return (
    <div data-room-info-release={kind} className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Link to={`/roadmap/${item.id}`} className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-foreground hover:underline">
        <span className="min-w-0 wrap-anywhere">{roadmapItemName(item)}</span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">{t(`rooms.roadmapStatus.${item.status}`)}</span>
      </Link>
      {details.length > 0 ? <span className="text-xs text-muted-foreground">{details.join(" · ")}</span> : null}
      {rollout ? <RolloutLine rollout={rollout} /> : null}
    </div>
  );
}

/**
 * Fork (room info): "Ürün sürümleri" of a room with products. Per product the live version (the newest release with
 * status `released`) and the next release (title, status, target day), each with its platform and a server release's
 * rollout, read from the company roadmap (`GET /roadmap`, the same list and cache as the overview's assigned items).
 */
export function RoomReleasesBlock({ companyId, room }: { companyId: string; room: Pick<DepartmentSummary, "key" | "projects"> }) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: roomsKeys.roadmap(companyId),
    queryFn: () => roomsApi.roadmap(companyId),
  });
  const products = query.data ? productReleases(room.projects, query.data.items) : [];
  return (
    <InfoSection
      block="releases"
      title={t("roomInfo.releases.title")}
      subtitle={t("roomInfo.releases.subtitle")}
      links={[{ key: "roadmap", to: `/roadmap?room=${encodeURIComponent(room.key)}`, text: t("roomInfo.releases.roadmapLink") }]}
    >
      {query.isError ? (
        <SectionError title={t("roomInfo.releases.loadError")} error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <InfoNote note="loading">{t("roomInfo.loading")}</InfoNote>
      ) : (
        <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {products.map(({ project, live, next }) => (
            <li key={project.id} data-room-info-product={project.id} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="min-w-0 text-sm font-semibold text-foreground wrap-anywhere">{project.name}</h3>
                <InfoLinks
                  label={t("roomInfo.releases.versionsLinkLabel", { product: project.name })}
                  links={[
                    {
                      key: "versions",
                      to: `/roadmap/versions/${project.id}`,
                      text: t("roomInfo.releases.versionsLink"),
                      label: t("roomInfo.releases.versionsLinkLabel", { product: project.name }),
                    },
                  ]}
                />
              </div>
              <ReleaseLine kind="live" item={live} />
              <div className="border-t border-border pt-3">
                <ReleaseLine kind="next" item={next} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </InfoSection>
  );
}
