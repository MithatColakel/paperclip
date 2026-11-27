import { describe, expect, it } from "vitest";
import {
  CHAT_LANE_RUN_EVENT,
  RUN_LANES_DISABLED,
  canStartAnyQueued,
  countRunningLanes,
  laneCapacity,
  laneForRun,
  laneSlots,
  laneTaskId,
  orderForLanes,
  readRunLanePolicy,
  type LaneFacts,
  type LaneRunRef,
  type RunLane,
} from "./run-lanes.js";

/**
 * Fork (chat lane, plan §7.13): the slot math, the order and the lane rule of
 * queue dispatch, without a database. The stored-row reads are exercised on
 * embedded Postgres in `__tests__/heartbeat-chat-lane.test.ts`.
 */

const COMPANY = "9af4bf50-a10d-4ad1-a84d-d6db0045fb03";
const OTHER_COMPANY = "0b6f3c1e-5d2a-4c8e-9f10-2a3b4c5d6e7f";
const PM = "1f0e9d8c-7b6a-4954-8372-615049382716";
const DESIGNER = "2a1b0c9d-8e7f-4a6b-9c5d-4e3f2a1b0c9d";
const OWNER = "local-board";

const ids = {
  chat: "3b2c1d0e-9f8a-4b7c-8d6e-5f4a3b2c1d0e",
  piece: "4c3d2e1f-0a9b-4c8d-9e7f-6a5b4c3d2e1f",
  build: "5d4e3f2a-1b0c-4d9e-8f7a-6b5c4d3e2f1a",
  foreign: "6e5f4a3b-2c1d-4e0f-9a8b-7c6d5e4f3a2b",
  userWake: "7f6a5b4c-3d2e-4f1a-8b9c-8d7e6f5a4b3c",
  systemWake: "8a7b6c5d-4e3f-4a2b-9c1d-9e8f7a6b5c4d",
  agentWake: "9b8c7d6e-5f4a-4b3c-8d2e-0f9a8b7c6d5e",
  foreignWake: "0c9d8e7f-6a5b-4c4d-9e3f-1a0b9c8d7e6f",
} as const;

const facts: LaneFacts = {
  wakes: new Map([
    [ids.userWake, { companyId: COMPANY, requestedByActorType: "user" }],
    [ids.systemWake, { companyId: COMPANY, requestedByActorType: "system" }],
    [ids.agentWake, { companyId: COMPANY, requestedByActorType: "agent" }],
    [ids.foreignWake, { companyId: OTHER_COMPANY, requestedByActorType: "user" }],
  ]),
  issues: new Map([
    [ids.chat, { companyId: COMPANY, conversationAgentId: PM, conversationUserId: OWNER, assigneeAgentId: PM }],
    [ids.piece, { companyId: COMPANY, conversationAgentId: null, conversationUserId: null, assigneeAgentId: DESIGNER }],
    [ids.build, { companyId: COMPANY, conversationAgentId: null, conversationUserId: null, assigneeAgentId: PM }],
    [ids.foreign, { companyId: OTHER_COMPANY, conversationAgentId: PM, conversationUserId: OWNER, assigneeAgentId: PM }],
  ]),
  pieces: new Map([[ids.piece, { companyId: COMPANY, kind: "design" }]]),
};

function run(fields: Partial<LaneRunRef>): LaneRunRef {
  return { id: "run", companyId: COMPANY, agentId: PM, issueId: null, contextSnapshot: null, wakeupRequestId: null, ...fields };
}

