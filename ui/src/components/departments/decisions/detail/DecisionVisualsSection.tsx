import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CREATIVE_CLOSED_STAGES, type CreativeVersion, type DecisionDetailOrigin, type DesignRevision } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Skeleton } from "@/components/ui/skeleton";
import { accessApi } from "../../../../api/access";
import { creativeApi, creativeKeys } from "../../../../api/creative";
import { queryKeys } from "../../../../lib/queryKeys";
import { designScreenKeys, designScreensApi } from "../../../../api/designScreens";
import { useForkTranslation } from "../../../../i18n";
import { CreativeMediaViewer } from "../../creative/CreativeMediaViewer";
// Fork (creative sets): a set is gone through picture by picture where it is decided.
import { CreativeSetReview } from "../../creative/CreativeSetReview";
import { latestVersion, sortVersions } from "../../creative/creative-model";
import { canManageDesignRoles } from "../../designs/design-model";
import { RevisionCompare, type CompareOption } from "../../designs/RevisionCompare";
import { RevisionList } from "../../designs/RevisionList";
import { picturedRevisions, revisionLabelParts } from "../../designs/design-model";
import { SectionError } from "../../rooms/SectionError";
import { DetailSection } from "./DetailSection";
import { decidedCompareDefaults, decidedRevisionDefaults } from "./decision-detail-model";

type Creative = NonNullable<DecisionDetailOrigin["creative"]>;

const linkClass = "text-xs font-medium text-foreground underline-offset-4 hover:underline";

/** A screen revision as the media viewer reads a version (no point can be marked here). */
function revisionAsVersion(revision: DesignRevision): CreativeVersion {
  return {
    id: revision.versionId ?? revision.key,
    creativeItemId: revision.proposal?.id ?? "",
    versionNumber: revision.versionNumber ?? 0,
    attachment: revision.attachment,
    stage: revision.proposal?.stage ?? "live",
    note: revision.note,
    createdByAgent: null,
    createdByUserId: null,
    createdByUserName: null,
    verdict: revision.verdict,
    decisionInteractionId: null,
    decision: null,
    decidedByName: null,
    decisionNote: null,
    createdAt: revision.createdAt ?? "",
    media: [],
  };
}

function Loading() {
  return <Skeleton className="h-64 w-full rounded-xl" />;
}

/**
 * A design proposal: the picture in the app now next to the revision this
 * decision is about, the list of every revision and the screen's chat.
 */
