import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clapperboard, Columns2, GitCompareArrows, Inbox, LayoutGrid } from "lucide-react";
import { CREATIVE_CLOSED_STAGES } from "@paperclipai/shared";
import { Link, useNavigate, useParams } from "@/lib/router";
import { accessApi } from "../../api/access";
import { ApiError } from "../../api/client";
import { creativeApi, creativeKeys } from "../../api/creative";
import { departmentsApi } from "../../api/departments";
import { Button } from "@/components/ui/button";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { RoomChip } from "../../components/departments/RoomChip";
import { StagePill } from "../../components/departments/creative/CreativeChips";
import { CreativeActivityList } from "../../components/departments/creative/CreativeActivityList";
import { CreativeComments } from "../../components/departments/creative/CreativeComments";
import { CreativeContextCard } from "../../components/departments/creative/CreativeContextCard";
import { CreativeCurrentScreen } from "../../components/departments/creative/CreativeCurrentScreen";
import { CreativeDecisionPanel } from "../../components/departments/creative/CreativeDecisionPanel";
import { CreativeMediaViewer } from "../../components/departments/creative/CreativeMediaViewer";
// Fork (creative sets): a version that is a set of pictures, marked picture by picture.
import { CreativeSetReview } from "../../components/departments/creative/CreativeSetReview";
import { CreativePerformanceCard } from "../../components/departments/creative/CreativePerformanceCard";
import { CreativeStageStepper } from "../../components/departments/creative/CreativeStageStepper";
import { CreativeVersionList } from "../../components/departments/creative/CreativeVersionList";
// Fork (design revisions): A/B compare, the build task and the screen's chat.
import { BuildTaskChip } from "../../components/departments/designs/BuildTaskChip";
import { RevisionCompare, type CompareOption } from "../../components/departments/designs/RevisionCompare";
import { canManageDesignRoles } from "../../components/departments/designs/design-model";
import {
  canDecideCreative,
  creativeSourceName,
  isUuid,
  latestVersion,
  pickMedia,
  pickVersion,
  sortVersions,
  sourceKindKey,
} from "../../components/departments/creative/creative-model";
// Fork (UI tour A3): a creative piece opens without rooms too, with a one-line band.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";

/** A missing or foreign item will not appear on a retry; other failures get two more tries. */
function retryUnlessMissing(failureCount: number, error: unknown) {
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return false;
  return failureCount < 2;
}

