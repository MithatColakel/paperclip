# Talepler: the request board (fork)

People enter what they need on a Trello-like board. The company's request
assistant ("Talep asistanı") asks the person who wrote it for anything missing,
then hands the clear request to the planner (the project manager), who opens the
real tasks under it. The card follows the work across the board until the person
says "Tamam". It replaces the Trello intake (owner decision 2026-12-04).

Plan and decisions: `doc/plans/2026-12-04-talepler.md`. Maps: [feature](../maps/feature-map/requests.md),
[agent access](../maps/agent-access-map/requests.md).

## Owner decisions (2026-12-04)

- A separate request assistant asks the questions; the planner opens the tasks.
- A small, clear request starts at once; a big one (more than 3 tasks or more than one room)
  needs the person's plan approval first.
- The first version notifies only inside Paperclip: the menu count and Kararlarım.
- The board works like Trello cards; Trello is to be removed.

## Data (migration 0394, new tables only)

- A request is an `issues` row with `origin_kind = 'human_request'`, assigned to the intake
  agent when it is entered. Its tasks are its children.
- `request_boards`: one row per company — the intake agent, the planner and the days a finished
  request waits for "Tamam" (3).
- `request_cards`: one row per request — who entered it, its source (`board`, `trello_import`),
  the product and the wanted day (kept off the task so the assistant's runs prepare no product
  workspace), and the clocks of the 15-minute check (`review_started_at`, `stalled_at`,
  `nudged_at`, `reopened_at`) and how it closed (`accepted`, `auto_closed`, `cancelled`).

## The board's columns

Derived on every read (`deriveRequestColumn` in `packages/shared/src/requests.ts`):

| Column | When |
| --- | --- |
| Yeni (`new`) | The intake agent (or nobody) holds it and nothing waits for the person. |
| Cevap bekliyor (`waiting`) | A question or plan approval on the request itself waits. |
| Planlanıyor (`planning`) | Another agent (the planner) holds it and no task is open. |
| Yapılıyor (`working`) | Some of its tasks are open. |
| Kontrol (`review`) | Its tasks are finished (since the person last sent it back); the writer checks it. |
| Bitti (`done`) | Closed; the last 14 days show, older ones are in the archive. |

What waits for whom: questions and approvals on the request or any task under it (routed
deciders, else the addressee, else the writer for the request's own questions, else the
owners), open tasks under it that a person holds, and the writer's check in Kontrol. The menu
count is the number of requests where one of these waits for the viewer.

## The flow

1. A member who may write enters a request; it is assigned to the intake agent and wakes it
   with a person's wake, so the run goes first in the agent's queue (chat lane rule c in
   `server/src/services/heartbeat/run-lanes.ts`; companies with rooms only).
2. Every run of the intake agent or the planner on a request starts with "Bu görev bir talep"
   (`server/src/services/requests/request-context.ts`): its part of the flow, the planner's and the
   assistant's ids, the big-job rule and the auto-close days.
3. A question on the request itself goes to the writer (`decision-routing.ts`, source
   `request_requester`), with no category or card needed; company owners may answer it too.
   With `supersedeOnUserComment` a plain comment answers it.
4. The assistant writes the `brief` document and assigns the request to the planner, which opens
   the tasks as children, then gives the request back to the assistant as `blocked` by them.
5. When the tasks finish the request is in Kontrol; the assistant writes a short summary. The
   writer (or an owner or admin) presses **Tamam** (closes) or **Eksik var** (the note goes back
   to the assistant as `todo`, with a person's wake).
6. The 15-minute check (`request-sweep.ts`, beside the decision escalation timer): a request in
   Yeni for an hour with no run wakes its assistant again (at most once a day, not when the agent
   is paused); open tasks that did not move for 48 hours mark it "Takıldı"; a request in Kontrol
   closes by itself after the board's days with a system comment.

## Who may do what

- Read the board and a request: every member of the company and its agents, with their task
  privacy. Another company's request reads as missing.
- Enter a request: signed-in members who may write (not viewers).
- Edit, cancel, Tamam, Eksik var: the writer, or a company owner or admin.
- Set the board up: company owners and admins.

## Not in this version

- E-mail or push notices.
- Importing open Trello cards (a one-time script with the owner's OK at go-live).
- Cancelling a request does not stop its open tasks.
