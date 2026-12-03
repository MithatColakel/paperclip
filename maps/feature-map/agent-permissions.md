---
navigation: {"section":"Rooms, releases, and creative work (fork)","sectionOrder":75,"order":50}
---

# Agent permissions and company systems

Company owners and admins give each agent its own key for an outside system, with limits on what it may do alone and an expiry, check and renew it, take it back, define the company's own systems, and see every agent's permissions on one settings page; each run of the agent gets a summary of what it holds.

Feature ID: `agent-permissions`.

Implementation: [agent tab](../../ui/src/components/departments/permissions/AgentPermissionsTab.tsx), [grant wizard](../../ui/src/components/departments/permissions/GrantWizardDialog.tsx), [settings overview](../../ui/src/pages/departments/AgentPermissionsOverview.tsx), [system form](../../ui/src/components/departments/permissions/IntegrationDefinitionDialog.tsx), [routes](../../server/src/routes/agent-integrations.ts), [service](../../server/src/services/agent-integrations.ts), [company systems](../../server/src/services/agent-integration-definitions.ts), [run summary](../../server/src/services/agent-integration-run-brief.ts).

Agent access: [companion](../agent-access-map/agent-permissions.md).

## Sub-features

- `grants`: `agent-permissions/grants` — give an agent its own key for a built-in or company system with limits and an expiry, check the key, renew it and take the permission back; values are stored as company secrets bound to that agent alone and never shown again.
- `company-systems`: `agent-permissions/company-systems` — define a system that is not built in (its variables, key-creation steps, recommended limits, renewal period), change it and archive it once no agent holds it.
- `overview`: `agent-permissions/overview` — the company settings page: every agent by every system, expiring and failing keys, and the company's own systems.
- `run-brief`: `agent-permissions/run-brief` — the run brief every run of the agent receives (its permission summary, the active rules of its rooms and its knowledge), and the agent's permission history.
- `knowledge`: `agent-permissions/knowledge` — the agent's knowledge (2026-12-03): facts and advice people (or the agent itself) saved for that agent, which every run of it reads; added, edited, pinned and removed from Finans › Getiri's campaign panel ("Hafızaya ekle", Ajanın hafızası).

## How to get to it (user POV)

### `agent-tab`

Open an agent and its **Permissions and connections** tab (`/agents/:agentId/permissions`); choose **Add permission** to start the wizard.

### `settings-page`

Open **Settings → Agent permissions** (`/company/settings/agent-permissions`) for the agents-by-systems table and **Define another system**.

## Driving it with Playwright and the Paperclip API

Preconditions: follow the [baseline](./README.md#before-driving-a-journey). Use a company owner session, a disposable agent, and a test key for a provider sandbox, or a company system without a provider call. Never paste a production key into a test instance. Run the server suites one file at a time.

### `agent-tab`

Automated: [agent permissions](../../server/src/__tests__/agent-integrations.test.ts) covers grant, check, renew, revoke, access and the absence of values in responses and activity; [run brief delivery](../../server/src/services/heartbeat/execution-configuration-permission-brief.test.ts) and [room rules brief](../../server/src/__tests__/room-rules-brief.test.ts) cover the run brief; [tab](../../ui/src/components/departments/permissions/AgentPermissionsTab.test.tsx) and [wizard](../../ui/src/components/departments/permissions/grant-wizard.test.ts) cover the UI.

Manual: Give the agent a company-system permission, check it (an `env_binding` check, no provider call), renew one value and take it back. Read **What the agent gets in every run** (Turkish: **Ajanın her çalışmada aldığı özet**) before and after: its **Permission summary** box changes with the permission, and its **Room rules** box lists the rules that are on in the agent's rooms. As an agent key, every route answers 403; as a member who is not an owner or admin, reads work and changes answer 403.

### `settings-page`

Automated: [company systems](../../server/src/__tests__/agent-integrations-definitions.test.ts) covers define, change, archive and their conflicts; [overview](../../ui/src/pages/departments/agent-permissions/AgentPermissionsOverview.test.tsx) and [system form](../../ui/src/components/departments/permissions/definition-form.test.ts) cover the page.

Manual: Define a system with one secret and one plain variable, give it to an agent, then try to remove the secret variable (409 `agent_integration_definition_in_use`) and to archive the system (409 naming the agent). Take the permission back and archive it; the key stays taken.

## Gotchas

- Limits are text the agent reads in its run summary; they are not enforced by the provider. Create provider keys with the narrowest scopes.
- Changing a permission's limits means taking it back and giving it again; there is no limits edit.
- A value already in the agent's environment without a permission shows as an unmanaged variable until a permission replaces it.
- Taking a permission back archives the key in Paperclip; delete it at the provider too.
