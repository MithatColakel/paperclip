# Agent knowledge (fork)

Facts and advice saved for **one** agent, which reach every run of that agent. Owner request, 2026-12-03: "Bizim
verdiğimiz öğütler ve bilgilerin bir şekilde sistemsel olarak onun bilgi memorisine eklenmesi gerekiyor. Bu sayede …
daha sonraki verilecek kararlarda … bu bilgileri kullanabilmesi lazım." Only that agent gets them.

## Storage

`agent_knowledge_entries` (migration 0393), company-scoped:

| Column | Meaning |
|---|---|
| `agent_id` | The agent the entry is for (cascade on delete). |
| `body` | 1–1000 characters. Never a key or a password (the UI says so). |
| `subject_kind`, `subject_id`, `subject_label` | null = general; `business_campaign` = one Finance ad campaign, with its name when saved. |
| `source` | `board` (a person saved it) or `agent` (the agent saved it). |
| `pinned` | Pinned entries come first. Only people pin. |
| `source_issue_id`, `source_comment_id` | The chat (task) and message it came from, when any. |
| `archived_at` (+ who) | Removed entries stay for the audit and never reach a run. |

An agent holds at most 200 active entries (422 `agent_knowledge_full`).

## How it reaches the agent

The run brief (`server/src/services/agent-integration-run-brief.ts`) has four parts, each left out when empty:
permissions, room rules, **knowledge** (`server/src/services/agent-knowledge-brief.ts`), and on chat turns the chat
rules. The knowledge part is `## Hafızan: sana verilen bilgiler ve öğütler`, a fixed intro (entries never lift a
permission, a room rule or a decision the agent must ask for; a person's entry outranks the agent's; how to save new
advice), then the active entries: pinned first, then the newest, whole entries only, at most 30 entries and 4000
characters; a closing line counts the rest and names `GET /api/agents/me/knowledge`. The text holds no clock, no id
and no person, so a resumed session keeps its context until an entry changes. It reaches task, timer and chat runs on
every executor (local, SSH runners, Mac Fleet sandboxes, the native runner) the way the room rules do: it is prompt
text, nothing is synced. The agent page's run brief preview shows it as its own box ("Hafıza").

## API

| Route | Who | What |
|---|---|---|
| `GET /api/agents/:agentId/knowledge` | Board members of the agent's company | Entries (`?subjectKind=&subjectId=&includeArchived=`), `canWrite`, `activeCount`, `inBriefCount`. |
| `POST /api/agents/:agentId/knowledge` | Company owners and admins, deciders of a live room that lists or leads the agent, and for a campaign entry the Finance owners and marketing deciders | Save an entry (`source: board`). |
| `PATCH /api/agent-knowledge/:id` | The same | Change the text or the pin, archive, restore. |
| `GET /api/agents/me/knowledge` | The agent, with a run-bound token of a standard key | Its entries. |
| `POST /api/agents/me/knowledge` | The same | Save an entry (`source: agent`, never pinned). |
| `PATCH /api/agents/me/knowledge/:id` | The same | `{ "archived": true }` on an entry it saved itself; a person's entry answers 409. |

The `/agents/me` routes are on the sandbox callback bridge (`packages/adapter-utils/src/sandbox-callback-bridge.ts`), so
SSH and Mac runs reach them; the people's routes are not. Every write is logged in the agent's company:
`agent.knowledge_created`, `agent.knowledge_updated`, `agent.knowledge_archived`, `agent.knowledge_restored`
(the entry id, its subject and the text; never a secret).

## Where people use it

Finans › Getiri › a campaign's panel: the chat with the campaign agent has "Hafızaya da ekle" (save the message as it
is sent) and "Hafızaya ekle" on each earlier message of the person; under the chat, "Ajanın hafızası" lists this
campaign's entries or all of them, with add, edit, pin and remove. In a campaign chat the agent is told (its turn's
context and SKILL.md "Your knowledge.") to save lasting advice itself and to say so in one line.