describe("laneCapacity", () => {
  it("gives the chat slots to chat-lane runs and the agent's limit to normal runs", () => {
    expect(laneCapacity({ maxConcurrentRuns: 3, chatSlots: 1, runningChat: 0, runningNormal: 3 })).toEqual({ chatFree: 1, normalFree: 0 });
    expect(laneCapacity({ maxConcurrentRuns: 3, chatSlots: 1, runningChat: 1, runningNormal: 1 })).toEqual({ chatFree: 0, normalFree: 2 });
    expect(laneCapacity({ maxConcurrentRuns: 2, chatSlots: 2, runningChat: 0, runningNormal: 0 })).toEqual({ chatFree: 2, normalFree: 2 });
  });

  it("counts chat-lane runs above the chat slots against the normal slots", () => {
    // Two chat turns with one chat slot: the second one took a normal slot.
    expect(laneCapacity({ maxConcurrentRuns: 3, chatSlots: 1, runningChat: 2, runningNormal: 1 })).toEqual({ chatFree: 0, normalFree: 1 });
    expect(laneCapacity({ maxConcurrentRuns: 2, chatSlots: 1, runningChat: 3, runningNormal: 0 })).toEqual({ chatFree: 0, normalFree: 0 });
    expect(laneCapacity({ maxConcurrentRuns: 1, chatSlots: 1, runningChat: 4, runningNormal: 1 })).toEqual({ chatFree: 0, normalFree: 0 });
  });

  it("gives today's capacity with no chat slots", () => {
    for (const [max, chat, normal] of [[1, 0, 0], [3, 1, 1], [3, 0, 2], [2, 2, 0], [2, 0, 3]] as const) {
      const capacity = laneCapacity({ maxConcurrentRuns: max, chatSlots: 0, runningChat: chat, runningNormal: normal });
      expect(capacity.chatFree).toBe(0);
      expect(capacity.normalFree).toBe(Math.max(0, max - chat - normal));
    }
  });

  it("never lets dispatch go above the limit plus the chat slots, also after the limit was lowered", () => {
    // Three normal runs going while the limit is now 1: the chat slot is not free either.
    expect(laneCapacity({ maxConcurrentRuns: 1, chatSlots: 1, runningChat: 0, runningNormal: 3 })).toEqual({ chatFree: 0, normalFree: 0 });
    expect(laneCapacity({ maxConcurrentRuns: 1, chatSlots: 2, runningChat: 0, runningNormal: 2 })).toEqual({ chatFree: 1, normalFree: 0 });
    for (let max = 1; max <= 3; max += 1) {
      for (let chatSlots = 0; chatSlots <= 2; chatSlots += 1) {
        for (let runningChat = 0; runningChat <= 4; runningChat += 1) {
          for (let runningNormal = 0; runningNormal <= 4; runningNormal += 1) {
            const { chatFree, normalFree } = laneCapacity({ maxConcurrentRuns: max, chatSlots, runningChat, runningNormal });
            const running = runningChat + runningNormal;
            expect(running + chatFree + normalFree).toBeLessThanOrEqual(Math.max(running, max + chatSlots));
          }
        }
      }
    }
  });

  it("reads broken numbers as zero", () => {
    expect(laneCapacity({ maxConcurrentRuns: Number.NaN, chatSlots: -2, runningChat: 0, runningNormal: 0 })).toEqual({ chatFree: 0, normalFree: 0 });
    expect(laneCapacity({ maxConcurrentRuns: 2.9, chatSlots: 1.5, runningChat: 0, runningNormal: 0 })).toEqual({ chatFree: 1, normalFree: 2 });
  });
});

describe("laneSlots", () => {
  it("lets a chat-lane run take a chat slot first, then a normal one, and a normal run only a normal one", () => {
    const slots = laneSlots({ chatFree: 1, normalFree: 1 });
    expect(slots.fits("normal")).toBe(true);
    expect(slots.take("chat")).toBe("chat");
    expect(slots.take("chat")).toBe("normal");
    expect(slots.left).toBe(0);
    expect(slots.fits("chat")).toBe(false);

    const chatOnly = laneSlots({ chatFree: 1, normalFree: 0 });
    expect(chatOnly.fits("normal")).toBe(false);
    expect(chatOnly.fits("chat")).toBe(true);
    expect(chatOnly.take("chat")).toBe("chat");
  });
});

