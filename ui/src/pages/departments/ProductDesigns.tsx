import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Columns2, ExternalLink, Inbox, LayoutGrid, Users } from "lucide-react";
import {
  designProposalIntentOf,
  type CreativeVersion,
  type DesignRevision,
  type DesignScreenDetail,
  type DesignScreensResponse,
} from "@paperclipai/shared";
import { Link, useNavigate, useParams, useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { accessApi } from "../../api/access";
import { ApiError } from "../../api/client";
import { departmentsApi } from "../../api/departments";
import { designScreenKeys, designScreensApi } from "../../api/designScreens";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { ToneChip } from "../../components/departments/creative/CreativeChips";
import { CreativeDecisionPanel } from "../../components/departments/creative/CreativeDecisionPanel";
import { CreativeMediaViewer } from "../../components/departments/creative/CreativeMediaViewer";
import {
  canDecideCreative,
  isUuid,
  latestVersion,
  type ViewerAccess,
} from "../../components/departments/creative/creative-model";
import { BuildTaskChip } from "../../components/departments/designs/BuildTaskChip";
import { DesignChat } from "../../components/departments/designs/DesignChat";
import { DesignRolesDialog } from "../../components/departments/designs/DesignRolesDialog";
import { RevisionCompare, type CompareOption } from "../../components/departments/designs/RevisionCompare";
import { RevisionList } from "../../components/departments/designs/RevisionList";
// Fork (design fix, decision 1): the screen list scrolls in a panel of its own instead of stretching the page.
import { ProductStoreSets } from "../../components/departments/designs/ProductStoreSets";
import { ScreenListPanel } from "../../components/departments/designs/ScreenListPanel";
import {
  SCREEN_STATUS_TONE,
  canManageDesignRoles,
  compareDefaults,
  designIntentKey,
  picturedRevisions,
  revisionLabelParts,
  screenStatusKey,
  webLink,
} from "../../components/departments/designs/design-model";
import { screenTitle } from "../../components/departments/designs/screen-list-model";
// Fork (UI tour A3): a product's screens open without rooms too, with a one-line band.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";

/** A missing or foreign product will not appear on a retry; other failures get two more tries. */
function retryUnlessMissing(failureCount: number, error: unknown) {
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return false;
  return failureCount < 2;
}

/** The selected screen's column: on narrow screens a pick in the list above scrolls it into view. */
const SCREEN_PANEL_ID = "design-screen-panel";

/**
 * Fork (design fix, decision 1): below the two-column width the list sits
 * above the screen, so a picked screen is brought into view; on wide screens
 * the panel and the screen are side by side and nothing moves.
 */
function revealPickedScreen() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  if (!window.matchMedia("(max-width: 1023px)").matches) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.requestAnimationFrame(() => {
    document.getElementById(SCREEN_PANEL_ID)?.scrollIntoView?.({ block: "start", behavior: reduce ? "auto" : "smooth" });
  });
}

/** A revision as the media viewer shows it (it reads a piece's version). */
function viewerVersion(revision: DesignRevision): CreativeVersion {
  return {
    media: [],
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
  };
}

/**
 * "Ürün tasarımları": a product's screens, each with its chat and every
 * revision. A message under a screen goes straight to the product's designer
 * (never through the PM); the designer posts a new revision; people switch
 * between revisions, compare two, and a decider approves one, which sends it
 * to the product's builder (plan §7.12, §7.14).
 */