function DesignRevisions({ screen, decidedVersionId }: { screen: NonNullable<Creative["designScreen"]>; decidedVersionId: string | null }) {
  const { t } = useForkTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const query = useQuery({
    queryKey: designScreenKeys.detail(screen.id),
    queryFn: () => designScreensApi.detail(screen.id),
    retry: false,
  });
  const detail = query.data ?? null;
  const revisions = useMemo(() => detail?.revisions ?? [], [detail]);
  const baselineLabel = detail?.screen.current?.versionLabel ?? null;
  const decidedKey = decidedVersionId ? revisions.find((revision) => revision.versionId === decidedVersionId)?.key ?? null : null;
  const labelOf = (revision: DesignRevision) => {
    const parts = revisionLabelParts(revision, baselineLabel);
    const label = t(parts.key, parts.values);
    return revision.key === decidedKey ? t("decisionDetail.visuals.decided", { label }) : label;
  };
  const options: CompareOption[] = picturedRevisions(revisions).map((revision) => ({
    key: revision.key,
    label: labelOf(revision),
    attachment: revision.attachment ? { url: revision.attachment.url, contentType: revision.attachment.contentType } : null,
  }));
  const defaults = decidedRevisionDefaults(revisions, decidedKey);
  const selected =
    revisions.find((revision) => revision.key === selectedKey)
    ?? revisions.find((revision) => revision.key === decidedKey)
    ?? revisions[0]
    ?? null;

  if (query.isLoading) return <Loading />;
  if (query.isError || !detail) {
    return <SectionError title={t("decisionDetail.visuals.loadError")} error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (revisions.length === 0) return <p className="text-sm text-muted-foreground">{t("decisionDetail.visuals.empty")}</p>;

  return (
    <div className="flex flex-col gap-5 xl:flex-row xl:items-start">
      <div className="flex min-w-0 flex-col gap-3 xl:flex-1">
        {options.length >= 2 && !selectedKey ? (
          // Keyed by its defaults, so it opens on the decided revision once that is known.
          <RevisionCompare
            key={`${defaults.left}|${defaults.right}`}
            options={options}
            defaultLeft={defaults.left}
            defaultRight={defaults.right}
          />
        ) : selected ? (
          <CreativeMediaViewer
            version={revisionAsVersion(selected)}
            comments={[]}
            videoRef={videoRef}
            draftPin={null}
            onSeek={(seconds) => {
              if (videoRef.current) videoRef.current.currentTime = seconds;
            }}
            label={labelOf(selected)}
          />
        ) : null}
      </div>
      <div className="flex w-full flex-col gap-3 xl:w-72 xl:shrink-0">
        <RevisionList
          revisions={revisions}
          selectedKey={selectedKey ?? selected?.key ?? null}
          onSelect={(key) => setSelectedKey((current) => (current === key ? null : key))}
          baselineVersionLabel={baselineLabel}
          openProposalId={detail.openProposal?.id ?? null}
        />
      </div>
    </div>
  );
}

/**
 * A creative piece: the version this decision is about next to the one
 * before it (or, for an older decision, next to the newest), or the one
 * version it has.
 */
function CreativeVersions({
  itemId,
  subjectId,
  decidedVersionId,
}: {
  itemId: string;
  subjectId: string;
  decidedVersionId: string | null;
}) {
  const { t } = useForkTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [draftPin, setDraftPin] = useState<{ x: number; y: number } | null>(null);
  const query = useQuery({
    queryKey: creativeKeys.detail(itemId),
    queryFn: () => creativeApi.get(itemId),
    retry: false,
  });
  const accessQuery = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    retry: false,
    staleTime: 30_000,
  });
  const versions = useMemo(() => sortVersions(query.data?.versions ?? []), [query.data]);
  // The server names the decided version; the piece's own versions say it too (their decision card).
  const decided =
    versions.find((version) => version.id === decidedVersionId)
    ?? versions.find((version) => version.decisionInteractionId === subjectId)
    ?? null;
  const options: CompareOption[] = versions
    .filter((version) => version.attachment)
    .map((version) => {
      const label = `v${version.versionNumber}`;
      return {
        key: version.id,
        label: version.id === decided?.id ? t("decisionDetail.visuals.decided", { label }) : label,
        attachment: version.attachment ? { url: version.attachment.url, contentType: version.attachment.contentType } : null,
      };
    });
  const defaults = decidedCompareDefaults(
    options.map((option) => option.key),
    decided?.id ?? null,
  );

  if (query.isLoading) return <Loading />;
  if (query.isError || !query.data) {
    return <SectionError title={t("decisionDetail.visuals.loadError")} error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (versions.length === 0) return <p className="text-sm text-muted-foreground">{t("decisionDetail.visuals.empty")}</p>;
  // Fork (creative sets): the decided set, picture by picture, marked by its deciders before they answer.
  const decidedSet = decided && decided.media.length > 0 ? decided : null;
  if (decidedSet) {
    const piece = query.data;
    const userId = accessQuery.data?.userId ?? null;
    const canMark =
      decidedSet.id === latestVersion(versions)?.id &&
      !(CREATIVE_CLOSED_STAGES as readonly string[]).includes(piece.stage) &&
      (canManageDesignRoles(accessQuery.data, piece.companyId) ||
        Boolean(userId && piece.deciders.some((person) => person.userId === userId)));
    return (
      <CreativeSetReview
        version={decidedSet}
        comments={piece.comments}
        canMark={canMark}
        selectedMediaId={selectedMediaId}
        onSelectMedia={(mediaId) => {
          setSelectedMediaId(mediaId);
          setDraftPin(null);
        }}
        draftPin={draftPin}
        onPickPoint={setDraftPin}
      />
    );
  }
  if (options.length >= 2) {
    return (
      <RevisionCompare
        key={`${defaults.left}|${defaults.right}`}
        options={options}
        defaultLeft={defaults.left}
        defaultRight={defaults.right}
      />
    );
  }
  const shown = decided ?? versions[0] ?? null;
  return (
    <CreativeMediaViewer
      version={shown}
      comments={query.data.comments}
      videoRef={videoRef}
      draftPin={null}
      onSeek={(seconds) => {
        if (videoRef.current) videoRef.current.currentTime = seconds;
      }}
      label={shown && shown.id === decided?.id ? t("decisionDetail.visuals.decided", { label: `v${shown.versionNumber}` }) : undefined}
    />
  );
}

/**
 * For creative and design decisions: the versions or revisions side by side
 * (the creative page's own viewer, list and compare), opening on the version
 * this decision is about, and a link to the design's chat or the piece.
 */
export function DecisionVisualsSection({ creative, subjectId }: { creative: Creative | null; subjectId: string }) {
  const { t } = useForkTranslation();
  if (!creative) return null;
  const screen = creative.kind === "design" ? creative.designScreen : null;
  const decidedVersionId = creative.decidedVersion?.id ?? null;

  return (
    <DetailSection
      title={t(screen ? "decisionDetail.visuals.titleDesign" : "decisionDetail.visuals.titleCreative")}
      actions={
        <span className="flex flex-wrap items-center gap-3">
          {screen ? (
            <Link to={`/designs/${screen.projectId}?screen=${screen.id}`} className={linkClass}>
              {t("decisionDetail.visuals.openChat")}
            </Link>
          ) : null}
          <Link to={`/creative/${creative.id}`} className={linkClass}>
            {t("decisionDetail.visuals.openPiece")}
          </Link>
        </span>
      }
    >
      {screen ? (
        <DesignRevisions screen={screen} decidedVersionId={decidedVersionId} />
      ) : (
        <CreativeVersions itemId={creative.id} subjectId={subjectId} decidedVersionId={decidedVersionId} />
      )}
    </DetailSection>
  );
}
