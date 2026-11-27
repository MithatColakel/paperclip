---
navigation: {"section":"Rooms, releases, and creative work (fork)","sectionOrder":75,"order":10}
---

# Rooms and the Decision Center

A company sets up rooms (departments) with people who decide, members, agents and products — from Settings › Rooms and decisions, with no API calls — every question or board approval is routed to the people who decide its type, and each person answers their own decisions in the Decision Center.

Feature ID: `departments`.

Implementation: [Building](../../ui/src/pages/departments/Building.tsx), [room page](../../ui/src/pages/departments/RoomPage.tsx), [Decision Center](../../ui/src/pages/departments/DecisionCenter.tsx), [decision card](../../ui/src/components/departments/DecisionCenterCard.tsx), [Settings › Rooms and decisions](../../ui/src/pages/departments/RoomSettings.tsx) with its [form logic](../../ui/src/pages/departments/room-settings/room-form.ts), [routes](../../server/src/routes/departments.ts), [routing service](../../server/src/services/departments/decision-routing.ts), [room setup service](../../server/src/services/departments/room-setup.ts). Operator guide: [departments](../../doc/departments.md).

Agent access: [companion](../agent-access-map/departments.md).

## Sub-features

- `rooms`: `departments/rooms` — set up rooms from a preset (previewed first) or one by one in Settings › Rooms and decisions, then change them there: name, colour, description and order, each room's deciders and members, its lead agent (who also works in it) and agents, its products and the decision types it decides, and archive or reopen a room; read the Building and room pages (stats, open work by priority, the room's releases, and its waiting work: unassigned tasks and build work its coordinator has held for over a day).
- `decision-routing`: `departments/decision-routing` — a question or board approval goes to the room that decides its category (each category belongs to one room; Settings › Rooms and decisions shows "who decides what" and moves a category between rooms); an agent's question needs a category and a short card; with no room or no decider the company owners decide; unanswered decisions are escalated to the owners.
- `decision-center`: `departments/decision-center` — a person sees the decisions routed to them (or all open ones), answers yes, no or "change it", and the outcome is recorded so agents can tell a plain no from a request for changes.
- `standing-rules`: `departments/standing-rules` — a room's deciders write standing rules its agents follow instead of asking again, switch them off and back on.

## How to get to it (user POV)

### `building`

Open **Building** (`/building`) in a company with rooms; open a room card or **Rooms** in the sidebar (`/rooms/:roomKey`). Without rooms the pages show the "not set up" state. Fork (chat lane): with Agent Chat on, the owner, admins and room deciders see Building's "Proje yöneticisine sor" card (right rail; at the top when the page is one column), which posts the question into their chat with the coordinator and opens it, and a "<lead> ile sohbet" button in a room's header; see [agent chat](agent-chat.md#rooms-entry-points).

### `decision-center`

Open **Decision center** (`/decision-center`) in the sidebar; its badge counts the decisions waiting for you. Switch between **For me** and **All rooms**.

### `room-settings`

Open **Settings › Rooms and decisions** (`/company/settings/rooms`, Turkish "Odalar ve kararlar"; on phones the settings tab bar). A company without rooms sees the preset preview (rooms, decision types, who would decide, answer times) and **Set up the rooms** after a confirmation, or **Add a room**. A company with rooms sees the rooms in order (move up/down), **Who decides what** and the fixed answer times; **Edit** opens one room (`?room=<id>`): details and order, people (with their company role for owners and admins; a viewer cannot be a decider), lead and agents, products, decision types, a link to its Rules tab, and **Archive the room** (it first shows what the server says the room still holds). People a room names who left the company or are viewers named as deciders are flagged and do not count. Archived rooms are listed with **Open again**. Members who are not owners or admins see it read-only. Deciders add, switch off and switch on standing rules on the room page's Rules tab.

## Driving it with Playwright and the Paperclip API

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Apply the `app_company` preset with `POST /api/companies/{companyId}/departments/setup`, make the board user a decider of one room and leave another room without people. Create a disposable task and an agent key for a standard agent. Run server suites one file at a time; the embedded-Postgres suites are memory-heavy.

### `building`

Automated: [rooms and creative routes](../../server/src/__tests__/departments-rooms-creative.test.ts) cover room setup, open work and access; [waits](../../server/src/__tests__/departments-flow-waits.test.ts) covers the waits, that a room's open-task count, open work and waits agree (also for a task that only a campaign makes the room's), and the low-trust and scoped-key refusals; [waits card](../../ui/src/components/departments/rooms/RoomFlowWaits.test.tsx) covers the card; [Building](../../ui/src/pages/departments/building/Building.test.tsx) and [room page](../../ui/src/pages/departments/building/RoomPage.test.tsx) cover rendering with real response shapes, including the ask card's place and the header chat button; [ask card](../../ui/src/components/departments/chat/AskCoordinatorCard.test.tsx) covers sending a question.

