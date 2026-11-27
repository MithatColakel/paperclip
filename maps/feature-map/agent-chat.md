---
navigation: {"section":"Tasks and conversations","sectionOrder":20,"order":40}
---

# Agent conversations and project handoff

A person can hold a persistent conversation with an agent, return to its history, and hand useful work into a project or task. The gated conference-room chat is a separate conversation surface.

Feature ID: `agent-chat`.

Implementation: [agent chat](../../ui/src/pages/AgentChat.tsx), [chat landing](../../ui/src/pages/AgentChats.tsx), [conference room](../../ui/src/pages/BoardChat.tsx). Fork (chat lane, rooms): [entry points](../../ui/src/components/departments/chat/chat-entry.ts), [dispatch lanes](../../server/src/services/heartbeat/run-lanes.ts), [lane policy](../../server/src/services/departments/chat-lane.ts), [chat rules brief](../../server/src/services/departments/chat-brief.ts); operator guide: [direct chat and the chat lane](../../doc/departments.md#direct-chat-and-the-chat-lane).

Agent access: [companion](../agent-access-map/agent-chat.md).

## Sub-features

- `discovery`: `agent-chat/discovery` — find an agent and reopen an accessible recent conversation; in a company with rooms the owner, admins and room deciders also start one from Building's "ask the coordinator" card, a room's header and agent rows, or the agent page.
- `history`: `agent-chat/history` — send messages, inspect replies/files, and return to the same conversation; in a company with rooms a person's message starts the agent's turn at once on its chat lane instead of waiting behind its normal work.
- `handoff`: `agent-chat/handoff` — create or identify a project/task from chat and follow the resulting work; in a company with rooms the chat turn's brief (`## Sohbet kuralları`) tells a coordinator (role `pm` or a room's lead) to open a clearly requested task in the same turn for the agent who builds it, or to start a design change in the screen's chat; every other agent answers, opens nothing and names the coordinator.
- `conference-room`: `agent-chat/conference-room` — use the separately gated board chat without assuming parity with agent chat.

## How to get to it (user POV)

### `agent-conversation`

Open `/chats`, choose an agent, or use `/chats/:agentRef` and its conversation sidebar.

### `project-handoff`

Ask for project work in Agent Chat and follow its created project/task links.

### `rooms-entry-points`

In a company with rooms and Agent Chat on, as the owner, an admin or a room decider: **Building** › "Proje yöneticisine sor" (right rail; top of the page when it is one column), a room page's header "<lead> ile sohbet", the room's **Agents** tab (chat icon on each row), or the agent page's **Sohbet** button.

### `conference-room`

Open `/board-chat` only when its conference-room gate is enabled.

## Driving it with Playwright and the Paperclip CLI

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Enable the applicable chat feature, use a configured test agent, and distinguish model replies from a mocked conversation fixture.

### `agent-conversation`

Automated: [chat landing](../../ui/src/pages/AgentChats.test.tsx) checks recent-chat routing; [conversation service](../../server/src/__tests__/agent-conversations.test.ts) covers persisted conversation behavior.

Automated: [thread and composer](../../ui/src/components/TaskChatThread.test.tsx)
keeps an in-flight attachment through first-chat creation on desktop and mobile,
while initial history for an existing conversation stays deferred. The
[first-upload browser journey](../../tests/e2e/agent-chat-projects.spec.ts)
checks the visible file chip, server attachment, no premature agent run, and
attachment count after send and reload. That journey uses a simulated agent.

Manual: In a conversation with no messages, attach a file before the first
send. Confirm the same file stays in the composer after the chat is created.
Send it once, reload, and confirm the file and message remain.

Manual: Start a conversation, send a recognizable request, and inspect its reply.
Navigate away and reopen the same history. Use `/new` for a fresh session within
the same standing conversation. Test an unavailable historical agent and an
inaccessible saved conversation; verify no cross-user or cross-company history appears.

### `project-handoff`

Automated: [chat project tools](../../server/src/__tests__/chat-project-tools.test.ts) checks tool contracts; live model choice and UI handoff require a manual run.

Manual: Ask the configured agent to create bounded project work, inspect the proposed/created target, and open the resulting task. Verify the request context and intended project survived and the task produces a useful output.

### `rooms-entry-points`

Automated: [assembled chat lane](../../server/src/__tests__/heartbeat-chat-lane.test.ts) drives real chats through the chat and comment routes on embedded Postgres (the turn starts at once beside queued normal work, two people's chats, no lane without rooms or for a single-turn provider, no extra slot by default for an agent that is not a coordinator, overrides 0 and 2, the daily cap, a paused agent and a budget block, the run event, at most the limit plus the chat slots); [lane rule and slot math](../../server/src/services/heartbeat/run-lanes.test.ts); [lane policy, coordinators and the two chat rules briefs](../../server/src/__tests__/departments-chat-lane.test.ts); [entry rules](../../ui/src/components/departments/chat/chat-entry.test.ts), [chat button](../../ui/src/components/departments/chat/ChatWithAgentButton.test.tsx), [ask card](../../ui/src/components/departments/chat/AskCoordinatorCard.test.tsx), [room agent rows](../../ui/src/components/departments/rooms/RoomAgentsTable.test.tsx), [Building](../../ui/src/pages/departments/building/Building.test.tsx) and [room page](../../ui/src/pages/departments/building/RoomPage.test.tsx).

Manual: In a company with rooms, ask the coordinator from Building and land in the chat. With the agent busy at its run limit, confirm the turn starts at once (its run log has "Started in the chat lane…"), the normal queue keeps its order, and a second person's chat waits for the chat slot. Ask the coordinator to open a task and confirm it is assigned to the builder, carries the coordinator's approval stage and is linked in the reply; ask an agent that is not a coordinator for work and confirm it opens nothing and names the coordinator. As a member who does not decide, confirm none of the entry points shows. With Agent Chat off, confirm the owner sees the "Agent Chat is off" note on Building and nobody sees an entry point.

### `conference-room`

Automated: [board chat gate](../../server/src/__tests__/board-chat-route-feature-flag.test.ts) proves route gating, not a live conversation.

Preconditions for this entry point: `local_trusted` mode and an installed,
authenticated `claude` CLI, in addition to the Conference Room flag. These are
separate from Agent Chat's configured-agent prerequisites.

Manual: Check disabled access first, enable in the disposable instance, then send and reload a conversation. Inspect the actual responding agent and persisted history; report this result separately from Agent Chat.

## Gotchas

- Idle chat is not failed execution.
- The chat lane exists only in a company with rooms; elsewhere a chat turn waits in the agent's queue as before. On a local instance with heartbeats suppressed the turn stays queued; that is not a lane fault.
- See [steering](./steering.md) for in-flight messages and [questions](./questions-and-approvals.md) for interactions.
- An API tool test does not prove that every harness will choose the same handoff tool.

### Storybook verification

#### `conference-room`

Capability ID: `agent-chat/conference-room`.

Scope: ui
Storybook: Conference-room flag disabled, empty/history/reply, busy and explicit failure states.
Production: Exercise separate BoardChat route gate, local-trusted deployment and authenticated Claude CLI; send/reload real conversation with responding agent attribution.
Sources: Source: [BoardChat.tsx](../../ui/src/pages/BoardChat.tsx), [board-chat.ts](../../server/src/routes/board-chat.ts). Tests: [BoardChat.test.tsx](../../ui/src/pages/BoardChat.test.tsx), [board-chat-route-feature-flag.test.ts](../../server/src/__tests__/board-chat-route-feature-flag.test.ts)