describe("canStartAnyQueued", () => {
  const queued = [{ id: "normal-1" }, { id: "normal-2" }];
  const normalOnly = new Map<string, RunLane>([["normal-1", "normal"], ["normal-2", "normal"]]);
  const withChat = new Map<string, RunLane>([["normal-1", "normal"], ["chat-1", "chat"]]);

  it("stops a pass whose normal slots are taken when no chat-lane run waits, even with a chat slot free", () => {
    expect(canStartAnyQueued(laneSlots({ chatFree: 1, normalFree: 0 }), queued, normalOnly)).toBe(false);
    expect(canStartAnyQueued(laneSlots({ chatFree: 0, normalFree: 0 }), queued, normalOnly)).toBe(false);
  });

  it("lets the pass go on when a normal slot is free, or a chat slot and a chat-lane run waits", () => {
    expect(canStartAnyQueued(laneSlots({ chatFree: 0, normalFree: 1 }), queued, normalOnly)).toBe(true);
    expect(canStartAnyQueued(laneSlots({ chatFree: 1, normalFree: 0 }), [{ id: "normal-1" }, { id: "chat-1" }], withChat)).toBe(true);
    expect(canStartAnyQueued(laneSlots({ chatFree: 0, normalFree: 0 }), [{ id: "chat-1" }], withChat)).toBe(false);
    expect(canStartAnyQueued(laneSlots({ chatFree: 1, normalFree: 1 }), [], withChat)).toBe(false);
  });
});

describe("orderForLanes", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 27, 9, minute));
  const queued = [
    { id: "normal-high", createdAt: at(5) },
    { id: "chat-late", createdAt: at(9) },
    { id: "normal-low", createdAt: at(1) },
    { id: "chat-early", createdAt: at(3) },
    { id: "chat-tie", createdAt: at(3) },
  ];
  const lanes = new Map<string, RunLane>([
    ["chat-late", "chat"],
    ["chat-early", "chat"],
    ["chat-tie", "chat"],
    ["normal-high", "normal"],
  ]);

  it("puts chat-lane runs first, oldest first, and keeps the given order for the rest", () => {
    expect(orderForLanes(queued, lanes).map((entry) => entry.id)).toEqual([
      "chat-early",
      "chat-tie",
      "chat-late",
      "normal-high",
      "normal-low",
    ]);
  });

  it("is stable and changes nothing without chat-lane runs", () => {
    expect(orderForLanes(queued, new Map()).map((entry) => entry.id)).toEqual(queued.map((entry) => entry.id));
    expect(orderForLanes(orderForLanes(queued, lanes), lanes)).toEqual(orderForLanes(queued, lanes));
  });
});

