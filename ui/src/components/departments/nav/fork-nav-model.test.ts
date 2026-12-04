import { describe, expect, it } from "vitest";
import type { CurrentBoardAccess } from "../../../api/access";
import {
  defaultMenuMode,
  effectiveMenuMode,
  forkMenuPlan,
  forkMenuRole,
  inboxBadgeApprovals,
  inboxBadgeView,
  isMoreRoute,
  menuRoleOf,
  roomsOfPerson,
  type ForkMenuInput,
  type ForkMenuRole,
} from "./fork-nav-model";

const COMPANY = "company-1";

type Room = { id: string; key: string; members: Array<{ userId: string; name: string | null; role: "decider" | "member" }> };

const ROOMS: Room[] = [
  { id: "r1", key: "yonetim", members: [{ userId: "owner-1", name: "Sahip", role: "decider" }] },
  { id: "r2", key: "teknoloji", members: [{ userId: "decider-1", name: "Karar veren", role: "decider" }] },
  { id: "r3", key: "pazarlama", members: [{ userId: "member-1", name: "Üye", role: "member" }] },
  { id: "r4", key: "kreatif", members: [] },
];

function access(
  userId: string,
  membershipRole: "owner" | "admin" | "member" | null,
  extra: Partial<CurrentBoardAccess> = {},
): CurrentBoardAccess {
  return {
    user: null,
    userId,
    isInstanceAdmin: false,
    companyIds: [COMPANY],
    memberships: membershipRole ? [{ companyId: COMPANY, membershipRole, status: "active" }] : [],
    source: "session",
    keyId: null,
    ...extra,
  };
}

describe("forkMenuRole", () => {
  it("reads owners, admins, deciders and members", () => {
    expect(forkMenuRole(access("owner-1", "owner"), COMPANY, ROOMS)).toBe("owner");
    expect(forkMenuRole(access("admin-1", "admin"), COMPANY, ROOMS)).toBe("admin");
    expect(forkMenuRole(access("decider-1", "member"), COMPANY, ROOMS)).toBe("decider");
    expect(forkMenuRole(access("member-1", "member"), COMPANY, ROOMS)).toBe("member");
  });

  it("counts the local trusted board as the owner and an instance admin as an admin", () => {
    expect(forkMenuRole(access("local-board", null, { source: "local_implicit" }), COMPANY, [])).toBe("owner");
    expect(forkMenuRole(access("ops-1", null, { isInstanceAdmin: true }), COMPANY, [])).toBe("admin");
  });

  it("ignores another company's membership and suspended memberships", () => {
    const other = access("owner-1", null, {
      memberships: [
        { companyId: "company-2", membershipRole: "owner", status: "active" },
        { companyId: COMPANY, membershipRole: "admin", status: "suspended" },
      ],
    });
    expect(forkMenuRole(other, COMPANY, ROOMS)).toBe("decider");
  });

  it("is unknown without the access snapshot or a company", () => {
    expect(forkMenuRole(null, COMPANY, ROOMS)).toBeNull();
    expect(forkMenuRole(access("owner-1", "owner"), null, ROOMS)).toBeNull();
  });
});

describe("menuRoleOf", () => {
  it("builds the owner's menu only when the access read failed", () => {
    expect(menuRoleOf("member", false)).toBe("member");
    expect(menuRoleOf("member", true)).toBe("member");
    expect(menuRoleOf(null, false)).toBeNull();
    expect(menuRoleOf(null, true)).toBe("owner");
  });
});

describe("menu mode", () => {
  it("gives owners and admins the full menu and everyone else the simple one", () => {
    expect(defaultMenuMode("owner")).toBe("full");
    expect(defaultMenuMode("admin")).toBe("full");
    expect(defaultMenuMode("decider")).toBe("simple");
    expect(defaultMenuMode("member")).toBe("simple");
    expect(defaultMenuMode(null)).toBe("simple");
  });

  it("lets the person's own choice win", () => {
    expect(effectiveMenuMode("admin", "simple")).toBe("simple");
    expect(effectiveMenuMode("member", "full")).toBe("full");
    expect(effectiveMenuMode("owner", null)).toBe("full");
  });
});