/** One creative piece or design proposal: its versions, comments, decision and context. */
export function CreativeItemPage() {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const { itemId = "" } = useParams<{ itemId: string }>();
  const { selectedCompanyId, setSelectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [draftPin, setDraftPin] = useState<{ x: number; y: number } | null>(null);
  /** Fork (creative sets): the picture of a set shown large. */
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  /** "Karşılaştır": a design proposal next to the screen as it is in the app now. */
  const [compare, setCompare] = useState(false);
  /** "İki revizyonu karşılaştır": any two versions of the piece side by side. */
  const [compareVersions, setCompareVersions] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingSeek = useRef<number | null>(null);
  /** Anything but an id is not a piece; the server is not asked about it. */
  const validId = isUuid(itemId);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  const detailQuery = useQuery({
    queryKey: creativeKeys.detail(itemId),
    queryFn: () => creativeApi.get(itemId),
    enabled: validId,
    retry: retryUnlessMissing,
  });
  const item = detailQuery.data ?? null;
  /** The piece is read with the company it belongs to (rooms, deciders, releases). */
  const sameCompany = !item || item.companyId === selectedCompanyId;
  const roadmapQuery = useQuery({
    queryKey: creativeKeys.roadmapOptions(companyId),
    queryFn: () => creativeApi.roadmap(companyId),
    enabled: Boolean(selectedCompanyId) && sameCompany,
  });
  const accessQuery = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    retry: false,
    staleTime: 30_000,
  });

  const versions = useMemo(() => sortVersions(item?.versions ?? []), [item]);
  const selectedVersion = pickVersion(versions, selectedVersionId);
  const newest = latestVersion(versions);
  /** Versions with a file, for the A/B compare (newest first). */
  const versionOptions: CompareOption[] = useMemo(
    () =>
      versions
        .filter((version) => version.attachment)
        .map((version) => ({
          key: version.id,
          label: `v${version.versionNumber}`,
          attachment: version.attachment ? { url: version.attachment.url, contentType: version.attachment.contentType } : null,
        })),
    [versions],
  );
  const title = item?.issue.title ?? "";

  /** Opened from another company's link: switch to that company, as the task and project pages do. */
  useEffect(() => {
    const ownerCompanyId = item?.companyId;
    if (!ownerCompanyId || ownerCompanyId === selectedCompanyId) return;
    setSelectedCompanyId(ownerCompanyId, { source: "route_sync" });
  }, [item?.companyId, selectedCompanyId, setSelectedCompanyId]);

  useEffect(() => {
    setBreadcrumbs([{ label: t("creative.title"), href: "/creative" }, ...(title ? [{ label: title }] : [])]);
  }, [setBreadcrumbs, t, title]);

  useEffect(() => {
    setDraftPin(null);
  }, [selectedVersion?.id, selectedMediaId]);

  /** After switching to another version the video element is new; seek once it is there. */
  useEffect(() => {
    const seconds = pendingSeek.current;
    const video = videoRef.current;
    if (seconds === null || !video) return;
    pendingSeek.current = null;
    video.currentTime = seconds;
    video.focus();
  }, [selectedVersion?.id]);

  const seek = useCallback(
    (versionId: string, seconds: number) => {
      if (selectedVersion?.id === versionId && videoRef.current) {
        videoRef.current.currentTime = seconds;
        videoRef.current.focus();
        return;
      }
      pendingSeek.current = seconds;
      setSelectedVersionId(versionId);
    },
    [selectedVersion?.id],
  );

  const sourceLabel = useMemo(() => {
    const sourceId = item?.source?.id;
    if (!sourceId) return null;
    return roadmapQuery.data?.items.find((entry) => entry.id === sourceId)?.label ?? null;
  }, [item?.source?.id, roadmapQuery.data]);

  if (!selectedCompanyId || departmentsQuery.isLoading) return <PageSkeleton variant="detail" />;

  if (departmentsQuery.isError) {
    return <EmptyState icon={Inbox} title={t("creative.loadError")} message="" />;
  }

  if (validId && detailQuery.isLoading) return <PageSkeleton variant="detail" />;

  if (!validId || detailQuery.isError || !item) {
    const missing = !validId || (detailQuery.error instanceof ApiError && detailQuery.error.status === 404);
    return (
      <EmptyState
        icon={Clapperboard}
        title={missing ? t("creative.item.notFound") : t("creative.item.loadError")}
        message={missing ? t("creative.item.notFoundText") : ""}
        action={t("creative.item.back")}
        hideActionIcon
        onAction={() => navigate("/creative")}
      />
    );
  }

  /** The switch to the piece's company is under way. */
  if (!sameCompany) return <PageSkeleton variant="detail" />;

  const issueHref = `/issues/${item.issue.identifier ?? item.issue.id}`;
  const designScreens = item.designScreens ?? [];
  const canCompare = designScreens.length > 0;
  const viewerUser = accessQuery.data?.userId ?? null;
  const setMedia = selectedVersion?.media ?? [];
  const selectedMedia = setMedia.length > 0 ? pickMedia(setMedia, selectedMediaId) : null;
  /** The deciders (or an owner or admin) mark the newest set of an open piece, picture by picture. */
  const canMarkSet =
    Boolean(selectedVersion && newest && selectedVersion.id === newest.id) &&
    !(CREATIVE_CLOSED_STAGES as readonly string[]).includes(item.stage) &&
    (canManageDesignRoles(accessQuery.data, item.companyId) ||
      Boolean(viewerUser && item.deciders.some((person) => person.userId === viewerUser)));
  const viewer = selectedVersion && setMedia.length > 0 ? (
    <CreativeSetReview
      version={selectedVersion}
      comments={item.comments}
      canMark={canMarkSet}
      selectedMediaId={selectedMedia?.id ?? null}
      onSelectMedia={setSelectedMediaId}
      draftPin={draftPin}
      onPickPoint={setDraftPin}
    />
  ) : (
    <CreativeMediaViewer
      version={selectedVersion}
      comments={item.comments}
      videoRef={videoRef}
      draftPin={draftPin}
      onPickPoint={setDraftPin}
      onSeek={(seconds) => {
        if (selectedVersion) seek(selectedVersion.id, seconds);
      }}
    />
  );
  const canDecide = canDecideCreative({
    companyId: item.companyId,
    decision: selectedVersion?.decision ?? null,
    viewer: accessQuery.data,
  });
  /** An approved design's missing build task opens by its owners, admins or deciders. */
  const viewerId = accessQuery.data?.userId ?? null;
  const canOpenBuild =
    canManageDesignRoles(accessQuery.data, item.companyId) ||
    Boolean(viewerId && item.deciders.some((person) => person.userId === viewerId));
  const screenHref = item.designScreenId && item.projectId ? `/designs/${item.projectId}?screen=${item.designScreenId}` : null;

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      {!enabled ? <RoomlessBand companyId={item.companyId} /> : null}
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="break-words text-2xl font-semibold leading-tight text-foreground">{item.issue.title}</h1>
          <StagePill stage={item.stage} kind={item.kind} />
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
            {t(`creative.kinds.${item.kind}`)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {item.source ? (
            <Link
              to={`/roadmap/${item.source.id}`}
              className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 font-medium text-foreground underline-offset-4 hover:underline"
            >
              {t(sourceKindKey(item.source.kind))} · {creativeSourceName(item.source, sourceLabel)}
            </Link>
          ) : null}
          {item.project ? (
            <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{item.project.name}</span>
          ) : null}
          {item.requestedByDepartment ? (
            <RoomChip
              name={t("creative.card.requestedBy", { room: item.requestedByDepartment.name })}
              color={item.requestedByDepartment.color}
            />
          ) : null}
          <Link
            to={issueHref}
            className="inline-flex items-center rounded-full border border-border px-2 py-0.5 font-medium text-foreground underline-offset-4 hover:underline"
          >
            {t("creative.item.task", { id: item.issue.identifier ?? t("common.openTask") })}
          </Link>
          {item.issue.assigneeAgentName ? (
            <span className="text-muted-foreground">
              {t("creative.card.maker", { name: item.issue.assigneeAgentName })}
            </span>
          ) : null}
          {screenHref ? (
            <Link
              to={screenHref}
              className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 font-medium text-foreground underline-offset-4 hover:underline"
            >
              <LayoutGrid aria-hidden="true" className="size-3" />
              {t("creative.item.design.screenLink")}
            </Link>
          ) : null}
        </div>
        {selectedVersion?.verdict === "pending" ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 self-start lg:hidden"
            onClick={() => {
              const panel = document.getElementById("creative-decision");
              panel?.scrollIntoView({ behavior: "smooth", block: "start" });
              panel?.focus({ preventScroll: true });
            }}
          >
            {t("creative.item.decision.jump", { version: `v${selectedVersion.versionNumber}` })}
          </Button>
        ) : null}
      </header>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <section
            className="flex flex-col gap-5 rounded-xl border border-border bg-card p-4 md:p-5 xl:flex-row xl:items-start"
            aria-label={t("creative.item.media.label")}
          >
            <div className="flex min-w-0 flex-col gap-3 xl:flex-1">
              {canCompare || versionOptions.length >= 2 ? (
                <div className="flex flex-wrap gap-2">
                  {canCompare ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      aria-pressed={compare}
                      onClick={() => {
                        setCompare((value) => !value);
                        setCompareVersions(false);
                      }}
                    >
                      <Columns2 aria-hidden="true" />
                      {t("creative.item.compare.toggle")}
                    </Button>
                  ) : null}
                  {versionOptions.length >= 2 ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      aria-pressed={compareVersions}
                      onClick={() => {
                        setCompareVersions((value) => !value);
                        setCompare(false);
                      }}
                    >
                      <GitCompareArrows aria-hidden="true" />
                      {compareVersions ? t("creative.item.compare.abClose") : t("creative.item.compare.ab")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {compareVersions && versionOptions.length >= 2 ? (
                <RevisionCompare
                  options={versionOptions}
                  defaultLeft={versionOptions[1]?.key ?? null}
                  defaultRight={versionOptions[0]?.key ?? null}
                />
              ) : compare && canCompare ? (
                <div className="grid gap-4 md:grid-cols-2" aria-label={t("creative.item.compare.label")} role="group">
                  <CreativeCurrentScreen screens={designScreens} />
                  <div className="flex min-w-0 flex-col gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {t("creative.item.compare.proposal", {
                        version: selectedVersion ? `v${selectedVersion.versionNumber}` : "—",
                      })}
                    </span>
                    {viewer}
                  </div>
                </div>
              ) : (
                viewer
              )}
            </div>
            <div className="flex w-full flex-col gap-3 xl:w-72 xl:shrink-0">
              <CreativeVersionList
                versions={versions}
                selectedId={selectedVersion?.id ?? null}
                latestId={newest?.id ?? null}
                comments={item.comments}
                onSelect={setSelectedVersionId}
              />
            </div>
          </section>

          <CreativeComments
            item={item}
            selectedVersion={selectedVersion}
            selectedMedia={selectedMedia}
            onSelectMedia={(versionId, mediaId) => {
              setSelectedVersionId(versionId);
              setSelectedMediaId(mediaId);
            }}
            issueHref={issueHref}
            videoRef={videoRef}
            draftPin={draftPin}
            onClearPin={() => setDraftPin(null)}
            onSeek={seek}
          />

          <CreativeActivityList entries={item.activity ?? []} kind={item.kind} />
        </div>

        <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
          <CreativeDecisionPanel
            item={item}
            version={selectedVersion}
            canDecide={canDecide}
            issueHref={issueHref}
            loadFailed={accessQuery.isError}
          />
          {item.kind === "design" ? <BuildTaskChip piece={item} canOpen={canOpenBuild} /> : null}
          <CreativeContextCard item={item} sourceLabel={sourceLabel} />
          <CreativeStageStepper stage={item.stage} kind={item.kind} />
          {item.performance ? <CreativePerformanceCard performance={item.performance} /> : null}
          {item.source ? (
            <Button asChild variant="outline" className="min-h-11">
              <Link to={`/roadmap/${item.source.id}`}>{t(`creative.item.openSource.${item.source.kind}`)}</Link>
            </Button>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