Manual: Open **Building**, compare each room's counts with `GET /api/companies/{companyId}/departments` (`totals` count each task once), open a room and check its open work against `GET /api/departments/{id}/open-work`: the "Open tasks" tile equals the open work's total. Leave a task of a room's product unassigned in `todo` and find it in the room's "Bekleyen işler" card and in `GET /api/departments/{id}/flow-waits`. A private task must not appear or be counted for a member who cannot read it.

### `decision-center`

Automated: [decision routing](../../server/src/__tests__/departments-decision-routing.test.ts) and [decision outcomes](../../server/src/__tests__/departments-decision-outcome.test.ts) run on embedded Postgres; [decision card](../../ui/src/components/departments/DecisionCenterCard.test.tsx) covers the card.

Manual: As the agent, create a question with `decisionCategory` and `decisionCard` on the task, then one without a card and confirm 422 `decision_card_invalid` lists every fix. As the decider, find the card under **For me**, choose **Change…** with a note, and confirm `GET /api/issues/{id}/decision-outcomes` reads `changes_requested`. Try answering a card of another room as a member who is not its decider: 403 `decision_department_mismatch`.

### `room-settings`

Automated: [room setup routes](../../server/src/__tests__/departments-room-setup.test.ts) cover the preset preview, the settings read (`canManage`, owners, routing equal to the router's, company roles for managers only), a room made from a name, lead and agent rules, moving decision types, ordering, archive refusals and forcing, the archive-blockers read, reopening, the company checks, a viewer refused as a decider, deciders who left or are viewers skipped by the router, and no activity entry for a request that changes nothing; [rooms and creative routes](../../server/src/__tests__/departments-rooms-creative.test.ts) cover standing-rule permissions and switching a rule back on; [form logic](../../ui/src/pages/departments/room-settings/room-form.test.ts) and [settings page](../../ui/src/pages/departments/room-settings/RoomSettings.test.tsx) cover the editor (type moves, lead auto-add, validation, save order) and both states (no rooms, rooms); [room helpers](../../ui/src/components/departments/rooms/room-helpers.test.ts) cover the room page logic.

Manual: In a company without rooms, open **Settings › Rooms and decisions** and compare the preview with `GET /api/companies/{companyId}/departments/setup-preview` (nothing is created until **Set up the rooms** is confirmed). In a company with rooms, edit a room: make a person a decider, tick an agent and a product of another room and a decision type of another room (each shows the room it leaves), save, and confirm `GET /api/companies/{companyId}/departments` and **Who decides what** changed, the room page and the Decision Center's "waiting in rooms" show the new deciders, and the activity log has `department.members_set`, `department.agents_set`, `department.projects_set` and `department.categories_set` (with `moved`). Add a room (its key comes from its name), give it a decision type, try **Archive the room** (it asks to move the type first; `POST /api/departments/{id}/archive` answers 409 `department_not_empty`), move the type back, archive it, and find it under **Archived rooms**. As a member who is not an owner or admin, the page is read-only. As a decider, add a standing rule, switch it off and on, and reload. Confirm an agent's `GET /api/companies/{companyId}/departments` lists only active rules and no `archivedStandingRules`, and that the activity log has `department.standing_rule_updated` with `switchedOn`.

## Gotchas

- A company without rooms keeps upstream behavior: nothing is routed and the fork pages show "not set up". Test routing only after the preset is applied.
- The local implicit board (`local_trusted`) answers every routed decision; use a signed-in member to test `decision_department_mismatch`.
- A wait's age comes from the activity log; a change that wrote no activity entry (tasks below the root of a tree restore) is not seen, so that wait can look older than it is. Coordinator-held work shows only after 24 hours without a move.
- The card shows the decision; the answer still goes through the upstream interaction and approval routes, so their own checks apply too.
- Escalation runs every 15 minutes on the server, after 48 hours (urgent: 4); a fresh card is not escalated yet. These times are fixed for every room (shown read-only in settings).
- A room's lead also works in it, and an agent works in one room: an agent that leads another room cannot join or lead this one (409 `agent_leads_other_room`). Archiving needs an empty room (decision types first: the page sends you to them); `force` archives anyway and leaves its types without a room. A reopened room gets no decision types back, and no lead that now leads or works in another room.
