import { describe, expect, it } from "vitest";
import { validateLocaleMessages } from "../../../i18n/locale-validation";
import enChat from "../../../i18n/fork/en/chat.json";
import trChat from "../../../i18n/fork/tr/chat.json";
import enAgentWork from "../../../i18n/fork/en/agentWork.json";
import trAgentWork from "../../../i18n/fork/tr/agentWork.json";
import {
  canUseChatEntry,
  chatEntryAvailability,
  chatViewerRoles,
  resolveCoordinatorAgent,
} from "./chat-entry";

type Room = Parameters<typeof resolveCoordinatorAgent>[0][number];

function room(fields: Partial<Room> & { categories: Room["categories"] }): Room {
  return { leadAgent: null, archivedAt: null, ...fields };
}

const lead = (id: string) => ({ id, name: id, title: null, status: "idle" });

const agents = [
  { id: "agent-pm", role: "pm", status: "idle" },
  { id: "agent-uy", role: "pm", status: "terminated" },
  { id: "agent-ceo", role: "ceo", status: "running" },
  { id: "agent-be", role: "engineer", status: "idle" },
];

describe("resolveCoordinatorAgent", () => {
  it("takes the lead of the room that decides strategy", () => {
    const rooms = [
      room({ categories: ["technical"], leadAgent: lead("agent-be") }),
      room({ categories: ["budget", "strategy"], leadAgent: lead("agent-ceo") }),
    ];
    expect(resolveCoordinatorAgent(rooms, agents)?.id).toBe("agent-ceo");
  });

  it("falls back to the only project manager without a strategy room or lead", () => {
    expect(resolveCoordinatorAgent([room({ categories: ["technical"], leadAgent: lead("agent-be") })], agents)?.id).toBe("agent-pm");
    expect(resolveCoordinatorAgent([room({ categories: ["strategy"] })], agents)?.id).toBe("agent-pm");
    expect(resolveCoordinatorAgent([], agents)?.id).toBe("agent-pm");
  });

  it("skips a terminated lead, an unknown lead and an archived room", () => {
    const terminated = [{ ...agents[2]!, status: "terminated" }, agents[0]!];
    expect(resolveCoordinatorAgent([room({ categories: ["strategy"], leadAgent: lead("agent-ceo") })], terminated)?.id).toBe("agent-pm");
    expect(resolveCoordinatorAgent([room({ categories: ["strategy"], leadAgent: lead("agent-gone") })], agents)?.id).toBe("agent-pm");
    expect(
      resolveCoordinatorAgent([room({ categories: ["strategy"], leadAgent: lead("agent-ceo"), archivedAt: "2026-11-20T00:00:00.000Z" })], agents)?.id,
    ).toBe("agent-pm");
  });

  it("does not guess between two project managers", () => {
    const twoManagers = [...agents, { id: "agent-pm2", role: "pm", status: "paused" }];
    expect(resolveCoordinatorAgent([], twoManagers)).toBeNull();
    expect(resolveCoordinatorAgent([], [agents[3]!])).toBeNull();
  });
});

describe("chatEntryAvailability", () => {
  it("offers a working agent, explains a paused or unapproved one and hides a terminated one", () => {
    for (const status of ["idle", "active", "running", "error"]) expect(chatEntryAvailability({ status })).toBe("ready");
    expect(chatEntryAvailability({ status: "paused" })).toBe("paused");
    expect(chatEntryAvailability({ status: "pending_approval" })).toBe("pendingApproval");
    expect(chatEntryAvailability({ status: "terminated" })).toBe("hidden");
    expect(chatEntryAvailability(null)).toBe("hidden");
  });
});

