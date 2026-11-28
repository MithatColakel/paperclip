---
navigation: {"section":"Rooms, releases, and creative work (fork)","sectionOrder":75,"order":20}
---

# Roadmap, releases, and release notes

People and agents plan releases and campaigns, put each task into the release it ships in with a one-line summary, keep finished release work done instead of blocked, tick release checklists, write release notes and read each product's version history.

Feature ID: `roadmap`.

Implementation: [roadmap](../../ui/src/pages/departments/Roadmap.tsx), [release or campaign page](../../ui/src/pages/departments/RoadmapItemPage.tsx), [version history](../../ui/src/pages/departments/VersionHistory.tsx), [release tag on tasks](../../ui/src/components/departments/releases/IssueReleaseTag.tsx), [wait dialog](../../ui/src/components/departments/releases/WaitReasonDialog.tsx), routes: [roadmap](../../server/src/routes/departments.ts), [release work](../../server/src/routes/release-work.ts), [release notes](../../server/src/routes/releases.ts). Agent guide: [release tasks and waits](../../skills/paperclip/references/release-work.md).

Agent access: [companion](../agent-access-map/roadmap.md).

## Sub-features

- `items`: `roadmap/items` — create, list and change releases and campaigns: status, dates, product and platform, room, dependency and archive. On the roadmap page a release without a room of its own shows its product's room, an undated release is drawn with dates estimated from its tasks (marked as estimates), and each release row shows its flow (planned → building → test → review → store → live), its tasks and what its blocked tasks wait for (`include=tasks`; the day follows the viewer's time zone, `tz`).
- `task-links`: `roadmap/task-links` — put a task into a release or campaign with a one-line summary, move it to the next release ("5.0.8 → 5.0.9") or take it out; every release is mirrored as a task label the task list filters by. On the roadmap page, "Sürüme bağlanmamış işler" lists each product's open tasks in no release (highest priority first): **Sürüme koy** puts one into the chosen release with one click, the notice's **Geri al** takes it out again, and **Daha fazla göster** (the list starts with 5 per product) first shows the rest of the first 25, then reads 25 more per click (`GET /api/companies/{companyId}/roadmap/unassigned`).
- `blocked-waits`: `roadmap/blocked-waits` — finished release work is done, not blocked; a blocked task says what it really waits for (a task, a person, a device, a date) and the server refuses a wait on the task's own release.
- `checklist`: `roadmap/checklist` — tick the release or campaign checklist one step at a time; owners are roles (company owner, deciders, agents).
- `release-notes`: `roadmap/release-notes` — draft the internal note from the tasks' summaries, write a store "What's New" text per language, and have a decider of the release's room or a company owner approve each one.
- `version-history`: `roadmap/version-history` — a product's released versions, newest first, with their dates and notes, and the next releases.

## How to get to it (user POV)

### `roadmap-board`

Open **Roadmap** (`/roadmap`) for the timeline and list of releases and campaigns; create one with **New release** or **New campaign**. A room page lists its releases too. Below the releases, **Sürüme bağlanmamış işler** ("Tasks not in a release" in English) lists the open tasks in no release per product, with **Sürüme koy** ("Add to release"), the notice's **Geri al** ("Undo") and **Daha fazla göster** ("Show more").

### `item-page`

Open a release or campaign (`/roadmap/:itemId`) for its tasks, checklist, decisions, notes and, for releases, the release notes; follow the product link to its version history (`/roadmap/versions/:projectId`).

### `task-tag`

On the task list and the task page, a release task shows its release tag and status; a blocked task shows what it waits for; **Put on hold** on the task page sets or changes the wait.

## Driving it with Playwright and the Paperclip API

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Use a company with rooms, a product (project) in a room, two disposable tasks and a standard agent key. Run the server suites one file at a time.

### `roadmap-board`

