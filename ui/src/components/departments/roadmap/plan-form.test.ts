import { describe, expect, it } from "vitest";
import { buildCreatePayload, validatePlanForm, type PlanFormState } from "./plan-form";

const release: PlanFormState = {
  kind: "release",
  projectId: "project-1",
  label: " 2.1 ",
  name: "",
  platform: "ios",
  departmentId: "",
  startDate: "2026-12-01",
  targetDate: "2026-12-12",
  summary: "  ",
};

const campaign: PlanFormState = {
  ...release,
  kind: "campaign",
  projectId: "",
  label: "",
  name: " Winter sale ",
  departmentId: "room-1",
  summary: " Bring back old users. ",
};

describe("new plan form", () => {
  it("needs a product and a version for a release", () => {
    expect(validatePlanForm(release)).toEqual({});
    expect(validatePlanForm({ ...release, projectId: "", label: "  " })).toEqual({ product: true, label: true });
  });

  it("needs a name and a room for a campaign", () => {
    expect(validatePlanForm(campaign)).toEqual({});
    expect(validatePlanForm({ ...campaign, name: "", departmentId: "" })).toEqual({ name: true, room: true });
  });

  it("rejects a target date before the start", () => {
    expect(validatePlanForm({ ...release, targetDate: "2026-11-30" })).toEqual({ dates: true });
    expect(validatePlanForm({ ...release, targetDate: "2026-12-01" })).toEqual({});
    expect(validatePlanForm({ ...release, startDate: "", targetDate: "2026-11-30" })).toEqual({});
  });

  it("names a release after its product and asks for the platform checklist", () => {
    expect(buildCreatePayload(release, "Sample app")).toEqual({
      kind: "release",
      title: "Sample app 2.1",
      label: "2.1",
      projectId: "project-1",
      startDate: "2026-12-01",
      targetDate: "2026-12-12",
      summary: null,
      metadata: { platform: "ios" },
    });
  });

  it("keeps a campaign's own name, room and optional product", () => {
    expect(buildCreatePayload({ ...campaign, startDate: "", targetDate: "bad" }, null)).toEqual({
      kind: "campaign",
      title: "Winter sale",
      projectId: null,
      departmentId: "room-1",
      startDate: null,
      targetDate: null,
      summary: "Bring back old users.",
    });
  });

  it("keeps titles within the server limits", () => {
    const payload = buildCreatePayload({ ...release, label: "x".repeat(60) }, "p".repeat(150));
    expect(payload.label).toHaveLength(40);
    expect(payload.title.length).toBeLessThanOrEqual(160);
  });

  it("sends the plan this one waits for only when one is chosen", () => {
    expect(buildCreatePayload({ ...campaign, dependsOnItemId: "release-1" }, null)).toMatchObject({
      kind: "campaign",
      dependsOnItemId: "release-1",
    });
    expect(buildCreatePayload({ ...release, dependsOnItemId: "" }, "Sample app")).not.toHaveProperty("dependsOnItemId");
  });
});
