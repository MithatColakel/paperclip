import { describe, expect, it } from "vitest";
import type { CreativeActivityEntry, DesignRevision, DesignScreenComment } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import en from "../../../i18n/fork/en/designs.json";
import tr from "../../../i18n/fork/tr/designs.json";
import {
  agentRunState,
  canManageDesignRoles,
  chatTimeline,
  compareDefaults,
  designErrorText,
  revisionLabelParts,
  screenAreas,
  screenStatusKey,
  screenThumbnail,
  webLink,
} from "./design-model";

function revision(overrides: Partial<DesignRevision>): DesignRevision {
  return {
    key: "v-1",
    kind: "version",
    proposal: { id: "p-1", issueId: "i-1", identifier: "TES-1", title: "Ana ekran", stage: "revision", ordinal: 1 },
    versionId: "v-1",
    versionNumber: 1,
    label: "Öneri 1 · v1",
    attachment: { id: "a-1", contentType: "image/png", url: "/api/attachments/a-1/content" },
    note: null,
    createdBy: null,
    verdict: "pending",
    isLive: false,
    createdAt: "2026-11-27T10:00:00.000Z",
    ...overrides,
  };
}

const baseline = revision({
  key: "baseline",
  kind: "baseline",
  proposal: null,
  versionId: null,
  versionNumber: null,
  attachment: { id: "a-0", contentType: "image/png", url: "/api/attachments/a-0/content" },
  verdict: "none",
  isLive: true,
  createdAt: "2026-11-01T10:00:00.000Z",
});

function lookup(messages: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), messages);
}

describe("design revision labels", () => {
  it("names a version by its proposal and number, the baseline by its version label", () => {
    expect(revisionLabelParts(revision({ versionNumber: 2, proposal: { ...revision({}).proposal!, ordinal: 3 } }), null)).toEqual({
      key: "designs.revisions.label",
      values: { proposal: 3, version: 2 },
    });
    expect(revisionLabelParts(baseline, "5.0.8")).toEqual({ key: "designs.revisions.baselineVersion", values: { label: "5.0.8" } });
    expect(revisionLabelParts(baseline, null)).toEqual({ key: "designs.revisions.baseline", values: {} });
  });
});

describe("compare defaults", () => {
  it("puts the live picture on the left and the newest revision on the right", () => {
    const revisions = [revision({ key: "v-2", versionNumber: 2 }), revision({ key: "v-1" }), baseline];
    expect(compareDefaults(revisions)).toEqual({ left: "baseline", right: "v-2" });
  });

  it("compares the newest revision with the one before when the newest is live", () => {
    const revisions = [revision({ key: "v-2", isLive: true }), revision({ key: "v-1" }), { ...baseline, isLive: false }];
    expect(compareDefaults(revisions)).toEqual({ left: "v-1", right: "v-2" });
  });

  it("skips revisions without a picture, and has nothing to show without two", () => {
    const revisions = [revision({ key: "v-3", attachment: null }), revision({ key: "v-2" }), baseline];
    expect(compareDefaults(revisions)).toEqual({ left: "baseline", right: "v-2" });
    expect(compareDefaults([baseline])).toEqual({ left: "baseline", right: null });
    expect(compareDefaults([])).toEqual({ left: null, right: null });
  });
});

describe("the screen's chat timeline", () => {
  const message = (id: string, createdAt: string): DesignScreenComment => ({
    mediaId: null,
    id,
    proposalId: "p-1",
    versionId: null,
    author: { kind: "user", id: "u-1", name: "Berfu" },
    body: id,
    mediaTimeSec: null,
    pinX: null,
    pinY: null,
    createdAt,
  });
  const activity = (overrides: Partial<CreativeActivityEntry>): CreativeActivityEntry => ({
    id: "act-1",
    kind: "decision_answered",
    actor: { kind: "user", name: "Berfu" },
    stage: null,
    previousStage: null,
    versionNumber: 1,
    outcome: "changes_requested",
    roadmapItem: null,
    createdAt: "2026-11-27T12:00:00.000Z",
    ...overrides,
  });

  it("merges messages, revisions, decisions and the build task, oldest first", () => {
    const entries = chatTimeline({
      comments: [message("first", "2026-11-27T09:00:00.000Z"), message("after", "2026-11-27T11:00:00.000Z")],
      revisions: [revision({ key: "v-1" }), baseline],
      activity: [
        { ...activity({}), proposalId: "p-1" },
        activity({ id: "act-2", kind: "build_task_created", outcome: null, createdAt: "2026-11-27T13:00:00.000Z" }),
        activity({ id: "act-3", kind: "commented", outcome: null }),
      ],
    });
    expect(entries.map((entry) => entry.kind)).toEqual(["message", "revision", "message", "decision", "build"]);
    expect(entries[3]).toMatchObject({ proposalId: "p-1", versionNumber: 1, outcome: "changes_requested" });
  });

  it("keeps the decisions of every proposal, each once, even with no open proposal", () => {
    const decision = { ...activity({ id: "act-9", outcome: "approved", versionNumber: 2 }), proposalId: "p-old" };
    const entries = chatTimeline({ comments: [], revisions: [], activity: [decision, decision] });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "decision", proposalId: "p-old", versionNumber: 2, outcome: "approved" });
  });
});