Automated: [release work](../../server/src/__tests__/release-work.test.ts) covers release labels, the label sync and the roadmap counts; [real releases](../../server/src/__tests__/departments-roadmap-real-releases.test.ts) covers the room fallback, the estimated dates (own dates, the release's and the product's pace, dated waits, the viewer's day), the named task and wait lists, the open tasks in no release and their page, privacy and the counts-only answer for low-trust agents and scoped keys; [roadmap page](../../ui/src/pages/departments/roadmap/Roadmap.test.tsx), [roadmap model](../../ui/src/components/departments/roadmap/roadmap-model.test.ts), [release rows and the unassigned list](../../ui/src/components/departments/roadmap/roadmap-work.test.ts), [status and flow](../../ui/src/components/departments/roadmap/roadmap-status.test.ts) and [plan form](../../ui/src/components/departments/roadmap/plan-form.test.ts) cover the board.

Manual: Create an iOS release with a version, reload and check the release and its label in the task label list. Rename the version and confirm the label and its tasks follow; archive the release and confirm it leaves the default list. Leave a release without dates and confirm it is drawn with "tahmini" dates from its tasks; compare its `schedule` in `GET /api/companies/{companyId}/roadmap?include=tasks&tz=Europe/Istanbul`. Under "Sürüme bağlanmamış işler", press **Sürüme koy** on a task: it leaves the list and joins the release (`GET /api/issues/{id}/roadmap-items`); press **Geri al** in the notice within 10 seconds and it is back. With more than five open tasks in a product, **Daha fazla göster** adds the next ones in the same order as `GET /api/companies/{companyId}/roadmap/unassigned?projectId=`.

### `item-page`

Automated: [release notes](../../server/src/__tests__/release-notes.test.ts) covers drafting, overwrite and change conflicts, store limits, approval and the checklist step; [release page](../../ui/src/pages/departments/roadmap/RoadmapItemPage.test.tsx), [release notes model](../../ui/src/components/departments/roadmap/release-notes-model.test.ts) and [version history](../../ui/src/pages/departments/versions/VersionHistory.test.tsx) cover the screens.

Manual: Draft the internal note, edit it, and draft again: the second draft must ask before it overwrites. Add `en-US` and `tr` store texts, approve one as a room decider, edit it and confirm it is a draft again. As an agent, approving answers 403 `release_note_approve_requires_person`. Release the item and find it in the product's version history.

### `task-tag`

Automated: [release work](../../server/src/__tests__/release-work.test.ts) covers the wait rules and refusals; [link access](../../server/src/__tests__/departments-roadmap-item-access.test.ts) covers who may link, move and unlink a task on the route itself (a private task 404, a low-trust agent 404 outside its boundary and 403 `issue_write_denied` on a task it only reads through a mention, task-bridge and skill-test keys, a viewer, other companies, the activity entries); [release-from-blocked script](../../server/src/__tests__/release-from-blocked-script.test.ts) covers the migration script; [release tag](../../ui/src/components/departments/releases/IssueReleaseTag.test.tsx) and [tag batching](../../ui/src/components/departments/releases/release-tag-batcher.test.ts) cover the tag.

Manual: Put two tasks into the same release and try to block one on the other: 422 `release_wait_is_not_blocked`. Put a task on hold with **Put on hold** (a device) and reload: the list shows the wait; set it back to todo and confirm the wait is gone. Move a task to the next release and read "5.0.8 → 5.0.9" in its history.

## Gotchas

- The roadmap link is the source; the release label mirrors it. Editing labels by hand does not move a task, and a `labelIds` edit puts a dropped release label back.
- A real dependency inside one release keeps the waiting task `todo` with the blocker relation, not `blocked`.
- The runner tools `set_dependencies` and `create_task` with blockers do not check the release-wait rule yet; test the rule through `PATCH /api/issues/{id}` and `PUT /api/issues/{id}/roadmap-item`.
- Release notes exist only on releases; a campaign answers 422 `release_note_not_release`.
- Estimated dates are estimates: an undated release starts on the day its work began and its target follows its own pace, else the product's; both are marked "tahmini". A released release still shows on the roadmap; moving it to the version history alone waits for the owner's answer.
- "Geri al" takes the task out of the release only while it is still in that release; if someone moved it meanwhile, the notice says so and changes nothing.
