# Rooms and the Decision Center — agent access

Product map: [Rooms and the Decision Center](../feature-map/departments.md).

Feature ID: `departments`.

Review date: 2026-11-28 (Kararlarım added; room setup 2026-11-27). Source: the uncommitted working tree of the fork branch
`feat/departments-roadmap` (base `285ea240b3`).

This is a source-reviewed baseline of representative operations and known gaps.
No live agent execution is claimed. Every operation below is in the OpenAPI
document, so native `search_api` finds it and `call_api` can reach it under the
route's own checks. Follow the [map contract](../README.md) for format,
permission checks, evidence and maintenance.

Sandbox, SSH-runner and Mac Fleet runs reach the rooms, waits and decision-outcome reads that
the skill's references document for agents through the
[callback bridge allowlist](../../packages/adapter-utils/src/sandbox-callback-bridge.ts) (its
Fork block, 2026-12-01; [route suite](../../packages/adapter-utils/src/sandbox-callback-fork-routes.test.ts));
room setup, the Decision Center and Kararlarım stay off it.

Routes of `server/src/routes/departments.ts` that belong to other features are mapped in their
own companions: releases and campaigns in [roadmap](roadmap.md) (the `PUT /api/issues/{id}/roadmap-item`
boundary is under `roadmap/task-links`; route-level evidence: the
[link access suite](../../server/src/__tests__/departments-roadmap-item-access.test.ts)), creative
pieces in [creative](creative.md). The B6 "only in the Decision Center" rule changes only which page
shows answer buttons; it changes no API access.

## `rooms`

