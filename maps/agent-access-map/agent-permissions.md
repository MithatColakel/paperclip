# Agent permissions and company systems — agent access

Product map: [Agent permissions and company systems](../feature-map/agent-permissions.md).

Feature ID: `agent-permissions`.

Review date: 2026-11-26. Source: the uncommitted working tree of the fork branch
`feat/departments-roadmap` (base `285ea240b3`).

This is a source-reviewed baseline of representative operations and known gaps.
No live agent execution is claimed. The operations below are in the OpenAPI
document, but every one of them refuses agent identity: agents never manage
their own or another agent's keys. Follow the [map contract](../README.md) for
format, permission checks, evidence and maintenance.

## `grants`

Capability ID: `agent-permissions/grants`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/agents/{agentId}/integrations`.
- `POST /api/agents/{agentId}/integrations/{key}`.
- `POST /api/agent-integrations/{id}/test`.
- `POST /api/agent-integrations/{id}/rotate`.
- `DELETE /api/agent-integrations/{id}`.

Agent access: `restricted` — board-only: board members of the company read, company owners and
admins (instance admins, the local board) change; agents get 403. An agent asks a person for a key
through a question or approval and sees the result in its next run's permission summary.

Policy: values travel under `credentials`, which the failure log redacts; secret values become
company secrets bound to the one agent; no response, activity entry or log line carries a value.
A company system's check is an `env_binding` check with no provider call.

Evidence: `source-only` — [routes](../../server/src/routes/agent-integrations.ts),
[service](../../server/src/services/agent-integrations.ts) and the
[agent permissions suite](../../server/src/__tests__/agent-integrations.test.ts).

Verification: `not-run` — with an agent key, assert 403 on every operation; as an owner, give,
check, renew and take back a permission and assert no value in any response or activity entry.

Gaps: limits cannot be edited; a person takes the permission back and gives it again.

## `company-systems`

Capability ID: `agent-permissions/company-systems`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/integration-definitions`.
- `POST /api/companies/{companyId}/integration-definitions`.
- `PATCH /api/integration-definitions/{id}`.
- `POST /api/integration-definitions/{id}/archive`.

Agent access: `restricted` — board-only; agents get 403.

Policy: owners and admins write; the `custom-<slug>` key never changes and stays taken after
archive; held variables cannot be removed or change secrecy (409), and a system with holders cannot
be archived (409 naming them).

Evidence: `source-only` — [definitions service](../../server/src/services/agent-integration-definitions.ts)
and the [company systems suite](../../server/src/__tests__/agent-integrations-definitions.test.ts).

Verification: `not-run` — with an agent key, assert 403; as an owner, assert the 409 refusals while
an agent holds the system.

Gaps: none for the board-only boundary, which is intended.

## `overview`

Capability ID: `agent-permissions/overview`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/agent-integrations`.
- `GET /api/companies/{companyId}/integrations/catalog`.
- `GET /api/integrations/catalog`.

Agent access: `restricted` — board-only; agents get 403.

Policy: board members of the company read; `canManage` tells owners and admins apart.

Evidence: `source-only` — [routes](../../server/src/routes/agent-integrations.ts) and the
[agent permissions suite](../../server/src/__tests__/agent-integrations.test.ts).

Verification: `not-run` — as a member who is not an owner or admin, read the matrix
(`canManage: false`); with an agent key, assert 403.

Gaps: none for the board-only boundary, which is intended.

## `run-brief`

Capability ID: `agent-permissions/run-brief`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/agents/{agentId}/integrations/brief`.
- `GET /api/agents/{agentId}/integrations/events`.

Agent access: `restricted` — the routes are board-only; instead every run of the agent receives the
run brief in its context (task context for CLI adapters, connection instructions for the native
runner, the process and HTTP adapters), with no call needed.

Policy: the run brief has three parts, each left out when empty: the permission summary (systems,
limits and variable names, never a value), the active standing rules of the rooms the agent
works in or leads, and the agent's knowledge (2026-12-03, `agent-knowledge-brief.ts`). An agent with neither gets nothing; the text holds no clock, and a failure to
build a part never stops the run.

Evidence: `source-only` — [run brief](../../server/src/services/agent-integration-run-brief.ts),
its [delivery test](../../server/src/services/heartbeat/execution-configuration-permission-brief.test.ts)
and the [room rules brief suite](../../server/src/__tests__/room-rules-brief.test.ts).

Verification: `not-run` — give an agent a permission and a room rule, start a run and compare the
brief in the run context with `GET /api/agents/{agentId}/integrations/brief`.

Gaps: none recorded.

## `knowledge`

Capability ID: `agent-permissions/knowledge`.

Review: `baseline`.

API: `present` — `GET|POST /api/agents/{agentId}/knowledge`, `PATCH /api/agent-knowledge/{id}` (people);
`GET|POST /api/agents/me/knowledge`, `PATCH /api/agents/me/knowledge/{id}` (the agent).

Agent access: `available` — an agent reads and saves its own entries through agent REST, native `call_api` and the
callback bridge (its Fork block lists the three `/agents/me/knowledge` routes); it removes only entries it saved.
Every run of the agent also gets the active entries in its run brief, with no call needed.

Policy: people's writes: company owners and admins, deciders of a live room that lists or leads the agent, and for an
entry about a Finance campaign the Finance owners and marketing deciders; viewers and other members only read. The
agent's routes need a run-bound token of a standard key (task- or test-scoped keys 403). At most 200 active entries,
1000 characters each; every write is logged in the agent's company. See [Agent knowledge](../../doc/agent-knowledge.md).

Evidence: `source-only` — [routes](../../server/src/routes/agent-knowledge.ts),
[service](../../server/src/services/agent-knowledge.ts), [brief](../../server/src/services/agent-knowledge-brief.ts) and
the [agent knowledge suite](../../server/src/__tests__/agent-knowledge.test.ts).

Verification: `not-run` — save an entry for an agent, start a run and find it under `## Hafızan` in the run context.

Gaps: no agent-page tab lists the knowledge yet; people reach it from a campaign's panel.
