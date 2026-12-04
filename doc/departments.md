# Rooms, releases, creative work and agent permissions (fork)

This fork adds a company structure on top of Paperclip's tasks, questions and
approvals: rooms (departments) that decide by type, a Decision Center for the
people who decide, release-based development with release notes, a creative
pipeline, an agent work overview and per-agent keys for outside systems.

A company without rooms routes nothing (its decisions go to the company's owners);
the fork pages still work there with a one-line band, and Bina and a room's address
show a setup guide instead of the rooms (see [The fork shell](#the-fork-shell-ui-tour-a)).
Everything is company-scoped.

Plan and decisions: `doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md`.
Maps: [rooms](../maps/feature-map/departments.md), [roadmap](../maps/feature-map/roadmap.md),
[creative](../maps/feature-map/creative.md), [agent work](../maps/feature-map/agent-work.md),
[agent permissions](../maps/feature-map/agent-permissions.md). Agent guide for release
work: [release tasks and waits](../skills/paperclip/references/release-work.md).

## What the fork adds

- **Rooms.** A room has people (each a `decider`, shown as **Sorumlu**, or a `member`,
  shown as **Ekip**), agents, products (projects), the decision categories it decides,
  standing rules its agents follow, and a lead agent ("Oda yöneticisi"). A preset
  (`app_company`: management, technology, marketing, creative studio) sets a company up
  in one step. Pages: **Building** (`/building`) and one page per room (`/rooms/:roomKey`).
  Owners and admins set the rooms up and change them in **Settings → Rooms**
  (`/company/settings/rooms`); a room's Sorumlu changes that room (owner decision
  2026-12-03); see [Setting up and changing rooms](#setting-up-and-changing-rooms) and
  [The agent tree](#the-agent-tree).
- **Decision routing.** Every question (issue thread interaction) and board approval
  that asks people is routed to the people who decide its category: technical,
  design, creative, marketing, pricing, budget, legal and privacy, access and
  security, strategy. One rule (owner decision 2026-12-03): the Sorumlu people of the
  room that holds the category decide; a question without a category, a category no
  room holds, or a room without a Sorumlu who can answer goes to the company owners.
  One exception (Talepler, 2026-12-04): a question on a request itself goes to the person
  who entered it and needs no category or card ([requests](requests.md)).
  The room an agent names (`decisionDepartmentKey`, still accepted and ignored), the
  asking agent's room and the task's product room no longer pick the room (in
  VPNProjects 72 of 72 routed questions had found their room by category). A question an agent asks people must carry a category and a
  short card (question, what, why, if yes, if no; a picture or video for design and
  creative). Unanswered decisions go to the company owners after 48 hours (urgent:
  4 hours); a server timer checks every 15 minutes.
- **Decision Center** (`/decision-center`). Each person sees and answers the decisions
  routed to them; "change it" is recorded apart from a plain no, so agents can tell
  them apart. Every card type is answered on the card itself: confirmations and board
  approvals with the card's own buttons, questions, item verdicts, test steps and task
  suggestions with Paperclip's own controls shown compact inside the card (no second
  header or title) and in the viewer's language; a question cancelled there reads
  "İptal edildi", not "Cevaplandı". A hire, a strategy approval or a budget stop opens
  its approval page. When an agent names a confirmation's buttons itself
  (`payload.acceptLabel` / `rejectLabel`, such as "Submitted" / "Not yet"), one plain
  line right under the buttons says what each one means: the decision card's `ifYes` /
  `ifNo` when it has both ("“Submitted”: … · “Not yet”: …"), else a plain yes and no
  ("“Submitted”: evet · “Not yet”: hayır — cevabın ajana gider ve iş buna göre devam
  eder."), on the card and on the decision's page; the buttons point to the line
  (`aria-describedby`) and the server receives the same answer as before
  (`buttonMeaningOf` in `decision-card-model.ts`; UX list E2). A creative or design
  version's card carries the fork's own stored pair ("Onayla" / "Düzelt", made by
  `postVersionWithCard`), not an agent's words: the card and the piece's decision panel
  show it in the viewer's language ("Approve" / "Revise") and add no line for it
  (`hasForkButtonWords`, exact pair only). Once answered with one of
  those words, the card's answered status and the toast keep the word that was pressed
  ("Onaylandı · “Submitted”", `pressedOwnWordOf`; UX list E4); "Verdiğim kararlar" and an answered
  decision's page still say only Onaylandı / Reddedildi, because the server does not
  return the word yet.
  The list leaves out questions on tasks the viewer may not read and
  approvals they may not read (the approval routes answer 404 for those), and counts
  only what it lists. Each card says whether the viewer may answer it
  (`viewerCanAnswer`, the answer routes' rule; the owner answering someone else's card
  sees "Sahip olarak cevaplıyorsun"), carries its pictures and videos (`media`, served
  with the type the attachment route uses) and a hire's agent name only. Tabs, filters
  and order live in the address (`?tab=mine|all|history&room=&type=&urgency=&sort=`;
  a room page links `?room=<key>`); the list refreshes every 60 seconds. Keyboard: J / K
  move between cards, A and R ask first and send only on a second press or Enter (a
  held key never answers, also not on the card that takes its place), D opens the
  change note, Enter opens the decision's page and ? lists the keys. The right column
  shows today's count, rooms with open cards, why a card came to the viewer, the answer
  times and, for one filtered room, what that room decides.
  **Verdiğim kararlar** (`?tab=history&days=7|30|90`, read from
  `GET /companies/:companyId/decision-center?view=history&days=`, 1–90, default 30)
  lists the decisions the viewer gave, routed or not (cards replaced or expired without
  their choice, and questions in a direct chat, stay out), newest first: when, the
  question (to its page), the outcome, the room, the note and "what happened next" —
  work started, done, waiting (with what the blocked task waits for), asked again (a
  card asked after the answer waits on the task, or the approval itself was resubmitted
  after "change it"), waiting for a decision (an older open card, or one asked in
  parallel, waits on the task), task cancelled, not started yet, or no movement for more
  than 24 hours (a task update, a comment or a run that started counts as movement; the
  answer starts the clock; a blocked task waiting for a date still to come is not idle).
  No movement is yellow with the hours only after an approval, "change it" or an answer;
  after a plain no or a cancelled question it stays grey. A request for changes on an
  approval stays listed after the agent resubmits it: upstream then clears the
  approval's decider and note, so the history reads the person's choice from the
  approval routes' activity entries (`approval.approved`, `approval.rejected`,
  `approval.revision_requested`), shows it without the note and links the approval as
  asked again. Each row opens the task and asks the lead of the room doing the work in a
  direct chat (shown only to people who may chat; the row also names the lead).
  **Takipte** above the list holds the work approved in the last 30 days that is not
  finished yet, each task once, the longest idle first, whatever window the tab shows;
  a task counts only while the person's newest decision on it is an approval (after a
  later "no" or "change it" on the same task, such as a rejected new version, it leaves);
  the Building shows a chip "Takipte: N onayladığın iş 24 saattir hareketsiz" when
  N > 0. Both read the same 30-day history and refresh every 5 minutes (answering a
  card refreshes them at once). Questions and notes are shown as written (no run-secret
  redaction, as in the list; the decision's page redacts).
  Each decision, open or answered, also has a detail page
  (`/decision-center/:subjectKind/:subjectId`, read from
  `GET /companies/:companyId/decision-center/items/:subjectKind/:subjectId`): the card
  or how it ended (what was chosen; a withdrawn or expired card shows as closed), where
  it came from (task, parent, release or campaign, piece, the asking agent and its room
  lead), how it got here (assignment, earlier decisions on the task with their notes,
  the time running out, escalation), the pictures of the version the decision is about,
  up to 3 similar decisions of the last 60 days, the room's active rules and the task's
  5 newest comments by people. After a person approved their last 5 decisions of one
  room and type, the page suggests a standing rule that leaves the type to the room; it
  is saved only when they confirm, "Not now" holds until a new run of approvals, and it
  is never offered for budget, pricing, legal and privacy, access and security, or a
  question, task or card about a store submission, release, deploy or device test.
- **Roadmap** (`/roadmap`). Releases (product + platform + version) and campaigns,
  with status, dates, a checklist per platform, tasks with a one-line summary each,
  release notes and a version history per product (`/roadmap/versions/:projectId`).
  Every release is mirrored as a task label, so the task list filters by release.
  The roadmap page (UX list B2–B5) reads `GET /companies/:companyId/roadmap?include=tasks&tz=<zone>`:
  a release without a room of its own shows its product's room (`departmentSource`);
  an undated release is drawn on the timeline with dates estimated from its tasks
  (`schedule`, marked as estimates; the start is the day its work began, the target
  comes from its own pace, else the product's, and waits for a dated wait); each release
  row shows its flow (planned → building → test → review → store → live), its tasks
  (`taskList`, open first) and what its blocked tasks wait for (`waiting`). Under the
  timeline, **Sürüme bağlanmamış işler** lists per product the open tasks in no release
  (`unassignedTasks`, highest priority first); **Sürüme koy** puts one into the chosen
  release with one click (`PUT /issues/:id/roadmap-item`), the notice's **Geri al** takes
  it out again within 10 seconds (only while the task is still in that release), and
  **Daha fazla göster** (the list starts with 5 per product) first shows the rest of the
  first 25, then reads 25 more per click (`GET /companies/:companyId/roadmap/unassigned`).
  Names are given only to callers with company-wide read access; others get the counts.
  Moving released releases out of the roadmap waits for the owner's answer.
- **Release work rules.** Finished release work is `done`, not `blocked`; a blocked task
  says what it really waits for (see [Release rules](#release-rules)).
- **Creative pipeline** (`/creative`). Creative pieces and design proposals are tasks
  with a brief, versions, comments pinned to a video second or a picture point, a
  decision card per version, the release or campaign they are for, product design
  screens and performance numbers against targets.
- **Agent work** (`/agent-work`). A read-only view of what each agent does now, its
  last 12 hours, its queue and waits, and where work waits in the company flow.
  Every agent is shown, in the owner's room order (each room's lead first), with a
  one-line state (working, in line, waiting or idle). Each queued run says why the agent
  woke ("TES-12 bitti, devam ediyor", "Yeni görev atandı", "Ayşe yorum yazdı") and its
  place in line ("Yerlerin hepsi dolu (2/2)", "5. sırada"); each blocked task says what it waits
  for (a task with its number, holder and status, a release, a decision, a person, a
  device, a date, an account limit; "unblocked" when every blocker finished and it waits
  for the agent's turn; "no reason written" otherwise); each agent says how many of its
  tasks sit in the backlog, not started yet, and today's timeline adds its next work to
  the right of "now" as an estimate. Source: `GET /companies/:companyId/agent-work`
  (`state`, `stateReason`, `wake`, `queuePosition`, `blocked`, `notStarted`, `estimate`,
  `plan`, `planTotal`; see the OpenAPI description). The place in line repeats queue
  dispatch's order (`dispatchOrder` in `server/src/services/agent-work.ts`, mirroring
  `heartbeat/queue.ts`); `server/src/__tests__/heartbeat-agent-work-queue-order.test.ts`
  feeds the same queued runs to both and fails when they differ. It does not model the
  worktree cutoff (a filter, not an order) or the short workspace-finalize barrier of a
  blocker that just finished; a run whose task still waits for an unfinished task is shown
  last and is cancelled by dispatch instead of started. The page reads a run's task from
  its task column first, then from its context; dispatch reads only the context. The suite
  includes a run whose task is only in its context (both rank it by that task); every
  insert path writes the column from the context, so a column naming another task than
  the context is not expected and not tested.
- **Agent permissions.** Owners and admins give an agent its own key for an outside
  system (built-in or defined by the company) with limits and an expiry, check,
  renew and take it back. Every run of the agent gets a summary of what it holds.
  Pages: the agent's **Permissions and connections** tab
  (`/agents/:agentId/permissions`) and **Settings → Agent permissions**
  (`/company/settings/agent-permissions`).
- **Languages.** The fork pages are in Turkish and English; each person picks a
  language in the account menu. The server stores people-facing refusals in Turkish
  and adds a stable `code` (and `details.params`) so the UI words them in the
  viewer's language. A task's status has one name on every fork page (core.json
  `taskStatus.*`, read through `ui/src/components/departments/task-status.ts`):
  Başlatılmadı, Yapılacak, Yapılıyor, İncelemede, Bekliyor, Bitti, İptal; "Sırada" is
  kept for a run waiting in line.

**Run brief.** Every run of an agent, task runs and timer runs alike, gets one text in
its task brief (the native runner: in its connection instructions): its permission
summary (`## Yetkilerin`) and the active standing rules of each room it works in or
leads (`## Odanın kalıcı kuralları`, grouped by room, newest last; at most 30 rules and
about 4000 characters of whole rules; when cut, every room keeps its heading with the
number of its rules left out, and the text points to `GET /companies/:companyId/departments`).
Its intro says no rule lifts the fixed limits (money, deleting in production, scaling up,
privacy, new access, App Review submission and the store release always need a decision).
Switched-off rules are not sent; an agent with neither permissions nor rules gets
nothing. The text holds no clock, so it
changes only when a permission or a rule changes; `GET /agents/:agentId/integrations/brief`
shows it exactly. Source: `server/src/services/agent-integration-run-brief.ts` and
`server/src/services/departments/room-rules-brief.ts`.

## Data (migrations 0385–0388)

All tables carry `company_id`; no upstream table changes. 0387 and 0388 also add
columns to fork tables of 0385 (the rows that name a column).

| Migration | Table | Holds |
| --- | --- | --- |
| `0385_curved_nebula` | `departments` | Rooms: key (unique per company), name, colour, lead agent, order, archive time. |
| | `department_members` | People of a room and their role (`decider` or `member`). |
| | `department_agents` | Agents of a room; an agent sits in one room. |
| | `department_projects` | Products of a room; a product belongs to one room. |
| | `department_decision_categories` | Which room decides each category (one room per category). |
| | `department_standing_rules` | Standing rules; `archived_at` switches one off. |
| | `decision_routes` | One per routed question or approval: room, category, card, urgency, deadline, deciders, escalation; `outcome` added in 0387. |
| | `roadmap_items` | Releases and campaigns: status, dates, checklist (JSON), metadata (platform), dependency; `issue_label_id` added in 0387. |
| | `roadmap_item_issues` | A task in a release or campaign, with its one-line summary; at most one of each kind per task. |
| | `creative_items` | A creative piece or design proposal; one per task. |
| | `creative_versions` | Numbered versions with attachment, stage, note and decision card. |
| | `creative_comments` | Comments with video second or picture point. |
| | `design_screens` | A product's screens: current picture, version label, last proposal. |
| | `performance_metrics` | Numbers of a campaign or creative piece, with target and period. |
| `0386_tidy_gideon` | `agent_integration_grants` | An agent's permission for a system: status, limits, secret ids, expiry, last check; one active per agent and system. Never a value. |
| `0387_luxuriant_wallow` | `company_integration_definitions` | Systems a company defines: `custom-<slug>` key (never reused), variables, steps, recommended limits, renewal days. |
| | `issue_wait_reasons` | What a blocked task waits for: kind (`task`, `person`, `device`, `date`, `other`), note, until, person. One per task. |
| | `roadmap_release_notes` | The internal note (`locale` '') and one store text per language, each `draft` or `approved`. |
| | `decision_routes.outcome` | `approved`, `rejected`, `changes_requested`, `answered`, `expired` or `cancelled`. |
| | `roadmap_items.issue_label_id` | The task label that mirrors a release. |
| `0388_complex_multiple_man` | `project_design_roles` | One per product: the designer and builder agents, the decision type of its designs (`design` or `technical`) and its design site. The coordinator is not stored. |
| | `creative_items.design_screen_id` | The screen a design proposal changes (design pieces only); at most one open proposal (brief to revision) per screen. |
| | `creative_items.build_issue_id` | The build task an approval opened; set once. |

Key values for agent permissions are company secrets (encrypted, versioned, with
access events) bound to the one agent; the grant row keeps only their ids.

## API

The routes are in `/api/openapi.json` (tags `departments`, `roadmap`, `creative`,
`agent-work`, `agent-integrations`), so native agents find them with `search_api`.
Source: `server/src/routes/departments.ts`, `release-work.ts`, `releases.ts`,
`agent-work.ts`, `agent-integrations.ts`; types and validators in
`packages/shared/src/departments.ts`, `release-work.ts`, `releases.ts`,
`agent-work.ts`, `agent-integrations.ts`.

| Area | Main routes |
| --- | --- |
| Rooms | `GET/POST /companies/:companyId/departments`, `POST …/departments/setup`, `GET …/departments/setup-preview`, `GET …/departments/settings`, `PUT …/departments/order`, `GET /organization-presets`, `PATCH /departments/:id`, `PUT /departments/:id/members` · `agents` · `projects` · `categories`, `GET /departments/:id/archive-blockers`, `POST /departments/:id/archive`, `GET /departments/:id/open-work`, `PUT /companies/:companyId/decision-category-routes`, `POST /departments/:id/standing-rules`, `PATCH /department-standing-rules/:id` |
| Waiting work | `GET /departments/:id/flow-waits` (one room), `GET /companies/:companyId/flow-waits` (every room, each task once); see [Room counts and waiting work](#room-counts-and-waiting-work) |
| Kararlarım | `GET /me/decisions/counts` (every company's count, read by the menus once a minute), `GET /me/decisions?for=` (the whole list; `for`: an owner reads another member's list, read-only); see [Kararlarım](#kararlarım-one-persons-decisions-in-every-company) |
| Decisions | `GET /companies/:companyId/decision-center?view=mine\|all` (`issueId`: one task's questions only), `GET /companies/:companyId/decision-center?view=history&days=` (the viewer's own decisions and what happened since), `GET /companies/:companyId/decision-center/items/:subjectKind/:subjectId`, `GET /issues/:id/decision-outcomes`; questions and approvals keep the upstream routes, with `decisionCategory`, `decisionCard`, `decisionUrgency`, `decisionDepartmentKey`, and `decisionChangesRequested` on reject |
| Roadmap | `GET /companies/:companyId/roadmap` (`include=tasks` names tasks for company-wide readers; `tz` sets the day for estimates), `GET /companies/:companyId/roadmap/unassigned?projectId=&offset=` (a product's open tasks in no release, 25 at a time), `POST /companies/:companyId/roadmap-items`, `GET/PATCH /roadmap-items/:id`, `GET /release-templates`, `GET /issues/:id/roadmap-items`, `PUT /issues/:id/roadmap-item`, `PATCH /roadmap-items/:id/checklist/:stepKey` |
| Release work | `GET /companies/:companyId/issue-release-tags?issueIds=`, `PUT/DELETE /issues/:id/wait-reason`, `PATCH /issues/:id` with `waitReason`, `POST /companies/:companyId/release-labels/sync` |
| Release notes | `GET /roadmap-items/:id/release-notes`, `POST …/release-notes/internal/generate`, `PUT …/release-notes/internal`, `PUT/DELETE …/release-notes/store/:locale`, `POST …/store/:locale/approve`, `GET /projects/:id/version-history` |
| Creative | `GET/POST /companies/:companyId/creative-items`, `GET/PATCH /creative-items/:id`, `POST /creative-items/:id/versions`, `PATCH /creative-versions/:id`, `POST /creative-items/:id/comments`, `GET/POST /companies/:companyId/performance-metrics`, `GET /projects/:id/design-screens`, `POST /companies/:companyId/design-screens`, `PATCH /design-screens/:id` |
| Design revisions | `PUT /projects/:id/design-roles`, `GET /design-screens/:id`, `POST /design-screens/:id/comments`, `GET /issues/:id/creative-item`, `POST /creative-items/:id/build-task`, and `decisionCard` on `POST /creative-items/:id/versions`; see [Design revisions](#design-revisions) |
| Agent work | `GET /companies/:companyId/agent-work?dayStart=` |
| Agent permissions | `GET /integrations/catalog`, `GET /companies/:companyId/integrations/catalog`, `GET /agents/:agentId/integrations` (+ `/brief`, `/events`), `GET /companies/:companyId/agent-integrations`, `POST /agents/:agentId/integrations/:key`, `POST /agent-integrations/:id/test` · `rotate`, `DELETE /agent-integrations/:id`, `GET/POST /companies/:companyId/integration-definitions`, `PATCH /integration-definitions/:id`, `POST /integration-definitions/:id/archive` |

Common answers: a malformed or unknown id, or a row of another company, is 404
`not_found` before any database read; a malformed id filter is 400 `invalid_id`.
Reads that name tasks across a room, a release or the company (a room's open work
and waits, a release's detail, the creative board, a product's design proposals,
release tags) keep upstream's company-wide boundary
(`server/src/routes/departments-read-boundary.ts`): a key scoped to one task or test
(task bridge, skill test) gets 403 `scoped_key_denied`, and a caller outside
`company_scope:read`, such as a low-trust agent, gets 403 `task_list_access_denied`
(`flow_waits_access_denied` on the waits). Within them, tasks the caller may not read
are neither listed nor counted.
Routes that change a task (putting it into a release or campaign with
`PUT /issues/:id/roadmap-item`, creative pieces and their versions) check the task
itself: a task the caller may not read answers 404 like a missing one, and one they may
read but not change 403 `issue_write_denied`. For `PUT /issues/:id/roadmap-item` the
route keeps the read and write checks itself, so those two hold whatever the mount order
(`server/src/__tests__/departments-roadmap-item-access.test.ts`: a private task, a
low-trust agent outside its boundary or reading only through a mention, task-bridge and
skill-test keys, a viewer and other companies). The release-work router checks the same
first in the app and adds the agent run lock (another agent's task while its run works
on it, 403 `issue_write_assignee_run_lock`), which only that router checks
(`release-work.test.ts`); `server/src/app.ts` must keep it mounted before the departments
router, and the access suite's last test checks that order.
Every change writes an activity entry (`department.*`, `decision.routed`,
`roadmap_item.*`, `issue.roadmap_item_set`, `issue.release_changed`,
`issue.wait_reason_*`, `creative_item.*`, `design_screen.*`, `design.build_task_*`,
`project.design_roles_set`, `performance.recorded`, `agent.integration.*`,
`company.integration_definition.*`).
Agents reach these routes through the bridge allowlist on sandbox, SSH-runner and Mac
Fleet runs: the run's callback bridge forwards only the routes on
`DEFAULT_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST`
(`packages/adapter-utils/src/sandbox-callback-bridge.ts`, its Fork block, 2026-12-01), which
lists the routes the skill's references (`agent-chat.md`, `release-work.md`,
`design-work.md`) and the room role texts tell agents to call, and none of the routes for
people; a route newly documented for agents is added there too
(`sandbox-callback-fork-routes.test.ts` reads the references).

## Setting up and changing rooms

**Settings → Rooms** (`/company/settings/rooms`, Turkish "Odalar", "Odalar ve kararlar" before
2026-12-03; `ui/src/pages/departments/RoomSettings.tsx`) is where the owner builds the structure of
plan §3–§4 without API calls. Company owners and admins (and instance admins, the local board)
change it. A room's Sorumlu (an active decider who is not a viewer) changes that room
(`manageableRoomIds` in `GET …/departments/settings`): its name, description and colour, its lead
agent (an agent of this room or of no room), its agents and products that are in no other room,
who its agents report to, and its rules. Opening, ordering and archiving rooms, a room's people,
its decision types and moving an agent or a product from another room stay with owners and admins
(403 `room_manage_forbidden`, `room_agent_in_other_room`, `room_project_in_other_room`). Every
other member of the company sees the page read-only, with a sentence saying so.

- **No rooms yet:** a preview of the `app_company` preset from
  `GET /companies/:companyId/departments/setup-preview` (rooms, the decision types of each, who
  would decide each type right after — the owners, as nobody is chosen yet — and the answer
  times). **Set up the rooms** applies it after a confirmation (`POST …/departments/setup`);
  **Add a room** starts with a single room instead. The preview changes nothing; for a company
  with rooms it also says which preset rooms are kept or reopened and which types would move.
- **Rooms:** the rooms in order (up and down: `PUT …/departments/order`, every active room
  once), **Who decides what** (one row per decision type: room, deciders, what happens without
  an answer; from `GET …/departments/settings`, the same rule the router uses), the fixed answer
  times, and the archived rooms with **Open again** (`PATCH /departments/:id` `archived: false`).
  People a room names who do not count (they left the company, or are viewers named as
  deciders) are flagged in the table and on the room's row (`skippedDeciders`,
  `skippedRoomPeople`).
- **One room** (`?room=<id>`): name, colour (a fixed palette, `DEPARTMENT_COLOR_PALETTE`),
  description and place; each company member as **Decider**, **Member** or not in the room,
  with their company role for owners and admins (`memberRoles`; a viewer cannot be a decider,
  and a room without deciders sends its decisions to the owners, both said on the page); the
  lead agent and the agents; the products; the decision types it decides; a link to its Rules
  tab; **Archive the room**. **Save** sends only what changed, in this order: details (the lead
  first; a new lead alone sends no agent list, as the server places it), people, agents,
  products, types, place. If a step fails, the steps before it stay saved and the page says
  which. Leaving with unsaved edits asks first (links and reload; not the browser's back
  button), and archiving waits until the edits are saved or dropped.
- **Archiving** reads what the room holds from the server first
  (`GET /departments/:id/archive-blockers`: types, agents, products, open releases and campaigns,
  open tasks, pending decisions) and offers **Archive anyway** only after showing that list.
- The first room (set up from the preset or added alone) switches on routing and the card rules
  for the company; both dialogs say so.

Rules the server keeps (and the page explains before saving):

1. A new room without a `key` gets one from its name ("Müşteri hizmetleri" →
   `musteri-hizmetleri`, `-2`, `-3`… when taken) and goes after the last room.
2. An agent works in one room. A room's lead works in it: setting a lead adds it to the room's
   agents (taking it out of any other room), `PUT …/agents` keeps the lead even when left out
   (`leadKept` in the activity entry), and an agent that leads another active room cannot join
   or lead this one (409 `agent_leads_other_room`, `details.params` names the room).
3. Each decision type belongs to one active room. `PUT /departments/:id/categories` sets a
   room's types: a type of another room moves here (the activity entry lists `moved` with the
   room it left); a type taken off has no room, so its questions go to the owners. An archived
   room takes no types (409 `department_archived`).
4. People must be active members of the company (422 `member_not_active`), agents and products
   of the company (422 `agent_not_in_company`, `project_not_in_company`). A person whose company
   role is `viewer` answers nothing, so it may be a member but not a decider (422
   `decider_cannot_decide`, `details.params.names`). Deciders who left the company or are viewers
   (older data, or a role changed later) do not count: the router skips them, so a room with no
   other decider sends its decisions to the owners.
5. Archiving (`POST /departments/:id/archive`, or `PATCH` `archived: true`) needs an empty room:
   no decision types, agents, products, open releases or campaigns of the room, open tasks or
   pending decisions; otherwise 409 `department_not_empty` with `details.blockers`. The page asks
   to move the decision types first and lets the rest be archived anyway (`force: true`): the
   agents and products stay attached and come back when the room is reopened, pending decisions
   stay with their deciders, and the types are left without a room (`releasedCategories`). A
   reopened room gets no types back, and no lead that now leads or works in another room (`leadCleared`).
6. The answer and escalation times (24/48 hours, urgent 2/4) are the same for every room and are
   not stored per room; the page shows them read-only.
7. The agent tree lives in the rooms: see [The agent tree](#the-agent-tree).

Activity: `department.created`, `department.updated`, `department.members_set`,
`department.agents_set`, `department.projects_set` (with the previous lists, and the rooms agents
and products left), `department.categories_set`, `department.reordered`, `department.archived`,
`department.preset_applied`, `department.agent_manager_set`. Changes that move agents in the tree
by themselves carry `managerChanges` (`[{ agentId, from, to }]`) in the entry of the change that
caused them. A request that changes nothing (the same people, agents, products, types or order,
or a `PATCH` whose fields equal the stored ones) writes no entry.

## The agent tree

Owner decision 2026-12-03: who an agent reports to (`agents.reportsTo`) is managed in the rooms,
not apart from them. The rule, kept by the server (`managerRuleProblem` in
`server/src/services/departments/departments.ts`):

- An agent of a room reports to an agent of the same room. Only while the room has no lead agent
  may it report to nobody.
- A room's lead agent reports to another active room's lead agent, or to nobody (in VPNProjects
  the Project Manager leads Yönetim and reports to nobody; the other leads report to it).
- An agent in no room, and every agent of a company without rooms, is not limited.

Where it changes: the room page's Ajanlar tab shows the tree and, for owners, admins and the
room's Sorumlu, a "Kime bağlı" choice per agent
(`PUT /api/departments/:id/agents/:agentId/manager` `{ reportsTo }`; 422
`room_agent_manager_outside_room`, `room_agent_manager_required`, `room_lead_manager_not_lead`;
404 `agent_not_in_room`; activity `department.agent_manager_set`). The agent page shows the
manager with a link to the room. `PATCH /api/agents/:id` judges a new `reportsTo` by the same rule
(the same 422 codes), and only when it changes, so a form that sends the current manager again
still saves. The agent service then checks the company and reporting loops.

What happens by itself (applied through the agent service, logged as `managerChanges`):

- `PUT …/agents`: an added agent whose manager is outside the room reports to the room's lead
  agent; agents left with a manager in another room (because their manager left this room, or came
  here from their room) report to their own room's lead agent.
- A new lead agent (`PATCH …` `leadAgentId`, or a new room with a lead): it takes the previous
  lead's manager when that fits the rule, else keeps its own when it fits, else reports to nobody;
  the previous lead, when it stays in the room, reports to the new one; lead agents of other rooms
  that reported to the previous lead report to the new one; agents of the room the new lead left
  that reported to it report to that room's lead agent.
- Existing trees are not rewritten: only the agents a change touches move.

## Room counts and waiting work

**A room's tasks.** A room's open-task count (its card on **Building** and its page),
its open work by priority and its waits read the same tasks
(`server/src/services/departments/room-scope.ts`): tasks of its products, tasks of its
agents, and tasks linked to its open releases and campaigns (items assigned to the
room, items of its products that have no room and, for the room that decides
marketing, every campaign; archived, released, finished, stopped and cancelled items
do not count). A task can count in two rooms; the company totals count it once. Hidden
tasks and chats are not work, and tasks the viewer may not read are not counted.

**Waiting work** (plan §7.12). Approved work goes straight to the
agent who builds it, so work that nobody picks up is shown as a wait. Each room page has
a "Bekleyen işler" card, and **Agent work** has the company totals in its rail. Both
come from `GET /departments/:id/flow-waits` and `GET /companies/:companyId/flow-waits`
(`server/src/services/departments/flow-waits.ts`), with two lists:

- **Unassigned** ("Sahipsiz işler"): the room's open `backlog` and `todo` tasks with no
  assignee at all (no agent and no person).
- **Held by the coordinator** ("Koordinatörde bekleyen işler"): open `backlog` and
  `todo` build tasks (linked to an open release or campaign) assigned to the room's
  lead agent that have not moved for more than 24 hours
  (`DEPARTMENT_COORDINATOR_IDLE_HOURS`).

Each list gives its count, the start of the longest wait and the five longest waits
(`?limit=` up to 50 names more: the card's **Show all**; the company lists give each
room's count instead). Board users of the company and
agents with company-wide read access may call them; a scoped key gets 403
`scoped_key_denied` and a low-trust agent 403 `flow_waits_access_denied`.

How "since" is measured: the task row keeps no assignment or status time, so a wait
starts at the later of the task's creation and its last change in the activity log
(`sinceBasis`: `created`, `assignee_changed` or `moved`). A change counts when an
`issue.updated` entry shows the field really changed (assignee; for the coordinator
list also status), on a hand-off or reassignment that changed hands, on a checkout or
release, and for the coordinator list on the restored root of a tree restore. Comments
and other edits never count. Known limit: a change that wrote no activity entry of its
own is not seen (tasks below the root of a tree restore, and any write that logs
nothing), so such a wait counts from the creation or the last logged change and can
look longer than it is.

## The room's Bilgiler tab

Owner decision 2026-11-30. Every room page has a "Bilgiler" (Info) tab (`?tab=info`),
right after the overview and before a room's own tabs (Kreatif hattı, Para), so it sits
in the same place in every room. Its blocks come from the room's own data
(`roomInfoBlocks` in `ui/src/components/departments/rooms/info/room-info-model.ts`), so
the same code serves every company; a room that matches none shows a short empty state.
Each block reads an existing API under that API's own role rules; the tab adds no route.

- **Bağlantılar ve veriler** (the room that decides `marketing`): one card per automatic
  Finans source (server pull or device push) with its service, product, how its data
  arrives ("Sunucudan", or "Mac'ten": the app's own Mac, never a shared server), status
  and last data day. Owners read `GET /sources` and each source's last 30 complete days
  from the `GET /entries` totals (income and spend). Marketing deciders read the
  `sources` list of `GET /returns` (status and last data day; service and product are
  read back from the server's own "<service> · <product>" names, an owner-typed name
  stays as it is), and since 2026-11-30 the AppsFlyer sources of `GET /attribution`
  (Getiri lists only money sources). Owner request 2026-11-30 ("Projelerde zorunlu
  olmasın ama eklenmek istediğinde bildirilsin"): every marketing service the company
  has not connected (Adapty, Apple Ads, AppsFlyer; no source of it, or a source never
  connected) is an optional connection, a neutral "İsteğe bağlı · bağlı değil" card
  (never "Eksik", a warning or a count) with the service's "Nasıl bağlanır?" guide;
  owners get "Bağla" (Kaynaklar's "Kaynak ekle" on that service, or the source's own
  flow) and marketing deciders "Bağlanmasını iste", which opens the owners' connection
  card (`POST /connection-requests`; doc/business-finance.md §7.7). A service Finans
  adds later shows from the company's own sources.
  Readers of returns also get Getiri's ad spend and 30-day return tiles. Links: Getiri,
  Kampanyalar (Getiri's campaign list, `?mapping=1`) and, for owners, Kaynaklar. People
  without a Finans role get one line saying who sees this; Finans off is said as such
  (also when `GET /returns` answers 409 `business_finance_disabled`).
- **Ürün sürümleri** (a room with products): per product the live version (the newest
  release with status `released`) and the next release (title, status, target day) from
  `GET /roadmap`, with the platform (`metadata.platform`) and a server release's rollout
  ("45/45 node" from `metadata.rollout = { done, total, checkedAt }`, read defensively).
  Links: the room's roadmap, each release and `/roadmap/versions/:projectId`.
- **Tasarım ve video sırası** (a room that decides `creative` or `design`): the open pieces
  of the creative pipeline by stage, how many wait for a decision, and the piece that has
  waited longest since it entered the line (stages brief to final); a link to `/creative`.
- **Kâr-zarar ve bekleyen kararlar** (the management room: the room that decides
  `budget`, else the room that decides `strategy`): this month's income, spend and
  profit from `GET /summary` for owners only (others get one line saying so), and the
  decisions waiting in the room, in the company and for the viewer, from the Decision
  Center's counts, each with its link.

## Who may do what

Company access comes first: read-only viewers never write, and agents never reach
another company.

| Action | Owner or admin | Room decider | Other member | Agent |
| --- | --- | --- | --- | --- |
| Read rooms, roadmap, release notes, creative work, agent work | yes | yes | yes | yes¹ |
| Set up rooms, their people, category routing, order, archive (and read what blocks an archive); move an agent or a product between rooms | yes | no | no | no |
| Change one room: name, description, colour, lead agent, agents and products of no other room, who its agents report to (Fork 2026-12-03) | yes | own room | no | no |
| Read Settings → Rooms and decisions (who decides what, preset preview) | yes (with company roles) | yes (read-only) | yes (read-only) | no |
| Be a room's decider | yes | — | yes, except viewers | no |
| Write, switch off or on a room's standing rules | yes | own room | no | no (reads active rules) |
| See the Decision Center | yes | yes | yes | no |
| Answer a routed decision (one rule: the category's room, else the owners) | owners² | own decisions | no | no |
| Cancel, skip or (as a person) withdraw a routed question | owners² | own decisions | no (only withdraw one they asked) | cancel and skip: no (board-only routes); withdraw: the agent that asked or the assignee |
| Create and change releases and campaigns, tick checklist steps | yes | yes | yes | yes¹ |
| Put a task into a release, set what a blocked task waits for | with task write access | same | same | same |
| Draft and write release notes | yes | yes | yes | yes¹ |
| Approve a store text | owners² | deciders of the release's room | no | no |
| Remove a store text, run the release label sync | yes | yes | yes | no |
| Create and change creative pieces (from `final` on: the piece's deciders, owners or admins, the assigned agent³) | with task write access | same | same | same |
| Read agent permissions | yes | yes | yes | no |
| Give, check, renew, take back permissions; define systems | yes | no | no | no |

¹ Agents with company-wide read access; low-trust agents and task-bridge or
skill-test keys are refused where the route says so, and always on room-, release-
and company-wide task reads (see [API](#api)). ² Active company owners; an
admin who is not an owner answers only as a decider. In `local_trusted` mode the
implicit local board answers every routed decision. ³ The assigned agent moves a
piece into `final`, `live` or `measuring` from any other stage only after a person
approved its newest version (403 `creative_stage_needs_approval`).

## Direct chat and the chat lane

Plan §7.13 (decision 28) with §7.12: management asks the project manager, a room
lead or any agent a question in Agent Chat and gets the answer without waiting
behind the agent's normal work. Creating a task by hand stays as it is.

**The lane rule.** Queue dispatch (`server/src/services/heartbeat/run-lanes.ts`)
derives it from stored rows on every pass, never from wake payloads or context
flags. A queued or running run is a chat-lane run when both hold:

1. its wake request (`heartbeat_runs.wakeup_request_id`) was requested by a person
   (`agent_wakeup_requests.requested_by_actor_type = 'user'`);
2. its task (`heartbeat_runs.issue_id`, else the UUID in `context_snapshot.issueId`),
   read in the run's own company, is the agent's own chat (`conversation_agent_id`
   is the agent and `conversation_user_id` is set), a design or creative piece the
   agent holds (a `creative_items` row with that `issue_id`, and the task's assignee
   is the agent), or a request on the Talepler board that the agent holds
   (`origin_kind = 'human_request'`; fork, 2026-12-04, see [requests](requests.md)).

Everything else is normal: timer runs, assignments and comments by agents, system
and automatic retries, finished-task deliveries to a chat (`chat_task_completed`)
and the review and approval wakes of build tasks. A promoted deferred message keeps
its original wake row and stays in the lane. A person's message merged into a run a
system wake queued stays normal (accepted edge case). Any person's message counts, not
only management's: a company member who chats with an agent in `/chats` gets the lane
too (accepted). The entry points below are for management only, and the slots bound
the effect: a member's turn can hold the chat slot, and a decider's turn then waits for
the next chat slot or a normal slot, still ahead of the agent's normal work.

**Slots.** Chat-lane runs go first in the agent's queue, oldest first; the rest keep
today's order. An agent may have chat slots on top of its "at most N runs at once"
limit: a chat-lane run takes a free chat slot first, then a normal slot; a normal run
only takes a normal slot. An agent never runs more than its limit plus its chat
slots. The policy (`server/src/services/departments/chat-lane.ts`) gives a
**coordinator** (an agent with role `pm`, or the lead agent of an active room) 1 chat
slot by default: its chat turns are short, it answers and hands work on. **Every other
agent gets none by default**: a person's turn (a chat, or a comment on a design or
creative piece it holds, which is full revision work) still goes first in its queue
but waits for one of its normal slots, so its peak of parallel runs stays at its
limit. There are no lanes at all in a company without rooms (dispatch then runs
today's code path unchanged) or for a runner provider that holds one external turn
(`openai_dot`, `grok_bot`, `muse`).

**Override.** Operators set `runtimeConfig.heartbeat.maxConcurrentChatRuns` (floored
and clamped to 0–2; a missing or non-numeric value means the default above) with the
existing agent PATCH: 0 takes a coordinator's slot away, 1 or 2 gives another agent
slots. That PATCH replaces the whole `runtimeConfig` (its account binding, Codex
fallback and heartbeat settings too), so read the agent first and send its current
`runtimeConfig` back with the one key added:

```sh
CONFIG=$(curl -s "$PAPERCLIP_API_URL/api/agents/$AGENT_ID" -H "$AUTH" \
  | jq '.runtimeConfig | .heartbeat.maxConcurrentChatRuns = 0')
curl -X PATCH "$PAPERCLIP_API_URL/api/agents/$AGENT_ID" -H "$AUTH" \
  -H 'content-type: application/json' -d "{\"runtimeConfig\": $CONFIG}"
```

With 0 a person's turn still goes first but uses a normal slot only. There is no UI
control in this release.

**Before the deploy (rollout steps).** Two steps go into the release plan, each with
the owner's decision:

1. **Coordinators' extra run.** The default chat slot raises a coordinator's peak of
   parallel runs by one in a company with rooms: a project manager limited to 1 run at
   once can run 2 while a person waits. Every other agent keeps its peak (no chat slot
   by default), so BackendEngineer, the Mac agents (SecurezoneiOS, SecurefieldiOS) and
   the designers need no override unless the owner wants to give one. For each
   coordinator, decide with the owner and set the override to 0 where one more run
   does not fit: a runner slice or memory sized for its current limit, a Mac device,
   or a workspace another of its runs edits. List the agents of every company with
   rooms, with their role, whether they lead a room, their limit and override, before
   and after setting the overrides:

   ```sql
   select c.name as company, a.name as agent, a.role, a.adapter_type,
          exists (select 1 from departments d
                  where d.lead_agent_id = a.id and d.archived_at is null) as leads_a_room,
          a.runtime_config->'heartbeat'->'maxConcurrentRuns' as max_runs,         -- null: 1
          a.runtime_config->'heartbeat'->'maxConcurrentChatRuns' as chat_override -- null: 1 for role pm or a room lead, else 0
   from agents a
   join companies c on c.id = a.company_id
   where a.status <> 'terminated'
     and exists (select 1 from departments d
                 where d.company_id = a.company_id and d.archived_at is null)
   order by c.name, a.name;
   ```

   After the deploy, `GET /api/companies/{companyId}/agent-work` gives each agent's
   effective `chatLaneSlots` (the "Sohbet x/y" meter on `/agent-work`): 1 for a
   coordinator, 0 for every other agent, for an override of 0 and for a single-turn
   provider.
2. **Agent Chat flag.** Every entry point below shows only while the instance's
   experimental **Agent Chat** flag (`enableAgentChat`, Settings › Experimental) is on,
   and it is off by default. Check it in production's instance settings
   (`GET /api/instance/settings/experimental`). It is instance-wide: turning it on
   opens `/chats` for every company on the instance, not only the one with rooms, so
   turn it on only with the owner's agreement. While it is off, Building shows the
   owner and admins a short note in place of "Proje yöneticisine sor" that says why
   nobody can ask from there.

**Gates that stay.** `claimQueuedRun` stays the single gate for chat-lane runs too:
agent invokability, budgets, the daily run cap (chat turns count toward
`maxDailyRuns`), pause and tree holds, AI-account and device waits (no failover),
dependencies, the Agent Chat flag, the issue execution lock (one turn per chat at a
time) and deferred promotion. A run started on a chat slot gets the run event
"Started in the chat lane: a person is waiting for this turn." (`payload.lane:
"chat"`).

**Entry points.** In a company with rooms, with Agent Chat on (rollout step 2), the
owner, admins (a `local_trusted` board counts as the owner) and the deciders of any
room see:

- **Building:** "Proje yöneticisine sor" in the right rail (at the top of the page
  when it is one column). It talks to the lead of the room that decides `strategy`,
  else to the only project manager; it posts the question into the person's chat and
  opens it. "Tüm sohbetler" goes to `/chats`.
- **Room page:** "<lead> ile sohbet" in the header when the room has a lead.
- **Room page, Agents tab:** a chat action on each agent row (at phone width in the
  agent's own cell, so it is on screen without scrolling the table).
- **Agent page:** "Sohbet" next to the agent's actions.

Each entry renders nothing while its data loads or fails. A paused or unapproved
agent's button is disabled with the reason; a terminated agent gets none. The chat
itself is the existing Agent Chat (`/chats/<agentRef>`), one per person and agent.
With Agent Chat off, the owner and admins see the note of rollout step 2 on Building
instead of the ask card; everyone else sees nothing.

**Chat rules.** In a company with rooms, the run brief of a chat turn (and only of a
chat turn) ends with `## Sohbet kuralları` (`departments/chat-brief.ts`), in one of two
fixed versions:

- a **coordinator** (role `pm`, or the lead of an active room): answer from project
  data, open a clearly requested task in the same turn and assign it straight to the
  agent who builds it, start a design change in the screen's chat
  (`POST /api/design-screens/{screenId}/comments`), link what was opened, change
  nothing in Ask mode;
- **every other agent**: answer from project data, open or assign no task and write in
  no screen chat; for new work name the room's coordinator and ask the person to write
  to it, for a design change point to the screen's chat. This keeps company rules that
  let only the coordinator create tasks (VPNProjects' role files since the 2026-10-04
  task cascade) true in chat turns too.

**Answer first (owner, 2026-11-30).** "Çok basit sorularda bile aşırı komplike düşünüp
çalışmaya başlıyor": every chat message used to start a full work run whose prompt
pushed toward work (upstream's chat directive, the wake text "continue the task", the
skill's heartbeat steps). Now, in every company (rooms or not):

- the wake prompt of a Paperclip chat turn (`conversationMode`, not an external chat)
  carries an "Agent chat answer-first contract" instead of "continue the task": a
  question gets a short answer from what the agent knows and only the reads it needs;
  explicit work ("do X") starts the normal way (a coordinator opens the task); work
  nobody asked for is proposed in two or three lines with a confirmation card
  (`packages/adapter-utils/src/server-utils.ts`);
- the task context puts `AGENT_CHAT_ANSWER_FIRST_PREAMBLE` before upstream's chat
  directive, so plans, hand-offs and approvals apply only when asked
  (`server/src/services/agent-chat-answer-first.ts`, `heartbeat/task-markdown.ts`);
- a chat turn of a Claude agent runs with at most 60 turns, 15 minutes and `medium`
  reasoning effort, never more than the agent's own settings; a chat's own overrides
  win, and `runtimeConfig.heartbeat.chatTurn` `{ enabled?, maxTurnsPerRun?, timeoutSec?,
  effort? }` tunes or switches this off per agent (`withAgentChatTurnLimits`);
- the chat rules read only what the answer needs and add the propose-with-a-card rule
  for coordinators; the skill (`SKILL.md` "Answer first", `references/agent-chat.md`)
  says the same.

A fast pre-answer by a small model before the run was left out on the owner's choice
(it would need an Anthropic API key).

`GET /agents/:agentId/integrations/brief` shows a normal run's brief, without this
part. The agent-facing guide is `skills/paperclip/references/agent-chat.md`.

**Agent work.** Each active run says its `lane`; each agent says its effective
`chatLaneSlots` (0 without rooms, for an agent that is not a coordinator unless
overridden, and for a single-turn provider). The normal meter
counts normal runs plus chat turns beyond the chat slots, a second meter reads
"Sohbet x/y", and chat-lane run cards carry a "Sohbet" badge. A queued chat-lane
task is flagged as waiting for a slot only when no slot of either lane is free.

**Measuring queued-to-started time in production.** A chat turn's wait is
`started_at - created_at` of its run. For one agent over the last day:

```sql
select r.id, r.created_at, r.started_at,
       extract(epoch from (r.started_at - r.created_at)) as waited_seconds,
       exists (select 1 from heartbeat_run_events e
               where e.run_id = r.id and e.payload->>'lane' = 'chat') as chat_slot
from heartbeat_runs r
join agent_wakeup_requests w on w.id = r.wakeup_request_id
join issues i on i.company_id = r.company_id
  and i.id::text = coalesce(r.issue_id::text, r.context_snapshot->>'issueId')
where r.agent_id = :agent_id
  and r.created_at > now() - interval '1 day'
  and w.requested_by_actor_type = 'user'
  and i.conversation_agent_id = r.agent_id
  and r.started_at is not null
order by r.created_at desc;
```

Compare the median of `waited_seconds` before and after the release; turns that
started on a normal slot (`chat_slot` false) show where the chat slots were all in
use.

## Release rules

1. **Done, not blocked.** A task whose change is in the release candidate and passed
   QA is `done`. It keeps its release tag ("Acme iOS 5.0.9 · In store review").
   Testing, store review and going live are steps of the release (its status and
   checklist), not of the task.
2. **Blocked says what it waits for.** `blocked` needs a blocking task, a pending
   question or approval, an unblock owner, or a `waitReason` (`task`, `person`,
   `device`, `date` with `untilAt`, `other`) in the same request; otherwise 422
   `blocked_needs_wait`. Leaving `blocked` removes the wait. The refusal's `error` is
   plain Turkish once the company has rooms; a company without rooms keeps upstream's
   English text, with the same code.
3. **No wait on the own release.** A task of a release cannot be blocked by a task of
   the same release, and the link path refuses the same situation (422
   `release_wait_is_not_blocked`). A real dependency inside one release keeps the
   waiting task `todo` with the blocker relation.
4. **Version label.** Product + platform + version, such as "Acme iOS 5.0.9". The
   roadmap link is the source; the release's task label mirrors it. Moving a task to
   the next release swaps the label and writes `issue.release_changed`
   ("5.0.8 → 5.0.9"). `POST /companies/:companyId/release-labels/sync` repairs drift.
5. **Release notes.** The internal note is drafted from the tasks' one-line summaries
   (what changed, for whom, task links, known risks) and replaces a written note
   only on request. Each store language has its own "What's New" text (at most 4000
   characters, 500 for Android); a decider of the release's room or a company owner
   approves it, and an edit sets it back to draft.
6. **Version history.** After release the notes stay as the product's version history.
7. **Server, backend, panel and web products (owner, 2026-11-30).** Every product of
   a company sits on the roadmap, not only the store apps; VPNProjects has
   "VPN-Node" (node software, one release per git tag: "VPN-Node 3.1.7") and
   "Control Center" (the panel, one release per F-step: "Control Center F4"). A web,
   backend, server or panel release never passes a store (`RELEASE_NO_STORE_PLATFORMS`,
   `releaseUsesStore` in `packages/shared/src/departments.ts`): `in_review` is refused
   (422 `release_no_store_review`, on create and on change), it has no store text (422
   `release_note_no_store`) and its page shows no store card. The platform is stored
   on every new release, also when the caller brings its own checklist.
8. **Rollout.** `metadata.rollout` `{ done, total, checkedAt?, source? }` (done ≤ total;
   null clears it) is how far a release has rolled out over its fleet. The agent that
   rolls it out keeps it after each stage from its own read (NodeOps for VPN-Node);
   the roadmap row and the release page show "32/45 sunucuda".
9. **Release day filled in by hand.** `releasedOn` (YYYY-MM-DD) on create or change sets
   the day a released release went out (stored at noon UTC). Board users only (403
   `release_day_person_only` for agents); 422 `release_day_needs_released`,
   `release_day_invalid`, `release_day_in_future`. Agents mark a release released on
   the day it ships.

Who keeps these up to date in VPNProjects (owner, 2026-11-30): Project Manager puts
every development task into a release of its product; NodeOps keeps the VPN-Node
rollout count and marks a version released at 45/45; PanelEngineer marks a panel step
released after its production deploy (rules in their role texts).

To move existing work that only waited for a release task, use
`scripts/fork/release-from-blocked.mjs`. It reads everything live, prints what it
would do, and changes nothing without `--apply`; every change goes through the API,
so it is in the activity log. Run it with a board key in `PAPERCLIP_API_KEY`.

## Design revisions

Plan §7.12 and §7.14 (decisions 27 and 29): every product screen and every creative or
design piece has a chat under it. A person's message wakes the designer directly,
never through the PM; the designer posts a new revision; every revision is kept and
listed; a decider's approval sends the design straight to the product's builder, the
designer checks the build and the coordinator approves it before release. Source:
`server/src/services/departments/design-screens.ts`, `design-roles.ts`,
`piece-comments.ts`, `decision-cards.ts`, `design-approval.ts`, `design-fix.ts`,
`design-brief.ts`, `design-history.ts` and the screen state in
`creative-extras.ts`; the page is `ui/src/pages/departments/ProductDesigns.tsx`
(`/designs/:projectId`); the agent guide is
`skills/paperclip/references/design-work.md`.

**Roles of a product** (`PUT /projects/:id/design-roles`, owners and admins): the
designer agent a screen message wakes, the builder agent an approved design goes to,
the decision type of its revisions (`design`: the creative room decides; `technical`,
for internal panels such as the Control Center) and the design site. The coordinator
is derived: the lead of the first active room (lowest order) that lists the product.
Screens are written by people of the company and by the product's designer agent;
any other agent gets 403 `design_screen_write_denied`.

**The chat** (`POST /design-screens/:id/comments`, people and agents such as the PM in
a chat; low-trust agents 403). Serialized per screen, the message goes to the screen's
open proposal (brief to revision) or opens one: a task "<product> · <screen>: düzeltme"
(a fix, the default) or "<product> · <screen>: tasarım değişikliği" (body `intent:
"change"`) for the designer (the caller needs `tasks:assign`; the caller is its
creator with its run, so a PM chat turn hands it off and hears back), and a design
piece in stage `revision` linked to the screen (`design_screen_id`). The message is
stored on the piece and copied to its task ("Tasarım sohbeti …"; "Kreatif sohbeti …"
on creative pieces), which wakes the assignee with `requestedByActorType` of the
author (`user` for a person). The designer's own message is stored only; a proposal
it opened gets the assignment wake. `POST /creative-items/:id/comments` takes the
same path; there an agent's comment is stored only. An open proposal whose task was
closed (done or cancelled) while its piece stayed open is over: the next message
cancels the piece (`creative_item.updated`, source `design_screen`), withdraws its
waiting cards and opens a new proposal. An open proposal the writer may not read
answers 403 `issue_write_denied` before anything is stored. `sourceItemId` and
`intent` count only when a proposal opens.

**Fix or design change** (owner, 2026-12-03; plan
`doc/plans/2026-12-03-tasarim-duzeltme-kurali.md`). The opening message says what the
proposal is for: `fix` (default: bring the screen back to its intended design) or
`change` (a new design). It is stored as `brief.intent` (no schema change), named in
the task title and text and in the activity details of `issue.created`,
`creative_item.created` and `design_screen.proposal_opened`, and shown on the screen's
open proposal and on each revision's proposal. `brief.intent` and
`brief.replacedBaseline` are server-owned: `PATCH /creative-items/:id` keeps the row's
values whatever the body says (read under the row lock), and a new piece cannot bring
a `replacedBaseline` (an unknown `intent` is dropped). A proposal from before intents
has none and keeps the earlier rules, as a change, except the reason rule below.

- **A reason for every rejection.** A design version card says `Onayla` / `Düzelt` for
  a fix and `Onayla` / `Reddet` for a change, with `rejectRequiresReason` and a reason
  label. Cards made before the flag are held to it too: the reject route
  (`POST /issues/:id/interactions/:interactionId/reject`, a one-line `// Fork (design
  fix)` call) answers 422 `design_reject_reason_required` for a blank reason when the
  card decides a version of a design piece, and the Decision Center (also Kararlarım
  and the decision page) marks such cards `designCard` with `designIntent` and sets
  `payload.rejectRequiresReason`. Every other card keeps its plain "no".
- **A rejected fix stays open.** On `rejected` or `changes_requested` for a fix that is
  not closed, the piece stays in (or goes back to) `revision` (`creative_item.updated`,
  source `design_fix_rejected`) and the reason is posted on the proposal task as the
  decider's comment (`issue.comment_added`, source `design_fix_rejected`). The card's
  `wake_assignee` continuation already woke the designer with the reason, so no second
  wake is queued (only a card with another policy gets the comment wake). A rejected
  change is left as before.
- **No agent closes an open fix.** An agent may not move an open fix (brief to
  revision) that has a version into a closed stage (`PATCH /creative-items/:id`,
  `POST /creative-items/:id/versions` with `stage`), nor set its task `done` or
  `cancelled` (`PATCH /issues/:id` and a review comment that closes it, one-line
  `// Fork (design fix)` calls next to the finance guard): 403 `design_fix_open`.
  People (owners, admins, deciders) still may; a fix with no version yet (the message
  was a question) may be closed by its agent; and a task whose newest card was just
  approved may be closed (the approval's continuation can run before the hook moves
  the piece on). Native-runtime status decisions and `closeProposalTask` bypass the
  routes; the closed-task rule above then cancels such a fix on the next message.
- **An approved fix becomes the screen's current picture.** Before the build task
  opens (so a build task failure cannot skip it), in one transaction with the screen
  row locked: the screen's `current_attachment_id`, `current_version_label`
  (`Öneri n · vN`) and `last_proposal_item_id` become the approved version's, and the
  picture it replaced is kept on the piece as `brief.replacedBaseline` (`attachmentId`,
  `versionLabel`, `replacedAt`) unless it is itself a version of the screen. Logged as
  `design_screen.updated` (entity the product; source `design_fix_approved`, previous
  and new picture and label). An approved change leaves the screen's picture alone.

The proposal task is made with `issueService.create` and syncs its task references,
but skips the rest of `POST /companies/:companyId/issues` on purpose: the project's
default execution policy (revision cards decide a proposal), the fast response for a
person's agent-assigned task (the message wakes the designer at once), the
external-object sync (it needs the plugin workers) and the agent cross-issue run cap
(an agent opens at most one proposal per screen; later messages join it, and the copy
of an agent's message is not counted against its run's cap).

**Revisions.** The designer uploads the render to the proposal task and posts it in
one call: `POST /creative-items/:id/versions` with `attachmentId`, `note` and
`decisionCard`. The server checks the card (as for an agent's board question), stores
the version, makes the routed `request_confirmation` card with the picture first
(`Onayla` / `Düzelt`, `wake_assignee`, idempotency key `creative-version:<id>`) and
links it; if the card fails the version is removed again. The piece's older version
cards that still wait are withdrawn. A design picture in a company with rooms needs a
card (422 `design_version_needs_decision`); an approved design takes no new revision
(409 `design_already_approved`); a closed piece no new version (409
`creative_item_closed`). Going back to an older revision is a new version with its
`attachmentId`. A picture in a revision, a screen's baseline or a picture an approved
fix replaced cannot be deleted (409 `attachment_in_design_history` on
`DELETE /attachments/:id`), and neither can a task that holds part of that history: a
piece with revisions, a revision's picture, a screen's baseline or a replaced picture
(409 `attachment_in_design_history` on upstream's hard
`DELETE /issues/:id`, a `// Fork:` hook). Close such tasks instead of deleting them.
Closing a piece (`stopped`, `finished`, `cancelled`) withdraws its version cards that
still wait.

**What a screen shows** (`GET /projects/:id/design-screens`, `GET /design-screens/:id`),
read from every proposal linked to it whose task the reader may read: the live picture
is the approved version of the newest proposal that is live, measured or whose build
task is done, else the baseline; the status is `retired` when stored so, `changing`
while a proposal is open or approved but not built, else `live`. The detail lists every
revision newest first (`Öneri n · vN`, with its verdict, the decider's reason
`decisionNote` and `decidedByName`), then the pictures approved fixes replaced (kind
`replaced`, key `replaced:<proposal id>`, newest first), then the baseline only when
the screen's stored current picture is none of the listed versions' pictures; when it
is one, that version has `isCurrent: true` instead (the baseline entry, when listed,
is the current one). The chat of all
proposals, their decisions and build tasks (`activity`, kept after a proposal is
approved or closed; read per proposal from those log actions only, so many messages
never push them out), the proposals with their build task (`buildIssueHidden` when
the reader may not read it), the open proposal in full
and the number of proposals the reader may not read. `GET /issues/:id/creative-item` tells a
woken designer which piece its task is.

**Approval.** When the departments hook records `approved` for a version's card of a
design piece (once per card), `design-approval.ts` moves the piece to `final`, opens
one build task for the builder (todo; the proposal's priority; the decider as creator;
in the proposal's release or campaign; a review stage for the designer and an
approval stage for the coordinator, each left out when missing or the builder; the
builder is woken), then sets the proposal task done when nothing runs on it.
`build_issue_id`, set under a row lock, keeps it to one task. Without a builder it
logs `design.build_task_skipped`; owners, admins and the design's deciders then open
it with `POST /creative-items/:id/build-task`. Errors never fail the decider's answer.
`changes_requested` and `rejected` only wake the designer through the card (a fix also
stays open, see above). A piece
that closed while its card still waited is not brought back: the answer logs
`design.build_task_skipped` with reason `piece_closed`. The approval's own
`wake_assignee` continuation usually has the designer running by the time the hook
runs, so the proposal task mostly stays open and the designer sets it done with a
link to the build task (design-work.md; the proposal task's description says so too);
only then does a chat that asked for the change hear back. The builder is woken
through the app's heartbeat (built with the plugin workers, which a sandbox provider
such as the Mac fleet needs): `departmentRoutes` registers it at startup for the
approval hook, which the issue answer routes call without one.

## Upstream hooks of the Decision Center card and page (UI tour B1, B4)

The center answers questions, item verdicts, test steps and task suggestions with
Paperclip's own controls inside its card. Two upstream components take one optional
prop for that, `forkView`; every upstream caller leaves it out and gets exactly
upstream's component, so dropping the prop restores upstream behaviour. The prop's type
and the label hook are in `ui/src/components/departments/decisions/interaction-fork-view.ts`;
the only caller that passes it is `DecisionInteractionAnswer.tsx`.

| File | Hook | What it does |
| --- | --- | --- |
| `ui/src/components/AttentionInteractionResolver.tsx` | optional prop `forkView`, passed on to the card; each line marked `// Fork:` | Its loading and "no longer available" texts come from `forkView.label`; a cancelled question calls `forkView.onCancelled` instead of `onResolved`, so the card reads "İptal edildi" |
| `ui/src/components/IssueThreadInteractionCard.tsx` | optional prop `forkView` in a context provider; `forkView.compact` leaves out the card's frame and header (kind and status badge, title, summary, audience, "proposed by") and the question card's kind badge; each sub-component with words starts with a `// Fork:` comment over its `forkLabel` hook | The pending controls of `ask_user_questions`, `request_checkbox_confirmation` (and its approve / change / reject row), `request_item_verdicts` and `suggest_tasks` read `forkLabel(key, english)`, which returns upstream's English text unless the fork view gives a word |
| `ui/src/App.tsx` (B4) | the lazy `DecisionDetail` import, the company route `decision-center/:subjectKind/:subjectId` and its `UnprefixedBoardRedirect` route, each under a `// Fork` comment | The decision's own page (`pages/departments/DecisionDetail.tsx`); an address without the company prefix gets it added, as the other fork routes do |
| `ui/src/index.css` (B1) | the `.status-chip.status-chip-strong` block (light and dark) after upstream's `.status-chip`, under a `/* Fork */` comment | A status chip whose small label stays readable on the light hues (WCAG AA); only fork chips add the class, so upstream's chips are unchanged |

On an upstream sync, a conflict in a `forkLabel(...)` line resolves by taking upstream's
new line and wrapping its English text again (the keys are in
`FORK_INTERACTION_LABEL_KEYS`). Both files are in the hook list of plan
`2026-11-27-vpn-yapi/arayuz-turu.md` §10 ("Tur B'de gerçekte eklenenler"). Tests: upstream's `IssueThreadInteractionCard.test.tsx`
and `AttentionInteractionResolver.test.ts(x)` (no change without the prop) and
`interaction-fork-view.test.tsx` (both modes).

Still in English inside the compact controls (upstream text without a hook; more hooks
would widen the upstream conflict list): the item-verdict progress ("0 of 3 decided",
"Not decided", the "already applied" note) and its aria-labels; the task-suggestion and
checkbox selection counts ("2 draft issues", "All 2 draft issues selected", "1 of 3
options selected") and their validation messages; the per-item "Applying…" chip; the
answer boxes' aria-labels; and the whole `questionSet` form (`task-chat/QuestionForm.tsx`).

## Decisions only in the Decision Center (UI tour B6)

When a company has rooms, a pending decision asked of a person is answered only in
the Decision Center. Other pages still show it, with "Karar merkezinde aç / cevapla"
(a link to `/decision-center/:subjectKind/:subjectId`) instead of answer buttons.
One switch turns it all off: `DECISIONS_ONLY_IN_CENTER` in `ui/src/lib/fork-decisions.ts`
(`useDecisionsOnlyInCenter(companyId)` is true only with the switch on and the company's
rooms set up; it is false while the room list loads or fails, and outside a
QueryClientProvider, where it fetches nothing).

- **What moves.** A task question moves when it is pending, not addressed to an agent,
  of a kind the center answers in its card, and routed to a room (`routeId` in the
  center's list). Questions in a direct chat with an agent and questions asked before
  the company had rooms are never routed, so they stay answerable where they are. No
  pending approval keeps one-click Approve / Reject in the Inbox or on the approvals list:
  a board approval links to the center ("Karar merkezinde aç"); a hire, a strategy
  approval, a budget stop and any other type link to their own approval page ("Onay
  sayfasında aç", with the center's reason), where they keep their buttons. Both rules
  read `answerModeOf` in `components/departments/decisions/decision-card-model.ts`, the
  center's own rule. Approvals sent back for changes and answered cards stay as before.
- **Who sees what.** The notice says who decides and how long the card may wait, in the
  thread too. People who may answer get "Karar merkezinde cevapla"; everyone else gets
  "Karar merkezinde aç" (the creative and design panel also names who decides). A routed
  plan confirmation keeps Paperclip's plan preview above the notice in the thread;
  elsewhere the notice links to the plan ("Planı gör", `#document-plan`).
- **While it loads.** On a task, a candidate card shows "Karar bilgisi yükleniyor…" until
  the center's list is known. A task page reads only its own task's open questions
  (`GET /companies/:companyId/decision-center?view=all&issueId=<task>`, no approvals),
  never the company's whole list. The list is read once more when it was read before this
  browser first saw the question (both times on the browser's clock, so a clock that
  differs from the server's changes nothing). If the list fails, Paperclip's buttons come
  back so answering stays possible; the list is not read again on every remount
  (`retryOnMount: false`), only on focus or reconnect. Known gap: while the room list
  itself loads (a cold deep link to a task, the Inbox or an approval page, before the
  sidebar's read of the same list is back), the rule is still off, so Paperclip's
  buttons can show for that one read before the notice replaces them. The server's room
  check still refuses anyone who does not decide; closing the gap on the approval pages
  needs a third "loading" answer from `useApprovalAnswerPlace` and its upstream call
  sites (Inbox, the approval page, the task page's linked approvals), left for a later
  round.
- **Fork pages.** The room page (overview and Decisions tab) and the release page's
  decisions are short rows (question, type, time left, who decides) that open the
  decision's page; the room page adds "Karar merkezinde aç (bu oda)"
  (`/decision-center?room=<key>`). The creative item and product design decision panel
  shows the status, the question and "Karar merkezinde cevapla"; versions, revisions and
  the chat stay. Components: `ui/src/components/departments/decisions/links/`.
- **System alerts.** On "Sistem uyarıları" and its queue pages the queue chips count
  system alerts only, from the desk's own full feed; a queue whose every item moved to
  the center (such as Questions) is left out, unless it is the one on screen. The queue
  pages say where approvals and questions went, as the main page does.
- **Server.** Closing a routed question without an answer runs the same room check as
  accept and reject: `POST /issues/:id/interactions/:interactionId/cancel`, `.../skip` and,
  for a person, `.../withdraw` (403 `decision_department_mismatch` for a member who does
  not decide; its deciders and active owners may; the local board skips the check; the
  person who asked may still withdraw; agents keep Paperclip's rules: refused by cancel
  and skip, the creator or assignee may withdraw). It reads only a route of the same task
  and company, so another task's route is never shown.
- **Paperclip's card anywhere else.** `IssueThreadInteractionCard` guards itself: any
  caller that renders it without the center's fork view (Skill Studio's interactions,
  the apps review queue, the attention rows, the classic and new task threads) gets the
  notice in place of a routed pending card's controls (so `IssueChatThread.tsx` needs no
  hook of its own and is upstream's file again;
  `links/IssueChatThreadRoutedDecision.test.tsx` keeps the classic thread covered); inside the Decision Center
  (`forkView` set) it keeps its controls and reads nothing for the rule. The task page's
  linked approvals (activity tab, `IssueDetail.tsx`) follow the Inbox rule: a pending
  approval keeps its card without Approve / Reject, with "Karar merkezinde aç" (a board
  approval) or "Onay sayfasında aç" and the center's reason (any other type); an approval
  sent back for changes stays as it was (`LinkedApprovalGate`).
- **Known exception** (a file outside this change): the Inbox of the non-streamlined
  shell (`pages/LegacyInbox.tsx`, shown only when the streamlined UI is off; production
  uses the streamlined shell) keeps one-click Approve / Reject on its approval rows. The
  server's room check still guards routed questions there.
- **Questions from before the rooms.** A pending question asked before the company had
  rooms is not routed, so it keeps Paperclip's buttons on its task and is also listed and
  answerable in the center. On the first deploy such cards answer in two places until
  they are answered; routing them needs a one-off step with the owner's approval.
- **Governed confirmations.** A confirmation that gates a tool call (`payload.toolAction`,
  "approve = run"), binds a secret (`payload.secretProposal`) or asks for a connection
  only its addressee may give (`payload.connectionAuthorization`) is answered in the
  center with Paperclip's own full card inside the decision card (app, risk, preview,
  "always allow"), never with the card's buttons or A / R / D (`isGovernedConfirmation`
  in `decision-card-model.ts`). These cards are created by the services and are not
  routed, so they leave "Sistem uyarıları" for the center like other questions. Pages
  outside the center (the apps review queue, task threads) show Paperclip's card for them
  at once, without reading the center's list (`isCenterQuestionCandidate` leaves them out).

Upstream hooks (each a `// Fork:` comment with one condition or one fork component; the
switch off restores the upstream behaviour):

| File | Condition | Why |
| --- | --- | --- |
| `ui/src/components/IssueThreadInteractionCard.tsx` (the exported card) | `useRoutedDecisionNotice(forkView \|\| shouldHideInteractionCard(interaction) ? null : interaction)` at the top, before upstream's own early return; the notice is returned in place of the card | Every caller outside the Decision Center (Skill Studio, the apps review queue, the attention rows, the task threads) shows a routed pending card's notice instead of its controls; with the center's `forkView` the card is upstream's; a card upstream hides stays hidden |
| `ui/src/pages/IssueDetail.tsx` (activity tab, linked approvals) | `LinkedApprovalGate` around each `ApprovalCard` (`components/departments/decisions/links/LinkedApprovalGate.tsx`; it clones the card without `onApprove` / `onReject` and adds the center or approval-page banner) | Same rule as the Inbox approval rows: no pending approval keeps Approve / Reject on the task page |
| `ui/src/components/task-chat/TaskChatInteractionCard.tsx` | `useRoutedDecisionNotice` at the top (short form in the timeline, with the plan preview when the card may show it) | New task view: the thread row and the composer takeover show the notice |
| `ui/src/components/task-chat/TaskChatCompactInteractionCard.tsx` | same hook at the top | The component with the answer controls stays guarded for any caller |
| `ui/src/pages/Inbox.tsx` (`ApprovalInboxRow`) | `useApprovalAnswerPlace(approval)` hides Approve / Reject for every pending approval; `InboxApprovalCenterLink` | Inbox approval rows link to the center (board approvals) or to their approval page (every other type) |
| `ui/src/pages/ApprovalDetail.tsx` | same hook hides Approve / Reject / Request revision; `CenterApprovalBanner` on top | The approval page points to the center; approval-page types keep their buttons |
| `ui/src/pages/Approvals.tsx` | `useDecisionsOnlyInCenter` + `approvalAnswerPlace` → `CenterApprovalCard` | The approvals list shows the card and where it is answered, no buttons |
| `ui/src/pages/WhatNeedsMe.tsx` | `useSystemAlertsTitle`: title, breadcrumb, `systemAlertItems` filter, `SystemAlertsIntro`, `SystemAlertsQueueRail` in place of `DecisionQueueRail` | The old Decisions page is "Sistem uyarıları": approvals and questions not asked of an agent leave; failed runs, recovery, join requests, budget alerts, blocked work, reviews and agents' own decisions stay; the queue chips count only those |
| `ui/src/pages/DecisionQueuePage.tsx` | `useSystemAlertsTitle`: breadcrumb, `systemAlertItems` filter, `SystemAlertsIntro`, `SystemAlertsQueueRail` in place of `DecisionQueueRail` | Same for each queue |
| `ui/src/components/Sidebar.tsx` | `useDecisionsOnlyInCenter` hides the Decisions row; `SystemAlertsNavItem` | The row reads "Sistem uyarıları", shows only to owners and admins and counts system alerts only |
| `server/src/routes/issues.ts` (cancel, skip and withdraw routes) | one fork call each, `routedQuestionCloseDenial` (`server/src/services/departments/decision-close-guard.ts`): a person (not the local board; for withdraw, not the one who asked) and a route of this task → `checkResolution`; a refusal goes to the route's own `denyIssueThreadInteractionResolution` | A routed question is closed without an answer only by its deciders or an owner |

Tests: `ui/src/components/departments/decisions/links/*.test.ts(x)` (each hook with rooms
and without; `CardAndLinkedApprovalGuards.test.tsx` covers the card's own guard and the
task page's linked approvals with the switch on and off and for a company without rooms,
and keeps both hooks wired), the room, release, creative and design page tests, upstream's
`IssueThreadInteractionCard`, `IssueChatThread`, `TaskChatInteractionCard`,
`AttentionInteractionResolver`, `AttentionQueueRow`, `ReviewQueueCard`, `SkillStudio` and
`IssueDetail` suites (unchanged behaviour without rooms), and
`server/src/__tests__/departments-decision-cancel.test.ts`.

## Kararlarım: one person's decisions in every company

A person who belongs to more than one company sees every decision waiting for them
in all of those companies on one page, **Kararlarım** (`/<prefix>/my-decisions`, the
same list whichever company is selected). Source: `server/src/routes/my-decisions.ts`,
`server/src/services/departments/my-decisions.ts`,
`ui/src/pages/departments/MyDecisions.tsx`; types `MyDecision*` in
`packages/shared/src/departments.ts`.

- **What is counted.** The companies are the person's active memberships (archived
  companies left out; the local board reads every live company and owns those where its
  own membership is an active owner, as `center` judges it). In each company the
  rule is the Decision Center's "Bana gelenler": a routed decision when the person is
  one of its deciders; an unrouted question addressed to them, or to nobody (no person,
  no agent) when they own the company; an unrouted approval when they own the company.
  Questions on tasks they may not read and approvals they may not read are neither
  listed nor counted, as in each company's own center. `GET /me/decisions/counts`
  counts every company in two SQL queries (`mine`, `urgent`, `oldestAt`, and `total`);
  its number equals each company's own "Bana gelenler" count (the server test compares
  them). The full list reads each company with work through the Decision Center
  (`center`, view `mine`), one company after another, only while the page is open.
- **Each item** is that company's Decision Center item plus `companyId` and
  `waitingTaskCount`: the open tasks the person may read that wait for it (the
  question's own task, an approval's linked tasks, and the tasks those block directly).
- **Answering.** A plain yes or no that needs no note (`buttons` mode without
  `rejectRequiresReason`) is answered on the page with "Onayla" / "Reddet". The answer
  goes through the same interaction and approval routes as the Decision Center card
  (`sendDecisionAnswer`, shared with the card); those routes are not company-prefixed:
  the server finds the decision's company, checks access there and records and logs
  the answer in that company. Everything else (steps, items, a reason, an approval page,
  a governed card, or no right to answer) opens the full card in that company's
  Decision Center (`/<prefix>/decision-center/<kind>/<id>`); the company prefix in the
  address selects that company. An answer cannot be taken back, as on the card.
- **The page.** Four tiles (waiting, due today or past due, waiting longest, tasks
  waiting on them), company chips (`?company=`), two views: company by company, the
  company with the most pressing decision first (`?view=company`, the default), or one
  list by urgency (`?view=urgency`: past due and due today first, then the longest
  waiting). Each row: company (in the one list), room and type, urgent, deadline, how
  long it has waited, who prepared it, the task and how many tasks wait on it; the
  question opens the card's short text and where the answer is recorded. The right
  column lists every company with its count and the rules. It refreshes every minute.
- **Owners: whose decisions.** An owner sees the other members with decisions waiting
  in the companies they own (`people`, each counted with the owner's privacy and the
  member's own) and opens one (`?for=<userId>`): that member's list in those companies,
  read-only, without what either of them may not read; to answer as the owner they open
  the card in that company. A caller who owns no company gets 403
  `my_decisions_owner_only`; a member of none of the owner's companies 404.
- **Menus.** Inside the fork shell and only for a person in more than one live company
  (`useMyDecisionCounts`, one request a minute shared by every menu): the left menu's
  "Kararlarım: tüm şirketler" row with the total, the company menu's first row (total,
  how many companies wait) and each company's count and urgent count, the phone's
  "Kararlar" tab (the total, opening Kararlarım) and the command palette. The selected
  company's own "Karar merkezi" count stays as it is. With one company nothing of this
  shows and nothing is read.
- **Not in this version.** A reminder to someone else ("Hatırlat") needs a notification
  system the fork does not have yet.

## The fork shell (UI tour A)

The company shell opens on Bina and uses the fork's menus. One switch turns it all
off: `FORK_SHELL_ENABLED` in `ui/src/lib/fork-home.ts` (with `FORK_HOME_PATH =
"/building"`). `Layout` wraps its tree in `ForkShellProvider`; every hook below reads
`useForkShellActive()`, so the same components rendered anywhere else (their own tests,
the legacy shell) keep Paperclip's behaviour.

- **Home (A1).** The index route, the root address, a company switch, the last-page
  memory's fallback, the archived-company bounce, the contextual sidebar's back button,
  "Uygulamaya dön" in settings, the phone's Home tab and the palette all go to Bina.
  A remembered `/dashboard` (the last-page memory, `paperclip.companyPaths`) becomes Bina
  once per browser (`paperclip.fork.homePathsMigrated`); a later visit to "Eski pano" is
  remembered as usual. The old dashboard stays at `/dashboard` ("Daha fazla › Eski pano").
  Bina opens without rooms (the setup guide stands where the rooms go; the "done in 24
  hours" tile is left out because the server sends those counts only with rooms) and
  offers "İlk ajanı ekle" (Paperclip's onboarding wizard at its agent step) to a company
  with no agents.
- **Left menu (A2, UX list A).** `components/departments/nav/ForkSidebar.tsx` with the
  rules in `fork-nav-model.ts` and the reads in `useForkShell.ts` (room list, board access
  snapshot, the viewer's decision counts; the same query keys as the rest of the app).
  Full menu (owners and admins): Karar merkezi (dark badge: my decisions), Bina, Yol
  haritası, Ajanların işleri, Gelen kutusu (`FORK_NAV_SHOW_INBOX`, an open owner
  question), Sohbet, the plugins' rows (Mac Fleet; Paperclip's slots unchanged), every
  room (light badge: its waiting decisions; without rooms "Odaları kur"), and a closed
  "Daha fazla" group with Paperclip's other pages at their usual addresses (Görevler,
  Projeler and starred projects, Kreatif hattı, the old Decisions page / Sistem uyarıları,
  Durum, Toplantı odası, Rutinler, Çıktılar, Vakalar, Hedefler, Çalışma alanları, Ajanlar,
  Beceriler, Bağlayıcılar, Denetim, Eski pano). Simple menu (everyone else): Karar merkezi,
  Bina, Gelen kutusu, Yol haritası (plan §2.2; the marketing deciders' campaigns live
  there), their own rooms ("Odalar henüz kurulmadı" without rooms) and Sohbet for
  deciders. The account menu's "Menü: Sade / Tam" changes it per person (kept in this
  browser, `paperclip.fork.menuMode`); "Daha fazla" stays for owners and admins. Admins
  get the full menu by default: an admin the plan puts on the simple menu picks "Sade"
  there once.
  If the board access read fails, the menu is the owner's (as Paperclip offered every
  page to everyone; the server still decides what opens). With upstream's Combined
  Inbox + Task List flag the inbox row is drawn as "Görevler" with the inbox's count
  (that flag makes the inbox a view of Tasks). In the collapsed icon rail the light
  counts (rooms, inbox) show as dots.
  The read-only Roadmap plugin (`paperclip.roadmap`, a board of `v:<key>` labels) is
  disabled in production since 2026-11-28 (the owner asked for it after seeing two
  roadmaps in the menu). Its sidebar link opened the same page as Yol haritası, because
  the fork's `/roadmap` and `/roadmap/:itemId` routes take its page address, and for the
  same reason its project tab ("Open Roadmap") and task chip linked to pages that do not
  exist; the fork's releases, release labels and version history replace it. Re-enable it
  (`POST /api/plugins/:id/enable`) only after moving its page to an address of its own.
- **Setup guide and room-less pages (A3).** `components/departments/setup/`:
  `RoomsSetupGuide` on Bina and `/rooms/:key` (the setup preview's rooms; owners and
  admins get "Önce bak" and "Odaları kur" → `/company/settings/rooms?setup=1`, everyone
  else "Odaları şirket sahibi kurar" and "Karar merkezine git"), `RoomlessBand` on the
  Karar merkezi, a decision's page (`/decision-center/:kind/:id`), the roadmap, a release,
  version history, product designs, the creative pipeline and piece, and Ajanların işleri.
  Those pages read their data without rooms and hide room filters, the room column and
  "Yeni kampanya" (a campaign belongs to a room). Room words go too (a `roomless` prop):
  a decision card names only its type, never "Odaya yönlenmemiş" (`DecisionCenterCard`,
  also on a release's decisions); Bina's decision summary drops its "Odalara göre" line;
  Ajanların işleri lists every agent in one list and its timeline has no room rows
  (`AgentsView`, `TimelineView`); the roadmap's box of tasks with no release words its
  empty state without a room (`RoadmapUnassigned`); a decision's page leaves out the
  room rules and the similar decisions (both are per room). No page shows the old "Odalar kurulmamış" wall any more.
- **Settings menu (A4).** `ForkSettingsSidebar`: Kişisel (Profil), Şirket, Çalıştırma and
  Sunucu, in the viewer's language, a "Kur" chip on "Odalar ve kararlar" without rooms;
  addresses and the hidden-settings rules are upstream's. Sunucu ("yöneticiler") shows to
  the company's owners and admins and to instance admins; "Bütün cihazlar ve hesaplar"
  stays for instance admins, as upstream. The phone tab bar (`CompanySettingsNav`) follows
  the same rule for its Erişim, Eklentiler, Adaptörler and Deneysel tabs.
- **Read-only Sunucu pages (owner decision 2026-12-03).** "Yöneticiler de görsün, sadece
  okusun": company owners and admins open Erişim, Eklentiler (and a plugin's own page),
  Adaptörler and Deneysel read-only, with a note that only the server admin (an instance
  admin or the local board) changes them (`ServerSettingsReadOnlyNote`,
  `useServerSettingsAccess` in `ui/src/components/departments/server-settings/`); install,
  enable, disable, uninstall, config, adapter and experimental controls and the Access
  page's promote and company-access save are hidden or disabled, and the server still
  refuses them. The owner's one hard rule, "hiç kimse kendi dahil olmadığı projeyi
  görememeli", holds on these pages: for anyone but an instance admin
  `GET /api/admin/users` lists only people who share an active company with the viewer
  (their membership count covers only those companies),
  `GET /api/admin/users/:userId/company-access` shows only the viewer's companies (404 for
  anyone who shares none), and a plugin's logs, job runs and webhook deliveries
  (`GET /api/plugins/:pluginId/logs`, `.../jobs/:jobId/runs`, `.../dashboard`) carry only
  rows of the viewer's companies, never instance-level rows without a company. Members
  (Üyeler) is unchanged: it stays with the people who hold "manage members".
- **Phone menu (A5).** `ForkMobileBottomNav` (English name "Mobile navigation", Turkish
  "Telefon menüsü"): Ana sayfa (Bina), Kararlar (badge), "+" "Yeni görev" (opens the new
  task at once while it is the only thing "+" adds; with a second entry such as "Sorun
  bildir", not built yet, it opens a sheet), Sohbet for people who may chat (otherwise
  the inbox), Menü (the drawer).
- **Palette (A6).** `ForkCommandPages`: Bina, Karar merkezi, Yol haritası, each room,
  Ajanların işleri; "Dashboard" reads "Eski pano".
- **Inbox badge (A7).** Inside the fork shell approvals are counted in the Karar merkezi
  badge only (`inboxBadgeApprovals`).
- **Kreatif hattı in the Kreatif room (UX list A5).** The room that decides creative work
  has a "Kreatif hattı" tab (`?tab=creative`) with the pipeline; `/creative` stays.
- **Sistem uyarıları on Ajanların işleri (UX list A4).** Owners and admins see the stuck-work
  alerts the old Decisions page kept (the same attention feed and filter as "Sistem
  uyarıları"); "Hepsini gör" opens that page, which stays. The section shows while the
  page's overview loads or fails too; on its own it reads the feed every five minutes and
  when the window gets focus again (the sidebar's old Decisions row, when its experimental
  flag is on, keeps its one-minute refresh of the same query). Without rooms that page
  also lists approvals and questions, so "Hepsini gör" carries no count there. Room pages
  do not show a room's own slice of these alerts yet: the attention feed names a task's
  product but not who holds it, so a room filter could only go by product. Whether the
  section on Ajanların işleri is enough (UX list A4 also names the room pages) is a
  question for the owner.

Upstream hooks (each a `// Fork:` line with one condition or one fork call; the switch off
restores upstream):

| File | Hook |
| --- | --- |
| `ui/src/App.tsx` | index route and `CompanyRootRedirect` use `forkHomeOr(...)` |
| `ui/src/components/Layout.tsx` | `ForkShellProvider` around the tree; the archived-company bounce uses `forkHomeOr` |
| `ui/src/components/Sidebar.tsx` | `useForkShell(...)`; early return of `ForkSidebar` with upstream's flags and badges while the fork shell is on |
| `ui/src/components/SidebarCompanyMenu.tsx` | company switch navigates to `useForkHomePath()` |
| `ui/src/components/SidebarAccountMenu.tsx` | `ForkMenuModeRow` next to the language row (renders nothing outside the fork shell) |
| `ui/src/components/ContextualSidebarFrame.tsx` | back fallback through `useForkHomePath(fallbackTo)` |
| `ui/src/components/CompanySettingsSidebar.tsx` | early return of `ForkSettingsSidebar` with upstream's visibility values |
| `ui/src/components/MobileBottomNav.tsx` | early return of `ForkMobileBottomNav` |
| `ui/src/components/CommandPalette.tsx` | `ForkCommandPages` above "Pages"; the dashboard item's label from `useForkDashboardLabel()` |
| `ui/src/lib/company-page-memory.ts` | optional `fallbackPath` (default `/dashboard`) |
| `ui/src/hooks/useCompanyPageMemory.ts` | `migrateRememberedHomePaths` around the stored paths; `fallbackPath: forkHomeOr(...)` |
| `ui/src/hooks/useInboxBadge.ts` | `inboxBadgeApprovals(approvals, useForkShellActive())` |
| `ui/src/components/BreadcrumbBar.tsx` | `useForkShellActive()`; both crumb links go through `resolveForkHomePath(...)`, so the company crumb of the settings, access, connections, import, export, plugin, adapter, join-request and tool pages (`href: "/dashboard"`) opens Bina and every other crumb keeps its address |
| `ui/src/pages/ProjectDetail.tsx` | archiving a project navigates to `useForkHomePath()`: Bina, not the old dashboard (for example after archiving the Onboarding project) |
| `ui/src/pages/CompanySettings.tsx` | archiving a company opens the next company at `useForkHomePath()` (Bina) |
| `tests/e2e/archived-company-url.spec.ts` | the bounce may land on `/building` as well as `/dashboard` |
| `tests/e2e/sidebar-takeover.spec.ts` | "Back to app" may open `/building`; the home row may be "Building" |

Known exceptions (left as upstream on purpose; each is reached only through a page that
names the dashboard or a switched-off experiment, and a hook there would widen the
upstream conflict list): the not-found page's "Open dashboard" button (its "Go home"
link goes through the root redirect, so it already lands on Bina); the redirects of the
experimental route gates when their flag is off (`StatusCardsExperimentalGate`,
`CasesExperimentalGate`, `ConferenceRoomChatGate`, `IsolatedWorkspacesRouteGate`); the
live dashboard page (`/dashboard/live`) and its links, which belong to the old dashboard;
and the design guide's own sidebar (`DesignSidebar`). `AgentActionButtons` opens an
agent's own "dashboard" tab (`/agents/:id/dashboard`), not the company dashboard.

Tests: `ui/src/components/departments/nav/*.test.ts(x)` (four roles × with and without
rooms, the failed access read, the combined inbox flag, the icon rail, settings, phone,
palette, Sistem uyarıları, the inbox badge rule, the home routes, the dashboard exits
(`forkHomeExits.test.tsx`: the breadcrumb hook inside and outside the shell, and the
archive exits kept wired) and the memory migration), `ui/src/components/departments/setup/RoomsSetupGuide.test.tsx`,
`ui/src/lib/fork-home.test.ts`, and the fork page tests' no-room cases (Room page,
release, creative piece and the pages with the band). The upstream unit tests of every
touched file run unchanged. Two upstream browser tests carry a `// Fork:` line (table
above); `tests/e2e/new-task-picker-touch.spec.ts` runs unchanged, as the phone menu keeps
the names it reads ("Mobile navigation", "New Task").

## Local testing

1. Create an isolated instance (see [Worktree-local Instances](DEVELOPING.md#worktree-local-instances));
   `paperclipai worktree init --empty` gives a clean one. Never test against
   production or the default instance.
2. Create a company and set its rooms up in **Settings → Rooms and decisions** (or with
   `POST /api/companies/{companyId}/departments/setup` and
   `{ "preset": "app_company", "people": [{ "roomKey": "teknoloji", "userId": "<user>", "role": "decider" }] }`).
   Leave one room without people to see the owners decide.
3. Seed a product, tasks, a release (`POST /api/companies/{companyId}/roadmap-items`)
   and questions with `decisionCategory` and `decisionCard`, then open the pages above.
4. Run the focused suites one file at a time; the embedded-Postgres suites are
   memory-heavy:
   - server: `departments-decision-routing`, `departments-decision-outcome`,
     `departments-rooms-creative`, `departments-room-setup`, `departments-flow-waits`, `release-work`, `release-notes`,
     `release-label-format`, `release-from-blocked-script`, `agent-work`,
     `heartbeat-agent-work-queue-order` (assembled heartbeat with a stand-in adapter),
     `departments-roadmap-item-access`,
     `agent-integrations`, `agent-integrations-definitions`, `room-rules-brief` (in
     `server/src/__tests__/`), `services/heartbeat/execution-configuration-permission-brief`
     and `openapi-routes`;
   - UI: `ui/src/pages/departments` and `ui/src/components/departments` with
     `--maxWorkers=2`;
   - maps: `node scripts/check-maps.mjs`.