Capability ID: `departments/rooms`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/departments`.
- `GET /api/departments/{id}/open-work`.
- `GET /api/departments/{id}/flow-waits`, `GET /api/companies/{companyId}/flow-waits`.
- `GET /api/organization-presets`.
- `POST /api/companies/{companyId}/departments/setup`.
- `GET /api/companies/{companyId}/departments/setup-preview`, `GET /api/companies/{companyId}/departments/settings`.
- `POST /api/companies/{companyId}/departments`, `PATCH /api/departments/{id}`, `GET /api/departments/{id}/archive-blockers`,
  `POST /api/departments/{id}/archive`.
- `PUT /api/departments/{id}/members`, `PUT /api/departments/{id}/agents`, `PUT /api/departments/{id}/projects`,
  `PUT /api/departments/{id}/categories`, `PUT /api/companies/{companyId}/departments/order`.
- `PUT /api/companies/{companyId}/decision-category-routes`.

Agent access: `partial` — agents read rooms and presets, and agents with company-wide read access
read a room's open work and the rooms' waiting work, through REST or native `call_api`; creating,
setting up and changing rooms, the preset preview and the settings read (who decides what) are
board-only (agents get 403; writes and the archive-blockers read need company owners and admins).

Policy: company boundary; a malformed or unknown id, or another company's row, answers 404
`not_found` before any lookup. Writes need a board user who owns or administers the company
(instance admins and the local board too). Open work and waits name tasks across the room, so a key
scoped to one task or test gets 403 `scoped_key_denied` and a caller outside `company_scope:read`
(a low-trust agent) 403 `task_list_access_denied` (waits: `flow_waits_access_denied`)
([read boundary](../../server/src/routes/departments-read-boundary.ts)). A room's `stats.openTasks`,
its open work and its waits read the same tasks ([room scope](../../server/src/services/departments/room-scope.ts):
its products, its agents, its open releases and campaigns); tasks the caller may not read are
neither listed nor counted. The waits list unassigned `backlog`/`todo` tasks and the lead agent's
build tasks unmoved for more than 24 hours, timed from the activity log (`sinceBasis`).
Room setup: an agent works in one room and a room's lead works in it (the lead is added to its
agents; an agent that leads another active room is refused with 409 `agent_leads_other_room`); each
decision category belongs to one active room (a category set on a room leaves its old room); people
must be active company members (422 `member_not_active`), and a viewer may be a member but not a
decider (422 `decider_cannot_decide`); deciders who left the company or are viewers do not count when
a decision is routed (the owners decide for a room left without one), and the settings read flags
them (`skippedDeciders`, `skippedRoomPeople`; company roles in `memberRoles` only for owners and
admins); agents and products of the company (422
`agent_not_in_company`, `project_not_in_company`); the order names every active room once (409
`room_order_stale`, 422 `room_order_invalid`); archiving needs an empty room (409
`department_not_empty` with `blockers`) unless `force`, which leaves its categories without a room.
Every change writes a `department.*` activity entry; a request that changes nothing writes none.

Evidence: `source-only` — [routes](../../server/src/routes/departments.ts),
[service](../../server/src/services/departments/departments.ts),
[room setup](../../server/src/services/departments/room-setup.ts),
[waits](../../server/src/services/departments/flow-waits.ts), the
[rooms and creative suite](../../server/src/__tests__/departments-rooms-creative.test.ts), the
[room setup suite](../../server/src/__tests__/departments-room-setup.test.ts) and the
[waits suite](../../server/src/__tests__/departments-flow-waits.test.ts), which also checks the
counts agree and the low-trust and scoped-key refusals.

Verification: `not-run` — with a standard agent key, read the room list, a room's open work and its
waits; with a low-trust agent and a skill-test key, assert 403 on open work and waits; assert 403 on
`POST /api/companies/{companyId}/departments/setup`, `GET /api/companies/{companyId}/departments/settings`
and `PUT /api/departments/{id}/categories`, and 404 for another company's room id.

Gaps: an agent cannot ask to change its room through the API; a person does it (Settings › Rooms and
decisions). The answer and escalation times are fixed for every room, not stored per room.

## `decision-routing`

Capability ID: `departments/decision-routing`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/issues/{id}/interactions` with `decisionCategory`, `decisionCard` or `decisionUrgency` (`decisionDepartmentKey` is accepted and ignored: the category's room decides, else the owners).
- `POST /api/companies/{companyId}/approvals` (a `request_board_approval` with the same fields).

Agent access: `available` — agent REST and native `call_api`; the fork fields are part of the
upstream question and approval routes.

Policy: in a company with rooms, a question an agent asks people (and an agent's board approval
request) must carry a category and a short card, or it fails with 422 `decision_card_invalid` and
every fix in `details.problems`; design and creative cards must list the task's picture or video.
The question goes to the named room, else the category's room, the agent's room or the product's
room; without deciders the company owners decide. Routed questions become `human_only`.

Evidence: `source-only` — [routing service](../../server/src/services/departments/decision-routing.ts),
[card rules](../../packages/shared/src/departments.ts), the
[routing suite](../../server/src/__tests__/departments-decision-routing.test.ts) and the agent
skill's [board questions in a company with rooms](../../skills/paperclip/references/api-reference.md#board-questions-in-a-company-with-rooms).

Verification: `not-run` — as an agent, create a question without a card (expect 422 with the
problem list), then with a valid card; confirm the route names the expected room and deciders.

Gaps: none known; the Paperclip skill documents the card fields, limits, the 422 and the outcomes route.

## `decision-center`

Capability ID: `departments/decision-center`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/decision-center` (`view=mine|all`, with `issueId` for one task's questions; `view=history&days=` for the decisions the viewer gave).
- `GET /api/companies/{companyId}/decision-center/items/{subjectKind}/{subjectId}` (one decision with its context).
- `POST /api/issues/{id}/interactions/{interactionId}/accept`, `/reject` (with `decisionChangesRequested`), `/respond`.
- `POST /api/issues/{id}/interactions/{interactionId}/cancel`, `/skip` and `/withdraw` (closing a routed question without an answer).
- `GET /api/issues/{id}/decision-outcomes`.

Agent access: `restricted` — the Decision Center and answering a routed decision are for people:
the list and its history view are board-only (a signed-in user; agents get 403) and an agent
answering a routed question gets 403 `decision_requires_person`. Agents read how their task's decisions ended through
`GET /api/issues/{id}/decision-outcomes` (REST or native `call_api`). The detail of one decision is
read-only and open to agents with company-wide read access, as a release's detail is: it names the
task, its release, the room's rules and its people's comments; its `delegationHint` is never set for
an agent (no signed-in person), and the suggested rule is written only by a person through
`POST /api/departments/{id}/standing-rules`.

Policy: a routed decision is answered by its deciders or a company owner (403
`decision_department_mismatch` for other members). The same rule closes one without an
answer (UI tour B6): `cancel`, `skip` and a person's `withdraw` of a question routed to a room
answer 403 `decision_department_mismatch` to a member who does not decide it; its deciders and
active owners may; the person who asked may still withdraw it; the local board skips the check;
only a route of the same task and company is read. Agents keep Paperclip's rules (refused by
`cancel` and `skip`, the creator or current assignee may `withdraw`). The outcome (`approved`, `rejected`,
`changes_requested`, `answered`, `expired`, `cancelled`) is recorded on the route. The list
leaves out questions on tasks the caller may not read (`issueReadSqlCondition`) and approvals
they may not read (`approvalReadSqlCondition`, as the approval routes judge them), and counts only
what it lists; each item's `viewerCanAnswer` follows the answer routes from the request's actor
(a release's detail does the same). The history view (`days` 1–90, default 30, else 400
`invalid_query`) is read-only and lists only the caller's own answers (questions they resolved,
approvals they decided, and their decisions on approvals resubmitted or decided again since,
read from the approval routes' own activity entries by approval id) under the same two
predicates. No payload or run output is in it; card questions, notes and wait notes are returned
as written (not run-secret redacted, unlike the detail page), with task titles, statuses and
names. Decision
outcomes require read access to the task. The detail keeps the company-wide read boundary of
[the read boundary](../../server/src/routes/departments-read-boundary.ts): a key scoped to one task
or test gets 403 `scoped_key_denied` and a low-trust agent 403 `task_list_access_denied`; a question
on a task the caller may not read (`issueReadSqlCondition`), an approval the caller may not read, a
subject of another company or a malformed path answers 404 `not_found`. The task's run secrets are redacted from the whole detail. Its parent task and similar
decisions follow the same predicates; comments are human comments only, redacted like the task's
comment list, and payloads stay out except in the open item as the Decision Center returns it.

Evidence: `source-only` — [routes](../../server/src/routes/departments.ts), the
[outcome service](../../server/src/services/departments/decision-outcome.ts), the
[outcome suite](../../server/src/__tests__/departments-decision-outcome.test.ts), the
[detail service](../../server/src/services/departments/decision-detail.ts) and the
[detail suite](../../server/src/__tests__/departments-decision-detail.test.ts) (route-level: standard
agent 200 without a suggestion, low-trust agent and scoped keys 403, private task 404), the
[answer suite](../../server/src/__tests__/departments-decision-center-answer.test.ts) (approvals linked
to a private task left out), the [history suite](../../server/src/__tests__/departments-decision-history.test.ts)
(agent 403, another company's member 403, private tasks and approvals left out, a request for
changes still listed after the agent's resubmit) and the
[cancel, skip and withdraw suite](../../server/src/__tests__/departments-decision-cancel.test.ts)
(a member who does not decide 403, deciders, owners and the local board allowed, the person or
agent who asked may withdraw, another task's route not read), with the
[close guard](../../server/src/services/departments/decision-close-guard.ts).

Verification: `not-run` — answer a routed card with "change it" as its decider, then as the
agent read `changes_requested` from the outcomes route; assert the agent's own answer attempt is
refused, and that `GET /api/companies/{companyId}/decision-center?view=history` answers 403 to the agent.

Gaps: none for the people-only boundary, which is intended.

## `my-decisions`

Capability ID: `departments/my-decisions`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/me/decisions/counts` (every company's waiting count, urgent count and oldest).
- `GET /api/me/decisions` (the whole list; `for=<userId>` for another member's list, owners only).
- Answers keep the Decision Center's routes (see [`decision-center`](#decision-center)).

Agent access: `restricted` — Kararlarım is for people: both routes are board-only (a signed-in
user; agents and board actors without a user get 403). Agents keep reading how their decisions
ended through `GET /api/issues/{id}/decision-outcomes`.

Policy: a read across companies only (AGENTS.md §5.1, explicit exception). The companies are the
caller's active memberships (archived companies left out; the local board reads every live company);
nothing outside them is read, and nothing is written. Each company is read by its own Decision Center
rule with the caller's task (`issueReadSqlCondition`) and approval (`approvalReadSqlCondition`)
privacy, so the count equals each company's "for me" count; each item's `viewerCanAnswer` follows the
answer routes of the item's company, and an answer goes through those routes (recorded and logged in
that company). `waitingTaskCount` counts only open tasks the caller may read. `for` is for owners
only (403 `my_decisions_owner_only` for a caller who owns no company), covers only the companies the
caller owns where that member is active (404 `not_found` when there is none, 400 `invalid_query` for a
malformed id), is read-only (`viewerCanAnswer` false) and leaves out what either of them may not read;
`people` (owners only) counts other members the same way.

Evidence: `source-only` — [routes](../../server/src/routes/my-decisions.ts), the
[service](../../server/src/services/departments/my-decisions.ts) and the
[Kararlarım suite](../../server/src/__tests__/departments-my-decisions.test.ts) (counts equal to each
company's center, archived and non-member companies left out, private task left out, read-only
member, owner-only `for` with 403/404/400, agents 403, the local board).

Verification: `not-run` — with a standard agent key, call `GET /api/me/decisions/counts` and
`GET /api/me/decisions` and assert 403; as a person in two companies, compare each company's `mine`
with that company's `GET /api/companies/{companyId}/decision-center?view=mine` count.

Gaps: none for the people-only boundary, which is intended; a reminder to another person
("Hatırlat") is not built (no notification system yet).

## `standing-rules`

Capability ID: `departments/standing-rules`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/departments/{id}/standing-rules`.
- `PATCH /api/department-standing-rules/{id}`.
- `GET /api/companies/{companyId}/departments` (rules in each room).

Agent access: `partial` — every run of an agent receives the active rules of the rooms it works in
or leads in its run brief (the task brief; the native runner's connection instructions), with no
call needed, and agents read them in the room list; writing, switching off and switching on rules
is board-only (the room's deciders, company owners and admins).

Policy: agents never receive `archivedStandingRules`, and switched-off rules are not sent; the run
brief groups rules by room, newest last, at most 30 rules and about 4000 characters (a cut names how
many are left out and points to the room list); switching a rule off twice keeps the first time;
the activity entry records `switchedOn`.

Evidence: `source-only` — [routes](../../server/src/routes/departments.ts),
[room rules brief](../../server/src/services/departments/room-rules-brief.ts), the
[room rules brief suite](../../server/src/__tests__/room-rules-brief.test.ts) and the
[rooms and creative suite](../../server/src/__tests__/departments-rooms-creative.test.ts).

Verification: `not-run` — as an agent, read the room list and assert only active rules appear;
compare a run's brief with `GET /api/agents/{agentId}/integrations/brief`; assert 403 on
`PATCH /api/department-standing-rules/{id}`.

Gaps: an agent cannot propose a rule through the API; a person writes it.
