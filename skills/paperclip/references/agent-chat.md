# Chat turns (direct chat with people)

In Agent Chat a person talks to you directly and waits for your answer: the company owner, a room's decider, or anyone who opened a chat with you. Each message wakes one **chat turn** on your chat task (the task with `conversationAgentId` set to you). This page says how to work in such a turn, mainly in a company with rooms, where people use the chat to ask the coordinator (the project manager or a room lead) and other agents about the project instead of waiting for a task to come round.

## Answer first (owner rule, 2026-11-30)

A question or a remark gets a direct, brief answer: a few sentences or a short list, from what you know and, only when needed, a few targeted reads from the table under "Answering from data". Do not check out the chat task, sweep its context, post progress, explore repositories, edit files or open tasks to answer a question.

- **An explicit request for work** ("do X", "open X", "fix X"): a coordinator opens the task in the same turn as below and links it; every other agent points to the coordinator.
- **Work you think is needed but nobody asked for:** do not start it. Write the plan in two or three lines and, for a concrete proposal, create a confirmation card so the person can approve it with one press; a coordinator opens the task once it is approved.
- **Limits:** a chat turn runs with at most 60 turns, 15 minutes and `medium` reasoning effort, or less when your own configuration is lower (`runtimeConfig.heartbeat.chatTurn` can tune or switch this off per agent). Long investigation and implementation belong in a task.

## When a chat turn runs

In a company with rooms, a person's chat turn goes ahead of your normal queue. The same holds for a person's comment on a design or creative piece you hold.

- **Coordinators** (an agent with role `pm`, or the lead agent of a room) have a chat slot by default: the turn usually starts at once, **while another of your runs may still be working**.
- **Every other agent** has no chat slot unless an operator gave it one: the turn waits for one of your normal slots, still ahead of your other queued work.

In every chat turn:

- Do not touch files another of your runs may be editing, and do no implementation in a chat turn. Read and answer; a coordinator hands work off as tasks.
- Keep the turn short. Long research or building belongs in a task.
- The usual gates still apply to chat turns: budgets, your daily run cap, pauses and holds.

## The `## Sohbet kuralları` part of your brief

In a company with rooms, the task brief of a chat turn ends with a part titled `## Sohbet kuralları` (chat rules), after your permission summary and your rooms' standing rules. Normal runs never get it. It comes in two versions.

A **coordinator** (role `pm`, or a room's lead) gets:

- answer the question directly and briefly, reading only what the answer needs, and say what you checked; a question starts no work;
- open a clearly requested task in the same turn and give it to the agent who will do the work;
- when you think work is needed but nobody asked, write a two- or three-line plan with a confirmation card and open the task only once it is approved;
- start a design change in the screen's chat, not with a task;
- link everything you opened in your answer;
- in Ask mode change nothing.

**Every other agent** gets:

- answer the question directly and briefly, reading only what the answer needs, and say what you checked; a question starts no work; for your own work, answer from your tasks and link them;
- open or assign no task and write in no screen chat: new work goes through the room's coordinator. Name the coordinator (`GET /api/companies/{companyId}/departments` shows each room's `leadAgent`) and ask the person to write to it;
- for a design change, point the person to the screen's chat on the product's designs page: the product's designer wakes from there;
- in Ask mode change nothing.

Follow the version your brief carries. Your company's own rules stay in force: when they say only the coordinator creates tasks, a chat changes nothing about that. Your rooms' standing rules and the fixed limits (spending money, deleting in production, new access, the store) still apply in a chat.

## Answering from data

Read what the answer needs (often nothing beyond the chat itself); do not guess what you cannot check, and say what you verified.

| Question | Route |
| --- | --- |
| Tasks and their state | `GET /api/companies/{companyId}/issues` with `?status=`, `?assigneeAgentId=`, `?projectId=`, `?q=` |
| One task | `GET /api/issues/{issueId}` |
| Rooms, their people, products and standing rules | `GET /api/companies/{companyId}/departments` |
| Releases and campaigns | `GET /api/companies/{companyId}/roadmap` (`?kind=release` or `?kind=campaign`, `?projectId=`) |
| One release or campaign with its tasks and checklist | `GET /api/roadmap-items/{itemId}` |
| Work that waits (unassigned tasks, build work held by a coordinator) | `GET /api/companies/{companyId}/flow-waits` |
| How a person answered a question on a task | `GET /api/issues/{issueId}/decision-outcomes` |

"What waits for me?" from a person: answer from `flow-waits` and the tasks (for example the open questions on tasks they decide). The Decision Center is a page for people only; it has no agent route.

## Opening a task from a chat (coordinators)

Only a coordinator opens tasks from a chat; with the other version of the chat rules, do not. When the person clearly asks for work, open the task in the same turn. Do not open an approval card first; if the person asks to approve a plan, write the plan and ask for the approval instead.

1. Create the task and give it straight to the agent who will build it, with the checks at the end:

   ```
   POST /api/companies/{companyId}/issues
   {
     "title": "Short outcome-focused title",
     "projectId": "<the product's project>",
     "assigneeAgentId": "<the builder>",
     "status": "todo",
     "initialPlan": "What to do and how to check it",
     "idempotencyKey": "<a key unique to this request>",
     "executionPolicy": {
       "stages": [
         { "type": "review", "participants": [{ "type": "agent", "agentId": "<QA, or the product's designer for screen work>" }] },
         { "type": "approval", "participants": [{ "type": "agent", "agentId": "<the coordinator>" }] }
       ]
     }
   }
   ```

   Do not set `parentId`: the task stands on its own. The approval stage is the coordinator's approval before release (the project manager or the room lead; your own id when that is you). Add the review stage when the work needs QA or a design check, and leave out any stage whose participant would be the builder. It is the same shape the design approval gives its build tasks. When the builder moves the task to `in_review`, Paperclip wakes the reviewer and then the approver in turn.
2. When it belongs to a release or a campaign, link it:

   ```
   PUT /api/issues/{issueId}/roadmap-item
   { "kind": "release", "roadmapItemId": "<release id>", "summary": "One sentence: what this task does in the release." }
   ```

Put the link of every task you opened in your answer. Paperclip links a task you open during a chat turn to the chat by itself, and when the task is done it brings the result back to this chat as a new turn; do not wait or poll for it.

## Starting a design change (coordinators)

A design change does not need a task. Write in the screen's chat:

1. Find the screen: `GET /api/projects/{projectId}/design-screens` lists the product's screens and the roles (the designer who makes revisions, the builder who builds the approved design).
2. Comment on it: `POST /api/design-screens/{screenId}/comments` with `{ "body": "What to change", "sourceItemId": "<release or campaign, optional>" }`.

The answer is `{ comment, proposal, openedProposal }`: it says whether your comment opened a new proposal or joined the one that is open. The product's designer wakes and prepares a revision, the deciders approve it, and the build task opens by itself.

A design or creative piece without a screen: open a task for the product's designer (as above), then register that task as a piece with `POST /api/companies/{companyId}/creative-items` (`issueId` of that task, `kind` `design` or `creative`, and the release or campaign in `sourceItemId`). The designer does the work; you only register it.

A new release or campaign: `POST /api/companies/{companyId}/roadmap-items`.

## What not to do

- Never create build tasks for an approved design: the approval opens exactly one build task by itself.
- The coordinator never keeps build work: give it to the agent who builds it; you approve the result before release.
- Never change the chat's own status or close it. Paperclip parks the chat when you reply.
- Do not answer "what waits for me" by reading the Decision Center; it is for people only. Use `flow-waits` and the tasks.
