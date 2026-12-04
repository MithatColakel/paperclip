# Talepler (the request board) — agent access

Product map: [Talepler](../feature-map/requests.md).

Feature ID: `requests`.

Review date: 2026-12-04. Source: the uncommitted working tree of the fork branch `feat/talepler` (base `ec943e874d`).

This is a source-reviewed baseline of representative operations and known gaps.
No live agent execution is claimed. Every operation below is in the OpenAPI
document. Follow the [map contract](../README.md) for format, permission checks,
evidence and maintenance. The assistant and the planner do their work with the
ordinary task operations (comments, questions, the `brief` document, children,
assignment and status), which their run text names; the board routes are for people.

## `board`

Capability ID: `requests/board`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/request-board`, `PUT /api/companies/{companyId}/request-board`.
- `GET /api/companies/{companyId}/requests`, `GET /api/companies/{companyId}/requests/archive`, `GET /api/companies/{companyId}/requests/counts`.
- `POST /api/companies/{companyId}/requests`.

Agent access: `partial` — the company's agents read the settings, the board and the counts with their task privacy; entering a request and changing the settings are board-only (agents get 403).

Policy: company boundary (another company 403 on the company routes); the settings need a company owner or admin (instance admins and the local board too) and agents of the company that are not terminated (422 `invalid_agent`); entering needs a signed-in member who may write and a set-up board (409 `request_board_not_set_up`). Writes log `request_board.updated` and `request.created`.

Evidence: `source-only` — [routes](../../server/src/routes/requests.ts), [service](../../server/src/services/requests/requests.ts); route-level: [request board suite](../../server/src/__tests__/requests-board.test.ts).

Verification: `not-run` — with a standard agent key, read the board and the counts; assert 403 on `POST /api/companies/{companyId}/requests` and `PUT /api/companies/{companyId}/request-board`; assert 403 on another company's board.

Gaps: agents cannot enter requests (a person does; an agent's follow-up goes to the project manager as before).

## `request`

Capability ID: `requests/request`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/requests/{id}`, `PATCH /api/requests/{id}`.
- `POST /api/requests/{id}/accept`, `POST /api/requests/{id}/reopen`, `POST /api/requests/{id}/cancel`.

Agent access: `partial` — agents of the company read a request; the actions are board-only.

Policy: a malformed id, a task that is not a request, another company's request or one the caller may not read answers 404 `not_found`; the actions need the person who entered it or a company owner or admin (403 `request_not_yours`); accept only in Kontrol (409 `request_not_in_review`), reopen only when finished or closed (409 `request_not_finished`), edit and cancel only while open (409 `request_closed`). Each logs `request.*`.

Evidence: `source-only` — [routes](../../server/src/routes/requests.ts); route-level: [request board suite](../../server/src/__tests__/requests-board.test.ts).

Verification: `not-run` — with a standard agent key, read one request; assert 403 on accept, reopen and cancel; assert 404 for another company's request id.

Gaps: none known.

## `flow`

Capability ID: `requests/flow`.

Review: `baseline`.

API: `present` — the ordinary task operations: `POST /api/issues/{id}/interactions`, `PUT /api/issues/{id}/documents/{key}`, `POST /api/issues/{id}/children`, `PATCH /api/issues/{id}`.

Agent access: `available` — the board's intake agent and planner act on the request task they hold; their run on a request reads "Bu görev bir talep" with their part of the flow.

Policy: a question on the request itself is routed to the person who entered it (`decision.routed` source `request_requester`) and needs no category or card; questions on its tasks follow the room rule. Only the planner opens the request's tasks (role text; the server does not refuse another agent). A person's wake on a request the agent holds runs in the chat lane.

Evidence: `source-only` — [decision routing](../../server/src/services/departments/decision-routing.ts), [run lanes](../../server/src/services/heartbeat/run-lanes.ts), [run text](../../server/src/services/requests/request-context.ts); route-level: [request board suite](../../server/src/__tests__/requests-board.test.ts).

Verification: `not-run` — as the intake agent, post an `ask_user_questions` card on a request without `decisionCategory` (201, routed to the writer); as another agent, read the run text of a request it does not hold (empty).

Gaps: the server does not refuse task creation under a request by an agent other than the planner; the role texts keep that rule.
