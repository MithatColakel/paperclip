# Finance (Finans) — agent access

Product map: [Finance (Finans)](../feature-map/business-finance.md).

Feature ID: `business-finance`.

Review date: 2026-11-28, updated 2026-12-01 (phase 1a: sources and connections; phases 1b to 3, AppsFlyer, AdMob and DigitalOcean: below). Source: the uncommitted working tree
of the fork branch `feat/departments-roadmap` (base `2edf1257c7`), including the round-3 mounts in `server/src/app.ts`,
the OpenAPI registration in `server/src/routes/openapi.ts`, the round-4 device decisions of 2026-11-28 (re-check of
a connected source, `device_provider_key_in_use`, `keyState` on every check answer, no rejection row for
`device_key_pending`), the round-5 fixes of the phase-1a review (device task texts without names, one answer for
every refused report caller, the re-check target, activation refusing an inactive key, the device row cap) and the
round-6 decisions on its open items (the module gate on device batches only, cancel refusing an activated setup, the
5,000-campaign cap with coded refusals, activation checking the key's bindings, 422 `source_name_invalid`).

This is a source-reviewed record of the phase-1a capabilities; `device-setup` and `settings` are operation-reviewed,
the others are baselines. No live agent execution is claimed. Every operation below is in the OpenAPI document: the
owner routes are in `BOARD_ONLY_OPERATIONS`, `GET /access` and the setup report are open to authenticated callers, and
the four signed device routes are in `PUBLIC_OPERATIONS` with the `BusinessFinanceDeviceSignature` scheme. Follow the
[map contract](../README.md) for format, permission checks, evidence and maintenance; the design is
[Finance](../../doc/business-finance.md) (§5 permissions, §6 API, §9 device contract).

Sandbox, SSH-runner and Mac Fleet runs reach the agent operations (the AA, OA and SA columns of doc §5.2: `GET /access`,
the area, budget, return, attribution and campaign-money reads, the drafts, the overrun, stop and connection cards, and
the kit's setup report) through the [callback bridge allowlist](../../packages/adapter-utils/src/sandbox-callback-bridge.ts)
(its Fork block, 2026-12-01; [route suite](../../packages/adapter-utils/src/sandbox-callback-fork-routes.test.ts)). The
routes for people (owners and marketing deciders) stay off it, and the four signed device routes never use a run's
bridge: the kit calls them at the public URL with no `Authorization` header (doc §9.3, §9.4).

Phase 1b (reviewed 2026-11-29, the round-7 build and the round-8 integration of the same working tree) adds `areas`,
`overview`, `companies-summary`, `budget`, `budget-requests`, `decision-cards`, `ledger`, `fx-rates` and `setup`;
`areas`, `budget` and `decision-cards` are operation-reviewed, because their reads, drafts and cards are open to
authorized agents while their other operations are not. Their owner routes join `BOARD_ONLY_OPERATIONS`; `GET /areas`,
`GET /budgets`, `PUT /budget-drafts`, `POST /budgets/copy-month`, `POST /budget-requests` (agents refused at run time),
`POST /budget-overruns`, `POST /connection-requests` and `GET /decision-links/{interactionId}` stay open to board and
agent callers in OpenAPI (doc §12.2), and the route checks below decide. Authorized agents use them through agent REST
or native `call_api`; [the agent skill reference](../../skills/paperclip/references/business-finance.md) tells them how,
with ids only (H2). Round 9 (reviewed 2026-11-29, the fixes of the phase-1b review in the same working tree): a
low-trust run reads role `none` (review #9), an open card's host task can be neither deleted nor closed by an agent
(decision A, under `decision-cards`), a request from an agent's draft keeps its targets (review #6), and Bütçe counts
ad spend that arrived before its area (decision B).

Phase 2 (reviewed 2026-11-29, the round-10 build and the round-11 integration of the same working tree) adds
`returns`, `campaigns`, `stop-cards`, `campaign-money` and `room-money`; all but `room-money` are operation-reviewed,
because their reads or their card are open to authorized agents while their other operations are not. None of the
seven phase-2 operations is in `BOARD_ONLY_OPERATIONS`: all stay open to board and agent callers in OpenAPI, and
`GET /campaigns`, `PATCH /campaigns/{campaignId}` and `PUT /roadmap-items/{roadmapItemId}/money-settings` refuse agents
at run time, like `POST /budget-requests` (doc §5.2, §6.4, §12.2). The
round-10 follow-ups are recorded where they apply: the tree-control cancel guard (`decision-cards`), the ad-channel
product rule (`areas`) and `unmapped_spend` (`overview`), and the expected-against-actual history under `budget`.
Round 12 (reviewed 2026-11-29, the gap fill in the same working tree) adds phase 2's one owner-only route,
`PUT /budgets/campaigns/{roadmapItemId}` (in `BOARD_ONLY_OPERATIONS`, under `budget`/`set`), campaign budget requests by
owners and marketing deciders (`budget-requests`), Getiri's verdicts on Bütçe's children (`budget`/`read`) and the
`stop_card` attention items (`overview`). Round 13 (reviewed 2026-11-29, the fixes of the phase-2 review): Getiri's
source names follow the product read rule for agents too (decision A, `returns`), the deciders and owners of a card on
a private product get read grants on its host task (decision B, `decision-cards`, `stop-cards`), a row's `decision`
carries the end of a "Devam et" wait (decision C, `returns`), an owner's re-pull re-reads returns data (decision D,
`sources`), a campaign target is kept before its budget (decision E, `campaign-money`) and `PATCH /campaigns` refuses
an unreadable attribution key (decision F, `campaigns`). No agent gained or lost an operation in either round.

Phase 3 (reviewed 2026-11-30, the round-14 build and the round-15 integration of the same working tree) adds
`month-close`, `cash` and `long-term`. The month close's four operations and the cash view's two are owner-only and in
`BOARD_ONLY_OPERATIONS` (`restricted` for agent identity, operation-reviewed); `GET /returns/long-term` stays open to
board and agent callers in OpenAPI and serves authorized agents while the module is on, like `GET /returns` (doc §5.2,
§6.5, §12.2). The phase-3 changes to existing capabilities are recorded where they apply: the owner's `cash` tab
(`access`), the company month lock and the closed-month corrections (`ledger`, `fx-rates`, `sources`,
`device-ingest`), the `PATCH /areas` lock order (`areas`), the month lock on `PATCH /campaigns` (decision 3 of round 15,
`campaigns`), the `cashSettings` merge (decision 5, `settings`) and the long-term reads that never change a source's
status (decision 2, `sources`). An authorized agent gained one read (`long-term`); no agent gained a write.

AppsFlyer (reviewed 2026-11-30, branch `feat/roadmap-products-room-info`, uncommitted; doc §8.9) adds `attribution`:
`GET /attribution` stays open to board and agent callers in OpenAPI and serves authorized agents while the module is on,
like `GET /returns`. The AppsFlyer changes to existing capabilities are recorded where they apply: an AppsFlyer source
with its app id and the "carries money" filter (`sources`), and the one Finance token both apps' sources may share, with
every other sharing still refused (`key-entry`). No agent ever gets the AppsFlyer token. An authorized agent gained one
read (`attribution`); no agent gained a write.

AdMob and DigitalOcean (reviewed 2026-12-01, branch `feat/finance-admob-do`, commit `f82f2547c2`; doc §8.10, §8.11) add
no capability. AdMob's three Google sign-in routes (`GET`/`POST …/sources/{sourceId}/oauth/google[/start]` and
`GET /api/business-finance/oauth/google/callback`) are owner-only, in `BOARD_ONLY_OPERATIONS` and absent from the run
bridge's allowlist: there is **no agent path** (`key-entry`). The rest is recorded where it applies: the two services
with an AdMob app id or DigitalOcean project names and the Getiri filter `businessSourceFeedsReturns` (`sources`), the
AdMob sources' shared sign-in, the DigitalOcean token's expiry and `manual_overlap` (`key-entry`), the askable services
whose approval creates no source (`decision-cards`, `connection-request`), `source_covers_entry` (`ledger`), the month
close's in-app and invoice checks (`month-close`) and the one-month in-app payout default (`cash`). No agent ever gets
either key; nothing was added to the run bridge's allowlist; no agent gained a read or a write (an authorized agent's
connection request now also takes `admob` and `digitalocean`). The review fixes (`f0cff5d47d`, with the OpenAPI texts of
`7ab3f6123e`) and the screens (`474c8a11c8`) change no access either: they are recorded under `sources` (new project
names pause a working source; a replaced invoice set over manual rows is refused), `key-entry` (the DigitalOcean token's
shape, three pending Google sign-ins a person, the last source to leave archiving a shared key), `ledger` (a void's
replacement checked, coverage through a disconnect) and `connection-request` (the company's one DigitalOcean source
whatever the product).

Finance has three kinds of caller. People and agents arrive through `req.actor` and get a finance role from
[the role resolver](../../server/src/services/business-finance/access.ts): owner (an active owner membership or the
local board; an admin member is an owner since 2026-12-03 and an instance admin outside the company is not), marketing decider, authorized agent (listed in the settings'
`agentReaderIds`, without a task- or test-scoped key, and inside upstream's company-wide read boundary,
`company_scope:read`, which refuses a low-trust run or agent) or `none`. The setup agent's run is accepted by one route only,
the setup report. The device key is accepted by the signed device routes only and never through `req.actor`. Sources,
settings, the ledger and the P&L are never open to agents (plan §7), so every phase-1a capability except the access
read is board-only for agent identity. In phase 1b an authorized agent reads areas and budgets, saves drafts, copies a
month and, from a run, opens overrun cards and connection requests; every other phase-1b operation is board-only for
agent identity. In phase 2 an authorized agent also reads returns and a Paperclip campaign's money and, from a run,
opens stop cards; campaign mapping, the money settings and every answer stay with people. In phase 3 an authorized
agent also reads the long-term returns; the month close and the cash view stay with owners.

## `access`

Capability ID: `business-finance/access`.

Review: `baseline`.

API: `present` — `GET /api/companies/{companyId}/business-finance/access`.

Agent access: `available` — agent REST and native `call_api` (the route is open to board users and agents of the
company) read the caller's own finance role, tabs, abilities and the module switch. An agent reads `agent_reader` when
it is an authorized agent and `none` otherwise (also a listed agent's low-trust run, review #9); it never gets tabs (no
finance page is for agents) or counts.

Policy: company access first (`assertCompanyAccess`: another company's agent 403, a non-member board user 403); never
403 for a member, because role `none` only hides the menu row. An authorized agent's key scoped to one task or test
reads `none` (`hasScopedAgentKey`), and so does a run that upstream's company-wide read decision refuses
(`authorizationService.decide` with `company_scope:read`: a `low_trust_review` run, a low-trust agent preset or an agent
not found in the company; round 9, review #9), even when the agent is listed. While the module is off only owners get tabs, abilities and counts, so an
authorized agent's abilities (`draftBudget`, `openOverrunCard`, `openStopCard`) are all false then; with the
module on they read true and point at the routes of `budget`, `decision-cards` and (phase 2) `stop-cards`;
`openStopCard` also follows the stop-card switch, and `mapCampaigns` is never true for an agent. The read first settles the
company's ended finance cards (phase 1b, decision 1; those endings are written by the system actor
`business-finance-decisions`), and `counts.areasOver` comes from the same month loader as Bütçe; the read itself writes
no activity row. A malformed or unknown company id answers 404 `not_found`. Since phase 3 `features` reads every flag
true and an owner's `tabs` include `cash`; nothing changes for an agent (no tabs, no new ability: the long-term read
needs none).

Evidence: `source-only` — [routes](../../server/src/routes/business-finance.ts),
[role resolver and `buildFinanceAccess`](../../server/src/services/business-finance/access.ts), the
[access suite](../../server/src/__tests__/business-finance-access.test.ts) (an authorized agent reads `agent_reader`
and never owner, its scoped key, its low-trust runs and other agents read `none` with no tabs or counts, another agent gets 403
`business_finance_agent_forbidden` on `GET /settings`, admins are not owners, non-owners are closed out while the
module is off, 404 for malformed and unknown companies) and the OpenAPI entry in
[openapi.ts](../../server/src/routes/openapi.ts).

Verification: `not-run` — with a standard agent key of the company, call `GET /access` before and after the owner lists
the agent in `agentReaderIds`: `role` moves from `none` to `agent_reader`, `tabs` stays empty and `counts` null; with
another company's agent key assert 403; with a task-scoped key of the listed agent assert role `none`.

Gaps: none for the enumerated read; the abilities' routes are reviewed under `budget`, `decision-cards` (phase 1b)
and `stop-cards` (phase 2).

## `sources`