export function ProductDesigns() {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const { projectId = "" } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [rolesOpen, setRolesOpen] = useState(false);
  const validId = isUuid(projectId);
  const companyId = selectedCompanyId ?? "";

  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  const listQuery = useQuery({
    queryKey: designScreenKeys.list(projectId),
    queryFn: () => designScreensApi.list(projectId),
    enabled: validId,
    retry: retryUnlessMissing,
  });
  const accessQuery = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    retry: false,
    staleTime: 30_000,
  });

  const data = listQuery.data ?? null;
  const screens = data?.screens ?? [];
  const requestedScreenId = searchParams.get("screen");
  const selectedScreenId =
    requestedScreenId && screens.some((screen) => screen.id === requestedScreenId) ? requestedScreenId : screens[0]?.id ?? null;
  const productName = data?.project.name ?? "";
  const canManage = canManageDesignRoles(accessQuery.data, companyId);

  useEffect(() => {
    setBreadcrumbs([{ label: t("designs.title") }, ...(productName ? [{ label: productName }] : [])]);
  }, [productName, setBreadcrumbs, t]);

  const selectScreen = (screenId: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("screen", screenId);
    setSearchParams(next, { replace: true });
    revealPickedScreen();
  };

  if (!selectedCompanyId || departmentsQuery.isLoading) return <PageSkeleton variant="detail" />;
  if (departmentsQuery.isError) return <EmptyState icon={Inbox} title={t("designs.loadError")} message="" />;
  if (validId && listQuery.isLoading) return <PageSkeleton variant="detail" />;
  if (!validId || listQuery.isError || !data) {
    const missing = !validId || (listQuery.error instanceof ApiError && listQuery.error.status === 404);
    return (
      <EmptyState
        icon={LayoutGrid}
        title={missing ? t("designs.notFoundTitle") : t("designs.loadError")}
        message={missing ? t("designs.notFoundText") : listQuery.error instanceof Error ? listQuery.error.message : ""}
        action={t("designs.back")}
        hideActionIcon
        onAction={() => navigate("/creative")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      {!enabled ? <RoomlessBand companyId={companyId} /> : null}
      <ProductHeader data={data} canManage={canManage} onOpenRoles={() => setRolesOpen(true)} />
      {/* Fork (creative sets): the product's store and custom product page picture sets. */}
      <ProductStoreSets companyId={companyId} projectId={projectId} />

      {screens.length === 0 ? (
        <EmptyState icon={LayoutGrid} title={t("designs.emptyTitle")} message={t("designs.empty")} />
      ) : (
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          <ScreenListPanel screens={screens} selectedId={selectedScreenId} onSelect={selectScreen} />
          <div id={SCREEN_PANEL_ID} className="flex min-w-0 flex-1 scroll-mt-24 flex-col gap-6">
            {selectedScreenId ? (
              <ScreenPanel
                key={selectedScreenId}
                screenId={selectedScreenId}
                companyId={companyId}
                canManage={canManage}
                viewer={accessQuery.data ?? null}
                accessFailed={accessQuery.isError}
                onOpenRoles={() => setRolesOpen(true)}
              />
            ) : (
              <p className="text-sm text-muted-foreground">{t("designs.pickScreen")}</p>
            )}
          </div>
        </div>
      )}

      {canManage ? (
        <DesignRolesDialog
          open={rolesOpen}
          onOpenChange={setRolesOpen}
          companyId={companyId}
          projectId={projectId}
          roles={data.roles}
        />
      ) : null}
    </div>
  );
}

function ProductHeader({
  data,
  canManage,
  onOpenRoles,
}: {
  data: DesignScreensResponse;
  canManage: boolean;
  onOpenRoles: () => void;
}) {
  const { t } = useForkTranslation();
  const { roles, deciders } = data;
  const notSet = t("designs.header.notSet");
  const site = webLink(roles.designSiteUrl);
  const deciderNames = deciders.map((person) => person.name ?? "—").join(", ") || t("decisionCenter.noDeciders");
  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">{t("designs.title")}</p>
          <h1 className="break-words text-2xl font-semibold leading-tight text-foreground">{data.project.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {site ? (
            <Button asChild variant="outline" className="min-h-11">
              <a href={site} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden="true" />
                {t("designs.header.site")}
              </a>
            </Button>
          ) : null}
          {canManage ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={onOpenRoles}>
              <Users aria-hidden="true" />
              {t("designs.header.roles")}
            </Button>
          ) : null}
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <li>{t("designs.header.designer", { name: roles.designer?.name ?? notSet })}</li>
        <li>{t("designs.header.builder", { name: roles.builder?.name ?? notSet })}</li>
        <li>{t("designs.header.coordinator", { name: roles.coordinator?.name ?? notSet })}</li>
        <li>{t("designs.header.deciders", { names: deciderNames })}</li>
        <li>{t(`designs.header.decision_${roles.decisionCategory}`)}</li>
      </ul>
    </header>
  );
}

