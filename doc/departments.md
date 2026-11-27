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
| Decisions | `GET /companies/:companyId/decision-center?view=mine\|all`, `GET /issues/:id/decision-outcomes`; questions and approvals keep the upstream routes, with `decisionCategory`, `decisionCard`, `decisionUrgency`, `decisionDepartmentKey`, and `decisionChangesRequested` on reject |
| Roadmap | `GET /companies/:companyId/roadmap`, `POST /companies/:companyId/roadmap-items`, `GET/PATCH /roadmap-items/:id`, `GET /release-templates`, `GET /issues/:id/roadmap-items`, `PUT /issues/:id/roadmap-item`, `PATCH /roadmap-items/:id/checklist/:stepKey` |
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
Every change writes an activity entry (`department.*`, `decision.routed`,
`roadmap_item.*`, `issue.roadmap_item_set`, `issue.release_changed`,
`issue.wait_reason_*`, `creative_item.*`, `design_screen.*`, `design.build_task_*`,
`project.design_roles_set`, `performance.recorded`, `agent.integration.*`,
`company.integration_definition.*`).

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
   is the agent and `conversation_user_id` is set) or a design or creative piece the
   agent holds (a `creative_items` row with that `issue_id`, and the task's assignee
   is the agent).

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
`piece-comments.ts`, `decision-cards.ts`, `design-approval.ts` and the screen state in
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
open proposal (brief to revision) or opens one: a task "<product> · <screen>: tasarım
değişikliği" for the designer (the caller needs `tasks:assign`; the caller is its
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
answers 403 `issue_write_denied` before anything is stored. `sourceItemId` is checked
only when a proposal opens.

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
`attachmentId`. A picture in a revision or a screen's baseline cannot be deleted
(409 `attachment_in_design_history` on `DELETE /attachments/:id`), and neither can a
task that holds part of that history: a piece with revisions, a revision's picture or
a screen's baseline (409 `attachment_in_design_history` on upstream's hard
`DELETE /issues/:id`, a `// Fork:` hook). Close such tasks instead of deleting them.
Closing a piece (`stopped`, `finished`, `cancelled`) withdraws its version cards that
still wait.

**What a screen shows** (`GET /projects/:id/design-screens`, `GET /design-screens/:id`),
read from every proposal linked to it whose task the reader may read: the live picture
is the approved version of the newest proposal that is live, measured or whose build
task is done, else the baseline; the status is `retired` when stored so, `changing`
while a proposal is open or approved but not built, else `live`. The detail lists every
revision newest first (`Öneri n · vN`) with the baseline last, the chat of all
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
`changes_requested` and `rejected` only wake the designer through the card. A piece
that closed while its card still waited is not brought back: the answer logs
`design.build_task_skipped` with reason `piece_closed`. The approval's own
`wake_assignee` continuation usually has the designer running by the time the hook
runs, so the proposal task mostly stays open and the designer sets it done with a
link to the build task (design-work.md; the proposal task's description says so too);
only then does a chat that asked for the change hear back. The builder is woken
through the app's heartbeat (built with the plugin workers, which a sandbox provider
such as the Mac fleet needs): `departmentRoutes` registers it at startup for the
approval hook, which the issue answer routes call without one.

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