Capability ID: `business-finance/sources`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/business-finance/sources` (`?month=`, the source cards).
- `POST /api/companies/{companyId}/business-finance/sources`.
- `PATCH /api/companies/{companyId}/business-finance/sources/{sourceId}`.
- `POST /api/companies/{companyId}/business-finance/sources/{sourceId}/disconnect`.
- `POST /api/companies/{companyId}/business-finance/sources/{sourceId}/resend` ("Şu günden yeniden çek").

Agent access: `restricted` — owner-only routes listed in `BOARD_ONLY_OPERATIONS`: agents, authorized agents included,
get 403 `business_finance_agent_forbidden` before the body is read, and other people 403
`business_finance_owner_required`. An agent cannot read source health either; a person reads it on Kaynaklar.

Policy: §5.3 order (path ids 404 before any read, company access and the owner check, the strict body, company-scoped
rows with 404 for another company's or an archived source, then 409/422 codes). Owner routes work while the module is
off. One source per service and product (409 `source_exists`); only `adapty` and `apple_ads` can be created in phase 1a
(422 `service_not_available`). Every stored name, typed or the default `<service> · <product>`, is cleaned of
backticks, `$`, `;`, `|`, `&`, `<`, `>`, `~`, backslashes, quotes, line breaks and invisible characters and capped at 80
characters (round 5: a product name, which any agent that reads the project may change, reaches the default name); a
typed name that cleans to empty answers 422 `source_name_invalid` (`details.field: "name"`, round 6) before any row is
read. `PATCH` field rules answer 409 `source_wrong_mode`;
a new pull time moves only a waiting daily pull and notifies the pull queue first. Disconnect: a server pull removes
the vault binding and archives a key Finance created; a device source revokes every key and cancels the open setup.
Re-read: the day lies between yesterday and 400 days back (server pull) or 88 days back (device), else 400; a server
pull must be connected or in error (409 `source_not_connected`); since round 5 the system also opens a re-read for the
days a source owes (an outage longer than 92 days on a server pull, days a device batch skipped), with a system
`business_finance.resend_requested` row. Since round 13 (decision D of the phase-2 review) the owner's row carries
`requestedAt` and a server pull's re-read also re-reads returns data (cohorts from 60 days before the day, the funnel
and screen revenue from it). Every mutation writes one `business_finance.*` activity row with ids, modes,
codes and days only (no amounts, names or secrets), and no response carries a key value. Since phase 3 a re-read of a
closed month's days books its changes as prior-period adjustments in the first open month (the closed month never
changes), and a server pull's claims also make the long-term cohort reads (older than 120 days); since round 15
(decision 2) a failed or unrecognized long-term read changes neither the source's status nor its failure count or
deadline, so it never shows on the card as Hata. Since 2026-11-30 (AppsFlyer, doc §8.9) `appsflyer` can be created too,
with its `appId` (required for it, refused for others: 400 from the strict schema; 409 `source_app_taken` when another
live source of the company reads that app; never changed afterwards), and an AppsFlyer source carries no money: the
month close's source check and Getiri's source list leave it out (`businessSourceCarriesMoney`). Since 2026-12-01 (doc
§8.10, §8.11) `admob` can be created with its `appId` (the AdMob pattern, the same app rules) and `digitalocean` once
per company (409 `source_exists`, also from a partial unique index), its `projectId` optional, `projectNames` required
and `replacesRecurringKey` optional, both changeable with `PATCH` (new names clear the stored test and, since the review
fixes, pause a working source until "Dene" and activation, its history then read again from `backfill_from`; a replaced
invoice set on a source that owns its history answers 409 `manual_overlap` while manual rows of it wait on its days;
`changed` names the fields only). Both carry money, so the month close checks them; Getiri's source list, now
`businessSourceFeedsReturns`, leaves them out. Since the review fixes the pull reads nothing before an AdMob or
DigitalOcean source's `backfill_from`. `source_created` keeps ids only (`projectId` null for a DigitalOcean source
without a product).

Evidence: `source-only` — [company routes](../../server/src/routes/business-finance.ts),
[key-entry routes](../../server/src/routes/business-finance-key-entry.ts),
[sources service](../../server/src/services/business-finance/sources.ts),
[source cards](../../server/src/services/business-finance/source-views.ts),
[source actions](../../server/src/services/business-finance/source-actions.ts), the
[source-route suite](../../server/src/__tests__/business-finance-source-routes.test.ts) (round 5: a hostile project name
and a typed name stored cleaned, ids only in activity rows; round 6: the 422 `source_name_invalid` on `POST` and
`PATCH`) and the
[key-entry suite](../../server/src/__tests__/business-finance-key-entry.test.ts) (people who are not owners and agents
refused before the body, 404 for another company's source and 403 for another company's path; since round 13 the
re-read row's `requestedAt`), with the
[returns pull suite](../../server/src/__tests__/business-finance-returns-pull.test.ts) (round 13: an owner's re-read
reaching cohorts, funnel and screen days, and only the recent days after a restart) and, since phase 3, the
[long-term pull suite](../../server/src/__tests__/business-finance-long-term-pull.test.ts) (round 15: a failed or
refused long-term read kept off the source's status and shown in the long-term view only), and since 2026-11-30 the
[AppsFlyer sources suite](../../server/src/__tests__/business-finance-appsflyer-sources.test.ts) (the app id's database
checks and route rules) and the [AppsFlyer data suite](../../server/src/__tests__/business-finance-appsflyer-data.test.ts)
(the month close and Getiri without AppsFlyer), and since 2026-12-01 the
[AdMob and DigitalOcean sources suite](../../server/src/__tests__/business-finance-admob-do-sources.test.ts) (migration
0391's checks, one AdMob source per app and one DigitalOcean source per company) and the
[AdMob and DigitalOcean data suite](../../server/src/__tests__/business-finance-admob-do-data.test.ts) (both in the month
close's sources check, neither in Getiri).

Verification: `not-run` — with an authorized agent's key, call `GET /sources` and `POST /sources/{sourceId}/resend` and
assert 403 `business_finance_agent_forbidden` with nothing written; as a member who is not an owner assert 403
`business_finance_owner_required`; as the owner create, rename and disconnect a disposable source and check its
activity rows carry no amounts or names.

Gaps: none for the owner-only boundary. Since phase 1b an agent that needs a source asks the owners with a connection
request (`decision-cards`, `connection-request`), never for a key value.

## `key-entry`

Capability ID: `business-finance/key-entry`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/business-finance/sources/{sourceId}/secret-options`.
- `POST /api/companies/{companyId}/business-finance/sources/{sourceId}/connect` (secret-sensitive).
- `POST /api/companies/{companyId}/business-finance/sources/{sourceId}/test` ("Dene", secret-sensitive).
- `POST /api/companies/{companyId}/business-finance/sources/{sourceId}/activate`.
- `POST /api/companies/{companyId}/business-finance/sources/{sourceId}/pull-now`.
- Since 2026-12-01, AdMob's Google sign-in: `GET /api/companies/{companyId}/business-finance/sources/{sourceId}/oauth/google`,
  `POST /api/companies/{companyId}/business-finance/sources/{sourceId}/oauth/google/start` (secret-sensitive) and
  `GET /api/business-finance/oauth/google/callback` (secret-sensitive for every method).

Agent access: `restricted` — owner-only routes listed in `BOARD_ONLY_OPERATIONS`; agents get 403
`business_finance_agent_forbidden`. No agent ever receives the Finance key: the scheduled pull reads it inside the
server through the source's system binding, and no run delivers it. The three Google sign-in routes have **no agent
path**: the two company routes refuse agents like the others, the callback is in `BOARD_ONLY_OPERATIONS` and answers
only redirects (an agent caller reads `owner_required` or `state_invalid`), and none of the three is on the run
bridge's allowlist. An agent that needs AdMob or DigitalOcean data asks for a connection (`decision-cards`).

Policy: the key is typed once and stored in the company vault (`finans/<sourceKey>-<8 hex>`, key
`business-finance.<sourceId>.<8 hex>`) with a system binding `business-finance-source:<sourceId>` /
`business_finance.api_key`. The agent-readable `GET /api/companies/{companyId}/secrets/catalog` leaves out
Finance-designated secrets (`isFinanceDesignatedSecret`, a one-line fork filter in `server/src/routes/secrets.ts`), so
agents do not learn their id or name; a vault secret the owner picked carries no Finance marker and stays listed. A
picked vault secret must be an active company secret bound nowhere else (409 `business_finance_secret_shared`, 422
`secret_not_selectable`, 404 for an unknown or another company's secret); the screen preselects no vault entry
(round 5), so only a secret the owner clicks is saved and tested. The account-home secret lock is taken before the
transaction. "Dene" reads the key as the owner (the vault records the read), at most five times per source and minute
(429 with `Retry-After` and no code); activation needs the designated key to be active in the vault (409
`secret_missing` with `details.reason` `missing` or `inactive`, round 5), bound to this source only (round 6: 409
`business_finance_secret_shared` when anything else, an agent's configuration for example, is bound to it, 409
`binding_missing` when the source's own binding is gone; read from the vault's binding rows, never the value, so no
secret access is recorded) and a passing test of its current vault version (409 `source_not_tested`: none since the
key was saved, or the key was rotated on the vault page after its test; the card shows it as
`secret.testedVersionMatches`); pull-now needs a connected source with no running pull (409
`source_not_connected`, `source_pull_running`). Writes that change a pull deadline notify the pull queue before the
write. Activity rows carry the save mode and secret version, never the secret's id, name or value. One exception since
2026-11-30 (owner decision, doc §8.9.2): the live AppsFlyer sources of one company may share one vault secret (an
AppsFlyer admin creates one API token for Finance), so a sibling AppsFlyer source's designating binding is not a foreign
use for an AppsFlyer source in the vault picker, `connect`, activation and the key read; a token typed again on the source
that created the secret rotates it in place for both, and disconnecting one keeps it while a sibling reads it. Every other sharing (an agent, another
consumer, a source of another service, another company) is refused as before, and a token bound to an agent is refused
for every source (`secret_shared`). "Dene" on an AppsFlyer source reads AppsFlyer's app list and yesterday's UTC report
(one test a minute), and an answer of an unexpected shape returns only the names it carried, never a value or a URL.
Since 2026-12-01 (doc §8.10.2, §8.11.2): AdMob sources share one secret the same way (`BUSINESS_SHARED_TOKEN_SERVICES`,
AppsFlyer and AdMob; an AdMob and an AppsFlyer source never share); AdMob's key is Finance's own Google sign-in, not the
tool-access OAuth whose connections reach agents: the start (owner only; the body's client secret is held in process
memory, single use, 10 minutes, at most three pending sign-ins a person) answers Google's URL for `admob.report` with
PKCE, and the callback needs the same user to still own the company and the source to still be the company's AdMob
source (checked before Google is asked anything) before it saves only `{"v":1,"clientId","clientSecret","refreshToken"}`
through `connect` (access tokens are never stored); without an https public address the owner pastes that JSON (400
`invalid_body`, `details.field: "credentials"`, for another shape). A DigitalOcean key needs `expiresAt` and, typed,
must be one printable word (400 `invalid_body`, `reason: "digitalocean_token"`); its "Dene" refuses a token that can
read Droplets (`scope_too_broad`) and names only project names, never another project's amount (`project_not_found`).
Activation of either answers 409 `manual_overlap` while manual rows of the money it will own exist (nothing written).
Since the review fixes a selected Finance key nothing is bound to any more (a sibling's shared key whose creator left
first) is archived by the last source to leave.

Evidence: `source-only` — [key-entry routes](../../server/src/routes/business-finance-key-entry.ts),
[source actions](../../server/src/services/business-finance/source-actions.ts),
[vault side](../../server/src/services/business-finance/source-credentials.ts), the
[key-entry suite](../../server/src/__tests__/business-finance-key-entry.test.ts) (refused picks, the lock order, the
"Dene" limit, activation rules, no key value in a response or an activity row), the
[key-activation suite](../../server/src/__tests__/business-finance-key-activation.test.ts) (round 5: 409
`secret_missing` for an archived, disabled or deleted key, the tested-version flag, no key value in a response; round
6: an agent binding added after the test refused with `business_finance_secret_shared`, a removed own binding with
`binding_missing`, neither notifying the queue, changing the source or reading the value) and the
[secrets route suite](../../server/src/__tests__/secrets-routes.test.ts) (Finance-designated secrets left out of the
catalog for board and agent callers) and, since 2026-11-30, the
[AppsFlyer sources suite](../../server/src/__tests__/business-finance-appsflyer-sources.test.ts) (one token for both
AppsFlyer sources; refused for an Adapty source, another company and once an agent is bound; rotation in place; a
disconnect that keeps the sibling's token; "Dene" naming only an odd answer's names) and, since 2026-12-01, the
[Google sign-in suite](../../server/src/__tests__/business-finance-google-oauth.test.ts) (owner only, https, PKCE, a
single-use expiring state, another user and a lost ownership refused, the vault value, the log policy, and since the
review fixes three pending sign-ins a person and nothing asked of Google for a source gone meanwhile), the
[AdMob and DigitalOcean sources suite](../../server/src/__tests__/business-finance-admob-do-sources.test.ts) (connect
rules, both "Dene" reads, one AdMob sign-in shared and nothing else, `manual_overlap`, and since the review fixes one
record per money through later keys, replacements, names, a new consent and disconnects), the
[app wiring suite](../../server/src/__tests__/business-finance-app-wiring.test.ts) (the sign-in routes: 403 for members
and agents, the callback through the actor middleware) and the
[OpenAPI suite](../../server/src/__tests__/openapi-routes.test.ts) (the three operations board-only).

Verification: `not-run` — with an agent key assert 403 on `GET …/secret-options` and `POST …/connect`; after the owner
connects a disposable test key, confirm the agent's `GET /api/companies/{companyId}/secrets/catalog` does not list it
and its run environment never contains the value; as the owner bind the same secret to an agent and assert the next
"Dene" answers `ok: false` with `secret_shared`. Since 2026-12-01: with an agent key assert 403
`business_finance_agent_forbidden` on `GET …/oauth/google` and `POST …/oauth/google/start`, and that the run bridge
refuses both; a callback reached with an agent's credentials ends in a redirect with `owner_required` or
`state_invalid` and saves nothing.

Gaps: the vault does not stop a binding made by an agent's own configuration edit where policy allows it; the pull,
"Dene" and (since round 6) activation then refuse the shared key (`secret_shared`, 409
`business_finance_secret_shared` on activation), so this is convention plus refusal, not prevention. The pending
Google sign-ins live in one process's memory (a restart forgets them; a second replica would not see them); no live
Google, AdMob or DigitalOcean call was made (doc §8.10.8, §8.11.8).

## `device-setup`

Capability ID: `business-finance/device-setup`.

Review: `operation-reviewed`.

The owner's setup screen and the kit's report are separate operations with separate callers.

### `owner-flow`

API: `present` — `GET /api/companies/{companyId}/business-finance/sources/{sourceId}/device-candidates`,
`POST /api/companies/{companyId}/business-finance/sources/{sourceId}/device-setup`,
`GET /api/companies/{companyId}/business-finance/sources/{sourceId}/setup`,
`POST /api/companies/{companyId}/business-finance/device-setups/{setupId}/provider-done`,
`POST /api/companies/{companyId}/business-finance/device-setups/{setupId}/recheck`,
`POST /api/companies/{companyId}/business-finance/device-setups/{setupId}/cancel`.

Agent access: `restricted` — owner-only routes listed in `BOARD_ONLY_OPERATIONS`; agents get 403
`business_finance_agent_forbidden`. The device's agent takes part only by running the fixed task the owner's start
creates (title "Finans kurulumu: <source key>", one `node ~/growth-pull/growth-pull.mjs setup --setup <id>` command;
the re-check task "Finans kontrolü: <source key>" runs one `check --source <key>` command), as its installed role-file
rule requires. Since round 5 every task line is fixed words, the source key (a `[a-z0-9-]` slug of at most 64
characters) and the setup id (a UUID), never a source or product name; any other value is refused before a task exists.

Policy: the agent must be active, of this company and pinned to exactly the chosen environment (422
`agent_not_pinned`, `agent_inactive`, `environment_not_allowed`); a Mac may serve one Apple Ads product of the company
(422 `apple_device_in_use`); one open setup per source unless restarted (409 `device_setup_open`). The start, its task
and its activity commit together and the agent is woken after commit; a restart and an expiry cancel the old setup's
tasks, and only a setup that has not activated expires (round 5). The re-check uses the path's setup only to find the
source: the task goes to its open setup when that can be checked, else to the setup holding the working key (a
working source can be checked again, decision of 2026-11-28); 409 `device_setup_wrong_state` when no setup of the
source can be checked (after the keys, open or connected, an agent, a key that is not revoked) and 409
`device_recheck_open` while the target's re-check task is open. Cancel closes a setup that has not activated and
revokes its pending key; an activated setup answers 409 `device_setup_wrong_state` and nothing changes (round 6:
disconnecting the source stops a working key), a closed or expired one 409 `device_setup_closed`. Every transaction
locks the source row, then setup rows, then key rows. Routes work while the module is off.

Evidence: `source-only` — [device setup routes](../../server/src/routes/business-finance-device-setup.ts),
[setup lifecycle](../../server/src/services/business-finance/device-setup.ts),
[views and candidates](../../server/src/services/business-finance/device-setup-view.ts) and the
[device setup suite](../../server/src/__tests__/business-finance-device-setup.test.ts) (candidates, refused starts,
the fixed task and the wake, restart, the owner's buttons, cancel, expiry; round 5: a product name carrying commands
kept out of both tasks, the task-text guard, the lock order) and the
[device re-check suite](../../server/src/__tests__/business-finance-device-recheck.test.ts) (the re-check task on a
connected setup and on a key a failed check stopped; round 5: the target after a newer re-setup, an activated setup
that never expires; round 6: cancel refused on an activated setup, with the setup, key and source unchanged).

Verification: `not-run` — with an agent key assert 403 on `POST …/device-setup`; as the owner start a setup for a
pinned test agent and confirm the task text holds exactly one kit command, its title names the source key (not the
product name) and the agent is woken.

Gaps: the kit itself (growth-pull 1.1.0) is built outside this repository on the kit task; no live Mac run is
recorded.

### `report`

API: `present` — `POST /api/companies/{companyId}/business-finance/device-setups/{setupId}/report`.

Agent access: `restricted` — only the run of the setup agent the setup is bound to: the kit's `setup` subcommand sends
it from that run with the run's token (`PAPERCLIP_API_KEY` as bearer and `X-Paperclip-Run-Id`). The board, every other
agent, a long-lived agent key and a run of another task get 403 `setup_agent_required`, and so does a caller naming a
missing or another company's setup (round 5: one fixed answer, so it never tells whether a setup exists; a malformed id
is 404).