describe("roomsOfPerson", () => {
  it("keeps the rooms the person decides in or is a member of, in order", () => {
    expect(roomsOfPerson(ROOMS, "member-1").map((room) => room.key)).toEqual(["pazarlama"]);
    expect(roomsOfPerson(ROOMS, "nobody")).toEqual([]);
    expect(roomsOfPerson(ROOMS, null)).toEqual([]);
  });
});

function plan(role: ForkMenuRole | null, overrides: Partial<ForkMenuInput<Room>> = {}) {
  const userId = role === "owner" ? "owner-1" : role === "decider" ? "decider-1" : role === "member" ? "member-1" : "admin-1";
  return forkMenuPlan<Room>({
    role,
    mode: defaultMenuMode(role),
    rooms: ROOMS,
    hasRooms: true,
    userId,
    agentChatEnabled: true,
    showInbox: true,
    ...overrides,
  });
}

describe("forkMenuPlan: four roles in a company with rooms", () => {
  it("gives the owner every row, every room and Daha fazla", () => {
    const result = plan("owner");
    expect(result.rows).toEqual([
      "decisionCenter",
      "requests",
      "building",
      "roadmap",
      "agentWork",
      "inbox",
      "creative",
      "routines",
      "chat",
      "plugins",
    ]);
    expect(result.rooms.kind === "list" ? result.rooms.rooms.map((room) => room.key) : null).toEqual([
      "yonetim",
      "teknoloji",
      "pazarlama",
      "kreatif",
    ]);
    expect(result.more).toBe(true);
  });

  it("gives an admin the same full menu", () => {
    const result = plan("admin");
    expect(result.rows).toContain("roadmap");
    expect(result.rooms.kind).toBe("list");
    expect(result.more).toBe(true);
  });

  it("gives a decider the simple menu: decisions, Bina, inbox, roadmap, their rooms and chat", () => {
    const result = plan("decider");
    expect(result.rows).toEqual(["decisionCenter", "requests", "building", "inbox", "roadmap", "chat"]);
    expect(result.rooms.kind === "list" ? result.rooms.rooms.map((room) => room.key) : null).toEqual(["teknoloji"]);
    expect(result.more).toBe(false);
  });

  it("gives a member the simple menu without chat", () => {
    const result = plan("member");
    expect(result.rows).toEqual(["decisionCenter", "requests", "building", "inbox", "roadmap"]);
    expect(result.rooms.kind === "list" ? result.rooms.rooms.map((room) => room.key) : null).toEqual(["pazarlama"]);
    expect(result.more).toBe(false);
  });

  it("hides the rooms section for a person in no room", () => {
    expect(plan("member", { userId: "stranger" }).rooms.kind).toBe("none");
  });
});

describe("forkMenuPlan: four roles in a company without rooms", () => {
  const noRooms = { rooms: [] as Room[], hasRooms: false };

  it("offers owners and admins to set the rooms up", () => {
    expect(plan("owner", noRooms).rooms.kind).toBe("setup");
    expect(plan("admin", noRooms).rooms.kind).toBe("setup");
    expect(plan("owner", noRooms).more).toBe(true);
  });

  it("tells deciders and members the rooms are not set up", () => {
    expect(plan("decider", noRooms).rooms.kind).toBe("notSetUp");
    expect(plan("member", noRooms).rooms.kind).toBe("notSetUp");
    expect(plan("member", noRooms).more).toBe(false);
  });

  it("keeps the decision rows for everyone", () => {
    for (const role of ["owner", "admin", "decider", "member"] as const) {
      expect(plan(role, noRooms).rows.slice(0, 3)).toEqual(["decisionCenter", "requests", "building"]);
    }
  });
});

