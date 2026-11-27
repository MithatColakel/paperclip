---
navigation: {"section":"Rooms, releases, and creative work (fork)","sectionOrder":75,"order":40}
---

# Agent work

A read-only company view of what every agent is doing now, its runs of the last 12 hours, its queue and what it waits for, and where work waits in the flow from queued to done today.

Feature ID: `agent-work`.

Implementation: [agent work page](../../ui/src/pages/departments/AgentWork.tsx), [views](../../ui/src/components/departments/agent-work/AgentsView.tsx), [route](../../server/src/routes/agent-work.ts), [service](../../server/src/services/agent-work.ts).

Agent access: [companion](../agent-access-map/agent-work.md).

## Sub-features

- `overview`: `agent-work/overview` — per agent: room, active run, the last 12 hours of runs, queued tasks and waits (a person, a decision, an account limit); for the company: the flow from queued through running, in review and waiting for a decision to done today, and in the rail "Akışta nerede bekliyoruz?" the rooms' unassigned tasks and the build work their coordinators have held for over a day (`GET /api/companies/{companyId}/flow-waits`).

## How to get to it (user POV)

### `agent-work-page`

Open **Agent work** (`/agent-work`) in the sidebar of a company with rooms; filter by room and switch between the agents, timeline and flow views.

## Driving it with Playwright and the Paperclip API

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Use a company with rooms, at least two agents with queued or recent runs, and one private task assigned to an agent. Run the server suite on its own.

### `agent-work-page`

Automated: [agent work route](../../server/src/__tests__/agent-work.test.ts) covers access, task privacy and the day boundary; [waits](../../server/src/__tests__/departments-flow-waits.test.ts) covers the unassigned and coordinator lists, their start times, privacy and the low-trust and scoped-key refusals; [page](../../ui/src/pages/departments/agent-work/AgentWork.test.tsx), [model](../../ui/src/pages/departments/agent-work/model.test.ts), [timeline](../../ui/src/pages/departments/agent-work/timeline.test.ts) and [slots](../../ui/src/pages/departments/agent-work/slots.test.ts) cover the views.

Manual: Compare each agent's active run and queue with the agent's own page. Compare the rail's waits with each room's "Bekleyen işler" card (a task waiting in two rooms counts once in the rail). A run on the private task shows its timing without its title for a member who cannot read the task. Change the time zone and confirm "done today" starts at local midnight (`dayStart`).

## Gotchas

- The page is read-only: stopping, waking or reassigning stays on the agent and task pages.
- Low-trust agents and other actors without company-wide read access get 403, like the company run list.
- With heartbeats suppressed (a local test instance), runs stay queued; that is not a scheduling fault.
