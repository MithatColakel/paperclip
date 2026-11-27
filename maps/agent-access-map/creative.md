# Creative pipeline and design proposals — agent access

Product map: [Creative pipeline and design proposals](../feature-map/creative.md).

Feature ID: `creative`.

Review date: 2026-11-26. Source: the uncommitted working tree of the fork branch
`feat/departments-roadmap` (base `285ea240b3`).

This is a source-reviewed baseline of representative operations and known gaps.
No live agent execution is claimed. Every operation below is in the OpenAPI
document, so native `search_api` finds it and `call_api` can reach it under the
route's own checks. Follow the [map contract](../README.md) for format,
permission checks, evidence and maintenance.

## `pieces`

Capability ID: `creative/pieces`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/creative-items`.
- `POST /api/companies/{companyId}/creative-items`.
- `GET /api/creative-items/{id}`.
- `PATCH /api/creative-items/{id}`.

Agent access: `available` — agent REST and native `call_api` on pieces whose task the agent may
read and change.

Policy: a piece is its task: task read (else 404 `not_found`), task write (403
`issue_write_denied`). The board's list names pieces across the company, so it needs company-wide
read access (a scoped key gets 403 `scoped_key_denied`, a low-trust agent 403
`task_list_access_denied`). From `final` on a piece moves only by its deciders, a company owner or
admin, or the agent assigned to its task (403 `creative_stage_deciders_only`). That agent moves a
piece into `final`, `live` or `measuring` from any other stage only after a person approved its
newest version (403 `creative_stage_needs_approval`). A source must be an open release or campaign;
the task joins it in the same transaction.

Evidence: `source-only` — [routes](../../server/src/routes/departments.ts),
[creative service](../../server/src/services/departments/creative.ts) and the
[rooms and creative suite](../../server/src/__tests__/departments-rooms-creative.test.ts).

Verification: `not-run` — as the assignee agent, create a piece for an open campaign, add a version
with a decision card and move it to `final` after a person approved that card (before that 403
`creative_stage_needs_approval`); as another agent, assert 403 `creative_stage_deciders_only`.

Gaps: none recorded for the baseline operations.

## `versions`

Capability ID: `creative/versions`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/creative-items/{id}/versions`.
- `PATCH /api/creative-versions/{id}`.

Agent access: `available` — agent REST and native `call_api`.

Policy: task write access; the attachment and the decision card must be on the piece's task; the
card must be open, asked of people and unused (422 `decision_already_answered`,
`decision_not_for_people`; 409 `decision_in_use`).

Evidence: `source-only` — [creative service](../../server/src/services/departments/creative.ts) and
the [rooms and creative suite](../../server/src/__tests__/departments-rooms-creative.test.ts).

Verification: `not-run` — as the assignee agent, add a version with a fresh card; assert 409 when
the same card is reused for another version.

Gaps: none recorded for the baseline operations.

## `comments`

Capability ID: `creative/comments`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/creative-items/{id}/comments`.

Agent access: `available` — agent REST and native `call_api` for agents that may comment on the
task.

Policy: task comment access (403 `issue_write_denied`). A person's comment is copied to the task
thread and wakes the assignee like a task comment; an agent's comment is stored on the piece only.

Evidence: `source-only` — [routes](../../server/src/routes/departments.ts) and the
[rooms and creative suite](../../server/src/__tests__/departments-rooms-creative.test.ts).

Verification: `not-run` — comment as a person and assert the task copy and the assignee wake;
comment as the agent and assert no wake.

Gaps: an agent's piece comment does not reach the task thread.

## `design-screens`

Capability ID: `creative/design-screens`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/projects/{id}/design-screens`.
- `POST /api/companies/{companyId}/design-screens`.
- `PATCH /api/design-screens/{id}`.

Agent access: `available` — agent REST and native `call_api`.

Policy: product read access for the list (404 otherwise), then company-wide read access, as for the
product's version history (a low-trust agent gets 403 `task_list_access_denied`); proposals whose
task the caller may not read are left out; a screen is unique by product, area and name (422).

Evidence: `source-only` — [design screens](../../server/src/services/departments/design-screens.ts)
and [routes](../../server/src/routes/departments.ts).

Verification: `not-run` — as an agent, add a screen and point it at an approved proposal; read the
product's screens back; as a low-trust agent of that product, assert 403.

Gaps: the [rooms and creative suite](../../server/src/__tests__/departments-rooms-creative.test.ts)
covers private proposals and the [waits suite](../../server/src/__tests__/departments-flow-waits.test.ts)
the low-trust and scoped-key refusals; no test covers adding and changing screens yet.

## `performance`

Capability ID: `creative/performance`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/companies/{companyId}/performance-metrics`.
- `GET /api/companies/{companyId}/performance-metrics`.

Agent access: `available` — agent REST and native `call_api`.

Policy: company boundary; the subject must be a campaign or piece of the company (422); up to 40
numbers per call.

Evidence: `source-only` — [performance service](../../server/src/services/departments/performance.ts)
and [routes](../../server/src/routes/departments.ts).

Verification: `not-run` — as an agent, record a campaign's numbers with targets and read the
campaign's verdict on the roadmap.

Gaps: numbers are recorded by hand or by an agent; no connector imports them.
