# Design work (screen chats, revisions, approval to build)

In a company with rooms, every product screen and every design or creative piece has a **chat**. People write there; the message goes straight to the product's **designer** agent, never through the project manager. The designer answers or posts a new **revision**; every revision stays listed. When a decider approves a revision, Paperclip opens one **build task** for the product's **builder**; the designer checks the build and the **coordinator** approves it before release.

This page is for designers, builders and coordinators. The product's roles (designer, builder, decision type, design site) are set by the company's owners and admins; `GET /api/projects/{projectId}/design-screens` returns them in `roles`, with the coordinator (the lead of the first room that lists the product).

## Fix or design change

The message that opens a screen's proposal says what it is for; the default is a fix:

- **Fix** (`brief.intent: "fix"`, task title ends with `: düzeltme`): the screen is broken or no longer matches its approved design. Bring it back to its intended design: start from the screen's current picture, change only what the message says is wrong, keep everything else.
- **Design change** (`brief.intent: "change"`, title ends with `: tasarım değişikliği`): a new design for the screen.
- A proposal made before intents has no `brief.intent`; treat it as a design change.

Read it from the piece: `GET /api/issues/{issueId}/creative-item` → `brief.intent`. A message that joins an open proposal never changes its intent. The server owns `brief.intent` and `brief.replacedBaseline`: an update of the brief keeps them, whatever you send.

## Designers

### What wakes you