describe("the lane rule", () => {
  it("puts a person's message in the agent's own chat in the lane", () => {
    expect(laneForRun(run({ issueId: ids.chat, wakeupRequestId: ids.userWake }), facts)).toBe("chat");
    // The task id may come from the context snapshot when the run row has none.
    expect(laneForRun(run({ contextSnapshot: { issueId: ids.chat }, wakeupRequestId: ids.userWake }), facts)).toBe("chat");
  });

  it("keeps the chat's system and agent wakes normal", () => {
    expect(laneForRun(run({ issueId: ids.chat, wakeupRequestId: ids.systemWake }), facts)).toBe("normal");
    expect(laneForRun(run({ issueId: ids.chat, wakeupRequestId: ids.agentWake }), facts)).toBe("normal");
    expect(laneForRun(run({ issueId: ids.chat, wakeupRequestId: null }), facts)).toBe("normal");
    // Another agent's run on this chat is not that agent's chat.
    expect(laneForRun(run({ agentId: DESIGNER, issueId: ids.chat, wakeupRequestId: ids.userWake }), facts)).toBe("normal");
  });

  it("puts a person's comment on a piece the agent holds in the lane, never an agent's comment", () => {
    expect(laneForRun(run({ agentId: DESIGNER, issueId: ids.piece, wakeupRequestId: ids.userWake }), facts)).toBe("chat");
    expect(laneForRun(run({ agentId: DESIGNER, issueId: ids.piece, wakeupRequestId: ids.agentWake }), facts)).toBe("normal");
  });

  it("keeps a piece held by another agent and a build task normal", () => {
    expect(laneForRun(run({ agentId: PM, issueId: ids.piece, wakeupRequestId: ids.userWake }), facts)).toBe("normal");
    expect(laneForRun(run({ issueId: ids.build, wakeupRequestId: ids.userWake }), facts)).toBe("normal");
  });

  it("keeps runs without a readable task of their own company normal", () => {
    expect(laneForRun(run({ wakeupRequestId: ids.userWake }), facts)).toBe("normal");
    expect(laneForRun(run({ contextSnapshot: { issueId: "not-a-uuid" }, wakeupRequestId: ids.userWake }), facts)).toBe("normal");
    expect(laneForRun(run({ issueId: "5d4e3f2a-0000-4d9e-8f7a-6b5c4d3e2f1a", wakeupRequestId: ids.userWake }), facts)).toBe("normal");
    // A chat of another company, or a wake row of another company, never counts.
    expect(laneForRun(run({ issueId: ids.foreign, wakeupRequestId: ids.userWake }), facts)).toBe("normal");
    expect(laneForRun(run({ issueId: ids.chat, wakeupRequestId: ids.foreignWake }), facts)).toBe("normal");
  });

  it("reads the task from the run, else from a UUID in the context snapshot", () => {
    expect(laneTaskId({ issueId: ids.chat, contextSnapshot: { issueId: ids.piece } })).toBe(ids.chat);
    expect(laneTaskId({ issueId: null, contextSnapshot: { issueId: ids.piece } })).toBe(ids.piece);
    expect(laneTaskId({ issueId: null, contextSnapshot: { issueId: "VPN-12" } })).toBeNull();
    expect(laneTaskId({ issueId: null, contextSnapshot: ["not", "an", "object"] })).toBeNull();
    expect(laneTaskId({ issueId: null, contextSnapshot: null })).toBeNull();
  });

  it("counts running runs per lane", () => {
    const lanes = new Map<string, RunLane>([["a", "chat"], ["b", "normal"]]);
    expect(countRunningLanes([{ id: "a" }, { id: "b" }, { id: "c" }], lanes)).toEqual({ runningChat: 1, runningNormal: 2 });
  });
});

describe("readRunLanePolicy", () => {
  it("keeps the lanes off without a resolver, on an error and when the policy says off", async () => {
    expect(await readRunLanePolicy(undefined, {})).toBe(RUN_LANES_DISABLED);
    expect(await readRunLanePolicy(async () => { throw new Error("down"); }, {})).toBe(RUN_LANES_DISABLED);
    expect(await readRunLanePolicy(async () => ({ enabled: false, chatSlots: 2 }), {})).toBe(RUN_LANES_DISABLED);
  });

  it("reads a broken slot count as zero", async () => {
    expect(await readRunLanePolicy(async () => ({ enabled: true, chatSlots: 1 }), {})).toEqual({ enabled: true, chatSlots: 1 });
    expect(await readRunLanePolicy(async () => ({ enabled: true, chatSlots: Number.NaN }), {})).toEqual({ enabled: true, chatSlots: 0 });
    expect(await readRunLanePolicy(async () => ({ enabled: true, chatSlots: -1 }), {})).toEqual({ enabled: true, chatSlots: 0 });
  });

  it("names the run-log note plainly and without ids", () => {
    expect(CHAT_LANE_RUN_EVENT).toEqual({
      eventType: "lifecycle",
      stream: "system",
      level: "info",
      message: "Started in the chat lane: a person is waiting for this turn.",
    });
  });
});
