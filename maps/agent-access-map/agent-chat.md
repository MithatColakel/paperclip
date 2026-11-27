# Agent conversations and project handoff — agent access

Product map: [Agent conversations and project handoff](../feature-map/agent-chat.md).

Feature ID: `agent-chat`.

Review date: 2026-10-12. Source commit: `f981fa3cc10cb8663a87dec60345fbff46d54d0a`.

This is a source-reviewed baseline of representative operations and known gaps.
Each capability needs operation-level review before its entire scope can be
qualified. No live agent execution is claimed. Follow the [map contract](../README.md)
for format, permission checks, evidence and maintenance.

## `discovery`

Capability ID: `agent-chat/discovery`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/chats`.
- `GET /api/companies/{companyId}/chats/{agentRef}`.

Agent access: `restricted` — Board-user REST; the responding agent gets its assigned
conversation context.

Policy: Conversation discovery/creation requires a board user and the Agent Chat gate;
task access follows task visibility.

Evidence: `source-only` — [implementation](../../server/src/routes/issues.ts#L18077) at
the reviewed commit above.

Verification: `not-run` — assert the documented agent denial with an owned test fixture;
verify any listed agent request/result path separately. A delegated operation needs its
own policy and access review.

Gaps: Agents cannot enumerate or create another person's standing chats. Detail route is
missing from the generated API catalog. Fork (rooms): the Building, room and agent-page
entry points are board UI over the same routes; they show only for the owner, admins
and room deciders, which the UI decides from `GET /api/cli-auth/me` and the rooms list.
The routes themselves keep their own rule (any board user with company access and the
Agent Chat flag).

## `history`

Capability ID: `agent-chat/history`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/issues/{id}/comments`.
- `POST /api/issues/{id}/comments`.

Agent access: `partial` — Assigned conversation task tools / REST for eligible task
history and replies.

Policy: Conversation discovery/creation requires a board user and the Agent Chat gate;
task access follows task visibility.

Evidence: `source-only` — [implementation](../../server/src/routes/issues.ts#L18077) at
the reviewed commit above.

Verification: `not-run` — exercise a listed permitted operation with actual agent
credentials/run context; inspect its result and applicable persistence/attribution.
Assert the relevant denied actor, owner, company or mode from Policy. Review the
remaining operations before qualifying the whole capability.

Gaps: Agent responses are supported; creating the person's chat and impersonating their
messages are different actions. Fork (chat lane, plan §7.13): in a company with rooms a
person's message (a wake whose `requested_by_actor_type` is `user` on the agent's own
chat, from any person, management or not) starts the agent's turn ahead of its normal
queue (on a chat slot for a coordinator, an agent with role `pm` or a room's lead; on a
normal slot for any other agent unless an operator gives it one), through the same
`claimQueuedRun` gates; the agent's own wakes, system wakes and finished-task deliveries
stay in the normal queue. Only a coordinator's chat rules let it open and assign tasks
from a chat; other agents answer and point to the coordinator. Source: `server/src/services/heartbeat/run-lanes.ts`; assembled
journeys in `server/src/__tests__/heartbeat-chat-lane.test.ts` (embedded Postgres, a
stand-in adapter; no live model run).

## `handoff`

Capability ID: `agent-chat/handoff`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/companies/{companyId}/projects`.
- `POST /api/companies/{companyId}/issues`.

Agent access: `available` — Native list_projects/create_project/create_task; project MCP
tools; REST.

Policy: Conversation discovery/creation requires a board user and the Agent Chat gate;
task access follows task visibility.

Evidence: `source-only` — [implementation](../../server/src/routes/issues.ts#L18077) at
the reviewed commit above.

Verification: `not-run` — exercise a listed permitted operation with actual agent
credentials/run context; inspect its result and applicable persistence/attribution.
Assert the relevant denied actor, owner, company or mode from Policy. Review the
remaining operations before qualifying the whole capability.

Gaps: Agent handoff is implemented; execution readiness, assignment permission, and
repository access still apply. Fork (rooms): a coordinator's chat turn (role `pm`, or a
room's lead) ends with `## Sohbet kuralları` (`server/src/services/departments/chat-brief.ts`):
open a clearly
requested task with `POST /api/companies/{companyId}/issues` (builder as assignee, no
`parentId`, an `executionPolicy` with the coordinator's approval stage and an optional
review stage) and link it with `PUT /api/issues/{issueId}/roadmap-item`, or start a design
change with `POST /api/design-screens/{screenId}/comments`; see
`skills/paperclip/references/agent-chat.md`. Any other agent's chat turn gets the member
version: answer from data, open or assign nothing, name the coordinator. Whether a model
follows the brief is not verified.

## `conference-room`

Capability ID: `agent-chat/conference-room`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/board/chat/stream`.

Agent access: `partial` — Existing SSE client in local_trusted mode with the
experimental gate.

Policy: Conversation discovery/creation requires a board user and the Agent Chat gate;
task access follows task visibility.

Evidence: `source-only` — [implementation](../../server/src/routes/issues.ts#L18077) at
the reviewed commit above.

Verification: `not-run` — exercise a listed permitted operation with actual agent
credentials/run context; inspect its result and applicable persistence/attribution.
Assert the relevant denied actor, owner, company or mode from Policy. Review the
remaining operations before qualifying the whole capability.

Gaps: Not callable through generic REST tooling: protocol and deployment constraints
apply. This route is not guarded by assertBoard, so its intended agent policy needs
clarification.
