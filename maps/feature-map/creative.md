---
navigation: {"section":"Rooms, releases, and creative work (fork)","sectionOrder":75,"order":30}
---

# Creative pipeline and design proposals

Marketing pieces (video, picture, copy) and product design proposals are tasks with a brief, versions, pinned comments and a decision card per version, made for a release or campaign; product screens keep their current design, each with a chat that goes straight to the product's designer and every revision listed, and an approved design goes to the product's builder; campaigns and pieces record their numbers against targets.

Feature ID: `creative`.

Implementation: [creative pipeline](../../ui/src/pages/departments/CreativePipeline.tsx), [piece page](../../ui/src/pages/departments/CreativeItemPage.tsx), [product designs page](../../ui/src/pages/departments/ProductDesigns.tsx), [creative model](../../ui/src/components/departments/creative/creative-model.ts), [design model](../../ui/src/components/departments/designs/design-model.ts), [routes](../../server/src/routes/departments.ts), [creative service](../../server/src/services/departments/creative.ts), [design screens](../../server/src/services/departments/design-screens.ts), [design approval](../../server/src/services/departments/design-approval.ts), [performance](../../server/src/services/departments/performance.ts).

Agent access: [companion](../agent-access-map/creative.md).

## Sub-features

- `pieces`: `creative/pieces` — make a task a creative piece or design proposal with a brief, optionally for a release or campaign (the task joins it), move it through its stages and see the board by stage; closed pieces leave the board after 30 days.
- `versions`: `creative/versions` — add versions with their picture or video and the decision card that decides them; from `final` on only the piece's deciders, an owner or admin, or the agent doing the task move it.
- `comments`: `creative/comments` — comment on a version at a video second or a picture point; a person's comment also reaches the task thread and wakes the agent doing the task.
- `design-screens`: `creative/design-screens` — keep each product screen's current picture and the last proposal that changed it, and compare a proposal with the screen it changes.
- `design-revisions`: `creative/design-revisions` — write in a screen's chat as a fix (default) or a design change (the product's designer gets a proposal task and wakes at once, never through the PM), list every revision of every proposal with its verdict and the decider's reason, switch between them and compare two, reject a revision only with a reason (a rejected fix stays open for the next revision), and let a decider's approval open one build task for the product's builder with the designer's check and the coordinator's approval; an approved fix becomes the screen's current picture and the replaced one stays listed.
- `picture-sets`: `creative/picture-sets` — a version that is a set of pictures (App Store and custom product page screenshots, one per slot and language) made by the product's designer: the set by language on the piece page and in the decision's detail, each picture marked "Tamam" or "Düzelt" with a pinned note by the deciders, a review comment to the designer when the set is sent back, a picture marked fine that comes back unchanged keeps its mark, and the product's sets on its designs page.
- `performance`: `creative/performance` — record a campaign's or piece's numbers with targets and read whether they are on target.

## How to get to it (user POV)

### `pipeline-board`

Open **Creative pipeline** (`/creative`); filter by kind, stage and **Waiting for my decision**; create one with **New creative job**. A release or campaign page lists its pieces.

### `piece-page`

Open a piece (`/creative/:itemId`) for its brief and context, versions with their decisions, comments on the media, numbers and history; a design proposal also shows the product screens it changes.

### `product-designs`

Open a product's designs (`/designs/:projectId`) from **Designs** on a room's product card or from the **Product designs** row of product links on **Creative pipeline** (shown when design pieces have a product). Pick a screen; switch revisions, **Compare** two, write in the chat (it shows whether the designer is working, queued or idle), answer the open revision's card, and follow the build task after approval. Owners and admins set the designer, builder, decision type and design site with **Roles**.

### `picture-sets`

Open a piece whose newest version is a set (`/creative/:itemId`), or the product's designs page (`/designs/:projectId`, **Store pictures**), or the set's decision in the decision center. Pick a picture in its language row; as a decider choose **Fine** or **Fix…** (a note, pinned by clicking the picture); then answer the card.

## Driving it with Playwright and the Paperclip API

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Use a company with rooms (Creative decides `design` and `creative`), an open campaign, a disposable task with an image or video attachment, and a standard agent key assigned to the task. Run the server suites one file at a time.

### `pipeline-board`

