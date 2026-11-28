---
navigation: {"section":"Rooms, releases, and creative work (fork)","sectionOrder":75,"order":40}
---

# Agent work

A read-only company view of what every agent is doing now, its runs of the last 12 hours, its queue and what it waits for, and where work waits in the flow from queued to done today.

Feature ID: `agent-work`.

Implementation: [agent work page](../../ui/src/pages/departments/AgentWork.tsx), [views](../../ui/src/components/departments/agent-work/AgentsView.tsx), [route](../../server/src/routes/agent-work.ts), [service](../../server/src/services/agent-work.ts).

Agent access: [companion](../agent-access-map/agent-work.md).

## Sub-features

- `overview`: `agent-work/overview` — per agent: room, active run, the last 12 hours of runs, queued tasks and waits (a person, a decision, an account limit); for the company: the flow from queued through running, in review and waiting for a decision to done today, and in the rail "Akışta nerede bekliyoruz?" the rooms' unassigned tasks and the build work their coordinators have held for over a day (`GET /api/companies/{companyId}/flow-waits`). Fork (chat lane): each active run's `lane` and each agent's `chatLaneSlots`; the normal meter counts chat turns only beyond the chat slots, a second meter reads "Sohbet x/y", and chat-lane runs carry a "Sohbet" badge. Fork (agent work UX, UX list C–D): every agent is listed in the owner's room order (the room's lead first) with a one-line state (`state`: working, in line, waiting, idle, and the `stateReason`); each queued run says why the agent woke (`wake`: "TES-12 bitti, devam ediyor", "Yeni görev atandı", "<name> yorum yazdı"…) and its place in line (`queuePosition`, the order queue dispatch starts runs); each blocked task says what it waits for (`blocked`: a stated wait, the unfinished blockers with their holder, status and release, a decision, an account limit, an unblock owner, `unblocked` when every blocker finished and it waits for the agent's turn, or "no reason written"); each agent counts its backlog tasks not started yet (`notStarted`) and today's timeline adds its next work after "now" as estimated bars (`estimate`, `plan`, `planTotal`).

## How to get to it (user POV)

### `agent-work-page`

Open **Agent work** (`/agent-work`) in the sidebar; filter by room and switch between the agents, timeline and flow views. Without rooms the page works with a one-line band, no room filter and every agent in one list (no room headings, no room rows on the timeline). Owners and admins also see **Sistem uyarıları** in the right column: the old Decisions page's stuck-work alerts (failed runs, recovery, join requests, budget alerts, blocked work), with "Hepsini gör" to that page.

## Driving it with Playwright and the Paperclip API

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Use a company with rooms, at least two agents with queued or recent runs, and one private task assigned to an agent. Run the server suite on its own.

### `agent-work-page`

Automated: [agent work route](../../server/src/__tests__/agent-work.test.ts) covers access, task privacy and the day boundary; [waits](../../server/src/__tests__/departments-flow-waits.test.ts) covers the unassigned and coordinator lists, their start times, privacy and the low-trust and scoped-key refusals; [page](../../ui/src/pages/departments/agent-work/AgentWork.test.tsx), [model](../../ui/src/pages/departments/agent-work/model.test.ts), [timeline](../../ui/src/pages/departments/agent-work/timeline.test.ts) and [slots](../../ui/src/pages/departments/agent-work/slots.test.ts) cover the views; the [agent work route](../../server/src/__tests__/agent-work.test.ts) also covers each run's lane, the agents' chat slots (none without rooms, none for a single-turn provider, none by default for an agent that is not a coordinator, 0 by override) and the lane-aware slot wait, and every agent's state, wake reasons, places in line, blocked waits (with `unblocked`), backlog count, estimate and plan, never naming a task the viewer may not read; [queue order](../../server/src/__tests__/heartbeat-agent-work-queue-order.test.ts) feeds the same queued runs to the page and to queue dispatch (the assembled heartbeat with a stand-in adapter) and fails when the places in line differ from the order dispatch starts them, also for a run whose task is only in its context; [plan](../../ui/src/pages/departments/agent-work/plan.test.ts) and [wording](../../ui/src/pages/departments/agent-work/wording.test.ts) cover the planned bars and the sentences.

Manual: Compare each agent's active run and queue with the agent's own page. With two queued runs on one agent, compare the "N. sırada" lines with the order the runs start once a slot frees. Compare the rail's waits with each room's "Bekleyen işler" card (a task waiting in two rooms counts once in the rail). A run on the private task shows its timing without its title for a member who cannot read the task. Change the time zone and confirm "done today" starts at local midnight (`dayStart`).

## Gotchas

- The page is read-only: stopping, waking or reassigning stays on the agent and task pages.
- Low-trust agents and other actors without company-wide read access get 403, like the company run list.
- With heartbeats suppressed (a local test instance), runs stay queued; that is not a scheduling fault.
- The place in line repeats queue dispatch's order by hand (`dispatchOrder` in the service); the queue order suite fails when the two drift. It does not model the worktree cutoff or the short workspace-finalize barrier, and a run whose task still waits for an unfinished task is shown last although dispatch cancels it instead of starting it. The page reads a run's task from its task column first, dispatch only from its context; every insert path writes both the same, and a run with the task only in its context is covered.
- Planned bars and run lengths are estimates (the agent's 24-hour average, else the company's, else 30 minutes) and are marked "tahmini".
