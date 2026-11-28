import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Inbox, SearchX } from "lucide-react";
import type { DecisionDetail as DecisionDetailData } from "@paperclipai/shared";
import { Link, useNavigate, useParams } from "@/lib/router";
import { ApiError } from "../../api/client";
import { departmentsApi } from "../../api/departments";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { DecisionCenterCard } from "../../components/departments/DecisionCenterCard";
import { RoomChip } from "../../components/departments/RoomChip";
// Fork (UI tour A3): without rooms the page works, with the one-line band on top.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";
import { ToneChip } from "../../components/departments/creative/CreativeChips";
import { DecisionCommentsSection } from "../../components/departments/decisions/detail/DecisionCommentsSection";
import { DecisionOriginSection } from "../../components/departments/decisions/detail/DecisionOriginSection";
import { DecisionSummary } from "../../components/departments/decisions/detail/DecisionSummary";
import { DecisionTechnicalSection } from "../../components/departments/decisions/detail/DecisionTechnicalSection";
import { DecisionTimelineSection } from "../../components/departments/decisions/detail/DecisionTimelineSection";
import { DecisionVisualsSection } from "../../components/departments/decisions/detail/DecisionVisualsSection";
import { DelegationSuggestion } from "../../components/departments/decisions/detail/DelegationSuggestion";
import { RoomRulesSection } from "../../components/departments/decisions/detail/RoomRulesSection";
import { SimilarDecisionsSection } from "../../components/departments/decisions/detail/SimilarDecisionsSection";
import {
  decisionDetailKeys,
  decisionTitle,
  isDecisionPath,
  outcomeLabelKey,
  outcomeTone,
} from "../../components/departments/decisions/detail/decision-detail-model";

/** A missing or foreign decision will not appear on a retry; other failures get two more tries. */
function retryUnlessMissing(failureCount: number, error: unknown) {
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return false;
  return failureCount < 2;
}

/**
 * "Karar ayrıntısı" (UI tour B4): one decision with everything around it —
 * the card with its answer buttons while it waits (or how it ended), where it
 * came from, how it got here, similar decisions, the room's standing rules,
 * the task's comments by people and, for creative and design decisions, the
 * versions side by side. B7: after a run of approvals, a quiet suggestion to
 * leave this type of decision to the room.
 */
export function DecisionDetail() {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const { subjectKind = "", subjectId = "" } = useParams<{ subjectKind: string; subjectId: string }>();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const validPath = isDecisionPath(subjectKind, subjectId);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  // UI tour A3: the page works without rooms too (the decision then went to the owners).
  const roomless = departmentsQuery.data?.enabled === false;
  const detailKey = decisionDetailKeys.detail(companyId, subjectKind, subjectId);
  const detailQuery = useQuery({
    queryKey: detailKey,
    queryFn: () => departmentsApi.decisionDetail(companyId, subjectKind as DecisionDetailData["subject"]["kind"], subjectId),
    enabled: Boolean(selectedCompanyId) && validPath,
    retry: retryUnlessMissing,
  });
  const detail = detailQuery.data ?? null;
  const title = detail ? decisionTitle(t, detail) : null;

  useEffect(() => {
    setBreadcrumbs([{ label: t("decisionCenter.title"), href: "/decision-center" }, ...(title ? [{ label: title }] : [])]);
  }, [setBreadcrumbs, t, title]);

  if (!selectedCompanyId || departmentsQuery.isLoading) return <PageSkeleton variant="detail" />;

  if (departmentsQuery.isError) {
    return <EmptyState icon={Inbox} title={t("decisionDetail.loadError")} message="" />;
  }

  if (validPath && detailQuery.isLoading) return <PageSkeleton variant="detail" />;

  const missing = !validPath || (detailQuery.error instanceof ApiError && detailQuery.error.status === 404);
  if (missing) {
    return (
      <EmptyState
        icon={SearchX}
        title={t("decisionDetail.notFoundTitle")}
        message={t("decisionDetail.notFoundText")}
        action={t("decisionDetail.backToCenter")}
        hideActionIcon
        onAction={() => navigate("/decision-center")}
      />
    );
  }

  if (detailQuery.isError || !detail) {
    const reason = detailQuery.error instanceof Error ? detailQuery.error.message : "";
    return (
      <EmptyState
        icon={Inbox}
        title={t("decisionDetail.loadError")}
        message={reason}
        action={t("common.retry")}
        hideActionIcon
        onAction={() => void detailQuery.refetch()}
      />
    );
  }

  // Keyed by the decision, so moving to an earlier or similar one starts its page afresh.
  return (
    <DecisionDetailView
      key={`${detail.subject.kind}:${detail.subject.id}`}
      detail={detail}
      detailKey={detailKey}
      roomless={roomless}
    />
  );
}

function DecisionDetailView({
  detail,
  detailKey,
  roomless,
}: {
  detail: DecisionDetailData;
  detailKey: readonly unknown[];
  /** The company has no rooms (UI tour A3): a one-line band on top, and the card names no room. */
  roomless: boolean;
}) {
  const { t } = useForkTranslation();
  const originHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const outcome = detail.outcome;
  /** While it waits, the Decision Center's own card answers it here; otherwise a summary. */
  const showCard = Boolean(detail.item) && !outcome;

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      {roomless ? <RoomlessBand companyId={detail.companyId} /> : null}
      <header className="flex flex-col gap-2">
        <Link
          to="/decision-center"
          className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t("decisionDetail.back")}
        </Link>
        <h1 className="text-xl font-semibold text-foreground">{t("decisionDetail.title")}</h1>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* The answer card names the room and the type itself; the header names them for the summary. */}
          {detail.room && !showCard ? (
            <RoomChip
              name={detail.room.name}
              color={detail.room.color}
              suffix={detail.category ? t(`categories.${detail.category}`) : null}
            />
          ) : null}
          {outcome ? (
            <ToneChip tone={outcomeTone(outcome.outcome)} className="font-semibold">
              {t(outcomeLabelKey(outcome.outcome))}
            </ToneChip>
          ) : (
            <ToneChip tone="--status-task-in_progress">{t("decisionDetail.pending")}</ToneChip>
          )}
        </div>
      </header>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {/* On its own page the card links nowhere else and leaves the technical part to the rail. */}
          {showCard ? (
            <DecisionCenterCard item={detail.item!} showDetailLink={false} showTechnicalDetails={false} roomless={roomless} />
          ) : (
            <DecisionSummary detail={detail} />
          )}
          <DelegationSuggestion detail={detail} onClosed={() => originHeadingRef.current?.focus()} />
          <DecisionOriginSection detail={detail} headingRef={originHeadingRef} />
          <DecisionVisualsSection creative={detail.origin.creative} subjectId={detail.subject.id} />
          <DecisionTimelineSection timeline={detail.timeline} />
          <DecisionCommentsSection detail={detail} detailKey={detailKey} />
        </div>
        <aside className="flex w-full min-w-0 flex-col gap-4 lg:w-80 lg:shrink-0">
          {/* Similar decisions are of the same room (the server finds none without rooms), and so are the rules. */}
          {roomless ? null : <SimilarDecisionsSection similar={detail.similar} />}
          {roomless ? null : <RoomRulesSection room={detail.room} rules={detail.standingRules} />}
          <DecisionTechnicalSection technical={detail.technicalDetails} />
        </aside>
      </div>
    </div>
  );
}