Automated: [rooms and creative routes](../../server/src/__tests__/departments-rooms-creative.test.ts) cover piece access, task privacy, the stage rule, the source link and `closedWithinDays`; [pipeline page](../../ui/src/pages/departments/creative/CreativePipeline.test.tsx) and [creative model](../../ui/src/components/departments/creative/creative-model.test.ts) cover the board.

Manual: Create a piece for the campaign and confirm its task is now in the campaign with the brief's goal as its summary. Close a piece, then check that `GET /api/companies/{companyId}/creative-items?closedWithinDays=1` counts an old closed piece in `hiddenClosedCount` instead of listing it.

### `piece-page`

Automated: [rooms and creative routes](../../server/src/__tests__/departments-rooms-creative.test.ts) cover versions, decision cards, comment copies and the assignee wake; [piece page](../../ui/src/pages/departments/creative/CreativeItemPage.test.tsx) covers the page.

Manual: As the agent, add a version with a decision card on the same task. As the decider, choose **Request changes…** and confirm the version reads "Changes requested". Comment at a video second as a person and confirm the copy in the task thread and a new run of the assignee; an agent's own comment wakes nobody. As a member who does not decide creative work, moving the piece to `final` answers 403 `creative_stage_deciders_only`.

### `product-designs`

Automated: [design revision routes](../../server/src/__tests__/departments-design-revisions.test.ts) cover the screen chat (one proposal, parallel first messages, the designer's wake as a person's or an agent's request), one-call revisions with routed cards, the approval to one build task with its review and approval stages, privacy (a build task the reader may not read shows as `buildIssueHidden`), the chat's decision lines past many messages and the history guard (the picture and the task that holds it); [design fix routes](../../server/src/__tests__/departments-design-fix.test.ts) cover fix and change proposals, the reason on every design card's rejection (old cards too), a rejected fix that stays open with the reason on its task, the agent close refusals and their exceptions, and an approved fix that overwrites the screen's picture with the replaced one kept; [product designs page](../../ui/src/pages/departments/designs/ProductDesigns.test.tsx), [design chat](../../ui/src/components/departments/designs/DesignChat.test.tsx) (a point only with its revision, a refresh when the designer's run ends), [revision compare](../../ui/src/components/departments/designs/RevisionCompare.test.tsx) and [design model](../../ui/src/components/departments/designs/design-model.test.ts) cover the page.

Manual: Set a product's roles, register a screen with a baseline render as the designer, write in its chat as a person and confirm the proposal task for the designer and the designer's run; post two revisions with cards, compare them, approve the newer one and confirm the build task for the builder in the proposal's release.

### `picture-sets`

Automated: [creative sets suite](../../server/src/__tests__/departments-creative-sets.test.ts) covers the set version and its card's pictures, the set refusals, the people-only marks, notes that stay on the piece while the card waits, the review comment on a rejection and the carried `ok`; [set review](../../ui/src/components/departments/creative/CreativeSetReview.test.tsx) covers the language rows, the counts, the marks and the pinned fix note.

Manual: As the designer agent, post a version with `media` (two languages) and a card; as a decider mark one picture fine and one to fix with a pin, then send the card back and confirm the `Set v1 …` comment on the task; post v2 with the fine picture's same attachment and confirm it shows as approved in the previous version.

## Gotchas

- A piece is its task: task privacy, task write access and comment access apply, and a private task's piece answers 404.
- A decision card must be an open question on the same task, asked of people, and decides one version only.
- Moving a piece to another release or campaign moves its task too; check both the piece and the task's roadmap entry.
- Performance numbers are recorded by people or agents; nothing pulls them from ad or store platforms.
- A screen's chat never goes through the PM; only one proposal per screen is open at a time, and an approved design takes no new revision (start a new proposal by writing in the chat again).
- A proposal whose task was closed while its piece stayed open is cancelled by the next message, which opens a new proposal; closing a piece withdraws its waiting cards, and an answer to a closed design's card opens no build task.
- After approval the designer, not the server, usually closes the proposal task (the approval wakes it); a chat that asked for the change hears back only then.
- A fix with a revision is cancelled only by a person (an agent gets 403 `design_fix_open`); a fix whose message was only a question has no revision and may be closed by its designer.
- A set's marks are people's: agents get 403 `creative_media_people_only`; only the newest version's pictures are marked (409 `creative_media_old_version`).
- A person's note on a picture waits on the piece while the set's card waits; the answer wakes the designer once, with the review comment.
