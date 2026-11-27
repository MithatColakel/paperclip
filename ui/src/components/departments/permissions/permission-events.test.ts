import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@paperclipai/shared";
import { permissionActivityHref, permissionEvents } from "./permission-events";

function event(id: string, action: string, createdAt: string, details: Record<string, unknown> | null): ActivityEvent {
  return {
    id,
    companyId: "company-1",
    actorType: "user",
    actorId: "user-1",
    action,
    entityType: "agent",
    entityId: "agent-1",
    agentId: null,
    runId: null,
    details,
    createdAt: createdAt as unknown as Date,
  };
}

describe("permission events", () => {
  it("keeps only permission changes, newest first, with the system name", () => {
    const views = permissionEvents([
      event("1", "agent.integration.granted", "2026-11-02T09:00:00.000Z", { integrationKey: "digitalocean" }),
      event("2", "agent.updated", "2026-11-03T09:00:00.000Z", null),
      event("3", "agent.integration.tested", "2026-11-04T09:00:00.000Z", { integrationKey: "digitalocean", ok: true }),
      event("4", "agent.integration.tested", "2026-11-05T09:00:00.000Z", { integrationKey: "cloudflare", ok: false }),
      event("5", "agent.integration.rotated", "2026-11-06T09:00:00.000Z", { integrationKey: "firebase" }),
      event("6", "agent.integration.revoked", "2026-11-07T09:00:00.000Z", { integrationKey: "github" }),
      event("7", "agent.integration.granted", "not a date", { integrationKey: "adapty" }),
    ]);
    expect(views.map((view) => [view.id, view.messageKey, view.system, view.tone])).toEqual([
      ["6", "revoked", "GitHub", "danger"],
      ["5", "rotated", "Firebase", "neutral"],
      ["4", "testedFailed", "Cloudflare", "danger"],
      ["3", "testedOk", "DigitalOcean", "ok"],
      ["1", "granted", "DigitalOcean", "neutral"],
    ]);
    expect(permissionEvents(undefined)).toEqual([]);
    expect(permissionEvents([event("1", "agent.integration.granted", "2026-11-02T09:00:00.000Z", {})], 5)[0]?.system).toBe("");
  });

  it("names a company-defined system by the name written with the change", () => {
    const views = permissionEvents([
      event("1", "agent.integration.granted", "2026-11-02T09:00:00.000Z", {
        integrationKey: "custom-sentry",
        integrationName: "Sentry",
      }),
      event("2", "agent.integration.revoked", "2026-11-03T09:00:00.000Z", { integrationKey: "custom-old" }),
    ]);
    expect(views.map((view) => view.system)).toEqual(["custom-old", "Sentry"]);
  });

  it("calls a company system's check a variable check, by its result code or its key", () => {
    const views = permissionEvents([
      event("1", "agent.integration.tested", "2026-11-02T09:00:00.000Z", {
        integrationKey: "custom-jira", integrationName: "Jira", ok: true, messageCode: "bindings_ok",
      }),
      event("2", "agent.integration.tested", "2026-11-03T09:00:00.000Z", {
        integrationKey: "custom-jira", integrationName: "Jira", ok: false, messageCode: "bindings_missing",
      }),
      // An older row without a code.
      event("3", "agent.integration.tested", "2026-11-04T09:00:00.000Z", { integrationKey: "custom-sentry", ok: true }),
      event("4", "agent.integration.tested", "2026-11-05T09:00:00.000Z", {
        integrationKey: "digitalocean", ok: false, messageCode: "provider_rejected",
      }),
    ]);
    expect(views.map((view) => [view.id, view.messageKey, view.tone])).toEqual([
      ["4", "testedFailed", "danger"],
      ["3", "checkedOk", "ok"],
      ["2", "checkedFailed", "danger"],
      ["1", "checkedOk", "ok"],
    ]);
  });

  it("links to the activity logged against the agent's record, not the agent's own actions", () => {
    expect(permissionActivityHref("agent-1")).toBe("/activity?entityType=agent&entityId=agent-1&action=agent.");
    expect(permissionActivityHref("a b")).toBe("/activity?entityType=agent&entityId=a+b&action=agent.");
  });

  it("shows at most the requested number of changes", () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      event(String(index), "agent.integration.granted", `2026-11-0${index + 1}T09:00:00.000Z`, { integrationKey: "github" }),
    );
    expect(permissionEvents(many, 5)).toHaveLength(5);
    expect(permissionEvents(many, 5)[0]?.id).toBe("7");
  });
});