Policy: before anything is read, the caller must be an agent run token (`agent_jwt` with a run id and an agent id) of
the path company; then the setup of this company; then `assertBoundSetupRun` — company access, the setup's own agent,
a `running` run whose task is the setup task or its re-check task, and an active `environment_leases` row of that run
on the setup's environment (a resumed Mac Fleet reusable lease writes a new active row with the new run id). Only a run
token of this company that fails that proof, the secret detector or key parsing writes
`business_finance.device_report_rejected` (a fixed reason, no value, the agent as actor), at most one per agent and
setup per hour; other refused callers write nothing (round 5). Then the setup must be open (409
`device_setup_closed`), a secret detector refuses private keys, JWTs, token prefixes and over-long or deeply nested
fields (422 `device_report_invalid`), the body is strict, both keys must be EC prime256v1 SPKI public keys, a different
second report gets 409 `device_keys_already_reported`, a known device key 409 `device_key_in_use`, and a provider key
that another source of the same company uses 409 `device_provider_key_in_use` (one Mac serves one Apple Ads source;
company-local, so it reveals nothing across companies; a new setup of the same source may reuse its key). Only public
keys and fingerprints are stored; the device key starts `pending`.

Evidence: `source-only` — [report service](../../server/src/services/business-finance/device-report.ts) and the
[device setup suite](../../server/src/__tests__/business-finance-device-setup.test.ts) (refusals for the board, an
agent key, another agent, another company's agent, an unknown or finished run, a run of another task, no lease and a
lease on another environment; the detector; the resumed lease handoff; a failure report; round 5: the board, an agent
key and another company's agent refused with no row, a missing and a foreign setup answered alike, the company's run
tokens writing one row per agent and a new one after an hour) and the
[device re-check suite](../../server/src/__tests__/business-finance-device-recheck.test.ts) (a provider key another
source uses refused with 409 `device_provider_key_in_use`, the setup ended `failed`).

Verification: `not-run` — from a real setup run on a test device, run the kit's `setup` command and confirm a pending
key and the provider fingerprint on the setup; send the same body with the board session (403 `setup_agent_required`,
no row) and with another agent of the company's run token (403 with one rejection row, and no second row within the
hour); with a random setup id assert the same 403 text.

Gaps: native `call_api` was not reviewed for this route; the kit calls it directly with the run's token. A refused
caller's run id is not stored on the rejection row (the column is a foreign key).

## `device-ingest`

Capability ID: `business-finance/device-ingest`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `POST /api/companies/{companyId}/business-finance/device/check` (pending or active key).
- `POST /api/companies/{companyId}/business-finance/device/ingest` (active key).
- `POST /api/companies/{companyId}/business-finance/device/rotate` (active key).
- `GET /api/companies/{companyId}/business-finance/device/status` (active key).

Agent access: `restricted` — device key only. The router is mounted before `actorMiddleware`, so no agent or board
credential is read, and a request that carries `Authorization`, `Cookie` or `Origin` with the signature is refused
with 403 `device_sole_credential`. The kit's LaunchAgent calls these routes outside any agent run, and the device
agents' role files forbid opening the kit's key and config files.

