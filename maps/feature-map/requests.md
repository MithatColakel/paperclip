---
navigation: {"section":"Rooms, releases, and creative work (fork)","sectionOrder":75,"order":15}
---

# Talepler (the request board)

People enter what they need on a Trello-like board; the company's request assistant asks the person who wrote it for anything missing, the planner (the project manager) opens the real tasks under the request, and the card follows the work until the person says "Tamam".

Feature ID: `requests`.

Implementation: [board page](../../ui/src/pages/requests/RequestBoard.tsx), [request page](../../ui/src/pages/requests/RequestPage.tsx), [card](../../ui/src/components/requests/RequestCard.tsx), [form](../../ui/src/components/requests/RequestFormDialog.tsx), [board settings](../../ui/src/components/requests/RequestBoardSettingsDialog.tsx), [view logic](../../ui/src/components/requests/request-model.ts), [routes](../../server/src/routes/requests.ts), [service](../../server/src/services/requests/requests.ts), [15-minute check](../../server/src/services/requests/request-sweep.ts), [run text](../../server/src/services/requests/request-context.ts). Operator guide: [requests](../../doc/requests.md). Plan: `doc/plans/2026-12-04-talepler.md`.

Agent access: [companion](../agent-access-map/requests.md).

## Sub-features

- `board`: `requests/board` — owners and admins pick the request assistant and the planner; members who may write enter a request (title, what they need, product, urgency, wanted day, files); the board shows six columns derived from each request's state (Yeni, Cevap bekliyor, Planlanıyor, Yapılıyor, Kontrol, Bitti), filters (everyone, my requests, waiting for me), cancelled requests and the archive on request, and the menu row counts the requests waiting for the viewer.
- `request`: `requests/request` — one request's page: what was asked, what waits for whom (the request's own question answered in place, other decisions and tasks linked), its tasks, the assistant's brief, the conversation (comments and answered questions in one stream), files, and Tamam / Eksik var / edit / cancel for the person who wrote it and the company's owners and admins.
- `flow`: `requests/flow` — the request assistant gets every new request with a person's wake (chat lane); questions on the request go to the person who wrote it without a decision card; the planner opens tasks as its children (plan approval first for a big job); finished tasks put it in Kontrol; the 15-minute check nudges a new request nobody picked up, marks a stuck one and closes a finished one after the board's days.

## How to get to it (user POV)

### `board`

Open **Talepler** in the left menu (right under Karar merkezi, in both the full and the simple menu; `/<prefix>/requests`). Its badge counts the requests waiting for you. Without a set-up board, owners and admins see **Panoyu kur**, others read that it is not set up. **Yeni talep** (top right) or **Talep ekle** (under Yeni) opens the form; **Pano ayarları** opens the settings for owners and admins.

### `request`

Open a card on the board (`/<prefix>/requests/:requestId`); **Görev sayfasında aç** opens the request's own task.

### `flow`

Nothing to open: the request moves across the board as the assistant and the planner work. The assistant's and the planner's rules reach them in every run on the request ("Bu görev bir talep").

## Driving it with Playwright and the Paperclip API

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Create two agents (the assistant and the planner) and set the board with `PUT /api/companies/{companyId}/request-board`.

### `board`

Automated: [request board suite](../../server/src/__tests__/requests-board.test.ts) on embedded Postgres covers setup (members 403, another company's agent 422, the activity row), entering a request (the intake agent, a person's wake, viewers 403), the columns, the waiting counts per person, cancel with `include=cancelled`, other companies (404/403) and the 15-minute check; [view logic](../../ui/src/components/requests/request-model.test.ts) covers the filters and waiting lines; the [left menu](../../ui/src/components/departments/nav/ForkSidebar.test.tsx) and [menu model](../../ui/src/components/departments/nav/fork-nav-model.test.ts) tests cover the row and its count.

Manual: set the board up, enter a request with a file, and find it under Yeni; compare the columns with `GET /api/companies/{companyId}/requests`.

### `request`

Automated: the [request board suite](../../server/src/__tests__/requests-board.test.ts) covers the detail read (tasks, waits for whom, the person's check), Tamam (writer, owners and admins only; only in Kontrol), Eksik var (back to the assistant with a person's wake) and the run text; [view logic](../../ui/src/components/requests/request-model.test.ts) covers the answered questions in the conversation.

Manual: answer the request's own question on its page; the card moves out of Cevap bekliyor and the answer shows in the conversation. With all tasks done, press Tamam: the request reads "Bitti · Kabul edildi".

### `flow`

Automated: the suite above covers the question routing (`request_requester`, no card needed) and the lane rule (a person's wake on a request the agent holds); [decision routing](../../server/src/__tests__/departments-decision-routing.test.ts) and the [run lane](../../server/src/services/heartbeat/run-lanes.test.ts) suites still pass.

Manual: with a live assistant, enter a vague request and watch it ask one question; answer it and watch the request go to the planner, then its tasks open under it.

## Coverage gaps

- No live agent run has been driven through the whole flow yet (role texts are installed at go-live).
- No e-mail or push notice: the menu count and Kararlarım are the only notices (owner decision 2026-12-04).
- Cancelling a request leaves its open tasks running; they are stopped from their own pages.