describe("screen helpers", () => {
  it("shows the newest revision on a card, else the picture in the app", () => {
    const live = { attachmentId: "a-live", url: "/live", versionLabel: null, source: "baseline" as const };
    expect(screenThumbnail({ latestRevision: { attachmentId: "a-2", url: "/new", label: "Öneri 1 · v2" }, live, current: null }))
      .toEqual({ url: "/new", attachmentId: "a-2" });
    expect(screenThumbnail({ latestRevision: null, live, current: null })).toEqual({ url: "/live", attachmentId: "a-live" });
    expect(screenThumbnail({ latestRevision: null, live: null, current: null })).toBeNull();
  });

  it("lists areas in order, each once, and names every status in both languages", () => {
    expect(screenAreas([{ area: "Ana" }, { area: "Paywall" }, { area: "Ana" }])).toEqual(["Ana", "Paywall"]);
    for (const status of ["live", "changing", "retired"] as const) {
      expect(typeof lookup(tr, screenStatusKey(status))).toBe("string");
      expect(typeof lookup(en, screenStatusKey(status))).toBe("string");
    }
  });

  it("tells a working designer from a queued or idle one", () => {
    expect(agentRunState([{ status: "queued" }, { status: "running" }])).toBe("running");
    expect(agentRunState([{ status: "scheduled_retry" }])).toBe("queued");
    expect(agentRunState([])).toBe("idle");
    expect(agentRunState(undefined)).toBe("idle");
  });

  it("opens only web links", () => {
    expect(webLink("https://design.example.test")).toBe("https://design.example.test");
    expect(webLink("javascript:alert(1)")).toBeNull();
    expect(webLink(null)).toBeNull();
  });

  it("lets owners, admins and the local board set roles", () => {
    const viewer = (role: string) => ({ memberships: [{ companyId: "c-1", membershipRole: role, status: "active" }] });
    expect(canManageDesignRoles(viewer("owner"), "c-1")).toBe(true);
    expect(canManageDesignRoles(viewer("admin"), "c-1")).toBe(true);
    expect(canManageDesignRoles(viewer("operator"), "c-1")).toBe(false);
    expect(canManageDesignRoles(viewer("owner"), "c-2")).toBe(false);
    expect(canManageDesignRoles({ source: "local_implicit" }, "c-1")).toBe(true);
    expect(canManageDesignRoles(null, "c-1")).toBe(false);
  });
});

describe("design error text", () => {
  it("says a known code in the viewer's language, and points to the roles when they are missing", () => {
    const missing = designErrorText(new ApiError("x", 422, { code: "design_roles_missing", details: { params: { projectId: "p" } } }));
    expect(missing).toMatchObject({ key: "designs.errors.design_roles_missing", code: "design_roles_missing", rolesHint: true });
    expect(designErrorText(new ApiError("Boom", 500, { error: "Boom" }))).toMatchObject({
      key: "designs.errors.generic",
      values: { message: "Boom" },
      code: null,
    });
  });

  it("says the task checks a person meets on the page in their language", () => {
    for (const code of ["issue_write_denied", "task_list_access_denied", "not_found"]) {
      const text = designErrorText(new ApiError("You may not comment on this task", 403, { code }));
      expect(text).toMatchObject({ key: `designs.errors.${code}`, code, rolesHint: false });
      expect(typeof lookup(tr, text.key), code).toBe("string");
      expect(typeof lookup(en, text.key), code).toBe("string");
    }
  });

  it("has every code in both languages", () => {
    const codes = Object.keys((tr as { designs: { errors: Record<string, string> } }).designs.errors).filter(
      (key) => key !== "generic" && key !== "rolesLink",
    );
    expect(codes.length).toBeGreaterThanOrEqual(10);
    for (const code of codes) {
      const text = designErrorText(new ApiError("x", 409, { code }));
      expect(typeof lookup(tr, text.key), code).toBe("string");
      expect(typeof lookup(en, text.key), code).toBe("string");
    }
  });
});
