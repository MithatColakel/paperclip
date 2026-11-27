---
navigation: {"section":"Rooms, releases, and creative work (fork)","sectionOrder":75,"order":30}
---

# Creative pipeline and design proposals

Marketing pieces (video, picture, copy) and product design proposals are tasks with a brief, versions, pinned comments and a decision card per version, made for a release or campaign; product screens keep their current design, and campaigns and pieces record their numbers against targets.

Feature ID: `creative`.

Implementation: [creative pipeline](../../ui/src/pages/departments/CreativePipeline.tsx), [piece page](../../ui/src/pages/departments/CreativeItemPage.tsx), [creative model](../../ui/src/components/departments/creative/creative-model.ts), [routes](../../server/src/routes/departments.ts), [creative service](../../server/src/services/departments/creative.ts), [design screens](../../server/src/services/departments/design-screens.ts), [performance](../../server/src/services/departments/performance.ts).

Agent access: [companion](../agent-access-map/creative.md).

## Sub-features

- `pieces`: `creative/pieces` — make a task a creative piece or design proposal with a brief, optionally for a release or campaign (the task joins it), move it through its stages and see the board by stage; closed pieces leave the board after 30 days.
- `versions`: `creative/versions` — add versions with their picture or video and the decision card that decides them; from `final` on only the piece's deciders, an owner or admin, or the agent doing the task move it.
- `comments`: `creative/comments` — comment on a version at a video second or a picture point; a person's comment also reaches the task thread and wakes the agent doing the task.
- `design-screens`: `creative/design-screens` — keep each product screen's current picture and the last proposal that changed it, and compare a proposal with the screen it changes.
- `performance`: `creative/performance` — record a campaign's or piece's numbers with targets and read whether they are on target.

## How to get to it (user POV)

### `pipeline-board`

Open **Creative pipeline** (`/creative`); filter by kind, stage and **Waiting for my decision**; create one with **New creative job**. A release or campaign page lists its pieces.

### `piece-page`

Open a piece (`/creative/:itemId`) for its brief and context, versions with their decisions, comments on the media, numbers and history; a design proposal also shows the product screens it changes.

## Driving it with Playwright and the Paperclip API

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Use a company with rooms (Creative decides `design` and `creative`), an open campaign, a disposable task with an image or video attachment, and a standard agent key assigned to the task. Run the server suites one file at a time.

### `pipeline-board`

Automated: [rooms and creative routes](../../server/src/__tests__/departments-rooms-creative.test.ts) cover piece access, task privacy, the stage rule, the source link and `closedWithinDays`; [pipeline page](../../ui/src/pages/departments/creative/CreativePipeline.test.tsx) and [creative model](../../ui/src/components/departments/creative/creative-model.test.ts) cover the board.

Manual: Create a piece for the campaign and confirm its task is now in the campaign with the brief's goal as its summary. Close a piece, then check that `GET /api/companies/{companyId}/creative-items?closedWithinDays=1` counts an old closed piece in `hiddenClosedCount` instead of listing it.

### `piece-page`

Automated: [rooms and creative routes](../../server/src/__tests__/departments-rooms-creative.test.ts) cover versions, decision cards, comment copies and the assignee wake; [piece page](../../ui/src/pages/departments/creative/CreativeItemPage.test.tsx) covers the page.

Manual: As the agent, add a version with a decision card on the same task. As the decider, choose **Request changes…** and confirm the version reads "Changes requested". Comment at a video second as a person and confirm the copy in the task thread and a new run of the assignee; an agent's own comment wakes nobody. As a member who does not decide creative work, moving the piece to `final` answers 403 `creative_stage_deciders_only`.

## Gotchas

- A piece is its task: task privacy, task write access and comment access apply, and a private task's piece answers 404.
- A decision card must be an open question on the same task, asked of people, and decides one version only.
- Moving a piece to another release or campaign moves its task too; check both the piece and the task's roadmap entry.
- Performance numbers are recorded by people or agents; nothing pulls them from ad or store platforms.
