/**
 * Fork (Talepler, 2026-12-04): a Trello-like board where people enter
 * requests. The intake agent ("Talep asistanı") asks the person what it needs
 * and hands the clear request to the planner (the project manager), who opens
 * the real tasks under it. Plan: doc/plans/2026-12-04-talepler.md.
 */
import { z } from "zod";
import { ISSUE_PRIORITIES, type IssuePriority } from "./constants.js";

/** The `issues.origin_kind` of a request. */
export const REQUEST_ORIGIN_KIND = "human_request" as const;

/**
 * Board columns, derived on every read (never stored):
 * - `new`: the intake agent holds it and asked nothing yet;
 * - `waiting`: a question or a plan approval on the request waits for the person;
 * - `planning`: the planner holds it and no task is open yet;
 * - `working`: some of its tasks are open;
 * - `review`: its tasks are finished (since the person last sent it back) and it waits for the person's "Tamam";
 * - `done`: closed.
 */
export const REQUEST_COLUMNS = ["new", "waiting", "planning", "working", "review", "done"] as const;
export type RequestColumn = (typeof REQUEST_COLUMNS)[number];

export const REQUEST_SOURCES = ["board", "trello_import"] as const;
export type RequestSource = (typeof REQUEST_SOURCES)[number];

export const REQUEST_CLOSED_REASONS = ["accepted", "auto_closed", "cancelled"] as const;
export type RequestClosedReason = (typeof REQUEST_CLOSED_REASONS)[number];

/** Days a finished request waits for "Tamam" before it closes by itself, unless the board sets another. */
export const REQUEST_AUTO_CLOSE_DAYS_DEFAULT = 3;
export const REQUEST_AUTO_CLOSE_DAYS_MIN = 1;
export const REQUEST_AUTO_CLOSE_DAYS_MAX = 30;
/** A new request nobody picked up in this many minutes wakes its intake agent again. */
export const REQUEST_NEW_NUDGE_MINUTES = 60;
/** A request whose open tasks did not move in this many hours is marked "Takıldı". */
export const REQUEST_STALL_HOURS = 48;
/** The stall check wakes a stuck request's holder at most once in this many hours. */
export const REQUEST_NUDGE_INTERVAL_HOURS = 24;
/** Closed requests stay in the Bitti column this many days; older ones are in the archive. */
export const REQUEST_DONE_VISIBLE_DAYS = 14;
/** How deep the board looks for a request's tasks (children, their children, …). */
export const REQUEST_TREE_MAX_DEPTH = 6;
/**
 * A request is a "big job" (the planner asks the person to approve the plan
 * before it opens tasks) when it needs more tasks than this or more than one
 * room (owner decision 2026-12-04).
 */
export const REQUEST_BIG_JOB_MAX_TASKS = 3;
export const REQUEST_TITLE_MAX = 200;
export const REQUEST_DESCRIPTION_MAX = 20_000;

/** Which column a request stands in. Pure, so the server and tests share one rule. */
export function deriveRequestColumn(input: {
  /** The request task's status. */
  status: string;
  /** The request's own pending questions and confirmations. */
  openRequestQuestions: number;
  /** Its direct tasks (children). */
  childTotal: number;
  /** Its direct tasks that are not done or cancelled. */
  childOpen: number;
  /** The intake agent holds the request (or nobody does). */
  heldByIntake: boolean;
  /** The person sent it back after its tasks last finished: it is being clarified again, not checked. */
  reopenedAfterTasks?: boolean;
}): RequestColumn | "cancelled" {
  if (input.status === "cancelled") return "cancelled";
  if (input.status === "done") return "done";
  if (input.openRequestQuestions > 0) return "waiting";
  if (input.childOpen > 0) return "working";
  // Its tasks are finished: the person checks it at once (the intake agent's summary follows).
  if (input.childTotal > 0 && !input.reopenedAfterTasks) return "review";
  return input.heldByIntake ? "new" : "planning";
}

export interface RequestPersonRef {
  userId: string;
  name: string | null;
}

export interface RequestAgentRef {
  id: string;
  name: string;
  status: string;
}

export type RequestHolder =
  | { kind: "agent"; id: string; name: string }
  | { kind: "user"; id: string; name: string | null };

export interface RequestBoardSettings {
  companyId: string;
  /** False until an owner or admin picks the intake and planner agents. */
  configured: boolean;
  intakeAgent: RequestAgentRef | null;
  plannerAgent: RequestAgentRef | null;
  autoCloseDays: number;
  /** The viewer may change the settings (company owner or admin). */
  canManage: boolean;
  /** The viewer may enter requests (a member who is not a viewer, and the board is set up). */
  canCreate: boolean;
}