describe("who may use direct chat", () => {
  const rooms = [
    { members: [{ userId: "u-decider-a", name: "Decider A", role: "decider" as const }, { userId: "u-member-a", name: "Member A", role: "member" as const }] },
  ];
  const access = (fields: Partial<Parameters<typeof chatViewerRoles>[0] & object>) => ({
    userId: "u-x",
    source: "session",
    isInstanceAdmin: false,
    memberships: [],
    ...fields,
  });

  it("lets the owner, an admin and the local trusted board in", () => {
    const owner = access({ memberships: [{ companyId: "c1", membershipRole: "owner", status: "active" }] });
    const admin = access({ memberships: [{ companyId: "c1", membershipRole: "admin", status: "active" }] });
    expect(canUseChatEntry(chatViewerRoles(owner, "c1", rooms))).toBe(true);
    expect(canUseChatEntry(chatViewerRoles(admin, "c1", rooms))).toBe(true);
    expect(canUseChatEntry(chatViewerRoles(access({ source: "local_implicit" }), "c1", rooms))).toBe(true);
    expect(canUseChatEntry(chatViewerRoles(access({ isInstanceAdmin: true }), "c1", rooms))).toBe(true);
  });

  it("lets a decider of any room in, but not a member who does not decide", () => {
    const decider = access({ userId: "u-decider-a", memberships: [{ companyId: "c1", membershipRole: "operator", status: "active" }] });
    const member = access({ userId: "u-member-a", memberships: [{ companyId: "c1", membershipRole: "operator", status: "active" }] });
    expect(chatViewerRoles(decider, "c1", rooms)).toEqual({ isOwnerOrAdmin: false, isDecider: true });
    expect(canUseChatEntry(chatViewerRoles(decider, "c1", rooms))).toBe(true);
    expect(canUseChatEntry(chatViewerRoles(member, "c1", rooms))).toBe(false);
  });

  it("does not count an owner of another company or a membership that is not active", () => {
    const elsewhere = access({ memberships: [{ companyId: "c2", membershipRole: "owner", status: "active" }] });
    const suspended = access({ memberships: [{ companyId: "c1", membershipRole: "owner", status: "suspended" }] });
    expect(canUseChatEntry(chatViewerRoles(elsewhere, "c1", rooms))).toBe(false);
    expect(canUseChatEntry(chatViewerRoles(suspended, "c1", rooms))).toBe(false);
    expect(canUseChatEntry(chatViewerRoles(null, "c1", rooms))).toBe(false);
  });
});

function leaves(value: unknown, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value === "string") {
    out.set(prefix, value);
    return out;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    for (const [path, text] of leaves(child, prefix ? `${prefix}.${key}` : key)) out.set(path, text);
  }
  return out;
}

const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();

describe("chat copy", () => {
  it("has one top-level key and the same keys and placeholders in Turkish and English", () => {
    expect(Object.keys(trChat)).toEqual(["chat"]);
    expect(Object.keys(enChat)).toEqual(["chat"]);
    for (const [tr, en] of [[trChat, enChat], [trAgentWork.agentWork.lane, enAgentWork.agentWork.lane]] as const) {
      const trLeaves = leaves(tr);
      const enLeaves = leaves(en);
      expect([...trLeaves.keys()].sort()).toEqual([...enLeaves.keys()].sort());
      for (const [key, text] of trLeaves) expect(placeholders(text), key).toEqual(placeholders(enLeaves.get(key)!));
    }
  });

  it("passes the fork locale checks in both directions", () => {
    for (const [tr, en] of [[trChat, enChat], [trAgentWork, enAgentWork]] as const) {
      expect(validateLocaleMessages(tr, en)).toEqual([]);
      expect(validateLocaleMessages(en, tr)).toEqual([]);
    }
  });

  it("keeps Turkish suffixes off interpolated values and leaves out HTML and links", () => {
    for (const text of [...leaves(trChat).values(), ...leaves(trAgentWork.agentWork.lane).values()]) {
      expect(text).not.toMatch(/\}\}['’]?[a-zçğıöşü]/i);
      expect(text).not.toMatch(/<[a-z/]|https?:\/\//i);
    }
    expect(trChat.chat.button.label).toBe("{{name}} ile sohbet");
    expect(trChat.chat.ask.titlePm).toBe("Proje yöneticisine sor");
    expect(trChat.chat.ask.hint).toBe("Cevap sohbette gelir. İş isterseniz görevi o açar.");
    expect(trChat.chat.ask.allChats).toBe("Tüm sohbetler");
    expect(trChat.chat.ask.send).toBe("Sor");
    expect(trAgentWork.agentWork.lane.meter).toBe("Sohbet {{used}}/{{total}}");
  });
});
