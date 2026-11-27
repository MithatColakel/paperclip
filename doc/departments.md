# Rooms, releases, creative work and agent permissions (fork)

This fork adds a company structure on top of Paperclip's tasks, questions and
approvals: rooms (departments) that decide by type, a Decision Center for the
people who decide, release-based development with release notes, a creative
pipeline, an agent work overview and per-agent keys for outside systems.

A company without rooms behaves as upstream: nothing is routed and the fork
pages show a "not set up" state. Everything is company-scoped.

Plan and decisions: `doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md`.
Maps: [rooms](../maps/feature-map/departments.md), [roadmap](../maps/feature-map/roadmap.md),
[creative](../maps/feature-map/creative.md), [agent work](../maps/feature-map/agent-work.md),
[agent permissions](../maps/feature-map/agent-permissions.md). Agent guide for release
work: [release tasks and waits](../skills/paperclip/references/release-work.md).

## What the fork adds

- **Rooms.** A room has people (each a `decider` or a `member`), agents, products
  (projects), the decision categories it decides, standing rules its agents follow,
  and a lead agent. A preset (`app_company`: management, technology, marketing,
  creative studio) sets a company up in one step. Pages: **Building** (`/building`)
  and one page per room (`/rooms/:roomKey`). The owner sets the rooms up and changes
  them in **Settings → Rooms and decisions** (`/company/settings/rooms`); see
  [Setting up and changing rooms](#setting-up-and-changing-rooms).
- **Decision routing.** Every question (issue thread interaction) and board approval
  that asks people is routed to the people who decide its category: technical,
  design, creative, marketing, pricing, budget, legal and privacy, access and
  security, strategy. A question an agent asks people must carry a category and a
  short card (question, what, why, if yes, if no; a picture or video for design and
  creative). Unanswered decisions go to the company owners after 48 hours (urgent:
  4 hours); a server timer checks every 15 minutes.
- **Decision Center** (`/decision-center`). Each person sees and answers the decisions
  routed to them; "change it" is recorded apart from a plain no, so agents can tell
  them apart.
- **Roadmap** (`/roadmap`). Releases (product + platform + version) and campaigns,
  with status, dates, a checklist per platform, tasks with a one-line summary each,
  release notes and a version history per product (`/roadmap/versions/:projectId`).
  Every release is mirrored as a task label, so the task list filters by release.
- **Release work rules.** Finished release work is `done`, not `blocked`; a blocked task
  says what it really waits for (see [Release rules](#release-rules)).
- **Creative pipeline** (`/creative`). Creative pieces and design proposals are tasks
  with a brief, versions, comments pinned to a video second or a picture point, a
  decision card per version, the release or campaign they are for, product design
  screens and performance numbers against targets.
- **Agent work** (`/agent-work`). A read-only view of what each agent does now, its
  last 12 hours, its queue and waits, and where work waits in the company flow.
- **Agent permissions.** Owners and admins give an agent its own key for an outside
  system (built-in or defined by the company) with limits and an expiry, check,
  renew and take it back. Every run of the agent gets a summary of what it holds.
  Pages: the agent's **Permissions and connections** tab
  (`/agents/:agentId/permissions`) and **Settings → Agent permissions**
  (`/company/settings/agent-permissions`).
- **Languages.** The fork pages are in Turkish and English; each person picks a
  language in the account menu. The server stores people-facing refusals in Turkish
  and adds a stable `code` (and `details.params`) so the UI words them in the
  viewer's language.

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

## Data (migrations 0385–0387)

All tables carry `company_id`; no upstream table changes. 0387 also adds two columns
to fork tables of 0385 (last two rows).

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
| Decisions | `GET /companies/:companyId/decision-center?view=mine\|all`, `GET /issues/:id/decision-outcomes`; questions and approvals keep the upstream routes, with `decisionCategory`, `decisionCard`, `decisionUrgency`, `decisionDepartmentKey`, and `decisionChangesRequested` on reject |
| Roadmap | `GET /companies/:companyId/roadmap`, `POST /companies/:companyId/roadmap-items`, `GET/PATCH /roadmap-items/:id`, `GET /release-templates`, `GET /issues/:id/roadmap-items`, `PUT /issues/:id/roadmap-item`, `PATCH /roadmap-items/:id/checklist/:stepKey` |
| Release work | `GET /companies/:companyId/issue-release-tags?issueIds=`, `PUT/DELETE /issues/:id/wait-reason`, `PATCH /issues/:id` with `waitReason`, `POST /companies/:companyId/release-labels/sync` |
| Release notes | `GET /roadmap-items/:id/release-notes`, `POST …/release-notes/internal/generate`, `PUT …/release-notes/internal`, `PUT/DELETE …/release-notes/store/:locale`, `POST …/store/:locale/approve`, `GET /projects/:id/version-history` |
| Creative | `GET/POST /companies/:companyId/creative-items`, `GET/PATCH /creative-items/:id`, `POST /creative-items/:id/versions`, `PATCH /creative-versions/:id`, `POST /creative-items/:id/comments`, `GET/POST /companies/:companyId/performance-metrics`, `GET /projects/:id/design-screens`, `POST /companies/:companyId/design-screens`, `PATCH /design-screens/:id` |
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
Every change writes an activity entry (`department.*`, `decision.routed`,
`roadmap_item.*`, `issue.roadmap_item_set`, `issue.release_changed`,
`issue.wait_reason_*`, `creative_item.*`, `design_screen.*`, `performance.recorded`,
`agent.integration.*`, `company.integration_definition.*`).

## Setting up and changing rooms

**Settings → Rooms and decisions** (`/company/settings/rooms`, Turkish "Odalar ve kararlar";
`ui/src/pages/departments/RoomSettings.tsx`) is where the owner builds the structure of plan §3–§4
without API calls. Company owners and admins (and instance admins, the local board) change it;
every other member of the company sees it read-only, with a sentence saying so.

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
   room it left); a type taken off has no room, so its questions go to the asking agent's room,
   else the product's room, else the owners. An archived room takes no types (409
   `department_archived`).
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

Activity: `department.created`, `department.updated`, `department.members_set`,
`department.agents_set`, `department.projects_set` (with the previous lists, and the rooms agents
and products left), `department.categories_set`, `department.reordered`, `department.archived`,
`department.preset_applied`. A request that changes nothing (the same people, agents, products,
types or order, or a `PATCH` whose fields equal the stored ones) writes no entry.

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

## Who may do what

Company access comes first: read-only viewers never write, and agents never reach
another company.

| Action | Owner or admin | Room decider | Other member | Agent |
| --- | --- | --- | --- | --- |
| Read rooms, roadmap, release notes, creative work, agent work | yes | yes | yes | yes¹ |
| Set up rooms, their people, agents and products, category routing, order, archive (and read what blocks an archive) | yes | no | no | no |
| Read Settings → Rooms and decisions (who decides what, preset preview) | yes (with company roles) | yes (read-only) | yes (read-only) | no |
| Be a room's decider | yes | — | yes, except viewers | no |
| Write, switch off or on a room's standing rules | yes | own room | no | no (reads active rules) |
| See the Decision Center | yes | yes | yes | no |
| Answer a routed decision | owners² | own decisions | no | no |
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

To move existing work that only waited for a release task, use
`scripts/fork/release-from-blocked.mjs`. It reads everything live, prints what it
would do, and changes nothing without `--apply`; every change goes through the API,
so it is in the activity log. Run it with a board key in `PAPERCLIP_API_KEY`.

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
     `agent-integrations`, `agent-integrations-definitions`, `room-rules-brief` (in
     `server/src/__tests__/`), `services/heartbeat/execution-configuration-permission-brief`
     and `openapi-routes`;
   - UI: `ui/src/pages/departments` and `ui/src/components/departments` with
     `--maxWorkers=2`;
   - maps: `node scripts/check-maps.mjs`.
