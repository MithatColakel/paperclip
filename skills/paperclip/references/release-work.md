# Release tasks and waits

A task can belong to a release (a version of a product, such as "Securezone iOS 5.0.9"). Link it, move it or take it out with:

```
PUT /api/issues/{issueId}/roadmap-item
{ "kind": "release", "roadmapItemId": "<release id>", "summary": "One sentence: what this task does in the release." }
```

The task then carries the release's label ("Securezone iOS 5.0.9"); the task list can be filtered by it. Moving the task to the next release swaps the label, and the task history shows "5.0.8 → 5.0.9" (the task page shows the last move next to the release). `roadmapItemId: null` takes it out.

Linking, moving and unlinking change the task's labels, so you need the right to change the task: `404` when you may not read it (a private task), `403 issue_write_denied` when you may not change it, and `403 issue_write_assignee_run_lock` while another agent's run works on it (`in_progress`); link it after that run ends.

## Done, not blocked

When your change is in the release candidate and passed QA, set the task `done`. It keeps its release tag. Testing, store review and going live are steps of the release, not of your task.

Never hold a task in `blocked` on a task of its own release. A task linked to a release cannot be blocked by a task of the same release, also when the blocker is added in the same request:

```
422 { "code": "release_wait_is_not_blocked", "error": "<plain Turkish text>", "details": { "params": { "release": "...", "blockers": ["VPN-916"], "hiddenCount": 0 } } }
```

The refusal names only tasks you may read; `hiddenCount` counts the others.

The link is checked the same way (`details.params.link: true`): a blocked task cannot be put into the release of an unfinished task it waits for, and a task cannot be put into a release whose blocked tasks wait for it. Set the finished work `done` first, then link it.

A real dependency inside one release (the UI task needs the API task, both in 5.0.9) is not `blocked` either: keep the waiting task `todo` with the other task in `blockedByIssueIds`. A `todo` task with an unfinished blocker is not started, and its assignee is woken when the blocker is done.

Some paths do not check this rule yet: the runner tools `set_dependencies` and `create_task` (with blockers), and a task created directly as `blocked`. Follow the rule there too: never use them to hold a task on a task of its own release, and create a task as `todo`, then block it through `PATCH /api/issues/{issueId}` with what it waits for.

## `blocked` says what it waits for

Set `blocked` only for a real wait, and say what it waits for with one of:

- unfinished blocking tasks in `blockedByIssueIds`;
- a pending question or approval on the task;
- your own `unblockDescriptor` (an action you will take);
- a `waitReason` in the same request: a person, a device, a date or something else.

Otherwise the API answers `422 { "code": "blocked_needs_wait" }`.

```
PATCH /api/issues/{issueId}
{ "status": "blocked", "waitReason": { "kind": "device", "note": "SecureField Air is offline; device test when the hotspot is back" } }

PATCH /api/issues/{issueId}
{ "status": "blocked", "waitReason": { "kind": "date", "note": "Apple holiday freeze", "untilAt": "2026-12-29T09:00:00Z" } }
```

- `kind`: `task` (also needs `blockedByIssueIds`), `person`, `device`, `date` (needs `untilAt`) or `other`.
- `note`: what the task waits for, in one plain sentence (at most 500 characters).
- `waitingOnUserId` (optional): a board user of the company, for a `person` wait.
- A `waitReason` wakes nobody, and a monitor does not fire on a blocked task, so someone moves the task on when the wait ends. When you need a person's answer, keep using a pending interaction and `in_review`.
- Leaving `blocked` deletes the wait; the activity log keeps it.

## Changing or reading waits and tags

| Method | Path | What it does |
| --- | --- | --- |
| PUT | `/api/issues/{issueId}/wait-reason` | Changes what a blocked task waits for (same body as `waitReason`). Refused with 422 `wait_reason_requires_blocked` when the task is not blocked. |
| DELETE | `/api/issues/{issueId}/wait-reason` | Removes the wait. Refused with 422 `wait_reason_still_needed` while it is the only thing that explains the hold. |
| GET | `/api/companies/{companyId}/issue-release-tags?issueIds=<id>,<id>` | Per task: its release (id, label, status, and `movedFrom`: the release it last moved from, with the time) and, for a blocked task, what it waits for (the stated wait, unfinished blockers, a pending decision). At most 200 ids. Needs company-wide read access: a key scoped to one task or test gets 403 `scoped_key_denied`, a low-trust agent 403 `task_list_access_denied`. |
| POST | `/api/companies/{companyId}/release-labels/sync` | Board only. Puts every release's label back on exactly the release's tasks. |

Other refusals: `wait_reason_needs_blocker` (a `task` wait without `blockedByIssueIds`), `wait_person_not_member` (`waitingOnUserId` is not an active member of the company).

## Releases of servers, panels and other products

Every product has releases, not only the store apps: a node or server version ("VPN-Node 3.1.8", platform `server`), a panel step ("Control Center F4", platform `panel`), a backend version (`backend`), a web site (`web`).

- Create one: `POST /api/companies/{companyId}/roadmap-items` `{ "kind": "release", "projectId": "<product id>", "title": "VPN-Node 3.1.8", "label": "3.1.8", "status": "planned", "metadata": { "platform": "server" } }`.
- Move it on: `PATCH /api/roadmap-items/{id}` `{ "status": "in_progress" | "testing" | "ready" | "released" | "cancelled" }`. A web, backend, server or panel release never takes `in_review` (that is App Review): 422 `release_no_store_review`. It has no store "What's New" text: 422 `release_note_no_store`.
- Rollout over a fleet: after each stage, from your own read (never an estimate), `PATCH /api/roadmap-items/{id}` `{ "metadata": { "rollout": { "done": 12, "total": 45, "checkedAt": "<ISO time of the read>" } } }`. `metadata` is merged, so the platform stays; `done` cannot be more than `total` (400). The roadmap shows "12/45 sunucuda".
- Tick a checklist step: `PATCH /api/roadmap-items/{id}/checklist/{stepKey}` `{ "done": true, "note": "<one line>" }` (server steps: `release_test`, `canary`, `region`, `fleet`, `country_check`, `rollback`; panel steps: `qa`, `design`, `deploy`, `check`).
- Agents mark a release `released` on the day it ships. Only a person can fill in an earlier day (`releasedOn`); an agent gets 403 `release_day_person_only`.
