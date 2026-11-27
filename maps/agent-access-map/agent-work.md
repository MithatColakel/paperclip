# Agent work — agent access

Product map: [Agent work](../feature-map/agent-work.md).

Feature ID: `agent-work`.

Review date: 2026-11-26. Source: the uncommitted working tree of the fork branch
`feat/departments-roadmap` (base `285ea240b3`).

This is a source-reviewed baseline of representative operations and known gaps.
No live agent execution is claimed. The operation below is in the OpenAPI
document, so native `search_api` finds it and `call_api` can reach it under the
route's own checks. Follow the [map contract](../README.md) for format,
permission checks, evidence and maintenance.

## `overview`

Capability ID: `agent-work/overview`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/agent-work`.
- `GET /api/companies/{companyId}/flow-waits` (the rail's waits: unassigned and coordinator-held tasks of every room).

Agent access: `available` — agent REST and native `call_api` for agents with company-wide read
access.

Policy: the company boundary, then the `company_scope:read` decision of the company run list
(low-trust agents get 403; on the waits a scoped key gets 403 `scoped_key_denied` and a low-trust
agent 403 `flow_waits_access_denied`). Task titles follow the caller's task read access; a run on a
task the caller may not read shows only its timing, and the waits neither list nor count it. The
overview's `flowWaits` is the same company waits list; a wait is timed from the activity log
(`sinceBasis`), and coordinator-held work counts after 24 hours without a move.

Evidence: `source-only` — [route](../../server/src/routes/agent-work.ts),
[service](../../server/src/services/agent-work.ts), [waits](../../server/src/services/departments/flow-waits.ts),
the [agent work suite](../../server/src/__tests__/agent-work.test.ts) and the
[waits suite](../../server/src/__tests__/departments-flow-waits.test.ts).

Verification: `not-run` — as a standard agent, read the overview and the company waits; as a
low-trust agent, assert 403 on both; assert a private task's title is absent for a caller who
cannot read it.

Gaps: none recorded; the view is read-only by design.
