import { describe, expect, it } from "vitest";
import { AGENT_INTEGRATION_CATALOG, type CompanyAgentIntegrationsResponse } from "@paperclipai/shared";
import { agentRoleKey, cellOf, expiringPermissions, filterAgents, overviewStats, visibleSystems } from "./overview";

const NOW = new Date("2026-11-26T09:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const systems = AGENT_INTEGRATION_CATALOG.slice(0, 3); // digitalocean, apple_ads, appsflyer

function response(): Pick<CompanyAgentIntegrationsResponse, "integrations" | "agents"> {
  return {
    integrations: [...systems],
    agents: [
      {
        agentId: "a-backend",
        name: "BackendEngineer",
        role: "engineer",
        status: "idle",
        integrations: {
          digitalocean: { status: "connected", grantId: "g1", expiresAt: new Date(NOW.getTime() + 64 * DAY).toISOString() },
          apple_ads: { status: "not_connected", grantId: null, expiresAt: null },
          appsflyer: { status: "not_connected", grantId: null, expiresAt: null },
        },
      },
      {
        agentId: "a-ios",
        name: "SecurefieldiOS",
        role: "engineer",
        status: "idle",
        integrations: {
          digitalocean: { status: "not_connected", grantId: null, expiresAt: null },
          apple_ads: { status: "partial", grantId: "g2", expiresAt: new Date(NOW.getTime() + 3 * DAY).toISOString() },
          appsflyer: { status: "error", grantId: "g3", expiresAt: new Date(NOW.getTime() - DAY).toISOString() },
        },
      },
      {
        agentId: "a-pm",
        name: "PM",
        role: "pm",
        status: "idle",
        // A system the server did not send a cell for counts as not given.
        integrations: {},
      },
    ],
  };
}

describe("agent permissions overview", () => {
  it("counts systems, agents, working permissions and problems", () => {
    expect(overviewStats(response())).toEqual({ systems: 3, agents: 3, connected: 1, problem: 2 });
    expect(cellOf(response().agents[2]!, "digitalocean")).toEqual({ status: "not_connected", grantId: null, expiresAt: null });
  });

  it("shows every system or only the one picked", () => {
    expect(visibleSystems(systems, "all").map((system) => system.key)).toEqual(["digitalocean", "apple_ads", "appsflyer"]);
    expect(visibleSystems(systems, "apple_ads").map((system) => system.key)).toEqual(["apple_ads"]);
    expect(visibleSystems(systems, "custom-gone")).toEqual([]);
  });

  it("filters rows by status, judged on the visible systems", () => {
    const names = (systemKey: string, status: Parameters<typeof filterAgents>[1]["status"]) =>
      filterAgents(response(), { systemKey, status }).map((agent) => agent.name);
    expect(names("all", "all")).toEqual(["BackendEngineer", "SecurefieldiOS", "PM"]);
    expect(names("all", "granted")).toEqual(["BackendEngineer", "SecurefieldiOS"]);
    expect(names("all", "problem")).toEqual(["SecurefieldiOS"]);
    expect(names("all", "connected")).toEqual(["BackendEngineer"]);
    expect(names("all", "notConnected")).toEqual(["PM"]);
    expect(names("digitalocean", "notConnected")).toEqual(["SecurefieldiOS", "PM"]);
    expect(names("apple_ads", "granted")).toEqual(["SecurefieldiOS"]);
  });

  it("lists keys that expired or expire within 14 days, soonest first", () => {
    expect(expiringPermissions(response(), NOW)).toEqual([
      {
        agentId: "a-ios",
        agentName: "SecurefieldiOS",
        systemKey: "appsflyer",
        systemName: "AppsFlyer",
        expiresAt: new Date(NOW.getTime() - DAY).toISOString(),
        daysLeft: 0,
      },
      {
        agentId: "a-ios",
        agentName: "SecurefieldiOS",
        systemKey: "apple_ads",
        systemName: "Apple Ads",
        expiresAt: new Date(NOW.getTime() + 3 * DAY).toISOString(),
        daysLeft: 3,
      },
    ]);
    expect(expiringPermissions(response(), NOW, 100).map((item) => item.systemKey)).toEqual(["appsflyer", "apple_ads", "digitalocean"]);
  });
});

describe("agent roles", () => {
  it("translates known roles and leaves any other value as stored", () => {
    expect(agentRoleKey("qa")).toBe("permissions.overview.roles.qa");
    expect(agentRoleKey("pm")).toBe("permissions.overview.roles.pm");
    expect(agentRoleKey("ceo")).toBe("permissions.overview.roles.ceo");
    expect(agentRoleKey("night-shift")).toBeNull();
    expect(agentRoleKey("")).toBeNull();
    expect(agentRoleKey(null)).toBeNull();
  });
});