export interface RequestProgress {
  /** Direct tasks of the request. */
  total: number;
  done: number;
  open: number;
}

/** Something under a request that waits for a person. */
export interface RequestWaitItem {
  /**
   * `question`: a pending question, confirmation or approval card; `task`: an open task assigned to a person;
   * `check`: the request's tasks are finished and the person who entered it checks the result ("Tamam").
   */
  kind: "question" | "task" | "check";
  issueId: string;
  issueIdentifier: string | null;
  issueTitle: string;
  interactionId: string | null;
  interactionKind: string | null;
  /** The question's prompt or title, or the task's title. */
  title: string;
  /** Asked on the request itself (so it waits for the person who entered it). */
  onRequest: boolean;
  /** The people it waits for; empty means the company owners. */
  waitingOn: RequestPersonRef[];
  /** It waits for the viewer. */
  mine: boolean;
  createdAt: string;
}

export interface RequestCardSummary {
  id: string;
  identifier: string | null;
  title: string;
  column: RequestColumn | "cancelled";
  status: string;
  priority: IssuePriority;
  requester: RequestPersonRef;
  project: { id: string; name: string } | null;
  dueOn: string | null;
  holder: RequestHolder | null;
  progress: RequestProgress;
  waiting: {
    count: number;
    /** Something waits for the viewer. */
    mine: boolean;
    /** Who the open items wait for (names; "owners" when nobody is named). */
    names: string[];
  };
  stalled: boolean;
  source: RequestSource;
  closedReason: RequestClosedReason | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface RequestBoardColumn {
  key: RequestColumn;
  cards: RequestCardSummary[];
}

export interface RequestBoardResponse {
  settings: RequestBoardSettings;
  columns: RequestBoardColumn[];
  /** Cancelled requests (listed only with `?include=cancelled`). */
  cancelled: RequestCardSummary[];
  cancelledCount: number;
  /** Closed requests older than the Bitti column shows. */
  archivedCount: number;
  /** Requests with something waiting for the viewer. */
  waitingOnMe: number;
}

export interface RequestTaskRef {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  assignee: RequestHolder | null;
  completedAt: string | null;
}

export interface RequestDetail extends RequestCardSummary {
  companyId: string;
  description: string | null;
  sourceRef: string | null;
  tasks: RequestTaskRef[];
  waits: RequestWaitItem[];
  /** The intake agent's brief (the request's `brief` document), when written. */
  brief: { body: string; updatedAt: string } | null;
  reviewStartedAt: string | null;
  /** When a finished request closes by itself if the person says nothing. */
  autoCloseAt: string | null;
  canEdit: boolean;
  canAccept: boolean;
  canReopen: boolean;
  canCancel: boolean;
}

export interface RequestCountsResponse {
  companyId: string;
  open: number;
  waitingOnMe: number;
}

const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const createRequestSchema = z.object({
  title: z.string().trim().min(1).max(REQUEST_TITLE_MAX),
  description: z.string().trim().max(REQUEST_DESCRIPTION_MAX).nullable().optional(),
  priority: z.enum(ISSUE_PRIORITIES).optional(),
  projectId: z.string().uuid().nullable().optional(),
  dueOn: dayString.nullable().optional(),
});
export type CreateRequest = z.infer<typeof createRequestSchema>;

export const updateRequestSchema = createRequestSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  "Send at least one field to change",
);
export type UpdateRequest = z.infer<typeof updateRequestSchema>;

export const updateRequestBoardSchema = z.object({
  intakeAgentId: z.string().uuid().nullable(),
  plannerAgentId: z.string().uuid().nullable(),
  autoCloseDays: z.number().int().min(REQUEST_AUTO_CLOSE_DAYS_MIN).max(REQUEST_AUTO_CLOSE_DAYS_MAX).optional(),
});
export type UpdateRequestBoard = z.infer<typeof updateRequestBoardSchema>;

/** "Eksik var": what is missing, sent to the intake agent. */
export const reopenRequestSchema = z.object({
  note: z.string().trim().min(1).max(10_000),
});
export type ReopenRequest = z.infer<typeof reopenRequestSchema>;

export const cancelRequestSchema = z.object({
  note: z.string().trim().max(2_000).nullable().optional(),
});
export type CancelRequest = z.infer<typeof cancelRequestSchema>;
