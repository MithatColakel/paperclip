import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  approvals,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  issueThreadInteractions,
  issues,
} from "@paperclipai/db";
import { rejectIssueThreadInteractionSchema } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";
import {
  approvalOutcome,
  clearApprovalOutcomeAfterResubmit,
  decisionOutcomeService,
  effectiveDecisionOutcome,
  interactionOutcome,
  readChangesRequestedMarker,
  recordApprovalOutcomeAfterDecision,
  versionVerdict,
} from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

describe("decision outcome rules", () => {
  it("tells a plain no from a request for changes only on a rejected interaction", () => {
    expect(interactionOutcome({ kind: "request_confirmation", status: "rejected", result: { outcome: "rejected" } })).toBe("rejected");
    expect(
      interactionOutcome({ kind: "request_confirmation", status: "rejected", result: { outcome: "rejected" }, changesRequested: true }),
    ).toBe("changes_requested");
    expect(
      interactionOutcome({ kind: "request_confirmation", status: "accepted", result: { outcome: "accepted" }, changesRequested: true }),
    ).toBe("approved");
    expect(interactionOutcome({ kind: "request_confirmation", status: "pending", result: null })).toBeNull();
  });

  it("reads upstream's superseded and closed questions as cancelled before their status", () => {
    for (const outcome of ["superseded_by_comment", "superseded_by_newer_request", "stale_target", "withdrawn", "issue_closed", "addressee_deleted", "skipped"]) {
      expect(interactionOutcome({ kind: "request_confirmation", status: "expired", result: { outcome } })).toBe("cancelled");
    }
    expect(interactionOutcome({ kind: "ask_user_questions", status: "expired", result: { expirationReason: "superseded_by_comment" } })).toBe("cancelled");
    expect(interactionOutcome({ kind: "request_confirmation", status: "expired", result: null })).toBe("expired");
    expect(interactionOutcome({ kind: "request_confirmation", status: "failed", result: null })).toBe("cancelled");
    expect(interactionOutcome({ kind: "ask_user_questions", status: "answered", result: { answers: [] } })).toBe("answered");
  });

  it("decides item-verdict cards from their items", () => {
    const items = (...verdicts: string[]) => ({ outcome: "resolved", items: verdicts.map((verdict, i) => ({ id: `i${i}`, verdict })) });
    expect(interactionOutcome({ kind: "request_item_verdicts", status: "answered", result: items("approve", "approve") })).toBe("approved");
    expect(interactionOutcome({ kind: "request_item_verdicts", status: "answered", result: items("reject", "reject") })).toBe("rejected");
    expect(interactionOutcome({ kind: "request_item_verdicts", status: "answered", result: items("approve", "reject") })).toBe("answered");
  });

  it("maps approvals by status and lets a recorded request for changes refine only a rejection", () => {
    expect(approvalOutcome("approved")).toBe("approved");
    expect(approvalOutcome("rejected")).toBe("rejected");
    expect(approvalOutcome("revision_requested")).toBe("changes_requested");
    expect(approvalOutcome("cancelled")).toBe("cancelled");
    expect(approvalOutcome("pending")).toBeNull();
    expect(effectiveDecisionOutcome("changes_requested", "rejected")).toBe("changes_requested");
    expect(effectiveDecisionOutcome("changes_requested", "approved")).toBe("approved");
    expect(effectiveDecisionOutcome("changes_requested", null)).toBeNull();
    // Rows from before the column (NULL) read the subject's own status.
    expect(effectiveDecisionOutcome(null, "rejected")).toBe("rejected");
  });

  it("gives a creative version the verdict its card ended with", () => {
    const base = { decisionInteractionId: "i-1", interactionKind: "request_confirmation", interactionResult: null };
    expect(versionVerdict({ ...base, interactionStatus: "pending", routeOutcome: null })).toBe("pending");
    expect(versionVerdict({ ...base, interactionStatus: "rejected", routeOutcome: "changes_requested" })).toBe("changes_requested");
    expect(versionVerdict({ ...base, interactionStatus: "rejected", routeOutcome: null })).toBe("rejected");
    expect(versionVerdict({ ...base, interactionStatus: "accepted", routeOutcome: "approved" })).toBe("approved");
    expect(versionVerdict({ ...base, interactionStatus: "expired", routeOutcome: null })).toBe("cancelled");
    expect(versionVerdict({ ...base, decisionInteractionId: null, interactionStatus: null, routeOutcome: null })).toBe("none");
  });

  it("accepts the marker on the reject request and nowhere else", () => {
    expect(rejectIssueThreadInteractionSchema.parse({ reason: "Logo", decisionChangesRequested: true })).toEqual({
      reason: "Logo",
      decisionChangesRequested: true,
    });
    expect(rejectIssueThreadInteractionSchema.safeParse({ decisionChangesRequested: "yes" }).success).toBe(false);
    expect(readChangesRequestedMarker({ decisionChangesRequested: true })).toBe(true);
    expect(readChangesRequestedMarker({ decisionChangesRequested: "true" })).toBe(false);
    expect(readChangesRequestedMarker(undefined)).toBe(false);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres decision outcome tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

/**
 * The issues route hook against the real routes, services and database: the
 * routed decision's outcome is stored by the time the answer's response
 * arrives, a plain "no" stays apart from "change it", and questions without a
 * route are left alone.
 */
describeEmbeddedPostgres("decision outcome hook on the issue interaction routes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-decision-outcome-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(async () => {
    const cleanups = [
      () => db.delete(decisionRoutes),
      () => db.delete(issueThreadInteractions),
      () => db.delete(approvals),
      () => db.delete(activityLog),
      () => db.delete(issues),
      () => db.delete(companyMemberships),
      () => db.delete(companies),
    ];
    for (const cleanup of cleanups) await cleanup().catch(() => undefined);
  });

  afterAll(async () => {
    await db.$client.end();
    await tempDb?.cleanup();
  });

  function app(actor: Record<string, unknown>) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", issueRoutes(db, {} as any, {}));
    testApp.use(errorHandler);
    return testApp;
  }

  function boardActor(companyId: string, userId: string) {
    return {
      type: "board",
      source: "session",
      userId,
      companyIds: [companyId],
      memberships: [{ companyId, status: "active", membershipRole: "owner" }],
      isInstanceAdmin: false,
    };
  }

  let sequence = 0;

  async function seed(options: { routed: boolean; kind?: "request_confirmation" | "ask_user_questions" }) {
    sequence += 1;
    const companyId = randomUUID();
    const userId = `decider-${sequence}`;
    const prefix = `DO${sequence}`;
    await db.insert(companies).values({ id: companyId, name: `Outcome ${sequence}`, issuePrefix: prefix, requireBoardApprovalForNewAgents: false });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: userId,
      status: "active",
      membershipRole: "owner",
    });
    const issueId = randomUUID();
    // No assignee: the answer wakes nobody, so the test only sees the decision's own writes.
    await db.insert(issues).values({ id: issueId, companyId, identifier: `${prefix}-1`, title: "Black Friday video", status: "in_progress", priority: "medium" });
    const kind = options.kind ?? "request_confirmation";
    const payload = kind === "ask_user_questions"
      ? {
        version: 1,
        questions: [{ id: "variant", prompt: "Which one?", selectionMode: "single", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] }],
      }
      : { version: 1, prompt: "Publish the video?" };
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId,
        issueId,
        kind,
        status: "pending",
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
        payload: payload as never,
      })
      .returning({ id: issueThreadInteractions.id });
    const route = options.routed
      ? (await db
        .insert(decisionRoutes)
        .values({
          companyId,
          subjectKind: "interaction",
          subjectId: interaction!.id,
          issueId,
          category: "creative",
          deciderUserIds: [userId],
        })
        .returning())[0]!
      : null;
    return { companyId, userId, issueId, interactionId: interaction!.id, routeId: route?.id ?? null };
  }

  async function routeOutcome(routeId: string) {
    const [row] = await db.select({ outcome: decisionRoutes.outcome }).from(decisionRoutes).where(eq(decisionRoutes.id, routeId));
    return row?.outcome ?? null;
  }

  async function answeredActivity(companyId: string) {
    return db
      .select({ action: activityLog.action, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, "decision.answered")));
  }

  it("records 'change it' when the reject carries the marker, before the response arrives", async () => {
    const seeded = await seed({ routed: true });
    const res = await request(app(boardActor(seeded.companyId, seeded.userId)))
      .post(`/api/issues/${seeded.issueId}/interactions/${seeded.interactionId}/reject`)
      .send({ reason: "Logo daha erken görünsün", decisionChangesRequested: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: "rejected" });
    expect(await routeOutcome(seeded.routeId!)).toBe("changes_requested");
    const activity = await answeredActivity(seeded.companyId);
    expect(activity).toHaveLength(1);
    expect(activity[0]!.details).toMatchObject({ routeId: seeded.routeId, interactionId: seeded.interactionId, outcome: "changes_requested" });
  });

  it("records a plain no as rejected", async () => {
    const seeded = await seed({ routed: true });
    const res = await request(app(boardActor(seeded.companyId, seeded.userId)))
      .post(`/api/issues/${seeded.issueId}/interactions/${seeded.interactionId}/reject`)
      .send({ reason: "Bu kampanyada video yok" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await routeOutcome(seeded.routeId!)).toBe("rejected");
  });

  it("records approved for an accepted card and answered for a replied question", async () => {
    const accepted = await seed({ routed: true });
    const acceptRes = await request(app(boardActor(accepted.companyId, accepted.userId)))
      .post(`/api/issues/${accepted.issueId}/interactions/${accepted.interactionId}/accept`)
      .send({});
    expect(acceptRes.status, JSON.stringify(acceptRes.body)).toBe(200);
    expect(await routeOutcome(accepted.routeId!)).toBe("approved");

    const answered = await seed({ routed: true, kind: "ask_user_questions" });
    const respondRes = await request(app(boardActor(answered.companyId, answered.userId)))
      .post(`/api/issues/${answered.issueId}/interactions/${answered.interactionId}/respond`)
      .send({ answers: [{ questionId: "variant", optionIds: ["b"] }] });
    expect(respondRes.status, JSON.stringify(respondRes.body)).toBe(200);
    expect(await routeOutcome(answered.routeId!)).toBe("answered");
  });

  it("records the answer of the local board too", async () => {
    const seeded = await seed({ routed: true });
    const res = await request(app({ type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true }))
      .post(`/api/issues/${seeded.issueId}/interactions/${seeded.interactionId}/reject`)
      .send({ reason: "Fiyat satırı büyük olsun", decisionChangesRequested: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await routeOutcome(seeded.routeId!)).toBe("changes_requested");
  });

  it("keeps the first ending when a second answer fails", async () => {
    const seeded = await seed({ routed: true });
    const actor = boardActor(seeded.companyId, seeded.userId);
    await request(app(actor))
      .post(`/api/issues/${seeded.issueId}/interactions/${seeded.interactionId}/reject`)
      .send({ reason: "Hayır" })
      .expect(200);
    const second = await request(app(actor))
      .post(`/api/issues/${seeded.issueId}/interactions/${seeded.interactionId}/reject`)
      .send({ reason: "Değiştir", decisionChangesRequested: true });
    expect(second.status).toBeGreaterThanOrEqual(400);
    expect(await routeOutcome(seeded.routeId!)).toBe("rejected");
    expect(await answeredActivity(seeded.companyId)).toHaveLength(1);
  });

  it("leaves a question without a route alone", async () => {
    const seeded = await seed({ routed: false });
    const res = await request(app(boardActor(seeded.companyId, seeded.userId)))
      .post(`/api/issues/${seeded.issueId}/interactions/${seeded.interactionId}/reject`)
      .send({ reason: "Hayır", decisionChangesRequested: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await db.select().from(decisionRoutes).where(eq(decisionRoutes.companyId, seeded.companyId))).toEqual([]);
    expect(await answeredActivity(seeded.companyId)).toEqual([]);
  });

  /**
   * The approval side (for the fork hook in routes/approvals.ts): the outcome
   * follows the status the approval route stored, a resubmit opens it again,
   * and approvals without a route are left alone.
   */
  it("records a routed approval's ending from its status and opens it again on resubmit", async () => {
    const seeded = await seed({ routed: false });
    const actor = { actorType: "user" as const, actorId: seeded.userId };
    const [approval] = await db
      .insert(approvals)
      .values({ companyId: seeded.companyId, type: "request_board_approval", status: "pending", payload: { title: "Bütçe" } })
      .returning();
    const [route] = await db
      .insert(decisionRoutes)
      .values({
        companyId: seeded.companyId,
        subjectKind: "approval",
        subjectId: approval!.id,
        issueId: seeded.issueId,
        category: "budget",
        deciderUserIds: [seeded.userId],
      })
      .returning();
    const setStatus = (status: string) => db.update(approvals).set({ status }).where(eq(approvals.id, approval!.id));
    const outcomes = decisionOutcomeService(db);

    // Still open: nothing to record.
    expect(await outcomes.recordApproval(approval!.id, actor)).toBeNull();
    await setStatus("revision_requested");
    await recordApprovalOutcomeAfterDecision(db, approval!.id, actor);
    expect(await routeOutcome(route!.id)).toBe("changes_requested");
    // The same ending twice is recorded once.
    expect(await outcomes.recordApproval(approval!.id, actor)).toBeNull();

    // The requester resubmits: open again, then a plain no.
    await setStatus("pending");
    await clearApprovalOutcomeAfterResubmit(db, approval!.id);
    expect(await routeOutcome(route!.id)).toBeNull();
    await setStatus("rejected");
    expect(await outcomes.recordApproval(approval!.id, actor)).toBe("rejected");
    expect(await routeOutcome(route!.id)).toBe("rejected");
    const activity = await db
      .select({ entityType: activityLog.entityType, entityId: activityLog.entityId, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, seeded.companyId), eq(activityLog.action, "decision.answered")));
    expect(activity.map((row) => (row.details as Record<string, unknown>).outcome)).toEqual(["changes_requested", "rejected"]);
    expect(activity[0]).toMatchObject({ entityType: "approval", entityId: approval!.id });

    // Without a route nothing is written, and an unknown approval is no error.
    const [plain] = await db
      .insert(approvals)
      .values({ companyId: seeded.companyId, type: "request_board_approval", status: "approved", payload: {} })
      .returning();
    expect(await outcomes.recordApproval(plain!.id, actor)).toBeNull();
    expect(await outcomes.clearApproval(plain!.id)).toBe(false);
    await recordApprovalOutcomeAfterDecision(db, randomUUID(), actor);
  });
});