function ScreenPanel({
  screenId,
  companyId,
  canManage,
  viewer,
  accessFailed,
  onOpenRoles,
}: {
  screenId: string;
  companyId: string;
  canManage: boolean;
  viewer: ViewerAccess | null;
  accessFailed: boolean;
  onOpenRoles: () => void;
}) {
  const { t } = useForkTranslation();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [draftPin, setDraftPin] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const detailQuery = useQuery({
    queryKey: designScreenKeys.detail(screenId),
    queryFn: () => designScreensApi.detail(screenId),
    retry: retryUnlessMissing,
  });
  const detail: DesignScreenDetail | null = detailQuery.data ?? null;
  const revisions = detail?.revisions ?? [];
  const selected = revisions.find((revision) => revision.key === selectedKey) ?? revisions[0] ?? null;
  const baselineLabel = detail?.screen.current?.versionLabel ?? null;

  useEffect(() => {
    setDraftPin(null);
  }, [selected?.key]);

  const labelOf = (revision: DesignRevision) => {
    const parts = revisionLabelParts(revision, baselineLabel);
    return t(parts.key, parts.values);
  };
  const compareOptions: CompareOption[] = useMemo(
    () =>
      picturedRevisions(revisions).map((revision) => {
        const parts = revisionLabelParts(revision, baselineLabel);
        return {
          key: revision.key,
          label: t(parts.key, parts.values),
          attachment: revision.attachment ? { url: revision.attachment.url, contentType: revision.attachment.contentType } : null,
        };
      }),
    [revisions, baselineLabel, t],
  );
  const defaults = useMemo(() => compareDefaults(revisions), [revisions]);

  if (detailQuery.isLoading) return <PageSkeleton variant="detail" />;
  if (detailQuery.isError || !detail) {
    return (
      <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-destructive">
        {t("designs.screen.loadError")} {detailQuery.error instanceof Error ? detailQuery.error.message : ""}
      </p>
    );
  }

  const { screen } = detail;
  const name = screenTitle(screen);
  const open = detail.openProposal;
  // Fork (design fix): what the open proposal is for (a fix or a design change; null when made before intents).
  const openIntent = open ? designProposalIntentOf(open.brief) : null;
  const openIntentKey = designIntentKey(openIntent);
  const openVersions = open?.versions ?? [];
  const decisionVersion = latestVersion(openVersions);
  const canDecide = open
    ? canDecideCreative({ companyId: open.companyId, decision: decisionVersion?.decision ?? null, viewer })
    : false;
  /** The newest approved proposal: its build task, or the banner that opens it. */
  const approved = detail.proposals.find((proposal) => ["final", "live", "measuring"].includes(proposal.stage)) ?? null;
  const viewerId = viewer?.userId ?? null;
  const canOpenBuild = canManage || Boolean(viewerId && detail.deciders.some((person) => person.userId === viewerId));
  const sourceUrl = webLink(screen.sourceUrl);

  return (
    <>
      <section
        className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 md:p-5"
        aria-labelledby="design-screen-title"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="design-screen-title" className="text-lg font-semibold text-foreground">
            {name}
          </h2>
          <ToneChip tone={SCREEN_STATUS_TONE[screen.status]}>{t(screenStatusKey(screen.status))}</ToneChip>
          {open ? (
            <Link
              to={`/creative/${open.id}`}
              className="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground underline-offset-4 hover:underline"
            >
              {openIntentKey
                ? t("designs.screen.proposalWithIntent", {
                  intent: t(openIntentKey),
                  task: open.issue.identifier ?? open.issue.title,
                })
                : t("designs.screen.proposal", { task: open.issue.identifier ?? open.issue.title })}
            </Link>
          ) : null}
          {sourceUrl ? (
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
            >
              {t("creative.item.compare.openSource")}
            </a>
          ) : null}
          {detail.hiddenProposalCount > 0 ? (
            <span className="text-xs text-muted-foreground">
              {t("designs.screen.hidden", { count: detail.hiddenProposalCount })}
            </span>
          ) : null}
        </div>

        {compareOptions.length >= 2 ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 self-start"
            aria-pressed={compareOpen}
            onClick={() => setCompareOpen((value) => !value)}
          >
            <Columns2 aria-hidden="true" />
            {compareOpen ? t("designs.compare.close") : t("designs.compare.open")}
          </Button>
        ) : null}

        {/* Fork (design fix, decision 1): the picture takes the whole column until the widest screens. */}
        <div className="flex flex-col gap-5 2xl:flex-row 2xl:items-start">
          <div className="flex min-w-0 flex-col gap-3 2xl:flex-1">
            {compareOpen ? (
              <RevisionCompare options={compareOptions} defaultLeft={defaults.left} defaultRight={defaults.right} />
            ) : selected ? (
              <CreativeMediaViewer
                version={viewerVersion(selected)}
                comments={detail.comments}
                videoRef={videoRef}
                draftPin={draftPin}
                // Points are marked on a revision only: the baseline is no revision a message can be about.
                onPickPoint={selected.kind === "version" ? setDraftPin : undefined}
                onSeek={(seconds) => {
                  if (videoRef.current) videoRef.current.currentTime = seconds;
                }}
                label={labelOf(selected)}
              />
            ) : (
              <p className="rounded-xl bg-muted p-6 text-center text-sm text-muted-foreground">{t("designs.screen.noLive")}</p>
            )}
          </div>
          <div className="flex w-full flex-col gap-3 2xl:w-72 2xl:shrink-0">
            <RevisionList
              revisions={revisions}
              selectedKey={selected?.key ?? null}
              onSelect={(key) => {
                setSelectedKey(key);
                setCompareOpen(false);
              }}
              baselineVersionLabel={baselineLabel}
              openProposalId={open?.id ?? null}
              onGoBack={(label, key) => {
                // The message names that revision, so it is also the one the message is about.
                setSelectedKey(key);
                setCompareOpen(false);
                setDraft(t("designs.revisions.goBackText", { label }));
              }}
            />
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-6 2xl:flex-row 2xl:items-start">
        <div className="min-w-0 flex-1">
          <DesignChat
            screenId={screen.id}
            comments={detail.comments}
            revisions={revisions}
            activity={detail.activity}
            openProposal={
              open ? { issueId: open.issueId, assigneeName: open.issue.assigneeAgentName, intent: openIntent } : null
            }
            designerName={detail.roles.designer?.name ?? null}
            retired={screen.status === "retired"}
            baselineVersionLabel={baselineLabel}
            selectedRevision={selected}
            draftPin={draftPin}
            onClearPin={() => setDraftPin(null)}
            draft={draft}
            onDraftChange={setDraft}
            onOpenRoles={canManage ? onOpenRoles : undefined}
          />
        </div>
        {(open && decisionVersion) || approved ? (
          <aside className="flex w-full flex-col gap-4 2xl:w-80 2xl:shrink-0" aria-label={t("designs.decision.title")}>
            {open && decisionVersion ? (
              <CreativeDecisionPanel
                item={open}
                version={decisionVersion}
                canDecide={canDecide}
                issueHref={`/issues/${open.issue.identifier ?? open.issue.id}`}
                loadFailed={accessFailed}
              />
            ) : null}
            {approved ? (
              <BuildTaskChip
                piece={approved}
                builderName={detail.roles.builder?.name ?? null}
                canOpen={canOpenBuild}
                onOpenRoles={canManage ? onOpenRoles : undefined}
              />
            ) : null}
          </aside>
        ) : null}
      </div>
    </>
  );
}
