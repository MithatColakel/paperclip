export { departmentService, toDepartment, type DepartmentService, type RoutingTarget } from "./departments.js";
export {
  decisionRoutingService,
  type DecisionRoutingService,
  type DecisionRouteDenial,
  type PreparedDecisionRoute,
} from "./decision-routing.js";
// Fork (UI tour B6): cancel, skip and a person's withdraw of a routed question (routes/issues.ts).
export { routedQuestionCloseDenial, type DecisionCloseActor } from "./decision-close-guard.js";
export { roadmapService, toRoadmapItem, checklistFromTemplate, releasePlatformFor } from "./roadmap.js";
export { creativeService, toCreativeItem, versionVerdict, roadmapLinkSummary, type CreativeTaskRef } from "./creative.js";
export { activityLine, creativeActivity, designScreensForProposal } from "./creative-extras.js";
export {
  approvalOutcome,
  clearApprovalOutcomeAfterResubmit,
  decisionOutcomeService,
  effectiveDecisionOutcome,
  interactionOutcome,
  readChangesRequestedMarker,
  recordApprovalOutcomeAfterDecision,
  recordDecisionOutcomeOnAnswer,
} from "./decision-outcome.js";
export { performanceService, summarizeMetrics, toPerformanceMetric } from "./performance.js";
export { designScreenService, proposalTaskDescription, proposalTitleSuffix } from "./design-screens.js";
// Fork (design fix): the screen's history (revision list and its delete guards) and the fix rules.
export { assertAttachmentNotInDesignHistory, assertIssueNotInDesignHistory, screenRevisions } from "./design-history.js";
export {
  DESIGN_FIX_OPEN_CODE,
  DESIGN_REJECT_REASON_LABEL,
  DESIGN_REJECT_REASON_REQUIRED_CODE,
  applyApprovedFix,
  assertAgentMayCloseDesignPiece,
  assertDesignCardRejectReason,
  assertDesignFixTaskClosable,
  designCardPayload,
  designVersionCards,
  onDesignFixRejected,
  rejectedFixComment,
} from "./design-fix.js";
export { briefForCreate, briefForUpdate, replacedBaselineOf } from "./design-brief.js";
// Fork (design revisions): product roles, one-call revisions, the shared piece comment path and approval.
export { designRolesService, type DesignRolesService } from "./design-roles.js";
export { createRoutedDecisionCard, postVersionWithCard, versionCardMedia, type DecisionCardActor } from "./decision-cards.js";
export { addPieceComment, pieceCommentCopy, pieceCommentPrefix, wakeAssigneeForTaskComment } from "./piece-comments.js";
export {
  buildTaskClosingLine,
  buildTaskExecutionPolicy,
  buildTaskTexts,
  onDecisionRecorded,
  openBuildTask,
} from "./design-approval.js";
export { designScreenStates, revisionLabel, isApprovedDesignStage } from "./creative-extras.js";
// Fork (room setup): Settings › Odalar.
export { roomSetupService, type RoomSetupService, type ArchiveOutcome, type CategoryChange } from "./room-setup.js";
// Fork (decision detail, UI tour B4 and B7): one decision with its context.
export {
  answerOfResult,
  assigneeBeforeChangeOf,
  assigneeChangeOf,
  decisionDetailService,
  noteOfResult,
  type DecisionDetailService,
  type DecisionDetailViewer,
} from "./decision-detail.js";
