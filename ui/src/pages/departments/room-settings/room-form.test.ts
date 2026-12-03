import { describe, expect, it, vi } from "vitest";
import { DEPARTMENT_COLOR_PALETTE, type DepartmentSummary, type DepartmentsResponse } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import {
  RoomSaveError,
  agentPlacement,
  allowedRoomChanges,
  lockedForSorumlu,
  roomEditAccess,
  answeringDeciderCount,
  archivePlan,
  blockersFromError,
  categoryHint,
  colorChoices,
  companyRoleKey,
  deciderCount,
  draftFromRoom,
  draftsEqual,
  errorText,
  escalationAddsNobody,
  hasChanges,
  moveBy,
  placeAt,
  projectPlacement,
  roomAgentCount,
  roomChanges,
  saveRoomChanges,
  setLead,
  setPersonRole,
  suggestColor,
  toggleAgent,
  toggleCategory,
  toggleProject,
  validateDraft,
} from "./room-form";

function room(overrides: Partial<DepartmentSummary> & Pick<DepartmentSummary, "id" | "key" | "name">): DepartmentSummary {
  return {
    companyId: "company-1",
    description: null,
    color: null,
    leadAgentId: null,
    sortOrder: 0,
    archivedAt: null,
    createdAt: "2026-11-26T09:00:00.000Z",
    updatedAt: "2026-11-26T09:00:00.000Z",
    leadAgent: null,
    members: [],
    agents: [],
    projects: [],
    categories: [],
    standingRules: [],
    stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
    ...overrides,
  };
}

const agent = (id: string, name: string) => ({ id, name, title: null, status: "idle" });

const technology = room({
  id: "room-tech",
  key: "teknoloji",
  name: "Teknoloji",
  leadAgentId: "agent-lead",
  leadAgent: agent("agent-lead", "Uygulama Yöneticisi"),
  agents: [agent("agent-lead", "Uygulama Yöneticisi"), agent("agent-backend", "BackendEngineer")],
  projects: [{ id: "project-ios", name: "Securezone iOS" }],
  categories: ["technical"],
  members: [{ userId: "user-owner", name: "Mithat", role: "decider" }],
  sortOrder: 10,
});
const marketing = room({
  id: "room-marketing",
  key: "pazarlama",
  name: "Pazarlama ve büyüme",
  leadAgentId: "agent-growth",
  leadAgent: agent("agent-growth", "Büyüme Analisti"),
  agents: [agent("agent-growth", "Büyüme Analisti"), agent("agent-writer", "Metin Yazarı")],
  projects: [{ id: "project-site", name: "Web sitesi" }],
  categories: ["marketing", "pricing"],
  sortOrder: 20,
});
const management = room({ id: "room-yonetim", key: "yonetim", name: "Yönetim ofisi", categories: ["budget"], sortOrder: 0 });

const list: DepartmentsResponse = {
  companyId: "company-1",
  enabled: true,
  departments: [management, technology, marketing],
  categoryRoutes: { budget: management.id, technical: technology.id, marketing: marketing.id, pricing: marketing.id },
};
const roomIds = list.departments.map((entry) => entry.id);

describe("room draft", () => {
  it("starts from the room, keeping the lead among its agents and the types in the fixed order", () => {
    const legacy = room({ ...technology, agents: [agent("agent-backend", "BackendEngineer")], categories: ["strategy", "technical"] });
    const draft = draftFromRoom(legacy, 1);
    expect(draft.agentIds).toEqual(["agent-backend", "agent-lead"]);
    expect(draft.categories).toEqual(["technical", "strategy"]);
    expect(draft.members).toEqual({ "user-owner": "decider" });
    expect(draft.position).toBe(1);
  });

  it("adds a newly chosen lead to the room's agents and never drops the lead", () => {
    const draft = draftFromRoom(technology, 1);
    const withLead = setLead(draft, "agent-writer");
    expect(withLead.leadAgentId).toBe("agent-writer");
    expect(withLead.agentIds).toEqual(["agent-lead", "agent-backend", "agent-writer"]);
    // The lead cannot be unticked; another agent can.
    expect(toggleAgent(withLead, "agent-writer", false)).toBe(withLead);
    expect(toggleAgent(withLead, "agent-lead", false).agentIds).toEqual(["agent-backend", "agent-writer"]);
    expect(setLead(withLead, null).agentIds).toEqual(withLead.agentIds);
  });

  it("sets people's roles and counts deciders", () => {
    let draft = draftFromRoom(technology, 1);
    draft = setPersonRole(draft, "user-kero", "decider");
    draft = setPersonRole(draft, "user-salih", "member");
    expect(deciderCount(draft)).toBe(2);
    draft = setPersonRole(draft, "user-owner", "none");
    expect(draft.members).toEqual({ "user-kero": "decider", "user-salih": "member" });
    expect(deciderCount(draft)).toBe(1);
  });

  it("toggles products and types without duplicates", () => {
    const draft = draftFromRoom(technology, 1);
    expect(toggleProject(draft, "project-ios", true)).toBe(draft);
    expect(toggleProject(draft, "project-site", true).projectIds).toEqual(["project-ios", "project-site"]);
    const types = toggleCategory(toggleCategory(draft, "strategy", true), "design", true);
    expect(types.categories).toEqual(["technical", "design", "strategy"]);
    expect(toggleCategory(types, "technical", false).categories).toEqual(["design", "strategy"]);
  });

  it("compares drafts whatever the order of lists and the spaces around text", () => {
    const draft = draftFromRoom(technology, 1);
    expect(draftsEqual(draft, { ...draft, name: " Teknoloji ", agentIds: [...draft.agentIds].reverse() })).toBe(true);
    expect(draftsEqual(draft, { ...draft, color: DEPARTMENT_COLOR_PALETTE[0].value })).toBe(false);
  });
});