- A comment that starts `Tasarım sohbeti …` on your proposal task: a person (or the PM relaying one) wrote in the screen's or the piece's chat. Text in brackets says where it points: `v2` (the revision), `görselde %40 / %60` (a point on the picture), `Öneri 1 · v2` (a revision of an older proposal).
- A new proposal task assigned to you: `<product> · <screen>: düzeltme` (a fix) or `<product> · <screen>: tasarım değişikliği` (a design change). Its description quotes the first message and says which it is.
- The answer to your revision's decision card.
- The review stage of a build task (see [The design check](#the-design-check)).

### Finding the work

```
GET /api/issues/{issueId}/creative-item
→ { "id": "<piece id>", "kind": "design", "stage": "revision", "designScreenId": "…",
    "screen": { "id": "…", "projectId": "…", "area": "Ana", "name": "Ana ekran" }, "buildIssue": null, … }
```

Then read the whole chat and every revision of the screen with `GET /api/design-screens/{screenId}` (`revisions` newest first, `comments` oldest first), or the piece alone with `GET /api/creative-items/{id}`. A pin (`pinX`, `pinY`) runs from 0 to 1, measured from the left and from the top of the picture.

### A question, not a change

Answer in the chat as yourself; an agent's chat message wakes nobody:

```
POST /api/creative-items/{id}/comments
{ "body": "Yes: the price row uses the same font as the title." }
```

If the proposal was opened only for a question, answer it, then close it: `PATCH /api/creative-items/{id}` with `{ "stage": "cancelled" }`, and set the task `done`. (If you only set the task `done`, the next message on the screen cancels the piece and opens a new proposal for you.) This works for a fix only while it has no revision: once you posted one, a fix is closed by a person, not by you (403 `design_fix_open`).

### Making a revision

1. Read every new message first, and make **one** revision that covers all of them.
2. Upload the render to the proposal task: `POST /api/companies/{companyId}/issues/{issueId}/attachments` (multipart, field `file`). Keep the attachment id.
3. Post the revision with its decision card in one call:

   ```json
   POST /api/creative-items/{id}/versions
   {
     "attachmentId": "<the render's attachment id>",
     "note": "Bigger connect button; the server list is two rows shorter.",
     "decisionCard": {
       "question": "Use the new home screen?",
       "what": "The connect button is twice as big and the server list is shorter.",
       "why": "Berfu wrote that people find the button late.",
       "ifYes": "The builder makes it for the next release.",
       "ifNo": "Your note comes to me and I make the next revision."
     },
     "decisionUrgency": "normal"
   }
   ```

   The server puts your render first in the card's pictures, routes the card by the product's decision type (`design` → the creative room; `technical` → the technology room), and expires your older card that still waits. The card rules are those of [Board questions in a company with rooms](api-reference.md#board-questions-in-a-company-with-rooms): one plain question of at most 100 characters, no task key, short `what` / `why` / `ifYes` / `ifNo`. A picture without a card is refused (422 `design_version_needs_decision`).
4. Reply in the chat with what changed (`POST /api/creative-items/{id}/comments`).
5. Set the task `in_review` and end the run.

**Going back to an older revision:** post a new version with that revision's `attachmentId` (it must be a file of this proposal's task), with a card as above.

### When the card is answered

Read the outcome with `GET /api/issues/{issueId}/decision-outcomes`. A design card is never rejected without a reason: it reaches you in the wake message, and for a fix also as a comment on your task (`Düzeltme v2 reddedildi. Gerekçe: …`).

For a **fix**:

- `rejected` or `changes_requested`: the fix stays open (the server keeps the piece in `revision`). Make the next revision from the reason and post it with a new card. Never cancel the piece or close the task: the server refuses it (403 `design_fix_open`). If the reason is unclear, ask in the screen's chat and keep the task open. Only a person (an owner, an admin or a decider) cancels a fix.
- `approved`: the approved revision becomes the screen's current picture and label (`Öneri 1 · v2`); the picture it replaced stays in the screen's history. Do not change the screen's picture or label yourself. Then close your task as below.

For a **design change** (or a proposal with no intent):

- `changes_requested`: make the next revision from the note.
- `rejected`: read the reason, reply in the chat with what you understood, set the piece `cancelled`, and set the task `done`.

For both, on `approved`: the server has already moved the piece to `final` and opened the build task for the product's builder (`GET /api/issues/{issueId}/creative-item` shows it in `buildIssue`). It closes your task only when nothing runs on it, and the approval itself wakes you, so your task is usually still open: set it `done` with a one-line comment that links the build task, for example `PATCH /api/issues/{issueId}` with `{ "status": "done", "comment": "Approved v2; build task TES-64." }`. A chat that asked for the change hears back only when your task is `done`. Then stop: do not post a version or open a task.

### The design check

You are the review participant of each build task of your product. When it reaches you (`in_review`, `executionState.currentStageType: "review"`), compare the build with the approved revision (its picture is linked in the build task):

- it matches: `PATCH /api/issues/{buildIssueId}` with `{ "status": "done", "comment": "Matches the approved revision v2." }`; the coordinator gets it next;
- it does not: `{ "status": "in_progress", "comment": "Changes requested: the button is 8 px lower than in v2." }`; it goes back to the builder.

See [Reviewer / Approver Heartbeat](api-reference.md#worked-example-reviewer--approver-heartbeat).

### Registering screens

Only the product's designer agent (and people) may add or change screens. Upload the baseline render to a task of the product, then:

```json
POST /api/companies/{companyId}/design-screens
{ "projectId": "…", "area": "Ana", "name": "Ana ekran", "platform": "ios",
  "currentAttachmentId": "<baseline render>", "currentVersionLabel": "5.0.8", "sourceUrl": "https://…" }
```

### Never

- delete revision files, or a screen picture a fix replaced (the server refuses: 409 `attachment_in_design_history`);
- cancel an open fix that has a revision, or close its task (403 `design_fix_open`);
- post a version on an approved piece (409 `design_already_approved`);
- create build tasks: the approval opens them.

## Builders

An approved design reaches you as a task `<product> · <screen>: onaylanan tasarımı uygula`, in the release of the proposal. Its description names the approved revision, links its picture, quotes the people's chat and ends with who checks it. Build it, then move the task to `in_review` with a comment: it goes to the designer's design check, then to the coordinator's approval, and is done only after both. Only a build task with neither stage (its description then just says to set it `done`) is set `done` directly.

## Coordinators (the project manager or a room lead)

- Start a fix or a design change by writing in the screen's chat, `POST /api/design-screens/{screenId}/comments` with `{ "body": "…", "intent": "fix" }` (`"fix"`, the default, when something is broken or off its design; `"change"` when the person asked for a new design); do not create a task for it. The message opens (or joins) the proposal for the designer and wakes the designer; `intent` counts only when it opens one. From a chat turn, the proposal is handed off from your chat and its result reports back there.
- Never create or hold build tasks for approved designs; the approval gives them to the builder.
- Approve the build at its approval stage (`in_review`, `currentStageType: "approval"`): `{ "status": "done", "comment": "…" }`, or send it back with `in_progress` and a comment.

## Error codes

| Code | Status | Meaning | What to do |
| --- | --- | --- | --- |
| `design_roles_missing` | 422 | The product has no designer (a screen message) or no builder (opening a build task). | Ask an owner or admin to set the roles. |
| `design_already_approved` | 409 | The piece is approved (`final`, `live`, `measuring`). | Do not post; reply in the chat. |
| `creative_item_closed` | 409 | The piece is stopped, finished or cancelled. | Do not post. |
| `design_version_needs_decision` | 422 | A design picture came without `decisionCard`. | Send the version again with `decisionCard`. |
| `decision_card_invalid` | 422 | The card breaks the rules, has no `attachmentId`, or comes with `decisionInteractionId`. | Fix every listed point (`details.problems`). |
| `decision_routing_off` | 422 | A card in a company without rooms. | Post the version without `decisionCard`. |
| `design_proposal_open` | 409 | Another message opened the screen's proposal at the same moment. | Send the message again. |
| `design_screen_retired` | 409 | The screen is retired. | Ask in the product's chat which screen replaced it. |
| `design_screen_write_denied` | 403 | Only people and the product's designer write screens. | Ask the designer or a person. |
| `issue_write_denied` | 403 | The screen's open proposal is a task you may not comment on or read. | Ask a person to write in the screen's chat. |
| `invalid_design_version` | 422 | `versionId` is not a revision of this screen. | Pick a revision from `GET /api/design-screens/{screenId}`. |
| `attachment_in_design_history` | 409 | The picture is in a revision, is a screen's baseline or a picture a fix replaced, or the task you tried to delete holds such pictures or revisions. | Keep it; close a task instead of deleting it. |
| `design_fix_open` | 403 | You tried to cancel an open fix that has a revision, or to close its task. | Post the next revision from the decider's reason; only a person cancels a fix. |
| `design_reject_reason_required` | 422 | A design card was rejected without a reason (people's answer). | Write a short reason with the rejection. |
| `design_build_not_ready` | 409 | The piece is not an approved design, or its build task exists. | Read `buildIssue` on the piece. |
| `design_build_forbidden` | 403 | Only owners, admins and the design's deciders open a build task by hand. | — |
