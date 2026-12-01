# Roadmap, releases, and release notes — agent access

Product map: [Roadmap, releases, and release notes](../feature-map/roadmap.md).

Feature ID: `roadmap`.

Review date: 2026-11-26. Source: the uncommitted working tree of the fork branch
`feat/departments-roadmap` (base `285ea240b3`).

This is a source-reviewed baseline of representative operations and known gaps.
No live agent execution is claimed. Every operation below is in the OpenAPI
document, so native `search_api` finds it and `call_api` can reach it under the
route's own checks. The agent guide is
[release tasks and waits](../../skills/paperclip/references/release-work.md).
Follow the [map contract](../README.md) for format, permission checks, evidence
and maintenance.

Sandbox, SSH-runner and Mac Fleet runs reach the roadmap, release, checklist, task-link,
wait-reason and release-tag operations that the skill's references and the room role texts
document for agents through the
[callback bridge allowlist](../../packages/adapter-utils/src/sandbox-callback-bridge.ts) (its
Fork block, 2026-12-01; [route suite](../../packages/adapter-utils/src/sandbox-callback-fork-routes.test.ts)).
The release label sync is for the board and stays off it; so do the operations no reference
documents for agents yet (release notes, version history, the roadmap's unassigned page and
`GET /api/issues/{id}/roadmap-items`), which agent REST therefore reaches only outside a bridge.

## `items`

Capability ID: `roadmap/items`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/roadmap` (`include=tasks` names tasks; `tz` sets the day for estimates).
- `GET /api/companies/{companyId}/roadmap/unassigned` (a product's open tasks in no release, 25 at a time).
- `POST /api/companies/{companyId}/roadmap-items`.
- `GET /api/roadmap-items/{id}`.
- `PATCH /api/roadmap-items/{id}`.
- `GET /api/release-templates`.

Agent access: `available` — agent REST and native `call_api`.

Policy: company boundary; malformed, unknown or other-company ids answer 404 `not_found`; a status
must belong to the item's kind (422). Renaming a release's version label relabels its tasks under
the caller as actor; `metadata` is merged, so `platform` stays. An item's detail names the
release's tasks, so it needs company-wide read access, as its release notes do (a scoped key gets
403 `scoped_key_denied`, a low-trust agent 403 `task_list_access_denied`); it lists only the tasks
the caller may read, and only their open decisions; private tasks are counted in
`hiddenIssueCount` and hidden tasks are left out for everyone. The list counts and estimates only
tasks the caller may read. With `include=tasks` it names tasks (each release's tasks and blocked
tasks, and per product the open tasks in no release) only for callers with company-wide read
access; a low-trust agent or a scoped key gets the counts alone, without an error. The page of a
product's open tasks in no release (`/roadmap/unassigned?projectId=&offset=`) keeps that boundary
as a refusal (403 `scoped_key_denied` / `task_list_access_denied`), lists only readable, non-hidden
tasks, answers 400 `invalid_query` / `invalid_id` for a missing or bad `projectId` or `offset`, and
404 for a project that is not one of the company's products.

Evidence: `source-only` — [routes](../../server/src/routes/departments.ts),
[roadmap service](../../server/src/services/departments/roadmap.ts), the
[release work suite](../../server/src/__tests__/release-work.test.ts), the
[rooms and creative suite](../../server/src/__tests__/departments-rooms-creative.test.ts), the
[waits suite](../../server/src/__tests__/departments-flow-waits.test.ts) (the low-trust and
scoped-key refusals) and the
[real releases suite](../../server/src/__tests__/departments-roadmap-real-releases.test.ts) (named
lists and the page route: private and hidden tasks never named, counts only for low-trust agents
and scoped keys).

Verification: `not-run` — as an agent, create a release, change its status, and read it back;
assert 404 for another company's item, that a private task of the release is left out of its
detail for an agent it does not name, and 403 on the detail for a low-trust agent.

Gaps: none recorded for the baseline operations.

## `task-links`

Capability ID: `roadmap/task-links`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `PUT /api/issues/{id}/roadmap-item`.
- `GET /api/issues/{id}/roadmap-items`.
- `GET /api/companies/{companyId}/issue-release-tags`.
- `POST /api/companies/{companyId}/release-labels/sync`.

Agent access: `partial` — agents link, move and unlink tasks they may change and read release tags;
the label sync is board-only because its answer names tasks across the company.

Policy: linking rewrites task labels, so the caller needs task read (else 404) and write (403
`issue_write_denied`, or `issue_write_assignee_run_lock` while another agent's run works on it).
Reading a task's plans needs task read (else 404). Release tags name tasks, wait notes and blockers
across the company, so they need company-wide read access (a scoped key gets 403
`scoped_key_denied`, a low-trust agent 403 `task_list_access_denied`); they list only tasks the
caller may read (at most 200 ids).

Evidence: `source-only` — [release work routes](../../server/src/routes/release-work.ts),
[departments routes](../../server/src/routes/departments.ts) (`PUT /api/issues/{id}/roadmap-item`),
[release labels](../../server/src/services/departments/release-labels.ts), the
[release work suite](../../server/src/__tests__/release-work.test.ts) and the
[link access suite](../../server/src/__tests__/departments-roadmap-item-access.test.ts).

Verification: `not-run` — as the assignee agent, link its task to a release and read the tag;
as another agent during the assignee's run, assert 403 `issue_write_assignee_run_lock`; link a
private task the caller may not read and assert 404; as a viewer, or as a low-trust agent that
reads the task only through a mention, assert 403 `issue_write_denied`.

Gaps: none recorded for the baseline operations.

## `blocked-waits`

Capability ID: `roadmap/blocked-waits`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `PATCH /api/issues/{id}` with `status: "blocked"` and `waitReason`.
- `PUT /api/issues/{id}/wait-reason`.
- `DELETE /api/issues/{id}/wait-reason`.

Agent access: `available` — agent REST and native `call_api`; the agent guide above describes the
rule and the refusals.

Policy: a task never waits for a task of its own release (422 `release_wait_is_not_blocked`, also
on the link path); `blocked` must name a blocker, a pending question, an unblock owner or a
`waitReason` (422 `blocked_needs_wait`); clearing the only explanation is refused (422
`wait_reason_still_needed`); leaving `blocked` removes the wait.

Evidence: `source-only` — [issue waits](../../server/src/services/departments/issue-waits.ts),
the fork hook in [issue routes](../../server/src/routes/issues.ts) and the
[release work suite](../../server/src/__tests__/release-work.test.ts).

Verification: `not-run` — as an agent, block a release task on a task of the same release
(expect 422), then block it with a device `waitReason` and read the wait in the release tags.

Gaps: the runner tools `set_dependencies` and `create_task` with blockers, and a task created
directly as `blocked`, do not check the release-wait rule yet.

## `checklist`

Capability ID: `roadmap/checklist`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `PATCH /api/roadmap-items/{id}/checklist/{stepKey}`.

Agent access: `available` — agent REST and native `call_api` for agents with company-wide read
access.

Policy: one step under a row lock; low-trust agents and task-bridge or skill-test keys get 403
`release_note_access_denied`; an unknown step answers 404 `checklist_step_not_found`. Step owners
are role keys, not people.

Evidence: `source-only` — [release routes](../../server/src/routes/releases.ts),
[checklist service](../../server/src/services/departments/release-checklist.ts) and the
[release notes suite](../../server/src/__tests__/release-notes.test.ts).

Verification: `not-run` — as an agent, tick a step owned by `agents` and read the item; assert the
other steps are unchanged.

Gaps: the server does not stop an agent from ticking a step whose owner is a person's role.

## `release-notes`

Capability ID: `roadmap/release-notes`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/roadmap-items/{id}/release-notes`.
- `POST /api/roadmap-items/{id}/release-notes/internal/generate`.
- `PUT /api/roadmap-items/{id}/release-notes/internal`.
- `PUT /api/roadmap-items/{id}/release-notes/store/{locale}`.
- `DELETE /api/roadmap-items/{id}/release-notes/store/{locale}`.
- `POST /api/roadmap-items/{id}/release-notes/store/{locale}/approve`.