describe("forkMenuPlan: choices and flags", () => {
  it("shows a member who chose the full menu every room but no Daha fazla", () => {
    const result = plan("member", { mode: "full" });
    expect(result.rows).toContain("agentWork");
    expect(result.rows).not.toContain("chat");
    expect(result.rooms.kind === "list" ? result.rooms.rooms.length : 0).toBe(4);
    expect(result.more).toBe(false);
  });

  it("shows an owner who chose the simple menu their own rooms only", () => {
    const result = plan("owner", { mode: "simple" });
    expect(result.rows).toEqual(["decisionCenter", "requests", "building", "inbox", "roadmap", "chat"]);
    expect(result.rooms.kind === "list" ? result.rooms.rooms.map((room) => room.key) : null).toEqual(["yonetim"]);
    expect(result.more).toBe(false);
  });

  it("drops chat while Agent Chat is off and the inbox row when it is switched off", () => {
    const result = plan("owner", { agentChatEnabled: false, showInbox: false });
    expect(result.rows).not.toContain("chat");
    expect(result.rows).not.toContain("inbox");
  });

  it("shows only the shared rows while the role is unknown", () => {
    const result = plan(null);
    expect(result.rows).toEqual(["decisionCenter", "requests", "building", "inbox"]);
    expect(result.rooms.kind).toBe("none");
    expect(result.more).toBe(false);
  });

  it("waits for the room list before listing rooms", () => {
    expect(plan("owner", { rooms: null, hasRooms: null }).rooms.kind).toBe("none");
  });
});

describe("badges", () => {
  it("shows the inbox count light, or red while a run failed", () => {
    expect(inboxBadgeView({ inbox: 0, failedRuns: 0 })).toBeNull();
    expect(inboxBadgeView({ inbox: 3, failedRuns: 0 })).toEqual({ tone: "light", count: 3 });
    expect(inboxBadgeView({ inbox: 3, failedRuns: 1 })).toEqual({ tone: "danger", count: 3 });
  });

  it("leaves approvals out of the inbox badge inside the fork shell only (A7)", () => {
    const approvals = [{ id: "a1" }, { id: "a2" }];
    expect(inboxBadgeApprovals(approvals, true)).toEqual([]);
    expect(inboxBadgeApprovals(approvals, false)).toBe(approvals);
  });
});

describe("isMoreRoute", () => {
  it("knows the pages that moved under Daha fazla", () => {
    expect(isMoreRoute("/issues/TES-1")).toBe(true);
    expect(isMoreRoute("/projects")).toBe(true);
    // Owner 2026-12-03: Kreatif hattı and Rutinler moved up into the main rows.
    expect(isMoreRoute("/creative?view=all")).toBe(false);
    expect(isMoreRoute("/routines")).toBe(false);
    expect(isMoreRoute("/dashboard")).toBe(true);
    expect(isMoreRoute("/building")).toBe(false);
    expect(isMoreRoute("/decision-center")).toBe(false);
    expect(isMoreRoute("/rooms/kreatif")).toBe(false);
  });

  // Fork (finance): doc/business-finance.md §11.2.
  it("counts the costs page and Finans only while their row is under Daha fazla", () => {
    // Finans on: the costs page is "Ajan maliyeti" under Daha fazla, Finans is a main row.
    expect(isMoreRoute("/costs", { agentCosts: true, financeSetup: false })).toBe(true);
    expect(isMoreRoute("/finance/sources", { agentCosts: true, financeSetup: false })).toBe(false);
    // Finans off: its owner finds "Finans'ı kur" under Daha fazla; the costs page has no row in the fork menu.
    expect(isMoreRoute("/finance/sources?month=2026-10", { agentCosts: false, financeSetup: true })).toBe(true);
    expect(isMoreRoute("/costs", { agentCosts: false, financeSetup: true })).toBe(false);
    // Unknown access: neither row.
    expect(isMoreRoute("/costs")).toBe(false);
    expect(isMoreRoute("/finance")).toBe(false);
    expect(isMoreRoute("/issues", { agentCosts: true, financeSetup: true })).toBe(true);
  });
});
