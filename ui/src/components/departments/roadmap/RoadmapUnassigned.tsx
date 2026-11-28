import { useEffect, useId, useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT,
  type RoadmapItemSummary,
  type RoadmapUnassignedProduct,
  type RoadmapUnassignedTask,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select";
import { Link } from "@/lib/router";
import { projectUrl } from "@/lib/utils";
import { roadmapApi, roadmapKeys } from "../../../api/roadmap";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { PriorityIcon } from "../../PriorityIcon";
import { RoomChip } from "../RoomChip";
import { releaseWorkRefusalText } from "../releases/release-tag-format";
import { useLinkTargetLabel } from "./roadmap-format";
import { PRIORITY_ORDER } from "./roadmap-status";
import {
  defaultLinkTarget,
  isEarlyRelease,
  linkTargets,
  mergeTaskPages,
  releaseLinkRefusal,
  releaseName,
  taskStatusText,
} from "./roadmap-work";
import { useIssuePlanLink, useRoadmapRefresh } from "./use-plan-mutations";

/** Tasks shown per product before "Daha fazla göster". */
const FIRST_VISIBLE = 5;
/** Each "Daha fazla göster" shows this many more (one page of the server). */
const PAGE = ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT;
/** How long the notice with "Geri al" stays. */
const UNDO_TTL_MS = 10_000;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

function TaskMeta({ task }: { task: RoadmapUnassignedTask }) {
  const { t } = useForkTranslation();
  const knownPriority = task.priority !== null && (PRIORITY_ORDER as readonly string[]).includes(task.priority);
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1">
        {knownPriority ? <PriorityIcon priority={task.priority!} /> : null}
        {t(`roadmap.item.priority.${knownPriority ? task.priority : "none"}`)}
      </span>
      <span>{taskStatusText(task.status, t)}</span>
      <span>{task.assigneeAgentName ?? t("roadmap.work.unassignedAgent")}</span>
    </span>
  );
}

/**
 * One open task with no release, and the one click that puts it into the
 * chosen release. The success notice can undo it (the task leaves this list,
 * so the undo does not depend on the row).
 */
function UnassignedTaskRow({ task, target }: { task: RoadmapUnassignedTask; target: RoadmapItemSummary | null }) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const link = useIssuePlanLink();
  const refresh = useRoadmapRefresh();
  const [error, setError] = useState<string | null>(null);
  const href = `/issues/${task.identifier ?? task.id}`;
  const taskRef = task.identifier ?? task.title;

  const undo = async (release: RoadmapItemSummary) => {
    try {
      // Only when the task is still in that release: someone may have moved it since.
      const links = await roadmapApi.issueItems(task.id);
      if (links.find((entry) => entry.kind === "release")?.id !== release.id) {
        pushToast({ title: t("roadmap.unassigned.undoMoved"), tone: "warn" });
        return;
      }
      await roadmapApi.setIssueItem(task.id, { kind: "release", roadmapItemId: null });
      pushToast({ title: t("roadmap.unassigned.undone"), body: taskRef, tone: "info" });
    } catch (failure) {
      pushToast({ title: t("roadmap.unassigned.undoError", { message: errorText(failure) }), tone: "error" });
    } finally {
      await refresh();
    }
  };

  const put = () => {
    if (!target) return;
    setError(null);
    link.mutate(
      { issueId: task.id, body: { kind: "release", roadmapItemId: target.id } },
      {
        onSuccess: () =>
          pushToast({
            title: t("roadmap.unassigned.putDone"),
            body: t("roadmap.unassigned.putDoneBody", { task: taskRef, release: releaseName(target) }),
            tone: "success",
            // Long enough to reach "Geri al", also on a phone.
            ttlMs: UNDO_TTL_MS,
            action: { label: t("roadmap.unassigned.undo"), onClick: () => void undo(target) },
          }),
        onError: (failure) => {
          // The release-work rule (a waiting task and the task it waits for never share a release) says
          // which side this task is on; other refusals in the viewer's language, else the server's text.
          const refusal = releaseLinkRefusal(failure);
          const reason = refusal
            ? t(refusal.kind === "waiting" ? "roadmap.unassigned.refusedWaiting" : "roadmap.unassigned.refusedBlockers", {
                tasks: [
                  ...refusal.tasks,
                  ...(refusal.hiddenCount > 0 ? [t("releases.tag.hiddenBlockers", { count: refusal.hiddenCount })] : []),
                ].join(", "),
              })
            : releaseWorkRefusalText(failure, t) ?? errorText(failure);
          const message = t("roadmap.unassigned.putError", { message: reason });
          setError(message);
          pushToast({ title: message, tone: "error" });
        },
      },
    );
  };

  return (
    <li className="flex flex-col gap-1.5 border-t border-border py-2.5 first:border-t-0" data-testid="roadmap-unassigned-task">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <Link to={href} className="font-mono text-xs text-muted-foreground underline-offset-4 hover:underline">
              {task.identifier ?? "—"}
            </Link>
            <Link to={href} className="min-w-0 text-sm text-foreground underline-offset-4 hover:underline">
              {task.title}
            </Link>
          </span>
          <TaskMeta task={task} />
        </div>
        {target ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 shrink-0 self-start sm:h-8 sm:self-auto"
            aria-label={t("roadmap.unassigned.putLabel", { task: taskRef, release: releaseName(target) })}
            disabled={link.isPending}
            onClick={put}
          >
            {link.isPending ? t("roadmap.unassigned.putting") : t("roadmap.unassigned.put")}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  );
}