Agent access: `partial` — agents read, draft and write the internal note and store drafts; removing
a store text and approving one are for people (403 `release_note_remove_requires_person`,
`release_note_approve_requires_person`).

Policy: company-wide read access is required; `expectedUpdatedAt` refuses stale writes (409
`release_note_changed`); a new draft replaces a written internal note only with `overwrite`; store
texts are limited to 4000 characters (Google Play 500) and editing an approved text sets it back to
draft. Approval needs a decider of the release's room who is an active member, or an active owner.

Evidence: `source-only` — [release routes](../../server/src/routes/releases.ts),
[release notes service](../../server/src/services/departments/release-notes.ts) and the
[release notes suite](../../server/src/__tests__/release-notes.test.ts).

Verification: `not-run` — as an agent, draft the internal note, write an `en-US` store text and
assert approval answers 403; as a room decider, approve it.

Gaps: none for the people-only approval, which is intended.

## `version-history`

Capability ID: `roadmap/version-history`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/projects/{id}/version-history`.

Agent access: `available` — agent REST and native `call_api`.

Policy: product read access (404 like `GET /api/projects/{id}` otherwise) and company-wide read
access; at most 50 released versions and the next 5 open releases.

Evidence: `source-only` — [release routes](../../server/src/routes/releases.ts) and the
[version history service](../../server/src/services/departments/version-history.ts).

Verification: `not-run` — as an agent, read a product's history; assert 404 for a product outside
its project boundary.

Gaps: none recorded for the baseline operation.