Policy: four headers (`X-Paperclip-Source-Key`, `-Timestamp`, `-Nonce`, `-Signature`) and an ECDSA P-256 / SHA-256
signature in P1363 form over `PCF1`, the method, the path with its query, the timestamp, the nonce and the body's
sha256, checked in order: header shapes and the sole-credential rule, a per-IP limit (60 a minute) before any database
work, the key, the key's company against the path (403 `device_key_wrong_company`), the key state (a pending key may
only check, else 403 `device_key_pending`, which writes no rejection row because a key a failed re-check stopped is
refused once a day by the kit's scheduled run; a revoked key 401, except the identical rotate call for 10 minutes after
a rotation), ±300 s, the signature, the nonce (10 minutes, in memory, after the signature), a per-key limit (120 an
hour), JSON and at most 2 MB, then a source that accepts data and, for ingest only, a module that is on (the check
and the status answer while it is off since round 5, so a setup started during Kurulum activates, and a rotation
since round 6; only batches wait). Company and source come from the key row. The check is accepted while the setup is
open or connected (an activated setup never expires, round 5), and every check answer carries the key's state
(`keyState`); on an active key a failed read (`read_failed`) is only a warning until a passing check or an accepted
batch clears it, while `scope_too_broad` and `account_count` put the key back to `pending` and the source to setting
up (the card reads Hata) until a check passes. A rotation's new key takes over the setup. A batch writes only its own
source's allowed rows (Apple Ads: `ad_spend`, `ad_*` measures and campaigns; 403 `source_scope` otherwise) inside the
date window, through the one batch writer, with the currency and time-zone locks; it may carry up to 28,000 rows,
more than a 2 MB body holds, and name up to 5,000 campaigns (round 6; more of either: a coded 422
`ingest_rows_invalid`, never a 400 without a code); a batch that skips owed days opens the re-read at the first of
them; a refused batch shows the source as Hata. The batch writer locks the source row, then moves the setup to
`connected` before it touches the key row (round 6), the order every device transaction keeps. The key reads nothing
but its own status and resume day. Activity uses the system actor `business-finance-device` with ids, fingerprints,
states, days and counts only. Since phase 3 the batch writer takes the company's month lock shared after the source
lock: a batch that changes, drops or adds a row of a closed month leaves that month untouched and books the difference
as a prior-period adjustment in the first open month (counted `adjusted` in the `device_ingested` counts), and since
round 15 (decision 4) a store report for a closed month books its difference the same way (a report currency without a
rate on or before the month's last day refuses the batch, 422 `fx_rate_missing`); the kit's answer and window rules are
unchanged.

Evidence: `source-only` — [signed device routes](../../server/src/routes/business-finance-device.ts),
[signature checks](../../server/src/services/business-finance/device-auth.ts),
[check, ingest, rotate and status](../../server/src/services/business-finance/device-channel.ts),
[batch writer](../../server/src/services/business-finance/ingest.ts) with its
[validation and plan](../../server/src/services/business-finance/ingest-plan.ts) (the `source_scope` row check), the
[device signature tests](../../server/src/__tests__/business-finance-device-auth.test.ts) (every check in order,
including `device_sole_credential`; round 6: the module gate on ingest only), the
[signed-route suite](../../server/src/__tests__/business-finance-device-routes.test.ts) (with the module off a check
activates and the status answers, round 5, and a key rotates, round 6, while batches get 409), the
[device re-check suite](../../server/src/__tests__/business-finance-device-recheck.test.ts) (`keyState` on every check
answer, a failed read kept as a warning, wider roles or another account count stopping the key, a rotated key taking
over the setup), the [device history tests](../../server/src/__tests__/business-finance-device-history.test.ts) (the
88-day floor), the [ingest suite](../../server/src/__tests__/business-finance-ingest.test.ts) (an Apple key that writes
income refused; round 5: owed days, the read warning cleared, the row cap; round 6: the 5,000-campaign cap), the
[device setup suite](../../server/src/__tests__/business-finance-device-setup.test.ts) (round 6: the batch writer's
setup-before-key order) and the
[app wiring suite](../../server/src/__tests__/business-finance-app-wiring.test.ts) (the real `createApp`: a signed
request served before any actor is resolved, an `Authorization` header or a cookie refused, errors handled without
`req.actor`); since phase 3 the [month lock suite](../../server/src/__tests__/business-finance-month-locks.test.ts) (a
device batch's changes to a closed month booked in the first open month) and the
[closed store report suite](../../server/src/__tests__/business-finance-closed-store-reports.test.ts) (decision 4).

Verification: `not-run` — with an agent's bearer token next to a valid signature assert 403 `device_sole_credential`;
with a pending key assert 403 `device_key_pending` on ingest; with an active key send a 7-day batch and confirm counts
in the answer and in the `business_finance.device_ingested` row, and no amounts in it.

Gaps: the nonce cache and the limiters live in one process; a second server replica would need a shared nonce store.
The app wiring suite runs the `authenticated` deployment mode only; `local_trusted` is not exercised (the router reads
no actor in either mode).

## `settings`

Capability ID: `business-finance/settings`.

Review: `operation-reviewed`.

The module switch and the finance settings: four owner operations, all listed in `BOARD_ONLY_OPERATIONS`.

### `read`

API: `present` — `GET /api/companies/{companyId}/business-finance/settings`.

Agent access: `restricted` — owners only; agents, authorized agents included, get 403
`business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`.

Policy: company access, then the owner check; works while the module is off. A company without a settings row reads
the defaults (`enabledAt: null`, Europe/Istanbul, USD). The answer adds the setup flags and the authorized agents'
names and statuses; it carries no secret.

Evidence: `source-only` — [company routes](../../server/src/routes/business-finance.ts),
[settings service](../../server/src/services/business-finance/settings.ts) and the
[settings suite](../../server/src/__tests__/business-finance-settings.test.ts) (defaults before a row exists).

Verification: `not-run` — with an authorized agent's key assert 403 `business_finance_agent_forbidden`; as the owner
read the defaults before the first change.

Gaps: none for the owner-only boundary, which is intended (plan §7).

### `update`

API: `present` — `PUT /api/companies/{companyId}/business-finance/settings`.

Agent access: `restricted` — owners only (403 `business_finance_agent_forbidden` for agents).

Policy: strict body, every field optional (time zone, income basis, P&L switches, verdict and budget thresholds,
warning and card switches, authorized agents, cash settings, the expected device kit); 422 `invalid_time_zone`,
`thresholds_invalid`, `agent_not_in_company`, `reporting_currency_fixed`. Values are cleaned (canonical zone, agent ids
de-duplicated and lower-cased, the kit hash lower-cased). A changed time zone notifies the pull queue first and moves
only waiting daily pulls. The first `PUT` creates the row; activity `business_finance.settings_updated { changed }`
names fields only, and only when something changed. Since round 15 (decision 5 of phase 3) a partial `cashSettings`
is merged into the stored object (a key left out keeps its stored value) instead of replacing it.

Evidence: `source-only` — [settings service](../../server/src/services/business-finance/settings.ts) and the
[settings suite](../../server/src/__tests__/business-finance-settings.test.ts) (validation codes with no row created,
changed fields saved once, waiting pulls moved to a new zone with the queue woken before the write, activity without
amounts, names or secrets; since round 15 a partial `cashSettings` merged into the stored one).

Verification: `not-run` — as an agent assert 403 with no row created; as the owner list an agent in `agentReaderIds`
and see that agent's `GET /access` read `agent_reader`.

Gaps: none beyond the owner-only boundary; since phase 1b owners change settings on Ayarlar.

### `enable`

API: `present` — `POST /api/companies/{companyId}/business-finance/enable`.

Agent access: `restricted` — owners only (403 `business_finance_agent_forbidden` for agents).

Policy: creates the settings row when missing, sets `enabled_at` and the owner, creates the three default sources
(manual expenses, manual income, Paperclip costs) when missing and notifies the pull queue; on a module that is already
on it writes nothing. Activity `business_finance.enabled`.

Evidence: `source-only` — [settings service](../../server/src/services/business-finance/settings.ts) and the
[settings suite](../../server/src/__tests__/business-finance-settings.test.ts) (switched on once, default sources, the
queue woken).

Verification: `not-run` — as an agent assert 403; as the owner switch on twice and find one set of default sources and
one activity row.

Gaps: none beyond the owner-only boundary.

### `disable`

API: `present` — `POST /api/companies/{companyId}/business-finance/disable`.

Agent access: `restricted` — owners only (403 `business_finance_agent_forbidden` for agents).

Policy: clears `enabled_at` only; data stays, pulls stop (the pull eligibility needs the switch), only device batches
get 409 `business_finance_disabled` (the device check and status still answer, round 5, and so does key rotation,
round 6) and non-owners lose access; notifies the pull queue; on a module that is off it writes nothing. Activity
`business_finance.disabled`.

Evidence: `source-only` — [settings service](../../server/src/services/business-finance/settings.ts), the
[settings suite](../../server/src/__tests__/business-finance-settings.test.ts) (switched off once, data untouched) and
the [signed-route suite](../../server/src/__tests__/business-finance-device-routes.test.ts) (409 for batches while the
module is off, while a check activates a setup, the status answers and a key rotates).

Verification: `not-run` — as an agent assert 403; as the owner switch off and confirm the sources and rows remain, the
next device batch answers 409 `business_finance_disabled` while a device check and a key rotation still pass, and an
authorized agent's `GET /access` shows no abilities.

Gaps: none beyond the owner-only boundary.

## `areas`

Capability ID: `business-finance/areas`.

Review: `operation-reviewed`.

Marketing areas (phase 1b): one read open to authorized agents and the owner's writes.

### `read`

API: `present` — `GET /api/companies/{companyId}/business-finance/areas` (`?includeArchived=true`).

Agent access: `available` — agent REST and native `call_api` for an authorized agent (role `agent_reader`) while the
module is on.

Policy: company access, then `requireBudgetReader` (owner, marketing decider, authorized agent; every other agent and
person 403 `business_finance_forbidden`; a task-scoped or skill-test key and a low-trust run read role `none`), then
the module switch for non-owners (409 `business_finance_disabled`), then the query (400 `invalid_query`). Company-scoped rows; archived areas
only when asked for, last. For a viewer who is not an owner, `projectName` is null for a project the viewer could not
read in the company (round 8, decision 6). Read-only; `Cache-Control: no-store`.

Evidence: `source-only` — [area routes](../../server/src/routes/business-finance-areas.ts),
[area service](../../server/src/services/business-finance/areas.ts) and the
[areas suite](../../server/src/__tests__/business-finance-areas.test.ts) (owners, marketing deciders and authorized
agents read the areas and nobody else; the list closed to non-owners while the module is off).

Verification: `not-run` — with an authorized agent's key read the areas; with another agent's key assert 403
`business_finance_forbidden`; switch the module off and assert 409 for the authorized agent.

Gaps: none for the enumerated read.

### `write`

API: `present` — `POST /api/companies/{companyId}/business-finance/areas`,
`PATCH /api/companies/{companyId}/business-finance/areas/{areaId}`,
`POST /api/companies/{companyId}/business-finance/areas/{areaId}/archive`,
`DELETE /api/companies/{companyId}/business-finance/areas/{areaId}`,
`POST /api/companies/{companyId}/business-finance/areas/apply-template`.

Agent access: `restricted` — owner-only routes listed in `BOARD_ONLY_OPERATIONS`; agents, authorized agents included,
get 403 `business_finance_agent_forbidden` before the body is read, other people 403 `business_finance_owner_required`.
An agent that needs an area asks a person in its task.

Policy: §5.3 order; owner routes work while the module is off (Kurulum). 404 for a missing product or room (an
archived room counts as missing), 409 `area_key_taken`, `area_channel_product_taken` (a second live area of one channel
and product, decision 5), `area_archived`, `area_has_open_request` (an open budget request or overrun card; a budget
left `requested` without one no longer blocks, decision A), `area_in_use` (with `details.reason`), 422
`link_not_in_company`, `area_channel_mismatch`, and since phase 2 `area_product_required` (an `apple_ads`, `meta`,
`google_ads` or `tiktok` area without a product, checked after every other refusal). Creating an area (also by the template) or moving it to another channel
or product attaches that pair's unassigned ad spend in the same transaction, under the sources' batch locks (decision
B). Every change writes one `business_finance.area_*` row with ids, keys and channels only, plus `attachedEntries` (a
count) when earlier ad spend joined; a change that changes nothing writes no row. Since phase 3 (round 14) a `PATCH`
takes the area lock, then, when it changes the channel or the product, the batch writer's locks of every source of the
old and the new channel, and only then the area row, so it no longer deadlocks with a device batch writing spend into
that area; the attach then takes the month
lock shared and leaves closed months' rows alone.

Evidence: `source-only` — [area routes](../../server/src/routes/business-finance-areas.ts),
[area service](../../server/src/services/business-finance/areas.ts) and the
[areas suite](../../server/src/__tests__/business-finance-areas.test.ts) (create codes in order with nothing written
for a refused request, the template once with its skips, archive with open cards and past a stale request, the delete
reasons, activity details without amounts or names) and the
[area spend suite](../../server/src/__tests__/business-finance-area-spend.test.ts) (earlier ad spend attached on
create, move and template, and the rows that stay), and since phase 3 the
[month lock suite](../../server/src/__tests__/business-finance-month-locks.test.ts) (a `PATCH` and a device batch
writing spend into the area never deadlock).

Verification: `not-run` — with an authorized agent's key assert 403 `business_finance_agent_forbidden` on `POST /areas`
with no row written; as the owner apply the template twice and see the second call create nothing.

Gaps: none beyond the owner-only boundary.

## `overview`

Capability ID: `business-finance/overview`.

Review: `baseline`.

API: `present` — `GET /api/companies/{companyId}/business-finance/summary` (`?month=`).

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`): agents, authorized agents included, get 403
`business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`. The profit and loss is never
open to agents (plan §7, H2).

Policy: company access and the owner check, also while the module is off; 400 `invalid_query` for a bad month. The
route settles the company's ended finance cards first (system actor `business-finance-decisions`), then reads one
repeatable-read, read-only snapshot and writes no activity row. AI cost is read from `cost_events`; no Telemetry event
is emitted (H11). Since phase 2 the attention list also carries `unmapped_spend` (the viewed month's ad spend that no
area counts; since round 12 linking Getiri's mapping list, `/finance/returns?mapping=1`) and, since round 12,
`stop_card` (every open stop card, and for the current month the losing ad campaigns that need one, with the month in
the link when it is not the current one, round 13).

Evidence: `source-only` — [summary routes](../../server/src/routes/business-finance-summary.ts),
[summary service](../../server/src/services/business-finance/summary.ts), the
[attention rule](../../packages/shared/src/business-finance/calc-attention.ts) and the
[summary suite](../../server/src/__tests__/business-finance-summary.test.ts) (owners only, also while off; the sample
month; settle-before-read with nothing written by the read).

Verification: `not-run` — with an authorized agent's key assert 403 `business_finance_agent_forbidden`; as a marketing
decider assert 403 `business_finance_owner_required`.

Gaps: none beyond the owner-only boundary.

## `companies-summary`

Capability ID: `business-finance/companies-summary`.

Review: `baseline`.

API: `present` — `GET /api/me/business-finance/summary` (`?month=`).

Agent access: `restricted` — a per-person board read (`BOARD_ONLY_OPERATIONS`): every agent gets 403
`business_finance_agent_forbidden`; a board actor without a user 403 `business_finance_forbidden`; no caller 401.

Policy: the AGENTS.md §5 rule 1 exception (H6): the person's active owner memberships of live companies (the implicit
local board: its own active owner memberships), sorted by name, each read with that company's own
`resolveFinanceViewer` + `requireOwner` until 50 have passed (decision C: the cap comes after the checks); a refused
company is left out; a company with Finance off carries only its
name, prefix and `enabled: false`. Read-only: no card is settled and no activity row is written in any company. Since
phase 2 (round 11) a company with Finance on also carries `adReturn30` and `verdictCounts`, read by the returns loader
in that company's snapshot.

Evidence: `source-only` — [summary routes](../../server/src/routes/business-finance-summary.ts),
[all-companies service](../../server/src/services/business-finance/summary-companies.ts) and the
[summary suite](../../server/src/__tests__/business-finance-summary.test.ts) (owned live companies only, each with its
own owner check, nothing written; 51 owned companies with the first refused give 50 rows).

Verification: `not-run` — with an agent key assert 403 `business_finance_agent_forbidden`; as a person who owns one
company and is a member of another, assert only the owned one is listed.

Gaps: none beyond the per-person boundary.

## `budget`

Capability ID: `business-finance/budget`.

Review: `operation-reviewed`.

Bütçe's operations (phase 1b): the read, the owner's direct approval, drafts and the month copy. Marketing budgets never
stop anything (H4).

### `read`

API: `present` — `GET /api/companies/{companyId}/business-finance/budgets` (`?month=`).

Agent access: `available` — agent REST and native `call_api` for an authorized agent while the module is on.

Policy: company access, `requireBudgetReader` (owner, marketing decider, authorized agent; others 403
`business_finance_forbidden`, a low-trust run included), the module switch for non-owners (409
`business_finance_disabled`), 400 `invalid_query`. The route settles the company's ended cards first (and sends a
request left without a card back to a draft, decision A), then reads the one month loader (`loadBusinessBudgetMonth`),
whose spend also counts the unassigned ad spend of a channel and product only one live area holds (decision B). The
view carries no vendor or note (the `entries` child is named "Diğer kayıtlar"); `next.*` carry the rows' `expected`
targets; `projectName` follows the product-name rule for non-owners (decision 6); `openLinks[].month` names each card's
month. Since phase 2 the view adds `history` (the approved requests of the month and the 11 before, at most 50, with
expected, actual, `result` and `finalOn`) and `historySummary`; ad campaign children carry `brandSearch`, and since
round 12 campaign children carry Getiri's own `verdict` (`budget-verdicts.ts`, the same for an authorized agent as for
an owner, doc §6.3.5).

Evidence: `source-only` — [budget routes](../../server/src/routes/business-finance-budgets.ts),
[budget month and view](../../server/src/services/business-finance/budgets.ts), the
[budgets suite](../../server/src/__tests__/business-finance-budgets.test.ts) (readers and the module switch, the sample
month, settle-on-read, the company boundary), and for the history
[request results](../../server/src/services/business-finance/request-results.ts) with its
[suite](../../server/src/__tests__/business-finance-request-results.test.ts) (each result kind, the summary, the
company boundary), and for the children's verdicts
[budget verdicts](../../server/src/services/business-finance/budget-verdicts.ts) with the
[returns suite](../../server/src/__tests__/business-finance-returns-routes.test.ts) (each child's verdict equals its
Getiri row for an owner, a marketing decider and an authorized agent).

Verification: `not-run` — read Bütçe with an authorized agent's key; assert 403 with another agent's key and 409 while
the module is off.

Gaps: none for the enumerated read.

### `set`

API: `present` — `PUT /api/companies/{companyId}/business-finance/budgets/areas/{areaId}/months/{month}` and, since
round 12, `PUT /api/companies/{companyId}/business-finance/budgets/campaigns/{roadmapItemId}` (a Paperclip campaign's
own budget).

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`, both routes); agents get 403
`business_finance_agent_forbidden`. An agent proposes an amount with a draft instead.

Policy: works while the module is off; checks in order: malformed area id 404, malformed month 400, the owner check,
the body, 422 `budget_month_past`, 404 area, 409 `area_archived`, 409 `budget_request_open` after settling ended
cards and stale requests (decision A). Locks the area-and-month subject, then the area row (decision 2). A same-amount call is a no-op; activity
`business_finance.budget_set` with ids and the month only. The campaign route (round 12, `setBusinessCampaignBudget`)
works while the module is off and settles first too; 404 for a malformed id, an unknown or another company's item, an
item that is not a campaign or an archived campaign, 409 `budget_request_open`; it takes the campaign budget lock,
supersedes the campaign's approved budget, keeps or sets its target (`targetRatio`, also on its drafts) and logs
`business_finance.budget_set` `{ budgetId, roadmapItemId, previousBudgetId }`, none when nothing changed.

Evidence: `source-only` — [budget writes](../../server/src/services/business-finance/budget-writes.ts) and the
[budgets suite](../../server/src/__tests__/business-finance-budgets.test.ts) (only the owner approves directly, every
refusal coded; superseding, a carried plan, a draft area activated, a no-op); for the campaign route
[campaign budgets](../../server/src/services/business-finance/campaign-budgets.ts) and the
[campaign budgets suite](../../server/src/__tests__/business-finance-campaign-budgets.test.ts) (owners only, items that
are not live campaigns refused, superseding, the kept target and the no-op repeat).

Verification: `not-run` — with an authorized agent's key assert 403 and no budget row, on both routes.

Gaps: none beyond the owner-only boundary.

### `draft`

API: `present` — `PUT /api/companies/{companyId}/business-finance/budget-drafts`.

Agent access: `available` — agent REST and native `call_api` for an authorized agent; no run is needed (a draft is a
proposal, not a card).

Policy: `requireDraftWriter` (owner, marketing decider, authorized agent; others 403 `business_finance_forbidden`, a
low-trust run included), the module switch for non-owners, the strict body, 422 `reason_has_numbers` for an agent's reason with any number
character (the shared `businessTextHasNumbers`, decision 3), 422 `budget_month_past`, 404 or 422 `link_not_in_company`
for the area, 409 `area_archived`. One draft per area and month; the writer becomes the drafter ("Ajan taslağı");
activity `business_finance.budget_draft_saved` with the agent as actor and `byAgent: true`, no amount or reason. A
campaign draft (`roadmapItemId`) is one per campaign under the campaign budget lock and, since round 12, takes the
campaign's current target; a person may open a campaign budget card from it (`fromDraftId`, `budget-requests`).

Evidence: `source-only` — [budget writes](../../server/src/services/business-finance/budget-writes.ts), the shared
[number rule](../../packages/shared/src/business-finance/format.ts) and the
[budgets suite](../../server/src/__tests__/business-finance-budgets.test.ts) (drafts for the three roles, an agent's
numbers refused in any script, one draft per Paperclip campaign).

Verification: `not-run` — with an authorized agent's run token save a draft and read it on `GET /budgets`
(`next.draft.draftedByAgentName`); a reason with "½" answers 422 `reason_has_numbers`.

Gaps: an agent's activity row carries its run id, which references `heartbeat_runs`; the tests use agent keys without
a run, so a run-token draft is not exercised. A draft's `expected` targets reach a card a person opens from it (review
#6), but clearing them in the dialog sends no `expected`, so the server keeps them (doc §13.4). An agent's campaign
draft saved while the campaign has an approved or requested budget reaches a person through the campaign tab since
round 13 (`GET /roadmap-items/{roadmapItemId}/money` sends it as `draft` when it is newer than the approval, review
#12).

### `copy-month`

API: `present` — `POST /api/companies/{companyId}/business-finance/budgets/copy-month`.

Agent access: `available` — agent REST and native `call_api` for an authorized agent.

Policy: `requireDraftWriter` (a low-trust run reads role `none`: 403) and the module switch for non-owners; body
`{ fromMonth, toMonth }` (the same month is a
400; `toMonth` this month or later, else 422 `budget_month_past`). Creates drafts only, for live areas with a plan in
effect in `fromMonth` and nothing in `toMonth`; activity `business_finance.budgets_copied` with the months and a count,
none when nothing was copied.

Evidence: `source-only` — [budget writes](../../server/src/services/business-finance/budget-writes.ts) and the
[budgets suite](../../server/src/__tests__/business-finance-budgets.test.ts) (an authorized agent copies a month once,
for the areas with nothing in the target month).

Verification: `not-run` — copy with an authorized agent's key twice and assert the second answers `created: 0`.

Gaps: none for the enumerated operation.

## `budget-requests`

Capability ID: `business-finance/budget-requests`.

Review: `baseline`.

API: `present` — `POST /api/companies/{companyId}/business-finance/budget-requests`.

Agent access: `restricted` — open to board and agent callers in OpenAPI so the contract is discoverable, but agents,
authorized agents included, get 403 `business_finance_agent_forbidden` at run time (`requireBudgetWriter`). An agent
saves a draft (`budget`, `draft`); a marketing decider or the owner opens the card from it (`fromDraftId`), keeping the
draft's `expected` targets unless the body names its own (`expected: {}` drops them; review #6), and the agent reads
the outcome on `GET /budgets`.

Policy: owners and marketing deciders; the module switch for non-owners; the strict body; 404 for the area or the
draft; 409 `budget_request_open`, `area_archived`; 422 `campaign_not_in_area`, `budget_month_past`,
`decision_card_invalid`. One transaction opens the card on its own unassigned host task for the company's active
owners (never a marketing room). Activity `business_finance.budget_requested` with ids, the month and a campaign count.
Until round 13 the route did not settle first, so a stale request of the same area and month (its card's task deleted
at the database level) answered 409 until a finance read sent it back to a draft (decision A); since round 13 it
settles first, after the body and before any row is read. Since round 12 a body with
`roadmapItemId` opens a Paperclip campaign's own budget card (`openCampaignBudgetRequestCard`; it answered 422
`area_required` before): 404 for a campaign that is not a live campaign item of this company or a `fromDraftId` that is
not its draft, 409 `budget_request_open` per campaign, a 400 from the shared schema for a month or ad campaigns; the
campaign's money is frozen in the evidence, under the campaign budget lock, and the activity row keeps its keys
(`areaId: null`, `month: null`, `campaignCount: 0`). On a private product the owners get read grants on the host task
(decision B, round 13).

Evidence: `source-only` — [card routes](../../server/src/routes/business-finance-cards.ts),
[card service](../../server/src/services/business-finance/decision-cards.ts) and the
[cards suite](../../server/src/__tests__/business-finance-decision-cards.test.ts) (budget requests refused for agents,
other members, past months, archived areas, unknown subjects and other companies; the card decided by the owners and
not the marketing room) and the
[card review suite](../../server/src/__tests__/business-finance-card-review.test.ts) (an agent draft's targets kept on
the card a person opens from it, dropped with `expected: {}`) and, since round 12, the
[campaign budgets suite](../../server/src/__tests__/business-finance-campaign-budgets.test.ts) (the campaign card for
the owners with its money frozen, "change it", settle-on-read and the stale reset, activity rows without amounts or
names) and the [card audience suite](../../server/src/__tests__/business-finance-card-audience.test.ts) (a campaign
request on a private product visible to the owners).

Verification: `not-run` — with an authorized agent's key assert 403 `business_finance_agent_forbidden` and no card; as
a marketing decider open a request from the agent's draft and see the draft row become `requested` with the agent's
`expected` targets.

Gaps: none; the agent's path is the draft, by design (H2).

## `decision-cards`

Capability ID: `business-finance/decision-cards`.

Review: `operation-reviewed`.

The finance cards (phase 1b): the overrun card and the connection request that agents may open, the money block, the
answers and the cards' host tasks (round 9). The stop card of phase 2 is reviewed under `stop-cards`; the money block,
the host-task guards and the answer below apply to it too.

### `overrun`

API: `present` — `POST /api/companies/{companyId}/business-finance/budget-overruns`.

Agent access: `available` — agent REST and native `call_api` for an authorized agent inside a run (the run's token and
`X-Paperclip-Run-Id`); body `{ areaId, month }`, ids only.

Policy: an owner, or an authorized agent with a run (401 `agent_run_required` without one; inside the card transaction
upstream's `assertAgentRunWriteAllowed` refuses a stopped or handed-off run with 403 `agent_run_cancelled` or
`case_handoff_run_yielded`); other agents 403 `business_finance_forbidden` (a listed agent's low-trust run too, review
#9), people who are not owners 403 `business_finance_owner_required`; the module switch for non-owners; 409 `overrun_cards_off`, `area_archived`,
`no_overrun` (also any month but the current one), `overrun_card_exists`; 422 `decision_card_invalid`. The server
computes and freezes every number from the one month loader (decision 4) and opens one card per area and month for the
owners; activity `business_finance.overrun_card_opened` with ids and the month. Since round 13 the route settles the
company's cards after the body, before any row is read, so a 409 never comes from a card hidden from its deciders.

Evidence: `source-only` — [card routes](../../server/src/routes/business-finance-cards.ts),
[card service](../../server/src/services/business-finance/decision-cards.ts) and the
[cards suite](../../server/src/__tests__/business-finance-decision-cards.test.ts) (an overrun card from an authorized
agent's run with its numbers frozen; refused cards; a refused run leaving nothing behind).

Verification: `not-run` — from an authorized agent's run open an overrun card for an area with `cardNeeded: true`; a
second call answers 409 `overrun_card_exists`; the same call with an agent key and no run answers 401.

Gaps: none for the enumerated operation.

### `connection-request`

API: `present` — `POST /api/companies/{companyId}/business-finance/connection-requests`.

Agent access: `available` — agent REST and native `call_api` for an authorized agent, or the device agent bound to the
named service's source of that product, inside a run; body `{ service, projectId, reason? }`; it asks for a
connection, never a key value.

Policy: people who are not marketing deciders (owners included: they connect a source themselves on Kaynaklar) and
task-scoped or skill-test keys get 403 `business_finance_forbidden`; so does a run
outside upstream's company-wide read boundary (a low-trust run), the bound device agent's included, before the run
check (`requireWithinReadBoundary`, review #9); an agent that is neither authorized nor the bound device agent gets the
same 403 after the body (the rule needs the service and the product); 401 `agent_run_required`; upstream's run codes; 409 `business_finance_disabled`, `connection_request_open`,
`source_already_connected` (a stored `connected` source only); 422 `service_not_available`, `reason_has_numbers` (the
shared `\p{N}` rule), `link_not_in_company`, `decision_card_invalid`; 404 for the project. On approval the source is
created as the deciding owner; the owner runs the flow. Activity `business_finance.connection_requested` with ids and
the service. Since round 13 the route settles the company's cards after the body, as every card opener does. Since
2026-11-30 (owner request, doc §7.7) a marketing decider (a person, no agent path) opens the same card from the
marketing room with `{ service, projectId?, reason? }` (`businessConnectionAskSchema`; without a product the request is
for the company, and the note is the person's own words); one open request per service and product, an agent's and a
person's alike, so either may answer the other's 409 `connection_request_open`. The agents' rules are unchanged.
Since 2026-12-01 (doc §7.6, §8.10, §8.11) `service` may also be `admob` or `digitalocean` (every creatable service; the
body schema is unchanged). An approval creates neither source (`businessSourceNeedsOwnerInput`: only the owner types the
AdMob app id or the DigitalOcean project names), so the owner adds it on Kaynaklar; the card's permission line names
the `admob.report` read or the `billing:read` token with an expiry. For DigitalOcean, one source per company,
`source_already_connected` looks up the company's source whatever product the request names (review fixes, both the
agents' and the people's path), so once it works nobody asks for it again. No key reaches the agent in any case.

Evidence: `source-only` — [card routes](../../server/src/routes/business-finance-cards.ts),
[card service](../../server/src/services/business-finance/decision-cards.ts),
[people's requests](../../server/src/services/business-finance/connection-asks.ts) and the
[cards suite](../../server/src/__tests__/business-finance-decision-cards.test.ts) (authorized agents and a source's
device agent, the source created on approval, closed on a no; agents without a run), the
[people's requests suite](../../server/src/__tests__/business-finance-connection-asks.test.ts) (a marketing decider
allowed with and without a product, owners, members and viewers refused, the agents' rules unchanged, duplicates,
the card's texts and each service's approval; since 2026-12-01 AdMob and DigitalOcean asked and approved without a
source) and the
[access suite](../../server/src/__tests__/business-finance-access.test.ts) (low-trust runs of a listed agent and of
the bound device agent refused, standard runs still served).

Verification: `not-run` — from an authorized agent's run ask for an Apple Ads connection of a product without a
source; a second request answers 409 `connection_request_open`; an owner's session answers 403 and a marketing
decider's session opens the card.

Gaps: none for the enumerated operation.

### `money-block`

API: `present` — `GET /api/companies/{companyId}/business-finance/decision-links/{interactionId}`.

Agent access: `restricted` — agents get 404 (not 403), so a card renders no block; an agent reads a card's outcome on
`GET /budgets` instead.

Policy: owners and every user in the card's route deciders read it; other members, people who are not owners while the
module is off, malformed or unknown ids and other companies' cards get 404; a non-member 403. The read settles ended
cards first (system actor `business-finance-decisions`). Phase 2 adds the `stop` variant (`stop-cards`), whose route
deciders are the marketing deciders, and round 12 the variant of a campaign's own budget request (`budgetRequest` with
`month: null` and `campaign`). Decisions A and B of the phase-2 review: the readers are exactly the card's audience, so
a decider reads the product of their own card even when they may not read that project elsewhere; no other viewer
gets the block.

Evidence: `source-only` — [money block](../../server/src/services/business-finance/decision-money-block.ts) and the
[cards suite](../../server/src/__tests__/business-finance-decision-cards.test.ts) (owners read it; 404 for everyone
else and for other companies).

Verification: `not-run` — as the owner read the block of an open overrun card (200 with `overrun` and `openedBy`); with
the authorized agent that opened it assert 404.

Gaps: none beyond the reader boundary.

### `host-task`

API: `present` — the issue routes on a finance card's host task (origin `business_finance_card`):
`DELETE /api/issues/{issueId}`, `PATCH /api/issues/{issueId}` with `status` `done` or `cancelled`,
`POST /api/issues/{issueId}/comments` when a review approval would close the task, and since phase 2
`POST /api/issues/{issueId}/tree-holds` with mode `cancel` when the tree holds the task.

Agent access: `restricted` — while the card's link is open, no agent deletes the host task (409
`business_finance_card_open`) or closes or cancels it (403 `business_finance_card_owner_required`); only the company's
owners and the local board end a card that way (decision A of the phase-1b review, 2026-11-29). Agents never work on
a host task; they read outcomes on `GET /budgets`.

Policy: `assertFinanceCardTaskDeletable` in the delete route, next to the design-history guard, refuses every actor,
owners included; `assertFinanceCardTaskClosable` runs in `PATCH /issues/:id` after the mutation-access check and in the
comment route's review approval, and lets through only `resolveFinanceViewer`'s owner role. Both refusals carry
`details.params` `{ linkId, kind }` and a Turkish-only message; neither reads anything for a task of another origin.
Once the link is settled, the host task is an ordinary task. Since phase 2 (round 10) `assertFinanceCardTreeCancellable`
(one marked call in the upstream `issue-tree-control.ts`) answers a tree-control cancel whose tree (root or any
descendant) holds an open card's host task with 403 `business_finance_card_owner_required` (`details.params`
`{ linkId, kind, issueId }`) before the hold is created, unless the caller is an owner; the tree-hold routes are
board-only (`assertBoard`), so this guard stops people who are not owners, and agents are refused before it; other
modes are not affected.
Other system paths that close a task through the issue service are not guarded (doc §13.4); a delete that bypasses the
routes leaves a stale request that the next finance read sends back to a draft. Since round 13 (decision B of the
phase-2 review, `card-audience.ts`): a host task in a private project is private, so when a card opens its route's
deciders and the active owners get an explicit read grant on it (`issue_access_grants`, logged as
`issue_access_grant.created` by the opener, an agent's run included), and settle-on-read restores a missing grant as
the system actor `business-finance-decisions` (at most 200 per read; only active members who are not viewers); finance
grants no agent (an agent that opened the card holds upstream's own grant as its creator), and other members still
cannot read the task.

Evidence: `source-only` — [host-task guard](../../server/src/services/business-finance/card-task-guard.ts), its marked
calls in [issue routes](../../server/src/routes/issues.ts) and the
[card review suite](../../server/src/__tests__/business-finance-card-review.test.ts) (409 on delete for an owner, a
member and an agent; 403 on a member's done or cancel, an agent's cancel and a member's closing review comment, with no
comment stored; the owner's cancel served and the card settled as cancelled; the task deletable after settling), and
the [follow-ups suite](../../server/src/__tests__/business-finance-followups.test.ts) (a tree-control cancel refused
for a non-owner whether the host task is the root or a descendant, with no hold created; a tree without an open card
cancelled; the owner's cancel served and the card settled on the next read), and the
[card audience suite](../../server/src/__tests__/business-finance-card-audience.test.ts) (an agent's stop card on a
private product in the deciders' and the owner's Decision Center and not another member's; grants restored on the
next read).

Verification: `not-run` — with an agent's run token on an open card's host task assert 409 on `DELETE` and 403 on
`PATCH` with `status: "cancelled"`; as the owner cancel it and see the card settle as cancelled on the next
`GET /budgets`.

Gaps: other system paths that close a task through the issue service can still end an open card without an owner
(settle-on-read recovers it); the issue routes' OpenAPI entries do not list the finance codes.

### `answer`

API: `present` — the Decision Center's answer routes (`POST /api/issues/{issueId}/interactions/{interactionId}/accept`,
`POST /api/issues/{issueId}/interactions/{interactionId}/reject`) and the finance answer hook they call
(`decision-hook.ts`).

Agent access: `restricted` — agents never resolve a routed decision (403 `decision_requires_person`); the owners answer
finance cards, and answers are final (H10).

Policy: the route's deciders are the company's active owners, named explicitly; the hook settles the budget, overrun
or connection link inside the card's company, guarded so a second call changes nothing (a campaign budget request,
round 12, under the campaign budget lock: an approval that meets an archived or deleted campaign is kept as an answer
only); cards that end without an
answer are settled on the next read, which leaves a fresh "no" without a recorded route outcome to the hook for 2
minutes (review #14), so a read in that window does not settle a "Değiştir" as a rejection; the host task is closed
`done` or `cancelled`.

Evidence: `source-only` — [answer hook](../../server/src/services/business-finance/decision-hook.ts), the fork call in
[decision-outcome.ts](../../server/src/services/departments/decision-outcome.ts) and the
[cards suite](../../server/src/__tests__/business-finance-decision-cards.test.ts) (approve, reject and "change it"
through the real answer routes; settle-on-read; a company without rooms) and the
[card review suite](../../server/src/__tests__/business-finance-card-review.test.ts) (a fresh "no" left to the hook, an
old one settled as rejected, the ending read again under the link's lock).

Verification: `not-run` — with an agent's run token assert 403 on accepting a finance card; as the owner approve it and
see the budget move.

Gaps: none beyond the person-only boundary.

## `ledger`

Capability ID: `business-finance/ledger`.

Review: `baseline`.

API: `present` — representative operation IDs:

- `GET /api/companies/{companyId}/business-finance/entries` (JSON, or `text/csv` with `format=csv`).
- `GET /api/companies/{companyId}/business-finance/entries/{entryId}`.
- `POST /api/companies/{companyId}/business-finance/entries`.
- `POST /api/companies/{companyId}/business-finance/entries/{entryId}/void`.

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`); agents, authorized agents included, get 403
`business_finance_agent_forbidden` before any query or body is read. The ledger is never open to agents (plan §7).

Policy: works while the module is off; query errors 400 `invalid_query`; company-scoped rows (404 otherwise); manual
entries follow the category, area, link, vendor, currency and closed-month rules; voids keep the row visible; the CSV
neutralizes formula text and writes `business_finance.entries_exported` with filters only. Activity rows carry ids and
keys, never amounts, vendors or names. Since phase 3 an entry and a void take the company's month lock shared first: a
day of a closed month needs `adjustsMonth` (409 `month_closed` otherwise) and is booked on the first day of the first
open month as a `prior_period_adjustment`, and a void in a closed month is 409 `month_closed`. Since 2026-12-01 (doc
§6.3.2) a new entry for money an AdMob or DigitalOcean source covers on its day answers 409 `source_covers_entry` with
`{ sourceId, service, from }` (ids and a day only); a void with a replacement still corrects a source's own row, and
since the review fixes a replacement that is new money on a covered day is refused the same way, and a disconnected
source keeps covering the days it holds.

Evidence: `source-only` — [ledger routes](../../server/src/routes/business-finance-ledger.ts),
[ledger reads](../../server/src/services/business-finance/ledger.ts),
[ledger writes](../../server/src/services/business-finance/ledger-write.ts) and the
[ledger suite](../../server/src/__tests__/business-finance-ledger.test.ts) (owner-only before any body or query), and
since phase 3 the [month close suite](../../server/src/__tests__/business-finance-month-close.test.ts) (a closed month's
correction landing in the next open month and a refused void), and since 2026-12-01 the
[AdMob and DigitalOcean sources suite](../../server/src/__tests__/business-finance-admob-do-sources.test.ts) (an entry a
connected source covers refused, every other kept).

Verification: `not-run` — with an authorized agent's key assert 403 on `GET /entries` and `POST /entries` with no row
written.

Gaps: invoice files: the generic asset content route lets any company reader with an asset id read a non-task asset;
finance returns asset ids only to owners (doc §13.4).

## `fx-rates`

Capability ID: `business-finance/fx-rates`.

Review: `baseline`.

API: `present` — `GET /api/companies/{companyId}/business-finance/fx-rates`,
`PUT /api/companies/{companyId}/business-finance/fx-rates`.

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`); agents get 403 `business_finance_agent_forbidden`.

Policy: `PUT` saves only new or changed rates and recomputes the priced entries in one transaction under the
per-currency lock (422 `fx_recompute_too_large` over 20,000 rows, nothing saved); activity
`business_finance.fx_rates_set` with counts, currencies and days, none when nothing changed. No outside FX service.
Since phase 3 it takes the company's month lock shared before the currency locks, a rate for a closed month's day
books USD prior-period adjustments in the first open month instead of repricing that month, and the answer and the
activity row gain `adjustedEntries` (a count) when it is above 0.

Evidence: `source-only` — [ledger routes](../../server/src/routes/business-finance-ledger.ts),
[rates service](../../server/src/services/business-finance/fx.ts) and the
[rates suite](../../server/src/__tests__/business-finance-fx-rates.test.ts) (validation inside the company, the cap,
the recompute, the locks; since phase 3 the closed month's adjustment rows).

Verification: `not-run` — with an authorized agent's key assert 403 on `PUT /fx-rates` with no rate saved.

Gaps: none beyond the owner-only boundary.

## `setup`

Capability ID: `business-finance/setup`.

Review: `baseline`.

API: `present` — Kurulum has no API of its own; it calls owner routes reviewed elsewhere:
`POST /api/companies/{companyId}/business-finance/areas/apply-template`,
`PUT /api/companies/{companyId}/business-finance/budgets/areas/{areaId}/months/{month}`,
`PUT /api/companies/{companyId}/business-finance/settings`, `POST /api/companies/{companyId}/business-finance/enable`
and `POST /api/companies/{companyId}/business-finance/disable`, plus the source routes of `sources`.

Agent access: `restricted` — every one of these routes is owner-only; agents get 403
`business_finance_agent_forbidden`. Setting a company up is the owner's work.

Policy: owners only, also while the module is off; the page is gated by the Ayarlar tab in the UI, and the server
checks each route on its own.

Evidence: `source-only` — [Kurulum page](../../ui/src/pages/departments/finance/FinanceSetupPage.tsx), its
[page tests](../../ui/src/components/departments/finance/FinanceSetup.page.test.tsx) and the server suites of the routes
it calls ([areas](../../server/src/__tests__/business-finance-areas.test.ts),
[budgets](../../server/src/__tests__/business-finance-budgets.test.ts),
[settings](../../server/src/__tests__/business-finance-settings.test.ts)).

Verification: `not-run` — with an agent key assert 403 on `POST /areas/apply-template` and `POST /enable`.

Gaps: none beyond the owner-only boundary.

## `returns`

Capability ID: `business-finance/returns`.

Review: `operation-reviewed`.

Getiri's two reads (phase 2): the month's rows with their returns and verdicts, and one ad campaign's detail. Both are
open to authorized agents; nothing here writes.

### `list`

API: `present` — `GET /api/companies/{companyId}/business-finance/returns` (`?month=`, `?projectId=`, `?areaId=`).

Agent access: `available` — agent REST and native `call_api` for an authorized agent (role `agent_reader`) while the
module is on; no run is needed.

Policy: §5.3 order: a malformed company id 404, company access, then `requireBudgetReader` (owner, marketing decider,
authorized agent; every other agent and person 403 `business_finance_forbidden`, a task-scoped or skill-test key and a
listed agent's low-trust run included), the module switch for non-owners (409 `business_finance_disabled`), the query
(400 `invalid_query`). The route settles the company's ended finance cards first (system actor
`business-finance-decisions`), then reads one repeatable-read, read-only snapshot and writes no activity row. Rows,
summary, total picture and sources are company-scoped; `products[].name` is null for a product a non-owner may not
read (decision 6 of phase 1b), and since round 13 (decision A of the phase-2 review) each source of such a product is
named by its service only ("Adapty"), for an authorized agent as for a marketing decider. A row's `decision` carries
`reopenAfter` while a "Devam et" wait runs and is null once it is over (decision C), so an agent sees when a new stop
card may open. Every number comes from the shared rules on the server (H2); amounts leave in the
canonical cents form; `Cache-Control: no-store`.

Evidence: `source-only` — [returns routes](../../server/src/routes/business-finance-returns.ts),
[Getiri service](../../server/src/services/business-finance/returns.ts),
[campaign numbers](../../server/src/services/business-finance/campaign-numbers.ts) and the
[returns suite](../../server/src/__tests__/business-finance-returns-routes.test.ts) (each reader of the §5.2 matrix,
the module switch for non-owners, every path id and query, the company boundary, the hidden product name and, since
round 13, a hidden product's source named by its service for the decider and the agent, settle-on-read with nothing
else written, canonical cents) and the
[stop card suite](../../server/src/__tests__/business-finance-stop-cards.test.ts) (the row's decision one minute
before and after a "Devam et" wait ends).

Verification: `not-run` — read `GET /returns` with an authorized agent's key and compare `summary.verdictCounts` with
the rows; with another agent's key assert 403 `business_finance_forbidden`; switch the module off and assert 409 for
the authorized agent and 200 for the owner.

Gaps: none for the enumerated read.

### `detail`

API: `present` — `GET /api/companies/{companyId}/business-finance/returns/campaigns/{campaignId}` (`?month=`).

Agent access: `available` — agent REST and native `call_api` for an authorized agent while the module is on.

Policy: the same readers, switch and query rules as `list`; a malformed, unknown or other company's campaign, or an
Adapty screen, answers 404 `not_found`. The route settles ended cards first, so the row's `decision` is current; it
returns the campaign's row, curve, funnel, country table (per-country returns are always null), links, freshness and
the linked Paperclip campaign's money, and writes no activity row.

Evidence: `source-only` — [returns routes](../../server/src/routes/business-finance-returns.ts),
[Getiri service](../../server/src/services/business-finance/returns.ts) and the
[returns suite](../../server/src/__tests__/business-finance-returns-routes.test.ts) (the curve, the weak funnel steps,
a pending paid step, the country table, freshness and the linked campaign's money).

Verification: `not-run` — with an authorized agent's key read one ad campaign's detail; another company's campaign id
answers 404.

Gaps: the route accepts `projectId` and `areaId` in its query and ignores them.

## `campaigns`

Capability ID: `business-finance/campaigns`.

Review: `operation-reviewed`.

Ad campaign mapping (phase 2): a list and one update, both for people only.

### `list`

API: `present` — `GET /api/companies/{companyId}/business-finance/campaigns` (`?sourceId=`, `?unmapped=true`).

Agent access: `restricted` — open to board and agent callers in OpenAPI so the contract is discoverable, but owners
and marketing deciders only at run time (`requireBudgetWriter`): every agent, authorized agents included, gets 403
`business_finance_agent_forbidden`. An agent sees a campaign's area and "Dikkat" mark on its Getiri row (`returns`)
instead.

Policy: company access, `requireBudgetWriter` (other people 403 `business_finance_forbidden`), the module switch for
marketing deciders (409 `business_finance_disabled`; owners also while it is off), the query (400 `invalid_query` with
`details.issues`). Ad campaigns only, company-scoped; read-only; `Cache-Control: no-store`.

Evidence: `source-only` — [campaign routes](../../server/src/routes/business-finance-campaigns.ts),
[mapping service](../../server/src/services/business-finance/campaigns.ts) and the
[campaigns suite](../../server/src/__tests__/business-finance-campaigns.test.ts) (the list with its mapping and spend;
owners and marketing deciders only, deciders while Finance is on).

Verification: `not-run` — with an authorized agent's key assert 403 `business_finance_agent_forbidden`; as a marketing
decider list `?unmapped=true`.

Gaps: none beyond the person-only boundary.

### `update`

API: `present` — `PATCH /api/companies/{companyId}/business-finance/campaigns/{campaignId}`.

Agent access: `restricted` — open to board and agent callers in OpenAPI, but owners and marketing deciders only at
run time; agents get 403 `business_finance_agent_forbidden` before the body is read. An agent asks a person in its task
to map a campaign or mark it.

Policy: `requireBudgetWriter`, the module switch for marketing deciders, the strict body; `attributionKey` is the
owner's (403 `business_finance_owner_required` for a marketing decider). Refusals: 404 (campaign or Adapty screen, area,
roadmap item, an item that is not a live campaign), 409 `area_archived`, 422 `link_not_in_company`,
`area_channel_mismatch`, `campaign_not_in_area` and, since round 13 (decision F of the phase-2 review),
`attribution_key_invalid` for a new key the Adapty pull cannot read (`details.reason` `pattern` or `test_campaign`;
nothing changed or unlinked). A new `areaId` moves the campaign's live spend rows (open months) under
the batch writer's source lock; a change also moves the Adapty rows of the campaign's old and new attribution value to
the value's holder, so the old value's rows leave the campaign and nothing counts twice (decision 3 of round 11, doc
§6.6.6). Since round 13 every advisory lock comes before the row locks (the area `FOR SHARE`, the campaign
`FOR NO KEY UPDATE`), so the route cannot deadlock with a batch writer (review #7). Since round 15 (decision 3 of
phase 3) a body that names `areaId` also takes the company's month lock shared after its advisory source locks, like
every ledger writer, so a month close never commits between its closed-month check and its row move. Activity
`business_finance.campaign_mapped` `{ campaignId, changed, movedEntries?, relinkedRows? }`, ids, field names and counts
only; a body that changes nothing writes nothing.

Evidence: `source-only` — [campaign routes](../../server/src/routes/business-finance-campaigns.ts),
[mapping service](../../server/src/services/business-finance/campaigns.ts) and the
[campaigns suite](../../server/src/__tests__/business-finance-campaigns.test.ts) (a mapping that moves the spend rows;
refused areas, products, companies and items; the "Dikkat" mark for both roles and the key for owners only; activity
rows without amounts, names or keys) and the
[campaign links suite](../../server/src/__tests__/business-finance-campaign-links.test.ts) (rows linked when a
campaign is created or mapped, a key change with no day counted twice, a shared value linking neither, new spend sent
to the default area once the mapped area is archived; since round 13 the 422 key refusals and two lock probes against
an Adapty and a device writer), and since round 15 the
[month lock suite](../../server/src/__tests__/business-finance-month-locks.test.ts) (a mapping waits for a close in
flight before it moves spend rows, decision 3).

Verification: `not-run` — with an authorized agent's key assert 403 and no change; as a marketing decider send
`{ "attributionKey": "x" }` and assert 403 `business_finance_owner_required`.

Gaps: an attribution key another campaign already resolves to is not refused (both then link nothing, doc §13.4).

## `stop-cards`

Capability ID: `business-finance/stop-cards`.

Review: `operation-reviewed`.

The stop-or-continue card of phase 2: opening it (open to authorized agents with a run), its money block and its answer.

### `open`

API: `present` — `POST /api/companies/{companyId}/business-finance/campaign-stops`.

Agent access: `available` — agent REST and native `call_api` for an authorized agent inside a run (the run's token and
`X-Paperclip-Run-Id`); body `{ campaignId }`, the id only.

Policy: owners and marketing deciders open the card as themselves; an authorized agent needs a run (401
`agent_run_required`; inside the card transaction upstream's `assertAgentRunWriteAllowed` refuses a stopped or
handed-off run with 403 `agent_run_cancelled` or `case_handoff_run_yielded`); every other caller 403
`business_finance_forbidden` (a low-trust run reads role `none`). Then the module switch for non-owners, the strict
body, settle-on-read, and 409 `stop_cards_off`, 404 `not_found` (unknown, another company's or an Adapty screen), and
under the campaign's lock 409 `stop_card_exists`, `stop_card_too_soon` (14 days after a "Devam et"), `not_losing`; 422
`decision_card_invalid`. The server computes and freezes every number (H2) and routes the card to the deciders of the
room that decides marketing, else the owners (decision 4 of round 11). Activity
`business_finance.stop_card_opened` `{ linkId, campaignId }`; the host task's title names no campaign (H11). Since
round 13 (decision B of the phase-2 review) a card on a private product gives its deciders and the active owners read
grants on the host task, written by the opening agent's run (`issue_access_grant.created`), and the settle that runs
first restores a missing one, so a 409 `stop_card_exists` always names a card its deciders can see; the "Devam et"
wait is the rule Getiri's rows and the attention list share (`stopDecisionStands`, decision C).

Evidence: `source-only` — [stop routes](../../server/src/routes/business-finance-stops.ts),
[stop cards](../../server/src/services/business-finance/stop-cards.ts) and the
[stop card suite](../../server/src/__tests__/business-finance-stop-cards.test.ts) (an authorized agent's card from its
run, the 14-day wait, the routing to the marketing room and to the owners without rooms, every refusal, the caller and
body checks first, activity rows without amounts or names), the
[card audience suite](../../server/src/__tests__/business-finance-card-audience.test.ts) (an agent's card on a
private product seen by the deciders and the owner) and the
[stop attention suite](../../server/src/__tests__/business-finance-stop-attention.test.ts) (the attention items).

Verification: `not-run` — from an authorized agent's run open a card for a losing campaign; a second call answers 409
`stop_card_exists`; the same call with an agent key and no run answers 401.

Gaps: none for the enumerated operation.

### `money-block`

API: `present` — `GET /api/companies/{companyId}/business-finance/decision-links/{interactionId}` (the `stop` variant).

Agent access: `restricted` — agents get 404, so a card renders no block; an agent reads the campaign's decision on its
Getiri row.

Policy: as `decision-cards`/`money-block`: owners and the card's route deciders (the marketing deciders) read it; the
variant shows the frozen numbers with today's names and, once answered, `answer` and `reopenAfter`. Its readers are the
card's audience, so a decider keeps `productName` for a private product (decisions A and B of the phase-2 review).

Evidence: `source-only` — [stop cards](../../server/src/services/business-finance/stop-cards.ts) (`buildStopMoneyBlock`),
[money block](../../server/src/services/business-finance/decision-money-block.ts) and the
[stop card suite](../../server/src/__tests__/business-finance-stop-cards.test.ts) (the money block and the company
boundary).

Verification: `not-run` — as a marketing decider read an open stop card's block (200 with `stop`); with the authorized
agent that opened it assert 404.

Gaps: none beyond the reader boundary.

### `answer`

API: `present` — the Decision Center's answer routes (`POST /api/issues/{issueId}/interactions/{interactionId}/accept`,
`POST /api/issues/{issueId}/interactions/{interactionId}/reject`) and the finance answer hook.

Agent access: `restricted` — agents never resolve a routed decision (403 `decision_requires_person`); marketing
deciders and owners answer "Durdur" or "Devam et", and answers are final (H10).

Policy: the hook writes `answer: "stop"` for an approval and `answer: "keep"` with `reopenAfter` (answer + 14 days) for
a rejection or a "change it"; an expired or cancelled card records neither; `.stop_decided` carries
`{ linkId, outcome, campaignId, decision }`. Paperclip changes nothing in the ad panel (H4).

Evidence: `source-only` — [answer hook](../../server/src/services/business-finance/decision-hook.ts),
[stop answer helpers](../../server/src/services/business-finance/stop-decisions.ts) with their
[tests](../../server/src/services/business-finance/stop-decisions.test.ts) and the
[stop card suite](../../server/src/__tests__/business-finance-stop-cards.test.ts) (both answers through the real
routes, an ended card settled on read).

Verification: `not-run` — with an agent's run token assert 403 on accepting a stop card; as a marketing decider answer
"Devam et" and see `stop_card_too_soon` on a new card within 14 days.

Gaps: none beyond the person-only boundary.

## `campaign-money`

Capability ID: `business-finance/campaign-money`.

Review: `operation-reviewed`.

A Paperclip campaign's "Para" tab (phase 2): the read open to authorized agents and the settings for people.

### `read`

API: `present` — `GET /api/companies/{companyId}/business-finance/roadmap-items/{roadmapItemId}/money` (`?month=`).

Agent access: `available` — agent REST and native `call_api` for an authorized agent while the module is on.

Policy: a malformed id 404 and a malformed month 400 before any read, company access, `requireBudgetReader` (others
403 `business_finance_forbidden`), the module switch for non-owners; 404 unless the item is a `campaign` of this company
(archived campaigns are read). The route settles ended cards first and reads one read-only snapshot. Agents get no
`screenSources`; manual cost lines carry no vendor or note; `byProduct[].name` follows decision 6. No activity row.
Since round 12 `budget` can be an approved campaign budget (set by the owner or approved on a card), so budget use
reads; since round 13 a target saved before any budget gives `budget: null` with the target in `verdict.target`
(decision E), and the baseline averages only over the days with data (review #10).

Evidence: `source-only` — [campaign money routes](../../server/src/routes/business-finance-campaign-money.ts),
[campaign money](../../server/src/services/business-finance/campaign-money.ts) and the
[campaign money suite](../../server/src/__tests__/business-finance-campaign-money.test.ts) (each reader of §5.2, the
company boundary, private product names and screen sources, settle-on-read).

Verification: `not-run` — with an authorized agent's key read a campaign's money and assert no `screenSources`; another
company's item answers 404.

Gaps: none for the enumerated read. Round 11's gap, no approvable campaign budget, is closed by round 12; since round
13 the view also sends `draft`, the live draft next to an approved or requested budget (an agent's proposal included,
with its name), review #12.

### `settings`

API: `present` — `PUT /api/companies/{companyId}/business-finance/roadmap-items/{roadmapItemId}/money-settings`.

Agent access: `restricted` — open to board and agent callers in OpenAPI, but owners and marketing deciders only at
run time (`requireBudgetWriter`); agents get 403 `business_finance_agent_forbidden` before the body is read.

Policy: the module switch for marketing deciders, the strict body (at most 10 screens, no repeated source and screen
id), then 404 (item, source), 422 `link_not_in_company` (`details.reason` `other_company`, `not_adapty` or
`archived`), `source_name_invalid`, and two 400s without a code (`screen_in_other_campaign`, `not_a_screen`; round
10's `campaign_budget_missing` is gone since round 13: a target without a budget is kept on a target-only row, decision
E); the whole write rolls back on a refusal. Any change of a screen row sets its `mapped_at`, and the pull then reads
that screen's older days again (decision D). Activity
`business_finance.campaign_money_settings_updated` `{ roadmapItemId, screenCount, changed }`, only when something
changed, with no label, ratio or Adapty id.

Evidence: `source-only` — [settings service](../../server/src/services/business-finance/campaign-money-settings.ts) and
the [campaign money suite](../../server/src/__tests__/business-finance-campaign-money.test.ts) (each writer of §5.2
before the body, screens replaced, unlinked and relinked, validation, target rows and, since round 13, the target-only
row, the H11 scan).

Verification: `not-run` — with an authorized agent's key assert 403 and no screen row; as a marketing decider add a
screen and see one activity row.

Gaps: none beyond the person-only boundary.

## `room-money`

Capability ID: `business-finance/room-money`.

Review: `baseline`.

API: `present` — the marketing room's "Para" tab has no route of its own; it reads
`GET /api/companies/{companyId}/business-finance/budgets`, `GET /api/companies/{companyId}/business-finance/returns`,
since round 13 `GET /api/companies/{companyId}/business-finance/areas?includeArchived=true`, and the Decision Center
list.

Agent access: `available` — the tab is a screen for owners and marketing deciders; an authorized agent reads the same
numbers through `GET /budgets` and `GET /returns` (agent REST or native `call_api`), reviewed under `budget` and
`returns`.

Policy: the reads' own rules (`requireBudgetReader`, the module switch for non-owners); the tab shows only for a room
that decides marketing, while Finance is on and `features.returns` is on, finds the open stop cards through the returns
rows and the decision links of the viewer's open marketing cards (`GET /decision-links/{interactionId}`, round 11), and
links every open card to the Decision Center with no answer buttons. Since round 13 it also reads
`GET /areas?includeArchived=true` for each row's area target (review #16), names a product the viewer may not read
"görme iznin olmayan bir ürün" (decision A) and shows the end of a "Devam et" wait (decision C).

Evidence: `source-only` — [room tab](../../ui/src/components/departments/finance/RoomMoneyTab.tsx), its
[tests](../../ui/src/components/departments/finance/RoomMoneyTab.test.tsx) and the server suites of the reads it calls
([budgets](../../server/src/__tests__/business-finance-budgets.test.ts),
[returns](../../server/src/__tests__/business-finance-returns-routes.test.ts)).

Verification: `not-run` — with an authorized agent's key read `GET /budgets` and `GET /returns` of the same month as
the tab; as a member who is not a decider assert 403 on both.

Gaps: none beyond the reviewed reads. Since round 15 (decision 9 of phase 3) the tab's returns table no longer marks a
Paperclip campaign's amount "hazırlık": the amount is the campaign's whole cost to date (no API change).

## `month-close`

Capability ID: `business-finance/month-close`.

Review: `operation-reviewed`.

Ay kapanışı (phase 3): one month's read, its close, its reopen and the dismissal of an invoice reminder. Every
operation is the owner's; an agent never closes, reopens or changes a month, and finance figures stay on the server
(H2).

### `read`

API: `present` — `GET /api/companies/{companyId}/business-finance/month-closes/{month}`.

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`); agents, authorized agents included, get 403
`business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`. An agent reads no close; a
person reads it on the Ay kapanışı page.

Policy: a malformed month answers 400 `invalid_query` before the role check; then company access and `requireOwner`
(works while the module is off). A closed month answers what its close stored; any other month is computed in one
read-only snapshot with `closeBlocker` and `reopenBlocker`. Company-scoped rows only; no activity row; no settle;
`Cache-Control: no-store` and canonical cents.

Evidence: `source-only` — [month close routes](../../server/src/routes/business-finance-month-close.ts),
[month close service](../../server/src/services/business-finance/month-close.ts),
[close rules](../../server/src/services/business-finance/month-close-rules.ts) and the
[month close suite](../../server/src/__tests__/business-finance-month-close.test.ts) (owner-only and company-scoped, a
malformed month or key refused before any read, the checklist from database rows).

Verification: `not-run` — with an authorized agent's key assert 403 `business_finance_agent_forbidden`; as a marketing
decider assert 403 `business_finance_owner_required`; as the owner read last month and compare `checklist` with
Kaynaklar and Kayıtlar.

Gaps: none beyond the owner-only boundary.

### `close`

API: `present` — `POST /api/companies/{companyId}/business-finance/month-closes/{month}/close`.

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`), as `read`. An agent may ask a person in its task to
close a month; it cannot see the checklist.

Policy: the role check before the strict empty body (400 `invalid_body` otherwise, decision 6 of round 15), then,
under the company's month lock taken exclusive, in this order: 422 `month_not_past`, 409 `month_closed`, 409
`previous_month_open`, 409 `month_not_ready` (`details.missing` with ids and keys only), 422 `fx_rate_missing`. It
books one USD close adjustment per line a store report changes (no source, writer `system`), turns every estimated row
of the month final, stores the checklist, the lines and the summary, and writes
`business_finance.month_closed { month, adjustments }` (a count; no amounts or names, H11). After it, every ledger
writer (batches, entries, voids, rates, the area attach, `PATCH /campaigns`) leaves the month untouched and books later
changes in the first open month. Since 2026-12-01 (doc §6.5) AdMob and DigitalOcean sources join the sources check,
the in-app check counts only rows a person typed (AdMob's rows turn final with the close), the invoice a DigitalOcean
source replaces is listed `dismissed: true`, and a late DigitalOcean invoice for a closed month books a prior-period
adjustment; the boundary is unchanged.

Evidence: `source-only` — [month close service](../../server/src/services/business-finance/month-close.ts),
[month lock](../../server/src/services/business-finance/month-locks.ts), the
[month close suite](../../server/src/__tests__/business-finance-month-close.test.ts) (the refusals, `invalid_body`
since round 15, a close with its store report adjustment, a locked closed month, a late store report's adjustment
never counted against the month it is booked in, activity rows without amounts, vendors or names), the
[month lock suite](../../server/src/__tests__/business-finance-month-locks.test.ts) (a close waiting for a writer that
holds the month lock) and the
[closed store report suite](../../server/src/__tests__/business-finance-closed-store-reports.test.ts) (round 15: a
report that arrives after the close books its difference in the first open month), and since 2026-12-01 the
[AdMob and DigitalOcean data suite](../../server/src/__tests__/business-finance-admob-do-data.test.ts) (the sources,
in-app and invoice checks with both sources, a closed month's late invoice).

Verification: `not-run` — with an authorized agent's key assert 403 and the month still open; as the owner close a past
month whose checks pass and see `state: "closed"` with one `business_finance.month_closed` row.

Gaps: none beyond the owner-only boundary.

### `reopen`

API: `present` — `POST /api/companies/{companyId}/business-finance/month-closes/{month}/reopen`.

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`), as `read`.

Policy: the role check, then the strict body `{ reason: 1..500 }` (400 `invalid_body` otherwise); under the month
lock, 409 `next_month_closed` while the next month is closed; a month that is not closed answers 200 and changes
nothing. It
folds the system's prior-period adjustments back into their rows and voids them with a fixed reason, turns the rows
the close made final back to estimated and writes `business_finance.month_reopened { month, foldedAdjustments? }`.

Evidence: `source-only` — [month close service](../../server/src/services/business-finance/month-close.ts), the
[month close suite](../../server/src/__tests__/business-finance-month-close.test.ts) (only the newest closed month
reopens, its rows estimated again, the adjustment recomputed on the next close) and the
[month lock suite](../../server/src/__tests__/business-finance-month-locks.test.ts) (a reopen folding every adjustment
back into its row).

Verification: `not-run` — with an authorized agent's key assert 403; as the owner reopen the newest closed month with a
reason and see the activity row without the reason.

Gaps: none beyond the owner-only boundary.

### `dismiss`

API: `present` — `POST /api/companies/{companyId}/business-finance/month-closes/{month}/reminders/{recurringKey}/dismiss`.

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`), as `read`.

Policy: a malformed month 400 `invalid_query` and a malformed recurring key 404 `not_found`, both before the role
check; then the strict empty body (400 `invalid_body`); under the month lock, 409 `month_closed` for a closed month
and 404 `not_found` for a key the month does not expect; a second dismissal changes nothing. Activity
`business_finance.reminder_dismissed { month, category }`: the key holds the vendor's slug, so only its category is
logged (H11).

Evidence: `source-only` — [month close routes](../../server/src/routes/business-finance-month-close.ts),
[month close service](../../server/src/services/business-finance/month-close.ts) and the
[month close suite](../../server/src/__tests__/business-finance-month-close.test.ts) (the dismissal counted as entered,
activity rows without vendors).

Verification: `not-run` — with an authorized agent's key assert 403; as the owner dismiss a waiting invoice and see
`dismissed: true` on the next read.

Gaps: none beyond the owner-only boundary.

## `cash`

Capability ID: `business-finance/cash`.

Review: `operation-reviewed`.

Nakit (phase 3): the cash view and the bank balance it starts from. Both are the owner's: the balance is a figure only
a person types (H2), and the view is part of the company's money picture that agents never read.

### `read`

API: `present` — `GET /api/companies/{companyId}/business-finance/cash` (`?month=`, `?scenario=approved|proposal`).

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`); agents, authorized agents included, get 403
`business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`.

Policy: company access and `requireOwner` (works while the module is off), then the query (400 `invalid_query`, also a
month more than 12 months after the current one), then 409 `cash_balance_missing` while no balance was typed (with
`details.reason: "balance_after_month"` for a month that ends before the balance's day); those refusals come before
the read settles the company's ended finance cards (system actor `business-finance-decisions`), so the proposal
scenario counts each card as it settled. One read-only snapshot, every query filtered by the company; AI cost from
`cost_events`; no activity row of its own; `Cache-Control: no-store` and canonical cents. Since 2026-12-01 (owner
decision, doc §8.10.6) in-app ad income, AdMob's rows included, is paid on day 21 of the next month by default
(`inAppAdsPayoutMonthsLater` 1, was 2; a stored value is kept).

Evidence: `source-only` — [cash routes](../../server/src/routes/business-finance-cash.ts),
[cash service](../../server/src/services/business-finance/cash.ts), the shared
[cash rules](../../packages/shared/src/business-finance/calc-cash.ts) and the
[cash suite](../../server/src/__tests__/business-finance-cash.test.ts) (the draft's December from database rows, later
months, the refusals before any settle, other people and every agent refused, the company boundary).

Verification: `not-run` — with an authorized agent's key assert 403 `business_finance_agent_forbidden`; as the owner
read `?scenario=approved` and `?scenario=proposal` and compare `monthEndBalanceCents` with the other's
`otherScenarioMonthEndCents`.

Gaps: none beyond the owner-only boundary.

### `balance`

API: `present` — `PUT /api/companies/{companyId}/business-finance/cash/balance`.

Agent access: `restricted` — owner-only (`BOARD_ONLY_OPERATIONS`), as `read`. An agent never types or carries the
balance.

Policy: the role check before the strict body `{ amountCents (signed), day }` (400 `invalid_body` otherwise; a day after
today or more than 400 days back in the finance time zone answers 400 `cash_balance_day_out_of_range` with
`details { field: "day", min, max }`; both codes since round 15, decision 6); it creates the settings row when
missing, answers the settings view and writes `business_finance.cash_balance_set { day }` (entity
`business_finance_settings`, never the amount, H11), nothing when the balance and its day did not change. The payout
days are settings (`PUT /settings { cashSettings }`, under `settings`).

Evidence: `source-only` — [cash routes](../../server/src/routes/business-finance-cash.ts),
[cash service](../../server/src/services/business-finance/cash.ts) and the
[cash suite](../../server/src/__tests__/business-finance-cash.test.ts) (the stored balance with the day-only activity
row, the day range and the strict body with their codes since round 15).

Verification: `not-run` — with an authorized agent's key assert 403 with no balance stored; as the owner save a
balance twice and see one `business_finance.cash_balance_set` row.

Gaps: none beyond the owner-only boundary.

## `long-term`

Capability ID: `business-finance/long-term`.

Review: `baseline`.

API: `present` — `GET /api/companies/{companyId}/business-finance/returns/long-term` (`?month=`, `?projectId=`,
`?areaId=`).

Agent access: `available` — agent REST and native `call_api` for an authorized agent (role `agent_reader`) while the
module is on; no run is needed. The skill reference tells agents to treat every forecast and the 12-month
expectation as estimates and never to copy a figure into a card or a task (H2).

Policy: §5.3 order: company access, `requireBudgetReader` (owner, marketing decider, authorized agent; every other agent
and person 403 `business_finance_forbidden`, a task-scoped or skill-test key and a listed agent's low-trust run
included), the module switch for non-owners (409 `business_finance_disabled`), then Getiri's query schema (400
`invalid_query`); a malformed or unknown company id 404 `not_found`. The read settles nothing and writes no activity
row; rows, products and cohorts are company-scoped; `products[].name` is null for a product a non-owner may not read
(decision 6 of phase 1b). Every number comes from the shared rules on the server; `Cache-Control: no-store` and
canonical cents. The data behind it comes from the pull's long-term cohort reads, whose Adapty request bodies are not
yet verified against the account (doc §13.4); a failed read there never changes a source's status (decision 2 of round
15), and the view's `reads` names each Adapty source's long-term read state (`ok`, `unverified`, `failed` with a
source error code and times; no amount or name).

Evidence: `source-only` — [long-term routes](../../server/src/routes/business-finance-long-term.ts),
[long-term service](../../server/src/services/business-finance/long-term.ts), the shared
[long-term rules](../../packages/shared/src/business-finance/calc-long-term.ts) and the
[long-term route suite](../../server/src/__tests__/business-finance-long-term-routes.test.ts) (each reader of the §5.2
matrix with 403/409/404/400 and no-store, the company boundary with no activity row, private product names hidden;
since round 15 each company's own `reads`); the
[long-term pull suite](../../server/src/__tests__/business-finance-long-term-pull.test.ts) covers the reads behind it
(since round 15 a failed or refused read kept off the source's status).

Verification: `not-run` — read `GET /returns/long-term` with an authorized agent's key and compare each row's 60-day
point with `GET /returns`; with another agent's key assert 403 `business_finance_forbidden`; switch the module off and
assert 409 for the authorized agent and 200 for the owner.

Gaps: none for the enumerated read. A low-trust run is refused by the shared `requireBudgetReader` path, as on Getiri;
since round 15 the [access suite](../../server/src/__tests__/business-finance-access.test.ts) asserts it for this route
too (403 `business_finance_forbidden`).

## `forecast`

Capability ID: `business-finance/forecast`.

Review: `baseline`.

API: `present` — `GET /api/companies/{companyId}/business-finance/returns/forecast` (`?month=`, `?projectId=`; `?areaId=`
is accepted and has no effect) and `GET /api/companies/{companyId}/business-finance/returns/forecast/proposal`
(`?projectId=` required, `?country=`, `?cpiCents=`, `?spendCents=`); each Getiri ad row and
`GET …/returns/campaigns/{campaignId}` carry the same `forecast`.

Agent access: `available` — agent REST and native `call_api` for an authorized agent (role `agent_reader`) while the
module is on; no run is needed. Marketing Manager's weekly review and Apple Ads Manager's weekly analysis read it (role
texts of 2026-12-04); they may quote the scorecard's figures exactly with their day, and every other Finans figure stays
a link (H2).

Policy: §5.3 order, as `GET /returns/long-term`: company access, `requireBudgetReader` (owner, marketing decider,
authorized agent; every other agent and person 403 `business_finance_forbidden`, a task-scoped key included), the module
switch for non-owners (409 `business_finance_disabled`), then the query (400 `invalid_query`); a malformed company id
404. Read-only: it settles nothing and writes no activity row. Every query is company-scoped, so another company's
product id reads nothing; `products[].name` is null for a product a non-owner may not read. Every number comes from the
shared rules (`calc-forecast.ts`) on the server; `Cache-Control: no-store` and canonical cents. The pull keeps one
forecast snapshot per campaign a week (`business_forecast_snapshots`, company-scoped).

Evidence: `source-only` — [forecast routes](../../server/src/routes/business-finance-forecast.ts),
[forecast service](../../server/src/services/business-finance/forecast.ts),
[proposal](../../server/src/services/business-finance/forecast-proposal.ts), the shared
[forecast rules](../../packages/shared/src/business-finance/calc-forecast.ts), the
[forecast route suite](../../server/src/__tests__/business-finance-forecast-routes.test.ts) (each reader with
403/409/404/400 and no-store, the company boundary with no activity row, private product names hidden) and the
[forecast suite](../../server/src/__tests__/business-finance-forecast.test.ts).

Verification: `not-run` — read `GET /returns/forecast` with an authorized agent's key and compare a campaign's
`forecast` with the page's scorecard; with another agent's key assert 403.

Gaps: a campaign's own plan mix is not known (its model's mix is used, doc §4.12 K1); keyword spend and CPI wait for the
device kit's keyword rows.

## `attribution`

Capability ID: `business-finance/attribution`.

Review: `baseline`.

API: `present` — `GET /api/companies/{companyId}/business-finance/attribution` (`?month=`; any other parameter is 400
`invalid_query`).

Agent access: `available` — agent REST and native `call_api` for an authorized agent (role `agent_reader`) while the
module is on; no run is needed. This read is the only way an agent sees AppsFlyer figures: no agent ever gets the
AppsFlyer token (only the owner types it on Kaynaklar, `key-entry`). The skill reference tells agents these counts are
not money, never to add them to Apple's or Adapty's figures and never to copy a figure into a card or a task (H2).

Policy: §5.3 order, as `GET /returns`: company access, `requireBudgetReader` (owner, marketing decider, authorized agent;
every other agent and person 403 `business_finance_forbidden`, a task-scoped or skill-test key and a listed agent's
low-trust run included), the module switch for non-owners (409 `business_finance_disabled`), then the query (400
`invalid_query`); a malformed or unknown company id 404 `not_found`. One read-only snapshot over company-scoped rows
(`business_attribution_days` of the company's live AppsFlyer sources), no activity row, `Cache-Control: no-store` and
canonical cents; `products[].projectName` is null for a product a non-owner may not read (decision 6 of phase 1b).
The figures are AppsFlyer's (UTC days; cost in the app's currency, in USD only at the owner's typed rates, else
`unconverted`); they never enter the ledger, the P&L, Bütçe or Getiri.

Evidence: `source-only` — [attribution route](../../server/src/routes/business-finance-attribution.ts),
[attribution read](../../server/src/services/business-finance/attribution.ts), the
[AppsFlyer data suite](../../server/src/__tests__/business-finance-appsflyer-data.test.ts) (the figures per product and
channel, the top campaigns, an unconverted cost, no ledger row) and the
[app wiring suite](../../server/src/__tests__/business-finance-app-wiring.test.ts) (owner, marketing decider and
authorized agent 200; non-member, member and another agent 403; no-store and the money normalizer).

Verification: `not-run` — read `GET /attribution` with an authorized agent's key (200) and with another agent's key
(403 `business_finance_forbidden`); switch the module off and assert 409 for the authorized agent and 200 for the owner.

Gaps: none for the enumerated read. The figures depend on the AppsFlyer report's column names, which are unverified
until the first real "Dene" (doc §8.9.1).

## `campaign-panel`

Capability ID: `business-finance/campaign-panel`.

Review: `operation-reviewed`.

The campaign sheet of Getiri (2026-12-03): the detail with its window and days, the keywords, and the campaign chat.
Plan: `doc/plans/2026-12-03-finans-kampanya-paneli.md` (main checkout); design: doc/business-finance.md §6.4.9 and §9.6.1.

### `keywords`

API: `present` — `GET /api/companies/{companyId}/business-finance/returns/campaigns/{campaignId}/keywords`
(`?from=&to=`), and the detail's `?from=&to=` with `campaign`, `window` and `daily`.

Agent access: `available` — agent REST and native `call_api` for an authorized agent or the campaign agent in effect,
also through the callback bridge (its Fork block lists the keywords route).

Policy: the detail's readers, switch and 404 rules; `from` and `to` together, at most 366 days (400 `invalid_query`).
Keyword amounts are in the report's currency; nothing is written.

Evidence: `source-only` — [returns routes](../../server/src/routes/business-finance-returns.ts),
[panel reads](../../server/src/services/business-finance/campaign-panel.ts) and the
[returns suite](../../server/src/__tests__/business-finance-returns-routes.test.ts) (window, days, keywords).

Verification: `not-run` — with an authorized agent's key read a campaign's keywords; another company's campaign answers 404.

Gaps: keywords arrive only from a device kit that sends `keywordRows` (growth-pull 1.3.0, not built yet).

### `chat`

API: `present` — `GET|POST /api/companies/{companyId}/business-finance/campaigns/{campaignId}/chat`; messages through
`POST /api/issues/{issueId}/comments`.

Agent access: `restricted` — people only (agents 403 `business_finance_agent_forbidden`); the campaign agent answers
the conversation in its chat turns, whose task text starts with the campaign's context.

Policy: owners and marketing deciders; one conversation per person and campaign (`conversation_topic`
`business_campaign:<id>`), beside the general chat; `blocked` names why the agent cannot answer (`no_agent`,
`chat_disabled`, `agent_paused`, `agent_not_ready`). Opening logs `issue.conversation_opened`.

Evidence: `source-only` — [chat route](../../server/src/routes/business-finance-campaign-chat.ts),
[chat service](../../server/src/services/business-finance/campaign-chat.ts) and the
[campaign chat suite](../../server/src/__tests__/business-finance-campaign-chat.test.ts).

Verification: `not-run` — open a campaign's panel as an owner, send a message, and see the campaign agent's answer.

Gaps: none recorded.