interface ProductGroupProps {
  companyId: string;
  product: RoadmapUnassignedProduct;
  /** The company's plans; the product's open releases are the places its tasks can go. */
  plans: readonly RoadmapItemSummary[];
  showRoom: boolean;
  onNewRelease: (projectId: string) => void;
}

function ProductGroup({ companyId, product, plans, showRoom, onNewRelease }: ProductGroupProps) {
  const { t } = useForkTranslation();
  const targetLabel = useLinkTargetLabel();
  const ids = useId();
  const targets = useMemo(() => linkTargets(plans, product.projectId), [plans, product.projectId]);
  const fallback = defaultLinkTarget(targets);
  const [targetId, setTargetId] = useState<string>(fallback?.id ?? "");
  const [visibleCount, setVisibleCount] = useState(FIRST_VISIBLE);
  const target = targets.find((candidate) => candidate.id === targetId) ?? null;
  const early = targets.filter(isEarlyRelease);
  const late = targets.filter((candidate) => !isEarlyRelease(candidate));

  // A release that was just closed or archived is no longer offered; a release just opened for the
  // product becomes the place its tasks go when none was chosen.
  useEffect(() => {
    if (targetId && !targets.some((candidate) => candidate.id === targetId)) setTargetId(fallback?.id ?? "");
    else if (!targetId && fallback) setTargetId(fallback.id);
  }, [targetId, targets, fallback]);

  // The list names the first page; "Daha fazla göster" loads the next ones until every task is named.
  const more = useInfiniteQuery({
    queryKey: roadmapKeys.unassigned(companyId, product.projectId),
    queryFn: ({ pageParam }) => roadmapApi.unassigned(companyId, product.projectId, pageParam),
    initialPageParam: PAGE,
    getNextPageParam: (last) =>
      last.tasks.length > 0 && last.offset + last.tasks.length < last.total ? last.offset + last.tasks.length : undefined,
    enabled: Boolean(companyId) && visibleCount > product.tasks.length && product.total > product.tasks.length,
  });
  const loaded = mergeTaskPages(product.tasks, more.data?.pages ?? []);
  const shown = loaded.slice(0, visibleCount);
  const loadingMore = more.isFetching && visibleCount > loaded.length;
  const canShowMore = shown.length < product.total && visibleCount < product.total;

  const showMore = () => {
    // First the rest of the list's page, then one more page of the server per click; after a failed
    // load the same click tries that page again.
    const next =
      visibleCount > loaded.length
        ? visibleCount
        : Math.min(product.total, visibleCount < product.tasks.length ? product.tasks.length : visibleCount + PAGE);
    setVisibleCount(next);
    if (next <= loaded.length) return;
    if (!more.data) {
      // The first extra page loads by itself once more is wanted; after a failure it is asked again.
      if (more.isError) void more.refetch();
      return;
    }
    if (more.hasNextPage && !more.isFetchingNextPage) void more.fetchNextPage();
  };

  const headingId = `${ids}-heading`;
  const selectId = `${ids}-target`;
  const option = (candidate: RoadmapItemSummary) => (
    <option key={candidate.id} value={candidate.id}>
      {targetLabel(candidate)}
    </option>
  );

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3"
      data-testid="roadmap-unassigned-product"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 id={headingId} className="text-sm font-semibold text-foreground">
            {product.projectName}
          </h3>
          {showRoom ? (
            product.department ? (
              <RoomChip name={product.department.name} color={product.department.color} />
            ) : (
              <span className="text-xs text-muted-foreground">{t("roadmap.unassigned.noRoom")}</span>
            )
          ) : null}
          <span className="text-xs font-semibold text-muted-foreground">
            {t("roadmap.unassigned.count", { count: product.total })}
          </span>
        </div>
        {targets.length === 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">{t("roadmap.unassigned.noRelease")}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 sm:h-8"
              onClick={() => onNewRelease(product.projectId)}
            >
              {t("roadmap.unassigned.newRelease")}
            </Button>
          </div>
        ) : early.length === 1 && late.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {`${t("roadmap.unassigned.target")}: `}
            <span className="font-medium text-foreground">{targetLabel(early[0]!)}</span>
          </p>
        ) : (
          <div className="flex min-w-0 flex-col gap-1.5 sm:items-end">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <label htmlFor={selectId} className="text-xs text-muted-foreground">
                {t("roadmap.unassigned.target")}
              </label>
              <NativeSelect
                id={selectId}
                className="h-11 w-auto min-w-40 max-w-full sm:h-9"
                value={target?.id ?? ""}
                onChange={(event) => setTargetId(event.target.value)}
              >
                {/* Close to going out only: nothing is chosen until the viewer picks one. */}
                {!fallback ? <option value="">{t("roadmap.unassigned.targetPick")}</option> : null}
                {early.length > 0 && late.length > 0 ? (
                  <>
                    <optgroup label={t("roadmap.unassigned.earlyGroup")}>{early.map(option)}</optgroup>
                    <optgroup label={t("roadmap.unassigned.lateGroup")}>{late.map(option)}</optgroup>
                  </>
                ) : (
                  targets.map(option)
                )}
              </NativeSelect>
            </div>
            {/* On a phone the closed select cuts the name: the chosen release in full, with its status and end. */}
            {target ? (
              <p className="text-xs font-medium text-foreground sm:hidden" data-testid="roadmap-unassigned-target">
                {targetLabel(target)}
              </p>
            ) : null}
            {!fallback ? (
              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                <span className="text-xs text-muted-foreground">{t("roadmap.unassigned.lateOnly")}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-11 sm:h-8"
                  onClick={() => onNewRelease(product.projectId)}
                >
                  {t("roadmap.unassigned.newRelease")}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>
      <ul className="flex flex-col">
        {shown.map((task) => (
          <UnassignedTaskRow key={task.id} task={task} target={target} />
        ))}
      </ul>
      {more.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {t("roadmap.unassigned.loadMoreError", { message: errorText(more.error) })}
        </p>
      ) : null}
      {product.total > FIRST_VISIBLE ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2">
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {t("roadmap.unassigned.shown", { shown: shown.length, total: product.total })}
          </span>
          {canShowMore || loadingMore ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-11 sm:h-8"
              disabled={loadingMore}
              onClick={showMore}
            >
              {loadingMore ? t("roadmap.unassigned.loadingMore") : t("roadmap.unassigned.showMore")}
            </Button>
          ) : null}
          {visibleCount > FIRST_VISIBLE ? (
            <Button type="button" variant="ghost" size="sm" className="h-11 sm:h-8" onClick={() => setVisibleCount(FIRST_VISIBLE)}>
              {t("roadmap.unassigned.showLess")}
            </Button>
          ) : null}
          <Link
            to={`${projectUrl({ id: product.projectId, name: product.projectName })}/issues`}
            className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
          >
            {t("roadmap.unassigned.productTasks")}
          </Link>
        </div>
      ) : null}
    </section>
  );
}

