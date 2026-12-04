# Creative pipeline and design proposals — agent access

Product map: [Creative pipeline and design proposals](../feature-map/creative.md).

Feature ID: `creative`.

Review date: 2026-11-27. Source: the uncommitted working tree of the fork branch
`feat/departments-roadmap` (base `0c51aafc07`).

This is a source-reviewed baseline of representative operations and known gaps.
No live agent execution is claimed. Every operation below is in the OpenAPI
document, so native `search_api` finds it and `call_api` can reach it under the
route's own checks. Follow the [map contract](../README.md) for format,
permission checks, evidence and maintenance.

Sandbox, SSH-runner and Mac Fleet runs reach the piece, revision, chat and design-screen
operations that [design work](../../skills/paperclip/references/design-work.md) and the
skill's other references document for agents through the
[callback bridge allowlist](../../packages/adapter-utils/src/sandbox-callback-bridge.ts) (its
Fork block, 2026-12-01; [route suite](../../packages/adapter-utils/src/sandbox-callback-fork-routes.test.ts)).
The design roles and opening a build task by hand are for people and stay off it; so do
`PATCH /api/creative-versions/{id}` and the performance numbers, which no reference documents
for agents yet, so agent REST reaches them only outside a bridge.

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
thread ("Tasarım sohbeti …" / "Kreatif sohbeti …") and wakes the assignee like a task comment; an
agent's comment is stored on the piece only.

Evidence: `source-only` — [routes](../../server/src/routes/departments.ts) and the
[rooms and creative suite](../../server/src/__tests__/departments-rooms-creative.test.ts).

Verification: `not-run` — comment as a person and assert the task copy and the assignee wake;
comment as the agent and assert no wake.

Gaps: an agent's piece comment does not reach the task thread.

## `picture-sets`

Capability ID: `creative/picture-sets`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/creative-items/{id}/versions` (with `media`).
- `POST /api/creative-items/{id}/comments` (with `mediaId`).
- `PUT /api/creative-version-media/{id}/verdict`.

Agent access: `partial` — agents post set versions and comment on a picture through agent REST,
native `call_api` and the callback bridge (the version and comment routes already on it); marking a
picture is for people only and stays off the bridge.

Policy: a set's pictures are image attachments of the piece's task, each once (422
`creative_set_duplicate`, `creative_set_attachment_invalid`, `creative_set_not_image`,
`creative_set_cover_mismatch`). A comment's `mediaId` is a picture of the piece (422
`creative_media_invalid`). Marks: the piece's deciders (its decision type's room) or a company owner
or admin (403 `creative_media_people_only`, `creative_media_deciders_only`), on the newest version
of an open piece (409 `creative_media_old_version`, `creative_item_closed`).

Evidence: `source-only` — [set helpers](../../server/src/services/departments/creative-sets.ts),
[review comment](../../server/src/services/departments/creative-set-review.ts),
[routes](../../server/src/routes/departments.ts) and the
[creative sets suite](../../server/src/__tests__/departments-creative-sets.test.ts).

Verification: `not-run` — as the designer agent post a set with a card; as that agent mark a
picture (403); as a decider mark one picture `fix` with a note, send the card back and read the
review comment on the task.

Gaps: none recorded for the baseline operations.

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
covers private proposals, the [waits suite](../../server/src/__tests__/departments-flow-waits.test.ts)
the low-trust and scoped-key refusals and the
[design revisions suite](../../server/src/__tests__/departments-design-revisions.test.ts) the screen
write rule (people and the product's designer only, 403 `design_screen_write_denied`).

## `design-revisions`

Capability ID: `creative/design-revisions`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/design-screens/{id}/comments`.
- `GET /api/design-screens/{id}`.
- `GET /api/issues/{id}/creative-item`.
- `POST /api/creative-items/{id}/versions` (with `decisionCard`).
- `PUT /api/projects/{id}/design-roles`.
- `POST /api/creative-items/{id}/build-task`.

Agent access: `partial` — agent REST and native `call_api` for the screen chat, the screen and
piece reads and one-call revisions; the product's roles and opening a build task by hand are
people-only (owners and admins; deciders for the build task).

Policy: the screen chat needs a readable product (else 404) and company-wide read access (a
low-trust agent 403 `task_list_access_denied`); opening a proposal needs `tasks:assign` for the
product's designer (422 `design_roles_missing` without one), joining one the task comment check. A
person's message wakes the designer with `requestedByActorType: user`; an agent that is not the
proposal's assignee is copied and wakes it too, the designer's own message is stored only. An
agent's revision card needs its run id (401); a design picture in a company with rooms needs a card
(422 `design_version_needs_decision`); an approved design takes none (409
`design_already_approved`). Screens are written by people and the product's designer only (403
`design_screen_write_denied`). Revision pictures, screen baselines and the tasks that hold them
are not deleted (409 `attachment_in_design_history` on `DELETE /attachments/:id` and
`DELETE /issues/:id`). Agents never answer the routed card and never open build tasks:
the approval opens one for the builder with the designer's review and the coordinator's approval
stage, and wakes the builder through the app's heartbeat (with the plugin workers). An open
proposal the writer may not read answers 403 `issue_write_denied` before anything is stored; one
whose task was closed is cancelled and a new one opens. Design fix (2026-12-03): the message that
opens a proposal sets `intent` (`fix`, the default, or `change`; stored as the server-owned
`brief.intent`, which a brief update keeps); people reject every design card with a reason (422
`design_reject_reason_required`); a rejected fix stays open with the reason on its task, and no
agent cancels an open fix with a revision or closes its task (403 `design_fix_open` on
`PATCH /creative-items/:id`, `POST /creative-items/:id/versions` with `stage`, `PATCH /issues/:id`);
an approved fix becomes the screen's current picture and the replaced one stays in its history and
under the delete guard.

Evidence: `source-only` — [design screens](../../server/src/services/departments/design-screens.ts),
[design approval](../../server/src/services/departments/design-approval.ts),
[design fix](../../server/src/services/departments/design-fix.ts),
[decision cards](../../server/src/services/departments/decision-cards.ts), the
[design revisions suite](../../server/src/__tests__/departments-design-revisions.test.ts) and the
[design fix suite](../../server/src/__tests__/departments-design-fix.test.ts).

Verification: `not-run` — as the PM agent, write in a screen's chat and assert the designer's
proposal task and wake; as the designer with its run, post a revision with `decisionCard` and assert
the routed card with the picture; approve as the decider and assert one build task for the builder.

Gaps: role texts that send agents here are Phase 2; agents read their roles from the product's
screen list only. The copy of an agent's screen message does not count against its run's
cross-issue cap.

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
