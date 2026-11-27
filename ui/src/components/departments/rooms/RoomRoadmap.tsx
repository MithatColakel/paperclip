import { useQueries, useQuery } from "@tanstack/react-query";
import { FolderKanban, LayoutGrid } from "lucide-react";
import type { DepartmentProjectSummary, DepartmentSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { roomsApi, roomsKeys } from "../../../api/rooms";
import { useForkTranslation } from "../../../i18n";
import { RoadmapItemRow } from "./RoadmapItemRow";
import { SectionError } from "./SectionError";
import { roomItemsOutsideProducts, sortOpenItemsByNextDate } from "./room-helpers";

/** The room's products, each with its open releases and campaigns (GET roadmap?projectId=). */
export function RoomProjects({ companyId, projects }: { companyId: string; projects: DepartmentProjectSummary[] }) {
  const { t } = useForkTranslation();
  const queries = useQueries({
    queries: projects.map((project) => ({
      queryKey: roomsKeys.roadmap(companyId, { projectId: project.id }),
      queryFn: () => roomsApi.roadmap(companyId, { projectId: project.id }),
    })),
  });

  return (
    <section aria-labelledby="room-projects-title" className="flex flex-col gap-3">
      <h2 id="room-projects-title" className="text-base font-semibold text-foreground">
        {t("rooms.overview.projectsTitle")}
      </h2>
      {projects.length === 0 ? (
        <p className="rounded-xl border border-border bg-card px-4 py-5 text-sm text-muted-foreground">
          {t("rooms.overview.projectsEmpty")}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {projects.map((project, index) => {
            const query = queries[index];
            const openItems = query?.data ? sortOpenItemsByNextDate(query.data.items) : [];
            const unassigned =
              query?.data?.unassignedOpenTasks.find((entry) => entry.projectId === project.id)?.count ?? 0;
            return (
              <article key={project.id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
                    <FolderKanban aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <Link to={`/projects/${project.id}`} className="truncate hover:underline">
                      {project.name}
                    </Link>
                  </h3>
                  {/* Fork (design revisions): the product's screens, their chats and revisions. */}
                  <Link
                    to={`/designs/${project.id}`}
                    aria-label={t("designs.roomLinkLabel", { product: project.name })}
                    className="inline-flex min-h-11 items-center gap-1 rounded-full border border-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent md:min-h-9"
                  >
                    <LayoutGrid aria-hidden="true" className="size-3.5" />
                    {t("designs.roomLink")}
                  </Link>
                </div>
                {query?.isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
                {query?.isError ? (
                  <SectionError
                    title={t("building.sectionError")}
                    error={query.error}
                    onRetry={() => void query.refetch()}
                  />
                ) : null}
                {query?.data ? (
                  openItems.length > 0 ? (
                    <ul className="flex flex-col">
                      {openItems.map((item) => (
                        <li key={item.id} className="border-t border-border first:border-t-0">
                          <RoadmapItemRow item={item} showKind />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t("rooms.overview.projectNoItems")}</p>
                  )
                ) : null}
                {unassigned > 0 ? (
                  <p className="border-t border-border pt-2 text-xs text-muted-foreground">
                    {t("rooms.overview.unassigned", { count: unassigned })}
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * Open releases and campaigns assigned to the room that are not under its
 * products (GET roadmap, the same list the Building cards read). Hidden when
 * there are none, so a room without such items shows nothing extra.
 */
export function RoomAssignedItems({
  companyId,
  room,
}: {
  companyId: string;
  room: Pick<DepartmentSummary, "id" | "projects" | "categories">;
}) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: roomsKeys.roadmap(companyId),
    queryFn: () => roomsApi.roadmap(companyId),
  });
  const items = query.data ? roomItemsOutsideProducts(room, query.data.items) : [];
  if (!query.isError && items.length === 0) return null;

  return (
    <section aria-labelledby="room-assigned-title" className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id="room-assigned-title" className="text-base font-semibold text-foreground">
          {t("rooms.overview.assignedTitle")}
        </h2>
        {room.projects.length > 0 ? (
          <p className="text-sm text-muted-foreground">{t("rooms.overview.assignedSubtitle")}</p>
        ) : null}
      </div>
      {query.isError ? (
        <SectionError title={t("building.sectionError")} error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {items.length > 0 ? (
        <ul className="flex flex-col rounded-xl border border-border bg-card px-4">
          {items.map((item) => (
            <li key={item.id} className="border-t border-border first:border-t-0">
              <RoadmapItemRow item={item} showKind showProject />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The marketing room's view of every open campaign (GET roadmap?kind=campaign). */
export function RoomCampaigns({ companyId }: { companyId: string }) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: roomsKeys.roadmap(companyId, { kind: "campaign" }),
    queryFn: () => roomsApi.roadmap(companyId, { kind: "campaign" }),
  });
  const campaigns = query.data ? sortOpenItemsByNextDate(query.data.items) : [];

  return (
    <section aria-labelledby="room-campaigns-title" className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id="room-campaigns-title" className="text-base font-semibold text-foreground">
          {t("rooms.overview.campaignsTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("rooms.overview.campaignsSubtitle")}</p>
      </div>
      {query.isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {query.isError ? (
        <SectionError title={t("building.sectionError")} error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        campaigns.length > 0 ? (
          <ul className="flex flex-col rounded-xl border border-border bg-card px-4">
            {campaigns.map((item) => (
              <li key={item.id} className="border-t border-border first:border-t-0">
                <RoadmapItemRow item={item} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-border bg-card px-4 py-5 text-sm text-muted-foreground">
            {t("rooms.overview.campaignsEmpty")}
          </p>
        )
      ) : null}
    </section>
  );
}