describe("what a save sends", () => {
  it("sends nothing when nothing changed", () => {
    const changes = roomChanges(technology, draftFromRoom(technology, 1), roomIds);
    expect(hasChanges(changes)).toBe(false);
  });

  it("sends only the parts that changed", () => {
    let draft = draftFromRoom(technology, 1);
    draft = { ...draft, name: "  Teknoloji ve altyapı ", description: "  ", color: DEPARTMENT_COLOR_PALETTE[4].value };
    draft = setLead(draft, "agent-writer");
    draft = toggleCategory(draft, "pricing", true);
    draft = { ...draft, position: 0 };
    const changes = roomChanges(technology, draft, roomIds);
    expect(changes.details).toEqual({ name: "Teknoloji ve altyapı", color: DEPARTMENT_COLOR_PALETTE[4].value, leadAgentId: "agent-writer" });
    expect(changes.members).toBeNull();
    // The PATCH that sets the new lead also puts it among the room's agents: no agent list to send.
    expect(changes.agentIds).toBeNull();
    expect(changes.projectIds).toBeNull();
    expect(changes.categories).toEqual(["technical", "pricing"]);
    expect(changes.order).toEqual(["room-tech", "room-yonetim", "room-marketing"]);
  });

  it("sends the agent list with a new lead only when other agents change too", () => {
    const withLead = setLead(draftFromRoom(technology, 1), "agent-writer");
    expect(roomChanges(technology, toggleAgent(withLead, "agent-backend", false), roomIds).agentIds).toEqual([
      "agent-lead",
      "agent-writer",
    ]);
    // Clearing the lead is no new lead: an added agent is still sent.
    const cleared = toggleAgent(setLead(draftFromRoom(technology, 1), null), "agent-writer", true);
    expect(roomChanges(technology, cleared, roomIds).agentIds).toEqual(["agent-lead", "agent-backend", "agent-writer"]);
  });

  it("sends the whole people list when a role changes and clears an emptied description", () => {
    const described = room({ ...technology, description: "Uygulamalar" });
    let draft = setPersonRole(draftFromRoom(described, 1), "user-owner", "member");
    draft = { ...draft, description: "" };
    const changes = roomChanges(described, draft, roomIds);
    expect(changes.members).toEqual([{ userId: "user-owner", role: "member" }]);
    expect(changes.details).toEqual({ description: null });
  });

  it("saves in an order the server accepts and says how far it got", async () => {
    const calls: string[] = [];
    const api = {
      updateRoom: vi.fn(async () => calls.push("details")),
      setMembers: vi.fn(async () => calls.push("members")),
      setAgents: vi.fn(async () => calls.push("agents")),
      setProjects: vi.fn(async () => calls.push("projects")),
      setCategories: vi.fn(async () => {
        throw new ApiError("conflict", 409, { code: "department_archived" });
      }),
      reorder: vi.fn(async () => calls.push("order")),
    };
    let draft = toggleAgent(setLead(draftFromRoom(technology, 1), "agent-writer"), "agent-backend", false);
    draft = toggleCategory(setPersonRole(draft, "user-kero", "decider"), "design", true);
    const changes = roomChanges(technology, draft, roomIds);
    const failure = await saveRoomChanges({ companyId: "company-1", roomId: technology.id, changes }, api).catch((error) => error);
    expect(failure).toBeInstanceOf(RoomSaveError);
    expect((failure as RoomSaveError).done).toEqual(["details", "members", "agents"]);
    expect(calls).toEqual(["details", "members", "agents"]);
    expect(api.updateRoom).toHaveBeenCalledWith(technology.id, { leadAgentId: "agent-writer" });
    expect(api.setProjects).not.toHaveBeenCalled();
    expect(api.reorder).not.toHaveBeenCalled();
    expect(errorText((failure as RoomSaveError).failure)).toEqual({ key: "archived" });

    api.setCategories.mockResolvedValueOnce(undefined as never);
    await expect(saveRoomChanges({ companyId: "company-1", roomId: technology.id, changes }, api)).resolves.toEqual([
      "details",
      "members",
      "agents",
      "categories",
    ]);
  });

  it("moves a room to a place, and up or down by one", () => {
    expect(placeAt(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(placeAt(["a", "b", "c"], "a", 9)).toEqual(["b", "c", "a"]);
    expect(moveBy(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveBy(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveBy(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });
});

describe("validation", () => {
  const people = { activeUserIds: new Set(["user-owner", "user-kero"]), nameOf: (id: string) => (id === "user-gone" ? "Ayrılan" : id) };

  it("needs a name of at most 80 characters and a description of at most 1000", () => {
    const draft = draftFromRoom(technology, 1);
    expect(validateDraft({ ...draft, name: "   " }, people)).toEqual([{ field: "name", key: "nameRequired" }]);
    expect(validateDraft({ ...draft, name: "x".repeat(81) }, people)).toEqual([{ field: "name", key: "nameTooLong" }]);
    expect(validateDraft({ ...draft, description: "x".repeat(1001) }, people)).toEqual([{ field: "description", key: "descriptionTooLong" }]);
    expect(validateDraft(draft, people)).toEqual([]);
  });

  it("asks to take people who left the company out of the room", () => {
    const draft = setPersonRole(draftFromRoom(technology, 1), "user-gone", "member");
    expect(validateDraft(draft, people)).toEqual([{ field: "members", key: "memberInactive", names: ["Ayrılan"] }]);
  });

  it("lets a viewer be a member but not a decider", () => {
    const withViewer = { ...people, activeUserIds: new Set(["user-owner", "user-kero", "user-salih"]), cannotDecide: new Set(["user-salih"]) };
    const member = setPersonRole(draftFromRoom(technology, 1), "user-salih", "member");
    expect(validateDraft(member, withViewer)).toEqual([]);
    const decider = setPersonRole(member, "user-salih", "decider");
    expect(validateDraft(decider, withViewer)).toEqual([{ field: "members", key: "deciderCannotDecide", names: ["user-salih"] }]);
    // Only deciders who can answer count: the owner alone here.
    expect(deciderCount(decider)).toBe(2);
    expect(answeringDeciderCount(decider, withViewer)).toBe(1);
    expect(answeringDeciderCount(setPersonRole(decider, "user-owner", "none"), withViewer)).toBe(0);
    // Someone who left counts neither.
    expect(answeringDeciderCount(setPersonRole(draftFromRoom(technology, 1), "user-gone", "decider"), withViewer)).toBe(1);
  });
});

describe("what a change does to other rooms", () => {
  it("says where each decision type goes", () => {
    let draft = draftFromRoom(technology, 1);
    draft = toggleCategory(draft, "pricing", true);
    draft = toggleCategory(draft, "strategy", true);
    draft = toggleCategory(draft, "technical", false);
    expect(categoryHint("pricing", draft, technology.id, list)).toEqual({
      kind: "takenIn",
      from: { id: marketing.id, name: "Pazarlama ve büyüme" },
    });
    expect(categoryHint("strategy", draft, technology.id, list)).toEqual({ kind: "claimed" });
    expect(categoryHint("technical", draft, technology.id, list)).toEqual({ kind: "released" });
    expect(categoryHint("marketing", draft, technology.id, list)).toEqual({ kind: "elsewhere", from: { id: marketing.id, name: "Pazarlama ve büyüme" } });
    expect(categoryHint("design", draft, technology.id, list)).toEqual({ kind: "free" });
    expect(categoryHint("technical", draftFromRoom(technology, 1), technology.id, list)).toEqual({ kind: "kept" });
  });

  it("says which agents move in, leave, or lead another room", () => {
    let draft = draftFromRoom(technology, 1);
    draft = toggleAgent(draft, "agent-writer", true);
    draft = toggleAgent(draft, "agent-backend", false);
    expect(agentPlacement("agent-writer", draft, technology, list)).toMatchObject({
      currentRoom: { id: marketing.id },
      movesIn: true,
      checked: true,
      leadsOtherRoom: null,
    });
    expect(agentPlacement("agent-backend", draft, technology, list)).toMatchObject({ leaves: true, checked: false });
    expect(agentPlacement("agent-growth", draft, technology, list)).toMatchObject({
      leadsOtherRoom: { id: marketing.id, name: "Pazarlama ve büyüme" },
      checked: false,
    });
    expect(agentPlacement("agent-lead", draft, technology, list)).toMatchObject({ isLead: true, checked: true, movesIn: false });
    expect(agentPlacement("agent-new", draft, technology, list)).toMatchObject({ currentRoom: null, movesIn: false });
  });

  it("says which products move in or leave", () => {
    let draft = toggleProject(draftFromRoom(technology, 1), "project-site", true);
    draft = toggleProject(draft, "project-ios", false);
    expect(projectPlacement("project-site", draft, technology, list)).toMatchObject({ movesIn: true, currentRoom: { id: marketing.id } });
    expect(projectPlacement("project-ios", draft, technology, list)).toMatchObject({ leaves: true, currentRoom: { id: technology.id } });
  });
});

describe("archiving", () => {
  const nothing = { categories: [], agents: [], projects: [], roadmapItems: [], openTasks: 0, pendingDecisions: 0 };

  it("asks to move decision types first, warns about other work, and lets an empty room go", () => {
    expect(archivePlan({ ...nothing, categories: ["technical"], openTasks: 2 })).toEqual({ kind: "moveTypesFirst", categories: ["technical"] });
    const busy = { ...nothing, openTasks: 3, agents: [{ id: "agent-lead", name: "Uygulama Yöneticisi" }] };
    expect(archivePlan(busy)).toEqual({ kind: "warn", blockers: busy });
    // An open release or campaign alone holds the room too.
    const campaign = { ...nothing, roadmapItems: [{ id: "item-1", kind: "campaign" as const, title: "Kara Cuma" }] };
    expect(archivePlan(campaign)).toEqual({ kind: "warn", blockers: campaign });
    expect(archivePlan(nothing)).toEqual({ kind: "ready" });
  });

  it("reads the blockers the server sends with a refusal", () => {
    const error = new ApiError("not empty", 409, {
      code: "department_not_empty",
      details: { code: "department_not_empty", blockers: { categories: ["design"], agents: [], projects: [], roadmapItems: [], openTasks: 2, pendingDecisions: 1 } },
    });
    expect(blockersFromError(error)).toEqual({ categories: ["design"], agents: [], projects: [], roadmapItems: [], openTasks: 2, pendingDecisions: 1 });
    expect(blockersFromError(new ApiError("x", 409, { code: "room_order_stale" }))).toBeNull();
    expect(blockersFromError(new Error("x"))).toBeNull();
  });
});

describe("refusals in plain words", () => {
  it("maps the server's codes to the page's messages", () => {
    expect(
      errorText(
        new ApiError("x", 409, {
          code: "agent_leads_other_room",
          details: { params: { agentName: "Büyüme Analisti", departmentName: "Pazarlama ve büyüme" } },
        }),
      ),
    ).toEqual({ key: "agentLeadsOtherRoom", values: { agent: "Büyüme Analisti", room: "Pazarlama ve büyüme" } });
    expect(errorText(new ApiError("x", 409, { code: "room_order_stale" }))).toEqual({ key: "orderStale" });
    expect(errorText(new ApiError("x", 422, { code: "member_not_active" }))).toEqual({ key: "memberInactive" });
    expect(
      errorText(new ApiError("x", 422, { code: "decider_cannot_decide", details: { params: { userIds: ["u1", "u2"], names: ["Salih", "Ece"] } } })),
    ).toEqual({ key: "deciderCannotDecide", values: { names: "Salih, Ece" } });
    expect(errorText(new ApiError("x", 403, { error: "Company owner or admin access required" }))).toEqual({ key: "forbidden" });
    expect(errorText(new ApiError("x", 500, null))).toEqual({ key: "generic" });
    expect(errorText(new Error("network"))).toEqual({ key: "generic" });
  });
});

describe("colours and counts", () => {
  it("offers the palette plus a room's own colour, and suggests an unused one", () => {
    expect(colorChoices(null)).toHaveLength(DEPARTMENT_COLOR_PALETTE.length);
    expect(colorChoices(DEPARTMENT_COLOR_PALETTE[1].value.toUpperCase())).toHaveLength(DEPARTMENT_COLOR_PALETTE.length);
    // A colour set through the API outside the palette (built here, as colour literals stay out of pages/).
    const outside = `#${"1".repeat(6)}`;
    const custom = colorChoices(outside);
    expect(custom.at(-1)).toEqual({ key: "current", value: outside });
    expect(suggestColor([{ color: DEPARTMENT_COLOR_PALETTE[0].value }, { color: DEPARTMENT_COLOR_PALETTE[1].value }])).toBe(
      DEPARTMENT_COLOR_PALETTE[2].value,
    );
  });

  it("counts each agent once across rooms", () => {
    expect(roomAgentCount(list.departments)).toBe(4);
  });
});

describe("who decides, in words", () => {
  const owner = { userId: "user-owner", name: "Mithat" };

  it("says when a decision left unanswered reaches nobody new", () => {
    expect(escalationAddsNobody({ decidedBy: "owners", deciders: [owner] }, [owner])).toBe(true);
    // The owner decides the room already: the 48-hour step adds nobody.
    expect(escalationAddsNobody({ decidedBy: "room", deciders: [owner, { userId: "user-kero", name: "Kero" }] }, [owner])).toBe(true);
    expect(escalationAddsNobody({ decidedBy: "room", deciders: [{ userId: "user-kero", name: "Kero" }] }, [owner])).toBe(false);
    // With two owners, both must decide already.
    expect(escalationAddsNobody({ decidedBy: "room", deciders: [owner] }, [owner, { userId: "user-2", name: "Ece" }])).toBe(false);
    // Fork (2026-12-03, one rule): a type no room holds is the owners' already.
    expect(escalationAddsNobody({ decidedBy: "unrouted", deciders: [owner] }, [owner])).toBe(true);
    expect(escalationAddsNobody({ decidedBy: "room", deciders: [owner] }, [])).toBe(false);
  });

  it("names company roles, with unknown ones as other", () => {
    expect(companyRoleKey("viewer")).toBe("viewer");
    expect(companyRoleKey("owner")).toBe("owner");
    expect(companyRoleKey(null)).toBe("other");
    expect(companyRoleKey("auditor")).toBe("other");
  });
});

describe("a room's Responsible person (owner decision 2026-12-03)", () => {
  const changes = {
    details: { name: "Pazarlama" },
    members: [{ userId: "user-kero", role: "decider" as const }],
    agentIds: ["agent-writer"],
    projectIds: ["project-site"],
    categories: ["marketing" as const],
    order: ["room-b", "room-a"],
  };

  it("tells owners and admins, a room's Responsible person and everyone else apart", () => {
    expect(roomEditAccess({ canManage: true, manageableRoomIds: [], roomId: "room-a" })).toBe("admin");
    expect(roomEditAccess({ canManage: false, manageableRoomIds: ["room-a"], roomId: "room-a" })).toBe("sorumlu");
    expect(roomEditAccess({ canManage: false, manageableRoomIds: ["room-b"], roomId: "room-a" })).toBe("none");
    expect(roomEditAccess({ canManage: false, manageableRoomIds: undefined, roomId: "room-a" })).toBe("none");
  });

  it("sends only what a Responsible person may change", () => {
    expect(allowedRoomChanges(changes, "admin")).toEqual(changes);
    expect(allowedRoomChanges(changes, "sorumlu")).toEqual({
      details: { name: "Pazarlama" },
      members: null,
      agentIds: ["agent-writer"],
      projectIds: ["project-site"],
      categories: null,
      order: null,
    });
    expect(hasChanges(allowedRoomChanges(changes, "none"))).toBe(false);
  });

  it("locks agents and products of another room for a Responsible person", () => {
    expect(lockedForSorumlu({ currentRoom: { id: "room-b" }, checked: false }, "room-a")).toBe(true);
    expect(lockedForSorumlu({ currentRoom: { id: "room-a" }, checked: true }, "room-a")).toBe(false);
    expect(lockedForSorumlu({ currentRoom: null, checked: false }, "room-a")).toBe(false);
  });

  it("names the room rule refusals in words", () => {
    const refusal = (code: string, status = 403) => new ApiError("x", status, { code });
    expect(errorText(refusal("room_manage_forbidden"))).toEqual({ key: "roomManageForbidden" });
    expect(errorText(refusal("room_agent_in_other_room"))).toEqual({ key: "agentInOtherRoom" });
    expect(errorText(refusal("room_project_in_other_room"))).toEqual({ key: "projectInOtherRoom" });
    expect(errorText(refusal("room_agent_manager_outside_room", 422))).toEqual({ key: "managerOutsideRoom" });
    expect(errorText(refusal("room_agent_manager_required", 422))).toEqual({ key: "managerRequired" });
    expect(errorText(refusal("room_lead_manager_not_lead", 422))).toEqual({ key: "leadManagerNotLead" });
  });
});