interface RoadmapUnassignedProps {
  companyId: string;
  /** Products for the current room filter, in room order (see `unassignedGroups`). */
  products: RoadmapUnassignedProduct[];
  plans: readonly RoadmapItemSummary[];
  showRoom: boolean;
  /** The company has no rooms (UI tour A3): the empty line names no room. */
  roomless?: boolean;
  onNewRelease: (projectId: string) => void;
}

/**
 * Fork (roadmap B5): open tasks with no release, named per product (the next
 * ones page by page); each goes into a release of its product with one click
 * (`PUT /issues/:id/roadmap-item`), never by default into a release close to
 * going out. A refusal shows under the task; a success can be undone.
 */
export function RoadmapUnassigned({
  companyId,
  products,
  plans,
  showRoom,
  roomless = false,
  onNewRelease,
}: RoadmapUnassignedProps) {
  const { t } = useForkTranslation();
  return (
    <section aria-labelledby="roadmap-unassigned" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-col gap-1">
        <h2 id="roadmap-unassigned" className="text-sm font-semibold text-foreground">
          {t("roadmap.unassigned.title")}
        </h2>
        <p className="text-xs text-muted-foreground">{t("roadmap.unassigned.textPick")}</p>
      </div>
      {products.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {showRoom || roomless ? t("roadmap.unassigned.none") : t("roadmap.unassigned.empty")}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {products.map((product) => (
            <ProductGroup
              key={product.projectId}
              companyId={companyId}
              product={product}
              plans={plans}
              showRoom={showRoom}
              onNewRelease={onNewRelease}
            />
          ))}
        </div>
      )}
    </section>
  );
}
