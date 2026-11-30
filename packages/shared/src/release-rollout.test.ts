import { describe, expect, it } from "vitest";
import {
  RELEASE_NO_STORE_PLATFORMS,
  createRoadmapItemSchema,
  releaseRollout,
  releaseRolloutSchema,
  releaseUsesStore,
  updateRoadmapItemSchema,
} from "./departments.js";

/**
 * Fork (release-work), owner 2026-11-30: server, backend, panel and web releases never pass a store; a release can
 * carry how far it has rolled out over its fleet (`metadata.rollout`); a person can fill in the day a release went out.
 */

describe("releaseUsesStore", () => {
  it("keeps the store steps for store apps, other and an unknown platform", () => {
    for (const platform of ["ios", "macos", "android", "other", null, undefined]) {
      expect(releaseUsesStore(platform)).toBe(true);
    }
  });

  it("drops them for web, backend, server and panel releases", () => {
    expect([...RELEASE_NO_STORE_PLATFORMS]).toEqual(["web", "backend", "server", "panel"]);
    for (const platform of RELEASE_NO_STORE_PLATFORMS) expect(releaseUsesStore(platform)).toBe(false);
  });
});

describe("release rollout", () => {
  it("reads a stored rollout and nothing else", () => {
    expect(releaseRollout({ platform: "server", rollout: { done: 32, total: 45, checkedAt: "2026-11-24T03:24:00.000Z" } })).toEqual({
      done: 32,
      total: 45,
      checkedAt: "2026-11-24T03:24:00.000Z",
    });
    expect(releaseRollout({ platform: "server" })).toBeNull();
    expect(releaseRollout(null)).toBeNull();
    expect(releaseRollout({ rollout: { done: 46, total: 45 } })).toBeNull();
    expect(releaseRollout({ rollout: "45/45" })).toBeNull();
  });

  it("accepts a time with an offset and refuses unknown fields", () => {
    expect(releaseRolloutSchema.safeParse({ done: 1, total: 1, checkedAt: "2026-11-26T07:30:00+03:00" }).success).toBe(true);
    expect(releaseRolloutSchema.safeParse({ done: 1, total: 1, nodes: ["a"] }).success).toBe(false);
    expect(releaseRolloutSchema.safeParse({ done: 0, total: 0 }).success).toBe(false);
    expect(releaseRolloutSchema.safeParse({ done: 1.5, total: 2 }).success).toBe(false);
  });

  it("refuses a release or a change whose rollout does not read as one, and lets null clear it", () => {
    const created = createRoadmapItemSchema.safeParse({
      kind: "release",
      title: "Node 1.2.3",
      metadata: { platform: "server", rollout: { done: 46, total: 45 } },
    });
    expect(created.success).toBe(false);
    expect(created.error?.issues.map((issue) => issue.path.join("."))).toContain("metadata.rollout.done");

    expect(updateRoadmapItemSchema.safeParse({ metadata: { rollout: { done: 12, total: 45 } } }).success).toBe(true);
    expect(updateRoadmapItemSchema.safeParse({ metadata: { rollout: null } }).success).toBe(true);
    const bad = updateRoadmapItemSchema.safeParse({ metadata: { rollout: { done: -1, total: 45 } } });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(["metadata", "rollout", "done"]);
  });
});

describe("release day (releasedOn)", () => {
  it("is a calendar day on a release only", () => {
    expect(createRoadmapItemSchema.safeParse({ kind: "release", title: "Node 1.2.3", status: "released", releasedOn: "2026-11-25" }).success).toBe(true);
    const campaign = createRoadmapItemSchema.safeParse({ kind: "campaign", title: "Spring", releasedOn: "2026-11-25" });
    expect(campaign.success).toBe(false);
    expect(campaign.error?.issues.map((issue) => issue.path.join("."))).toContain("releasedOn");
    expect(updateRoadmapItemSchema.safeParse({ releasedOn: "25.11.2026" }).success).toBe(false);
    expect(updateRoadmapItemSchema.safeParse({ releasedOn: "2026-11-25", status: "released" }).success).toBe(true);
  });

  it("keeps the update schema strict", () => {
    expect(updateRoadmapItemSchema.safeParse({ shippedOn: "2026-11-25" }).success).toBe(false);
  });
});
