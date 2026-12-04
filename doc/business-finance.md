# Finance: budgets, returns and company P&L (fork)

This document is the technical design of the fork's **Finans** module and the single source of truth
the implementing sessions build from. It is written phase by phase: **1a** sources and connections,
**1b** ledger, budget and company P&L, **2** returns and numeric decisions, **3** month close, cash view
and beyond 60 days.

- Owner-approved plan (Turkish): `doc/plans/2026-11-28-finans-butce-getiri-kar-zarar.md` (kept out of the
  repository on purpose; the owner's copy lives in the main checkout). Binding build decisions were taken on
  2026-11-28 by the orchestrator; where this document and the plan differ, this document follows those
  decisions. Plan §11 defaults are never changed here; places where a default is silent are listed in
  [§13.3](#133-choices-the-owner-did-not-confirm).
- Screen drafts: the canvas page `finans` (21 drawings, version 25). Their numbers are samples; the
  [sample month](#125-test-plan) turns them into test fixtures.
- Status: phases 1a, 1b, 2 and 3 are built and verified (2026-11-30, branch `feat/departments-roadmap`; nothing
  committed or deployed). Phase 1a: round 1 built
  the schema, the migration (now `0389_low_triton.sql`, §2.1), the shared module (with the pure rules of §4), the server core (access, settings, sources and their cards), the pull path
  (scheduler, batch writer, Adapty provider) and the Kaynaklar screens; round 2 built key entry with the re-read action, device setup, the device router,
  the Adapty provider on the Phase 0 facts and the two flow screens; round 3 mounted the routers, registered them in
  OpenAPI, added the log redaction and the secret-catalog filter, moved the device re-read cursor into the batch writer,
  split the shared module and the Adapty provider into smaller files (§1.4) and reconciled this document with the code;
  round 4 (2026-11-29) built the server decisions on the kit's proposals (a connected source checked again, a failed
  read kept as a warning, `device_provider_key_in_use`, a rotated key taking over its setup, `keyState`; §9), the tested
  key version (`last_test_secret_version`, §2.3.8), the device re-read cursor's 88-day clamp and its safety in any chunk
  order (§6.6.8), the split of the batch writer (`ingest-plan.ts`, §6.6) and the matching screens (re-check on the
  source card and in the setup footer, §11.1), and reworded the fork OpenAPI texts that failed the runner API search
  test (§12.2); round 5 (2026-11-29) fixed the findings of the phase-1a review and built its decisions D1–D8: device
  task texts carry only the source key and the setup id (§7.4.2), stored source names are cleaned (§6.2.4), the device
  check and status work while Finance is off (§9.4), the setup screen and "Tekrar kontrol et" find the setup that holds
  the working key (§6.2.6), every refused report caller gets one answer (§7.4.3), an activated setup never expires
  (§7.4.5), one lock order for the device channel (§9.7), the server pull reads an outage longer than 92 days (§8.4), a
  device batch may carry 28,000 rows (§6.6.9), a device batch that skips owed days opens the re-read and any accepted
  one clears a read warning (§6.6.8), activation refuses a key that is no longer active (§6.2.5), a stopped device
  source shows Hata (§7.2), and the matching screens (§11.1); round 6 (2026-11-29) built the ten decisions taken on
  round 5's open items: a device key rotates while Finance is off (§9.7), a card offers no "Tekrar kontrol et" during
  a re-setup (§11.1), cancel refuses an activated setup (§7.5), a device batch may name 5,000 campaigns and every count
  over a cap is a coded 422 (§6.6.9), the batch writer keeps the device lock order (§9.7), a gap's unread days are not
  counted as covered while it is re-read (§7.2), activation checks the key's bindings (§6.2.5), a name that cleans to
  empty answers 422 `source_name_invalid` (§6.2.4), the three view fields of round 5 are required (§6.2.4, §6.2.6) and
  the "Finans bu şirkette kapalı" notice is on both setup pages too (§11.1). Phase 1b: round 7 (2026-11-29) built the
  marketing areas (§6.3.1), the ledger and exchange rates (§6.3.2, §6.3.3), budgets (§6.3.5), the three decision cards
  with their answer hook and settle-on-read (§10), the company and all-companies summaries (§6.3.4, §6.3.7) and the
  screens Genel bakış with the phone summary, Tüm şirketler, Bütçe with its request dialog and the Decision Center
  money block, Kayıtlar with the entry dialog and the rate editor, Ayarlar and Kurulum (§11.1), each in its own files
  (§1.4); round 8 (2026-11-29) integrates them: the routers are mounted and registered in OpenAPI (§12.2) and the
  eleven orchestrator decisions on round 7's open items are built (§13.3 items 35–45); round 9 (2026-11-29) fixes the
  findings of the phase-1b review and builds its decisions A–C (§13.3 items 46–48): an open card's host task can be
  neither deleted nor closed by a non-owner, and a budget left `requested` without a card goes back to a draft on the
  next read (A, §10.1, §10.6); ad spend that arrived before its area joins the area, and Bütçe counts the unassigned
  spend of an area's unique channel and product (B, §6.3.1, §6.3.5); the all-companies cap of 50 comes after the owner
  checks (C, §6.3.7). Phase 2: round 10 (2026-11-29) built, in eight parallel parts, the Adapty cohort and funnel reads
  inside the pull's claims (§8.8.2), the returns API (§6.4), campaign mapping (§6.4), the stop cards with their answer
  and the expected-against-actual history of budget requests (§10.4, §4.8), the Paperclip campaign money tab's API
  (§4.9, §6.4), and the screens Getiri, the campaign and the marketing room's "Para" tabs, Bütçe's history, the stop
  card's money block, the phone and Ayarlar parts (§11.1), plus the phase-1b follow-ups (the tree-control cancel guard,
  money at the response edge, no "İki ürün" on ad channels; §10.1, §3.1, §6.3.1); round 11 (2026-11-29) integrates them
  and builds the eight orchestrator decisions on round 10's open items (§13.3 items 49–56): the screen revenue pull
  (§8.8.2), re-linking rows to their campaign (§6.6.6), the stop card's deciders and its 30-day spend clause (§10.4),
  the Decision Center's owner group (§10.7), and the canonical money form (§3.1); round 12 (2026-11-29) fills the five
  gaps round 11 left: a Paperclip campaign's own budget, set by the owner or requested by card (§6.3.5, §6.4, §10.2),
  Getiri's verdicts on Bütçe's campaign children (§6.3.5), the `stop_card` attention items (§4.1.4), the all-companies
  return fields on the screen (§6.3.7, §11.1) and the campaign "Para" tab switched on (§2.4.6); round 13 (2026-11-29)
  fixes the 22 findings of the phase-2 review and builds its decisions A–F (§13.3 items 57–62): source names follow the
  product read rule (A, §5.2), the deciders of a card on a private product get read access to its task (B, §10.1), a
  Getiri row carries the end of a "Devam et" wait (C, §10.4), an owner's re-pull and a corrected screen filter re-read
  returns data (D, §8.8.2), a campaign target is kept before the campaign has a budget (E, §2.3.3), and an attribution
  key the pull cannot read is refused (F, §6.4). Phase 3: round 14 (2026-11-29) built, in six parallel parts, the month
  close with the company's month lock and the closed-month rules of the batch writer and the rate recompute (§6.5,
  §6.6.6, §3.5), the cash view (§6.5), the Adapty cohort reads beyond 60 days inside the pull's claims and their view
  (§6.5, §8.8.2), and the screens Ay kapanışı, Nakit and 60 günden sonrası (§11.1), and switched the phase-3 flags on
  (§2.4.6); it also fixed the `PATCH /areas` lock order (§6.3.1). Round 15 (2026-11-29 and 30) integrates them (the
  mounts, the OpenAPI entries, §12.2; a 500 in the month close's ledger read, §12.5) and builds the nine orchestrator
  decisions on round 14's open items (§13.3 items 63–71): the phase-3 flags stay on (1), a failed or unknown long-term
  Adapty read never touches the source's status and shows only on the long-term page (2, §8.8.2, §11.1),
  `PATCH /campaigns` takes the month lock (3, §6.4), a store report for a closed month books its difference in the first
  open month (4, §6.6.6), `PUT /settings` merges a partial `cashSettings` (5, §6.2.2), every refusal of the cash and
  month-close routes carries a code (6, §6.1), the phase-3 view fields are required (7, §6.5), and Getiri's top spend
  tile and the room table's "hazırlık" mark are corrected (8 and 9, §11.1). AppsFlyer (2026-11-30, branch
  `feat/roadmap-products-room-info`, nothing committed): a server-pull source of attribution counts per app, with a typed
  app id, one Finance token both apps may share, "Dene" as the first real contact, no ledger row (the "carries money"
  filter keeps it out of the month close and Getiri's sources), the read `GET /attribution`, the finance-area screens and
  the reusable `AttributionTable`, and migration 0390 (§8.9). AdMob and DigitalOcean (2026-12-01, branch
  `feat/finance-admob-do`: the server and shared code `f82f2547c2`, the screens `474c8a11c8`, the review fixes
  `f0cff5d47d` with their OpenAPI texts `7ab3f6123e`; not deployed): two more server-pull money sources, AdMob's in-app
  ad income per app (a typed AdMob app id, Finance's own Google sign-in "Google'a bağlan", one `in_app_ads` row per Los
  Angeles day, §8.10) and DigitalOcean's server cost split by DigitalOcean project (the company's project names, a
  `billing:read` token with an expiry, one `servers` row per UTC month, §8.11), one record per money (the pull reads
  nothing before a source's history start, a manual entry or replacement a source covers is refused, activation lists
  the manual rows it would duplicate, the replaced invoice stops reminding), in-app ad income paid one month later by
  default (owner decision), migration 0391 and the finance-area screens (§11.1). Notes marked "decided in the build" record
  where the built code differs from the first design.
  [§13](#13-open-items) names the documents that now override older text.
- Related fork docs: [Rooms and the Decision Center](departments.md) (cards, routing, Kararlarım),
  [Secrets](../maps/feature-map/secrets.md), `doc/idle-sleep-safety.md`.

Conventions in this document:

- "Owner" means an active company membership with role `owner` or `admin`, or the implicit local board
  (`local_trusted`). Owner decision 2026-12-03 ("Ayarlara adminler erişemiyor … Bu doğru değil"): a company admin
  manages Finance as an owner does. An instance admin who is no owner or admin member of the company is not one.
- Code facts were checked read-only in this worktree (branch `feat/departments-roadmap`, HEAD `2edf1257c7`
  plus the uncommitted Kararlarım and Finance work). File and line references are to that tree.
- TypeScript shapes are given in zod-like notation. `Cents` is a canonical money string (see §3),
  `Day` is `"YYYY-MM-DD"`, `Month` is `"YYYY-MM"`, `Uuid` is a lowercase UUID string.
- Sample amounts are written the way the Turkish screens print them: `26.110 $` is twenty-six thousand one
  hundred and ten dollars, `1,29 $` is one dollar twenty-nine, `%43` is forty-three percent.

---

## 1. Purpose, scope and hard rules

### 1.1 What the module does

Finans shows every Paperclip company as a business with its own profit and loss. It has four layers:

1. **Budget** (`Bütçe`): how much each marketing area may spend per month, how much it spent, where it lands
   at month end, and the cards that approve changes.
2. **Ledger** (`Kayıtlar`): every day's money in and out, with its source. Rows are never deleted.
3. **Returns** (`Getiri`, phase 2): whether each ad campaign and Paperclip campaign earns back what it spent at
   7, 14, 21, 30, 45 and 60 days, with a verdict.
4. **Company P&L** (`Genel bakış`): income, costs and profit per month and per product, and an owner-only
   summary across every company the person owns.

Numbers arrive through fixed code, never through an agent: Paperclip pulls Adapty itself (server pull), each
app's own Mac pushes Apple Ads figures (device push), the owner types invoices (manual), and AI cost is read
from Paperclip's own `cost_events` (internal).

### 1.2 What it is not

- Not an official accounting book or tax return: it is a management P&L. Profit is labelled "before the
  company's own tax".
- It never writes to an ad panel and never stops spending. Caps are set in the ad panel; Paperclip warns.
- It holds no per-person data: only aggregates (per day, campaign, country, product).
- It does not set up other companies. The module works in every company, and each company is switched on
  by its owner.
- It does not replace upstream "Costs" (`/costs`, `budget_policies`, `finance_events`): those stay untouched.

### 1.3 Hard rules

Every rule below is enforced in code and covered by a test (§12.5).

| # | Rule | Enforcement |
|---|---|---|
| H1 | **The server never calls Apple.** Apple Ads figures come only from the app's own Mac through the device channel. | No Apple host appears in server code. `BUSINESS_SOURCE_SERVICES.apple_ads.mode` is `device_push`; the pull scheduler only claims `server_pull` sources, and the provider registry has no Apple module. |
| H2 | **No model writes or carries numbers.** Measured figures (ledger, measures, cohorts, card evidence) are produced by fixed code from provider data, manual entry by a person, or Paperclip's own records. Agents pass ids, never figures. | Agent-callable writes take ids only (overrun, stop, connection cards compute every number on the server). Agents may only save **drafts** of budget requests (a proposal, labelled "Ajan taslağı"); a person turns a draft into a card. Free text written by an agent (`reason` on drafts and connection requests; a person's own note on a connection request, since 2026-11-30, is a person's words and is not checked, like a budget request's reason) is refused when it contains a number character of any script (Unicode `\p{N}`: digits, fractions, numerals; 422 `reason_has_numbers`), decided by one shared helper, `businessTextHasNumbers` in `packages/shared/src/business-finance/format.ts`, for an agent's budget draft, budget request and connection request alike (round 8, decision 3; §6.3.5, §6.3.6). |
| H3 | **Secrets are never shown.** No response, activity row, log line, run log or command line carries a key value or a private key. | Values enter only `POST /sources/:id/connect` (secret-sensitive route) and, since 2026-12-01, AdMob's Google sign-in (`POST /sources/:id/oauth/google/start` takes the owner's client secret, held in process memory for at most 10 minutes; the callback saves the credentials through the same `connectBusinessSource`; both secret-sensitive, §8.10.2, §12.3), are stored as company secrets, and are read only through the source's system binding: by the pull, and by the owner's "Dene" test read (as built in round 1, 2026-11-28); the vault records every read. The device channel stores only public keys. §12.3 lists the redaction additions. |
| H4 | **Marketing budgets never stop anything.** | Finance budgets are rows in `business_budgets`; no code path pauses agents, runs or ad campaigns. Upstream `budget_policies` and its hard stop are not read or written. |
| H5 | **Company boundary.** Every module table carries `company_id`; every query filters by it; a path company that differs from a row's company answers 404. | Shared helpers (§5.3) and per-query `eq(table.companyId, companyId)`. Device routes take the company from the key row and refuse a different path company (403). |
| H6 | **The all-companies summary is a per-person read.** `GET /api/me/business-finance/summary` lists only companies where the caller is an active owner, reads each with that company's own checks, and writes nothing. | One service call per company with the owner check of that company (§6.3.7). AGENTS.md §5.1 gets an explicit exception paragraph (§12.4). |
| H7 | **"Kesin" only after an invoice or a store report.** Automatic daily rows (Adapty, Apple Ads) stay `estimated` until the month is closed (phase 3). | `certainty` is set to `final` only by a manual entry the owner marks final, or by the month close. As built (2026-11-29): `final` is accepted only on rows a person types (manual entries and replacements); the owner's mark is the statement that the invoice is in hand, so no attachment is required; source rows stay `estimated` and no route turns a stored row `final` (§6.3.2). As built in phase 3 (round 14): the month close turns every non-voided estimated row of its month `final`, and a reopen turns back the source rows, the system adjustments and the rows a person typed that the close had made final (their ids are kept in `business_month_closes.checklist.finalizedEntryIds` and never sent; §6.5). |
| H8 | **AI and agent cost is read, not copied.** | The P&L line "Yapay zekâ ve ajanlar" sums `cost_events.cost_cents` inside the month window of the finance time zone (§4.1). No ledger row is written for it. |
| H9 | **Collectors are read-only.** Device kits hold read-only provider roles; the scope proof refuses wider access. | Device check rule (§9.5). |
| H10 | **Answers are final.** No "Geri al" on card answers, no counter-amount answer ("Başka tutar yaz"); a decider who wants another amount rejects and a new request is opened. Default card deadlines apply. | Cards are plain routed `request_confirmation` interactions (§10). |
| H11 | **Finance numbers never leave the instance.** No Telemetry event is emitted from finance code (AGENTS.md §5.7), and activity rows carry no amounts or campaign names (company activity is readable by agents). | Code review rule plus an activity-details test (§12.5). |

### 1.4 Where the code goes

| Layer | Files (new unless marked) |
|---|---|
| Schema | `packages/db/src/schema/business_finance.ts` (all 13 tables; split into `business_finance_ledger.ts` and `business_finance_sources.ts` if it passes ~1,000 lines), exported from `packages/db/src/schema/index.ts` under a `// Fork (finance): …` block after the departments block (built at `index.ts:301-316`). AppsFlyer (2026-11-30, §8.9.5): `business_finance_attribution.ts` (`business_attribution_days`), exported right after that block; `business_finance.ts` gains `business_data_sources.provider_app_id` (two multi-line index definitions were put on one line to keep the file under 1,000 lines). AdMob and DigitalOcean (2026-12-01, §2.3.8): `business_finance.ts` gains `business_data_sources.provider_project_names` and `replaces_recurring_key` with their checks and the partial unique index `business_data_sources_company_digitalocean_uq`, and stays at 996 lines because several multi-line check and index definitions were put on one line. |
| Migration | `packages/db/src/migrations/0389_low_triton.sql` with `meta/0389_snapshot.json` (generated again on 2026-11-29 when `business_data_sources.last_test_secret_version` was added; final for phase 1a, while the number stays provisional until merge, §2.1). AppsFlyer (2026-11-30): `0390_fluffy_mac_gargan.sql` with `meta/0390_snapshot.json`, strictly additive (§8.9.5). AdMob and DigitalOcean (2026-12-01): `0391_bitter_hex.sql` with `meta/0391_snapshot.json` (0386's snapshot pruned), additive (§2.1). |
| Shared | `packages/shared/src/business-finance/`, re-exported by the barrel `packages/shared/src/business-finance.ts`, which `packages/shared/src/index.ts` exports in one `// Fork (finance):` line after the other fork exports, so importers use `@paperclipai/shared`. Files: `constants.ts` (§2.4), `errors.ts` (the §6.1 codes and their statuses), `device.ts` (device key and setup states, codes, headers, the canonical string and the kit command; §2.4.4, §9), `money.ts` (§3.2), `time.ts` (§3.4), `settings.ts` (settings defaults and the verdict rule), `format.ts` (§3.3, slugs, recurring keys and, since round 8, `businessTextHasNumbers`, the one H2 number rule), `areas.ts` (phase 1b: the area name cleaner, the default and free area keys and the `app_company` template items, `businessAreaTemplateItems`, so Kurulum previews the template with the server's rule; §6.3.1), `adapty.ts` (the Adapty field mapping, §8.8.3), `schemas.ts` (the zod schemas of §6), `calc-pnl.ts`, `calc-subscribers.ts`, `calc-budget.ts`, `calc-returns.ts` and, since phase 1b, `calc-attention.ts` (`attentionItems` with `BusinessAttentionItem`, §4.1.4) (the §4 rules), `types.ts` (§6.2, §6.6) and `types-views.ts` (§6.3–§6.5); `internal/` holds helpers the files share and is not re-exported. The barrel exports them in that order (constants, errors, device, money, time, settings, format, areas, adapty, schemas, the calculations, then the types), so imports run one way. The tests sit next to the files and import the barrel; `test-fixtures.ts` holds the sample month (§12.5). Decided in the build, 2026-11-28: the §4 rules live here rather than in server files, and round 3 split the single file (past 3,600 lines) by concern without changing an export. Phase 2 (round 10) adds, without a new file: `totalMethodVerdict` (§4.6) and `businessBasisIncomeCategories` (§4.9) in `calc-returns.ts`, `campaignMoney`'s optional `adCents` (§4.9), `businessAreaNeedsProduct` in `areas.ts` (§6.3.1), `area_product_required` in `errors.ts`, the `unmapped_spend` input of `attentionItems` (§4.1.4), `areaId` in `businessReturnsQuerySchema` and the screen refinement of `businessCampaignMoneySettingsSchema` (§6.4), and the phase-2 fields of `types-views.ts` (§6.3.5, §6.3.6, §6.4); its tests are `calc-returns-total-method.test.ts` and `campaign-money.test.ts` (new) next to the changed `areas.test.ts` and `calc-attention.test.ts` (§12.5). `BUSINESS_FINANCE_FEATURES` turns `returns` and `campaignMoney` on (§2.4.6). Round 12 adds the `stopCards` input of `attentionItems` (`BusinessAttentionStopInput`, §4.1.4), `BusinessCampaignBudgetEvidence` with the money block's `budgetRequest.campaign` (§2.3.3, §6.3.6) and the campaign rules of `businessBudgetRequestSchema` (no month, no ad campaigns, §6.3.5); round 13 adds `attribution_key_invalid` to `errors.ts` (§6.1), the optional `decision.reopenAfter` and `draft` fields of `types-views.ts` (§6.4), the month in a `stop_card` link (§4.1.4) and the data days of `campaignBaselinePerDay` (§4.9). Phase 3 (round 14) adds `calc-cash.ts` (the cash rules with their constants and types: payout days, the month's figures, the marketing plan of a scenario, the day-by-day projection and the payout table, `computeBusinessCashView`; §6.5) and `calc-long-term.ts` (the long-term multipliers, forecasts, measured curve and expected verdict, `longTermCampaignOutlook`; §6.5), each with its test, exported by the barrel with `calc-long-term.ts` after `calc-returns.ts` and `calc-cash.ts` after `calc-attention.ts`; the new cash constants live in `calc-cash.ts` rather than `constants.ts` (which keeps the phase-1a `BUSINESS_CASH_SCENARIOS` and `BUSINESS_LONG_TERM_AGES`). `types-views.ts` gains `BusinessMonthCloseSummary`, `BusinessMonthClose.closeBlocker` and `reopenBlocker`, the added fields of `BusinessCashView` and `BusinessLongTermView` (§6.5) and `BusinessFxRatesSetResult.adjustedEntries` (§3.5), and `constants.ts` switches the phase-3 flags on (§2.4.6). Round 15 adds the phase-3 refusal codes to `errors.ts` (decision 6, §6.1), `BUSINESS_LONG_TERM_READ_STATES` in `calc-long-term.ts` with `BusinessLongTermView.reads` (decision 2, §6.5), and makes the phase-3 view fields the server always sends required (decision 7, §6.5); `BusinessFxRatesSetResult.adjustedEntries` stays optional, because it is sent only when above 0. AppsFlyer (2026-11-30, §8.9) adds `appsflyer.ts` (the app id pattern, `businessSourceNeedsAppId`, the UTC report zone, the one-test-a-minute limit, the attribution channels and the top-campaign count; exported after `adapty.ts`), the `appsflyer` service, its provision (`attribution: true`), `app_not_found` and `businessSourceCarriesMoney` in `constants.ts`, `source_app_taken` in `errors.ts`, `appId` in `businessSourceCreateSchema` and `businessAttributionQuerySchema` in `schemas.ts`, `NormalizedBusinessBatch.attribution`, `BusinessIngestResult.attribution`, `BusinessSourceView.providerApp` and the AppsFlyer variants of `BusinessSourceTestResult` in `types.ts`, and `BusinessAttributionView` in `types-views.ts`. AdMob and DigitalOcean (2026-12-01, §8.10, §8.11) add `admob.ts` (the app id pattern `BUSINESS_ADMOB_APP_ID_PATTERN` with `isAdmobAppId` and `admobPublisherId`, the Los Angeles report zone, the scope `admob.report`, the Google client id pattern, the 10-minute sign-in and its results `BUSINESS_GOOGLE_OAUTH_RESULTS`) and `digitalocean.ts` (the project-name cleaner `cleanDigitaloceanProjectNames` with its limits, `businessSourceNeedsProjectNames`, the UTC report zone, the default replaced key `servers:digitalocean` and `isBusinessServersRecurringKey`), both exported after `appsflyer.ts`; in `constants.ts` the two services, their provisions, `project_not_found`, `BUSINESS_SOURCE_REPORT_TIME_ZONES` with `businessSourceReportTimeZone`, and `businessSourceFeedsReturns`; in `appsflyer.ts` `admob` in `BUSINESS_APP_ID_SOURCE_SERVICES`, `isBusinessSourceAppId` and `businessSourceNeedsOwnerInput`; `oauth_public_url_missing`, `source_covers_entry` and `manual_overlap` in `errors.ts`; in `schemas.ts` the optional `projectId` (DigitalOcean only), the per-service `appId`, `projectNames` and `replacesRecurringKey` of `businessSourceCreateSchema` and `businessSourceUpdateSchema`, and `businessGoogleOauthStartSchema`; in `types.ts` `BusinessSourceView.digitalocean`, `providerApp` for AdMob, `BusinessAdmobTestPass`, `BusinessDigitaloceanTestPass`, the parts `token`, `account`, `invoices`, `items` and `projects` of `BusinessProviderShapeSeen`, `BusinessGoogleOauthInfo`, `BusinessGoogleOauthStartResult` and `BusinessManualOverlapDetails`; and the `inAppAdsPayoutMonthsLater` default 1 in `settings.ts` (owner decision, §8.10.6). Their test is `admob-digitalocean.test.ts` (§12.5). |
| Server routes | `server/src/routes/business-finance.ts` (module, settings and source routes of §6.2.1–§6.2.4), `server/src/routes/business-finance-key-entry.ts` (key entry, §6.2.5) and `server/src/routes/business-finance-device-setup.ts` (device setup, §6.2.6), mounted in `server/src/app.ts` right after `myDecisionRoutes` as `api.use(businessFinanceRoutes(db, { pluginWorkerManager: workerManager }))`, `api.use(businessFinanceKeyEntryRoutes(db))` and `api.use(businessFinanceDeviceSetupRoutes(db, { pluginWorkerManager: workerManager, authPublicBaseUrl: opts.authPublicBaseUrl }))` (one file per flow, decided in the build, 2026-11-28); `server/src/routes/business-finance-device.ts` (the signed device routes, §6.2.7), mounted with `app.use("/api", businessFinanceDeviceRoutes(db))` right after `voiceWebhookRoutes` and before `actorMiddleware`. Phase 1b (round 7, one router file per agent, mounted in round 8 after the phase-1a company routers): `business-finance-areas.ts` (`businessFinanceAreaRoutes(db)`, §6.3.1), `business-finance-ledger.ts` (`businessFinanceLedgerRoutes(db)`: entries and exchange rates, §6.3.2, §6.3.3), `business-finance-budgets.ts` (`businessFinanceBudgetRoutes(db)`, §6.3.5), `business-finance-cards.ts` (`businessFinanceCardRoutes(db)`: budget requests, overrun cards, connection requests and the money block, §6.3.5, §6.3.6) and `business-finance-summary.ts` (`businessFinanceSummaryRoutes(db)`: the company summary and `GET /me/business-finance/summary`, §6.3.4, §6.3.7). Each sets `Cache-Control: no-store` on its own paths. Phase 2 (round 10, one router file per part, mounted in round 11 after the phase-1b routers, §12.2): `business-finance-returns.ts` (`businessFinanceReturnRoutes(db)`: `GET /returns` and `GET /returns/campaigns/:campaignId`), `business-finance-campaigns.ts` (`businessFinanceCampaignRoutes(db)`: `GET /campaigns`, `PATCH /campaigns/:campaignId`), `business-finance-stops.ts` (`businessFinanceStopRoutes(db)`: `POST /campaign-stops`) and `business-finance-campaign-money.ts` (`businessFinanceCampaignMoneyRoutes(db)`: `GET /roadmap-items/:roadmapItemId/money`, `PUT …/money-settings`), each with an optional `{ now }` for tests (§6.4), mounted with `api.use(…)` right after `businessFinanceSummaryRoutes`. The money normalizer of §3.1 is installed on both finance roots in `business-finance.ts`, which `app.ts` mounts before every other company finance router, and on each company finance router's own paths (round 11). Round 12 adds `PUT /budgets/campaigns/:roadmapItemId` to `business-finance-budgets.ts` and sends a campaign's `POST /budget-requests` to its own opener in `business-finance-cards.ts` (§6.3.5, §6.4); round 13 makes that file's three card openers settle first (§10.6) and passes the caller to Getiri's view in `business-finance-returns.ts` (decision A). Phase 3 (round 14, one router file per part, mounted in round 15 after the phase-2 routers, §12.2): `business-finance-month-close.ts` (`businessFinanceMonthCloseRoutes(db, { now? })`: `GET /month-closes/:month` and its close, reopen and dismiss posts), `business-finance-cash.ts` (`businessFinanceCashRoutes(db, { now? })`: `GET /cash`, `PUT /cash/balance`) and `business-finance-long-term.ts` (`businessFinanceLongTermRoutes(db, { now? })`: `GET /returns/long-term`, whose path the returns router's `/returns` routes do not match), each setting `Cache-Control: no-store` and the money normalizer on its own paths (§6.5). AppsFlyer (2026-11-30): `business-finance-attribution.ts` (`businessFinanceAttributionRoutes(db, { now? })`: `GET /attribution`, §8.9.7), mounted with `api.use(…)` right after the long-term router. AdMob (2026-12-01, §8.10.2): `business-finance-oauth.ts` (`businessFinanceOauthRoutes(db, { authPublicBaseUrl })`: `GET /sources/:sourceId/oauth/google`, `POST /sources/:sourceId/oauth/google/start` and Google's callback `GET /api/business-finance/oauth/google/callback`, outside the company root), mounted with `api.use(…)` right after the key-entry router, after `actorMiddleware`; it sets `Cache-Control: no-store` on its paths (the callback also `Referrer-Policy: no-referrer`) and installs no money normalizer, since no money field passes it. |
| Server services | `server/src/services/business-finance/`, built in phase 1a: `access.ts` (§5), `settings.ts` (§6.2.2, §6.2.3), `sources.ts` (sources and their computed statuses, §6.2.4, §7.2), `source-views.ts` (the `BusinessSourceView` cards, §6.2.4), `source-actions.ts` (the owner's actions on a source, §6.2.5), `source-credentials.ts` (the vault side and the pull's key read, §7.3; since round 6 also the binding rule that activation and the pull share, `businessSourceBindingProblem` and `designatedSecretBindingProblem`, §6.2.5), `ingest.ts` (the batch writer, §6.6) with `ingest-plan.ts` (its validation and plan, §6.6.3–§6.6.5, §6.6.9), `fx.ts` (§3.5), `device-setup.ts` (the setup lifecycle, §7.4), `device-report.ts` (the kit's report, §7.4.3, §9.3), `device-setup-view.ts` (setup views and candidates, and since round 5 the screen's choice of setup, `displayedDeviceSetup` with `latestDeviceSetup`, §6.2.6), `device-auth.ts` (§9.4), `device-channel.ts` (§9.5–§9.8), `device-history.ts` (round 5: the one copy of the device's 88-day floor, its report zone and its yesterday, which `device-channel.ts` and `ingest.ts` both import; §6.6.8, §9.8), `pull-schedule.ts`, `pull-work.ts`, `pull-service.ts`, `pull-notifications.ts` (§8), and `providers/adapty.ts` (the Adapty protocol, §8.8) with `providers/adapty-http.ts` (request spacing, the POST with its timeouts and retry, the bounded body read, error classification; §8.8.4–§8.8.6) and `providers/adapty-tax.ts` (the store tax and commission arithmetic, §3.2, §8.8.2). Built in phase 1b (round 7, 2026-11-29): `areas.ts` (§6.3.1; also `loadBusinessArea` and `assertBusinessAreaOpen`, which every budget writer uses), `ledger.ts` (the ledger reads, the CSV export and the virtual AI-cost rows, §6.3.2), `ledger-write.ts` (manual entries and voids, §6.3.2), `ledger-provenance.ts` (round 8: whether a replacement stands for a source's row, which Kayıtlar's source filter and Kaynaklar's manual cards share), `fx.ts` (now also `GET`/`PUT /fx-rates` and the recompute, §3.5, §6.3.3), `budgets.ts` (the one per-area month loader `loadBusinessBudgetMonth` and the `GET /budgets` view, §4.3, §6.3.5), `budget-writes.ts` (the owner's direct approval, drafts and the month copy, split from `budgets.ts`), `decision-cards.ts` (settle-on-read and the three card openers, §10), `decision-hook.ts` (the answer hook, `settleDecisionLink` and the budget-subject lock, §10.6), `decision-numbers.ts` (previous requests, budget views and names for the cards), `decision-money-block.ts` (`GET /decision-links`, §6.3.6), `card-texts.ts` (the Turkish card and host-task texts, §10) with `card-texts.test.ts`, `summary.ts` (`GET /summary`, §6.3.4) and `summary-companies.ts` (`GET /me/business-finance/summary`, §6.3.7). Round 9 (the phase-1b review, 2026-11-29) adds `card-task-guard.ts` (the issue routes' guards for an open finance card's host task, decision A, §10.1) and `ledger-default-area.ts` (the default area of ad spend that arrived before its area: the attach on area writes and the budget loader's read side, decision B, §6.3.1, §6.3.5); `decision-hook.ts` gains `settleStaleBudgetRequests` (§10.6). Built in phase 2 (round 10, 2026-11-29): `returns.ts` (Getiri: `buildBusinessReturnsView`, `buildBusinessReturnDetail`, `loadBusinessReturnsData`, `businessReturnsViewOf`; §6.4), `campaign-numbers.ts` (`loadBusinessCampaignNumbers`: one ad campaign's curve, payback, verdict, spend and paid subscribers with the shared rules, which Getiri, the stop card and the budget request card all read; §4.4–§4.5), `campaigns.ts` (campaign mapping and `loadBusinessUnmappedAdSpend`, §6.4, §4.1.4), `stop-cards.ts` (the stop card, its money block and each campaign's stop decision, §10.4) with `stop-decisions.ts` (the pure answer and 14-day-wait helpers the hook uses, §10.6), `request-results.ts` (expected against actual for `GET /budgets` and the cards, §4.8), `campaign-money.ts` (the "Para" tab's numbers and view, §4.9) with `campaign-money-settings.ts` (`PUT …/money-settings`, split to stay under 1,000 lines), `response-money.ts` (money at the response edge, §3.1), `pull-returns.ts` (the returns reads' campaign list, markers, per-process day progress and batches, §8.8.2) and `providers/adapty-returns.ts` (`adaptyReturnsReader`, the cohort and funnel reads; not re-exported from `providers/adapty.ts`, which would make an import cycle). Changed in phase 2: `ingest.ts` and `ingest-plan.ts` (the `replaces` option and the re-link of rows written before their campaign, §6.6.4, §6.6.6), `pull-service.ts` and `pull-schedule.ts` (the returns reads inside a claim, §8.3, §8.8.2), `providers/adapty.ts` (zero rows for cohort days without a segment), `decision-cards.ts` (`openFinanceDecisionCard` exported with an optional route; budget request evidence from `campaign-numbers.ts`), `decision-hook.ts` (the stop answer), `decision-numbers.ts` and `decision-money-block.ts` (phase-2 actuals and the stop variant), `budgets.ts` (`history`), `card-texts.ts` (`stopCardTexts`), `areas.ts` (`lockCompanyAreas` exported; the ad-channel product rule), `card-task-guard.ts` (`assertFinanceCardTreeCancellable`) and `summary.ts` (`unmapped_spend`). Round 11 adds `campaign-links.ts` (which campaign or screen an Adapty row belongs to, and the re-link of decision 3, §6.6.6) and `source-lock.ts` (the batch writer's per-source lock, moved out of `ingest.ts`, which re-exports it, so the two share it without an import cycle), and changes `pull-returns.ts`, `pull-schedule.ts`, `pull-service.ts`, `providers/adapty.ts` and `providers/adapty-returns.ts` (the screen revenue reads, decision 2), `ingest.ts` and `ingest-plan.ts` (`replaces.campaignKeys`; a mapping counts only while its area is live), `campaigns.ts` (the re-link), `campaign-numbers.ts`, `stop-cards.ts`, `stop-decisions.ts` and `card-texts.ts` (decisions 4 and 5). Round 12 adds `campaign-budgets.ts` (a Paperclip campaign's own budget: the owner's direct approval and the request card, §6.3.5, §6.4, §10.2), `budget-verdicts.ts` (Getiri's verdicts on Bütçe's campaign children, kept out of `budgets.ts` because `budgets.ts` → `campaign-money.ts` → `summary.ts` → `budgets.ts` would be an import cycle, §6.3.5) and `stop-attention.ts` (the stop cards of the attention list, §4.1.4); `loadBusinessMonthAdCampaignIds` moved from `returns.ts` to `campaign-numbers.ts` (no behaviour change; it avoids `summary.ts` → `returns.ts` → `summary.ts`), and the campaign budget lock (`businessCampaignBudgetLockKey`, `lockBusinessCampaignBudget`) lives in `decision-hook.ts`, which `budget-writes.ts` and `campaign-money-settings.ts` reuse. Round 13 adds `card-audience.ts` (read grants on a private card's host task, decision B, §10.1, §10.6) and changes `returns.ts` (source names, decision A; the row's wait, decision C), `stop-cards.ts` (`stopDecisionStands`), `campaigns.ts` and `campaign-links.ts` (`lockBusinessAttributionSources`, one lock order, and decision F), `source-actions.ts`, `pull-returns.ts`, `pull-schedule.ts`, `pull-service.ts` and `ingest.ts` (decision D), and `campaign-money.ts` with `campaign-money-settings.ts` (decision E and the baseline's data days). Built in phase 3 (round 14, 2026-11-29): `month-locks.ts` (the company's month lock, `lockBusinessMonths`, the closed-month lookups and the prior-period key helpers; a light file every ledger writer imports, §6.5), `month-adjustments.ts` (the closed-month helpers of the batch writer and the rate recompute, §6.6.6, §3.5), `month-close-rules.ts` (the pure checklist, evidence, diff, adjustment and summary rules) with `month-close-rules.test.ts`, `month-close.ts` (`getBusinessMonthClose`, `closeBusinessMonth`, `reopenBusinessMonth`, `dismissBusinessMonthReminder`, §6.5), `cash.ts` (`buildBusinessCashView`, `assertBusinessCashMonth`, `setBusinessCashBalance`, §6.5), `long-term.ts` (`buildBusinessLongTermView`, §6.5) and `pull-long-term.ts` (the long-term reads' plan, `loadBusinessLongTermItems`, §8.8.2) with `pull-long-term.test.ts`, plus `providers/adapty-long-term.test.ts`. Changed in phase 3: `ingest.ts` (the closed-month branch, §6.6.6), `fx.ts` (the month lock and the closed-month USD adjustments, §3.5), `ledger-write.ts` (the month lock in entries and voids, §6.3.2), `ledger-default-area.ts` (`lockBusinessChannelSources` and the month lock in the attach), `areas.ts` (the `PATCH /areas` lock order, §6.3.1), `summary.ts` (`loadSubscriberMeasures` and `pnlSwitches` exported for the close's summary), `pull-returns.ts`, `pull-schedule.ts`, `pull-service.ts`, `providers/adapty.ts` and `providers/adapty-returns.ts` (the long-term reads: `appCohorts`, `ages`, a cohort item without a campaign key, a cohort body without `attribution_campaign`; §8.8.2); round 15 adds `long-term-reads.ts` (the long-term reads' failure record and the view's `reads`, decision 2, §8.8.2) and `month-store-reports.ts` (`bookBusinessClosedStoreReport`, a closed month's store report, decision 4, §6.6.6), and changes `pull-service.ts` (decision 2) with `pull-returns.ts` (`BusinessReturnsBatch.longTerm`, so the pull tells a long-term batch from a phase-2 one), `pull-long-term.ts` (`isBusinessLongTermItem`) and `long-term.ts` (`reads`), `ingest.ts` (decision 4), `month-close.ts` (decision 4: the month's rows read once, grouped by the P&L columns only, with the store-report comparison a FILTER sum over the same groups that leaves the late store-report adjustments out; grouping by that condition answered 500, §12.5), `campaigns.ts` (the month lock, decision 3), `settings.ts` (`mergeBusinessCashSettings`, decision 5), `access.ts` (`parseFinanceBody`, decision 6) and the routes and services of the cash and the month close (coded refusals, decision 6). Decided in the build, 2026-11-28: `source-views.ts` was split out of `sources.ts`, the device code into four files (five with round 5's `device-history.ts`), the Adapty provider into three and, on 2026-11-29, the batch writer's validation and plan out of `ingest.ts` (rules/pull-request-review.mdc flags files over 1,000 lines; `device-setup.ts` had reached 1,213, `providers/adapty.ts` 1,198 and `ingest.ts` 998; round 5 moved two read helpers of `device-setup.ts` to `device-setup-view.ts`, which kept it at 962; round 6 brought it to 966); `providers/adapty.ts` re-exports the names it moved, so its importers are unchanged; `source-actions.ts` holds the source transactions so that `source-credentials.ts`, which the pull worker and the idle-sleep check import, stays light; and there is no `index.ts` barrel: callers import each file. AppsFlyer (2026-11-30, §8.9) adds `providers/appsflyer.ts`, `providers/appsflyer-http.ts` and `providers/rfc4180.ts` (the provider), `ingest-attribution.ts` (the batch writer's attribution rows) and `attribution.ts` (`GET /attribution`), and changes `pull-schedule.ts` and `pull-service.ts` (the provider contract's report zone, claim budget, minimum window and app id), `ingest-plan.ts` and `ingest.ts` (attribution rows), `source-credentials.ts` (the shared-token exception), `sources.ts` (the app id), `source-actions.ts` (the AppsFlyer "Dene", UTC activation), `source-views.ts` (`providerApp`, attribution coverage), `month-close.ts` and `returns.ts` (`businessSourceCarriesMoney`) and `decision-hook.ts` (no AppsFlyer source created on a connection approval). Owner request 2026-11-30: `connection-asks.ts` (a marketing decider's connection request, §6.3.6, §7.7). AdMob and DigitalOcean (2026-12-01, §8.10, §8.11) add `providers/provider-http.ts` (the JSON providers' transport), `providers/google-oauth.ts` (Finance's own Google OAuth), `providers/admob.ts`, `providers/digitalocean.ts`, `google-oauth-flow.ts` (the pending sign-ins, the start and the callback), `source-tests.ts` (the two "Dene" reads and their card proofs) and `source-coverage.ts` (one record per money), and change `pull-schedule.ts` (the window input's `sourceId` and `projectNames`, `BusinessPulledBatch` with an optional `replaces` and `proof`, the provider flag `monthAlignedWindows` and the pure `monthAlignPullWindows`, the `project_not_found` message), `pull-service.ts` (both providers registered, the month alignment, the forwarded `replaces`, a window's `proof` merged into `scope_proof`, a month-aligned provider's regular months moving the backfill cursor), `source-credentials.ts` (`BUSINESS_SHARED_TOKEN_SERVICES`, AppsFlyer and AdMob, with `sharedTokenSiblingTargets` as the rule's general name), `sources.ts` (the create and update rules), `source-actions.ts` (the connect checks, the "Dene" dispatch, the report-zone map in activation and `manual_overlap`), `source-views.ts` (AdMob's `providerApp`, the `digitalocean` block, the replaced invoice left out of the reminders), `ledger-write.ts` (`source_covers_entry` in `createBusinessEntry`), `month-close.ts` (the in-app check counts typed rows; the replaced invoices are dismissed), `returns.ts` (`businessSourceFeedsReturns`), and `decision-hook.ts` with `card-texts.ts` (no source created for a service that needs the owner's input; the two permission texts). The review fixes (`f0cff5d47d`) change `pull-schedule.ts` (the provider flag `readsFromHistoryStart`, the pure `clipPullWindowsToHistory` and `monthAlignPullWindows`' `historyFrom`) with `pull-service.ts`, `source-coverage.ts` (coverage from the earlier of the history start and the first row, a disconnected source covering what it holds), `ledger-write.ts` (a void's replacement checked too), `sources.ts` (new project names pause a working source; a replaced invoice set over manual rows answers `manual_overlap`), `source-actions.ts` (the DigitalOcean token's shape; a "Dene" of old names records no pass), `source-credentials.ts` (the last source to leave archives a picked Finance key), `month-close.ts` (`writer_kind`), `google-oauth-flow.ts` and `providers/google-oauth.ts` (three pending sign-ins a person, the source checked before the exchange, an odd token answer's field names), `providers/digitalocean.ts` (paging and the preview), and `decision-cards.ts` with `connection-asks.ts` (the company's one DigitalOcean source whatever its product). |
| UI | Pages `ui/src/pages/departments/finance/`, components `ui/src/components/departments/finance/`, API client `ui/src/api/business-finance.ts`, query keys under `businessFinance` in `ui/src/lib/queryKeys.ts`, texts `ui/src/i18n/fork/{tr,en}/finance.json` (top-level key `finance`; the key is free, `mergeForkMessages` throws on duplicates). Phase 1b adds one text file per screen group under its own top-level key, picked up by the same `fork/*.json` glob: `finance-overview.json` (`financeOverview`: Genel bakış, the phone summary, Tüm şirketler), `finance-budget.json` (`financeBudget`: Bütçe, the request dialog, the money block), `finance-entries.json` (`financeEntries`: Kayıtlar, the entry dialog, the rate editor) and `finance-settings.json` (`financeSettings`: Ayarlar, Kurulum), each with the page rules in a pure model file next to the components (`overview-model.ts`, `budget-model.ts`, `entries-model.ts`, `settings-model.ts`). Phase 2 (round 10) adds three text files the same way, `finance-returns.json` (`financeReturns`: Getiri, the verdict pills and links on Bütçe, Bütçe isteği and Kayıtlar, campaign mapping), `finance-tabs.json` (`financeTabs`: the campaign and the marketing room's "Para" tabs) and `finance-history.json` (`financeHistory`: Bütçe's history, the stop card's money block, the phone's and Ayarlar's Getiri parts), with the model files `returns-model.ts`, `money-tabs-model.ts` and `history-model.ts`; the page `FinanceReturnsPage.tsx` and the components of §11.1 (round 11 adds the hook `useStopCardLinks.ts`, which finds open stop cards through their decision links; round 12 adds `CampaignBudgetPanel.tsx` with its rules in `campaign-budget-model.ts`, the campaign's own budget on its "Para" tab, and `CampaignRequestFigures.tsx`, the money block's campaign request variant). Phase 3 (round 14) adds three text files the same way, `finance-close.json` (`financeClose`: Ay kapanışı, its links and the entry dialog's correction mode), `finance-cash.json` (`financeCash`: Nakit) and `finance-long-term.json` (`financeLongTerm`: 60 günden sonrası), with the model files `close-model.ts`, `cash-model.ts` (plus the wording in `cash-text.ts`) and `long-term-model.ts`, the pages `FinanceMonthClosePage.tsx`, `FinanceCashPage.tsx` and `FinanceLongTermPage.tsx` and their components (§11.1). AppsFlyer (2026-11-30, §8.9.8) adds `finance-attribution.json` (`financeAttribution`), `AttributionTable.tsx` with `attribution-model.ts` and `AppsflyerKeyFlowParts.tsx`, with marked edits in `AddSourceDialog.tsx`, `SourceCard.tsx`, `source-text.ts`, `SourceKeyFlowPage.tsx`, `ui/src/api/business-finance.ts` and `ui/src/lib/queryKeys.ts`. §11 maps every screen. Owner request 2026-11-30 (§7.7): `finance-guides.json` (`financeGuides`) with the guide data `connection-guides.ts` and the disclosure `ConnectionGuide.tsx`, with marked edits in `AddSourceDialog.tsx`, `FinanceDecisionBlock.tsx`, `SetupSteps.tsx`, `settings-model.ts`, `finance-model.ts`, `FinanceSourcesPage.tsx`, `FinanceSetupPage.tsx` and the room's `room-info-model.ts` and `RoomConnectionsBlock.tsx`. AdMob and DigitalOcean (2026-12-01, `474c8a11c8` and `f0cff5d47d`, §11.1) add `finance-admob.json` (`financeAdmob`) and `finance-digitalocean.json` (`financeDigitalocean`) with the rules in `admob-digitalocean-model.ts`, the key flow's per-service texts `key-flow-profiles.ts` (Adapty, AppsFlyer, AdMob, DigitalOcean), `AdmobKeyFlowParts.tsx`, `DigitaloceanKeyFlowParts.tsx`, `DigitaloceanSourceParts.tsx`, `ManualOverlapParts.tsx` and `KeyFlowTestPass.tsx`, with marked edits in `SourceKeyFlowPage.tsx`, `FinanceSourcesPage.tsx`, `AddSourceDialog.tsx`, `SourceCard.tsx`, `source-text.ts`, `finance-errors.ts`, `connection-guides.ts`, `FinanceDecisionBlock.tsx`, `MonthCloseEntryBits.tsx`, `AppsflyerKeyFlowParts.tsx`, `CashPayoutDaysForm.tsx`, the room's `room-info-model.ts`, `ui/src/api/business-finance.ts` (`googleOauthInfo`, `startGoogleOauth`), `ui/src/lib/queryKeys.ts` (`googleOauth`) and the texts of `finance.json`, `finance-guides.json`, `finance-budget.json`, `finance-cash.json` and `finance-attribution.json`. |
| Existing files touched (small edits, each marked `// Fork (finance):` and explained in the PR, rules/module-boundaries.mdc) | Upstream, built in phase 1a: `packages/db/src/schema/index.ts` (the export block), `packages/shared/src/index.ts` (the barrel export), `packages/shared/src/constants.ts` (the two issue origin kinds, §11.1), `packages/adapter-utils/src/command-redaction.ts` (§12.3), `server/src/app.ts` (four routers: the device router before `actorMiddleware`, three company routers after it), `server/src/index.ts` (worker registration), `server/src/services/delivery-work-notifications.ts` (queue name), `server/src/services/idle-sleep-safety.ts` (blocker), `server/src/services/companies.ts` (two notifies), `server/src/middleware/http-log-redaction.ts`, `server/src/middleware/http-log-policy.ts` and `server/src/middleware/logger.ts` (§12.3), `server/src/routes/secrets.ts` (catalog filter), `server/src/routes/openapi.ts` (§12.2), `ui/src/App.tsx`, `ui/src/lib/company-routes.ts`, `ui/src/lib/queryKeys.ts`, `ui/src/components/Sidebar.tsx`, `ui/src/components/CommandPalette.tsx`, `ui/src/pages/IssueDetail.tsx` (the origin badge) and `doc/idle-sleep-safety.md`; upstream tests with a finance block: `server/src/__tests__/openapi-routes.test.ts`, `http-log-policy.test.ts`, `http-log-redaction.test.ts`, `secrets-routes.test.ts` and `packages/adapter-utils/src/command-redaction.test.ts`. Fork files: `ui/src/components/departments/nav/fork-nav-model.ts`, `ForkSidebar.tsx`, `ForkCommandPages.tsx` and their tests (with `ForkShellParts.test.tsx`). Built in phase 1b (round 7): `server/src/services/departments/decision-outcome.ts` (the answer hook, one marked call after the design-approval step, §10.6), `ui/src/components/departments/DecisionCenterCard.tsx` (the money block between the card's rows and its buttons, §10.7) and a third issue origin kind, `business_finance_card`, in `packages/shared/src/constants.ts` (the host tasks of finance cards, §10.1). Round 9: `server/src/routes/issues.ts` (the import of `card-task-guard.ts` and three marked calls: the delete, the status change and the review approval that closes a task; decision A, §10.1). Built in phase 2 (round 10): `ui/src/pages/departments/RoadmapItemPage.tsx` (the campaign's `money` tab) and `ui/src/pages/departments/RoomPage.tsx` (the marketing room's `money` tab), both fork files with marked edits (§11.1); `server/src/routes/issue-tree-control.ts` (upstream: one marked import and one marked guard call, so a tree cancel holding an open finance card's host task is for owners only, §10.1); further marked edits in `ui/src/components/departments/DecisionCenterCard.tsx` (the owners' chip, §10.7), `ui/src/App.tsx` (the Getiri route), `ui/src/lib/queryKeys.ts` and the phase-2 functions of `ui/src/api/business-finance.ts` (§11.1). Round 11: `server/src/app.ts` (the four phase-2 routers), `server/src/routes/openapi.ts` (§12.2) and, for decision 6, fork-marked edits in `ui/src/components/departments/decisions/decision-list-model.ts`, `DecisionTodayRail.tsx`, `DecisionFilters.tsx`, `DecisionHistory.tsx` and `ui/src/pages/departments/DecisionCenter.tsx` (§10.7). Phase 3: marked edits in `ui/src/App.tsx` (the routes `finance/returns/long-term`, `finance/cash` and `finance/close/:month`, before `finance/*`), `ui/src/lib/queryKeys.ts` and the phase-3 functions of `ui/src/api/business-finance.ts` (round 14, §11.1); `server/src/app.ts` (the three phase-3 routers) and `server/src/routes/openapi.ts` (§12.2) in round 15. AppsFlyer (2026-11-30, §8.9): marked edits in `server/src/app.ts` (the attribution router), `server/src/routes/openapi.ts` (its entry and the AppsFlyer texts of the source and key routes), `packages/db/src/schema/index.ts` (the new table's export), and the finance blocks of `openapi-routes.test.ts` and `http-log-policy.test.ts`. AdMob and DigitalOcean (2026-12-01, §8.10, §8.11): marked edits in `server/src/app.ts` (the Google sign-in router), `server/src/routes/openapi.ts` (its three operations and the AdMob and DigitalOcean texts of the source, key-entry, entry and cash routes, §12.2), `server/src/middleware/http-log-policy.ts` (`/api/business-finance/...` private and secret-sensitive, §12.3), and the finance blocks of `openapi-routes.test.ts` and `http-log-policy.test.ts`; the review fixes add one marked line to `server/src/middleware/auth.ts` (the session-failure log line without the query string, §12.3). |

---

## 2. Data model

### 2.1 The migration

- **One migration** creates every module table of all phases (1a to 3): `business_finance_settings`,
  `business_areas`, `business_budgets`, `business_campaigns`, `business_ledger_entries`, `business_measures`,
  `business_cohort_returns`, `business_data_sources`, `business_source_keys`, `business_device_setups`,
  `business_decision_links`, `business_fx_rates`, `business_month_closes`. Phase 2 and 3 tables stay empty until
  their phase ships; creating them up front avoids later migrations.
- **CREATE TABLE only.** No column, index or constraint is added to any existing table (upstream or fork). The
  generated SQL still contains `ALTER TABLE "business_…" ADD CONSTRAINT … FOREIGN KEY` and `CREATE INDEX`
  statements for the new tables; that is normal drizzle output. No statement may name an existing table.
- **Number and name:** `0389_low_triton.sql` (snapshot `meta/0389_snapshot.json`, journal tag `0389_low_triton`). First
  generated on 2026-11-28 as `0389_lying_hitman.sql`; generated again on 2026-11-29 when
  `business_data_sources.last_test_secret_version` was added (§2.3.8), which gave the new name. It is final for phase
  1a (build decision, 2026-11-29). The number stays provisional until merge: the migration before it is
  `0388_complex_multiple_man`; the fork renumbers its block at every upstream sync, and
  `feat/email-decision-notifications` still holds an unnumbered `0311_spicy_epoch`. Whichever branch lands first takes
  `0389`.
- **Five-snapshot rule** (`rules/database-migration-snapshots.mdc`): `pnpm db:generate` runs
  `prune:snapshots`, which deletes `0384_snapshot.json`. Commit the deletion in the same PR. Never hand-edit a
  snapshot. After a rebase or renumber run `pnpm --filter @paperclipai/db prune:snapshots` and
  `pnpm --filter @paperclipai/db check:migrations`. On this 16 GB machine `db:generate` is a heavy job: run it
  alone, through the queue script.
- **Migration 0390 (AppsFlyer, 2026-11-30, §8.9.5):** `0390_fluffy_mac_gargan.sql`, generated with `pnpm db:generate`
  (0385's snapshot pruned), the first finance migration after 0389 went live. Strictly additive and backward
  compatible, so the image before it still runs on it: the two service CHECKs re-added with `appsflyer`,
  `provider_app_id` with its CHECK and partial unique index, and `business_attribution_days`. It names an existing
  table (`business_data_sources`), unlike 0389, because 0389 is applied and is never edited.
- **Migration 0391 (AdMob and DigitalOcean, 2026-12-01, §8.10, §8.11):** `0391_bitter_hex.sql`, generated with
  `pnpm db:generate` (snapshot `meta/0391_snapshot.json`; 0386's snapshot pruned). Additive and backward compatible like
  0390, so the image before it still runs on it: it drops and re-adds `business_data_sources_service_check` and
  `_service_mode_check` with `admob` and `digitalocean` under `server_pull`, re-adds `_provider_app_check` for AppsFlyer
  and AdMob (each service with its own pattern), adds `provider_project_names text[]` with `_provider_projects_check`
  and `replaces_recurring_key text` with `_replaces_recurring_check`, and creates the partial unique index
  `business_data_sources_company_digitalocean_uq` (§2.3.8). The image before it never writes the new services and never
  reads the new columns. Not deployed yet (no receipt).
- **Receipts:** once production applies the migration, add it to `deployedForkMigrations` in
  `packages/db/src/fork-migration-receipts.test.ts`. From then on the file is immutable (rename and retag only).
- **Hand edits:** none expected. If drizzle emits a foreign key before the key it references (the 0387 problem),
  move the statement and leave a `-- Fork:` comment, as `0387_luxuriant_wallow.sql` does. Self-references and the
  circular pair `business_source_keys.setup_id` ↔ `business_device_setups.device_key_id` are emitted as
  `ALTER TABLE … ADD CONSTRAINT` after both `CREATE TABLE`s, which is safe.

### 2.2 Column conventions

- `id uuid primary key default gen_random_uuid()` (drizzle `uuid("id").primaryKey().defaultRandom()`), except
  `business_finance_settings`, whose primary key is `company_id`.
- `company_id uuid not null references companies(id) on delete cascade` on every table.
- **Optional links** (project, roadmap item, campaign, area, task, environment, device, agent, asset, secret)
  are plain single-column foreign keys with `ON DELETE SET NULL`, plus a company check in the service
  (`assertBelongsToCompany` style: 404 when missing, 422 `link_not_in_company` when it belongs to another
  company). Composite `(company_id, x_id)` keys are **not** used: with `SET NULL` they would also null
  `company_id`, and money rows must not cascade-delete with a campaign or project.
- **CHECK constraints that involve a `SET NULL` column must tolerate both values being null.** Referential
  actions run as internal triggers whose order across tables the schema cannot rely on: deleting a company may
  run a `SET NULL` update on a row (because its area or campaign is being deleted too) before the same row's own
  cascade delete. A strict "exactly one" CHECK would then fail the company deletion. Such rules use
  `num_nonnulls(…) <= 1` in the database and "exactly one" in the service.
- **Money:** `numeric(24,7)` in cents, drizzle **string mode** (no `mode: "number"`), canonical strings from
  `packages/shared/src/money.ts`. Rates: `numeric(24,12)`. Ratios and thresholds: `numeric(12,4)`.
- **Days:** `date` (string mode in drizzle: `date("day", { mode: "string" })`). **Months:** `text` with
  CHECK `~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`.
- **Timestamps:** `timestamp(…, { withTimezone: true })`; `created_at` and `updated_at` are
  `not null default now()`.
- **User references** are plain `text` (as in every fork table); agent references are `uuid` FKs to `agents(id)`
  with `on delete set null`.
- **JSON:** `jsonb(…).$type<…>().notNull().default(sql\`'{}'::jsonb\`)` or `'[]'::jsonb`.
- **Enumerations** are `text` columns with CHECK constraints listing the values of the shared constants (§2.4).
  The constraint names follow `<table>_<column>_check`; indexes `<table>_<cols>_idx`, unique indexes
  `<table>_<cols>_uq`.

### 2.3 Tables

Every table has a `/** Fork (finance): … doc/business-finance.md §2.3 */` doc comment in the schema file.
"Phase" says when a table starts receiving rows.

#### 2.3.1 `business_finance_settings` (phase 1a): one row per company

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `company_id` | `uuid` PK, FK `companies.id` cascade | no | | The company (primary key). |
| `enabled_at` | `timestamp tz` | yes | | When the owner switched the module on; null = off. |
| `enabled_by_user_id` | `text` | yes | | Owner who switched it on. |
| `reporting_currency` | `text` | no | `'USD'` | Reporting currency. Fixed to USD (plan §11 item 4); CHECK `= 'USD'`. |
| `time_zone` | `text` | no | `'Europe/Istanbul'` | Finance time zone for days and months (plan §11 item 4). Validated with `Intl` on write. |
| `income_basis` | `text` | no | `'net'` | `net` ("elinize geçen", default) or `gross` ("brüt satış"). |
| `include_salaries` | `boolean` | no | `false` | Count `salaries` rows in the P&L (plan §11 item 1). |
| `include_fixed_costs` | `boolean` | no | `false` | Count `fixed_other` rows in the P&L (plan §11 item 1). |
| `verdict_days` | `integer` | no | `60` | Measurement age for verdicts (plan §11 item 3). CHECK in `(30, 45, 60)`. |
| `verdict_profitable_min` | `numeric(12,4)` | no | `'1.0000'` | "Kârlı" at or above this ratio. |
| `verdict_borderline_min` | `numeric(12,4)` | no | `'0.8000'` | "Sınırda" at or above this ratio and below the profitable minimum. CHECK `< verdict_profitable_min`. |
| `early_age_days` | `integer` | no | `30` | "Erken" while a campaign is younger than this. |
| `early_spend_min_cents` | `numeric(24,7)` | no | `'20000.0000000'` | "Erken" while lifetime spend is below this (200 $). |
| `budget_warn_percent` | `integer` | no | `80` | Spend share that shows the budget warning. CHECK `between 1 and 100`. |
| `budget_warn_enabled` | `boolean` | no | `true` | Show the warning ("Bütçenin %80'i harcanınca uyar"). |
| `overrun_cards_enabled` | `boolean` | no | `true` | Allow overrun cards ("Ay sonu tahmini bütçeyi aşacaksa kart aç"). |
| `late_source_warning_enabled` | `boolean` | no | `true` | Show late sources in the attention list. The "Gecikti" status itself never switches off. |
| `stop_card_suggestions_enabled` | `boolean` | no | `true` | Allow stop cards for losing campaigns (phase 2). |
| `agent_reader_ids` | `jsonb` (`string[]`) | no | `'[]'` | Authorized agents (§5.1). Same-company agent ids, validated on write. |
| `target_confirmed_at` | `timestamp tz` | yes | | When the owner saved the return target in Kurulum step 4. |
| `cash_settings` | `jsonb` | no | `'{}'` | Phase 3 cash view: `{ storePayoutLagDays?: number (default 34), inAppAdsPayoutMonthsLater?: number (default 1 since the owner's AdMob decision of 2026-12-01, §8.10.6; it was 2), inAppAdsPayoutDay?: number (default 21) }`. As built (rounds 14 and 15): `PUT /settings` merges a partial `cashSettings` into the stored object, so a key the body leaves out keeps its stored value (decision 5, §6.2.2); the cash view fills each missing key with its default and treats a stored value the settings schema would refuse as missing (`resolveBusinessCashSettings`). |
| `cash_balance_cents` | `numeric(24,7)` | yes | | Phase 3: last bank balance the owner typed (USD). |
| `cash_balance_day` | `date` | yes | | Phase 3: day of that balance. |
| `cash_balance_entered_by_user_id` | `text` | yes | | Phase 3: who typed it. |
| `device_kit_version` | `text` | yes | | Device kit version the owner expects (Ayarlar "Cihaz aracı: sürüm ve SHA-256"; added 2026-11-28 with kit contract version 3). A setup report with another version shows a warning on the setup screen, never a block or a proof. |
| `device_kit_sha256` | `text` | yes | | SHA-256 (hex) of the expected kit file, stored lower-case. A setup report with another hash is a warning, as above. |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `business_finance_settings_reporting_currency_check`, `_income_basis_check` (`in ('net','gross')`),
`_verdict_days_check`, `_thresholds_check` (`verdict_borderline_min > 0 and verdict_borderline_min < verdict_profitable_min`),
`_early_age_days_check` (`between 1 and 365`), `_early_spend_check` (`>= 0`), `_budget_warn_percent_check`,
`_device_kit_check` (`(device_kit_version is null or char_length(device_kit_version) between 1 and 40) and
(device_kit_sha256 is null or device_kit_sha256 ~ '^[0-9a-f]{64}$')`).

#### 2.3.2 `business_areas` (phase 1b): marketing areas (channel × product)

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `key` | `text` | no | | Slug, unique per company (`apple-ads-urun-a`). Never reused after archive. |
| `name` | `text` | no | | Display name ("Apple Ads · Örnek uygulama A"). |
| `channel` | `text` | no | | `BUSINESS_AREA_CHANNELS`. |
| `project_id` | `uuid` FK `projects.id` set null | yes | | The product; null means shared by every product ("İki ürün"). Since phase 2 the service refuses null for `apple_ads`, `meta`, `google_ads` and `tiktok` (422 `area_product_required`, §6.3.1). |
| `department_id` | `uuid` FK `departments.id` set null | yes | | Optional room whose deciders make in-budget marketing decisions for this area; null = the room that decides `marketing`. |
| `return_measure` | `text` | no | by channel | `campaign` (ad channels), `total_method` (`store_page`, `content`), `not_measured` (`creative`). Default set by the service from the channel. |
| `return_target_ratio` | `numeric(12,4)` | yes | | Per-area profitable minimum; null = settings value ("Alan başına hedef Ayarlar'dan değişir"). |
| `status` | `text` | no | `'draft'` | `BUSINESS_AREA_STATUSES`. A draft becomes `active` when its first budget is approved. |
| `sort_order` | `integer` | no | `0` | Order on Bütçe and Ayarlar. |
| `created_by_user_id` | `text` | yes | | |
| `archived_at` | `timestamp tz` | yes | | Set together with `status = 'archived'`. |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_channel_check`, `_status_check`, `_return_measure_check`, `_return_target_ratio_check` (`is null or > 0`),
`_archived_check` (`(status = 'archived') = (archived_at is not null)`).
Indexes: unique `business_areas_company_key_uq (company_id, key)`; `business_areas_company_status_idx (company_id, status)`.

#### 2.3.3 `business_budgets` (phase 1b): an area's monthly budget or a Paperclip campaign's own budget

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `area_id` | `uuid` FK `business_areas.id` set null | yes | | Area budget subject. |
| `roadmap_item_id` | `uuid` FK `roadmap_items.id` set null | yes | | Campaign budget subject (phase 2; a `kind = 'campaign'` item). |
| `month` | `text` | yes | | Month of an area budget; null for campaign budgets (one budget for the whole campaign). |
| `amount_cents` | `numeric(24,7)` | no | | Planned amount in USD. CHECK `>= 0`. |
| `status` | `text` | no | `'draft'` | `BUSINESS_BUDGET_STATUSES`. |
| `reason` | `text` | yes | | "Neden": the requester's words (≤ 1,000 characters). |
| `expected` | `jsonb` | no | `'{}'` | Expected result (plan §5.10): `{ newSubscribersPerMonth?: number, ratio60Min?: string, notes?: string[] }`. Only the first two are evaluated (§4.8). |
| `evidence` | `jsonb` | no | `'{}'` | Frozen at request time: `{ campaignIds: Uuid[], campaigns: Array<{ id, name, monthSpendCents, ratio60: string \| null, verdict, brandSearch }>, monthStatus: { planCents, spentCents, forecastCents, fillDay } }`. |
| `expected_effect` | `jsonb` | yes | | System estimate at request time (§4.10): `{ increaseCents, revenue60Cents, ratioUsed, basis: Uuid[] }`. |
| `target_ratio` | `numeric(12,4)` | yes | | Campaign budgets: the campaign's own target, shown next to its result (informational; verdicts use §4.5). |
| `previous_budget_id` | `uuid` FK `business_budgets.id` set null | yes | | The budget this one replaces or follows. |
| `drafted_by_agent_id` | `uuid` FK `agents.id` set null | yes | | Agent that wrote the draft ("Ajan taslağı"). |
| `drafted_by_user_id` | `text` | yes | | Person who wrote the draft. |
| `requested_by_user_id` | `text` | yes | | Person who opened the card. |
| `requested_at` | `timestamp tz` | yes | | |
| `decided_by_user_id` | `text` | yes | | Owner who approved, rejected or set it. |
| `decided_at` | `timestamp tz` | yes | | |
| `decision_note` | `text` | yes | | Note of a "change it" answer. |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_status_check`; `_subject_check` `num_nonnulls(area_id, roadmap_item_id) <= 1` (exactly one is enforced
by the service, §2.2); `_month_check` (`month is null or month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`);
`_campaign_month_check` (`roadmap_item_id is null or month is null`); `_area_month_check`
(`area_id is null or month is not null`); `_amount_check`; `_target_ratio_check` (`is null or > 0`).

Indexes:
- unique `business_budgets_area_month_approved_uq (company_id, area_id, month) where status = 'approved'`
- unique `business_budgets_area_month_requested_uq (company_id, area_id, month) where status = 'requested'`
- unique `business_budgets_area_month_draft_uq (company_id, area_id, month) where status = 'draft'`
- unique `business_budgets_campaign_approved_uq (company_id, roadmap_item_id) where status = 'approved'`
- unique `business_budgets_campaign_requested_uq (company_id, roadmap_item_id) where status = 'requested'`
- `business_budgets_company_month_idx (company_id, month)`

Approving a budget moves the previous approved budget of the same subject (and month) to `superseded` in the
same transaction, so the partial unique index holds.

As built in phase 2 (round 10, `campaign-money-settings.ts`): a campaign's `target_ratio` is written by
`PUT /roadmap-items/:id/money-settings` on every live budget row of the campaign (approved, requested and draft) under
the campaign budget lock, and the write leaves `updated_at` alone, because the screens compare a draft with an approval
by it (§6.4). Round 11 refused a target while the campaign had no budget row; since round 13 (decision E of the phase-2
review) such a target is kept on a **target-only row**: a `draft` of 0 $ with no drafter, requester or reason
(`isBusinessCampaignTargetRow` in `campaign-money.ts`), written under the campaign budget lock. The money view never
shows it as a budget (`budget: null`, its target in `verdict.target`); a draft saved later reuses it and keeps the
target, and a request or an approval takes its target as every new campaign budget row does. Clearing a target the
campaign never had writes nothing.

As built in round 12 (`campaign-budgets.ts`, `budget-writes.ts`): a campaign's own budget is set by the owner
(`PUT /budgets/campaigns/:roadmapItemId`, §6.4) or requested by card (`POST /budget-requests` with `roadmapItemId`,
§6.3.5, §10.2). Every new campaign row takes the campaign's current target (the approved row's, else the requested
one's, else a draft's): a new draft, a request and a direct approval alike; a `targetRatio` sent with the direct
approval is written on the new row and on the campaign's drafts (`updated_at` untouched). A campaign request's
`evidence` freezes `campaignIds: []`, `campaigns: []`, `monthStatus` (`planCents` the approved budget or 0, `spentCents`
and `forecastCents` the manual and agent cost that counts against it, `fillDay` null) and `campaign`
(`BusinessCampaignBudgetEvidence`: the campaign's dates, `asOfDay`, manual, agent and ad cost, total cost, budget use,
revenue, ratio, payback day, verdict and target from `computeBusinessCampaignMoney`); it has no `expected_effect`.
Approving a campaign budget supersedes the campaign's approved one; a request that goes back to a draft supersedes the
campaign's other drafts, so one draft per campaign is kept.

#### 2.3.4 `business_campaigns` (phase 1a rows, phase 2 mapping): external campaigns and screens

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `source_id` | `uuid` FK `business_data_sources.id` **cascade** | no | | Source that reported it (a campaign exists only through its source). |
| `kind` | `text` | no | `'ad_campaign'` | `ad_campaign` (reported by an ad channel) or `adapty_screen` (an Adapty placement, paywall or flow mapped to a Paperclip campaign, phase 2). |
| `external_id` | `text` | no | | Channel campaign id, or the Adapty screen id. CHECK `~ '^[A-Za-z0-9._:-]{1,64}$'`. |
| `screen_filter` | `text` | yes | | `adapty_screen` only: `placement_id`, `paywall_id` or `flow_id` (the Adapty filter key). |
| `name` | `text` | no | | Latest name from the source (or the label typed for a screen). |
| `channel` | `text` | no | | `apple_ads`, … (`BUSINESS_AREA_CHANNELS`); `adapty` for screens. |
| `project_id` | `uuid` FK `projects.id` set null | yes | | Product (default: the source's product). |
| `area_id` | `uuid` FK `business_areas.id` set null | yes | | Mapping to a marketing area; null = the default area resolved at write time (§6.6.6). |
| `roadmap_item_id` | `uuid` FK `roadmap_items.id` set null | yes | | Optional link to a Paperclip campaign. |
| `brand_search` | `boolean` | no | `false` | "Dikkat" mark: collects people who search the app's name. Set by marketing deciders. |
| `attribution_key` | `text` | yes | | Value Adapty uses for this campaign in `attribution_campaign` (phase 2 cohorts); null = `external_id`. Phase 0 part A confirmed (2026-11-28) that it is the Apple Ads campaign id, so null fits Apple campaigns. |
| `countries` | `jsonb` (`string[]`) | no | `'[]'` | ISO countries seen in this campaign's rows. |
| `provider_status` | `text` | yes | | Status as the channel reports it (for example `ENABLED`); display only. |
| `first_seen_day`, `last_seen_day` | `date` | yes | | First and last day with a row. Required on every `ad_campaign` row (`_seen_days_check`); an `adapty_screen` row a person adds before any data exists has none (decided in the build: the schema has them nullable). |
| `mapped_by_user_id` | `text` | yes | | Who last changed the mapping. |
| `mapped_at` | `timestamp tz` | yes | | |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_kind_check`, `_external_id_check`, `_screen_filter_check`
(`(kind = 'adapty_screen') = (screen_filter is not null)` and `screen_filter in ('placement_id','paywall_id','flow_id')`),
`_seen_days_check` (`kind = 'adapty_screen' or (first_seen_day is not null and last_seen_day is not null)`).
Indexes: unique `business_campaigns_company_source_external_uq (company_id, source_id, external_id)`;
`business_campaigns_company_area_idx (company_id, area_id)`; `business_campaigns_company_roadmap_idx (company_id, roadmap_item_id)`.

As built in phase 2 (round 10):

- `adapty_screen` rows are created only by `PUT /roadmap-items/:id/money-settings` (§6.4): channel `adapty`, the
  source's product, `mapped_by_user_id` and `mapped_at` set, no seen days. The unique index gives one row per source and
  screen id, so one screen belongs to one Paperclip campaign at a time; removing it from a campaign unlinks the row
  (`roadmap_item_id` null), never deletes it, and mapping it again relinks the same row with its revenue rows.
- `GET /campaigns` and `PATCH /campaigns/:id` handle `ad_campaign` rows only (an Adapty screen answers 404 there).
  A mapping change sets `mapped_by_user_id` and `mapped_at`, and a change of `area_id` moves the campaign's live spend
  rows to the area it now resolves to (§6.4).
- Rows that point at a campaign through its attribution value (Adapty cohort and funnel rows, §8.8.2) are linked to it
  when the campaign row is created, mapped or its `attribution_key` changes, in the same transaction; after a key
  change the rows written under the old value leave the campaign (kept, linked to no campaign), so no install day counts
  twice (§6.6.6, decision 3 of round 11). Since round 11 a mapping to an archived area takes no new rows: the batch
  writer and `GET /campaigns` fall back to the default area.
- Since round 13 (decision D of the phase-2 review) any change of an `adapty_screen` row through the money settings (a
  corrected filter above all, also a new label or a relink) sets `mapped_at`, and the server pull reads that screen's
  days written before it again (§8.8.2). `PATCH /campaigns/:id` refuses an `attribution_key` the Adapty pull cannot
  read (422 `attribution_key_invalid`, decision F, §6.4), so a stored key always matches the writer's id pattern.

#### 2.3.5 `business_ledger_entries` (phase 1a rows): the money ledger

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `day` | `date` | no | | The day the money belongs to (finance time zone; Apple rows: the Apple account's day, §3.4). |
| `direction` | `text` | no | | `income` or `expense`. |
| `category` | `text` | no | | `BUSINESS_LEDGER_CATEGORIES` key (§2.4.3). |
| `entry_kind` | `text` | no | | `source`, `manual`, `replacement`, `close_adjustment`, `prior_period_adjustment`. |
| `area_id` | `uuid` FK `business_areas.id` set null | yes | | Marketing area (marketing categories only). |
| `project_id` | `uuid` FK `projects.id` set null | yes | | Product; null = shared ("Ortak"). |
| `roadmap_item_id` | `uuid` FK `roadmap_items.id` set null | yes | | Paperclip campaign this money belongs to. |
| `business_campaign_id` | `uuid` FK `business_campaigns.id` set null | yes | | Ad campaign (Apple rows). |
| `country` | `text` | yes | | ISO 3166-1 alpha-2, uppercase. |
| `subscription_kind` | `text` | yes | | `new` or `renewal` (subscription income categories only). |
| `acquisition` | `text` | yes | | `ad`, `organic` or `unknown` (subscription income categories only). |
| `source_id` | `uuid` FK `business_data_sources.id` set null | yes | | Source that wrote it; null for manual rows. |
| `amount_cents` | `numeric(24,7)` | no | | Amount in the original currency, in hundredths of its major unit (§3.1). |
| `currency` | `text` | no | | ISO 4217 code of `amount_cents`. |
| `fx_rate` | `numeric(24,12)` | no | | USD per one unit of `currency`; `1` for USD. |
| `fx_rate_day` | `date` | yes | | Day of the rate used; null for USD. |
| `fx_estimated` | `boolean` | no | `false` | The rate was the last known one, not the day's own (§3.5). |
| `usd_cents` | `numeric(24,7)` | no | | Amount in USD cents; every report sums this column. |
| `certainty` | `text` | no | `'estimated'` | `estimated` or `final` (H7). |
| `dedupe_key` | `text` | no | | Server-built repeat key, unique per company (§6.6.5). |
| `writer_kind` | `text` | no | | `user`, `device`, `pull` or `system`. |
| `entered_by_user_id` | `text` | yes | | Person who typed a manual row. |
| `source_key_id` | `uuid` FK `business_source_keys.id` set null | yes | | Device key that wrote the row (forensics after a suspected leak). |
| `batch_key` | `text` | yes | | Ingest batch that last wrote the row. |
| `vendor` | `text` | yes | | "Kimden" of a manual row (≤ 120). |
| `note` | `text` | yes | | Description (≤ 1,000). |
| `attachment_asset_id` | `uuid` FK `assets.id` set null | yes | | Invoice file (§6.3.2). |
| `recurring` | `boolean` | no | `false` | "Her ay tekrarlansın": reminder from the 25th of each month (§4.1.3). |
| `recurring_key` | `text` | yes | | `"<category>:<vendor slug>"`, set when `recurring`; links months of the same invoice. |
| `revision` | `integer` | no | `1` | Number of values this row has had. |
| `revision_history` | `jsonb` | no | `'[]'` | Previous values, newest last, at most 20: `Array<{ at, amountCents, usdCents, batchKey \| null }>`. |
| `first_received_at` | `timestamp tz` | no | `now()` | When the row first arrived. |
| `replaces_entry_id` | `uuid` FK self set null | yes | | The voided row this manual correction replaces. |
| `voided_at` | `timestamp tz` | yes | | A voided row stays visible and counts nowhere. |
| `voided_by_user_id` | `text` | yes | | |
| `void_reason` | `text` | yes | | (≤ 500). |
| `adjusts_month` | `text` | yes | | Month a close or prior-period adjustment corrects (phase 3). |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks:
- `_direction_check`, `_entry_kind_check`, `_certainty_check`, `_writer_kind_check`, `_acquisition_check`,
  `_subscription_kind_check`.
- `_category_check`: `(direction = 'income' and category in (<income keys>)) or (direction = 'expense' and category in (<expense keys>))`.
- `_sign_check`: `entry_kind in ('close_adjustment','prior_period_adjustment') or (category in ('store_tax','refunds','store_commission') and amount_cents <= 0 and usd_cents <= 0) or (category not in ('store_tax','refunds','store_commission') and amount_cents >= 0 and usd_cents >= 0)`.
- `_subscription_fields_check`: `(subscription_kind is null and acquisition is null) or category in ('customers_paid','store_tax','refunds','store_commission')`.
- `_area_check`: `area_id is null or category in ('ad_spend','creative','store_page','content')`.
- `_currency_check` (`~ '^[A-Z]{3}$'`), `_usd_rate_check` (`currency <> 'USD' or fx_rate = 1`), `_fx_rate_check` (`fx_rate > 0`),
  `_country_check` (`country is null or country ~ '^[A-Z]{2}$'`), `_adjusts_month_check` (month format or null),
  `_void_check` (`(voided_at is null) = (voided_by_user_id is null)`; only the owner voids), `_revision_check`
  (`revision >= 1`).

Indexes: unique `business_ledger_entries_company_dedupe_uq (company_id, dedupe_key)`;
`_company_day_idx (company_id, day)`; `_company_area_day_idx (company_id, area_id, day)`;
`_company_roadmap_idx (company_id, roadmap_item_id)`; `_company_campaign_day_idx (company_id, business_campaign_id, day)`;
`_company_source_day_idx (company_id, source_id, day)`;
`_company_recurring_idx (company_id, recurring_key) where recurring_key is not null and voided_at is null`.

#### 2.3.6 `business_measures` (phase 1a rows): non-ledger daily numbers

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `day` | `date` | no | | Day (purchase-date metrics) or install day (`*_by_install` metrics). |
| `metric` | `text` | no | | `BUSINESS_MEASURE_METRICS` key (§2.4.5). |
| `unit` | `text` | no | | `count` or `usd_cents` (from the metric). |
| `value` | `numeric(24,7)` | no | | Count (whole number) or USD cents. CHECK `>= 0`. Never summed into the P&L. |
| `project_id` | `uuid` FK set null | yes | | Product. |
| `business_campaign_id` | `uuid` FK set null | yes | | Campaign or screen. |
| `country` | `text` | yes | | ISO alpha-2. |
| `acquisition` | `text` | yes | | `ad`, `organic`, `unknown`. |
| `source_id` | `uuid` FK set null | yes | | |
| `dedupe_key` | `text` | no | | Server-built (§6.6.5). |
| `source_key_id` | `uuid` FK set null | yes | | Device key that wrote it. |
| `batch_key` | `text` | yes | | |
| `revision` | `integer` | no | `1` | |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_metric_check` (the 14 keys of `BUSINESS_MEASURE_METRICS`, `ad_tap_installs` included), `_unit_check`,
`_value_check`, `_country_check`, `_acquisition_check`, `_unit_metric_check`
(`unit` matches the metric's unit: `metric in ('screen_revenue_net','screen_revenue_gross') = (unit = 'usd_cents')`).
Indexes: unique `business_measures_company_dedupe_uq (company_id, dedupe_key)`; `_company_metric_day_idx (company_id, metric, day)`;
`_company_campaign_day_idx (company_id, business_campaign_id, day)`.

#### 2.3.7 `business_cohort_returns` (phase 2 rows): install-day cohort revenue

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `source_id` | `uuid` FK set null | yes | | Adapty source. |
| `project_id` | `uuid` FK set null | yes | | Product. |
| `scope` | `text` | no | | `campaign`, `organic` or `all`. |
| `business_campaign_id` | `uuid` FK set null | yes | | Campaign (scope `campaign`). |
| `install_day` | `date` | no | | Cohort: users installed that day (Adapty-Tz day). |
| `age_days` | `integer` | no | | `BUSINESS_RETURN_AGES` or `BUSINESS_LONG_TERM_AGES`. |
| `gross_cents` | `numeric(24,7)` | no | | Revenue to that age, customers paid (USD). |
| `proceeds_cents` | `numeric(24,7)` | no | | After store commission. |
| `net_cents` | `numeric(24,7)` | no | | After store commission and taxes ("elinize geçen"). |
| `paid_subscribers` | `integer` | yes | | Paying subscribers of the cohort at that age. |
| `installs` | `integer` | yes | | Cohort size. |
| `measured_at` | `timestamp tz` | no | | Last pull that wrote it; since round 13 also the last pull that read it unchanged (the returns re-read marker, §6.6.6, §8.8.2). |
| `dedupe_key` | `text` | no | | Server-built (§6.6.5). |
| `revision` | `integer` | no | `1` | |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_scope_check` (`scope in ('campaign','organic','all') and (scope = 'campaign' or business_campaign_id is null)`;
a `campaign` row whose campaign was deleted keeps a null id, §2.2), `_age_check`
(`age_days in (7,14,21,30,45,60,120,180,270,365)`), `_amounts_check` (all `>= 0`).
Indexes: unique `business_cohort_returns_company_dedupe_uq (company_id, dedupe_key)`;
`_company_campaign_install_idx (company_id, business_campaign_id, install_day)` (plan §9.2).

As built in phase 2 (round 10, `pull-returns.ts`, §8.8.2): the pull writes `campaign` rows only, at the final ages
(day N once install day + N is on or before `asOfDay` and Adapty marks the period closed), keeping all three amounts
whatever the income basis (the basis picks net or gross later, in `returnCurve`). An install day in the requested
range that Adapty answers without a segment gets zero rows for its final ages, so `returnCurve` does not drop that
day's spend and flag the curve incomplete for good; those rows are also the backfill's marker. `paid_subscribers` is
the segment's `subscribers` and `installs` its `total_installs` when Adapty sends them (a zero row carries 0 for both),
and there is no country column, so per-country returns stay empty (§13.3 item 13). A row whose campaign was not known yet keeps a null `business_campaign_id` until it is linked
(§6.6.6).

#### 2.3.8 `business_data_sources` (phase 1a): where numbers come from

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `key` | `text` | no | | Slug, unique per company (`adapty-urun-a`). |
| `name` | `text` | no | | "Adapty · Örnek uygulama A". Stored cleaned and at most 80 characters, typed or default (§6.2.4, round 5). |
| `mode` | `text` | no | | `server_pull`, `device_push`, `manual`, `internal`. |
| `service` | `text` | no | | `BUSINESS_SOURCE_SERVICES` key; fixes `mode` (CHECK) and what the source may write. |
| `project_id` | `uuid` FK `projects.id` set null | yes | | Product (Adapty and Apple sources are per app, plan §8.9 rule 4). DigitalOcean (2026-12-01): optional; null = "Ortak", the company's shared cost (§8.11.2). |
| `connection_status` | `text` | no | `'not_connected'` | Stored state: `not_connected`, `setting_up`, `connected`, `error`. "Gecikti" and "Süresi doluyor" are computed (§7.2). |
| `status_code` | `text` | yes | | Last error or check code (`BUSINESS_SOURCE_ERROR_CODES`). |
| `last_error` | `text` | yes | | Mapped message only; never a key, header or payload. |
| `secret_id` | `uuid` FK `company_secrets.id` set null | yes | | Server pull: the designated company secret (§7.3). |
| `secret_origin` | `text` | yes | | `created` (finance created it) or `selected` (picked from the vault). |
| `last_test_ok_at` | `timestamp tz` | yes | | Last passing "Dene" since the key was saved (connect and disconnect clear it). Activation needs it together with `last_test_secret_version` (next row). |
| `last_test_secret_version` | `integer` | yes | | The vault version (`company_secrets.latest_version`) of the designated secret that the last passing "Dene" read. Activation (`businessSourceTestHolds`) needs `last_test_ok_at` set and this version equal to the secret's latest version, so a key rotated on the vault page after its test needs a new "Dene" (409 `source_not_tested`, §7.3); before that rule it needs the designated secret itself to be active (409 `secret_missing` for a secret that was deleted, archived or disabled, round 5). The source card shows the comparison as `secret.testedVersionMatches` (§6.2.4). Cleared with `last_test_ok_at` by connect and disconnect. Added on 2026-11-29: comparing the secret's rotation time with the test time would have mixed the vault's clock with the application's. |
| `expires_at` | `timestamp tz` | yes | | Credential expiry (typed for Adapty; reported by the device for the Apple client secret). Since 2026-12-01 a DigitalOcean key needs it at connect (§8.11.2). |
| `late_after_hours` | `integer` | no | `36` | Hours without new data before "Gecikti". CHECK `between 1 and 744`. |
| `pull_local_time` | `text` | no | `'07:00'` | Server pull: daily local time in the finance time zone. CHECK `~ '^(0[4-9]\|10):[0-5][0-9]$'` (04:00–10:59, which never hits a DST gap). |
| `next_pull_at` | `timestamp tz` | yes | | Server pull deadline; null = nothing scheduled. |
| `failure_count` | `integer` | no | `0` | Consecutive failed pulls. |
| `last_attempt_at` | `timestamp tz` | yes | | |
| `last_success_at` | `timestamp tz` | yes | | Last accepted data (pull success or device batch). Drives "Gecikti". |
| `last_data_day` | `date` | yes | | Newest complete day received (window end of the last accepted batch). |
| `backfill_from` | `date` | yes | | Server pull: oldest day the owner asked for. |
| `backfill_cursor` | `date` | yes | | Server pull: oldest day pulled so far (backfill runs newest to oldest); null = not started. |
| `resend_from` | `date` | yes | | The oldest day still to be read again: a cursor in both modes. Set by the owner's re-read (`POST /sources/:id/resend`; moved from phase 3 to phase 1a on 2026-11-28 for the Small Business Program correction, §13.3), and since round 5 also for days a source still owes: a server-pull claim stores the first day of an outage longer than the regular window's 92 days (§8.4), and a device batch whose window starts after the first owed day opens it at that day (D1, §6.6.8); both log `business_finance.resend_requested` as the system, since round 6 with the owed range's last day as `to`, so the source card does not count days the re-read has not reached as covered (§7.2). Server pull: the next pulls re-read from it up to yesterday, oldest first (§8.4); only the pull's outcome write moves it, after the batches (keeping the earlier of a day the owner asked meanwhile and the claim's cursor), and clears it when the re-read is done. Device: read back through `resumeFromDay` (§9.8); `POST /device/ingest` first raises a cursor older than the 88-day floor (yesterday − 87 in the report days' zone) to the floor, then the batch writer moves it to the day after each accepted window that covers it and clears it once a window reaches the device's yesterday (§6.6.8). |
| `lease_token` | `uuid` | yes | | Server pull lease (§8.3). |
| `lease_expires_at` | `timestamp tz` | yes | | |
| `field_mapping` | `jsonb` | no | `'{}'` | Adapty mapping overrides (§8.8.3); validated by `adaptyFieldMappingSchema`. |
| `device_agent_id` | `uuid` FK `agents.id` set null | yes | | Device push: the agent bound to the device. |
| `environment_id` | `uuid` FK `environments.id` set null | yes | | Device push: the environment the agent is pinned to. |
| `device_id` | `uuid` FK `ai_account_hosts.id` set null | yes | | Device push: the device (display and the Apple guard, §7.4). |
| `expected_account_count` | `integer` | no | `1` | Device check until 2026-12-02: number of provider accounts the key may see. Since then not checked (any number passes, §9.5); still sent in the setup answer, where growth-pull 1.1.0 needs 1. CHECK `between 1 and 20`. |
| `scope_proof` | `jsonb` | yes | | Last accepted device check, normalized, no provider ids (§9.5). A server pull's last passing "Dene" keeps its normalized result here the same way (names, a currency, months and flags; never a key or an amount): AppsFlyer `appsflyer_app` (§8.9.2), AdMob `admob_app` (§8.10.3), DigitalOcean `digitalocean_projects` (§8.11.3), which each DigitalOcean pull also updates (§8.11.4). |
| `provider_app_id` | `text` | yes | | AppsFlyer (migration 0390, §8.9.2): the app id the owner typed (`id` + digits, at most 32 characters); since migration 0391 also AdMob's (`ca-app-pub-<digits>~<digits>`, §8.10.2); set on create, never changed; null for every other service. |
| `provider_project_names` | `text[]` | yes | | DigitalOcean (migration 0391, §8.11.2): the DigitalOcean project names the source books (1–10, each as DigitalOcean spells it); set on create, changed with `PATCH`; null for every other service. |
| `replaces_recurring_key` | `text` | yes | | DigitalOcean (migration 0391, §8.11.5): the manual recurring invoice the source replaces (a `servers:` recurring key, default `servers:digitalocean`; null = none). |
| `provider_currency` | `text` | yes | | Locked by the first batch (§6.6.7). |
| `provider_time_zone` | `text` | yes | | Locked by the first batch (Apple account time zone). |
| `connected_at` | `timestamp tz` | yes | | Last move to `connected`. |
| `disconnected_at` | `timestamp tz` | yes | | Last disconnect. |
| `archived_at` | `timestamp tz` | yes | | Archived sources accept nothing and are hidden. |
| `created_by_user_id` | `text` | yes | | |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_mode_check`, `_service_check`, `_connection_status_check`, `_secret_origin_check`,
`_service_mode_check` (`(service in ('adapty','meta_ads','google_ads','tiktok_ads','appsflyer','admob','digitalocean') and mode = 'server_pull') or (service in ('apple_ads','app_store_payouts') and mode = 'device_push') or (service in ('manual_expenses','manual_income') and mode = 'manual') or (service = 'paperclip_costs' and mode = 'internal')`; `appsflyer` since migration 0390, `admob` and `digitalocean` since 0391, which also adds both to `_service_check`),
`_provider_app_check` (0390: `(service = 'appsflyer') = (provider_app_id is not null) and (provider_app_id is null or (provider_app_id ~ '^id[0-9]+$' and char_length(provider_app_id) <= 32))`; 0391: `(service in ('appsflyer','admob')) = (provider_app_id is not null) and (provider_app_id is null or (service = 'appsflyer' and provider_app_id ~ '^id[0-9]+$' and char_length(provider_app_id) <= 32) or (service = 'admob' and provider_app_id ~ '^ca-app-pub-[0-9]{1,20}~[0-9]{1,20}$'))`),
`_provider_projects_check` (0391: `(service = 'digitalocean') = (provider_project_names is not null) and (provider_project_names is null or (cardinality(provider_project_names) between 1 and 10 and array_position(provider_project_names, null) is null and not ('' = any(provider_project_names)) and char_length(array_to_string(provider_project_names, '')) <= 1750))`),
`_replaces_recurring_check` (0391: `replaces_recurring_key is null or (mode = 'server_pull' and replaces_recurring_key ~ '^[a-z_]+:[a-z0-9-]{1,80}$')`; the `servers:` prefix and the DigitalOcean-only rule are the application's, §6.2.4),
`_secret_mode_check` (`secret_id is null or mode = 'server_pull'`), `_device_mode_check`
(`(device_agent_id is null and environment_id is null and device_id is null) or mode = 'device_push'`),
`_late_after_check`, `_pull_time_check`, `_expected_accounts_check`.

Indexes: unique `business_data_sources_company_key_uq (company_id, key)`;
unique `business_data_sources_company_service_project_uq (company_id, service, project_id) where archived_at is null and project_id is not null`;
unique `business_data_sources_company_app_uq (company_id, provider_app_id) where archived_at is null and provider_app_id is not null` (0390; AppsFlyer and, since 0391, AdMob apps);
unique `business_data_sources_company_digitalocean_uq (company_id) where service = 'digitalocean' and archived_at is null` (0391: one live DigitalOcean source per company);
`business_data_sources_next_pull_idx (next_pull_at) where mode = 'server_pull' and next_pull_at is not null`;
`business_data_sources_company_mode_idx (company_id, mode)`.

#### 2.3.9 `business_source_keys` (phase 1a): device public keys

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | Key id; sent as `X-Paperclip-Source-Key`. Not secret. |
| `company_id` | `uuid` FK cascade | no | | |
| `source_id` | `uuid` FK `business_data_sources.id` cascade | no | | The one source this key may write. |
| `setup_id` | `uuid` FK `business_device_setups.id` set null | yes | | Setup that registered it. A key made by rotation takes over the setup that held the old key (decided 2026-11-28, so check and re-check keep working after a rotation); null only when the old key had no setup. |
| `public_key_spki` | `text` | no | | ECDSA P-256 public key, SPKI PEM. |
| `fingerprint` | `text` | no | | `sha256` hex of the DER SPKI. |
| `state` | `text` | no | `'pending'` | `pending` (may call `check` only), `active` (all device routes), `revoked`. |
| `activated_at` | `timestamp tz` | yes | | |
| `revoked_at` | `timestamp tz` | yes | | |
| `revoked_reason` | `text` | yes | | `BUSINESS_SOURCE_KEY_REVOKE_REASONS`. |
| `replaced_by_key_id` | `uuid` FK self set null | yes | | Rotation successor. |
| `last_used_at` | `timestamp tz` | yes | | Updated on every accepted request (low volume, no debounce). |
| `created_at` | `timestamp tz` | no | `now()` | |

Checks: `_state_check`, `_revoked_reason_check`, `_revoked_check` (`(state = 'revoked') = (revoked_at is not null)`),
`_fingerprint_check` (`~ '^[0-9a-f]{64}$'`).
Indexes: unique `business_source_keys_fingerprint_uq (fingerprint)` (one device key is never shared by two sources,
plan §8.9 rule 4); unique `business_source_keys_source_active_uq (source_id) where state = 'active'`;
`business_source_keys_company_source_idx (company_id, source_id)`.

#### 2.3.10 `business_device_setups` (phase 1a): device setup sessions

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | Setup id (`node ~/growth-pull/growth-pull.mjs setup --setup <id>`, §9). |
| `company_id` | `uuid` FK cascade | no | | |
| `source_id` | `uuid` FK `business_data_sources.id` cascade | no | | |
| `agent_id` | `uuid` FK `agents.id` set null | yes | | The bound agent. |
| `environment_id` | `uuid` FK `environments.id` set null | yes | | The environment the agent is pinned to. |
| `device_id` | `uuid` FK `ai_account_hosts.id` set null | yes | | The device that environment resolves to. |
| `project_id` | `uuid` FK `projects.id` set null | yes | | Project of the setup task (the product the Mac ticks, Mac Fleet admission). |
| `issue_id` | `uuid` FK `issues.id` set null | yes | | The fixed setup task. |
| `recheck_issue_id` | `uuid` FK `issues.id` set null | yes | | The latest "Tekrar kontrol et" task (kept after it closes; a new re-check is refused while it is open). The setup view shows it as `recheckTask` (§6.2.6). |
| `status` | `text` | no | `'task_queued'` | `BUSINESS_DEVICE_SETUP_STATES`. |
| `started_by_user_id` | `text` | no | | Owner who pressed "Bu cihazda başlat". |
| `provider_public_key_pem` | `text` | yes | | Provider (Apple Ads API) public key, shown in step 3. Public. |
| `provider_key_fingerprint` | `text` | yes | | `sha256` hex of its DER SPKI. |
| `provider_key_reused` | `boolean` | yes | | The kit reused an existing provider key pair. |
| `device_key_id` | `uuid` FK `business_source_keys.id` set null | yes | | Device key registered by this setup; after a rotation, the new key (§9.7). |
| `kit` | `jsonb` | yes | | `{ name, version, sha256 }` as the kit reported it. |
| `failure_code` | `text` | yes | | Why the setup ended `failed`; null otherwise. Two writers only: a kit failure report stores the kit's code (`BUSINESS_DEVICE_KIT_FAILURE_CODES`: `node_missing`, `permission`, `key_unreadable`, `kit_mismatch`, `network`, `other`; growth-pull 1.1.0 sends only `permission`, `key_unreadable` and `other`), and since round 4 a refused keys report stores `device_provider_key_in_use` (another source of the company uses the provider key, §9.3). No CHECK constraint lists the values. |
| `last_check` | `jsonb` | yes | | Last check payload, normalized (§9.5). |
| `last_check_code` | `text` | yes | | `null` on pass, else a check code. |
| `last_check_at` | `timestamp tz` | yes | | |
| `provider_done_at` | `timestamp tz` | yes | | Owner pressed "Yaptım". |
| `activated_at` | `timestamp tz` | yes | | Check passed, key active. |
| `connected_at` | `timestamp tz` | yes | | First accepted batch. |
| `finished_at` | `timestamp tz` | yes | | Terminal state reached. |
| `expires_at` | `timestamp tz` | no | | `created_at + 7 days`; a setup that has not activated reads as `expired` past it, while an `active` one never expires (§7.4.5, round 5). |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_status_check`, `_fingerprint_check` (`provider_key_fingerprint is null or ~ '^[0-9a-f]{64}$'`).
Indexes: unique `business_device_setups_source_open_uq (source_id) where status in ('task_queued','keys_reported','provider_done','check_failed','active')`;
`business_device_setups_company_source_idx (company_id, source_id)`.

#### 2.3.11 `business_decision_links` (phase 1b): finance work ↔ decision card

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `kind` | `text` | no | | `budget_request`, `budget_overrun`, `campaign_stop`, `connection_request`. |
| `interaction_id` | `uuid` FK `issue_thread_interactions.id` cascade | yes | | The card; null only between link insert and card creation (§10.1). |
| `issue_id` | `uuid` FK `issues.id` set null | yes | | Host task. |
| `budget_id` | `uuid` FK `business_budgets.id` set null | yes | | `budget_request`: the requested budget. |
| `area_id` | `uuid` FK `business_areas.id` set null | yes | | `budget_overrun` (and `budget_request` for display). |
| `roadmap_item_id` | `uuid` FK `roadmap_items.id` set null | yes | | Campaign budget requests; stop cards of Paperclip campaigns. |
| `month` | `text` | yes | | `budget_overrun` and area `budget_request`. |
| `business_campaign_id` | `uuid` FK `business_campaigns.id` set null | yes | | `campaign_stop`. |
| `source_id` | `uuid` FK `business_data_sources.id` set null | yes | | `connection_request`: existing source, if any. |
| `requested_service` | `text` | yes | | `connection_request`: service asked for. |
| `requested_project_id` | `uuid` FK `projects.id` set null | yes | | `connection_request`: product asked for. |
| `details` | `jsonb` | no | `'{}'` | Numbers frozen when the card opened, applied by the answer hook (overrun: `{ planCents, forecastCents, overByCents, newAmountCents }`; stop: `{ verdict, ratio60, monthSpendCents }`). |
| `state` | `text` | no | `'open'` | `open`, `approved`, `rejected`, `changes_requested`, `expired`, `cancelled`. |
| `opened_by_actor_type` | `text` | no | | `user` or `agent`. |
| `opened_by_id` | `text` | no | | User id or agent id. |
| `outcome_at` | `timestamp tz` | yes | | |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_kind_check`, `_state_check`, `_month_check`, `_opened_by_check`.
Indexes:
- unique `business_decision_links_interaction_uq (interaction_id) where interaction_id is not null`
- unique `business_decision_links_budget_open_uq (company_id, budget_id) where kind = 'budget_request' and state = 'open'`
- unique `business_decision_links_overrun_uq (company_id, area_id, month) where kind = 'budget_overrun' and state in ('open','approved','rejected','changes_requested')` (one overrun card per area and month, plan §9.4; an expired or cancelled one may be reopened)
- unique `business_decision_links_stop_open_uq (company_id, business_campaign_id) where kind = 'campaign_stop' and state = 'open'`
- unique `business_decision_links_connection_open_uq (company_id, requested_service, requested_project_id) where kind = 'connection_request' and state = 'open'`
- `business_decision_links_company_kind_state_idx (company_id, kind, state)`

As built in phase 1b (round 7, 2026-11-29): a card opens in one transaction (§10.1), so `interaction_id` is null only
inside it. `details` holds more than the first design listed: an overrun card freezes the four fields above plus
`planBudgetId`, `planMonth`, `carriedOverFrom`, `spentCents`, `spentPercent`, `fillDay`, `filled`, `paceCentsPerDay`,
`dataThroughDay`, `missingDays` and `asOfDay`; a budget request stores `{ currentPlanCents, currentPlanBudgetId,
carriedOverFrom }`; a connection request stores `{ flow, deviceName }`. A budget request's link carries `area_id` and
`month` too, so the area's open cards are found without its budget. Deleting a host task deletes its interaction and,
through the `interaction_id` cascade, the link; so the issue routes refuse to delete an open card's host task (decision A
of the phase-1b review, 2026-11-29; §10.1), and a budget left `requested` with no open link (a delete that bypassed the
routes) goes back to a draft on the next finance read (§10.6).

As built in phase 2 (round 10, `stop-cards.ts`, `stop-decisions.ts`): a stop card's link carries `business_campaign_id`,
`area_id` (the campaign's mapped area, else the area of its newest ad spend row), `roadmap_item_id` (the campaign's
Paperclip campaign) and `month` (the month of the last complete day), and `details` freezes `verdict`, `ratio60`,
`monthSpendCents`, `month`, `asOfDay`, `projectId`, `verdictDays`, `verdictRatio`, `targetRatio`, `borderlineRatio`,
`ratios` (`d7`, `d30`, `d60`), `paybackDay`, `paidSubscribers`, `costPerSubscriberCents`, `lifetimeSpendCents`,
`startDay`, `ageDays` and `otherCampaigns` (`[{ campaignId, costPerSubscriberCents }]`, at most three profitable
campaigns of the same product, cheapest first), plus `last30SpendCents`, the spend of the 30 complete days
`asOfDay − 29` … `asOfDay`, which the card's monthly clause reads (decision 5 of round 11, §10.4; a card frozen before
the field existed has none). The answer hook adds `answer` (`stop` or `keep`) and, for `keep`, `reopenAfter` (the
answer time + 14 days, §10.6). A budget request's `evidence.campaigns[]` (§2.3.3) gains the optional `ratios`,
`paybackDay`, `paidSubscribers` and `costPerSubscriberCents` from the same numbers (§10.2).

As built in round 12 (`campaign-budgets.ts`): a Paperclip campaign's own budget request links `budget_id` and
`roadmap_item_id` (no area, no month), and `details` holds `{ currentPlanCents, currentPlanBudgetId }` (the approved
campaign budget when the card opened, else null).

#### 2.3.12 `business_fx_rates` (phase 1b): daily exchange rates typed by the owner

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `day` | `date` | no | | |
| `currency` | `text` | no | | ISO 4217, not `USD`. |
| `usd_per_unit` | `numeric(24,12)` | no | | USD for one unit of `currency`. CHECK `> 0`. |
| `source` | `text` | no | `'manual'` | `BUSINESS_FX_RATE_SOURCES` (only `manual`; no outside FX service). |
| `entered_by_user_id` | `text` | yes | | |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_currency_check` (`~ '^[A-Z]{3}$' and currency <> 'USD'`), `_rate_check`, `_source_check`.
Indexes: unique `business_fx_rates_company_currency_day_uq (company_id, currency, day)`.

#### 2.3.13 `business_month_closes` (phase 3): month close

| Column | Drizzle type | Null | Default | Purpose |
|---|---|---|---|---|
| `id` | `uuid` PK | no | random | |
| `company_id` | `uuid` FK cascade | no | | |
| `month` | `text` | no | | |
| `state` | `text` | no | `'open'` | `open` or `closed`. A reopened month goes back to `open` and keeps its history. |
| `checklist` | `jsonb` | no | `'{}'` | Snapshot at close: sources complete, invoices entered, store reports, in-app ads final. |
| `store_reports` | `jsonb` | no | `'{}'` | Store payout reports per source: `Record<sourceId, { receivedAt, currency, lines: Array<{ category, amountCents, country? }> }>` (§6.6.6). |
| `dismissed_reminders` | `jsonb` (`string[]`) | no | `'[]'` | Recurring keys the owner marked "Girildi say" for this month. |
| `diff` | `jsonb` | no | `'[]'` | Estimated vs final per line at close. |
| `summary` | `jsonb` | no | `'{}'` | Month summary saved with the close. |
| `closed_at` | `timestamp tz` | yes | | |
| `closed_by_user_id` | `text` | yes | | |
| `reopened_at` | `timestamp tz` | yes | | |
| `reopened_by_user_id` | `text` | yes | | |
| `reopen_reason` | `text` | yes | | (≤ 500). |
| `created_at`, `updated_at` | `timestamp tz` | no | `now()` | |

Checks: `_month_check`, `_state_check`, `_closed_check` (`state <> 'closed' or closed_at is not null`).
Indexes: unique `business_month_closes_company_month_uq (company_id, month)`.

As built in phase 3 (round 14, `month-close.ts`): the month row is created open by the first dismissal or close of the
month, under the company's month lock (and by a store report for it, §6.6.6 step 9); a reopen never creates one.
`checklist` stores the four public parts of `BusinessMonthClose.checklist` plus `finalizedEntryIds`, the ids of the
rows a person typed that this close turned final (a reopen turns back exactly those; never sent). `diff` stores the five lines at close, and `summary`
a `BusinessMonthCloseSummary` (§6.5): the P&L after the close with the previous month's profit, the marketing spend with
`areaCount` and `areasOver` from the budget loader, Getiri's verdict counts as of the read, and the subscribers at the
month's start and end; a part without data is left out. A reopen sets `state = 'open'`, `reopened_at`,
`reopened_by_user_id` and `reopen_reason` and keeps `closed_at` as history, but `GET` sends `closedAt` only while the
month is closed and `reopenedAt` always.

### 2.4 Shared enumerations (`packages/shared/src/business-finance/`)

Every enumeration is an `as const` array (or a record with metadata) with a derived union type. The database
CHECK constraints list exactly these values. Turkish labels live in `finance.json`; the server's Turkish card
texts use the same words. The enumerations are in `constants.ts`, except the device constants of §2.4.4 (key and setup
states, check and kit codes, allowed roles, headers, schedule, kit command, step notes and the setup expiry), which are
in `device.ts`; the settings defaults are in `settings.ts`. All are public through the `business-finance.ts` barrel
(§1.4).

#### 2.4.1 Areas and budgets

```ts
export const BUSINESS_AREA_CHANNELS = ["apple_ads", "meta", "google_ads", "tiktok", "creative", "store_page", "content", "other"] as const;
export const BUSINESS_AD_CHANNELS = ["apple_ads", "meta", "google_ads", "tiktok", "other"] as const;   // channels whose spend is `ad_spend`
export const BUSINESS_AREA_STATUSES = ["draft", "active", "archived"] as const;
export const BUSINESS_AREA_RETURN_MEASURES = ["campaign", "total_method", "not_measured"] as const;
export const BUSINESS_AREA_DEFAULT_RETURN_MEASURE = { apple_ads: "campaign", meta: "campaign", google_ads: "campaign", tiktok: "campaign",
  other: "campaign", creative: "not_measured", store_page: "total_method", content: "total_method" } as const;
export const BUSINESS_BUDGET_STATUSES = ["draft", "requested", "approved", "rejected", "superseded"] as const;
export const BUSINESS_BUDGET_PACE_STATUSES = ["on_track", "will_exceed", "under", "not_started", "no_budget"] as const;
//   tr: Yolunda, Aşacak, Altında, Başlamadı, Bütçe yok
export const BUSINESS_BUDGET_UNDER_RATIO = "0.80";          // §4.3: forecast below 80% of plan = "Altında"
export const BUSINESS_REQUEST_RESULTS = ["met", "partial", "missed", "running", "not_started", "not_evaluated"] as const;
//   tr: Tuttu, Kısmen, Tutmadı, Sürüyor, Başlamadı, Ölçülmedi
```

#### 2.4.2 Category ↔ area channel

```ts
export const BUSINESS_CATEGORY_AREA_CHANNELS = {
  ad_spend: BUSINESS_AD_CHANNELS, creative: ["creative"], store_page: ["store_page"], content: ["content"],
} as const;
```

#### 2.4.3 Ledger

```ts
export const BUSINESS_LEDGER_DIRECTIONS = ["income", "expense"] as const;
export const BUSINESS_LEDGER_ENTRY_KINDS = ["source", "manual", "replacement", "close_adjustment", "prior_period_adjustment"] as const;
export const BUSINESS_SUBSCRIPTION_KINDS = ["new", "renewal"] as const;
export const BUSINESS_ACQUISITIONS = ["ad", "organic", "unknown"] as const;   // tr: Reklamla, Reklamsız, Belirsiz
export const BUSINESS_CERTAINTIES = ["estimated", "final"] as const;          // tr: Tahmini, Kesin
export const BUSINESS_WRITER_KINDS = ["user", "device", "pull", "system"] as const;

export const BUSINESS_LEDGER_CATEGORIES = {
  // income: the subscription group sums to "Abonelikten elinize geçen" (plan §5.2)
  customers_paid:   { direction: "income",  sign: 1,  pnlGroup: "subscription",  subscription: true,  manual: false, tr: "Müşterilerin ödediği" },
  store_tax:        { direction: "income",  sign: -1, pnlGroup: "subscription",  subscription: true,  manual: false, tr: "Mağazanın kestiği vergi" },
  refunds:          { direction: "income",  sign: -1, pnlGroup: "subscription",  subscription: true,  manual: false, tr: "İadeler" },
  store_commission: { direction: "income",  sign: -1, pnlGroup: "subscription",  subscription: true,  manual: false, tr: "Mağaza payı" },
  in_app_ads:       { direction: "income",  sign: 1,  pnlGroup: "in_app_ads",    manual: true,  tr: "Uygulama içi reklam geliri" },
  other_income:     { direction: "income",  sign: 1,  pnlGroup: "other_income",  manual: true,  tr: "Diğer gelir" },
  // expense (stored positive; shown with a minus sign in Kayıtlar)
  ad_spend:         { direction: "expense", sign: 1,  pnlGroup: "marketing",     marketing: true, manual: true, tr: "Reklam harcaması" },
  creative:         { direction: "expense", sign: 1,  pnlGroup: "marketing",     marketing: true, manual: true, tr: "Kreatif üretim" },
  store_page:       { direction: "expense", sign: 1,  pnlGroup: "marketing",     marketing: true, manual: true, tr: "Mağaza sayfası çalışması" },
  content:          { direction: "expense", sign: 1,  pnlGroup: "marketing",     marketing: true, manual: true, tr: "İçerik ve influencer" },
  servers:          { direction: "expense", sign: 1,  pnlGroup: "servers",       manual: true, tr: "Sunucular" },
  tools:            { direction: "expense", sign: 1,  pnlGroup: "tools",         manual: true, tr: "Araçlar" },
  subscriptions:    { direction: "expense", sign: 1,  pnlGroup: "tools",         manual: true, tr: "Abonelikler" },
  salaries:         { direction: "expense", sign: 1,  pnlGroup: "salaries",      manual: true, switch: "includeSalaries",   tr: "Maaşlar" },
  fixed_other:      { direction: "expense", sign: 1,  pnlGroup: "fixed_other",   manual: true, switch: "includeFixedCosts", tr: "Diğer sabit giderler" },
  other_expense:    { direction: "expense", sign: 1,  pnlGroup: "other_expense", manual: true, tr: "Diğer giderler" },
} as const;
export type BusinessLedgerCategory = keyof typeof BUSINESS_LEDGER_CATEGORIES;

// P&L line order. `ai_agents` is virtual: it is read from cost_events (H8) and has no ledger category.
export const BUSINESS_PNL_INCOME_GROUPS = ["subscription", "in_app_ads", "other_income"] as const;
export const BUSINESS_PNL_EXPENSE_GROUPS = ["marketing", "servers", "ai_agents", "tools", "salaries", "fixed_other", "other_expense"] as const;
//   tr: Pazarlama, Sunucular, Yapay zekâ ve ajanlar, Araçlar ve abonelikler, Maaşlar, Diğer sabit giderler, Diğer giderler
```

- `store_tax`, `refunds` and `store_commission` are stored as **negative** amounts (plan §9.2); every other
  category is stored positive. Close and prior-period adjustments are signed deltas of any category.
- **Excluded unless a settings switch is on:** `salaries` (`include_salaries`) and `fixed_other`
  (`include_fixed_costs`). Their rows are stored either way; the P&L, the product table, the six months and the
  cross-company summary leave them out while the switch is off. Every other category always counts (plan §5.3,
  §11 item 1). When on, they are shown only to the owner (they are P&L lines, which only the owner sees).
- **Manual entry** (`manual: true`) is allowed for every category except the four subscription categories, which
  come from sources and from close adjustments only.
- `subscription_kind` and `acquisition` are set only on the four subscription categories (`subscription: true`).

#### 2.4.4 Sources, keys and setups

```ts
export const BUSINESS_SOURCE_MODES = ["server_pull", "device_push", "manual", "internal"] as const;
export const BUSINESS_SOURCE_SERVICES = {
  adapty:            { mode: "server_pull", phase: "1a", perProduct: true,  tr: "Adapty" },
  apple_ads:         { mode: "device_push", phase: "1a", perProduct: true,  tr: "Apple Ads" },
  manual_expenses:   { mode: "manual",      phase: "1b", perProduct: false, tr: "Sunucu, araç ve abonelik giderleri" },
  manual_income:     { mode: "manual",      phase: "1b", perProduct: false, tr: "Uygulama içi reklam geliri" },
  paperclip_costs:   { mode: "internal",    phase: "1b", perProduct: false, tr: "Yapay zekâ ve ajan maliyeti" },
  app_store_payouts: { mode: "device_push", phase: "3",  perProduct: true,  tr: "Mağaza ödeme raporu" },
  meta_ads:          { mode: "server_pull", phase: "3",  perProduct: true,  tr: "Meta" },
  google_ads:        { mode: "server_pull", phase: "3",  perProduct: true,  tr: "Google Ads" },
  tiktok_ads:        { mode: "server_pull", phase: "3",  perProduct: true,  tr: "TikTok" },
} as const;
export const BUSINESS_SOURCE_CONNECTION_STATES = ["not_connected", "setting_up", "connected", "error"] as const;   // stored
export const BUSINESS_SOURCE_DISPLAY_STATUSES = ["not_connected", "setting_up", "connected", "late", "error", "expiring"] as const;
//   tr: Bağlı değil, Kuruluyor, Bağlı, Gecikti, Hata, Süresi doluyor (plan §8.8)
export const BUSINESS_SOURCE_ERROR_CODES = [
  "auth_rejected", "secret_missing", "secret_inactive", "binding_missing", "secret_shared",
  "key_read_failed", "fx_rate_missing", "rate_limited", "provider_unavailable", "bad_request", "response_shape", "response_too_large",
  "currency_changed", "timezone_changed", "credential_expired",
  "scope_too_broad", "account_count", "read_failed", "key_revoked",
] as const;
export const BUSINESS_SOURCE_PROVIDES = {
  adapty: {
    ledger: ["customers_paid", "store_tax", "refunds", "store_commission"],
    measures: ["installs", "trials_started", "new_paid_subscribers", "active_paid_subscribers", "expired_subscribers",
               "refund_count", "trials_started_by_install", "new_paid_by_install", "screen_revenue_net", "screen_revenue_gross"],
    campaigns: false, cohorts: true, storeReport: false,
  },
  apple_ads: { ledger: ["ad_spend"], measures: ["ad_impressions", "ad_taps", "ad_installs", "ad_tap_installs"], campaigns: true, cohorts: false, storeReport: false },
  app_store_payouts: { ledger: [], measures: [], campaigns: false, cohorts: false, storeReport: true },
  // phase 3 ad channels: same shape as apple_ads
} as const;
export const BUSINESS_SOURCE_KEY_STATES = ["pending", "active", "revoked"] as const;
export const BUSINESS_SOURCE_KEY_REVOKE_REASONS = ["disconnected", "rotated", "superseded", "setup_cancelled", "leak_suspected", "source_archived"] as const;
export const BUSINESS_SECRET_ORIGINS = ["created", "selected"] as const;
export const BUSINESS_DEVICE_SETUP_STATES = ["task_queued", "keys_reported", "provider_done", "check_failed", "active",
  "connected", "failed", "cancelled", "expired", "superseded"] as const;
export const BUSINESS_DEVICE_SETUP_OPEN_STATES = ["task_queued", "keys_reported", "provider_done", "check_failed", "active"] as const;
export const BUSINESS_DEVICE_CHECK_CODES = ["scope_too_broad", "account_count", "read_failed"] as const;   // no exit-address check (owner, 2026-11-15); account_count no longer produced (owner, 2026-12-02)
export const BUSINESS_DEVICE_KIT_FAILURE_CODES = ["node_missing", "permission", "key_unreadable", "kit_mismatch", "network", "other"] as const;
export const BUSINESS_DEVICE_ALLOWED_ROLES = { apple_ads: ["API Read Only", "API Account Read Only", /* … 12 names, read and write roles */] } as const;  // sent to the kit (allowedRoles); the check accepts any role (owner, 2026-12-02)
export const BUSINESS_DEVICE_READ_ONLY_ROLES = { apple_ads: ["API Read Only", "API Account Read Only", "Limited Access: API Read Only", "Read Only", "Limited Access: Read Only"] } as const;  // only for the "Yazma yetkisi" line
export const BUSINESS_DEVICE_HEADERS = { keyId: "X-Paperclip-Source-Key", timestamp: "X-Paperclip-Timestamp",
  nonce: "X-Paperclip-Nonce", signature: "X-Paperclip-Signature" } as const;
export const BUSINESS_DEVICE_SIGNATURE_VERSION = "PCF1";
export const BUSINESS_DEVICE_MAX_SKEW_SECONDS = 300;
export const BUSINESS_DEVICE_SCHEDULE_UTC = "05:00";
export const BUSINESS_DEVICE_BACKFILL_DAYS = 88;
export const BUSINESS_DEVICE_KIT_COMMAND = "node ~/growth-pull/growth-pull.mjs";   // the kit's invocation on the Mac (task texts, configure command)
export const BUSINESS_DEVICE_STEP_NOTES = ["reused"] as const;   // a setup step done earlier on this device (§9.12)
export const BUSINESS_SETUP_EXPIRES_DAYS = 7;   // only setups that have not activated expire (§7.4.5)
export const BUSINESS_FX_RATE_SOURCES = ["manual"] as const;
```

`BUSINESS_SOURCE_PROVIDES.apple_ads.measures` lists `ad_tap_installs` (kit contract version 3, §2.4.5), so an Apple batch
that carries tap installs passes the batch writer's row check (§6.6.3), while an Adapty batch with them is refused.
`BUSINESS_CREATABLE_SOURCE_SERVICES` (`adapty`, `apple_ads`, and since 2026-11-30 `appsflyer`) names the services
`POST /sources` accepts; the others answer 422 `service_not_available`. AppsFlyer (§8.9) adds the service
`appsflyer: { mode: "server_pull", phase: "3", perProduct: true, tr: "AppsFlyer" }`, the error code `app_not_found`
(permanent), `BUSINESS_SOURCE_PROVIDES.appsflyer` (no ledger category, no measure, `attribution: true`) and
`businessSourceCarriesMoney` (a service whose batches carry ledger rows or a store report; §8.9.6). AdMob and
DigitalOcean (2026-12-01, §8.10, §8.11) add the services `admob: { mode: "server_pull", phase: "3", perProduct: true,
tr: "AdMob" }` and `digitalocean: { mode: "server_pull", phase: "3", perProduct: false, tr: "DigitalOcean" }`, both
creatable (`BUSINESS_CREATABLE_SOURCE_SERVICES` is now `adapty`, `apple_ads`, `appsflyer`, `admob`, `digitalocean`);
`BUSINESS_SOURCE_PROVIDES.admob` (`ledger: ["in_app_ads"]`) and `.digitalocean` (`ledger: ["servers"]`), with no
measure, campaign, cohort or store report, so both carry money; the error code `project_not_found` (permanent, given by
DigitalOcean's "Dene" only); `BUSINESS_SOURCE_REPORT_TIME_ZONES = { appsflyer: "UTC", admob: "America/Los_Angeles",
digitalocean: "UTC" }` with `businessSourceReportTimeZone(service)` (null = the finance time zone), which activation
reads for its history range instead of AppsFlyer's special case (the pull reads each provider's own `reportTimeZone`);
and `businessSourceFeedsReturns(service)`: true for campaigns, cohorts, a store report or a subscription or marketing
ledger category (Adapty, Apple Ads, the store payout report), which Getiri's source list reads instead of
`businessSourceCarriesMoney`, so in-app ad income and server cost stay off it (§8.10.6).

#### 2.4.5 Measures and returns

```ts
export const BUSINESS_MEASURE_METRICS = {
  ad_impressions:            { unit: "count",     basis: "day" },
  ad_taps:                   { unit: "count",     basis: "day" },
  ad_installs:               { unit: "count",     basis: "day" },   // Apple total_installs (tap + view)
  ad_tap_installs:           { unit: "count",     basis: "day" },   // Apple tap_installs; the funnel's tap → install step
  installs:                  { unit: "count",     basis: "day" },
  trials_started:            { unit: "count",     basis: "day" },
  new_paid_subscribers:      { unit: "count",     basis: "day" },
  active_paid_subscribers:   { unit: "count",     basis: "snapshot" },   // end of day; never summed over days
  expired_subscribers:       { unit: "count",     basis: "day" },
  refund_count:              { unit: "count",     basis: "day" },
  trials_started_by_install: { unit: "count",     basis: "install_day" },
  new_paid_by_install:       { unit: "count",     basis: "install_day" },
  screen_revenue_net:        { unit: "usd_cents", basis: "day" },        // attribution view only, never in the P&L
  screen_revenue_gross:      { unit: "usd_cents", basis: "day" },
} as const;
export const BUSINESS_MEASURE_UNITS = ["count", "usd_cents"] as const;
export const BUSINESS_RETURN_AGES = [7, 14, 21, 30, 45, 60] as const;
export const BUSINESS_LONG_TERM_AGES = [120, 180, 270, 365] as const;
export const BUSINESS_COHORT_SCOPES = ["campaign", "organic", "all"] as const;
export const BUSINESS_RETURN_LOOKBACK_DAYS = 120;
export const BUSINESS_VERDICTS = ["profitable", "borderline", "losing", "early"] as const;   // tr: Kârlı, Sınırda, Zararda, Erken
export const BUSINESS_STOP_CARD_COOLDOWN_DAYS = 14;
```

`ad_tap_installs` was added on 2026-11-28 (kit contract version 3): a device row keeps `installs` = Apple's total
installs (`ad_installs`) and may add `tapInstalls` (`ad_tap_installs`); the funnel's tap → install step uses tap installs
when present (§4.7).

#### 2.4.6 Cards, month close, roles, limits

```ts
export const BUSINESS_DECISION_LINK_KINDS = ["budget_request", "budget_overrun", "campaign_stop", "connection_request"] as const;
export const BUSINESS_DECISION_LINK_STATES = ["open", "approved", "rejected", "changes_requested", "expired", "cancelled"] as const;
export const BUSINESS_MONTH_CLOSE_STATES = ["open", "closed"] as const;
export const BUSINESS_FINANCE_ROLES = ["owner", "marketing_decider", "agent_reader", "none"] as const;
export const BUSINESS_PULL_DEFAULT_LOCAL_TIME = "07:00";
export const BUSINESS_RESEND_DAYS = 7;
export const BUSINESS_SOURCE_LATE_AFTER_HOURS = 36;
export const BUSINESS_EXPIRY_WARNING_DAYS = 14;
export const BUSINESS_INGEST_LIMITS = { windowMaxDays: 31, maxPastDays: 400, ledgerRows: 5_000, measureRows: 20_000,
  campaignRows: 5_000, cohortRows: 20_000, storeReportLines: 2_000, deviceBodyBytes: 2_000_000, deviceRows: 28_000 } as const;
//   deviceRows (round 5): rows of one device batch (§6.6.9); a 2 MB body holds at most 27,775 of the smallest valid row
//   campaignRows (round 6, was 500): campaigns one batch may name, the device's list and the writer's plan alike; more
//   answer a coded 422 `ingest_rows_invalid` (list `campaigns`), never a 400 without a code
export const BUSINESS_FINANCE_FEATURES = { returns: true, campaignMoney: true, monthClose: true, cash: true, longTerm: true } as const;
//   flipped to true by the PR that ships each phase; the UI hides tabs whose feature is false (phase 3 on since round 14)
```

Phase 2 (rounds 10 and 11, 2026-11-29) turns `returns` and `campaignMoney` on. `returns` gives owners the Getiri tab
and marketing deciders `["budget", "returns"]` in `GET /access`, makes `mapCampaigns` and `openStopCard` possible
(§6.2.1), shows every phase-2 element of §11.3, and starts the pull's cohort and funnel reads, whose `returnsReads`
option defaults to it (§8.3); `campaignMoney` shows the campaign "Para" tab (§11.1). Tests that check the hidden state
of a later phase now use `monthClose`, `cash` and `longTerm` (decision 8 of round 11), and phase-1 tests that need the
returns-off state pass an explicit features object. Round 12 checked `campaignMoney` on: `GET /access` passes it
through as `features.campaignMoney` (no other server code reads it), `business-finance-access.test.ts` expects
`returns` and `campaignMoney` true and the phase-3 flags false, and the UI reads it in `campaignMoneyTabVisible`,
Getiri's Paperclip link and, since round 12, Bütçe's Paperclip campaign link (§11.1).

Phase 3 (round 14, 2026-11-29; kept on by decision 1 of round 15, so phase 3 ships with this build) turns `monthClose`,
`cash` and `longTerm` on. `GET /access` gives owners the tabs `overview`, `budget`, `returns`, `cash`, `entries`,
`sources` and `settings` (marketing deciders still `["budget", "returns"]`); `cash` shows Nakit, `monthClose` the Ay
kapanışı page and its links on Genel bakış, Kaynaklar and Nakit, and the entry dialog's correction mode, and `longTerm`
the "60 günden sonrası" page and Getiri's link to it (§11.3). On the server, `GET /access` reads `cash` for the owner's
tab, and the production Adapty reader makes the long-term cohort reads while `longTerm` is on
(`adaptyReturnsReader({ longTerm })`, §8.8.2); the phase-3 routes themselves read no phase-3 flag (the close's summary
takes Getiri's verdict counts only while `returns` is on). `business-finance-access.test.ts` expects every
flag true and the owner's `cash` tab; tests that need a phase off pass an explicit features object.

---

## 3. Money and time

### 3.1 Representation

- Every amount is a **cents string with 7 decimals** in `numeric(24,7)`, canonical form from
  `unitsToCents` (`packages/shared/src/money.ts`): 26.110 $ is `"2611000.0000000"`. All arithmetic uses
  `bigint` units (1 unit = 10⁻⁷ cent, `MONEY_SCALE`); no floating point touches a stored amount.
- For a non-USD amount, "cents" means **hundredths of that currency's major unit**, whatever the currency's
  minor-unit count (one thousand JPY is `"100000.0000000"`, one and a half KWD is `"150.0000000"`). Rates are "USD per one
  major unit", so the factor 100 cancels in conversion.
- The API transports amounts as cents strings, **ratios** ("her 1 $ kaç $") as decimal strings with 4
  decimals (`"1.2923"`), **percents** as decimal strings (`"43"`, `"1.2"`), counts as numbers, days as
  `"YYYY-MM-DD"`, months as `"YYYY-MM"`. The UI formats; the server never sends display strings, except card
  texts (§10), which are stored in the card.

**Money at the response edge** (a phase-1b follow-up built in round 10; decision 1 of round 11 keeps the canonical
form): every money field of a finance response leaves in the canonical 7-decimal form above (`"300000.0000000"`, never
a trimmed `"300000"`), through `businessFinanceMoneyResponses` (`server/src/services/business-finance/response-money.ts`),
which wraps `res.json` once per response with the shared `normalizeCents`. A field is money by its name, the API's
naming rule: `cents`, `…Cents` or `…CentsPerDay`, at any depth of the body; only strings that read as a decimal number
are rewritten, so null, numbers, ratios, percents and rates keep their value, and a value out of range is sent as it is.
It catches what is not canonical already: amounts stored in jsonb by an older build (card evidence, link details,
expected effects), a hand-written `"0"`, another scale from a SQL expression. It covers successes and refusals of every
company and `/me` finance route: `businessFinanceRoutes` installs it on both finance roots
(`/companies/:companyId/business-finance` and `/me/business-finance`), which every company finance router mounted after
it in `app.ts` shares, and since round 11 every other company finance router installs it next to `noStore` on its own
paths too (key entry, device setup, areas, ledger, budgets, cards, summaries, returns, campaigns, stops, campaign
money), so no route depends on the mount order; `business-finance-money-coverage.test.ts` lists every finance router
file, so a new one cannot skip it. The signed device routes, mounted before it, carry no money field.

### 3.2 Helpers

Reused from `packages/shared/src/money.ts`: `centsToUnits`, `unitsToCents`, `normalizeCents`, `addCents`,
`subtractCents`, `compareCents`, `usdToCents`. New in the shared module (§1.4): `dayDiff` and `addDays` in
`business-finance/time.ts`, the others in `business-finance/money.ts` (`roundDiv` is defined with the other bigint
helpers in `business-finance/internal/decimal.ts` and made public through `money.ts`):

| Helper | Signature | Rule |
|---|---|---|
| `roundDiv` | `(numerator: bigint, denominator: bigint) => bigint` | Integer division rounded half away from zero (the rounding money.ts uses). Every helper below rounds once, through this. |
| `majorToCents` | `(major: string) => string` | `^\d{1,12}(\.\d{1,6})?$` major-unit decimal → cents (`unitsToCents(centsToUnits(major) * 100n)`); refuses anything else. |
| `multiplyCentsByRate` | `(cents: MoneyInput, rate: string) => string` | `rate` has at most 12 decimals; `roundDiv(units × rateScaled, 10¹²)`. FX conversion. |
| `scaleCents` | `(cents: MoneyInput, numerator: bigint, denominator: bigint) => string` | `roundDiv(units × numerator, denominator)`; used for pace × remaining days ÷ 7. |
| `ratio` | `(numerator: MoneyInput, denominator: MoneyInput, places = 4) => string \| null` | Exact rational rounded once to `places`; `null` when the denominator is 0. |
| `compareDecimal` | `(a: string, b: string) => -1 \| 0 \| 1` | Exact comparison of decimal strings (thresholds, ratios). |
| `percent` | `(part: MoneyInput \| number, whole: MoneyInput \| number, places = 0) => string \| null` | `part ÷ whole × 100`, rounded once; `null` when `whole` is 0. |
| `roundCentsTo` | `(cents: MoneyInput, step: "cent" \| "dollar" \| "hundred_dollars") => string` | Display rounding of an amount (whole dollars for totals, hundreds for "yaklaşık" estimates). |
| `dayDiff` / `addDays` | `(a: Day, b: Day) => number` / `(day: Day, n: number) => Day` | Calendar arithmetic on `date` strings (UTC-free). |

Display rounds the transported 4-decimal ratio string once more (two decimals). That double rounding can differ
from the exact value only at a boundary such as `x.xx4999…`; it is accepted and documented.

Adapty has no store-tax or commission field (Phase 0, 2026-11-28); the provider derives both per country and day on
`bigint` units (`server/src/services/business-finance/providers/adapty-tax.ts`): tax =
`roundDiv(revenue × (proceeds − net_revenue), proceeds)`, rounded once to whole cents (0 when
proceeds are 0), and commission = revenue − tax − net_revenue exactly, so tax + commission + net revenue = revenue in
every country. A day's tax is the sum over its countries (§8.8.2).

### 3.3 Formatting (Turkish and English)

| Helper | tr | en |
|---|---|---|
| `formatMoneyCents(cents, { locale, decimals: 0 \| 2, sign?: "auto" \| "always" })` | `26.110 $`, `44,10 $`, `−2.400 $`, `+1.500 $` | `$26,110`, `$44.10`, `−$2,400`, `+$1,500` |
| `formatRatio(ratio \| null, { locale })` | `1,29 $` (`—` for null) | `$1.29` |
| `formatPercent(value \| null, { locale, sign? })` | `%43`, `%1,2`, `+%11` | `43%`, `1.2%`, `+11%` |
| `formatCount(n, { locale, sign? })` | `1.842`, `+1.040`, `−820` | `1,842`, `+1,040`, `−820` |
| `formatThousands(cents, { locale })` | `26,1` (caption "Rakamlar bin dolar.") | `26.1` ("Amounts in thousands of dollars.") |
| `formatDayShort(day, locale)` / `formatMonthLabel(month, locale)` / `formatPeriodLabel(month, asOfDay, locale)` | `27 Kas` / `Kasım 2026` / `Kasım 2026 · 1–27 Kas` | `Nov 27` / `November 2026` / `November 2026 · Nov 1–27` |
| `formatMonthName(month, locale)` / `formatDayLong(day, locale)` (phase 1b, card sentences: "{Ay} bütçesi", "{gün} tarihinde") | `Kasım` / `30 Kasım` | `November` / `November 30` |
| `formatMonthShort(month, locale)` / `formatDayRange(from, to, locale)` | `Kas` / `26–27 Kas`, `30 Kas – 2 Ara` | `Nov` / `Nov 26–27`, `Nov 30 – Dec 2` |
| `formatCurrencyCents(cents, currency, { locale, sign? })` (phase 1b: an entry's original amount in its own currency, two decimals; USD goes through `formatMoneyCents`) | `412,00 EUR`, `−1.234,50 TRY` | `EUR 412.00` |
| `formatRateValue(rate, { locale, maxDecimals? })` (phase 1b: exchange rates, at most 4 decimals by default, more below 1 so three significant digits stay, two decimals kept) | `1,0842`, `0,029`, `0,0000393`, `1,00` | `1.0842` |

Rules:

- The amount is first rounded with `roundCentsTo`/`roundDiv` on `bigint`; only the rounded integer goes to
  `Intl.NumberFormat(locale).format(bigint)` for grouping (tr-TR groups four digits: `1.130`, checked with node).
  The decimal separator is appended by hand (`,` tr, `.` en). `Intl` currency style is not used: tr-TR would
  print `$26.110,00`.
- The minus sign is always U+2212 `−`; a plus sign is printed only with `sign: "always"`. Between the number
  and `$` (tr) is a no-break space U+00A0.
- Totals show whole dollars; ledger rows and unit costs show two decimals; ratios two decimals; percents
  whole numbers except where a value below 10 needs one decimal (`%1,2`).
- **Turkish suffixes:** templates never attach a suffix to a variable, except after `$`, where the suffix is
  fixed because it attaches to the word "dolar" (`4.500 $'dan 6.000 $'a`, `4.500 $'ın`). Dates are written as
  "{gün} tarihinde" / "{gün} itibarıyla", never "29 Kas'ta". The question particle belongs to the fixed verb of each
  template ("çıksın mı?", "insin mi?"). Phase 1b screens rewrite the drafts' suffixed forms the same way: "Ekim
  ayının aynı gününe göre" (not "Ekim'in"), "Bütçenin %79 kadarı" (not "%79'u"), "3 şirket · Finans kurulu: 2".
- `ui/src/lib/utils.ts` `formatCents` (en-US, JS numbers) is not used by finance code.

### 3.4 Finance time zone, days and months

- The finance time zone is `business_finance_settings.time_zone` (default `Europe/Istanbul`, plan §11 item 4).
  It is validated by constructing `new Intl.DateTimeFormat("en-US", { timeZone })` (a `RangeError` answers
  422 `invalid_time_zone`).
- `localDay(instant, tz): Day` is the calendar day of an instant in the zone.
- `asOfDay(now, tz): Day` is **yesterday in the finance time zone**: the last complete day. The current month's
  view covers days 1 to `asOfDay` ("1–27 Kas"), a past month the whole month; a future month has no data. Day
  counts ("9 gündür yayında") are inclusive and measured to `asOfDay`.
- `monthWindow(month, tz) → { firstDay, lastDay, daysInMonth, startUtc, endUtc }`: `startUtc` is the instant of
  local 00:00 on day 1 and `endUtc` local 00:00 on day 1 of the next month, found with `Intl` (DST-safe). For the
  current month the reading window ends at local 00:00 of `asOfDay + 1`, so every line of a month view covers the
  same days. Upstream AI-cost months are UTC (`currentUtcMonthWindow` in `server/src/services/costs.ts`); finance
  uses its own window and leaves upstream untouched.
- Daily rows are `date`s. Adapty is pulled with `Adapty-Tz: <finance time zone>`, so its days are finance days.
  Apple Ads rows keep the **days of the report they come from**: daily aggregates cannot be re-bucketed. The kit
  asks Apple for UTC days and sends `accountTimeZone: "UTC"` (kit contract version 3, 2026-11-28), so Apple rows are
  UTC days while the finance time zone stays `Europe/Istanbul` (plan §11 item 4). The first batch locks
  `provider_time_zone` on the source, and Kaynaklar shows "Gün sınırı farklı" with the provider's zone when it
  differs from the finance zone (plan Aşama 0 item 8). Cohort spend joins on the same date strings.
- Changing the time zone affects future pulls, month windows and `asOfDay`; stored daily rows are not moved.
  Ayarlar warns before saving, and the waiting daily deadlines of connected server-pull sources move (§6.2.2, §8.6).
- Times on screen are in the finance time zone ("bugün 07:02"). The device schedule is always shown with its
  zone ("her sabah 05:00 UTC").

### 3.5 Exchange rates

- The reporting currency is USD (fixed, plan §11 item 4). Every ledger row keeps `amount_cents` and
  `currency`; `usd_cents = multiplyCentsByRate(amount_cents, fx_rate)`.
- Rates are typed by the owner in Ayarlar (`PUT /fx-rates`); there is no outside FX service and no new outbound
  dependency.
- `rateFor(companyId, currency, day)`: the rate of that day → `fx_estimated = false`, `fx_rate_day = day`; else
  the latest earlier rate → `fx_estimated = true`, `fx_rate_day = that day` (plan §5.1: "son bilinen kur … kayıt
  kur gelene dek tahmini kalır"); else no rate at all → the write is refused with `fx_rate_missing` (422 for a
  manual entry; for a pull or device batch the batch is refused, the source shows Hata with that code, and the
  7-day re-send fills the days once a rate exists).
- A row with `fx_estimated = true` displays as **Tahmini** whatever its `certainty`
  (`effectiveCertainty = fx_estimated ? "estimated" : certainty`).
- When `PUT /fx-rates` stores a rate for `(currency, D)`, the same transaction recomputes every non-voided row of
  that currency whose `day >= D` and whose `fx_rate_day < D` (rows that used an older or estimated rate):
  new `fx_rate`, `fx_rate_day`, `fx_estimated`, `usd_cents`, `revision + 1` with a history entry. Rows in a closed
  month are left as they are and get a prior-period adjustment instead (phase 3, §6.6.6). At most 20,000 rows per
  call (422 `fx_recompute_too_large`; split the range).

As built in phase 1b (round 7, 2026-11-29; `server/src/services/business-finance/fx.ts`):

- `PUT /fx-rates` stores only new or changed rates; an equal rate is skipped and not counted in `saved`, and a call
  that changes nothing writes no activity row. The recompute covers every non-voided row of the currency, from the
  first changed day, whose applicable rate (the latest on or before its day) now differs, so it also reprices rows
  whose rate value changed (the condition above covered new rates only). A row that someone changed or voided
  meanwhile is skipped (revision and voided guard). Rows of a closed month stay as they are; their prior-period
  adjustment is phase 3 (below).
- **Closed months** (phase 3, round 14; `loadBusinessClosedFxPlan` and `businessClosedFxRows` in
  `month-adjustments.ts`). A closed month's rows are never repriced. Each row of the currency in a closed month whose
  stored rate is no longer the applicable one, or that already carries live exchange-rate adjustments, gets a USD
  `prior_period_adjustment` in the first open month: the amount at the applicable rate minus (the row's `usd_cents` plus
  its live exchange-rate adjustments), dated the first day of the first open month, with `adjusts_month` = the row's
  month, key `ppa:<the row's key>:r<n>` (§6.6.5), no source (`source_id` null, writer `system`: with a source it would
  wait on a batch that holds its source row while that batch waits on the rate lock), `estimated`. These rows count
  toward the 20,000-row cap, and the answer and the `fx_rates_set` activity row gain `adjustedEntries` (a count) only
  when it is above 0. A closed row priced with a last-known rate keeps reading "Tahmini" (`effectiveCertainty`); the
  close does not require exact rates. `PUT /fx-rates` takes the company's month lock shared before the currency locks
  (§6.5).
- **Currency lock.** `rateFor` and `ratesForDays` take a transaction-scoped shared advisory lock per company and
  currency (`pg_advisory_xact_lock_shared` on `paperclip:business-finance:fx:<companyId>:<currency>`, non-USD only), and
  `PUT /fx-rates` takes the exclusive lock (currencies in sorted order) before it reads the rows to recompute. So a
  batch or a manual entry priced while a rate is saved never keeps a stale estimated rate. The void route takes the
  replacement currency's shared lock before the row's `FOR UPDATE`, which avoids a deadlock.

---

## 4. Calculation rules

All rules are pure functions with no database imports, so their unit tests are instant. Services load rows, call them
and map results to responses. Decided in the build, 2026-11-28: they live in the shared module, one file per group in
`packages/shared/src/business-finance/` (§1.4): `calc-pnl.ts` (`computeProfitAndLoss`, `computeProducts`,
`computeSixMonths`, `recurringReminders`), `calc-subscribers.ts` (`computeSubscriberMovement`), `calc-budget.ts` (the
budget helpers from `effectiveBudget` to `budgetTotals`, `requestResult`, `summarizeRequestResults`, `expectedEffect`)
and `calc-returns.ts` (`returnCurve`, `paybackDay`, `verdictFor`, `totalPicture`, `funnelFor`, `campaignMoney`), each
tested in the `.test.ts` file next to it; the server files once planned under those names are not created, so phase 1b
and 2 services import the rules from `@paperclipai/shared`. `attentionItems` (§4.1.4) was added in phase 1b in its own
file, `calc-attention.ts` (with `BusinessAttentionItem` and its input types, tested in `calc-attention.test.ts`), so
`calc-pnl.ts` did not need a parallel edit. Inputs are plain objects with cents strings; "rows" always means **non-voided** rows, and
"in month M" means days from `firstDay` to `min(lastDay, asOfDay)`.

The sample month (company "Örnek şirket", products "Örnek uygulama A" and "Örnek uygulama B", November 2026,
data through 27 Nov, viewed on 28 Nov, 30 days, 27 elapsed) is quoted after each rule; §12.5 lists the full
expectations.

### 4.1 Company P&L (plan §5.2–§5.3)

`computeProfitAndLoss(input: PnlInput): PnlResult`

```ts
type PnlInput = {
  month: Month; asOfDay: Day; incomeBasis: "net" | "gross";
  includeSalaries: boolean; includeFixedCosts: boolean;
  rows: Array<{ day: Day; direction: "income" | "expense"; category: BusinessLedgerCategory; usdCents: Cents;
                projectId: Uuid | null; areaId: Uuid | null; subscriptionKind: "new" | "renewal" | null;
                acquisition: "ad" | "organic" | "unknown" | null; effectiveCertainty: "estimated" | "final" }>;
  aiCostCents: Cents;                       // Σ cost_events.cost_cents in the month window (H8)
};
type PnlResult = {
  income: {
    customersPaidCents: Cents; storeTaxCents: Cents; refundsCents: Cents; storeCommissionCents: Cents;  // deductions ≤ 0
    subscriptionNetCents: Cents;            // the four summed (always computed, for the gross warning)
    subscriptionTotalCents: Cents;          // net basis: = subscriptionNetCents; gross basis: = customersPaidCents
    split: { newCents: Cents; renewalCents: Cents; unknownCents: Cents; newPercent: string | null; renewalPercent: string | null };
    inAppAdsCents: Cents; inAppAdsEstimated: boolean; otherIncomeCents: Cents; totalCents: Cents;
  };
  expense: { groups: Array<{ group: (typeof BUSINESS_PNL_EXPENSE_GROUPS)[number]; cents: Cents; sharePercent: string | null;
                             lines: Array<{ key: string; label: string; cents: Cents; areaId?: Uuid }> }>; totalCents: Cents };
  profitCents: Cents; marginPercent: string | null; basis: "net" | "gross"; grossWarning: boolean;
};
```

Rules:

1. **Subscription income.** Net basis: `customers_paid + store_tax + refunds + store_commission` (the last three
   are negative). Gross basis: `customers_paid` only; the deductions are still listed but not subtracted, and
   `grossWarning = true` makes every income screen say "Brüt satış seçili: kâr ve getiri olduğundan yüksek
   görünür" (plan §5.2). From Adapty (§8.8.2; Phase 0 meanings): `customers_paid` = `revenue` + `refund_money`'s
   `revenue` (Adapty's `revenue` already has refunds deducted on the refund day), `store_tax` = the tax derived per
   country (§3.2), `refunds` = `refund_money` (never subtracted a second time), `store_commission` = `revenue` − tax −
   `net_revenue`; so the four lines add up to Adapty's `net_revenue` ("Abonelikten elinize geçen").
2. **Split.** `split.newCents` / `renewalCents` sum the basis's subscription rows by `subscription_kind`; rows
   without a kind go to `unknownCents` (shown only when not zero). Percents are of `subscriptionTotalCents`.
3. **Total income** = subscription total + `in_app_ads` + `other_income`. `inAppAdsEstimated` is true when any
   in-app ad row of the month is effectively estimated ("Tahmini · ay sonunda kesinleşir").
4. **Expense groups** in `BUSINESS_PNL_EXPENSE_GROUPS` order: `marketing` (lines: `ad_spend` per area, then
   `creative`, `store_page`, `content`), `servers`, `ai_agents` (= `aiCostCents`), `tools` (`tools` +
   `subscriptions`), `salaries` and `fixed_other` only when their switch is on, `other_expense`. Share = group ÷
   total expense (whole percent).
5. **Profit** = total income − total expense, labelled "şirketin kendi vergisi öncesi". Margin = profit ÷ total
   income.

Sample: 33.600 − 2.400 − 740 − 5.480 = **24.980**; split 9.240 (%37) / 15.740 (%63); + in-app 1.130 (estimated)
= **26.110** income. Expense: marketing 7.150 (ad 6.420 = A 4.180 + B 2.240, creative 610, store page 120,
content 0), servers 4.960, AI 1.640, tools 1.160 = **14.910** (%48 · %33 · %11 · %8). Profit **11.200**, margin %43.

#### 4.1.1 Products (contribution)

`computeProducts(input: PnlInput & { projects: Array<{ id: Uuid; name: string }> })`:

- For each project referenced by a row in M: `income` = Σ income rows of that project (net basis: every income
  category including deductions; gross: `customers_paid`, `in_app_ads`, `other_income`), `direct` = Σ expense rows of
  that project (switched-off categories left out), `contribution = income − direct`, `share = income ÷ total income`.
- One **"Ortak giderler"** row: expense rows without a project plus the AI line (AI cost is not split by
  product, plan §5.3: "Ortak giderler dağıtılmaz"); income rows without a project go to its income column.
- Identity (tested): Σ contributions + the shared row = profit.

Sample: A 17.900 − 4.680 (ads 4.180 · creative 380 · store page 120) = 13.220, %69; B 8.210 − 2.470 (ads 2.240 ·
creative 230) = 5.740, %31; shared −7.760 (servers 4.960 · AI 1.640 · tools 1.160); total 11.200.

#### 4.1.2 Six months and the comparison

- `computeSixMonths` runs `computeProfitAndLoss` for M and the five months before (current month flagged
  `partial`, with `throughDay`).
- **Comparison** ("Ekim'in aynı gününe göre"): the previous month over days `1..min(day(asOfDay), daysInPreviousMonth)`
  for the current month; the whole previous month for a past month. Output: change percents of income, expense
  and profit, and the previous profit amount ("Ekim'de aynı gün 9.580 $ idi"). The drafts' `+%11 / +%7 / +%17`
  were computed against October's whole month; tests build their own same-day October rows (§12.5).

#### 4.1.3 Recurring invoice reminders (plan §8.4)

`recurringReminders(month, today, manualEntries, dismissedKeys)` lists every `recurring_key` whose latest
non-voided manual entry has `recurring = true` and is dated before M, that has no non-voided manual entry in M,
when `today >= day 25 of M` or M is a past month, and that the owner did not dismiss for M (phase 3). The row
is never created automatically ("kayıt kendiliğinden açılmaz"). Output per reminder:
`{ recurringKey, vendor, category, lastEnteredDay, lastUsdCents }`. As built in phase 3: the dismissal is Ay
kapanışı's "Girildi say" (`POST /month-closes/:month/reminders/:key/dismiss`, §6.5); the manual source cards read the
month's `dismissed_reminders` (`source-views.ts`), so a dismissed invoice also leaves Kaynaklar's card, Genel bakış's
freshness line and its `missing_invoice` attention item. Since 2026-12-01 the cards also leave out the `servers:` key a
DigitalOcean source replaces, for a month whose 1st the source covers (`loadBusinessCoveredRecurringKeys` in
`source-coverage.ts`, §8.11.5), so that invoice stops reminding in the same three places; the pure function is
unchanged (the key joins `dismissedKeys`).

#### 4.1.4 Attention items ("Dikkat isteyenler")

`attentionItems(...)` returns `Array<{ kind, severity, title, detail, link }>`, ordered by severity:

| Kind | When | Link |
|---|---|---|
| `source_error` | a source shows Hata (a device source a failed re-check stopped included, §7.2) | Kaynaklar |
| `budget_overrun` | an area of the current month is `will_exceed` | its open overrun card, else Bütçe ("Kart aç" for the owner) |
| `stop_card` (phase 2) | an open `campaign_stop` link, or (current month) a losing ad campaign that needs one | Getiri row (and the open card) |
| `source_late` | a source shows Gecikti and `late_source_warning_enabled` | Kaynaklar |
| `source_expiring` | a source shows Süresi doluyor | the source's flow |
| `missing_invoice` | a recurring reminder (§4.1.3) | Gider gir, prefilled |
| `budget_warn` | spent ≥ warn percent, not `will_exceed`, warning on | Bütçe |
| `fx_estimated` | rows of M use a last-known rate | Ayarlar › Kurlar |
| `unmapped_spend` (phase 2) | ad spend of M without an area | campaign mapping |

As built in phase 1b (`packages/shared/src/business-finance/calc-attention.ts`, round 7; links and texts settled in
round 8):

- `attentionItems(input)` takes the month, `asOfDay`, the late-warning switch, the source cards, the budget areas of
  the month (each with its open overrun card), the recurring reminders and the count of rows priced with a last-known
  rate, and returns `BusinessAttentionItem { kind, severity, title, detail, link: { path, interactionId? }, params }`.
  Severity comes from `BUSINESS_ATTENTION_SEVERITY` (`high`: `source_error`, `budget_overrun`, `stop_card`; the rest
  `normal`), and items follow the order of `BUSINESS_ATTENTION_KINDS`, the table's order. The phase-2 kinds got their
  inputs in phase 2 (`unmappedSpend` in round 10, `stopCards` in round 12; below).
- Budget items (`budget_overrun`, `budget_warn`) are listed only when the viewed month is the current month; source
  items show the sources' current state whatever month is viewed; `missing_invoice` and `fx_estimated` follow the
  viewed month.
- Links are company-relative paths: an open overrun card gives `/decision-center/interaction/<id>` with its
  `interactionId`, else `/finance/budget`; `/finance/sources`; an expiring source its own flow
  (`/finance/sources/<id>/connect` or `/device-setup`); a missing invoice `/finance/entries?new=expense&recurringKey=<key>`
  (Kayıtlar opens "Gider gir" prefilled from that reminder); rows priced with a last-known rate
  `/finance/entries?fxEstimated=1` (Kayıtlar filtered to exactly the rows the item counts, sent as
  `fxEstimatedOnly=true`, §6.3.2). Round 8's decision 7 linked `estimated=1`, which listed every estimated row of the
  month (every Adapty and Apple Ads row until the month close, H7); review #16 of phase 1b (2026-11-29) narrowed it.
- `params` carries the values every text is built from (ids, names, cents strings, days, counts); `attentionItems`
  always sets it. The screen words the title and the detail from the item's `kind` and `params` in the UI language,
  Turkish or English, with the shared formatters (`ui/src/components/departments/finance/attention-text.ts`); the
  server's Turkish `title` and `detail` stay in the response only as a fallback, used for a kind the build does not word
  (none since round 12, which words `stop_card`) and for an item whose values are missing or malformed (round 8,
  decision 11).

As built in phase 2 (round 10, `calc-attention.ts`, `campaigns.ts`, `summary.ts`; round 12, `stop-attention.ts`):

- **`unmapped_spend` is produced.** The summary passes `unmappedSpend` (`loadBusinessUnmappedAdSpend`: the viewed
  month's ad spend that no area counts, the same amount as Bütçe's "Alana bağlı değil" for the same days, that is rows
  without an area less the rows decision B's default-area rule counts in a live area, with the number of ad campaigns
  it comes from) to `attentionItems`, which lists one item when it is above zero: severity `normal`, params
  `{ month, spentCents, campaignCount }`. Round 10 linked Bütçe; since round 12 the link is Getiri's mapping list,
  `/finance/returns?mapping=1` (`/finance/returns?month=YYYY-MM&mapping=1` for another month), labelled "Kampanyaları
  eşle": "Alana bağlı olmayan kampanyalar" with the hint to open an area of that channel and product (the owner's
  Ayarlar link; the new area takes the rows at once, decision B). Since round 11 the screen words it in the UI language from its params
  (`attention-text.ts`, `unmapped_spend.title`, `.detail` and `.detailNoCampaign`).
- **`stop_card` is produced** (round 12, `stop-attention.ts`, the shared `stopItems`). The summary passes `stopCards`
  (`loadBusinessStopAttention`, while `BUSINESS_FINANCE_FEATURES.returns` is on): every open stop card, whatever month
  is viewed, and, only when the viewed month is the current month, each ad campaign that needs one: stop cards on,
  verdict `losing` by Getiri's rule, ad spend on the complete days of the month of the last complete day (the stop
  card's own month), no open card, no "Durdur" answer and no "Devam et" whose 14 days still run (`stopDecisionStands`,
  the rule of Getiri's rows, §10.4). Open cards come first, each group by the month's spend, then name. Severity `high`,
  after the overruns; params `{ campaignId, campaignName, cardOpen, linkId, interactionId, month, monthSpendCents,
  verdictRatio, verdictDays, targetRatio }` with Getiri's numbers of the last complete day; the link is the campaign's
  Getiri row, `/finance/returns?campaign=<id>`, plus `interactionId` while a card is open. Since round 13 (review #4)
  the link names the month, `/finance/returns?month=<month>&campaign=<id>`, when the item's month (the month of the
  last complete day) is not the current month, as on the 1st. The screen words it from its params ("{kampanya} reklamı
  için durdurma kararı bekleniyor" with "Kart Karar merkezinde cevaplanır.", or "{kampanya} reklamı zararda" with
  "Durdurma kartı açılmadı; Getiri'den açabilirsin."; the ratio clause only with all three values), with "Kartı aç"
  for an open card and "Getiri'de aç" otherwise. Cost per summary read: the stop links, the month's spend campaigns and
  one campaign-numbers read.

### 4.2 Subscriber movement (plan §5.4)

`computeSubscriberMovement({ month, asOfDay, snapshots, gained, expired, projects? })` per product and in total:

- `start` = `active_paid_subscribers` on `firstDay − 1` (the end of the previous day); `end` = the same metric on
  `asOfDay` (past month: `lastDay`). A missing snapshot uses the nearest earlier day within 3 days, else the block says
  "veri yok". The snapshot is the count at the end of a day and is never summed (Adapty's top-level `value` of
  `subscriptions_active` is the last day).
- `gained` = Σ `new_paid_subscribers` over M, split by `acquisition` (ad = `non_organic`; organic = `organic` plus
  "No Data"; unknown = any other label). A later refund does not lower it.
- `lost` = Σ `expired_subscribers` over M: Adapty's own chart of paid subscriptions that lost access
  (`subscriptions_expired`), not a residual. `lostPercent = lost ÷ start`.
- `returningAndOther` ("Geri dönen ve diğer") = `end − (start + gained − lost)`, so "ay başı + gelen − ayrılan + geri
  dönen ve diğer = bugün" holds exactly. Phase 0 measured that start + gained − lost does not give the end:
  subscriptions that came back (billing recovery, reactivation; Adapty does not count them as new), refunded
  subscriptions Adapty takes out of past days, and late churn. The line can be negative.
- `net = end − start`, `netPercent = net ÷ start`.

Sample: start 3.180 (A 2.230, B 950), gained 1.040 (reklamla 446, reklamsız 594), lost 820 from the expired chart
(A 570, B 250, %26), end 3.400 (A 2.390, B 1.010) → geri dönen ve diğer 0, net +220 (+%7). With 850 expired instead
(A 620, B 230): lost 850 (%27), geri dönen ve diğer +30 (A +50, B −20), net +220.

### 4.3 Budget (plan §5.5)

All functions are in the shared module's `business-finance/calc-budget.ts` (§4: `effectiveBudget`, `areaDataThrough`,
`budgetForecast`, `budgetPaceStatus`, `fillDay`, `budgetWarn`, `budgetBarTone`, `budgetArea`, `budgetTotals`).

1. **Effective plan** `effectiveBudget(areaId, month, budgets)`: the area's `approved` budget for M; else the
   latest `approved` budget of the area in an earlier month, flagged `carriedOverFrom: Month` (the drafts' rule
   "Onaylanmayan alanlarda önceki ayın bütçesi geçerli kalır", §13.3); else `null`.
2. **Spent** = Σ `usd_cents` of the area's rows in M. Only ledger rows count; agent cost never does (§4.9).
3. **Data-through day** `areaDataThrough(area, sources, asOfDay)`: the minimum over the area's connected automatic
   sources (mode `server_pull` or `device_push`, service matching the channel — `apple_ads`→`apple_ads`,
   `meta`→`meta_ads`, `google_ads`→`google_ads`, `tiktok`→`tiktok_ads` — and `project_id = area.project_id`) of
   `min(asOfDay, last_data_day)`; `asOfDay` for an area without such a source; the day before the month when a
   source has delivered nothing.
4. **Forecast** (exact formula):

   ```
   d          = areaDataThrough, clamped to [firstDay − 1, lastDay]
   remaining  = lastDay − d                                  (days)
   last7      = Σ usd_cents of the area's rows on days [d − 6, d]   (may reach into the previous month)
   pace       = last7 ÷ 7                                    (cents per day, display only)
   forecast   = spent + scaleCents(last7, remaining, 7)      (rounded once, half away from zero)
   missingDays = asOfDay − d                                 (shown as "eksik gün var")
   ```

   A late source's undelivered days are projected at its pace instead of counted as zero; this is the plan's
   formula ("harcanan + son 7 günün günlük ortalaması × kalan gün") with "kalan gün" counted from the last day
   that has data (§13.3). A past month has `remaining = 0`, so `forecast = spent`.
5. **Pace status** `budgetPaceStatus`, first match wins:
   - no effective plan → `no_budget` ("Bütçe yok");
   - `spent = 0` and `last7 = 0` → `not_started` ("Başlamadı");
   - `forecast > plan` → `will_exceed` ("Aşacak"), with `overByCents = forecast − plan` and the fill day;
   - `forecast < plan × 0.80` (`BUSINESS_BUDGET_UNDER_RATIO`) → `under` ("Altında");
   - otherwise → `on_track` ("Yolunda").
6. **Fill day** `fillDay`: when `spent >= plan`, the first day of M on which the cumulative spend reached the
   plan ("Doldu · {gün}"); else, when `will_exceed` and `last7 > 0`, `d + ceil((plan − spent) × 7 ÷ last7)` — the
   first day the projected cumulative spend reaches the plan ("Aşacak · {gün}"); else none.
7. **Warning** (80% rule): `warn = budget_warn_enabled && spent >= plan × budget_warn_percent ÷ 100`. It is shown
   (Bütçe, Genel, the room's money tab); nothing is sent or stopped.
8. **Card needed**: `paceStatus = will_exceed && overrun_cards_enabled && M is the current month && no overrun
   link of that area and month in state open, approved, rejected or changes_requested`.
9. **Totals**: Σ effective plans, Σ spent, Σ forecasts, spent percent, `areasOver` (count of `will_exceed`),
   `underByCents = plan − forecast` when positive. Ad spend without an area is listed as one extra row
   "Alana bağlı değil" with no plan.
10. **Bar colours** (one rule on Bütçe, Bütçe isteği and the room tab): red when `forecast > plan`, amber when
    `warn`, otherwise the neutral bar colour; the marker sits at `day(asOfDay) ÷ daysInMonth`.

Sample (data through 27 Nov; area B's device last delivered 25 Nov):

| Area | Plan | Spent | d | last7 | Remaining | Forecast | Status | Fill day |
|---|---|---|---|---|---|---|---|---|
| Apple Ads · Örnek uygulama A | 4.500 | 4.180 (%93) | 27 | 1.073,33 | 3 | **4.640** | `will_exceed` +140 | 30 Nov |
| Apple Ads · Örnek uygulama B | 2.500 | 2.240 (%90) | 25 | 583,33 | 5 | 2.656,67 | `will_exceed` +156,67 | 29 Nov |
| Kreatif üretim | 800 | 610 (%76) | 27 | 163,33 | 3 | 680 (%85) | `on_track` | — |
| Mağaza sayfası çalışması | 300 | 120 (%40) | 27 | 0 | 3 | 120 (%40) | `under` | — |
| İçerik ve influencer | 1.000 | 0 | 27 | 0 | 3 | 0 | `not_started` | — |
| Total | 9.100 | 7.150 (%79) | | | | 8.096,67 | 2 areas over | |

The drafts show area B as 2.490 "Yolunda", the total as 7.930 with one area over, and A's fill day as 29 Nov;
those differences come from the two choices above and are listed in §13.3.

As built since the phase-1b review (decision B, 2026-11-29; `loadDefaultAreaSpend` in `ledger-default-area.ts`,
called by `loadBusinessBudgetMonth`): items 2 and 4 also count the ad spend that has no area yet when its channel and
product belong to this live area alone (rows written before the area existed; the row rule of §6.6.6's note), over the
same days, so the spend, the last 7 days, the forecast, the fill day, the warning and `cardNeeded` include it, and
item 9's "Alana bağlı değil" leaves those rows out. A pair that two live areas share counts in neither, and an archived
area never takes rows. Creating an area, or moving one onto a channel and product, also attaches such rows for good
(§6.3.1).

### 4.4 Returns (plan §5.6)

`returnCurve({ cohorts, spendByInstallDay, asOfDay, basis, lookbackDays = BUSINESS_RETURN_LOOKBACK_DAYS })`
for one campaign:

- Cohort set K = install days `d` with `spend(d) > 0` (the campaign's `ad_spend` rows of that day) and
  `d ∈ [asOfDay − lookbackDays + 1, asOfDay]`.
- `r(N) = Σ rev(d, N) ÷ Σ spend(d)` over `d ∈ K` with `d + N <= asOfDay` and a cohort row for `(d, N)`;
  `null` when the spend sum is 0. `rev` is `net_cents` (net basis) or `gross_cents` (gross basis). A matured day
  without a cohort row (pull gap) is left out of both sums and the curve is flagged `incomplete`.
- `curve = BUSINESS_RETURN_AGES.map(age => ({ age, ratio, basisSpendCents }))`. The 60-day column therefore only
  looks at spend at least 60 days old (plan §5.6).
- **Aggregates** (product, area, company, the "Harcanan her 1 $ (30 günde)" tile `adReturn30`) use the same formula
  over the union of the campaigns' cohort sets: summed revenue ÷ summed spend, never an average of ratios.

`paybackDay(curve) → { day: number | null; exact: string | null }`: walk the points `(0, 0), (7, r7), (14, r14) …`,
skipping null ratios; in the first segment `(a0, r0) → (a1, r1)` with `r0 < 1 <= r1`,
`exact = a0 + (a1 − a0) × (1 − r0) ÷ (r1 − r0)` and `day = ceil(exact)` — the first whole day on which the
interpolated ratio reaches 1,00. No such segment → `null` ("60 günde dönmüyor").

Sample: Körfez ülkeleri (A) 0,96 → 1,22 between days 21 and 30: 21 + 9 × 0,04 ÷ 0,26 = 22,38 → **23**;
Birleşik Krallık (B) 25,29 → **26**; Marka aramaları 7 × 1 ÷ 1,10 = 6,36 → **7** (drafts: 24, 26, 6).
`adReturn30` = **1,05** when each campaign's matured spend equals its November spend (the fixture's assumption).
Spend in losing rows ("Zararda duran harcama"): 1.240.

As built in phase 2 (round 10; `campaign-numbers.ts`, `returns.ts`): one loader, `loadBusinessCampaignNumbers`, runs
these rules for every reader (Getiri's rows, the stop card, the budget request card), so a card and its Getiri row
always agree. A campaign's spend is its non-voided `ad_spend` rows of complete days (to `asOfDay`); its cohorts are the
`campaign` rows linked to it (§2.3.7), whose zero rows for no-install days keep matured spend in both sums; the income
basis picks `net_cents` or `gross_cents`. `adReturn30` is `returnCurve` at 30 days over the union of the filtered ad
rows' cohort sets, open-decision rows included. The phase-2 pull reads cohorts until day 61 after install, so a refund
later than that does not reach a curve (§8.8.2).

### 4.5 Verdicts (plan §5.7, §11 item 3)

`verdictFor({ ratio, ageDays, lifetimeSpendCents, rule }) → { verdict, verdictFrom: Day | null }`:

- `rule` comes from settings: `verdictDays` (60), `profitableMin` (1,00, or the area's `return_target_ratio`),
  `borderlineMin` (0,80), `earlyAgeDays` (30), `earlySpendMinCents` (200 $).
- `ageDays = asOfDay − firstSpendDay + 1`, where `firstSpendDay` is the campaign's first day with spend (lifetime).
- `early` ("Erken") when `ageDays < earlyAgeDays`, or `lifetimeSpend < earlySpendMin` (the §11 default), or the
  ratio at `verdictDays` is still `null` because no cohort has reached that age (the plan had no rule for days
  30–59; the owner confirmed on 2026-11-28 that campaigns stay "Erken" in that window, §13.3 item 6). `verdictFrom` =
  the later of the day the campaign turns `earlyAgeDays` old and the day its first cohort reaches `verdictDays` (the
  spend condition cannot be dated in advance).
- otherwise `profitable` ("Kârlı") when `ratio >= profitableMin`, `borderline` ("Sınırda") when
  `ratio >= borderlineMin`, else `losing` ("Zararda"). Boundaries are inclusive (0,80 is Sınırda, 1,00 is Kârlı).
- A campaign with an approved stop card also carries `decision: "stopped"` ("Durduruldu"); its verdict is still
  computed. Brand-search campaigns carry the "Dikkat" mark and are read together with the total ratio (§4.6).
- Fork (finance, owner 2026-12-04, plan `doc/plans/2026-12-04-finans-roas-ltv-kampanya-analizi.md` K2): **a thin value
  gives no verdict.** Each curve point says what it stands on (`dayCount`, and the Adapty `installs` and
  `paidSubscribers` of its install days at that age, summed from the cohort rows). An ad campaign whose value at
  `verdictDays` stands on fewer than `BUSINESS_VERDICT_SAMPLE_MINIMUMS` (7 install days, 300 installs, 20 paying
  subscribers) stays `early` with `sample` (`verdictSampleShort`); Getiri's row carries it as `verdictSample` and says
  "veri az" with the numbers. The sample is judged where the rows carry Adapty's counts (every Adapty row since phase 2
  does; checked in production on 2026-12-04); a count the rows lack is not judged. So a stop card (only for `losing`)
  never opens on a thin value. Why: on 2026-12-04 eight Securefield campaigns were "Zararda" on a 60-day value of
  three install days. The minimums are constants until the settings carry them (plan phase 2).

Sample: ABD genel arama 0,58 `losing`; Körfez (A) 1,71 `profitable`; Birleşik Krallık 1,48 `profitable`;
Türkiye 0,92 `borderline`; Körfez (B) 9 days old `early` (verdict from 18 Jan 2027; the draft says 18 Dec);
Marka aramaları 3,90 `profitable` with "Dikkat"; Black Friday 4 days old `early` (the draft says Kârlı);
Mağaza sayfası testi 120 $ `early`. Counts: **3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken** (drafts: 4 · 1 · 1 · 2).

As built in phase 2 (round 10): `loadBusinessCampaignNumbers` takes `profitableMin` from the campaign's area (its
mapped area, else the area of its newest ad spend row) when that area has its own `return_target_ratio`, else from the
settings; the age counts from the campaign's first day with spend and the spend is its lifetime ad spend. The stop
decision is the row's `decision` (`answer: "stop"` once "Durdur" was chosen), never a fifth verdict. Paperclip
campaigns are judged by the shared `campaignMoney` (§4.9), rows without ads by `totalMethodVerdict` (§4.6).
Inconsistency left as it is: `campaignMoney` counts a Paperclip campaign's flat ratio from age `verdictDays`
(`dayDiff ≥ verdictDays − 1`), one day before `verdictFor`'s `verdictFrom` and `totalMethodVerdict` (§13.4).

### 4.6 Total picture (plan §5.8)

`totalPicture({ rows, measures, scope })` for month M, for all products or one product (rows, measures and
spend filtered by project):

- `newIncome(acq)` = Σ subscription rows of the basis with `subscription_kind = 'new'` and `acquisition = acq`;
  `newSubscribers(acq)` = Σ `new_paid_subscribers` with that acquisition.
- **Total ratio** = Σ new income (every acquisition) ÷ marketing spend (`ad_spend + creative + store_page +
  content` of M). Sample: 9.240 ÷ 7.150 = 1,2923 → **1,29 $**.
- **Ad-only ratio** = new income (ad) ÷ `ad_spend`. Sample: 3.980 ÷ 6.420 = 0,62 $.
- Ad share = new subscribers (ad) ÷ all new subscribers: %43 / %57 (unknown shown only when not zero).
- Per product: A 6.450 ÷ 4.680 = 1,38 $ (ad 2.890 ÷ 4.180 = 0,69 $), B 2.790 ÷ 2.470 = 1,13 $ (ad 1.090 ÷ 2.240 = 0,49 $).
- `monthOpen = true` for the current month ("Ay bitmedi; bu abonelerin geliri 60 güne kadar artar").
- In phase 1 "şimdiye dek gelir" is the revenue booked in M from first payments in M. Extending it with later
  renewals of the same subscribers needs the cohort data of phase 2 (§13.1).

**Rows without ads** (areas with `return_measure = total_method`, plan §5.6): the row's ratio is the total ratio
of its product (the company's for a shared area), flagged `estimated` ("Tahmini · toplam yöntemle"); its verdict
uses §4.5 with the area's own age and lifetime spend. Areas with `not_measured` (creative) have no row of their
own; their spend reaches campaigns through `roadmap_item_id` and always counts in the total ratio.

As built in phase 2 (round 10): the verdict of a row without ads is the shared `totalMethodVerdict({ totalRatio,
startDay, asOfDay, lifetimeSpendCents, rule })` (`calc-returns.ts`): the product's total ratio counts only once the
area's first spend is `verdictDays` old (`dayDiff(asOfDay, startDay) >= verdictDays`, matching `verdictFor`'s
`verdictFrom`), so such a row also stays "Erken" until day 60 (owner, 2026-11-28), with the §4.5 early rules on top;
`flatRatio` shows the ratio even while it is Erken, and `estimated` is true. Getiri lists every total-method area with
spend in the month (any status). "Şimdiye dek gelir" stays the first payments booked in the month: phase 2 defines no
cohort extension of it (§13.3 item 14).

### 4.7 Campaign funnel (plan §5.9)

`funnelFor(campaigns)` per ad campaign C with spend in M (the caller builds each campaign's counts and spend for M):

- `taps` = Σ `ad_taps`, `downloads` = Σ `ad_tap_installs` when the device sends tap installs, else Σ `ad_installs`
  (device rows of M; kit contract version 3: total installs also count view-through installs, which no tap led to);
  `trials` = Σ `trials_started_by_install`, `paid` = Σ `new_paid_by_install` (Adapty, same campaign, install day in M).
- Rates: downloads ÷ taps, trials ÷ downloads, paid ÷ trials. Costs: spend(C, M) ÷ each count.
- The paid step is `pending` ("denemeler sürüyor", "henüz belli değil") while C is `early` by age.
- **Weak step**: compare C with the other campaigns of the same channel that have spend in M, ignoring pending
  values. Step 0 is weak when C's cost per tap is higher than the highest of the others; steps 1–3 when C's rate
  is lower than the lowest of the others (plan §5.9, strict). At least one other campaign must have a value.

Sample: ABD genel arama weak at **tap** (2,10 $ > 1,10 $) and **download** (%46 < %55); Türkiye weak at **trial**
(%37 < %47) and **paid** (%14 < %23); no other weak steps (the drafts flag one step each).

As built in phase 2 (round 10; `returns.ts` builds the inputs, `pull-returns.ts` writes the Adapty counts):

- The download step uses `ad_tap_installs` when the campaign's device source sent any tap installs in the month (zeros
  are never stored), else `ad_installs`; the country table follows the same rule, and rows without a country stay out
  of it.
- The funnel pull keeps a zero `trials_started_by_install` and `new_paid_by_install` for every campaign Adapty lists,
  because a missing row reads as "no data", and writes the app's own `installs` per install day (no campaign) from the
  funnel total, also at 0; that row marks the day as read and must never be summed with campaign rows. The tap →
  install step stays with the Apple device measures.
- Per-country paid subscribers come from `new_paid_by_install` rows that carry a country (else null); the 60-day
  value and the verdict per country are always null, because cohorts have no country (§2.3.7).
- The funnel's paid step reads Adapty's attribution as it stands: trials of the last 30 install days are read again
  each day, older days keep their last read, so later trial conversions of an older day are missed (§8.8.2).

### 4.8 Expected vs actual (plan §5.10)

`requestResult({ budget, actuals, asOfDay })` for an approved area budget that came from a budget request:

- Period = the budget month M. Actuals: area spend in M; `newSubscribers` = Σ `new_paid_by_install` of the
  campaigns mapped to the area with install day in M; `ratio60` = the aggregate `r(60)` of those campaigns'
  cohorts installed in M, available once `lastDay(M) + 60 <= asOfDay`.
- First match wins:
  1. area spend in M = 0 → `not_started` ("Başlamadı");
  2. no evaluated target (`expected` has neither `newSubscribersPerMonth` nor `ratio60Min`) → `running` until
     `lastDay(M) + 60`, then `not_evaluated` ("Ölçülmedi");
  3. `ratio60` not yet available → `running` ("Sürüyor; 60 günlük sonuç {lastDay + 60} tarihinde kesinleşir");
  4. `ratio60 < 1,00` → `missed` ("Tutmadı": the spend did not come back);
  5. every evaluated target holds (`newSubscribers >= newSubscribersPerMonth`, `ratio60 >= ratio60Min`) → `met` ("Tuttu");
  6. otherwise → `partial` ("Kısmen").
- Sample: A August (250, ≥ 1,20 → 271, 1,36) `met`; B August (130, ≥ 1,10 → 109, 1,02) `partial`; A October
  `running`; Kreatif (no evaluated target) `running`; İçerik `not_started`. Summary "Sonuçlanan 2 istek:
  1 tuttu · 1 kısmen".
- A new budget card of the same area shows the last two approved requests of that area with their results. As built
  (review #15 of phase 1b, 2026-11-29): only budgets that a `budget_request` link names count, so an approved overrun
  card's budget (reason "Aşım kartı", which also carries `requested_at`) is never listed as an earlier request
  (§6.3.6).

As built in phase 2 (round 10, `request-results.ts`): an area's campaigns in M are the ad campaigns mapped to it plus
those whose ad spend rows of M carry it; `newSubscribers` is null while none of them has a `new_paid_by_install` row
with an install day in M (no data never reads as 0); `ratio60` is the shared `returnCurve` at 60 days over those
campaigns' ad spend of M's days and their 60-day cohort rows, and stays null until `lastDay(M) + 60 <= asOfDay`
(`finalOn`). The spend is the area's stored rows (as phase 1b's earlier requests read it), not Bütçe's decision-B rows
without an area. The same actuals (`loadBusinessRequestActuals`) feed `GET /budgets`' `history` and `historySummary`
(§6.3.5) and the earlier requests on a new budget card (§6.3.6).

### 4.9 Paperclip campaign money (plan §5.11)

`campaignMoney({ campaign, months })` for a roadmap item with `kind = 'campaign'`:

- **Cost** per month window and in total since the campaign's start:
  - `manualCents` = Σ expense rows with `roadmap_item_id = campaign`;
  - `agentCents` = Σ `cost_events.cost_cents` (read with `::text`) of the campaign's tasks: `roadmap_item_issues`
    with `kind = 'campaign'` and this item, joined to `cost_events` on `(company_id, issue_id)`, with
    `occurred_at` inside each month window of the finance time zone. Bounding by month lets the
    `(company_id, occurred_at)` index limit the scan; `cost_events.issue_id` has no index and none is added
    (upstream table). Only tasks linked directly to the campaign count; sub-tasks are not walked.
- **No double counting**: `agentCents` appears only in the campaign's own views (Para tab, its Getiri row). It is
  never added to an area's spent and never added to the P&L again, whose AI line already contains every
  `cost_events` row. `manualCents` rows are in the P&L once, under their own categories.
- **Revenue** = Σ `screen_revenue_net` (gross basis: `screen_revenue_gross`) of the campaign's `adapty_screen`
  campaigns, per day.
- **Extra revenue** = Σ over campaign days of (revenue − baseline), where baseline is the average daily
  new-subscription revenue (ledger, `subscription_kind = 'new'`) of the campaign's products over the 7 days before
  the campaign starts. Always estimated.
- `ratio = revenue ÷ cost`, `extraRatio = extra ÷ cost`; payback = first day the cumulative revenue reaches the
  cumulative cost (total basis); verdict by §4.5 with age from `start_date` (else the first revenue day) and the
  total cost as spend; the campaign's own `target_ratio` is shown next to it.
- Campaign budget use = (manual + agent) ÷ the campaign's approved budget (preparation cost includes agent work).
- Sample (Black Friday): manual 70 (video tools, Kreatif üretim area) + agent 160 + 180 = **410**; budget 600 →
  %68, 190 left; revenue 610 + 1.180 + 840 + 630 = **3.260**; baseline 285 per day; extra 2.120; ratio **7,95**;
  extra ratio 5,17; payback day 1 (draft: 2, extra basis); verdict `early` (draft: Kârlı). The Kreatif üretim area
  counts 70 from this campaign (draft: 230, which included agent cost).

As built in phase 2 (round 10, `campaign-money.ts` with the shared `campaignMoney`; decided in the build):

- **Three cost parts**, each through `asOfDay`: manual (non-voided expense rows with `roadmap_item_id`), agent
  (`cost_events` of the tasks linked directly to the campaign, read as text in one bounded range, from the month of the
  first linked task's creation to the end of `asOfDay`, which the `(company_id, occurred_at)` index still limits; tasks
  the viewer may not open count too) and **ad**: the spend of the ad campaigns linked to the campaign
  (`business_campaigns.roadmap_item_id`), on the campaign's days only. The ad part counts in the total cost, the ratios,
  payback and the verdict, never in budget use, which stays (manual + agent) ÷ the approved budget, because ad spend
  already has its area's budget; a row booked both on the campaign and on a linked ad campaign counts once, as ad.
  `campaignMoney` takes it as the optional `adCents`.
- **Revenue days**: from the start date (else the first revenue day) to the target date (else the day the campaign was
  completed, else open), never past `asOfDay` and never past the last day every live screen source delivered (the
  smallest `last_data_day`; archived sources hold nothing back). Later days are null; a delivered day without a row is
  0. Revenue is read by the screens' `business_campaign_id`, so it needs the screen revenue pull of round 11 (§8.8.2).
- **Baseline**: the new-subscription income (the income basis's categories, `businessBasisIncomeCategories`) of the
  screens' products over the 7 complete days before the start; null without screens, a start or those days. Since
  round 13 (review #10) it averages only over the days of the 7 that have data: a day on which every screen product has
  its Adapty end-of-day subscriber snapshot (`active_paid_subscribers`, written for every pulled day, zeros kept). A
  delivered day without new income counts as 0, and a day before the source's data never counts; null when none of the
  7 days has data. `campaignBaselinePerDay(rows, startDay, dataDays)` returns `Cents | null` (it divided by 7 before).
- `ratio`, `extraRatio` and `extraCents` are null while no revenue day is measured (they were `0.0000` and 0), so a
  campaign without screens or data is never "Zararda" after 60 days. Payback is on total revenue, counted from day 1 at
  the start; the verdict uses the company rule with the total cost (ad included) as spend, and stays "Erken" until day
  60.
- **Budget use** reads an approved campaign budget since round 12, which the owner sets directly or approves on a card
  (§6.3.5, §6.4); before it no campaign budget could be approved, so budget use stayed null.

### 4.10 Expected effect of a budget request

`expectedEffect({ currentPlanCents, requestedCents, selectedCampaigns })`:

- `increase = requested − current effective plan` (0 when none).
- Basis = the selected campaigns with a 60-day ratio, leaving out brand-search campaigns unless every selected
  campaign is one; `ratioUsed` = spend-weighted 60-day ratio of the basis (Σ r60 × matured spend ÷ Σ matured spend).
- `revenue60 = increase × ratioUsed`, rounded to the nearest 100 $ and always marked estimated ("Tahmin: işaretli
  kampanyalar getirisini korursa").
- `null` when the increase is not positive or the basis is empty ("Kampanya işaretleyince hesaplanır").
- Sample: increase 1.500, basis Körfez ülkeleri (A) 1,71 (Marka aramaları left out as brand search) → 2.565 →
  "yaklaşık **2.600 $**" (draft: 2.500).

As built in phase 2 (round 10, `decision-cards.ts` with `campaign-numbers.ts`): opening a budget request freezes each
selected campaign's real 60-day ratio, verdict, ratios, payback day, paid subscribers and cost per paid subscriber, and
`expectedEffect` gets each one's matured spend behind the 60-day value over the 120-day lookback, so the expected effect
is computed instead of always null. The request dialog shows no expected-effect preview, because `GET /returns` does not
carry the matured spend (§11.1).

---

## 5. Permissions

### 5.1 Roles and how each is resolved

`server/src/services/business-finance/access.ts`:

```ts
type FinanceViewer =
  | { role: "owner"; userId: string }                 // "local-board" for the implicit local board
  | { role: "marketing_decider"; userId: string }
  | { role: "agent_reader"; agentId: string; runId: string | null }
  | { role: "none"; actorType: "board" | "agent"; outsideReadBoundary?: true };   // actor type: agent or person; flag: item 4
async function resolveFinanceViewer(db: Db, req: Request, companyId: string, settings: SettingsRow | null): Promise<FinanceViewer>;
async function loadFinanceRequestContext(db: Db, req: Request): Promise<{ companyId: string; settings: SettingsRow | null; viewer: FinanceViewer }>;
```

`loadFinanceRequestContext` runs §5.3 steps 1–2 for a company route: the company id (404 when malformed or unknown),
company access (403), the settings row and the role. `resolveFinanceViewer` calls `assertCompanyAccess` first.

Resolution, in this order (every route calls it after the id checks):

1. `assertCompanyAccess(req, companyId)` (`server/src/routes/authz.ts:75`): another company's agent gets 403,
   a viewer gets 403 on writes, a non-member board user gets 403.
2. **Owner**: a board actor with `source === "local_implicit"`, or with an entry in `req.actor.memberships` for
   this company whose `status === "active"` and `membershipRole` is `owner` or `admin` (`FINANCE_OWNER_MEMBERSHIP_ROLES`,
   admins since 2026-12-03; the Kararlarım pattern in `server/src/routes/my-decisions.ts`). `isInstanceAdmin` alone
   never makes an owner.
3. **Marketing decider**: a board user whose id is in
   `departmentService(db).resolveRoutingTarget(companyId, { category: "marketing" }).deciderUserIds`
   (`server/src/services/departments/departments.ts:1135`). That list leaves out viewers and former members and
   falls back to the owners, who matched in step 2.
4. **Authorized agent**: an agent actor whose `agentId` is in `settings.agent_reader_ids`, or the campaign agent in
   effect (2026-12-03, §6.4.9: `settings.campaign_agent_id`, else the lead agent of the room that decides marketing), with no scoped key
   (`hasScopedAgentKey(req)` from `server/src/routes/departments-read-boundary.ts:32` refuses task-bridge and
   skill-test keys). Until the planned "Pazarlama Yöneticisi" agent exists, the owner lists Growth Analyst here
   (plan §7). As built since review #9 of phase 1b (2026-11-29): the agent must also be inside upstream's company-wide
   read boundary, the `company_scope:read` decision of `authorizationService(db).decide` on the company (the rule
   `assertWideTaskReader` applies to the fork's company-wide lists). It refuses a run saved under the
   `low_trust_review` policy, an agent whose own trust preset is low trust and an agent not found in the company; a
   refused agent reads as `none` with `outsideReadBoundary: true`, even when it is listed. The check runs after the
   scoped-key check and before the list is read.
5. Everyone else (other members, viewers, instance admins outside the company, every other agent) is `none`.

Two principals never go through `req.actor`:

- **Device key**: verified in the device router from the signed headers (§9.4). Its company and source come from
  the key row.
- **Setup agent**: only the report route accepts it, through `assertBoundSetupRun` (§7.4.3).

Helpers (each throws `HttpError` with the code shown):

| Helper | Allows | Otherwise |
|---|---|---|
| `requireOwner` | owner | agents 403 `business_finance_agent_forbidden`; others 403 `business_finance_owner_required` |
| `requireBudgetReader` | owner, marketing decider, authorized agent | 403 `business_finance_forbidden` |
| `requireBudgetWriter` | owner, marketing decider | agents 403 `business_finance_agent_forbidden`; others 403 `business_finance_forbidden` |
| `requireDraftWriter` | owner, marketing decider, authorized agent | 403 `business_finance_forbidden` |
| `requireAgentRun(req)` | an agent actor with `req.actor.runId` | 401 `agent_run_required` (agents that open cards need a run, as `createRoutedDecisionCard` records it) |
| `requireWithinReadBoundary(viewer)` (review #9) | every viewer except role `none` with `outsideReadBoundary` | 403 `business_finance_forbidden` (for the one route that serves agents of role `none`: a source's bound device agent asking for a connection) |
| `requireEnabledFor(viewer, settings)` | owners always; others only when `enabled_at` is set | 409 `business_finance_disabled` |

Signatures as built (decided in the build, 2026-11-28): `requireOwner(viewer)`, `requireBudgetReader(viewer)`,
`requireBudgetWriter(viewer)` and `requireDraftWriter(viewer)` return the narrowed viewer, and the `actorType` of role
`none` lets them answer an agent with `business_finance_agent_forbidden` from that one argument. `requireAgentRun(req)`
returns `{ agentId, runId }` and reads `req.actor`, so it also serves an agent whose role is `none` (a source's bound
device agent asking for a connection). `requireEnabledFor` takes the settings row because it needs the switch.
`financeError(code, message?, extra?)` builds every refusal with the status that `BUSINESS_FINANCE_ERROR_CODES` gives
the code.

### 5.2 Matrix

O = owner, MD = marketing decider, AA = authorized agent, M = other members and viewers, OA = other agents,
DK = device key, SA = the setup agent's run. "R" read, "W" write, "D" draft only, "—" refused.

| Endpoint (under `/api/companies/:companyId/business-finance` unless absolute) | O | MD | AA | M | OA | DK | SA |
|---|---|---|---|---|---|---|---|
| `GET /access` | R | R | R | R (role `none`) | R (role `none`) | — | — |
| `GET/PUT /settings`, `POST /enable`, `POST /disable` | W | — | — | — | — | — | — |
| `GET /areas` | R | R | R | — | — | — | — |
| `POST /areas`, `PATCH /areas/:id`, `POST /areas/:id/archive`, `DELETE /areas/:id`, `POST /areas/apply-template` | W | — | — | — | — | — | — |
| `GET /sources`, `POST /sources`, `PATCH /sources/:id`, `GET /sources/:id/secret-options`, `POST /sources/:id/{connect,test,activate,pull-now,disconnect,resend}`, `GET /sources/:id/{device-candidates,setup}`, `POST /sources/:id/device-setup`, and since 2026-12-01 `GET /sources/:id/oauth/google`, `POST /sources/:id/oauth/google/start` (§8.10.2) | W | — | — | — | — | — | — |
| `POST /device-setups/:id/{provider-done,recheck,cancel}` | W | — | — | — | — | — | — |
| `POST /device-setups/:id/report` | — | — | — | — | — | — | W (bound run only) |
| `POST /device/check` | — | — | — | — | — | W (pending or active key) | — |
| `POST /device/{ingest,rotate}`, `GET /device/status` | — | — | — | — | — | W/R (active key) | — |
| `GET /entries`, `GET /entries/:id`, `POST /entries`, `POST /entries/:id/void` | W | — | — | — | — | — | — |
| `GET/PUT /fx-rates` | W | — | — | — | — | — | — |
| `GET /summary` | R | — | — | — | — | — | — |
| `GET /budgets` | R | R | R | — | — | — | — |
| `PUT /budgets/areas/:areaId/months/:month`, `PUT /budgets/campaigns/:roadmapItemId` (direct approval) | W | — | — | — | — | — | — |
| `PUT /budget-drafts`, `POST /budgets/copy-month` | W | W | D | — | — | — | — |
| `POST /budget-requests` | W | W | — | — | — | — | — |
| `POST /budget-overruns` | W | — | W (run) | — | — | — | — |
| `GET /decision-links/:interactionId` | R | R (cards they decide: stop cards, phase 2) | — | — | — | — | — |
| `POST /connection-requests` | — (connects on Kaynaklar) | W (since 2026-11-30, §7.7) | W (run) | — | W (run) only as the bound device agent of that source | — | — |
| `GET /returns`, `GET /returns/campaigns/:id`, `GET /returns/long-term` (phase 2, 3) | R | R | R | — | — | — | — |
| `GET /campaigns`, `PATCH /campaigns/:id` (phase 2) | W | W | — | — | — | — | — |
| `POST /campaign-stops` (phase 2) | W | W | W (run) | — | — | — | — |
| `GET /roadmap-items/:id/money` (phase 2) | R | R | R | — | — | — | — |
| `PUT /roadmap-items/:id/money-settings` (phase 2) | W | W | — | — | — | — | — |
| `GET /month-closes/:month`, `POST /month-closes/:month/{close,reopen}`, `POST /month-closes/:month/reminders/:key/dismiss`, `GET /cash`, `PUT /cash/balance` (phase 3) | W | — | — | — | — | — | — |
| `GET /api/me/business-finance/summary` | R (owned companies) | — | — | R (empty list) | — | — | — |
| `GET /api/business-finance/oauth/google/callback` (2026-12-01, §8.10.2) | W (the owner who started the sign-in, still an owner) | — (a redirect with `owner_required`) | — | — (a redirect with `owner_required`) | — | — | — |

Notes:

- Marketing deciders answer marketing (stop) cards in the Decision Center, and owners answer every routed card
  (the live rule, `doc/departments.md` "Who may do what"). Budget cards are decided by owners only (§10.2).
- P&L, ledger, sources and settings are never open to agents (plan §7, decisions). Card texts carry only the
  numbers the decision needs.
- The campaign "Para" tab follows §7 of the plan (owner, marketing deciders, authorized agents), not §6's
  "Kampanyayı görenler" (conflict I26, §11.4).
- **Product names for viewers who are not owners** (round 8, decision 6): `GET /areas` and `GET /budgets` name an
  area's product (`projectName`) only when the viewer may read that project in the company, checked once per product
  with the fork's own project read rule (`authorizationService(db).decide` with `project:read`, the check of
  `GET /companies/:companyId/projects`: same-company visibility, the low-trust agent boundaries, and private projects,
  which only their access members read; `hideUnreadableProjectNames` in `areas.ts`). A refused product keeps its
  `projectId` and loses its name; owners see every name. The area itself and its numbers stay visible, because the area
  is the budget subject.
- As built in phase 1b (round 7): an agent that opens a card (an overrun or a connection request) must be inside a run
  (401 `agent_run_required`), and inside the card transaction upstream's `assertAgentRunWriteAllowed` checks that the run
  may still write (403 `agent_run_cancelled` for a stopped run, `case_handoff_run_yielded` for a handed-off one), because
  upstream's interaction actor carries no run id. People never open a connection request (403
  `business_finance_forbidden`), and neither does a task-scoped or skill-test key. Since 2026-11-30 (owner request,
  §7.7) one kind of person does: a marketing decider asks the owners, with or without a product; owners (who connect a
  source themselves on Kaynaklar, and are told so) and every other person still get 403 `business_finance_forbidden`,
  a viewer the company-access 403 first. `GET /decision-links` answers 404, not 403, to agents and to anyone who may not
  read the card, so a card renders no block.
- **Low-trust runs** (review #9 of phase 1b, 2026-11-29): an agent run that upstream's company-wide read decision
  refuses reads as role `none` (§5.1 item 4), so the AA column does not apply to it even when the agent is listed:
  `GET /access` answers role `none`; `GET /areas`, `GET /budgets`, `PUT /budget-drafts`, `POST /budgets/copy-month` and
  `POST /budget-overruns` answer 403 `business_finance_forbidden`; and `POST /connection-requests` answers the same 403,
  the source's bound device agent included (`requireWithinReadBoundary`, checked before the run).
- **Host tasks of open finance cards** (decision A of the phase-1b review, 2026-11-29; §10.1): `DELETE /api/issues/:id`
  answers 409 `business_finance_card_open` to everyone, and closing or cancelling the task (`PATCH /api/issues/:id`, a
  review-approval comment) is for owners and the local board only (403 `business_finance_card_owner_required`). Since
  phase 2 (round 10) a tree-control cancel (`POST /api/issues/:id/tree-holds` with mode `cancel`) whose tree holds such
  a task is owner-only too (§10.1).
- **Phase 2 as built** (round 10, 2026-11-29; every route checks company access and the role first, then the module
  switch for non-owners, 409 `business_finance_disabled`, then the query or the strict body):
  - `GET /returns` and `GET /returns/campaigns/:id` use `requireBudgetReader` (others 403 `business_finance_forbidden`,
    a listed agent's low-trust run included); a viewer who is not an owner gets no name of a product they may not read
    (decision 6 of phase 1b, `products[].name` null). Since round 13 (decision A of the phase-2 review) the same check
    covers Getiri's `sources`: for a viewer who is not an owner, agents included, each automatic source of a product
    they may not read keeps its id, status and last data day but is named by its service only ("Adapty", because a
    stored "<service> · <product>" name would give the product away), and the list is sorted again. One `project:read`
    check per product, with the helper of `GET /areas` and `GET /budgets` (`hideUnreadableProjectNames`); owners see
    every name.
  - `GET /campaigns` and `PATCH /campaigns/:id` use `requireBudgetWriter` (agents 403 `business_finance_agent_forbidden`,
    other people 403 `business_finance_forbidden`); `attributionKey` in the body is the owner's (403
    `business_finance_owner_required` for a marketing decider). Marketing deciders also set the "Dikkat" mark there.
  - `POST /campaign-stops`: owners and marketing deciders open the card as themselves; an authorized agent needs a run
    (401 `agent_run_required`, then upstream's run codes inside the card transaction); everyone else 403
    `business_finance_forbidden`.
  - `GET /roadmap-items/:id/money` uses `requireBudgetReader`; `PUT …/money-settings` uses `requireBudgetWriter`, so
    agents get 403 `business_finance_agent_forbidden`. `screenSources` (the Adapty sources a screen may name) go to
    owners and marketing deciders only (a marketing decider sees the sources of products it may read), never to agents;
    `byProduct[].name` follows decision 6.
  - Stop cards are decided by the deciders of the room that decides marketing, the same people who hold the marketing
    decider role (decision 4 of round 11, §10.4), so every person who may answer a stop card also reads its money
    block and Getiri.
  - Round 12: `PUT /budgets/campaigns/:roadmapItemId` is owner-only (`requireOwner`: agents 403
    `business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`; also while the module is
    off), and `POST /budget-requests` with `roadmapItemId` keeps the route's `requireBudgetWriter` (owners and marketing
    deciders; agents 403). The campaign's card goes to the active owners.
  - **Cards on a private product** (decision B of the phase-2 review, round 13; §10.1): a finance card's host task sits
    in its product's project, so on a private project it is private too. The card's deciders and the active owners get
    an explicit read grant on that task when the card opens, and settle-on-read restores a missing one, so the people
    who decide a card always see it in the Decision Center while other members still do not see the product's name
    through it. The money block's readers are exactly that audience, so a decider reads the product the card is about
    even when they may not read that project elsewhere (the card's own question names it).
- **Phase 3 as built** (round 14, 2026-11-29; integrated in round 15):
  - The four month-close routes and both cash routes use `requireOwner` (agents, authorized agents included, 403
    `business_finance_agent_forbidden`; other people 403 `business_finance_owner_required`) and work while the module is
    off, like every owner route; a malformed path month answers 400 `invalid_query` and a malformed recurring key 404
    `not_found`, both before the role check (§5.3 step 1). They are in `BOARD_ONLY_OPERATIONS` (§12.2). An agent never closes a month,
    types a balance or reads the cash view (H2: the balance is a figure only the owner types).
  - `GET /returns/long-term` uses `requireBudgetReader` (owner, marketing decider, authorized agent; others 403
    `business_finance_forbidden`, a listed agent's low-trust run included), then the module switch for non-owners (409
    `business_finance_disabled`), then Getiri's query schema (400 `invalid_query`). A viewer who is not an owner gets no
    name of a product they may not read (`products[].name` null, decision 6 of phase 1b). It settles nothing and writes
    nothing. It stays open to board and agent callers in OpenAPI, like `GET /returns`.

### 5.3 Order of checks and common errors

Every route follows this order, so an agent or non-owner always gets its 403 before anything about the body:

1. Path ids: a malformed uuid answers 404 `not_found` before any database read (`financeCompanyIdParam` and
   `financeIdParam` in `access.ts`, the pattern of `server/src/routes/departments.ts:198`); a malformed month or day
   answers 400 `invalid_query`.
2. `resolveFinanceViewer` (company access, role) and the route's `require*` helper.
3. `requireEnabledFor` for non-owners.
4. Body: strict zod schema parsed **inside** the handler after the checks (the agent-integrations order), 400
   `Validation error` with zod details; the month close and cash routes answer 400 `invalid_body` instead, with the
   zod issues in `details.issues` (decision 6 of round 15, §6.1).
5. Rows: every lookup filters by `company_id`; a missing row or another company's row answers 404 `not_found`.
6. State conflicts: 409 with a code. Semantic problems: 422 with a code. Rate limits: 429 with `Retry-After`.

Error bodies use the repository shape `{ error, code?, details? }` (`server/src/middleware/error-handler.ts`);
owner-facing refusals are Turkish, others English; the UI maps codes to `finance.json` texts. `financeError` always
puts the code into `details`, so finance refusals answer `{ error, code, details }`.

Decided in the build, 2026-11-28:

- Owner-only routes do not call `requireEnabledFor` (owners always pass it), so they work while the module is off.
- Company existence is checked after company access: a well-formed company id that passes company access but does
  not exist answers 404 `not_found`.
- `POST /sources` checks `service_not_available` before the product lookup, since it needs no read.

---

## 6. API

### 6.1 Conventions

- Root `/api/companies/:companyId/business-finance` (`server/src/routes/business-finance.ts`, routes written as
  plain string literals so `server/src/__tests__/openapi-routes.test.ts` sees them), plus the device router and
  `/api/me/business-finance/summary`. Every route is registered with `registerForkRoute` (tag
  `business-finance`, §12.2).
- **Literal paths.** In the tables, `GET /access` stands for the Express literal
  `router.get("/companies/:companyId/business-finance/access", …)` in `business-finance.ts` (mounted under `/api`) and
  for `/api/companies/{companyId}/business-finance/access` in OpenAPI. The device routes are built in
  `business-finance-device.ts` from one constant, `` router.post(`${DEVICE_PATH}/check`, …) `` with
  `DEVICE_PATH = "/companies/:companyId/business-finance/device"` (mounted with `app.use("/api", …)` before
  `actorMiddleware`); the route-coverage test reads that constant from the file and substitutes it (as built,
  2026-11-28). The cross-company read is `router.get("/me/business-finance/summary", …)`
  in `business-finance-summary.ts` (phase 1b, next to the company summary; the first design placed it in
  `business-finance.ts`). The phase-1b routes live in five router files (§1.4), each with literal paths.
- Mutations write one activity row (§12.1) unless nothing changed. Activity details never carry amounts, campaign
  names or secrets (H11).
- Every finance response sets `Cache-Control: no-store`. Built (2026-11-28) as a router-level middleware in
  `business-finance.ts` on `/companies/:companyId/business-finance` and `/me/business-finance`, which runs before every
  handler, so refusals carry it too. The other finance routers set it the same way for their own paths, so the header
  never depends on mount order (the device router is mounted before the main API router).
- Amounts are cents strings, ratios 4-decimal strings, percents decimal strings (§3.1).
- `month` query parameters default to the current month in the finance time zone.
- **Agents reach these routes through the bridge allowlist** on sandbox, SSH-runner and Mac Fleet runs: the run's
  callback bridge forwards only the routes on `DEFAULT_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST`
  (`packages/adapter-utils/src/sandbox-callback-bridge.ts`, its Fork block, 2026-12-01), which lists the agent routes of
  §5.2 (the AA, OA and SA columns, the kit's setup report of §9.3 included) and no owner route; the signed `/device/*`
  routes never use a run's bridge (§9.4). A route newly opened to agents is added there too.

Common codes (`BUSINESS_FINANCE_ERROR_CODES` in shared, with the status each one uses):

| Status | Codes |
|---|---|
| 400 | `invalid_query`, Validation error (zod), `invalid_body` and `cash_balance_day_out_of_range` (phase 3, round 15) |
| 401 | `agent_run_required`; device: `device_signature_missing`, `device_key_unknown`, `device_key_revoked`, `device_timestamp_skew`, `device_signature_invalid`, `device_nonce_reused` |
| 403 | `business_finance_owner_required`, `business_finance_forbidden`, `business_finance_agent_forbidden`, `setup_agent_required`, `device_key_pending`, `device_key_wrong_company`, `device_sole_credential`, `source_scope` |
| 404 | `not_found` |
| 409 | `business_finance_disabled`, `source_exists`, `source_wrong_mode`, `source_not_tested`, `source_not_connected`, `secret_missing`, `source_pull_running`, `source_not_accepting`, `business_finance_secret_shared`, `device_setup_open`, `device_setup_closed`, `device_setup_wrong_state`, `device_keys_already_reported`, `device_key_in_use`, `device_provider_key_in_use`, `device_recheck_open`, `area_key_taken`, `area_channel_product_taken` (round 8), `area_archived`, `area_has_open_request`, `area_in_use`, `budget_request_open`, `overrun_card_exists`, `overrun_cards_off`, `no_overrun`, `stop_card_exists`, `stop_cards_off`, `stop_card_too_soon`, `not_losing`, `connection_request_open`, `source_already_connected`, `entry_already_voided`, `month_closed`, `month_not_ready`, `previous_month_open`, `next_month_closed`, `currency_changed`, `timezone_changed`, `cash_balance_missing`, `source_app_taken` (AppsFlyer, 2026-11-30, §8.9.2), `oauth_public_url_missing`, `source_covers_entry`, `manual_overlap` (AdMob and DigitalOcean, 2026-12-01, §8.10, §8.11) |
| 413 | `device_body_too_large` |
| 415 | not JSON (device ingest) |
| 422 | `link_not_in_company`, `invalid_time_zone`, `reporting_currency_fixed`, `thresholds_invalid`, `agent_not_in_company`, `agent_not_pinned`, `agent_inactive`, `environment_not_allowed`, `apple_device_in_use`, `secret_not_selectable`, `service_not_available`, `source_name_invalid` (round 6), `vendor_required`, `category_not_manual`, `area_required`, `area_not_allowed`, `area_channel_mismatch`, `area_product_required` (phase 2), `campaign_not_in_area`, `attribution_key_invalid` (round 13), `budget_month_past`, `reason_has_numbers`, `fx_rate_missing`, `fx_recompute_too_large`, `ingest_rows_invalid`, `device_report_invalid`, `decision_card_invalid`, `month_not_past` |
| 429 | rate limits (device routes, "Dene") |

One refusal uses a code outside this table: activation answers 409 `binding_missing` (round 6, §6.2.5), the source
error code the pull and "Dene" give for the same problem (`BUSINESS_SOURCE_ERROR_CODES`, §2.4.4), so the screens show
its existing text (`finance.sourceErrors.binding_missing`).

Phase 1b adds (round 7, 2026-11-29):

- Card openers pass upstream's run checks, so an agent may also get upstream's 403 `agent_run_cancelled` or
  `case_handoff_run_yielded` (§5.2 notes); these codes are not in the finance table.
- Two refusals of `POST /entries` and the void's replacement are 400s without a code, because a code would need new
  screen texts: an invoice asset that is not PDF, JPEG or PNG (`details.field: "attachmentAssetId"`, `contentType`), and
  `adjustsMonth` sent for an open month or naming another month than the day's closed month
  (`details.field: "adjustsMonth"`). The screens show a general text for them.
- Query strings answer 400 `invalid_query` with `details.issues` (zod failures and a bad cursor included); bodies keep
  the zod 400 Validation error.
- Round 9 (decision A of the phase-1b review, 2026-11-29): the issue routes refuse to delete an open finance card's host
  task with 409 `business_finance_card_open` and refuse its close or cancel by anyone but an owner with 403
  `business_finance_card_owner_required`, each with `code` and `details.params` `{ linkId, kind }` and a Turkish-only
  message, like the design-history guard (§10.1). They are not in `BUSINESS_FINANCE_ERROR_CODES` (the UI test requires
  a Turkish and an English text for every code there, and no finance screen calls those routes), and the OpenAPI
  entries of `DELETE` and `PATCH /api/issues/{id}` do not list them.

Phase 2 adds (round 10, 2026-11-29):

- 422 `area_product_required` (`details.field: "projectId"`, Turkish and English texts in `finance.json`): an area of a
  channel whose spend comes from a per-product source (`apple_ads`, `meta`, `google_ads`, `tiktok`; the shared
  `businessAreaNeedsProduct`) needs a product (§6.3.1).
- `POST /api/issues/:id/tree-holds` with mode `cancel` answers 403 `business_finance_card_owner_required` (Turkish
  message, `details.params` `{ linkId, kind, issueId }`) when the tree holds an open finance card's host task and the
  caller is not an owner, before the hold is created (§10.1). Like round 9's issue-route codes it is outside
  `BUSINESS_FINANCE_ERROR_CODES`.
- Two refusals of `PUT …/money-settings` are 400s without a code, the phase-1b precedent for refusals that would need
  new screen texts: a screen another campaign holds (`details: { field: "screens", index, reason:
  "screen_in_other_campaign", roadmapItemId }`) and an id that is an ad campaign of that source (`details: { field:
  "screens", index, reason: "not_a_screen" }`). Round 10's third, a target on a campaign with no budget row
  (`reason: "campaign_budget_missing"`), is gone since round 13: such a target is kept on a target-only row (decision E
  of the phase-2 review, §2.3.3). The screen words each `reason` itself and marks the refused screen row (§11.1).
- Round 12: `POST /budget-requests` no longer answers 422 `area_required`: a request with `roadmapItemId` opens a
  campaign budget card (§6.3.5). The code stays in the table for the ledger (§6.3.2).
- Round 13 (decision F of the phase-2 review): 422 `attribution_key_invalid` (`details: { field: "attributionKey",
  reason: "pattern" | "test_campaign" }`, Turkish and English texts in `finance.json`): `PATCH /campaigns/:id` refuses
  an attribution key the Adapty pull cannot read (§6.4).
- A non-numeric ratio (for example `"abc"`) in any ratio field (settings, areas, budgets, money settings) is a 400
  Validation error; before, the shared `businessRatioSchema`'s refine ran after its failed pattern and answered 500.
- The batch writer refuses a row outside what its batch replaces with 422 `ingest_rows_invalid`, reason `not_replaced`
  (§6.6.4); only the pull's own phase-2 batches can meet it.

Phase 3 adds (round 14, 2026-11-29; round 15 for decision 6):

- The month close uses the codes the table already held (`month_closed`, `month_not_ready`, `previous_month_open`,
  `next_month_closed`, `month_not_past`) plus two it reuses: 409 `month_closed` when the month is closed already (close
  and dismissal) and 422 `fx_rate_missing` (`details { currency, day }`) when a store report's currency has no rate on or
  before the month's last day. The cash view uses `cash_balance_missing` (also with `details.reason:
  "balance_after_month"` and `balanceDay`) and `invalid_query` (a month more than 12 months ahead, `details { field:
  "month", max }`).
- **Every refusal of the cash and month-close routes carries a code** (decision 6 of round 15): two 400 codes join the
  table, with Turkish and English texts in `finance.json`: `invalid_body` (a body the route's strict schema refuses,
  `details.issues` with the zod issues; `parseFinanceBody` in `access.ts`, used by the close, reopen and dismissal and by
  `PUT /cash/balance` instead of the generic zod "Validation error") and `cash_balance_day_out_of_range` (a bank
  balance day after today or more than 400 days back, `details { field: "day", min, max }`, which Nakit's form words
  with the allowed days). The other finance routes keep the zod 400 Validation error for bodies. Outside the finance
  codes stay only the checks these routes share with every route before their own: upstream's authentication (a plain
  401 without a code), its company access (403 without a code for another company's key, a person without access to
  the company, or a viewer's write) and the JSON parser's 400 "Invalid JSON body" for a body that is not JSON.
- A batch's store report for a closed month refuses the batch with 422 `fx_rate_missing` when the report's currency
  has no rate on or before the month's last day (decision 4, §6.6.6 step 9).

AdMob and DigitalOcean add (2026-12-01, §8.10, §8.11):

- 409 `oauth_public_url_missing` (`POST /sources/:id/oauth/google/start` on a server without an https public address;
  `GET /sources/:id/oauth/google` names the same code in its 200 body), 409 `source_covers_entry` (`POST /entries`, and
  a void's replacement that is new money, for money a connected AdMob or DigitalOcean source covers on that day,
  `details: { sourceId, service, from }`, §6.3.2) and 409 `manual_overlap` (activation over manual rows of the money the
  source will own, and `PATCH /sources/:id` setting a replaced invoice over manual rows of it, `details`
  `BusinessManualOverlapDetails`, §6.2.4, §6.2.5).
- 400 `invalid_body` from `connect` with `details.field`: `"expiresAt"` (a DigitalOcean key without its expiry) or
  `"credentials"` with `reason: "admob_credentials"` (an AdMob value that is not Finance's credentials JSON) or
  `reason: "digitalocean_token"` (a DigitalOcean token that is not one printable word of 20 to 500 characters; the value
  is never echoed), and from `createBusinessSource` for a caller without the route's schema (`appId`, `projectNames`,
  `replacesRecurringKey`, `projectId`); the routes' strict schemas answer their zod 400 first.
- The source error code `project_not_found` (permanent; DigitalOcean's "Dene" only, §8.11.3) is, like `binding_missing`,
  not in this table.
- Google's callback answers no code: every outcome is a 303 to the source's key page with `?google=<result>`
  (`BUSINESS_GOOGLE_OAUTH_RESULTS`, §8.10.2).

### 6.2 Phase 1a: module, sources and connections

#### 6.2.1 `GET /access`

- Who: any actor that passes company access. Never 403 for a member: role `none` hides the menu row.
- Response `BusinessFinanceAccess`:

```ts
{ enabled: boolean; role: "owner" | "marketing_decider" | "agent_reader" | "none";
  tabs: Array<"overview" | "budget" | "returns" | "cash" | "entries" | "sources" | "settings">;   // owner: all built tabs; MD: budget (+ returns); others: []
  can: { setBudget: boolean; requestBudget: boolean; draftBudget: boolean; mapCampaigns: boolean; openOverrunCard: boolean; openStopCard: boolean };
  counts: { areasOver: number; sourcesNeedingAttention: number; openStopCards: number } | null;   // null for role none and for agents
  features: typeof BUSINESS_FINANCE_FEATURES }
```

Decided in the build, 2026-11-28:

- While the module is off, only owners get tabs, abilities and counts: everyone else gets empty `tabs`, every ability
  `false` and `counts: null`. Owners keep every built tab while it is off (overview, budget, entries, sources,
  settings; returns and cash stay hidden until `BUSINESS_FINANCE_FEATURES` turns them on).
- `mapCampaigns` and `openStopCard` also need `BUSINESS_FINANCE_FEATURES.returns`; `openOverrunCard` and
  `openStopCard` follow the Ayarlar switches (`overrun_cards_enabled`, `stop_card_suggestions_enabled`).
- A marketing decider's `sourcesNeedingAttention` is always 0, because sources are owner-only. `areasOver` runs the
  shared §4.3 calculation on every read (a handful of indexed queries over at most 38 daily rows per area).
- Phase 1b (round 7): `areasOver` is `totals.areasOver` of the one per-area month loader, `loadBusinessBudgetMonth`
  (`budgets.ts`), which `GET /budgets`, the summary and the overrun card read too, so the menu count, Bütçe and Genel
  bakış always agree (`countAreasOver` in `settings.ts` calls it). Round 8 (decision 1): like `GET /budgets` and
  `GET /summary`, `GET /access` first settles the company's ended finance cards (§10.6) for a caller who gets counts,
  so a card that ended without an answer route never shows as open on any screen. That settling also sends a stale
  request (a budget `requested` with no open link) back to a draft (decision A of the phase-1b review, §10.6).
- Review #9 of phase 1b (2026-11-29): an agent run outside upstream's company-wide read boundary (a low-trust run)
  reads `role: "none"` here, with no abilities, even when the agent is listed (§5.1 item 4).
- Phase 2 (round 10): with `BUSINESS_FINANCE_FEATURES.returns` on, owners get the tabs `overview`, `budget`,
  `returns`, `entries`, `sources` and `settings` (in that order) and marketing deciders `["budget", "returns"]`;
  `can.mapCampaigns` is true for owners and marketing deciders, and `can.openStopCard` for owners, marketing deciders and
  authorized agents while `stop_card_suggestions_enabled` is on (for owners also while the module is off, for the others
  only while it is on). `counts.openStopCards` counts the open `campaign_stop` links.
- Phase 3 (round 14): with `BUSINESS_FINANCE_FEATURES.cash` on, owners also get `cash` after `returns` (`overview`,
  `budget`, `returns`, `cash`, `entries`, `sources`, `settings`; `builtTabs` in `access.ts`), also while the module is
  off; marketing deciders and agents get no new tab or ability. `monthClose` and `longTerm` add no tab: Ay kapanışı
  sits under Genel bakış and 60 günden sonrası under Getiri (§11.1).

#### 6.2.2 `GET /settings`, `PUT /settings`

- Who: owner. Works while the module is off (Kurulum).
- `GET` response `BusinessFinanceSettings`: every column of §2.3.1 in camelCase, plus
  `setup: { areas: boolean; sourcesConnected: number; sourcesTotal: number; budget: boolean; target: boolean }` and
  `agentReaders: Array<{ id: Uuid; name: string; status: string }>`. A missing row reads as the defaults
  (`enabledAt: null`); the row is created by the first `PUT` or `POST /enable`, or, since 2026-11-30, when the company
  is created (Finance on by default, §6.2.3).
- `PUT` body `businessFinanceSettingsUpdateSchema` (strict, every field optional): `timeZone`, `incomeBasis`,
  `includeSalaries`, `includeFixedCosts`, `verdictDays`, `verdictProfitableMin`, `verdictBorderlineMin`,
  `earlyAgeDays`, `earlySpendMinCents`, `budgetWarnPercent`, `budgetWarnEnabled`, `overrunCardsEnabled`,
  `lateSourceWarningEnabled`, `stopCardSuggestionsEnabled`, `agentReaderIds: Uuid[] (≤ 20)`, `targetConfirmed: true`,
  `cashSettings` (phase 3), `deviceKitVersion: string(1..40) | null` and `deviceKitSha256: 64 hex characters | null`
  (the expected kit, §2.3.1; `null` clears it). `reportingCurrency` other than `"USD"` → 422 `reporting_currency_fixed`.
- Errors: 422 `invalid_time_zone`, `thresholds_invalid`, `agent_not_in_company` (every agent id must be a
  non-terminated agent of this company).
- A time-zone change notifies the pull queue and moves the waiting daily deadlines in the same transaction (§8.6;
  which deadlines move is below).
- Activity `business_finance.settings_updated` `{ changed: string[] }`.

Decided in the build, 2026-11-28:

- A time-zone change moves only a **waiting** daily pull: a connected source with `failure_count = 0` and
  `next_pull_at` in the future gets `nextDailyPullAt(newZone, pull_local_time, now)`. A due or overdue pull, a backfill
  in progress and a retry after a failure keep their deadline, and the next success computes the daily slot from the
  new values. Recomputing every source literally would push a due pull to the next day and cancel retries.
  `PATCH /sources/:id { pullLocalTime }` uses the same rule (`rescheduledDailyPull` in `sources.ts`); both notify the
  queue before the write.
- Values are cleaned before saving: the time zone in its canonical `Intl` form (`america/new_york` becomes
  `America/New_York`), agent ids de-duplicated and lower-cased, `reportingCurrency` `usd` accepted as USD, the kit
  SHA-256 lower-cased.
- The first `PUT` creates the row even when no value changes; activity is written only when something changed.
- `setup`: `areas` = any area that is not archived; `sourcesConnected` / `sourcesTotal` count only pull and device
  sources (the three default sources are left out), by stored `connected`; `budget` = an approved budget of a live area
  for this month, or an earlier one that carries over (§4.3); `target` = `target_confirmed_at` is set. Since 2026-11-30
  (owner request, §7.7) `sourcesWaiting` counts the pull and device sources whose connection was started and does not
  work yet (stored `setting_up` or `error`); Kurulum's sources step waits only on it, so no source, or one never
  connected (`not_connected`), holds the setup up.
- `cashSettings` (phase 3; decision 5 of round 15): a partial object is merged into the stored one, so a body that
  sends only `storePayoutLagDays` keeps the stored `inAppAdsPayoutMonthsLater` and `inAppAdsPayoutDay` (before round
  15 the whole object was replaced and a missing key fell back to its default). Each key keeps the schema's bounds;
  the field counts as changed (and is named in `changed`) only when the merged object differs from the stored one.
  Nakit's payout-day editor sends all three keys anyway (§11.1).

#### 6.2.3 `POST /enable`, `POST /disable`

- Who: owner. Body `{}`.
- `enable`: creates the settings row when missing, sets `enabled_at`/`enabled_by_user_id`, and creates the default
  sources when missing: `manual-expenses` (`manual_expenses`), `manual-income` (`manual_income`) and
  `paperclip-costs` (`paperclip_costs`), all stored `connected`. Notifies the pull queue (connected server-pull sources
  become eligible). Idempotent: an enabled module answers 200 with no activity.
- `disable`: clears `enabled_at`. Data stays; pulls stop (eligibility, §8.2); only device batches get 409
  `business_finance_disabled`, while the device check and status (round 5) and key rotation (round 6, decision 1) still
  answer (§9.4 step 11: a device setup started during Kurulum activates, like a server-pull source); non-owners lose
  access. Notifies the pull queue.
- Response: settings. Activity `business_finance.enabled` / `business_finance.disabled`.
- Decided in the build, 2026-11-28: `enable` on an enabled module writes nothing, so it does not recreate a missing
  default source. A default source counts as present when a non-archived source of that service with no product
  exists; a new one takes its key, or the next free `-2`, `-3`, …, and its Turkish service name. `disable` on a
  module that is off (or has no row) writes nothing; it clears only `enabled_at` and keeps `enabled_by_user_id`.
- Owner 2026-11-30 ("Finansı her şirkette otomatik açık yap"): Finance is on by default. The eight companies that
  were not archived were switched on through `POST /enable` on 2026-11-30 (activity by the owner). Every new
  company starts on: `companyService.create` (the board's new company and new-company imports) calls
  `enableBusinessFinanceByDefault` (`server/src/services/business-finance/settings.ts`), which acts only on a company
  without a settings row, so an owner's own on or off stays. The row is created with `enabled_at` set and a null
  `enabled_by_user_id`; the three default sources above are created with a null `created_by_user_id`; the pull queue
  is notified; one system activity row `business_finance.enabled` carries `{ defaultOn: true }`. A failure never fails
  the company creation: it is logged with its safe codes only, and the company keeps Finance off until the owner
  switches it on. Test: `server/src/__tests__/business-finance-default-on.test.ts`.

#### 6.2.4 Sources

| Route | Body / query | Response | Errors | Activity |
|---|---|---|---|---|
| `GET /sources?month=` | | `{ month, asOfDay, financeTimeZone, sources: BusinessSourceView[] }` | | — |
| `POST /sources` | `businessSourceCreateSchema`: `{ service: "adapty" \| "apple_ads" \| "appsflyer" \| "admob" \| "digitalocean" (phase 3 adds the others), projectId?: Uuid, name?: string(1..80), appId?: string, projectNames?: string[], replacesRecurringKey?: string \| null }`; `projectId` is required for every service but `digitalocean` (2026-12-01: optional, none = "Ortak"); `appId` is required for `appsflyer` (`^id[0-9]+$`, at most 32 characters; §8.9.2) and `admob` (`^ca-app-pub-[0-9]{1,20}~[0-9]{1,20}$`, at most 52; §8.10.2) and refused for every other service; `projectNames` (1–10 DigitalOcean project names, each 1–175 characters after NFC and trimming, on one line, duplicates dropped) is required for `digitalocean` and refused for the others; `replacesRecurringKey` (a `servers:` recurring key or null, default `servers:digitalocean`) is DigitalOcean's only (§8.11.2); each refusal a 400 from the schema | 201 `BusinessSourceView`; key from service and product name, the name cleaned (below) | 422 `source_name_invalid` (details `{ field: "name" }`; round 6, before: a 400 without `code`) for a typed name that cleans to empty, before any row is read; 409 `source_exists` (one per service and product; a DigitalOcean source one per company, also from the partial unique index), 409 `source_app_taken` (`{ field: "appId" }`: another live source of the company reads that AppsFlyer or AdMob app), 422 `service_not_available`, 404 unknown product, 422 `link_not_in_company` | `business_finance.source_created` `{ sourceId, service, projectId }` (`projectId` null for a DigitalOcean source without a product) |
| `PATCH /sources/:sourceId` | `businessSourceUpdateSchema`: `{ name?, pullLocalTime? ("HH:MM", 04:00–10:59), lateAfterHours?, expectedAccountCount?, fieldMapping? (Adapty only, §8.8.3), expiresAt?: ISO \| null, resetProviderLocks?: true, projectNames?: string[], replacesRecurringKey?: string \| null }` (the last two DigitalOcean only, 2026-12-01) | `BusinessSourceView` | 422 `source_name_invalid` for a `name` that cleans to empty (as above), 409 `source_wrong_mode` (field rules below), 409 `manual_overlap` (a replaced invoice set over manual rows of it on a DigitalOcean source that owns its history, below), 404 for an archived source | `business_finance.source_updated` `{ sourceId, changed }` |

`BusinessSourceView`:

```ts
{ id: Uuid; key: string; name: string; mode: SourceMode; service: SourceService; projectId: Uuid | null; projectName: string | null;
  displayStatus: SourceDisplayStatus; statusCode: string | null; message: string | null;     // §7.2
  secret: { configured: boolean; origin: "created" | "selected" | null; latestVersion: number | null; lastRotatedAt: string | null;
            testedVersionMatches: boolean | null } | null;                                   // server_pull only, never a value
  expiresAt: string | null; expiresInDays: number | null;
  schedule: { kind: "server_daily"; localTime: string; timeZone: string } | { kind: "device_daily"; utcTime: "05:00" }
          | { kind: "manual_monthly" } | { kind: "continuous" };
  lastSuccessAt: string | null; lastDataDay: Day | null; nextPullAt: string | null; failureCount: number;
  coverage: { daysSoFar: number; daysWithData: number; missingDays: Day[] } | null;            // §7.2
  backfill: { from: Day; cursor: Day | null; doneDays: number; totalDays: number } | null;    // "183 günün 41'i tamam"
  lateAfterHours: number;                                                                      // the source's own late_after_hours (§7.2)
  lastTestOkAt: string | null;               // server pull: the stored passing "Dene" (current version: secret.testedVersionMatches)
  resend: { from: Day; doneDays: number; totalDays: number } | null;                          // "Şu günden yeniden çek" in progress (below)
  device: { agentId: Uuid | null; agentName: string | null; deviceName: string | null; keyState: KeyState | null; keyFingerprint: string | null;
            lastCheck: { at: string; passed: boolean; code: string | null } | null } | null;    // lastCheck: round 5 (D8)
  providerLocks: { currency: string | null; timeZone: string | null; timeZoneDiffersFromFinance: boolean };
  monthTotals: { entryCount: number; usdCents: Cents } | null;                                 // manual and internal sources
  reminders: Array<{ recurringKey: string; vendor: string; category: string; lastEnteredDay: Day }>;   // manual_expenses only
  openSetupId: Uuid | null; openConnectionRequest: { interactionId: Uuid } | null;
  providerApp: { appId: string; appName: string | null; currency: string | null } | null;   // AppsFlyer, AdMob (§8.9.2, §8.10.2)
  digitalocean: { projectNames: string[]; replacesRecurringKey: string | null; estimateAvailable: boolean | null;
                  invoicedMonth: Month | null; currentMonth: { month: Month; usdCents: Cents | null };
                  previousMonth: { month: Month; usdCents: Cents | null } } | null }        // DigitalOcean only (§8.11.2)
```

Decided in the build, 2026-11-28:

- **Cards** are built in `source-views.ts` (`buildSourceView`, `buildSourceViews`, `listBusinessSourceViews`) with a
  fixed number of company-scoped queries whatever the number of sources, ordered by service, then product name, then
  name. Every route that answers with a source uses them.
- **Key and name:** the key is `businessSlug("<service> <product name>")`, so `apple_ads` for "Örnek uygulama A"
  becomes `apple-ads-ornek-uygulama-a`; a taken key (archived sources included) gets `-2`, `-3`, … The default name is
  `<service tr> · <product>`. Round 5 (review finding #1; any agent that can read a project can rename it): every
  stored name, default or typed, passes `cleanBusinessSourceName` in `sources.ts` (NFC; quotes dropped; backticks,
  `$`, `;`, `|`, `&`, `<`, `>`, `~`, `\`, control, bidi and zero-width characters and line breaks become a space;
  spaces collapsed; at most 80 characters, `…` marks a cut). The default is `<service tr> · <cleaned product>`, or the
  service label alone when the product cleans to empty (`defaultBusinessSourceName`); a typed name that cleans to empty
  answers 422 `source_name_invalid` with `details.field: "name"` before any row is read (round 6, decision 8: before, a
  400 without a code; "Kaynak ekle" shows the code's text under the name field, §11.1). A typed name that is empty,
  blank or over 80 characters is still refused by the strict schema with a 400 without a code. Existing rows are not
  rewritten. The device tasks no longer carry the name in any case (§7.4.2). A DigitalOcean source without a product
  (2026-12-01) takes the key `digitalocean` (`-2`, … after archived ones) and the service label alone as its default
  name, "DigitalOcean".
- **PATCH field rules** (409 `source_wrong_mode` with `{ field, mode }`): `pullLocalTime` and `expiresAt` only for
  server-pull sources (the device reports the Apple expiry); `fieldMapping` only for Adapty; `expectedAccountCount`
  only for device sources; `lateAfterHours` and `resetProviderLocks` only for server-pull and device sources; `name` for
  any source. A request that changes nothing writes nothing; a lock reset is listed as `providerLocks` in `changed`.
  Since 2026-12-01 `projectNames` and `replacesRecurringKey` only for DigitalOcean sources (`changed` lists
  `projectNames` and `replacesRecurringKey`, never the names or the key). New names, compared after cleaning, clear the
  stored passing "Dene" (`last_test_ok_at`, `last_test_secret_version`), because other names change money already
  booked; since the review fixes (`f0cff5d47d`) a working source (stored `connected` or `error`) also pauses like a new
  key does (stored `setting_up`, no deadline, the lease and the failure state cleared, the pull queue notified first)
  until "Dene" and activation, and `resend_from` moves back to `backfill_from`, so after activation its whole history
  is read again with the new names. A replaced invoice (not null) set on a source that already owns its history
  (`backfill_from` set, and stored other than `not_connected` or holding data) answers 409 `manual_overlap` with the
  manual rows of that invoice on or after `backfill_from`, as activation does, and changes nothing. A list or key the
  service refuses answers 400 `invalid_body` with its `field` (the strict schema's zod 400 comes first). An AdMob or
  AppsFlyer app id is never changed (no such field).
- **`secret`** is read through the source's system binding (`system` / `business-finance-source:<id>`, path
  `business_finance.api_key`; `source-views.ts` imports both constants from `source-credentials.ts`, so they are defined
  once). Only the secret's status, version and rotation time are selected, never a value or version material;
  `configured` needs the bound secret to be the source's `secret_id` and active.
- **`coverage`:** the first data day is the source's earliest ledger row or `backfill_cursor`, whichever is earlier; a
  source that never delivered shows no missing days. Round 6 (decision 6): while a system-opened re-read waits, the
  days it has not reached count neither in `coverage` nor in `backfill`. `loadUnreadGapDays` in `source-views.ts` takes,
  for each source with a `resend_from` cursor, the system `business_finance.resend_requested` rows that carry `to`
  (§12.1, among the newest rows already read for `resend`), and of each range `from`..`to` the days at or after the
  cursor that hold no ledger row of the source yet (a zeroed row counts; one company-scoped query, run only while such
  a gap waits). `sourceCoverage(…, unreadDays)` leaves them out of `daysWithData` and lists them first in
  `missingDays`; `backfillProgress(input, unreadDays)` leaves them out of `doneDays`. The owner's re-read rows carry no
  `to` and add nothing.
- **`monthTotals`:** manual sources sum the non-voided `manual` and `replacement` entries of days 1..`asOfDay` (expense
  direction for `manual_expenses`, income direction for `manual_income`); since phase 1b (round 8, decision 8) a
  replacement whose chain reaches an Adapty or Apple Ads row is left out, here and in `reminders`, because it is a
  corrected source figure (`ledger-provenance.ts`, the rule Kayıtlar's manual source filter uses, §6.3.2).
  `paperclip_costs` sums `cost_events` inside
  the finance-time-zone window up to `asOfDay`, and `entryCount` is the number of days with cost (one virtual row per day
  in Kayıtlar). Day boundaries are computed with `Intl` and passed to the database as instants (`width_bucket`), so
  Postgres never needs the zone name.
- **`reminders`** use expense-direction manual entries only, look back at most 400 days before the month, and leave out
  keys dismissed in `business_month_closes` and, since 2026-12-01, the `servers:` key a DigitalOcean source replaces
  for a month whose 1st it covers (§4.1.3, §8.11.5).
- **`providerApp`** (AppsFlyer since 2026-11-30, AdMob since 2026-12-01): the typed app id, and the app's name and
  currency as the last passing "Dene" stored them in `scope_proof` (kind `appsflyer_app` or `admob_app`); the currency
  falls back to the one the first batch locked. Null for every other service (§8.9.2, §8.10.2).
- **`digitalocean`** (2026-12-01, §8.11.2): a DigitalOcean source only, null for every other: its `projectNames` and
  `replacesRecurringKey`; `invoicedMonth` and `estimateAvailable` from `scope_proof` (kind `digitalocean_projects`,
  written by "Dene" and merged by each pull; null before either); `currentMonth` and `previousMonth` are this and last
  UTC month with the sum of the source's own non-voided rows of each (dated the 1st; `usdCents` null while there is
  none). The previous month's row is an estimate until its invoice is read.
- **`device`:** while a setup is open, the agent and device fall back to the open setup's. The key shown is the active
  key, else the newest pending key. `openSetupId` follows the setup expiry rule (`openDeviceSetupWhere`, round 5): an
  `active` setup is open even past `expires_at`, any other open state past it is not (§7.4.5). `lastCheck` (round 5,
  D8) is the last check of the setup whose `device_key_id` is the shown key (`passed` means its code is null), so an
  older or newer setup's check never replaces it; null without a key or a check of it.
- **`displayStatus`** (round 5, D2): a device source stored `setting_up` whose `statusCode` is a device check code
  (`scope_too_broad`, `account_count`, or `read_failed` as the latest code of a stopped key) reads `error` with that
  code (§7.2), and counts in `GET /access` `sourcesNeedingAttention`.
- **`secret.testedVersionMatches`** (round 5, D7): `true` while the stored passing "Dene" read the key's current vault
  version (`businessSourceTestHolds`, the rule activation applies, against the secret the binding names), `false`
  after a rotation on the vault page or when the binding no longer names that secret, `null` without a stored pass.
- `testedVersionMatches` and `device.lastCheck` are required in the shared type and null where absent (round 6,
  decision 9; they were optional although the server always sent them). `types.test.ts` in
  `packages/shared/src/business-finance/` fails the type check when one turns optional again or stops allowing null.
- `message` is the stored mapped `last_error` (null when only the computed expiry makes the source Hata);
  `expiresInDays` counts finance-time-zone days; `openConnectionRequest` matches an open link by source, or by service
  and product.
- **`lateAfterHours`, `lastTestOkAt` and `resend`** (added with key entry in round 2): `lateAfterHours` is the source's
  own `late_after_hours`, so Kaynaklar names each source's limit in its late rule. `lastTestOkAt` is the stored passing
  "Dene" since the key was saved (server pull; `null` for other modes). Activation also needs that test to be of the
  secret's latest vault version (`last_test_secret_version`, §2.3.8, round 4); since round 5 the view says so in
  `secret.testedVersionMatches` (D7), so the key flow opens on "Geçmişi doldur" after a reload only while it is not
  `false`, and after a rotation on the vault page it opens on "Dene" (§11.1). `resend` is set on a server-pull or
  device source while `resend_from` waits: `from` is the day asked, read back from the newest
  `business_finance.resend_requested` activity row at or before the cursor, whoever wrote it (the owner, or since round
  5 the system for an outage gap or owed days, §8.4 and §6.6.8; the schema has one `resend_from` column, and it moves
  forward while the re-read runs; one company-scoped read of at most the 200 newest such rows); without such a row
  `from` is the cursor. `doneDays` = days from `from` to the cursor, `totalDays` = days from `from` to yesterday in the
  finance time zone.

#### 6.2.5 Key entry (server-pull sources; §7.3 has the flow)

Code: `server/src/routes/business-finance-key-entry.ts` (router factory `businessFinanceKeyEntryRoutes(db)`, mounted under
`/api` right after `businessFinanceRoutes`, after `actorMiddleware`; one router, so one "Dene" limiter per process),
services `source-actions.ts` (the actions) and `source-credentials.ts` (the vault side). Every route is owner-only
(agents 403 `business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`, both before the body
is read) and works while the module is off, like the other owner routes. Since 2026-12-01 AdMob's Google sign-in has
its own router, `business-finance-oauth.ts`, owner-only the same way (below and §8.10.2).

| Route | Body | Response | Errors | Activity |
|---|---|---|---|---|
| `GET /sources/:sourceId/secret-options` | | `{ options: Array<{ secretId, name, key, latestVersion, lastRotatedAt, createdAt, designatedForFinance: boolean, usedByAgents: number, usedElsewhere: number, selectable: boolean, reason: null \| "bound_to_agent" \| "in_use" }> }`: the company's **active** company-scope secrets; selectable ones first, then Finance-designated, then by name. `usedByAgents` counts agent bindings and `usedElsewhere` every other binding; this source's own binding counts for neither | 409 `source_wrong_mode` | — |
| `POST /sources/:sourceId/connect` | `businessSourceConnectSchema`, exactly one of `{ credentials: { value: string } , expiresAt?: string \| null }` (value trimmed, 1–20,000 characters) or `{ secretId: Uuid, expiresAt?: string \| null }`; a missing `expiresAt` stores no expiry (a DigitalOcean key must carry it, 2026-12-01) | `BusinessSourceView` (status `setting_up`) | 409 `source_wrong_mode`, 409 `business_finance_secret_shared`, 422 `secret_not_selectable`, 404 `not_found` (unknown or another company's secret); since 2026-12-01 400 `invalid_body` before anything is written: a DigitalOcean key without `expiresAt` (`details.field: "expiresAt"`), an AdMob value that is not `{"v":1,"clientId","clientSecret","refreshToken"}` (`details: { field: "credentials", reason: "admob_credentials" }`, never echoed; §8.10.2, §8.11.2); since `f0cff5d47d` a typed DigitalOcean token that is not one printable word of 20 to 500 characters (no space, line break or brace; `details: { field: "credentials", reason: "digitalocean_token" }`) | `business_finance.source_key_saved` `{ sourceId, mode: "created" \| "rotated" \| "selected", secretVersion }` |
| `POST /sources/:sourceId/test` | `{}` | 200 `{ ok: true; day: Day; customersPaidCents; proceedsCents; netCents }` or 200 `{ ok: false; code: SourceErrorCode; message: string }`; an AppsFlyer source answers `{ ok: true; kind: "attribution"; day; appId; appName; currency; installs; clicks; impressions; costCents }` or a failure with `seen: { part, names }` (only the names an odd answer carried, §8.9.3); since 2026-12-01 an AdMob source answers `{ ok: true; kind: "admob"; day; appId; appName; currency; earningsCents; daysWithData; timeZone }` (§8.10.3) and a DigitalOcean source `{ ok: true; kind: "digitalocean"; projects: Array<{ name; seen }>; namesSeen; unassignedItems; invoice: { month; cents } \| null; estimate: { month; cents } \| null; previewReadable }` or `{ ok: false; code: "project_not_found"; message; seen: { part: "projects"; names } }` (project names only, §8.11.3) | 409 `source_wrong_mode` (not an Adapty, AppsFlyer, AdMob or DigitalOcean server-pull source), 409 when no key is saved (`secret_missing`), 429 with `Retry-After` (seconds) and **no `code`** after 5 tests per minute per source (AdMob and DigitalOcean too), 1 for an AppsFlyer source (in-memory, per process; the 409 checks come first and do not count) | `business_finance.source_tested` `{ sourceId, ok, code }` (`code` null on a pass) |
| `POST /sources/:sourceId/activate` | `{ backfill: "month" \| "6m" \| "12m" }` | `BusinessSourceView` (`connected`) | 409 `source_wrong_mode`; 409 `secret_missing` (round 5, checked first: the designated secret was deleted, `details.reason: "missing"`, or archived or disabled on the vault page after its test, `"inactive"`); 409 `business_finance_secret_shared` (round 6: the key is bound anywhere but this source) and 409 `binding_missing` (round 6: the source's own binding is gone; a source error code, §6.1), both read from the vault's binding rows, never the value; 409 `source_not_tested` (no passing test of the key's current vault version: none since the key was saved, or the key was rotated on the vault page after its test; below); since 2026-12-01 409 `manual_overlap` after all of these (manual rows of the money an AdMob or DigitalOcean source will own from `backfillFrom`, `details` `BusinessManualOverlapDetails`; nothing is written; §8.10.5, §8.11.5) | `business_finance.source_activated` `{ sourceId, backfillFrom }` |
| `POST /sources/:sourceId/pull-now` | `{}` | `BusinessSourceView` | 409 `source_wrong_mode`, 409 `source_not_connected` (stored state other than `connected`; a source in error is retried with "Dene"), 409 `source_pull_running` (lease held and not expired) | `business_finance.source_pull_requested` `{ sourceId }` |
| `POST /sources/:sourceId/disconnect` | `businessSourceDisconnectSchema` `{ reason?: "leak_suspected" }` (device sources, §7.5; ignored for a server pull) | `BusinessSourceView` (`not_connected`) | 409 `source_wrong_mode` (manual, internal) | `business_finance.source_disconnected` `{ sourceId, secretArchived, keysRevoked, setupCancelled }` |
| `POST /sources/:sourceId/resend` ("Şu günden yeniden çek", phase 1a since 2026-11-28) | `businessSourceResendSchema` `{ from: Day }` | `BusinessSourceView` (with `resend` progress) | 400 (no `code`; details `{ field: "from", min, max }`) when `from` lies outside `businessResendRange(mode, asOfDay)`: after yesterday (finance time zone), or more than 400 days back for a server pull (`BUSINESS_INGEST_LIMITS.maxPastDays`; `from ≥ yesterday − 399`) or 88 days for a device (`BUSINESS_DEVICE_BACKFILL_DAYS`, Apple's report history); 409 `source_not_connected` (server pull not stored `connected` or `error`), 409 `source_wrong_mode` (manual, internal) | `business_finance.resend_requested` `{ sourceId, from, requestedAt }` (the asked day; since round 13 `requestedAt`, the instant of the request on the application clock, which the returns re-reads read, §8.8.2) |

`connect` and `test` are secret-sensitive routes (§12.3), and since 2026-12-01 so are the Google sign-in's start and
callback (below). No response ever carries a value or a raw secret row.

**Tested version** (decided in the build, 2026-11-29): a passing `test` stores the vault version it read
(`last_test_secret_version`) with `last_test_ok_at`, and `activate` needs both, with that version equal to the
designated secret's current `latest_version` (`businessSourceTestHolds` in `source-credentials.ts`). So a key rotated
on the vault page (Kasa) after its test answers 409 `source_not_tested` until `test` passes on the new version, and
nothing changes meanwhile; `connect` and `disconnect` clear both columns (since 2026-12-01 so does a DigitalOcean
`PATCH` with new project names, §6.2.4, and a DigitalOcean "Dene" records no pass when the source's project names
changed while it read). Round 5 (D5): the activation transaction
reads the designated secret's version, status and deletion `FOR SHARE` after the source lock (a concurrent vault
rotation or archive waits or is seen) and first answers 409 `secret_missing` for a secret that is gone or deleted
(`details.reason: "missing"`) or archived or disabled (`"inactive"`); a source with no key at all still gets
`source_not_tested`. Round 6 (decision 7): after those checks and before `source_not_tested`, activation reads the
designated secret's binding rows (`designatedSecretBindingProblem` in `source-credentials.ts`; the value is not read,
so the vault records no access) and answers 409 `business_finance_secret_shared` when anything but this source is
bound to the secret, or 409 `binding_missing` when the source's own `system` binding at `business_finance.api_key` is
gone: keys the pull would refuse anyway. `binding_missing` is the source error code of the pull and "Dene", not a
§6.1 code; `resolveBusinessSourceKey` uses the same rule (`businessSourceBindingProblem`) for `secret_shared`. No
refusal changes a row, writes activity or wakes the pull queue. The card shows the rule's result as
`secret.testedVersionMatches` (D7, §6.2.4): the key flow treats `false` as untested and opens on "Dene", and it
answers a 409 `source_not_tested` the same way; since round 6 a 409 `secret_missing`, `binding_missing` or
`business_finance_secret_shared` sends the owner back to the key step (§11.1). A connected source keeps pulling after a
vault rotation (pulls read `latest`); the rule only gates activation.

**Re-read** (`resend`): `resend_from` keeps the earlier of a waiting day and the new one. A server pull also gets
`next_pull_at = now` (notified first, §8.6); its pulls re-read from that day to yesterday oldest first (§8.4) through the
batch writer's update-in-place with history, and `resend_from` is cleared when the re-read is done. A device source keeps
`next_pull_at` untouched and reads the day back as `resumeFromDay` on `GET /device/status` (§9.8); each accepted chunk
whose window covers the day moves it to the day after the chunk, and the chunk that reaches the device's yesterday
clears it (§6.6.8). The day is not refused while a pull runs: the pull's outcome write stores the earlier of the day
asked meanwhile and the claim's own cursor (which may hold an outage gap, round 5) and pulls again at once (§8.4). The
card shows the progress as `resend` (§6.2.4); for a device `doneDays` grows chunk by chunk as the device sends. Since
round 5 the system opens the same cursor for days a source owes (an outage longer than 92 days on a server pull, §8.4;
owed days a device batch skipped, §6.6.8), with a system `business_finance.resend_requested` row, so the card shows that
re-read the same way; since round 6 that row also names the owed range's last day (`to`), and the card does not count
the days the re-read has not reached as covered (§7.2). Since round 13 (decision D of the phase-2 review) a server
pull's re-pull also re-reads the returns data from that day (cohorts of the install days from 60 days before it, the
funnel and the screen revenue from it, the cohorts and the funnel within the 120-day returns look-back; §8.8.2), right
after the re-read ledger windows; the card's `resend` progress covers the ledger days only.

**History range** (2026-12-01): activation's `backfillFrom` counts from yesterday in the source's report zone,
`businessSourceReportTimeZone` (UTC for AppsFlyer and DigitalOcean, America/Los_Angeles for AdMob, the finance time zone
for Adapty; one map instead of AppsFlyer's special case, §2.4.4). An AdMob or DigitalOcean activation then refuses 409
`manual_overlap` while manual rows of the money it will own lie on or after that day (§8.10.5, §8.11.5); the owner
voids them and activates again.

**AdMob's Google sign-in** (2026-12-01, `business-finance-oauth.ts` with `google-oauth-flow.ts`; §8.10.2 has the flow).
The two company routes are owner-only like key entry (agents 403 `business_finance_agent_forbidden`, other people 403
`business_finance_owner_required`, before the body is read) and work while the module is off; the callback lives outside
the company root and is the owner's browser coming back with its session.

| Route | Body / query | Response | Errors | Activity |
|---|---|---|---|---|
| `GET /sources/:sourceId/oauth/google` | | `BusinessGoogleOauthInfo` `{ available, redirectUri, code: "oauth_public_url_missing" \| null, scope }`: the callback under the configured https public address, or why there is none | 409 `source_wrong_mode` (not an AdMob source) | — |
| `POST /sources/:sourceId/oauth/google/start` | `businessGoogleOauthStartSchema` `{ clientId, clientSecret }` (strict: a client id ending in `.apps.googleusercontent.com`, a secret without spaces, at most 200 characters each) | `BusinessGoogleOauthStartResult` `{ authorizationUrl, redirectUri, expiresAt }` (single use, 10 minutes) | 400 (schema), 409 `source_wrong_mode`, 409 `oauth_public_url_missing` | — (nothing is stored but the pending sign-in in memory) |
| `GET /api/business-finance/oauth/google/callback` | query `state`, `code`, `error` (from Google) | 303 to `/<prefix>/finance/sources/<sourceId>/connect?google=<result>` (an unknown state: `/finance/sources?google=state_invalid`); a cross-site navigation first gets a same-origin continuation page (200) | none: the `google` result names the outcome | `business_finance.source_key_saved` on `connected` (the save is `connectBusinessSource`'s) |

#### 6.2.6 Device setup (device-push sources; §7.4 has the flow)

| Route | Who | Body | Response | Errors | Activity |
|---|---|---|---|---|---|
| `GET /sources/:sourceId/device-candidates` | O | | `{ candidates: Array<{ agentId, agentName, environmentId, environmentName, deviceId \| null, deviceName \| null, availability: "available" \| "unavailable" \| "retired" \| "unknown", availabilityMessage \| null, allowed: boolean, blockedReason: null \| "agent_not_pinned" \| "agent_inactive" \| "environment_not_allowed" \| "apple_device_in_use" }> }` | 409 `source_wrong_mode` | — |
| `POST /sources/:sourceId/device-setup` | O | `businessDeviceSetupStartSchema`: `{ agentId: Uuid; environmentId: Uuid; restart?: boolean }` | 201 `BusinessDeviceSetupView` | 409 `device_setup_open`, 422 `agent_not_pinned`, `agent_inactive`, `environment_not_allowed`, `apple_device_in_use`, `link_not_in_company` | `business_finance.device_setup_started` `{ sourceId, setupId, agentId, environmentId, deviceId, issueId }` (+ `business_finance.device_setup_superseded` on restart) |
| `GET /sources/:sourceId/setup` | O | | `{ source: BusinessSourceView; setup: BusinessDeviceSetupView \| null }`: the displayed setup (round 5, `displayedDeviceSetup`): the open setup (an `active` one counts as open), else the setup that holds the source's working key (the active key, else a pending key a failed re-check stopped), else the newest | 409 `source_wrong_mode` | — |
| `POST /device-setups/:setupId/report` | SA | `businessDeviceReportSchema` (§9.3) | §9.3 (`kind: "failure"`: `{ setupId, sourceId, status: "failed", failureCode }`) | 403 `setup_agent_required`, one fixed answer (round 5): a caller that is not a run token of this company, a missing or another company's setup, and a run token that is not the setup's bound run (§7.4.3); 404 `not_found` only for a malformed id; 409 `device_setup_closed`, 409 `device_keys_already_reported`, 409 `device_provider_key_in_use` (another source of the company uses the provider key, §9.3; the setup then ends `failed` with that `failureCode`), 409 `device_key_in_use`, 422 `device_report_invalid` | `business_finance.device_keys_reported` `{ setupId, sourceId, deviceKeyFingerprint, providerKeyFingerprint, providerKeyReused }`, `business_finance.device_report_rejected` `{ setupId, code, reason }` (`reason` a fixed token, never a value; only for run tokens of this company, at most one per agent and setup per hour, §7.4.3), `business_finance.device_setup_failed` `{ setupId, sourceId, failureCode }` (a kit failure code, or `device_provider_key_in_use`) |
| `POST /device-setups/:setupId/provider-done` | O | `{}` | `BusinessDeviceSetupView` | 409 `device_setup_wrong_state` (needs `keys_reported`) | `business_finance.device_provider_confirmed` `{ setupId, sourceId }` |
| `POST /device-setups/:setupId/recheck` | O | `{}` | `BusinessDeviceSetupView` of the setup that got the task (round 5: the path's setup only names the source; below) | 409 `device_setup_wrong_state` (no setup of the source can be checked: none in `keys_reported`, `provider_done`, `check_failed`, `active` or `connected`, not expired, with an agent and a key that is not revoked), 409 `device_recheck_open` (the target setup's re-check task is still open) | `business_finance.device_recheck_requested` `{ setupId, sourceId, issueId }`, plus `requestedSetupId` when the task went to another setup than the path's |
| `POST /device-setups/:setupId/cancel` | O | `{}` | `BusinessDeviceSetupView` | 409 `device_setup_closed` (closed or expired; a `connected` setup is closed), 409 `device_setup_wrong_state` (round 6: an activated setup, `details.status: "active"`; disconnect stops it) | `business_finance.device_setup_cancelled` `{ setupId, sourceId }` |

The plan's `POST /sources/:id/device-report` became the setup-scoped report route above (agent identity, public keys
only) plus the signed `POST /device/check` (§9.5).

`BusinessDeviceSetupView`:

```ts
{ id: Uuid; status: DeviceSetupState;                 // effective: a setup that has not activated reads "expired" past expires_at
  startedAt: string; startedByName: string; expiresAt: string;
  agent: { id: Uuid; name: string } | null; environment: { id: Uuid; name: string } | null; device: { id: Uuid; name: string } | null;
  task: { issueId: Uuid; identifier: string; status: string } | null;
  recheckTask: { issueId: Uuid; identifier: string; status: string } | null;    // round 5 (D8): the latest re-check task
  run: { state: "queued" | "running" | "waiting" | "failed" | "succeeded" | null; waitReason: string | null };   // re-check task, else setup task
  providerKey: { publicKeyPem: string; fingerprint: string; reused: boolean } | null;
  deviceKey: { keyId: Uuid; fingerprint: string; state: KeyState } | null;
  check: { at: string; passed: boolean; code: string | null; roles: string[]; accountCount: number; readOk: boolean;
           campaignsSeen: number; currency: string | null; timeZone: string | null;
           credentialExpiresAt: string | null } | null;   // the last check, a re-check of a working source included (§9.5)
  failureCode: string | null;
  configureCommand: string;                            // `${BUSINESS_DEVICE_KIT_COMMAND} configure --source <sourceKey>`
  schedule: { utcTime: "05:00" }; backfillDays: 88;
  kitDrift: { expectedVersion: string | null; expectedSha256: string | null;   // Ayarlar "Cihaz aracı: sürüm ve SHA-256"
              reportedVersion: string; reportedSha256: string; matches: boolean } | null;   // warning only, never a block
  steps: Array<{ key: "choose_device" | "device_setup" | "public_key" | "provider_user" | "device_ids" | "check" | "schedule";
                 state: "done" | "current" | "waiting" | "blocked"; at: string | null; detail: string | null;
                 note: "reused" | null }> }      // "reused": steps 3–5 done earlier on this device (§9.12)
```

- `kitDrift` compares the setup report's `kit.version` and `kit.sha256` with `settings.deviceKitVersion` and
  `settings.deviceKitSha256`; an expected value left empty is not compared; `null` until the kit reported or while
  Ayarlar names no expected kit. It is a warning on the setup screen, never a block or a proof (phase0-facts item 3).
- Steps: 1 is always done; 2 is current until the keys arrive (blocked with the setup's `failureCode`: the kit's code
  on a failure report, or `device_provider_key_in_use`, §9.3); 3 is done with the report; 4 is current at
  `keys_reported` and done after "Yaptım" or any check; 5 is current
  at `provider_done` and done after any check; 6 is done at `active`/`connected` and blocked at `check_failed` (detail:
  the code); 7 is current at `active` and done at `connected`. On an activated setup (`active`, `connected`) a failed
  re-check (§9.5) shows on step 6: `read_failed` with the key still active leaves it done with the code as `detail` (a
  warning); `scope_too_broad` (a list without roles; `account_count` on checks stored before 2026-12-02), which puts the
  key back to pending, blocks it (detail: the code) and step 7 waits until a check passes. When the provider key was reused and the last check passed (or the setup activated),
  steps 3–5 are done with `note: "reused"` ("Bu cihazda daha önce yapıldı"). A cancelled, expired or superseded setup
  shows its current step `blocked` with the status as `detail`. `detail` carries codes only; the UI words come from
  `finance.json`.
- Owner routes work while the module is off (Kurulum). **Re-check target** (round 5, review finding #6): the path's
  setup only names the source. In one transaction that locks the source row first, the task goes to the source's open
  setup when it can be checked, else to the setup that holds the working key (`deviceSetupHoldingLiveKey` in
  `device-setup.ts`: the setup naming the active key, else a pending key a failed re-check stopped). "Can be checked":
  a check state (`keys_reported`, `provider_done`, `check_failed`, `active`, `connected`), not expired, an agent, and a
  key it names that is not revoked. So a newer re-setup that waits for its keys, failed, was cancelled or expired
  never blocks the re-check of the working connection, while a re-setup that reported its keys is the one checked (the
  source card offers no "Tekrar kontrol et" at all while a re-setup has not activated and links to the setup page
  instead, round 6, §11.1). 409 `device_setup_wrong_state` only when no setup of the source can be checked (after a
  disconnect every key is revoked); 409 `device_recheck_open` refers to the target setup. The answer is the target's
  view, and the activity row adds `requestedSetupId` when the target differs from the path's setup. Cancel closes a
  setup that has not activated and revokes its pending key (`setup_cancelled`); since round 6 (decision 3) an activated
  (`active`) setup answers 409 `device_setup_wrong_state` (`details.status: "active"`, checked under the source and
  setup locks) and nothing changes, because "Bağlantıyı kes" stops a working key; the screen offers cancel only before
  activation (§11.1). The report route is the only one an agent may call; every other caller of it gets 403
  `setup_agent_required` (§7.4.3).
- `recheckTask` (round 5, D8) is the setup's latest "Tekrar kontrol et" task (`recheck_issue_id`, kept after it closes:
  `todo` after a re-check, `cancelled` after a cancel), next to `task`; one query loads both. It is required in the
  shared type and null before the first re-check (round 6, decision 9).
- The source card (`GET /sources`, §6.2.4): a failed re-check on a working key keeps the source `connected` with
  `statusCode: "read_failed"` and `message` (shown as a warning; an accepted batch or a passing check clears it), and
  one that stopped the key is stored `setting_up` with the code (`account_count`, `scope_too_broad`) and
  `device.keyState: "pending"`, which the card reads as `error` (Hata, round 5, D2). `device.lastCheck` names the last
  check of the shown key's setup (D8). A passing check clears the code.
- Code: `server/src/routes/business-finance-device-setup.ts` (router factory `businessFinanceDeviceSetupRoutes(db,
  { pluginWorkerManager, authPublicBaseUrl })`, mounted under `/api` after `actorMiddleware`), services
  `device-setup.ts` (lifecycle, the re-check target, the expiry rule and its SQL twin `openDeviceSetupWhere`),
  `device-report.ts` (the kit's report, the bound-run proof, the secret detector) and `device-setup-view.ts` (views,
  candidates, the displayed setup).

#### 6.2.7 Device router

`POST /device/check`, `POST /device/ingest`, `POST /device/rotate`, `GET /device/status` under
`/api/companies/:companyId/business-finance`. Authentication, payloads and responses are in §9. What the kit relies on
(growth-pull 1.1.0, contract revision 6, pinned by server tests): a passing check answers `activated: true`,
`keyState: "active"` and `sourceId`; a failed check and the status answer carry `keyState`; the ingest answer's `window`
is exactly the `{ from, to }` the kit sent. New top-level fields are fine everywhere else. While Finance is off,
`check` and `status` (round 5) and `rotate` (round 6, decision 1) answer as usual and only `ingest` gets 409
`business_finance_disabled` (§9.4 step 11). A batch may carry up to 28,000 rows (`BUSINESS_INGEST_LIMITS.deviceRows`),
more than a 2 MB body holds, and name up to 5,000 campaigns (`campaignRows`, round 6); more answer a coded 422
(§6.6.9).

Code: `server/src/routes/business-finance-device.ts` (router factory `businessFinanceDeviceRoutes(db)`, mounted with
`app.use("/api", …)` right after `voiceWebhookRoutes` and before `actorMiddleware`, so the device signature is the only
credential and `local_trusted` never turns a device into the board), `services/business-finance/device-auth.ts` (§9.4)
and `device-channel.ts` (§9.5–§9.8). The global JSON parser runs before the router and keeps the exact body bytes in
`req.rawBody` (`captureRawBody`, `server/src/app.ts`); a body it does not parse (not JSON) hashes as the empty string.
Bodies over the global parser's 10 MB never reach the router (upstream answers them).

### 6.3 Phase 1b: areas, ledger, budgets, cards and summaries

#### 6.3.1 Areas

| Route | Who | Body | Response | Errors | Activity |
|---|---|---|---|---|---|
| `GET /areas?includeArchived=true` | O, MD, AA | | `{ areas: BusinessArea[] }` | 400 `invalid_query`, 403 `business_finance_forbidden`, 409 `business_finance_disabled` (non-owners while the module is off) | — |
| `POST /areas` | O | `businessAreaCreateSchema`: `{ name: string(1..80); channel; projectId: Uuid \| null; key?: slug(1..60); departmentId?: Uuid \| null; returnMeasure?; returnTargetRatio?: string \| null; sortOrder?: int }` | 201 `BusinessArea` (`draft`) | 404 `not_found` (product or room), 409 `area_key_taken`, `area_channel_product_taken`, 422 `link_not_in_company` | `business_finance.area_created` `{ areaId, key, channel, projectId }`, plus `attachedEntries` (a count) when earlier ad spend joined (decision B) |
| `PATCH /areas/:areaId` | O | same fields optional; `key` immutable (a `key` in the body is a 400) | `BusinessArea` | 404 `not_found`, 409 `area_archived`, `area_channel_product_taken`, 422 `link_not_in_company`, `area_channel_mismatch` | `business_finance.area_updated` `{ areaId, changed }` (only when something changed), plus `attachedEntries` when a new channel or product took earlier ad spend (decision B) |
| `POST /areas/:areaId/archive` | O | `{}` (optional) | `BusinessArea` | 409 `area_has_open_request` | `business_finance.area_archived` `{ areaId }` (the first archive only) |
| `DELETE /areas/:areaId` | O | | 204 | 409 `area_in_use` with `details.reason` (below; its drafts are deleted with it) | `business_finance.area_deleted` `{ areaId, key }` |
| `POST /areas/apply-template` | O | `{ template: "app_company" }` | 200 `{ created: BusinessArea[]; skipped: string[] }` | | `business_finance.areas_template_applied` `{ created: number }` (only when something was created), plus `attachedEntries` when earlier ad spend joined (decision B) |

The `app_company` template creates, as drafts, one `apple_ads` area per non-archived project ("Apple Ads ·
{project}") and three shared areas: `creative` "Kreatif üretim", `store_page` "Mağaza sayfası çalışması",
`content` "İçerik ve influencer". Existing keys are skipped.

`BusinessArea`: `{ id, key, name, channel, projectId, projectName, departmentId, returnMeasure, returnTargetRatio,
status, sortOrder, archivedAt, currentPlan: { amountCents, carriedOverFrom: Month | null } | null }`.

As built in phase 1b (`server/src/services/business-finance/areas.ts`, `server/src/routes/business-finance-areas.ts`,
round 7; decisions 5 and 6 in round 8):

- **Who.** Owners do everything, also while the module is off (Kurulum). Marketing deciders and authorized agents
  read `GET /areas` while it is on; everyone else gets 403 `business_finance_forbidden` (also a listed agent's run
  outside the company-wide read boundary, which reads as role `none`; review #9, §5.1). Archived areas are left out
  unless asked for and then come last; live areas follow `sort_order`, then creation. An empty `includeArchived` is
  treated as absent. `projectName` follows §5.2's product-name rule for viewers who are not owners (decision 6).
- **Names and keys.** A name is cleaned to one line (control and invisible characters become spaces, runs of spaces
  collapse, at most 80 characters with an ellipsis, quotes kept; `cleanBusinessAreaName` in the shared `areas.ts`); a
  typed name with nothing visible left is a 400 Validation error on `name`. Without a typed key, `POST` takes the first
  free slug of the cleaned name (`slug`, `slug-2`, … cut to 60 characters), so an owner who adds an archived area's name
  again is not stuck; 409 `area_key_taken` (`details.field: "key"`) is only for a typed key that any area holds,
  archived ones included (a unique-index race maps to the same code).
- **One live area per channel and product** (decision 5): a second live (draft or active) area of the same channel
  and product answers 409 `area_channel_product_taken` with `details.areaId` naming the live one, on `POST` and on a
  `PATCH` that moves an area onto a taken pair, so the batch writer's default area for a product's unmapped campaigns
  (§6.6.6) and Bütçe's line for it are never ambiguous. A null product (shared by every product) is a pair of its own,
  and an archived area frees its pair. The check runs under the company's area lock, so two writes cannot both pass.
- **Links.** A product or room that does not exist answers 404 `not_found` (an archived room counts as missing, since
  routing never picks one); another company's product or room answers 422 `link_not_in_company` with `details.field`
  (`projectId` or `departmentId`). Inside a write, 404s come before 409s, which come before 422s.
- **`PATCH` channel rule.** A new channel must fit the area's live (not voided) ledger rows by the §2.4.2
  category ↔ channel rule and every campaign mapped to the area (§6.4: a campaign maps only to an area of its own
  channel), else 422 `area_channel_mismatch` with `details` `{ reason: "ledger_rows", categories }` or
  `{ reason: "campaigns", channels }`. When the channel changes and the body names no `returnMeasure`, a measure that
  equalled the old channel's default moves to the new channel's default; a measure the owner chose stays.
- **Archive** is idempotent: an archived area answers 200 and writes nothing. 409 `area_has_open_request` while an open
  budget request or overrun card (an open link) names the area or one of its budgets. A budget still `requested` with
  no open link no longer blocks (decision A of the phase-1b review, 2026-11-29): it is stale, and the next finance read
  sends it back to a draft (§10.6).
- **Delete** removes only an unused draft (its budget drafts go with it). Otherwise 409 `area_in_use` with
  `details.reason`: `not_draft`, `ledger_rows` (voided rows count: they stay visible in Kayıtlar with their area),
  `budgets` (any budget that is not a draft), `decision_links` (a card of the area or of its budgets) or `campaigns` (a
  mapped campaign). Archiving remains possible. An area that took earlier ad spend when it was created (below) holds
  ledger rows, so it is not an unused draft any more: 409 `area_in_use` (`ledger_rows`); archive it instead.
- **Earlier ad spend joins the area** (decision B of the phase-1b review, 2026-11-29; `attachUnassignedAdSpend` in
  `ledger-default-area.ts`). `POST /areas`, the template and a `PATCH` that changes the channel or the product attach,
  in the same transaction, the company's `ad_spend` rows that have no area: written by a source of the channel's
  service (`BUSINESS_CHANNEL_SOURCE_SERVICES`, so only ad channels take any; archived sources included), with the
  area's product (an exact match; an area without a product takes only rows without one), not voided, whose ad
  campaign is not mapped to an area of its own, and in a month that is not closed (`business_month_closes`). After the
  company's area lock and decision 5's check, the attach takes the batch writer's lock of every source of that service
  in id order (the batch writer never takes the area lock, so the two cannot deadlock on the advisory locks): a batch
  that is writing such rows finishes first and its rows are attached, and a batch that starts later finds the new area
  (§6.6.6). Found in round 13 (the pattern of review #7 of phase 2): a `PATCH` locked the area row `FOR UPDATE` before
  these source locks, and a device batch that holds one of them while it inserts spend rows of that area checks the area
  row `FOR KEY SHARE`, so the two could deadlock. Fixed in round 14: a `PATCH` takes the company's area lock, then, when
  it changes the channel or the product, the batch writer's lock of every source of the old and the new channel in id
  order (`lockBusinessChannelSources` in `ledger-default-area.ts`), and only then the area row `FOR UPDATE`; the attach re-takes the source locks (already
  held), then the company's month lock shared (§6.5). A lock probe in `business-finance-month-locks.test.ts` proves a
  `PATCH` no longer deadlocks with a device batch writing spend into that area. Only
  `area_id` and `updated_at` change (an area is not an amount: no revision or history entry), and the activity row
  gains `attachedEntries` (a count) when any row joined. A `PATCH` keeps the rows the area already holds from its old
  pair. Rows that escape the attach still count in Bütçe through the loader's read side (§4.3, §6.3.5).
- **Template.** Its products are the company's projects that are neither archived nor private (a personal or
  confidential project is no product), sorted by name in Turkish order, then id. An item is skipped when its key exists
  or when a live area of the same channel and product exists (after a product rename, or next to an area made by
  hand), and `skipped` lists the template keys not created. The status is 200, since the call may create nothing. The
  UI previews it with the shared `businessAreaTemplateItems`.
- **Order and plan.** Without `sortOrder`, `POST` puts the area after every existing area (max + 1, capped at 100,000),
  and template areas follow in template order. `currentPlan` is the plan in effect this finance month (carry-over
  included, `effectiveBudget`), null for an archived area.
- Every query filters by `company_id`; another company's area answers 404 both ways. A request that changes nothing
  writes no activity row; activity details carry no amounts or names.
- **No "İki ürün" on ad channels** (a phase-1b follow-up built in round 10, `assertAreaProduct` in `areas.ts`). An area
  without a product never takes a product's ad spend (the exact-pair rule above), so `POST /areas` and a `PATCH` that
  changes the channel or the product answer 422 `area_product_required` (`details.field: "projectId"`) for `apple_ads`,
  `meta`, `google_ads` or `tiktok` without a product, checked after every other refusal (on `PATCH` after
  `area_channel_mismatch`). `other` is not covered: its spend is typed by hand into the area a person picks. Older
  shared areas of those channels keep working for their other fields, and the template never makes one. The screens
  are stricter: Ayarlar and Kurulum offer no "Bütün ürünler" for any channel of `BUSINESS_AD_CHANNELS`, `other`
  included (§11.1).

#### 6.3.2 Ledger

**`GET /entries`** (owner). Query `businessEntriesQuerySchema`:

```ts
{ month?: Month; from?: Day; to?: Day;                // month, or a from–to range of at most 92 days
  direction?: "income" | "expense"; corrections?: "true";      // corrections: replacement and adjustment rows
  category?: string;                                  // comma-separated categories
  areaId?: Uuid; projectId?: Uuid | "shared"; sourceId?: Uuid;
  estimatedOnly?: "true"; fxEstimatedOnly?: "true";     // fxEstimatedOnly: review #16 (2026-11-29)
  includeVoided?: "true"; includeAgentCost?: "true" | "false";   // agent cost default true
  cursor?: string; limit?: 1..100 (default 50); format?: "csv" }
```

Response (JSON): `{ month: Month | null; from: Day; to: Day; totals: { count, incomeCents, expenseCents,
estimatedCount, voidedCount }; entries: BusinessLedgerEntryView[]; nextCursor: string | null }`. Order: day
descending, then `created_at` and `id` descending; the cursor is opaque (base64url of `day|createdAt|id`). Totals
cover the whole filter, not the page.

`BusinessLedgerEntryView`:

```ts
{ id: Uuid; day: Day; direction; category: BusinessLedgerCategory | null; pnlGroup: string; entryKind;
  area: { id, name } | null; project: { id, name } | null; roadmapItem: { id, title } | null; campaign: { id, name } | null;
  country: string | null; subscriptionKind; acquisition; source: { id, name, mode } | null;
  amountCents; currency; fxRate; fxEstimated; usdCents; certainty; effectiveCertainty;
  vendor; note; attachment: { assetId, filename, contentType } | null; recurring: boolean;
  enteredBy: { userId, name } | null; writerKind; revision: number; firstReceivedAt: string;
  voidedAt: string | null; voidReason: string | null; replacesEntryId: Uuid | null; replacedByEntryId: Uuid | null;
  adjustsMonth: Month | null; virtual?: true }
```

AI cost appears as **virtual daily rows** built from `cost_events` (H8), never stored:
`{ id: "agent-cost:<day>", virtual: true, day, direction: "expense", category: null, pnlGroup: "ai_agents",
usdCents, source: { name: "Paperclip (otomatik)" } }`.

`format=csv` answers `text/csv; charset=utf-8` with `Content-Disposition: attachment; filename="finans-kayitlar-<month>.csv"`,
at most 50,000 rows (header `X-Paperclip-Truncated: true` when cut), fixed columns (day, direction, category,
area, product, campaign, ad campaign, country, kind, acquisition, source, amount, currency, rate, usd, certainty,
vendor, note, voided). Activity `business_finance.entries_exported` `{ month, rowCount, truncated, filters }`
(precedent `audit.exported`, `server/src/routes/activity.ts`).

**`GET /entries/:entryId`** (owner): the view plus `history` (from `revision_history`), the replacement chain, and
`links: { areaBudget: { month, planCents, spentCents } | null; pnlLine: { group, label, monthCents } }`.

**`POST /entries`** (owner). Body `businessEntryCreateSchema` (strict):

```ts
{ day: Day; direction: "income" | "expense";
  category: BusinessLedgerCategory;                   // manual: true categories only (§2.4.3)
  amount: string;                                     // major units, ^\d{1,12}(\.\d{1,2})?$, positive
  currency: string;                                   // ISO 4217
  areaId?: Uuid | null; projectId?: Uuid | null;      // projectId null = shared
  roadmapItemId?: Uuid | null; vendor?: string(≤120); note?: string(≤1000);
  certainty: "estimated" | "final"; recurring?: boolean;
  attachmentAssetId?: Uuid | null;
  adjustsMonth?: Month }                              // phase 3: a manual correction of a closed month
```

Rules: the direction must match the category; marketing categories need an `areaId` whose channel the category
allows (`BUSINESS_CATEGORY_AREA_CHANNELS`, 422 `area_required` / `area_channel_mismatch`); other categories refuse
an area (422 `area_not_allowed`); `recurring` needs a vendor (422 `vendor_required`); the attachment must be a
company asset with type `application/pdf`, `image/jpeg` or `image/png`; the rate comes from §3.5 (422
`fx_rate_missing`); a day in a closed month needs `adjustsMonth` and is then written in the first open month
(409 `month_closed` otherwise). `salaries` and `fixed_other` are accepted while their switch is off (the dialog
warns that they stay out of the P&L). Response 201 view. Activity `business_finance.entry_created`
`{ entryId, direction, category, day, recurring }`.

**`POST /entries/:entryId/void`** (owner). Body `{ reason: string(1..500); replacement?: businessEntryCreateSchema }`.
One transaction voids the row and inserts the optional replacement (`entry_kind = 'replacement'`,
`replaces_entry_id`; the replacement may keep the voided row's category even when it is not a manual category).
Source rows may be voided too (a wrong provider figure, or rows written after a suspected key leak, found by
`source_key_id`). Errors: 409 `entry_already_voided`, 409 `month_closed`. Activity `business_finance.entry_voided`
`{ entryId, replacementId }`.

**Invoice files** are uploaded through the existing `POST /api/companies/:companyId/assets/images` (it accepts
`application/pdf` by default, `server/src/attachment-types.ts`), then referenced by `attachmentAssetId`. They are
read through `/api/assets/:assetId/content`. Asset ids appear only in owner-only finance responses (see §13.4).

As built in phase 1b (round 7, 2026-11-29; `ledger.ts` reads, `ledger-write.ts` writes, router
`business-finance-ledger.ts`; every route is owner-only and works while the module is off):

- **`GET /entries` window.** A `month` lists the whole calendar month, so a row typed for today or a later day of it
  shows at once, while the virtual AI-cost rows stop at yesterday (they add up to the P&L's AI line). A `from`–`to`
  range is listed as given. Within a day the virtual row comes before that day's ledger rows; virtual rows exist only
  for days with `cost_events`. The cursor is base64url of `day|createdAt|id` (microseconds), or `day|v|` after a
  virtual row; a bad cursor is 400 `invalid_query`.
- **Totals.** `count` = non-voided rows + voided rows (only with `includeVoided=true`) + virtual rows;
  `incomeCents` and `expenseCents` leave voided rows out and `expenseCents` includes the AI cost; `estimatedCount`
  counts non-voided rows that are effectively estimated; `voidedCount` counts the filter's voided rows whether or not
  they are listed, so the screen can offer to show them.
- **Filters.** `sourceId` of a pull or device source selects its own rows and the replacements of them (a corrected
  source figure); the `manual_expenses` or `manual_income` source selects the rows a person typed (`writer_kind =
  'user'`) in that direction, because manual rows carry no source id (§2.3.5), but not a replacement whose chain reaches
  a source's row (round 8, decision 8: `ledger-provenance.ts` walks the chain inside the company, so Kayıtlar's manual
  filter and Kaynaklar's manual cards read the same rows); `paperclip_costs` selects only the virtual rows; an unknown
  or another company's id selects nothing.
  `direction=income`, `corrections`, `category`, `areaId`, `estimatedOnly`, `fxEstimatedOnly`, a product filter other
  than `shared` and `includeAgentCost=false` leave the virtual rows out. A virtual row's id is not a uuid, so its detail
  answers 404. `estimatedOnly` lists the rows not final yet (`certainty = 'estimated'` or priced with a last-known
  rate); `fxEstimatedOnly` (review #16 of phase 1b, 2026-11-29) lists only the rows priced with a last-known rate
  (`fx_estimated = true`), the rows the `fx_estimated` attention item counts (§4.1.4). Any value but `true` is 400
  `invalid_query`.
- **CSV.** UTF-8 with a byte-order mark and CRLF lines; `amount` and `usd` in major units with `.` (exact, at least two
  decimals), `rate` the normalized rate, `kind` the subscription kind, `certainty` the effective certainty, `voided` the
  void time (ISO) or empty; `category` is `ai_agents` for virtual rows; `source` is the source name, or
  `Elle · {name}` for a row a person typed. Text fields that start with `=`, `+`, `-`, `@`, a tab or a carriage return
  get a leading apostrophe (a spreadsheet would read them as a formula); amounts are never escaped. Cursor and limit
  are ignored. File name `finans-kayitlar-<month>.csv`, or `finans-kayitlar-<from>_<to>.csv` for a range. The export's
  activity row names the filters (`{ from?, to?, direction?, category?, areaId?, projectId?, sourceId?,
  includeAgentCost?, corrections?, estimatedOnly?, fxEstimatedOnly?, includeVoided? }`), never amounts or names. The
  file is built in memory (at most 50,000 rows, about 10 MB).
- **`GET /entries/:entryId`.** `history` oldest first; `replacementChain` oldest first and including the entry (`[]`
  without a chain); `links.areaBudget` = `{ month, planCents (effectiveBudget), spentCents (days 1 to the earlier of
  the last day and yesterday) }`, or null when the entry has no area or the area no plan that month;
  `links.pnlLine` = the category's P&L group, its Turkish label and the category's month total from
  `computeProfitAndLoss` (for `ad_spend` every area; salaries and fixed costs counted even while their switch is off).
- **`POST /entries`.** A new entry without `projectId` takes its area's product. 409 `area_archived` for an archived
  area (a replacement may keep the voided row's own archived area). A day of a closed month needs `adjustsMonth`
  naming that month; the row is then booked as `prior_period_adjustment` on the first day of the first open month after
  it, with `adjusts_month` set (§13.3 item 27); without it 409 `month_closed` (before phase 3 no month could close).
  Since phase 3 (round 14) the route takes the company's month lock shared first (order: month lock, rate lock, row
  lock), so a month never closes between the closed-month check and the write (§6.5).
  Dedupe keys are `manual:<id>` and `replacement:<voidedId>`, never `src:`, so a source re-send can neither match nor
  zero them. `recurring_key` is set only when `recurring`. `final` is the owner's statement (H7); no attachment is
  required. `reason_has_numbers` does not apply: these routes are owner-only, and H2 covers text agents write.
- **Void.** The answer is `BusinessEntryVoidResult { voided, replacement }`. A replacement takes the links the body
  leaves out from the voided row (the area for a marketing category, the product, the campaign); when the category
  stays the same it also keeps the source-only fields (ad campaign, country, subscription kind, acquisition). Amounts
  are typed positive and stored negative for `store_tax`, `refunds` and `store_commission`. Source rows can be voided.
  The route takes the replacement currency's shared lock before the row lock (§3.5); voiding a row of a closed month is
  409 `month_closed`. Roadmap links are checked for the company only (any kind of roadmap item). Since phase 3 the
  void takes the company's month lock shared before both (§6.5); a void in a closed month stays 409 `month_closed`.

AdMob and DigitalOcean (2026-12-01, `assertEntryNotCovered` in `source-coverage.ts`; §8.10.5, §8.11.5): `POST /entries`
answers 409 `source_covers_entry` (`details: { sourceId, service, from }`) after every other check of the entry, inside
the month lock and before the insert, when a covering source owns its money on the typed `day`: an `in_app_ads` entry
of the product of an AdMob source (an entry without a product is not refused), or a `servers` entry whose
`servers:<vendor slug>` (whether or not it repeats) is a DigitalOcean source's `replaces_recurring_key`, whatever its
product. A source of either service that is not archived and has `backfill_from` covers from its history start, the
earlier of `backfill_from` and its first non-voided row; while it is stored `setting_up`, `connected` or `error` it
covers on, and once disconnected it keeps covering the days it holds, through its `last_data_day` (DigitalOcean: through
that day's month, its row being dated the 1st), so nothing it booked is typed again, while later days are the owner's to
type (review fixes, `f0cff5d47d`). A void with a replacement stays the way to correct a source's row (a voided source
key is never rewritten): since the review fixes the void checks its replacement the same way, unless it corrects the
covering source's own row (the voided row, or the first row of its replacement chain, is that source's), so new money
typed as a replacement on a covered day answers 409 `source_covers_entry` too.

#### 6.3.3 Exchange rates

| Route | Who | Body / query | Response | Errors | Activity |
|---|---|---|---|---|---|
| `GET /fx-rates?currency=&from=&to=` | O | | `{ rates: Array<{ day, currency, usdPerUnit, enteredByName, updatedAt }> }` | | — |
| `PUT /fx-rates` | O | `{ rates: Array<{ day: Day; currency: string; usdPerUnit: string }> }` (1–400; rate > 0, ≤ 12 decimals; not USD) | `{ saved: number; recomputedEntries: number }` | 422 `fx_recompute_too_large` | `business_finance.fx_rates_set` `{ count, currencies, from, to, recomputedEntries }` |

As built in phase 1b (round 7): `GET /fx-rates` lists the newest day first, then by currency, at most 1,000 rows; a
`from` after `to` is 400 `invalid_query`, and the shared schema upper-cases the currency. The entry dialog asks with a
currency and `to` only (the latest rate on or before a day), the Kurlar editor with `from` and `to`. `PUT` saves only
new or changed rates and recomputes in the same transaction (§3.5); `count`, `currencies`, `from` and `to` of its
activity row describe the changed rates, on entity type `business_ledger_entry` with the company id, and a call that
changes nothing writes no row. Over 20,000 rows to recompute answers 422 `fx_recompute_too_large` (`details.limit`) and
saves nothing.

Phase 3 (round 14): a rate for a day of a closed month leaves that month's rows as they are and books their USD
difference as prior-period adjustments in the first open month (§3.5); the answer and the activity row gain
`adjustedEntries` (a count) only when it is above 0, so a call that touches no closed row answers exactly
`{ saved, recomputedEntries }` as before. The adjustments count toward the 20,000 cap. The route takes the company's
month lock shared before the currency locks (§6.5). No other API change.

#### 6.3.4 Company summary

**`GET /summary?month=`** (owner). Response `BusinessFinanceSummary`:

```ts
{ month: Month; asOfDay: Day; partial: boolean; financeTimeZone: string;
  pnl: PnlResult;                                                         // §4.1
  comparison: { previousMonth: Month; throughDay: number; incomeChangePercent: string | null;
                expenseChangePercent: string | null; profitChangePercent: string | null; previousProfitCents: Cents } | null;
  products: Array<{ projectId: Uuid; name: string; incomeCents; directCents; directLines: Array<{ label, cents }>;
                    contributionCents; sharePercent }>;
  shared: { incomeCents; costCents; lines: Array<{ label, cents }> };
  subscribers: BusinessSubscriberMovement | null;                          // §4.2; null = "veri yok"
  //   { start, end, gained, gainedByAcquisition: { ad, organic, unknown }, lost, lostPercent, returningAndOther, net, netPercent,
  //     perProduct: Array<the same counts & { projectId, name }> }
  totalPicture: { ratio: string | null; adRatio: string | null; newIncomeCents; marketingSpendCents; adSpendCents };
  sixMonths: Array<{ month; incomeCents; expenseCents; profitCents; partial: boolean }>;
  freshness: Array<{ sourceId; name; displayStatus; lastDataDay: Day | null; lastSuccessAt: string | null; missingDays: number;
                     mode?: BusinessSourceMode; reminders?: string[] }>;   // phase 1b, decision 7 (sent on every row / manual row)
  attention: Array<{ kind; severity: "high" | "normal"; title: string; detail: string; link: { path: string; interactionId?: Uuid };
                     params?: Record<string, string | number | boolean | null> }>;   // §4.1.4; params always set
  certainty: "estimated" | "final" }                                      // phase 1b, required: "final" only for a closed month
```

The read uses one repeatable-read snapshot (`withAccountingReadSnapshot` pattern) so the lines agree.

As built in phase 1b (`summary.ts`, router `business-finance-summary.ts`, round 7; decisions 7 and 9 in round 8):

- **Who.** Owners only (agents 403 `business_finance_agent_forbidden`, other people 403
  `business_finance_owner_required`), also while the module is off. A bad `month` is 400 `invalid_query`.
- **Order.** The route first settles the company's ended finance cards (`settleBusinessDecisionLinks(db, companyId,
  now)`, §10.6), so the attention list never links to an ended card; then one repeatable-read, read-only transaction
  reads everything. The read writes no activity row.
- **Sources of each number.** Ledger rows are summed in SQL by day, direction, category, product, area, kind,
  acquisition, certainty and `fx_estimated`, from the first day of M − 5 to the earlier of M's last day and yesterday;
  voided rows and other companies' rows are left out. AI cost comes from `loadBusinessAgentCostDays` (`ledger.ts`, the
  same finance-day boundaries as Kayıtlar) summed per month, so the P&L line equals the sum of Kayıtlar's virtual rows.
  Salaries and fixed costs count only while their switches are on. Budget items come from `loadBusinessBudgetMonth`
  (§6.3.5). Freshness, late sources and the recurring reminders come from the phase-1a source cards (`buildSourceViews`).
- **Months.** The comparison uses the same days of the previous month (the whole previous month for a past month). A
  future month returns a zero P&L with no comparison and empty subscribers and products, while the six months still read
  the earlier months. On the 1st the current month has no complete day, so its summary is empty (as in phase 1a).
- **Subscribers.** `lost` comes from the `expired_subscribers` measure, with the "Geri dönen ve diğer" line; the
  snapshots are read from the day before the month, with the 3-day fallback.
- **Certainty.** `certainty` is `estimated` until `business_month_closes.state = 'closed'` (phase 3), so every month
  reads "Tahmini · ay kapanınca kesinleşir" for now; daily rows keep their own effective certainty, and the in-app-ads
  estimated flag stays in the P&L. Round 8 (decision 9) made the field required in the shared type now that the screens
  ship. Since phase 3 (round 14) a closed month answers `final` and reads "Kesin · ay kapandı"; a reopen makes it
  `estimated` again.
- **Freshness.** `missingDays` is the source card's `coverage.missingDays` count. The server sends the source's `mode`
  on every row, and `reminders` on every manual source's row: the vendors of its recurring invoices not entered this
  month (decision 7), so Genel bakış reads "Elle girilir" or "N fatura girilmedi (…)" with the "Girilmedi" pill, and
  Paperclip's own record "otomatik". Both fields stay optional in the shared type for fixtures written before.
- **Attention** is `attentionItems` (§4.1.4), with the budget items only for the current month.

`subscribers` is `computeSubscriberMovement` of the shared module (§4.2): `lost` is the sum of the
`expired_subscribers` measure rows, which the summary service loads and passes as `expired` (a required input since
2026-11-28), and `returningAndOther` ("Geri dönen ve diğer") closes "ay başı + gelen − ayrılan + geri dönen ve diğer =
bugün"; it can be negative, and the screen gives it its own line (tr "Geri dönen ve diğer", en "Returning and other").

#### 6.3.5 Budgets

**`GET /budgets?month=`** (O, MD, AA). Settles ended cards first (§10.6). Response `BusinessBudgetsView`:

```ts
{ month: Month; asOfDay: Day; daysInMonth: number; daysElapsed: number; monthElapsedPercent: string;
  totals: { planCents; spentCents; forecastCents; spentPercent; areasOver: number; approvedCount: number; areaCount: number; underByCents: Cents | null };
  areas: Array<{
    areaId; key; name; channel; projectId; projectName; status; returnMeasure;
    plan: { budgetId: Uuid; amountCents; carriedOverFrom: Month | null; decidedAt: string | null; decidedByName: string | null } | null;
    spentCents; spentPercent; dataThroughDay: Day; missingDays: number; paceCentsPerDay; forecastCents; forecastPercent;
    paceStatus; overByCents: Cents | null; fillDay: Day | null; filled: boolean; warn: boolean; cardNeeded: boolean;
    deciders: { budget: "owners"; marketing: Array<{ userId: string; name: string }> };
    children: Array<{ kind: "ad_campaign" | "paperclip_campaign" | "entries"; id: Uuid | null; name: string; spentCents;
                      verdict?: Verdict; brandSearch?: boolean }>;          // brandSearch sent on ad campaigns; verdict: see below
    next: { month: Month; draft: BudgetLite | null; requested: (BudgetLite & { interactionId: Uuid }) | null; approved: BudgetLite | null };
    openLinks: Array<{ linkId: Uuid; kind; interactionId: Uuid | null; state; month?: Month | null }> }>;   // month: the link's own month, always sent
  unmapped: { spentCents: Cents } | null;
  history: Array<{ budgetId; areaId; areaName; month; previousAmountCents: Cents | null; amountCents; decidedAt; decidedByName;
                   expected; actual: { spentCents; newSubscribers: number | null; ratio60: string | null }; result;
                   finalOn?: Day }>;                                          // phase 2 (built in round 10)
  historySummary?: { settled: number; met: number; partial: number; missed: number } }   // phase 2: summarizeRequestResults over history
// BudgetLite = { budgetId; amountCents; status; reason: string | null; draftedByAgentName: string | null; updatedAt: string;
//                expected?: { newSubscribersPerMonth?: number; ratio60Min?: string } }   // expected: review #6, optional in the type, always sent
```

| Route | Who | Body | Response | Errors | Activity |
|---|---|---|---|---|---|
| `PUT /budgets/areas/:areaId/months/:month` | O | `businessBudgetSetSchema`: `{ amountCents: Cents (≥ 0); note?: string(≤1000) }` | the approved budget | 409 `budget_request_open` (answer the card instead), 409 `area_archived`, 422 `budget_month_past` (only the current or a later month) | `business_finance.budget_set` `{ budgetId, areaId, month, previousBudgetId }` |
| `PUT /budget-drafts` | O, MD, AA | `businessBudgetDraftSchema`: `{ areaId?: Uuid; roadmapItemId?: Uuid; month?: Month; amountCents; reason?: string(≤1000); expected?: { newSubscribersPerMonth?: int ≥ 0; ratio60Min?: string } }` (exactly one subject; `month` with `areaId`) | the draft | 422 `reason_has_numbers` (agent text), 409 `area_archived` | `business_finance.budget_draft_saved` `{ budgetId, areaId, roadmapItemId, month, byAgent }` |
| `POST /budgets/copy-month` | O, MD, AA | `{ fromMonth: Month; toMonth: Month }` | `{ created: number }` (a draft per active area with an effective plan in `fromMonth` and no draft, request or approval in `toMonth`) | 422 `budget_month_past` | `business_finance.budgets_copied` `{ fromMonth, toMonth, created }` |
| `POST /budget-requests` | O, MD | `businessBudgetRequestSchema` (below) | 201 `{ budget; link: { id; interactionId }; issue: { id; identifier } }` | 403 `business_finance_agent_forbidden`, `business_finance_forbidden`; 404 `not_found` (area, draft; since round 12 a campaign that is not a live campaign item of this company, or a `fromDraftId` that is not its draft); 409 `business_finance_disabled`, `budget_request_open` (per area and month, or per campaign), `area_archived`; 422 `campaign_not_in_area`, `budget_month_past`, `decision_card_invalid` (round 12 removed `area_required`: a campaign request opens its card) | `business_finance.budget_requested` `{ budgetId, linkId, areaId, roadmapItemId, month, campaignCount }` (a campaign request: `areaId: null`, `month: null`, `campaignCount: 0`) |
| `POST /budget-overruns` | O, AA (run) | `{ areaId: Uuid; month: Month }` (current month) | 201 `{ link; issue }` | 401 `agent_run_required`; 403 `business_finance_owner_required` (people who are not owners), `business_finance_forbidden` (agents not authorized, a listed agent's low-trust run included), upstream's run codes (§6.1); 404 `not_found`; 409 `business_finance_disabled`, `overrun_cards_off`, `area_archived`, `no_overrun` (also any month other than the current one), `overrun_card_exists`; 422 `decision_card_invalid` | `business_finance.overrun_card_opened` `{ linkId, areaId, month }` |

`businessBudgetRequestSchema`:

```ts
{ areaId?: Uuid; roadmapItemId?: Uuid;                 // exactly one (campaign budgets since round 12)
  month?: Month;                                       // required with areaId; the current or a later month; a 400 with roadmapItemId
  amountCents: Cents;                                  // > 0
  reason: string(1..1000);
  campaignIds?: Uuid[];                                // ≤ 20 ad campaigns of the area; optional also in phase 2 (decision 7 of round 11: the dialog suggests ticking them); a non-empty list with roadmapItemId is a 400
  expected?: { newSubscribersPerMonth?: number; ratio60Min?: string };   // plan §5.10
  fromDraftId?: Uuid }                                 // the draft (an agent's or a person's) this request comes from
```

As built in phase 1b (round 7: `budgets.ts`, `budget-writes.ts`, router `business-finance-budgets.ts`; the request and
overrun routes are in `business-finance-cards.ts`, §10; round 8: decisions 2 and 4):

- **One loader.** `loadBusinessBudgetMonth(executor, { companyId, settings, month?, now })` runs only the shared §4.3
  rules (`budgetArea`, `effectiveBudget`, `budgetTotals`) over the non-voided daily sums per area (from the first day
  minus 7 to the month's last complete day), the connected automatic sources' data days, the approved budgets up to the
  month (carry-over included) and the month's overrun links. `GET /budgets`, the `GET /access` count, the summary and
  the all-companies rows read it, and the cards read one area's slice of it, `loadBusinessBudgetAreaMonth` (decision
  4: the overrun card freezes, and the budget request card shows, exactly what Bütçe shows for the area;
  `decision-cards.ts` no longer has a loader of its own), so Bütçe, the menu count, Genel bakış and the cards agree. It
  is read-only and safe inside the summary's snapshot. Since the phase-1b review (decision B, 2026-11-29) it also adds,
  over the same days, the ad spend without an area of a channel and product that only one live area holds
  (`loadDefaultAreaSpend`, §4.3); uniqueness is decided over every live area of the company, also for one area's slice,
  so `GET /budgets`, the `areasOver` count of `GET /access`, the summary's attention items, the all-companies marketing
  totals and the numbers of overrun and budget request cards all include it.
- **`GET /budgets`.** Settles ended cards first (at most 50 per read). Lists live areas (draft and active) plus archived
  areas that spent in the viewed month: such an area keeps its plan, counts in the totals and in `areasOver`, and
  always has `cardNeeded: false`. `history` was `[]` until phase 2 (below); `unmapped` is null when no ad spend lacks an
  area, and leaves out the rows an area counts by decision B's rule. `children`: `ad_campaign` for rows with a business
  campaign (also when they name a roadmap item), `paperclip_campaign` for rows with a roadmap item and no ad campaign,
  and one `entries` child for the rest (id null; name "Diğer kayıtlar", the Turkish fallback
  `BUSINESS_BUDGET_ENTRIES_CHILD_NAME`, never empty; the screen labels the child by its kind in the UI language, review
  #10), ordered by spend with `entries` last and zero sums left out; they include the unassigned rows the area counts,
  so they add up to its spend; no vendor or note ever reaches this view, which agents read. `next` shows the next
  month's draft, request (only once its card has an interaction) and approval, each with the row's `expected` targets
  (review #6). `openLinks` lists the area's open `budget_request` and `budget_overrun` links of any month (a request
  link is matched through its budget when needed), each with the link's own `month` (sent since the final phase-1b
  check, 2026-11-29; the shared type keeps it optional for older fixtures), so the screens tell a card of another month
  apart; their fallback for a missing `month` uses `cardNeeded` (§11.1). `deciders.marketing` comes from the area's own room when
  `department_id` names a live room (its owners when it has no deciders, as routing does), else from the room that
  decides marketing, which falls back to the owners; a user without a name shows the user id. `projectName` follows the
  product-name rule of §5.2 (decision 6).
- **`PUT /budgets/areas/:areaId/months/:month`** checks, in order: 404 for a malformed area id; 400 `invalid_query` for a
  malformed path month; company access and the owner check; 400 for the body; 422 `budget_month_past` (before any
  read); 404 for an unknown or another company's area; 409 `area_archived`; 409 `budget_request_open` (after
  settle-on-read, which this route runs too, so neither an expired card nor a stale request whose card's task was
  deleted blocks the owner; decision A, §10.6). The same amount with the same or
  no note changes nothing and writes no activity; a new note creates a new approved row. The owner's `note` is stored as
  the budget's `reason` (`decision_note` stays for card answers). The month's approved budget is superseded and named
  in `previous_budget_id` (without one, the carried-over plan the new budget follows; null for an area's first budget);
  a draft area becomes active on its first direct approval for any month; that month's drafts are left as they are.
- **`PUT /budget-drafts`** checks: 400 body; 422 `reason_has_numbers` for an agent's reason (no read; one shared
  `\p{N}` helper, decision 3); 422 `budget_month_past` for an area draft of a past month (a draft only ever becomes a
  request for this or a later month); 404 or 422 `link_not_in_company` for the area (§2.2); 409 `area_archived`.
  Non-owners need the module on (409 `business_finance_disabled`). The body replaces amount, reason and expected, and the
  writer becomes the drafter ("Ajan taslağı" only while an agent wrote it last); the same draft again writes nothing.
  Campaign drafts (`roadmapItemId`) are accepted: the item must be a live `kind = 'campaign'` item (404 otherwise, 422
  `link_not_in_company` for another company's), one draft per campaign is kept under an advisory lock
  (`paperclip:business-finance:budget:campaign:<id>`, no partial unique index exists for them), and no phase-1b screen
  shows them (phase 2 reads them). Since round 12 a new campaign draft takes the campaign's current target (§2.3.3),
  and the campaign "Para" tab saves and shows drafts (§11.1).
- **`POST /budgets/copy-month`** copies live areas with a plan in effect in `fromMonth` (carry-over included) and no
  draft, request or approval in `toMonth`; each draft takes the plan's amount and names it in `previous_budget_id`, and
  the caller becomes the drafter. `toMonth` must be this month or later (422); `fromMonth = toMonth` is a 400. An
  authorized agent may copy. No activity row when nothing was copied (`budgets_copied` uses entity type
  `business_budget` with the company id).
- **`POST /budget-requests` from a draft** (review #6 of phase 1b, 2026-11-29): with `fromDraftId` and no `expected`
  in the body, the request keeps the draft's stored targets (read inside the card transaction, under the subject's
  lock that every draft write takes); `expected: {}` drops them, and any other `expected` replaces them. So an agent's
  proposed targets reach the card, its technical details and the money block unless a person changes them; Bütçe
  isteği prefills the two fields from the draft's `expected` (§11.1). Until round 13 the route did not settle first, so
  a stale request of the same area and month (§10.6) answered 409 `budget_request_open` until a finance read sent it
  back to a draft; since round 13 (decision B of the phase-2 review) it settles the company's cards after the body and
  before any row is read, as `POST /campaign-stops` does, so an ended card or a stale request no longer refuses it and an
  open card that does is visible to its deciders. `POST /budget-overruns` and `POST /connection-requests` settle first
  the same way.
- **Lock order** of every budget write: the area-and-month advisory lock (`lockBusinessBudgetSubject` in
  `decision-hook.ts`, which the card answer, settle-on-read and request opening also take), then the area row
  `FOR UPDATE` through `loadBusinessArea(tx, companyId, areaId, { forUpdate: true })` followed by
  `assertBusinessAreaOpen` (409 `area_archived`), then the budget rows (decision 2: the direct approval, drafts, budget
  requests and overrun cards lock and check the area this way, so an archive and a new request or draft cannot cross;
  a request or overrun card that meets a running archive waits for it and is refused once the archive commits). Two
  writers lock without refusing, because nobody named the area or an ending must always settle: the card answer hook
  keeps an approval that meets an archived (or deleted) area as an answer only, with no budget written, and the month
  copy takes the subject locks of every live area in id order, then the area rows, and skips an area archived
  meanwhile.
- Nothing pauses or stops anything (H4). Activity rows carry ids, months, a flag and a count only (§12.1).

As built in phase 2 (round 10: `request-results.ts`, `budgets.ts`; round 11: decision 7; round 12: the children's
verdicts and campaign budgets):

- **`history`** lists the approved or since-superseded area budgets that a `budget_request` link names, for the viewed
  month and the 11 before it (`BUSINESS_BUDGET_HISTORY_MONTHS`), newest month first, at most 50
  (`BUSINESS_BUDGET_HISTORY_LIMIT`). Each row carries the actuals of §4.8 (spend, new paid subscribers, the 60-day ratio,
  null until `finalOn`), the shared `requestResult` and `finalOn` (`lastDay(month) + 60`); `historySummary` is
  `summarizeRequestResults` over the rows. The read costs four more queries plus at most six per distinct month.
- **`children`** carry `brandSearch` on ad campaigns and, since round 12, Getiri's own `verdict` on campaign children
  (`budget-verdicts.ts`; round 11 sent none, so the screens' verdict lines and pills stayed hidden). The budgets route
  adds it to the view `buildBusinessBudgetsView` built, while `BUSINESS_FINANCE_FEATURES.returns` is on: an ad
  campaign child's from `loadBusinessCampaignNumbers` (the rule of Getiri's row, the stop card and the budget request
  card), a Paperclip campaign child's from `computeBusinessCampaignMoney` (its "Para" tab and Getiri row); `entries`
  children and roadmap items that are not campaigns carry none. A verdict is read as of the last complete day, so it does
  not depend on the month Bütçe shows, and a campaign stays `early` until its value at `verdictDays` exists. Cost per
  read: one campaign-numbers read for every ad child together, plus about eight queries per Paperclip campaign child.
- **Campaigns of a budget request stay optional** (decision 7 of round 11): `campaignIds` is optional for every area,
  also once verdicts exist; the dialog suggests ticking the campaigns that receive the increase, and the card's
  evidence and expected effect use the ticked ones (§4.10, §10.2).
- **Campaign budgets** (round 12, `campaign-budgets.ts`). One budget for the whole campaign pays for its
  preparation: manual entries and agent cost count against it, while the linked ad campaigns' spend stays in their
  area's budget (§4.9). The owner sets it directly (`PUT /budgets/campaigns/:roadmapItemId`, §6.4). An owner or a
  marketing decider requests it with `POST /budget-requests` and `roadmapItemId` (`openCampaignBudgetRequestCard`): a
  "Bütçe ve para" card for the active owners (§10.2). The requested row is the campaign's draft named by `fromDraftId`
  (moved to `requested` in place, keeping its drafter and, when the body leaves `expected` out, its expected targets,
  as for an area) or a new row; the evidence freezes the campaign's money (§2.3.3) and there is no expected effect
  (§4.10 multiplies extra ad spend, and this budget is no ad spend). Refusals: 404 for a campaign that is not a live
  `kind = 'campaign'` item of this company (archived included) or a `fromDraftId` that is not its draft; 409
  `budget_request_open` while the campaign has an open request; the shared schema answers 400 for a month or a
  non-empty `campaignIds` with `roadmapItemId`. Its card takes the campaign budget lock
  (`businessCampaignBudgetLockKey`); the answer hook, settle-on-read and the stale-request reset settle it under the
  same lock (§10.6). A finished or cancelled campaign that is not archived can still be budgeted and requested; only an
  archived one is refused, as for drafts.

#### 6.3.6 Decision-card money block and connection requests

- **`GET /decision-links/:interactionId`**: owners (every kind), marketing deciders (`campaign_stop`). 404 when
  there is no link or the viewer may not read it. Response `BusinessDecisionMoneyBlock`:

```ts
{ linkId: Uuid; kind; state;
  openedBy?: { actorType: "user" | "agent"; name: string | null };   // phase 1b: the card footer's "Açan: …"
  budgetRequest?: { areaName; month; currentPlanCents: Cents | null; requestedCents; increaseCents;
    monthStatus: { planCents; spentCents; forecastCents; fillDay: Day | null };
    campaigns: Array<{ name; monthSpendCents; paidSubscribers: number | null; costPerSubscriberCents: Cents | null;
                       ratios: { d7: string | null; d30: string | null; d60: string | null }; paybackDay: number | null; verdict; brandSearch }>;
    expectedEffect: { increaseCents; revenue60Cents } | null; expected: object;
    previousRequests: Array<{ month; fromCents: Cents | null; toCents; result; expected: object; actual: object }>;
    requesterName: string; draftedByAgentName: string | null };
  overrun?: { areaName; month; planCents; spentCents; spentPercent; forecastCents; overByCents; newAmountCents; fillDay: Day | null; paceCentsPerDay };
  stop?: { campaignName; productName; month?: Month | null; monthSpendCents; last30SpendCents?: Cents; paidSubscribers; costPerSubscriberCents;
           otherCampaignsCostPerSubscriber: Array<{ name; costPerSubscriberCents }>; ratios: { d7; d30; d60 }; target: string; verdict;
           verdictDays?: number; paybackDay?: number | null; answer?: "stop" | "keep" | null; reopenAfter?: string | null };   // phase 2
  connection?: { service; productName; permission: string; deviceName: string | null; flow: "key_entry" | "device_setup";
                 sourceId: Uuid | null; flowPath: string } }
```

- **`POST /connection-requests`**: authorized agents and the bound device agent of the named source, with a run;
  since 2026-11-30 also a marketing decider (a person, below and §7.7). Agent body
  `{ service: "adapty" | "apple_ads"; projectId: Uuid; reason?: string(≤300, no number characters) }` (`service` takes
  every creatable service: `appsflyer` too since 2026-11-30, `admob` and `digitalocean` since 2026-12-01); a person's body
  `businessConnectionAskSchema` `{ service; projectId?: Uuid; reason?: string(≤300) }`. Response 201
  `{ link; issue }`. Errors: 409 `connection_request_open`, 409 `source_already_connected`, 422
  `service_not_available`, 422 `reason_has_numbers`. Activity `business_finance.connection_requested`
  `{ linkId, service, projectId }`. The card is described in §7.6 and §10.5.

As built in phase 1b (round 7: `decision-money-block.ts`, `decision-cards.ts`, router `business-finance-cards.ts`):

- **Money block readers.** Owners and every user in the card's `decision_routes.decider_user_ids` (which escalation
  extends) read it; agents, other members, people who are not owners while Finance is off (404, not 409, so the card
  renders no block), malformed or unknown ids and other companies' cards get 404; a non-member gets the company-access
  403. The route settles ended cards first, so it writes only those endings, as the system actor
  `business-finance-decisions`. `openedBy` names who opened the card (the raw user id when the person has no name, for
  example `local-board`). `previousRequests` are the area's last two approved or superseded budgets born from a request
  (a budget that a `budget_request` link names; an approved overrun card's budget is left out, review #15) and decided
  before this one, each with its result on spend only ("Başlamadı", "Sürüyor" or "Ölçülmedi" until phase 2).
  `connection.permission` stays the server's Turkish text; the screen words the Apple Ads and Adapty permission itself
  from `service` (review #19, §10.7).
  `connection.flowPath` is `/finance/sources/<id>/connect` or `/device-setup`, or `/finance/sources` while no source
  exists.
- **`POST /connection-requests`.** Only agents, inside a run: people (owners included) and task-scoped or skill-test
  keys get 403 `business_finance_forbidden`; an agent that is neither authorized nor the bound device agent of the named
  service and product gets the same 403, checked after the body because the rule needs them; a run outside upstream's
  company-wide read boundary (a low-trust run) gets the same 403 before the run check, the bound device agent's
  included (`requireWithinReadBoundary`, review #9, §5.1); 401 `agent_run_required` without a run; upstream's run codes
  (§6.1); 409 `business_finance_disabled` while Finance is off. Errors also include
  404 `not_found` (the project) and 422 `link_not_in_company`, `decision_card_invalid`. Only a stored `connected` source
  counts as already connected (409 `source_already_connected`); a source in error or setting up may be requested. The
  reason is refused when it holds any number character (decision 3's shared `\p{N}` helper; round 7 used `\p{Nd}`).
  The card's device name is the source's bound device, else the requesting agent's pinned device
  (`agents.default_environment_id`). Since round 13 the route settles the company's cards after the body and before any
  row is read, as every card opener does (§10.6).
- **People's requests** (owner request 2026-11-30, `connection-asks.ts`; §7.7). A board actor goes to its own branch
  before the agents' rules, which are unchanged: `requireConnectionAsker` lets a marketing decider through and answers
  everyone else 403 `business_finance_forbidden` (owners with a Turkish message that they connect the source themselves
  on Finans › Kaynaklar); then the module switch (409 `business_finance_disabled`), the strict
  `businessConnectionAskSchema` (400), settle-on-read, and the card through `openPersonConnectionRequestCard`: 422
  `service_not_available`, 404 `not_found` and 422 `link_not_in_company` for the product as for agents; 409
  `source_already_connected` only when a named product's source of that service is stored `connected` (a request
  without a product may be about a product still without a source, so another product's working source does not
  refuse it); 409 `connection_request_open` (`details.linkId`) while a request for the same service and product (or the
  same service without a product) is open, whoever opened it, under the agents' advisory lock for a named product
  (`…:<service>:company` without one) and the existing partial unique index (which does not cover a null product, so
  the check inside the lock does). The note is the person's own words (number characters allowed). The link stores
  `requested_project_id` null for a request without a product; the host task then has no project. The device name is
  the product's source's bound device, else none. Activity `business_finance.connection_requested`
  `{ linkId, service, projectId }` (`projectId` null without a product) with the person as actor. The approval keeps
  each service's behaviour (`ensureRequestedSource`): a named Adapty or Apple Ads product without a source gets one
  (`not_connected`), AppsFlyer (its app id) and a request without a product get none, and the money block then links
  to "Kaynak ekle" on the service (§10.7). Since 2026-12-01 the services whose source needs what only the owner types
  get none either, for an agent's request as for a person's (`businessSourceNeedsOwnerInput`: AppsFlyer and AdMob, the
  app id; DigitalOcean, the project names; §7.6). For DigitalOcean, one source per company, both paths look up the
  company's source whatever product the request names, or none (review fixes, `f0cff5d47d`): once it is stored
  `connected`, every DigitalOcean request answers 409 `source_already_connected`.

As built in phase 2 (round 10: `stop-cards.ts`, `decision-money-block.ts`, `decision-numbers.ts`):

- **The `stop` variant** (`buildStopMoneyBlock`) reads the link's frozen details (§2.3.11) with today's names of the
  campaign, its product and the compared campaigns ("—" for one that is gone): `month` (the month of `monthSpendCents`,
  the month of the last complete day), the spend, `last30SpendCents` (round 11, decision 5; absent on a card frozen
  before it), paid subscribers, cost per paid subscriber, the profitable campaigns
  of the same product with theirs, the 7/30/60-day ratios, `target` (the profitable minimum the verdict used),
  `verdict`, `verdictDays`, `paybackDay`, and once answered `answer` (`stop` or `keep`) with `reopenAfter` for `keep`.
  Its readers are the owners and the card's route deciders, as for every kind; marketing deciders read it because they
  are the stop card's deciders (§10.4).
- **Budget requests**: the campaign table reads the numbers frozen in the evidence (ratios, payback day, paid
  subscribers, cost per subscriber, verdict; §2.3.11), and `expectedEffect` is no longer always null (§4.10).
  `previousRequests` carry the phase-2 actuals (spend, new subscribers, the 60-day ratio) and their full result
  (§4.8).
- **A campaign's own budget request** (round 12): `budgetRequest.areaName` is the campaign's title today, `month` is
  null, `campaign` is the frozen `BusinessCampaignBudgetEvidence` plus `title` ("—" for a campaign that is gone), and
  `campaigns` and `previousRequests` are empty (§4.8 measures area requests); `currentPlanCents` comes from the link.
- **Readers and product names** (decisions A and B of the phase-2 review, round 13): the block's readers are exactly
  the card's audience (the owners and the route's deciders), and they hold a read grant on a private card's host task
  (§10.1), so a decider reads `stop.productName` and the other names of their own card even for a product they may not
  read elsewhere; no other viewer gets the block, so decision 6 needs no name check here (a comment in
  `decision-money-block.ts` says so).

#### 6.3.7 All companies

**`GET /api/me/business-finance/summary?month=`** (signed-in board user; other actors 403). Companies: the caller's
active memberships with role `owner`, archived companies left out; the local board reads every live company in
which its own membership is an active owner (the Kararlarım rule). At most 50 companies. Each company is computed
by the same summary service with that company's owner check. Response:

```ts
{ month: Month;
  companies: Array<{ companyId; name; issuePrefix: string | null; enabled: boolean;
    pnl?: { incomeCents; expenseCents; profitCents; marginPercent: string | null; partial: boolean; throughDay: Day };
    marketing?: { spentCents; planCents; forecastCents };
    waitingMoneyDecisions?: number;                    // open budget_request, budget_overrun and campaign_stop links
    dataHealth?: { lateSources: number; errorSources: number };
    sixMonths?: Array<{ month; profitCents }>;
    comparison: { previousMonth; throughDay; incomeChangePercent; expenseChangePercent; profitChangePercent; previousProfitCents } | null;   // phase 1b, decision 9
    adReturn30?: string | null; verdictCounts?: Record<Verdict, number> }>;   // phase 2
  totals: { incomeCents; expenseCents; profitCents; waitingMoneyDecisions: number; companyCount: number; enabledCount: number } }
```

As built in phase 1b (`summary-companies.ts`, router `business-finance-summary.ts`, round 7):

- **Callers.** No caller 401; an agent 403 `business_finance_agent_forbidden`; a board actor without a user 403
  `business_finance_forbidden`; a person who owns no company gets 200 with an empty list. The implicit local board reads
  the live companies where its own membership is an active owner.
- **Listing.** The person's active owner memberships of live companies, sorted by name (Turkish order). Each company is
  read with `resolveFinanceViewer` + `requireOwner` of that company, in that order; a company the check refuses is left
  out, and the reading stops once 50 companies have passed (decision C of the phase-1b review, 2026-11-29: the cap
  comes after the checks, so a refused company never shortens the list; round 7 cut the list to 50 before them).
- **Rows.** A company with Finance off carries only `{ companyId, name, issuePrefix, enabled: false, comparison: null }`.
  Otherwise:
  `pnl` (left out while the month has no complete day for that company), `marketing` (the budget month's totals, §4.3
  item 9, so ad spend without an area is not in it), `waitingMoneyDecisions` (open `budget_request`, `budget_overrun`
  and `campaign_stop` links whose card is still pending, because this read settles nothing), `dataHealth` (late and
  failing sources, whatever the late-warning switch says), `sixMonths` profit and `comparison` (the same days of the
  previous month, as `GET /summary` gives it, so a card never compares part of a month with a whole one, §11.4 #51; null
  while the month has no day and on a company where Finance is off). Round 8 (decision 9) made `comparison` required on
  every row. Totals sum the rows that carry a P&L.
- **Default month.** The current month of the companies' finance time zone when they all share one, else of
  Europe/Istanbul.
- The read settles no card and writes nothing (H6); every company is read in its own read-only snapshot.
- Phase 2 (round 10 left them empty; filled in round 11): a company with Finance on carries `adReturn30` and
  `verdictCounts`, the month's Getiri summary by the same loader and rules as `GET /returns` (`loadBusinessReturnsData`
  with `businessReturnsViewOf`, unfiltered), read in that company's snapshot; nothing is settled (H6). Tüm şirketler
  shows its "Reklamın getirisi" column once returns ship and a row carries `adReturn30` (`companiesShowAdReturn`), and
  since round 12 each company card has the same line with the month's verdict counts (§11.1). The source names of
  Getiri (decision A of the phase-2 review) do not reach this read: it sends `adReturn30` and `verdictCounts` only.

### 6.4 Phase 2: returns, campaigns and numeric decisions

| Route | Who | Body / query | Response | Errors | Activity |
|---|---|---|---|---|---|
| `GET /returns?month=&projectId=&areaId=` | O, MD, AA | `businessReturnsQuerySchema` (`areaId` added in round 10) | `BusinessReturnsView` (below) | 400 `invalid_query`; 403 `business_finance_forbidden`; 404 `not_found` (company); 409 `business_finance_disabled` (non-owners while off) | — |
| `GET /returns/campaigns/:campaignId?month=` | O, MD, AA | the same schema (`projectId` and `areaId` are accepted and ignored) | `BusinessReturnDetail` (below) | as above; 404 also for a malformed, unknown, other company's or non-ad campaign | — |
| `GET /campaigns?sourceId=&unmapped=true` | O, MD | `businessCampaignsQuerySchema` (empty values count as absent) | `{ campaigns: BusinessCampaignListItem[] }` (`{ id; kind; externalId; name; channel; projectId; areaId; resolvedAreaId; roadmapItemId; brandSearch; attributionKey; countries; firstSeenDay; lastSeenDay; monthSpendCents }`) | 400 `invalid_query` (`details.issues`); 403 `business_finance_agent_forbidden`, `business_finance_forbidden`; 409 `business_finance_disabled` (marketing deciders while off) | — |
| `PATCH /campaigns/:campaignId` | O, MD | `businessCampaignUpdateSchema`: `{ areaId?: Uuid \| null; roadmapItemId?: Uuid \| null; brandSearch?: boolean; attributionKey?: string \| null }` (`attributionKey`: owner only) | the list item | 400; 403 `business_finance_agent_forbidden`, `business_finance_forbidden`, `business_finance_owner_required` (`attributionKey` from a non-owner); 404 `not_found` (campaign or Adapty screen, area, roadmap item, a roadmap item that is not a live `campaign` item); 409 `business_finance_disabled`, `area_archived`; 422 `link_not_in_company` (`details.field` `areaId` or `roadmapItemId`), `area_channel_mismatch`, `campaign_not_in_area`, `attribution_key_invalid` (round 13, decision F: `details.field` `attributionKey`, `reason` `pattern` or `test_campaign`) | `business_finance.campaign_mapped` `{ campaignId, changed, movedEntries?, relinkedRows? }` |
| `POST /campaign-stops` | O, MD, AA (run) | `businessCampaignStopSchema`: `{ campaignId: Uuid }` (strict; an `ad_campaign`) | 201 `{ link: { id; interactionId }; issue: { id; identifier } }` | 400; 401 `agent_run_required`; 403 `business_finance_forbidden`, upstream's run codes; 404 `not_found` (company, campaign, an Adapty screen); 409 `business_finance_disabled`, `stop_cards_off`, `stop_card_exists` (`details.linkId`), `stop_card_too_soon` (14 days after a "Devam et"; `details.linkId`, `reopenAfter`), `not_losing` (`details.verdict`); 422 `decision_card_invalid` | `business_finance.stop_card_opened` `{ linkId, campaignId }` |
| `GET /roadmap-items/:roadmapItemId/money?month=` | O, MD, AA | `month` limits only `revenue.daily` | `BusinessCampaignMoney` (below) | 400 `invalid_query`; 403 `business_finance_forbidden`; 404 when the item is not a campaign of this company (archived campaigns are read); 409 `business_finance_disabled` | — |
| `PUT /roadmap-items/:roadmapItemId/money-settings` | O, MD | `businessCampaignMoneySettingsSchema`: `{ targetRatio?: string \| null; screens?: Array<{ sourceId: Uuid; filter: "placement_id" \| "paywall_id" \| "flow_id"; externalId: string; label: string(1..80) }> }` (≤ 10 screens, replaces the set, the same source and screen id twice refused; `{}` changes nothing; `targetRatio` is written on every live budget row of the campaign, or on a target-only row while it has none, §2.3.3) | `BusinessCampaignMoney` | 400 (also without a code: `screen_in_other_campaign`, `not_a_screen`, §6.1); 403 `business_finance_agent_forbidden`, `business_finance_forbidden`; 404 (item; source with `details.field: "screens"` and `index`); 409 `business_finance_disabled`; 422 `link_not_in_company` (`details.reason` `other_company`, `not_adapty` or `archived`), `source_name_invalid` | `business_finance.campaign_money_settings_updated` `{ roadmapItemId, screenCount, changed }` (none when nothing changed) |
| `PUT /budgets/campaigns/:roadmapItemId` (round 12) | O (also while the module is off; settles first) | `businessCampaignBudgetSetSchema`: `{ amountCents; targetRatio?: string \| null; note?: string(≤1000) }` (strict) | `BusinessBudgetView` (the approved campaign budget) | 400; 403 `business_finance_owner_required`, `business_finance_agent_forbidden`; 404 `not_found` (a malformed or unknown id, another company's item, an item that is not a campaign, an archived campaign); 409 `budget_request_open` (answer the card instead) | `business_finance.budget_set` `{ budgetId, roadmapItemId, previousBudgetId }`; none when nothing changed |

```ts
type BusinessReturnsView = {
  month: Month; asOfDay: Day; basis: "net" | "gross";
  rule: { verdictDays: number; profitableMin: string; borderlineMin: string; earlyAgeDays: number; earlySpendMinCents: Cents };
  summary: { adSpendCents; adCampaignCount: number; adReturn30: string | null; lossSpendCents; verdictCounts: Record<Verdict, number> };
  products: Array<{ projectId; name: string | null; rowCount: number }>;   // name null: a product the non-owner may not read
  totalPicture: Record<"all" | Uuid, { ad: { subscribers; incomeCents }; organic: { subscribers; incomeCents };
                       unknown: { subscribers; incomeCents }; marketingSpendCents; adSpendCents; ratio: string | null;
                       adRatio: string | null; adSharePercent: string | null; monthOpen: boolean }>;
  rows: Array<{ id: Uuid; kind: "ad_campaign" | "paperclip_campaign" | "non_ad"; name; projectIds: Uuid[]; areaId: Uuid | null; channel;
    monthSpendCents; paidSubscribers: number | null; costPerSubscriberCents: Cents | null; revenueCents?: Cents;
    ratios: { d7: string | null; d30: string | null; d60: string | null }; flatRatio?: string; estimated: boolean;
    payback: { day: number | null; exact: string | null }; verdict: Verdict; verdictFrom: Day | null;
    brandSearch: boolean; decision: { linkId; interactionId; state; answer?: "stop" | "keep";
                                      reopenAfter?: string | null } | null;   // reopenAfter: round 13, always sent
    ageDays: number; lifetimeSpendCents: Cents }>;               // order: open decision first, ads by spend, then the rest
  sources: Array<{ sourceId; name; displayStatus; lastDataDay: Day | null }>;   // name: the service only for a product a non-owner may not read (round 13)
};
type BusinessReturnDetail = {
  month: Month; asOfDay: Day;                                     // phase 2: the funnel's and country table's month
  row: BusinessReturnsView["rows"][number];                       // phase 2: the campaign's own row, its stop card in `decision`
  curve: Array<{ ageDays: number; ratio: string | null; basisSpendCents: Cents }>; incomplete: boolean;
  payback: { day: number | null; exact: string | null };
  funnel: Array<{ step: "tap" | "download" | "trial" | "paid"; count: number | null; ratePercent: string | null;
                  costCents: Cents | null; weak: boolean; pending: boolean }>;
  countries: Array<{ country: string; spendCents; taps: number; installs: number; paidSubscribers: number | null; ratio60: string | null; verdict: Verdict | null }>;
  links: { areaId: Uuid | null; roadmapItemId: Uuid | null };
  freshness: { lastDataDay: Day | null; late: boolean };
  money: (BusinessCampaignMoneyCalc & { roadmapItemId; title; startDate: Day | null; targetRatio: string | null }) | null;   // phase 2: the linked Paperclip campaign
};
type BusinessCampaignMoney = {
  roadmapItemId; title; status; startDate: Day | null; targetDate: Day | null;
  asOfDay?: Day;                                                   // phase 2; optional in the type, always sent
  budget: { budgetId; amountCents; status; decidedAt; decidedByName; targetRatio: string | null } | null;
  cost: { manualCents; agentCents; adCents?: Cents; totalCents; budgetUsePercent: string | null; budgetLeftCents?: Cents | null; taskCount?: number;
          lines: Array<{ label; cents; source: "manual" | "agent" | "ad"; taskCount?: number; areaName?: string; enteredByName?: string;
                         category?: BusinessLedgerCategory; entryCount?: number }> };
  revenue: { totalCents; daily: Array<{ day: Day; cents: Cents | null }>; baselinePerDayCents: Cents | null; extraCents: Cents | null;
             firstDay?: Day | null; throughDay?: Day | null };
  byProduct: Array<{ projectId; name: string | null; cents; sharePercent }>;
  verdict: { verdict: Verdict; ratio: string | null; extraRatio: string | null; paybackDay: number | null; target: string | null };
  screens: Array<{ id; sourceId; filter; externalId; label }>;
  pendingDecisions: Array<{ linkId; kind; interactionId }>;
  basis?: "net" | "gross";                                         // phase 2; always sent
  screenSources?: Array<{ sourceId; name; projectId: Uuid | null }>;   // phase 2; owners and marketing deciders only
  draft?: { budgetId; amountCents; updatedAt: string; draftedByAgentName: string | null } | null;   // round 13 (review #12): the live draft next to an approved or requested budget
};
```

Per-country paid subscribers and 60-day ratios need a cohort pull per campaign and country; by default they are
`null` and only spend, taps and installs per country are shown (§8.8.2, §13.3).

As built in phase 2 (round 10, 2026-11-29; routers `business-finance-returns.ts`, `-campaigns.ts`, `-stops.ts`,
`-campaign-money.ts`, mounted and registered in round 11, §12.2). Every route follows §5.3's order, sets
`Cache-Control: no-store` on its own paths (refusals included) and sends its amounts in the canonical form (§3.1):

- **`GET /returns`** (`returns.ts`). Settles ended cards first (§10.6), then reads one repeatable-read, read-only
  snapshot and writes no activity row. Rows: ad campaigns with ad spend on the month's complete days or an open stop
  card (their numbers from `loadBusinessCampaignNumbers`, §4.4–§4.5, their `decision` from `loadCampaignStopDecisions`:
  the open card, else the newest answered one; an ad row's area is the mapped area, else the area of its newest ad spend
  row); Paperclip campaigns (live `kind = 'campaign'` items whose days, start else first revenue day to end else
  `asOfDay`, meet the month and that have cost or revenue; numbers from `computeBusinessCampaignMoney`, §4.9: cost to
  date in both `monthSpendCents` and `lifetimeSpendCents`, channel `paperclip`, `payback.exact` null; a campaign with no
  known start shows in `asOfDay`'s month); and `non_ad` rows for total-method areas with spend in the month, any status
  (§4.6). Order: open decision first, then ads by spend, then the rest by spend, then name (Turkish order) and id. An
  early-by-age campaign keeps its cost per paid subscriber (month spend ÷ paid). Fork (finance, owner
  2026-12-04 "kurulum maliyetine göre"): an ad row also carries `monthInstalls` (Σ `ad_installs` of the month's complete
  days, the ad channel's total installs; null while none was sent) and `costPerInstallCents` (month spend ÷ installs,
  the CPI), shown under the spend ("1.200 kurulum · kurulum başına 1,35 $ (CPI)"), and `verdictSample` when it is early
  only because its value is thin (§4.5). `?projectId=` and `?areaId=` filter the
  rows, and the summary covers the filtered rows: `adSpendCents` = the ad rows' month spend, `adCampaignCount` = ad rows
  with spend, `adReturn30` (§4.4), `lossSpendCents` = the month spend of losing rows of any kind, `verdictCounts` over
  every filtered row. `products` lists every product a row or the month's ledger or new-subscriber data names, with row
  counts after the area filter only (`name` null for a product a non-owner may not read); `totalPicture` holds `all`
  and each listed product, unfiltered (the shared `totalPicture`); `sources` (the automatic sources Getiri reads, with
  computed statuses) follow the product filter. Since round 13: a non-owner, agents included, gets each source of a
  product they may not read under its service's label only, re-sorted (decision A, §5.2); and a row's `decision` is the
  stop decision as it stands now (decision C): an open card or a "Durdur" stands until a newer card (`reopenAfter`
  null), a "Devam et" carries the end of its 14-day wait in `reopenAfter` and gives `decision: null` once that instant
  has passed (or when it has no known end), so the verdict's advice comes back by itself. The rule is one helper,
  `stopDecisionStands` (`stop-cards.ts`), which the attention list (§4.1.4) and `POST /campaign-stops`'s
  `stop_card_too_soon` cut-off share; the detail's `row` follows it too.
- **`GET /returns/campaigns/:campaignId`** settles first too and returns the campaign's own row, its curve, the
  incomplete flag and payback, the month's funnel (§4.7: weak steps against the other campaigns of its channel with
  spend in the month), the country table, its links, its freshness (`lastDataDay` = the earliest last data day of its
  spend source and its product's Adapty sources, null when one has none; `late` when any of them shows Gecikti) and
  `money`, the linked Paperclip campaign's numbers (the shared `campaignMoney` result plus `roadmapItemId`, `title`,
  `startDate` = start date else first revenue day, and `targetRatio` from the shown budget; archived campaigns
  included).
- **`GET /campaigns`** (`campaigns.ts`) lists ad campaigns only (never Adapty screens or another company's), by this
  finance month's spend (descending), then name (Turkish order), then id. `resolvedAreaId` is the mapping while its area
  is live (round 11), else the single live area of the campaign's channel and product (`campaign.projectId`, else the
  source's), else null, the rule the batch writer uses; `unmapped=true` keeps the campaigns with `resolvedAreaId` null; `sourceId` keeps one source's
  campaigns (an unknown or another company's id gives an empty list); `monthSpendCents` is the campaign's non-voided
  `ad_spend` of days 1 to yesterday of the current finance month.
- **`PATCH /campaigns/:campaignId`** refuses in the order of the table (404s, then 409, then 422s) and validates a value
  only when it changes (ids compare case-insensitively). The area must be live and of the campaign's own channel and
  product; `areaId: null` sends the campaign back to its default area. When the body names `areaId`, the campaign's
  non-voided `ad_spend` source rows and their replacements in months that are not closed move to the area the campaign
  now resolves to (null without one), under the batch writer's source lock, and a repeated `areaId` brings stray rows
  back. A Paperclip campaign link must name a live roadmap item of kind `campaign`. Any field change sets
  `mapped_by_user_id` and `mapped_at`; a body that changes nothing writes nothing; the answer is the list item. Lock
  order (rewritten in round 13 after review #7, whose order could deadlock with the Adapty and device batch writers
  through their foreign-key checks): every advisory lock first, in the batch writers' order: the company's area lock
  (when `areaId` is in the body), the campaign's source lock, then, when the body names any field, the lock of every
  Adapty source of the company in id order (`lockBusinessAttributionSources` in `campaign-links.ts`, which
  `reconcileBusinessAttributionKeys` takes again); then the row locks: the target area `FOR SHARE` and the campaign
  `FOR NO KEY UPDATE`. A batch writer holds its own source's lock while it inserts rows whose foreign keys check the
  area and campaign rows `FOR KEY SHARE`, which neither row lock blocks, so the two cannot deadlock (two lock probes in
  `business-finance-campaign-links.test.ts`; the old order fails them with Postgres's 40P01). Any change (decision 3 of
  round 11) then moves the Adapty rows of the campaign's old and new attribution value to the value's current holder
  (`reconcileBusinessAttributionKeys`, §6.6.6); the activity row adds `relinkedRows` (a count) when rows moved. Since
  round 13 (decision F of the phase-2 review) a new `attributionKey` the Adapty pull cannot read
  (`adaptyReadableCampaignKey`, the pull's own rule: the writer's id pattern `^[A-Za-z0-9._:-]{1,64}$`, and never Apple's
  test campaign id) answers 422 `attribution_key_invalid` with `details.reason` `pattern` or `test_campaign`, checked
  only when the key changes, after the other refusals and before any write, so nothing is changed or unlinked (before,
  such a key unlinked every Adapty row of the campaign for good). An attribution key that another ad campaign of the
  company already resolves to is still not refused (no fitting code); the batch writer then links neither campaign
  (§13.4). Since round 15 (decision 3 of phase 3) a body that names `areaId` (the only change that moves spend rows)
  also takes the company's month lock shared, after its advisory source locks and before the row locks, like every
  other ledger writer (§6.5): its row move skips closed months, and without the lock a close committing at the same
  moment could leave an area move on a closed month's rows (totals unchanged, only the per-area split).
- **`POST /campaign-stops`** opens the stop card of §10.4: the route settles ended cards first, so an expired card never
  blocks a new one; `stop_cards_off` comes before the campaign lookup (as `overrun_cards_off` does), then 404, then,
  under the campaign's advisory lock, `stop_card_exists`, `stop_card_too_soon` and `not_losing`. Since round 13 a card
  on a private product gives its deciders and the active owners a read grant on its host task (decision B, §10.1), and
  the settle that runs first restores a missing grant, so a `stop_card_exists` always points at a card the people who
  decide it can see.
- **`PUT /budgets/campaigns/:roadmapItemId`** (round 12, `setBusinessCampaignBudget`) checks, in order: 404 for a
  malformed id, company access and the owner check, the strict body, settle-on-read, then under the campaign budget lock
  404 for a campaign that is not a live `kind = 'campaign'` item of this company and 409 `budget_request_open` while a
  request waits. It supersedes the campaign's approved budget (named in `previous_budget_id`), stores the `note` as the
  budget's `reason`, and keeps the drafts; `targetRatio` sets (null clears) the target on the new row and on the
  drafts, and when left out the new row keeps the current target. The same amount, target and note (or no note) write
  nothing and no activity row.
- **`GET /roadmap-items/:id/money`** (`campaign-money.ts`) settles ended cards first and reads one read-only snapshot
  (§4.9). The budget shown is the campaign's approved budget, else its requested one, else its latest draft; budget use
  is only against the approved one. Since round 13 (decision E) a target-only row (§2.3.3) is never shown as a budget:
  with no other live row the view sends `budget: null` and the target in `verdict.target` (the Getiri detail's
  `money.targetRatio` reads the same row). Since round 13 (review #12) the view also sends `draft` while it shows an
  approved or requested budget: the campaign's newest draft that is not the target-only row and, when an approved budget
  exists, was written after it (a draft written before the approval is history, as on Bütçe; the target write leaves
  `updated_at` alone, so a target change never moves a draft past an approval), with the drafting agent's name; null
  otherwise, also while the shown budget is the draft itself (`businessCampaignLiveDraft`). So a person's "Taslak olarak
  kaydet" after an approval, or an authorized agent's proposal, reaches the campaign tab. `?month=` limits only `revenue.daily`, to at most 92 days
  (`BUSINESS_CAMPAIGN_DAILY_MAX_DAYS`: the most recent days that have passed, or the first 92 of a campaign that has not
  started); every total covers the whole campaign. Cost lines: manual ones per category, area and person (no vendor or
  note, because agents read this view), agent ones per agent ("Paperclip (otomatik)" for model calls with no agent), ad
  ones per linked ad campaign and area. `pendingDecisions` lists the open links on the item, on its budgets, and on its
  linked ad campaigns and screens. Archived campaigns are read too.
- **`PUT …/money-settings`** (`campaign-money-settings.ts`): `screens` replaces the set when sent (`[]` clears it),
  `targetRatio` sets or clears the target when sent, and `{}` changes nothing. Each screen names an Adapty source of
  this company; its label is stored cleaned (`cleanBusinessSourceName`; one that cleans to nothing answers 422
  `source_name_invalid` with `details.field: "screens"` and `index`); a removed screen is unlinked, never deleted
  (§2.3.4). The whole write rolls back on any refusal. Lock order: the campaign-money advisory lock
  (`paperclip:business-finance:campaign-money:<id>`), the item, the screen rows `FOR UPDATE` (an insert uses
  on-conflict-do-nothing and reads again), then the campaign budget lock and the live budget rows `FOR UPDATE`. It works
  on archived campaigns, so a screen a finished campaign holds can be freed. The activity row is written only when
  something changed. Since round 13: a target sent while the campaign has no live budget row is kept on a target-only
  row (decision E, §2.3.3) instead of round 10's uncoded 400 `campaign_budget_missing`, so screens and target save
  together; and any change of a screen row (filter, label, relink, unlink) sets its `mapped_at`, after which the pull
  reads that screen's older days again under the new filter (decision D, §8.8.2).

#### 6.4.9 The campaign panel: dates, keywords and the campaign chat (owner 2026-12-03)

Owner, 2026-12-03 (VPNProjects): a picked campaign opens in a sheet from the right with its facts on top, the return
curve with its dates ("başlangıç tarihini de görmek istiyoruz"), a date range, its contents and its keywords ("kelime
bazlı o kampanyanın ne kadar başarılı olduğunu"), and a chat with the agent responsible for campaigns, whose
knowledge keeps the advice people give it ([Agent knowledge](agent-knowledge.md)). Plan:
`doc/plans/2026-12-03-finans-kampanya-paneli.md` (main checkout).

- `GET /returns/campaigns/:campaignId` takes `?from=&to=` (both or neither, `from ≤ to`, at most 366 days; a `to` after
  the last complete day stops there; else 400 `invalid_query`) and always answers three more fields: `campaign`
  (`externalId`, `channel`, `providerStatus`, `countries`, `firstSeenDay`, `lastSeenDay`, `startDay` = the first day with
  spend), `window` (`fromDay`, `throughDay`, `picked`: without `from`/`to` the 120-day look-back, from `startDay` when
  the campaign is younger) and `daily` (each day of the window, newest first: ledger ad spend, `ad_taps`,
  `ad_installs`). Each curve point also names `installFromDay` and `installThroughDay`, the first and the last install
  day it counted (`returnCurve` with a `window`; an age still counts only the days that reached it by `asOfDay`). The
  funnel and the country table stay the month's.
- `GET /returns/campaigns/:campaignId/keywords?from=&to=` (the detail's readers; default the last 30 complete days):
  the campaign's Apple Ads keywords from `business_ad_keyword_days` (§9.6 `keywordRows`), by spend: spend in the
  report's currency (`currencies`, not converted), impressions, taps, installs, cost per install, conversion
  (installs ÷ taps), the share of the window's keyword spend, the ad group and the countries; `firstDay`/`lastDay` of
  the campaign's keyword rows (null until a kit sends them). Revenue per keyword is not measured.
- `GET|POST /campaigns/:campaignId/chat` (owners and marketing deciders; agents 403 `business_finance_agent_forbidden`):
  the caller's Agent Chat conversation with the **campaign agent** about one ad campaign, an `issues` row with
  `conversation_topic = business_campaign:<id>` and `origin_kind = business_campaign_chat` beside the person's general
  chat with the same agent (the conversation identity index includes the topic since migration 0393). `GET` reads,
  `POST` opens it (`issue.conversation_opened`). `blocked`: `no_agent`, `chat_disabled` (instance flag
  `enableAgentChat` off), `agent_paused`, `agent_not_ready`. Messages use `POST /issues/:id/comments`. Each turn's task
  text starts with the campaign's context (`businessCampaignChatContextMarkdown`): its name, channel and id, the two
  reads above, that the agent may quote the figures it read to the person (never into cards, drafts, tasks, documents
  or its knowledge), and that lasting advice goes to `POST /api/agents/me/knowledge` with the campaign as subject.
- **Campaign agent** ("Kampanya sorumlusu", Finans › Ayarlar): `business_finance_settings.campaign_agent_id`
  (`PUT /settings { campaignAgentId }`, a same-company non-terminated agent, else 422 `agent_not_in_company`; null =
  the lead agent of the live room that decides `marketing`). `GET /settings` answers `campaignAgent` (the agent in
  effect, with `source` `setting` or `marketing_room_lead`). The agent in effect reads Finance as an authorized agent
  (§5.1 item 4).

### 6.5 Phase 3: month close, cash view, beyond 60 days

| Route | Who | Body / query | Response | Errors | Activity |
|---|---|---|---|---|---|
| `GET /month-closes/:month` | O | | `BusinessMonthClose` (below) | 400 `invalid_query` (path month) | — |
| `POST /month-closes/:month/close` | O | `{}` | `BusinessMonthClose` | 400 `invalid_query` (path month, before the role check), 400 `invalid_body` (any field); then in this order: 422 `month_not_past`, 409 `month_closed`, 409 `previous_month_open` (`details { month, previousMonth }`), 409 `month_not_ready` (`details { month, missing: { sources: string[], invoices: string[], storeReports: string[], inAppAds: boolean } }`), 422 `fx_rate_missing` (`details { currency, day }`) | `business_finance.month_closed` `{ month, adjustments: number }` |
| `POST /month-closes/:month/reopen` | O | `{ reason: string(1..500) }` | `BusinessMonthClose` | 400 `invalid_query` (path month), 400 `invalid_body`; 409 `next_month_closed` (`details { month, nextMonth }`); a month that is not closed answers 200 and changes nothing | `business_finance.month_reopened` `{ month, foldedAdjustments? }` |
| `POST /month-closes/:month/reminders/:recurringKey/dismiss` | O | `{}` | `BusinessMonthClose` | 400 `invalid_query` (path month) and 404 `not_found` (a malformed key), both before the role check; 400 `invalid_body`; 409 `month_closed`; 404 `not_found` (a key the month does not expect) | `business_finance.reminder_dismissed` `{ month, category }` |
| `POST /sources/:sourceId/resend` | O | moved to phase 1a on 2026-11-28 (Small Business Program re-pull, §13.3): body, errors and activity are in §6.2.5 | | | |
| `GET /cash?month=&scenario=approved\|proposal` | O | | `BusinessCashView` (below) | 400 `invalid_query` (also a month more than 12 months after the current one, `details { field: "month", max }`), 409 `cash_balance_missing` (while no balance was typed; with `details { reason: "balance_after_month", balanceDay }` for a month that ends before the balance's day) | — |
| `PUT /cash/balance` | O | `{ amountCents: Cents (signed); day: Day }` | `BusinessFinanceSettings` | 400 `invalid_body` (the strict body), 400 `cash_balance_day_out_of_range` for a day after today or more than 400 days back (`details { field: "day", min, max }`, finance time zone) | `business_finance.cash_balance_set` `{ day }` (none when the balance and its day did not change) |
| `GET /returns/long-term?month=&projectId=&areaId=` | O, MD, AA | | `BusinessLongTermView` (below) | 400 `invalid_query`, 403 `business_finance_forbidden`, 409 `business_finance_disabled` (non-owners while off) | — |

```ts
type BusinessMonthClose = {
  month: Month; state: "open" | "closed"; ready: boolean;
  checklist: {
    sources: Array<{ sourceId; name; daysWithData: number; daysInMonth: number; complete: boolean }>;
    invoices: Array<{ recurringKey; vendor; category; entered: boolean; dismissed: boolean; usdCents: Cents | null }>;
    storeReports: Array<{ sourceId; name; received: boolean; diffPercent: string | null }>;
    inAppAds: { final: boolean; estimatedCents: Cents; finalCents: Cents | null } };
  diff: Array<{ line: "subscription_net" | "in_app_ads" | "ad_spend" | "other_expense_total" | "profit";
                estimatedCents: Cents; finalCents: Cents | null; diffCents: Cents | null }>;   // final null until its source reported (I24)
  summary: Record<string, unknown> | null;   // as built: a BusinessMonthCloseSummary, which the screen checks part by part
  closedAt: string | null; closedByName: string | null; reopenedAt: string | null;
  closeBlocker: "month_not_past" | "previous_month_open" | "month_not_ready" | null;   // phase 3 build: what the close would refuse now
  reopenBlocker: "next_month_closed" | null };                                         // while the next month is closed
type BusinessMonthCloseSummary = {   // every part optional: a part without data is left out
  pnl?: { incomeCents; expenseCents; profitCents; previousProfitCents?: Cents | null };
  marketing?: { spentCents; areaCount?: number | null; areasOver?: number | null };
  verdicts?: Record<Verdict, number>; subscribers?: { start: number | null; end: number | null } };
type BusinessCashView = {
  month: Month; scenario: "approved" | "proposal"; openingBalance: { cents: Cents; day: Day };
  inflows: Array<{ label; cents; day: Day; certainty: "estimated" | "final";
                   kind: "subscription" | "in_app_ads"; sourceMonth: Month; projected: boolean }>;   // label = kind (a code)
  outflows: Array<{ group; cents; schedule: "daily" | "day_1_and_15" | "month_end" | "day_1"; basisMonth: Month | null }>;
  monthEndBalanceCents: Cents; otherScenarioMonthEndCents: Cents;
  weeks: Array<{ endDay: Day; balanceCents: Cents }>; lowPoint: { day: Day; balanceCents: Cents };
  payoutTable: Array<{ month: Month; subscriptionNetCents; inAppAdsCents; storePayoutDay: Day; inAppAdsPayoutDay: Day; certainty;
                       projected: boolean }>;
  asOfDay: Day; enteredBalance: { cents: Cents; day: Day };          // phase 3 build (required since round 15, decision 7)
  inflowTotalCents: Cents; outflowTotalCents: Cents; otherScenarioOutflowTotalCents: Cents; otherScenarioMarketingCents: Cents;
  projectionBasisMonth: Month };
type BusinessLongTermView = {
  month: Month; asOfDay: Day; basis: "net" | "gross";
  rows: Array<{ campaignId; name; projectId: Uuid | null; channel; areaId: Uuid | null; brandSearch: boolean;
                monthSpendCents: Cents; historyDays: number | null;
                points: Array<{ ageDays: 60 | 120 | 180 | 270 | 365; ratio: string | null; measured: boolean;
                                multiplier: "campaign" | "product" | null }>;
                verdict60: Verdict; expected12: { ratio: string; verdict: Verdict; multiplier: "campaign" | "product" } | null;
                reasonNoForecast: null | "history_too_short" | "no_ratio60" | "no_multiplier" }>;
  rules: { minHistoryDays: 180; verdictDays: number; profitableMin: string; borderlineMin: string };
  products: Array<{ projectId: Uuid; name: string | null }>;
  reads: Array<{ sourceId: Uuid; projectId: Uuid | null; state: "ok" | "unverified" | "failed";   // round 15, decision 2
                 code: SourceErrorCode | null; failedAt: string | null; readAt: string | null }> };
```

The shapes above are as built (round 14); the fields round 14 added were optional in the shared types while every
server answer carried them, and decision 7 of round 15 makes them required.

Phase 3 rules:

- **Close** is allowed for a month before the current one whose previous month is closed (or precedes the module's
  first data). It needs: every connected source complete for the month, every recurring invoice entered or
  dismissed, a store report from every `app_store_payouts` source, and the month's in-app ad income marked final
  (since 2026-12-01 the in-app rows a person typed: an AdMob source's rows stay estimated until the close turns them
  final, H7).
  It writes one `close_adjustment` row per line where the final figure differs from the estimate (same category,
  `dedupe_key = close:<month>:<category>:<projectId|->:<areaId|->`, dated the month's last day, `certainty = final`,
  `adjusts_month = month`), sets `certainty = final` on every row of the month, stores `checklist`, `diff` and
  `summary`, and locks the month: entries, voids and ingest updates for its days are refused or redirected (a
  re-sent value that changed becomes a `prior_period_adjustment` row in the first open month, §6.6.6).
- **Reopen** is allowed when the next month is not closed. Close adjustments stay and are recomputed (revision
  update) by the next close.
- **Cash** (`cash.ts`): opening balance = the owner's typed balance; inflows in month M = the payouts dated in M:
  a month X's subscription income (final when closed, else estimated) is paid on `lastDay(X) + storePayoutLagDays`
  (34), and its in-app ad income on day `inAppAdsPayoutDay` (21) of X + `inAppAdsPayoutMonthsLater` (1 since the owner's
  AdMob decision of 2026-12-01, §8.10.6; it was 2), clamped to that month's last day, so with the defaults M's store
  payout comes from M−2 and its in-app ad payout from M−1 (31 October + 34 = 4 December; November's in-app income on
  21 December; with the earlier default of 2 both came from M−2); AdMob's `in_app_ads` rows count as in-app ad income
  like typed ones; outflows = the scenario's effective marketing plans spread evenly per day, servers of M−1 split on the
  1st and the 15th, AI cost of M−1 on the last day, tools and subscriptions of M−1 spread per day, salaries and fixed
  costs of M−1 on the 1st when their switches are on; weekly balances at the end of days 7, 14, 21 and the last day;
  the low point is the lowest daily closing balance. (As built in round 14; the first design paid M−1's income on
  `lastDay(M−1) + 34`, a date that always falls in the month after M.)
- **Beyond 60 days** (`long-term.ts`): measured ratios at 120, 180, 270 and 365 days come from cohorts that reached
  those ages; a forecast multiplies the campaign's current 60-day ratio by its own historical multiplier
  `m(A) = Σ rev(A) ÷ Σ rev(60)` over its cohorts aged at least A, falling back to the product's multiplier (scope
  `all` cohorts) when the campaign has none; no forecast for a campaign whose oldest cohort is younger than 180
  days ("En az 6 aylık geçmişi olmayan kampanyada tahmin yapılmaz"). The expected 12-month verdict applies §4.5's
  thresholds to the 12-month forecast `r60 × m(365)`, shown with a dashed pill; it never replaces the 60-day verdict.

As built in phase 3 (round 14, 2026-11-29; round 15 for decisions 3 to 7):

- **The month lock** (`month-locks.ts`). `paperclip:business-finance:months:<companyId>`, a transaction-scoped advisory
  lock: the close, the reopen and a dismissal take it exclusive; every writer that books by a day's month takes it
  shared before it reads the closed months and holds it to commit: the batch writer, `POST /entries` and the void,
  `PUT /fx-rates`, the attach of earlier ad spend (§6.3.1) and, since round 15 (decision 3), `PATCH /campaigns`'s row
  move. So a month never closes between a writer's "is this month closed?" and its write. One order for every writer:
  the company's area lock and the batch writer's source locks first, then the month lock, then the exchange-rate
  locks, then row locks; the close takes nothing before it and never inserts a row that references a source, so a
  batch that holds its source row while it waits here never blocks the close.
- **Sources check.** A connected automatic source owes the days of the month from its first data day (for a server
  pull, the first day of the history the owner asked for when that is earlier) to the month's last day; a source that
  owes no day of the month is not listed. An owed day is missing when it is after the last data day, an outage day not
  read again yet, a history day the backfill has not reached, or a day the source is reading again ("Şu günden yeniden
  çek"). `daysInMonth` counts the owed days, so "{daysWithData}/{daysInMonth} gün" is full exactly when the source is
  complete. Since 2026-12-01 AdMob and DigitalOcean sources are checked like the others (they carry money). The close
  does not wait for a DigitalOcean invoice: a month closed on the preview's estimate takes the invoice's difference as a
  prior-period adjustment in the first open month (§6.6.6, §13.3).
- **Invoices check.** Every recurring invoice whose latest manual entry before the month (within 400 days) is marked
  recurring (§4.1.3), plus the invoices first marked recurring in the month; replacements of source rows are left out.
  `entered` when the month has an entry of it, `dismissed` after "Girildi say". Since 2026-12-01 the `servers:` keys that
  DigitalOcean sources replace for the month (sources that cover the month's 1st, §8.11.5) join the dismissed keys, so
  such an invoice is listed `dismissed: true` and never blocks (`loadBusinessCoveredRecurringKeys`); every other
  recurring invoice is asked as before.
- **Store report check.** Each `app_store_payouts` source owes a report every month it closes (no owed-months rule; such
  a source cannot be created yet, `BUSINESS_CREATABLE_SOURCE_SERVICES`, so today the check always passes and the
  subscription line's final equals its estimate). A report's lines are read in the ledger's sign convention (a
  positive deduction line counts as negative), converted at the rate of the month's last day, and `diffPercent` has one
  decimal.
- **In-app ad check** reads stored certainty: the month has no non-final `in_app_ads` row (a month with none counts as
  final). Since 2026-12-01 only rows a person typed count (`writer_kind = 'user'`: manual entries, replacements and a
  person's prior-period corrections; a FILTER count in the month's one ledger read, `manual` and `replacement` entry
  kinds before the review fixes): an AdMob source's rows stay estimated until the close turns them final with every
  other row, so they never hold the close up, and the line's final figure includes them as they stand.
- **Estimated against final.** "Tahmini" is the month as it showed before evidence came in (its rows, each final
  replacement counted as the estimated row it replaced: the draft's in-app 1.130 → 1.162); "Kesin" is the month with
  the close adjustments the store reports give. A line's final stays null until its evidence is in: subscription income
  after every source is complete and every report came, in-app ads once every row of it is final (since 2026-12-01
  every row a person typed, above), ad spend once the
  sources are complete, other expenses once the invoices are entered or dismissed, and profit when all four are in.
- **Close adjustments** come only from store reports (the only final evidence that exists): one `close_adjustment` row
  per line and product/area where a report differs, in USD, with no source (writer `system`), dated the month's last day,
  `final`, key `close:<month>:<category>:<projectId|->:<areaId|->`. A second close of a reopened month recomputes them
  with a revision; a line without evidence any more goes to 0; a voided one is left. The close then turns every
  non-voided estimated row of the month `final` (H7) and stores the checklist, the diff and the summary (§2.3.13).
- **Order of the close's refusals:** `month_not_past` (only a month before the current one of the finance time zone),
  `month_closed`, `previous_month_open` (the month before is open and holds rows: closes run oldest first; a month
  "precedes the first data" when no non-voided row lies on or before the previous month's last day),
  `month_not_ready` (with the ids and keys of what is missing), `fx_rate_missing` (a store report in a currency without a
  rate on or before the month's last day). `closeBlocker` on `GET` names the first of `month_not_past`,
  `previous_month_open` and `month_not_ready` that would refuse now (null when the close would pass or the month is
  closed), and `reopenBlocker` is `next_month_closed` while the next month is closed, so the screen reads neither the
  next month nor the error to say why.
- **Reopen** (only while the next month is open; a month that is not closed answers 200 unchanged): the prior-period
  adjustments that sources and rate changes wrote for the month's rows (writers device, pull and system) are folded back
  into those rows (amount, the rate of the row's day as of today, revision and history) and voided with the fixed reason
  "Ay yeniden açıldı; düzeltme asıl kayda işlendi", so the month reads as if it had stayed open and a later re-send never
  counts a correction twice; an owner's own adjustment entries stay. The rows the close made final read estimated again
  (§1.3 H7). A key whose source changed currency in between (the owner reset its locks) is not folded.
- **`GET` of a closed month** answers what its close stored (checklist, diff, summary) with `closedAt` and
  `closedByName`; `reopenedAt` stays as history. Any other month is computed now in one read-only snapshot.
- **Dismiss** ("Girildi say") marks one recurring invoice of the month handled; a second dismissal changes nothing; the
  recurring key in the path is `<category>:<vendor slug>` (URL-encoded by the screen).

Cash (`cash.ts`, rules in the shared `calc-cash.ts`):

- **Settings** come from `cash_settings` with the defaults 34 days, 1 month (2 before the owner's AdMob decision of
  2026-12-01, §8.10.6; a stored value is kept) and day 21 (§2.3.1); a stored value the
  settings schema would refuse counts as missing.
- **Months that have not ended.** A month's inflows are the payouts dated in it; the income of a month that has not
  ended (the current month or later) is the last complete month's, marked `projected` and always estimated ("Henüz
  oluşuyor" on the screen). Costs repeat `min(M−1, last complete month)` (`basisMonth`); `other_expense` and
  `other_income` are not projected (one-offs).
- **Proposal scenario.** Each live area's latest pending budget up to M counts as approved (a request before a draft),
  replaces an approved budget of the same or an earlier month and carries over like one; only pending budgets of months
  from the current month on count, archived areas and campaign budgets (not monthly) are left out. `GET /cash` settles
  ended cards first (§10.6), so a card that ended counts as it settled, and writes no activity row.
- **The balance** is the balance at the start of its day (18.400 $ on 1 December covers every December flow). The month
  that holds that day opens on it and counts its inflows, outflows and totals from that day, so month end = opening +
  inflows − outflows; a later month opens with the projected balance on day 1. Weeks that end before the opening day
  are left out; the earliest day wins a low-point tie. A balance may be up to 400 days old and is walked forward with
  the model's flows, not real bank movements; the view carries `enteredBalance` so the screen shows its day.
- **Refusals:** 400 `invalid_query` for a bad query or a month more than 12 months after the current one; 409
  `cash_balance_missing` while no balance was typed, and with `details.reason: "balance_after_month"` for a month that
  ends before the balance's day.
- **`PUT /cash/balance`** takes a signed amount (a minus is an overdrawn account) and a day from 400 days back to today
  in the finance time zone (`businessCashBalanceRange`; else 400 `cash_balance_day_out_of_range`, and a body outside
  the strict schema 400 `invalid_body`, decision 6 of round 15), creates the settings row when missing, writes
  `business_finance.cash_balance_set { day }` (entity `business_finance_settings` / company id, never the amount) and
  nothing when the balance and its day did not change, and answers the settings view.
- **Both scenarios** and the payout table come from one computation (`computeBusinessCashView`), so the view carries
  the other scenario's month end, marketing and total out.

Beyond 60 days (`long-term.ts`, rules in the shared `calc-long-term.ts`):

- **Rows** are the ad campaigns with ad spend on the month's complete days, by the month's spend, then name (Turkish
  order), then id; the query takes Getiri's `projectId` and `areaId` too (a bad or repeated value 400
  `invalid_query`). No activity row and no settle (Getiri also lists campaigns with an open stop card; this page does
  not).
- **Points.** The 60-day point is Getiri's 60-day ratio (its 120-day look-back). Points at 120, 180, 270 and 365 days
  are measured over the campaign's own cohorts that reached the age (`returnCurve` over its whole spend history),
  else the forecast `r60 × m(A)` (`measured: false`, `multiplier` says whose), else null.
- **Multipliers.** A campaign's `m(A)` = Σ rev(A) ÷ Σ rev(60) over its install days with spend aged at least A that hold
  both rows; the product's multiplier (the scope `all` rows of its Adapty sources, every install day, keyed by source)
  is used when the campaign has none or its 60-day revenue sums to 0. No minimum sample: one cohort day can set a
  campaign's own multiplier.
- **Forecasts** need `historyDays` (asOfDay − the first day with spend) ≥ 180, so day 180 itself qualifies.
  `expected12` = `r60 × m(365)` with the campaign's own multiplier first, always an estimate, even when the 365-day
  point is measured; its verdict uses §4.5's inclusive thresholds with the campaign's own rule (the area target as the
  profitable minimum) and is never "Erken". Reasons in order: `history_too_short`, `no_ratio60`, `no_multiplier`. No
  annual-renewal model: `m(365)` holds only the renewals that fell within 365 days. Every ratio is rounded once, from
  exact sums.
- **`reads`** (decision 2 of round 15, `long-term-reads.ts`): one entry per Adapty source of the company that was ever
  connected and is not archived (only the asked product's with `?projectId=`): `failed` ("okunamadı") while its latest
  long-term read failure is not older than its latest successful long-term read (`code` the source error code),
  `ok` once a long-term read has succeeded, else `unverified` ("doğrulanmadı"). A successful read is known by its rows
  (only the long-term reads write cohort ages beyond 60 days, and the batch writer stamps `measured_at` on every row a
  read carries); a failure by the source's latest `business_finance.long_term_read_failed` activity row (§8.8.2, §12.1).
  Apart from that activity row a failure shows only here (the source's card on Kaynaklar stays as it was): it never
  changes the source's status, failure count or next pull.

### 6.6 The internal batch writer

`ingestBusinessBatch(tx, publications, { companyId, source, writer, batch, now?, replaces? }) → BusinessIngestResult` in
`server/src/services/business-finance/ingest.ts` is the only code that writes source rows (`replaces` since phase 2,
§6.6.4). The device route and
the Adapty pull both call it (plan §9.3: "Paperclip'in kendi çekimi aynı yazma yolunu içeriden kullanır"). The plan's
owner-callable `POST /ingest` is not built: owners write through `POST /entries`, and batches come only from devices
(`POST /device/ingest`) and the pull. `now` is the caller's application clock. Refusals are `HttpError`s whose
`details.code` is a §6.1 code; `businessIngestErrorCode(error)` reads it, and `lockBusinessSourceForIngest(tx, sourceId)`
takes the per-source lock of §6.6.6 for callers that lock the source themselves (the pull's outcome write). The
validation and plan of §6.6.3–§6.6.5 and §6.6.9 (`planBatch`, `validateWindow`, `InvalidRows`, `ingestError`) are in
`ingest-plan.ts`, which reads no database (split out of `ingest.ts` on 2026-11-29, which had reached 998 lines).

#### 6.6.1 Batch shape

```ts
interface NormalizedBusinessBatch {
  batchKey: string;                       // device: the kit's UUID for this request; pull: `pull:<sourceId>:<from>:<to>:<attemptIso>`
  window: { from: Day; to: Day };         // whole days; the batch is authoritative for this window (6.6.4)
  currency: string;                       // ISO 4217 of every ledger amount in the batch (Adapty: "USD")
  providerTimeZone: string | null;        // Apple account time zone; null for Adapty (requested in the finance zone)
  ledger: Array<{ day: Day; category: BusinessLedgerCategory; amountCents: Cents;
                  subscriptionKind?: "new" | "renewal"; acquisition?: "ad" | "organic" | "unknown";
                  country?: string; campaignExternalId?: string }>;
  measures: Array<{ day: Day; metric: MeasureMetric; value: string;  // whole number for counts, cents for usd_cents
                    campaignExternalId?: string; country?: string; acquisition?: "ad" | "organic" | "unknown" }>;
  campaigns: Array<{ externalId: string; name: string; providerStatus?: string }>;
  cohorts: Array<{ scope: "campaign" | "organic" | "all"; campaignKey?: string; installDay: Day; ageDays: number;
                   grossCents: Cents; proceedsCents: Cents; netCents: Cents; paidSubscribers?: number; installs?: number }>;
  cohortWindow?: { from: Day; to: Day };  // install days covered by `cohorts` (upsert only, never zeroed)
  storeReport?: { month: Month; lines: Array<{ category: "customers_paid" | "store_tax" | "refunds" | "store_commission"; amountCents: Cents; country?: string }> };   // phase 3
}
type Writer = { kind: "device"; keyId: Uuid; keyFingerprint: string } | { kind: "pull"; leaseToken: Uuid };
interface BusinessIngestResult {
  batchKey: string; window: { from: Day; to: Day };
  ledger: { inserted: number; updated: number; unchanged: number; zeroed: number; skippedVoided: number; adjusted: number };
  measures: { inserted: number; updated: number; unchanged: number; zeroed: number };
  campaigns: { inserted: number; updated: number };
  cohorts: { inserted: number; updated: number; unchanged: number };
}
```

Since phase 3 (round 14) `ledger.adjusted` counts the keys of a closed month that got a prior-period adjustment (§6.6.6
step 6), so the `source_pulled` and `device_ingested` counts can carry a non-zero `adjusted` (§12.1).

#### 6.6.2 Who writes

- The source comes from the caller (the device key row, or the pull's leased source row), never from the body.
  A device body that names a `sourceId` different from its key's source is refused (403 `source_scope`).
- The source must be accepting: not archived, the module enabled, a service that writes batches, for devices
  `mode = device_push` with an active key of this source, and for the pull `mode = server_pull` with the lease token
  still held (409 `source_not_accepting` / `business_finance_disabled`; a pull that lost its lease is dropped).

#### 6.6.3 Allowed row kinds per source

`BUSINESS_SOURCE_PROVIDES[source.service]` decides what a batch may contain (§2.4.4). Apple Ads may write only
`ad_spend` ledger rows, `ad_impressions` / `ad_taps` / `ad_installs` / `ad_tap_installs` measures and campaigns: a
leaked device key can never fake income. Adapty may write the four subscription categories, its measures and cohorts.
AppsFlyer (§8.9.5) may write attribution rows only (`batch.attribution`, `provision.attribution`): never a ledger row, and
no other service may write attribution rows. Since 2026-12-01 AdMob may write only `in_app_ads` ledger rows and
DigitalOcean only `servers` ledger rows, no measure, campaign or cohort (§8.10.4, §8.11.4).
A row outside the list refuses the whole batch (device: 403 `source_scope`; pull: a provider bug, the source shows
Hata). Decided in the build, 2026-11-28: every ledger row of a source that writes campaigns (an ad channel) must
carry `campaignExternalId` (else 422 `ingest_rows_invalid`).

#### 6.6.4 Window rules and the 7-day re-send

- `from <= to`, at most 31 days; `to <= (UTC today + 1 day)`; `from >= today − 400 days`. Every row's day (for
  cohorts, `installDay` within `cohortWindow`) must lie in the window, else 422 `ingest_rows_invalid` with the
  first 20 offending indexes.
- **The batch is authoritative for its window.** Every existing ledger or measure row of this source whose day is
  in the window and whose dedupe key is absent from the batch is updated to zero (`revision + 1`, a history entry),
  never deleted. A provider that drops a corrected-to-zero row is therefore reflected exactly, and a re-sent window
  fully replaces the earlier values. Cohorts are only upserted.
- Each run re-sends the last 7 days (`BUSINESS_RESEND_DAYS`): the pull re-reads `[asOfDay − 6, asOfDay]`; the
  device kit sends `[its yesterday − 6, its yesterday]` in the time zone of the report days (UTC, §3.4), plus older days
  after an outage or a re-read request, from `resumeFromDay` in `GET /device/status`, in chunks of at most 31 days,
  oldest first (§9.8).

**What a batch replaces** (phase 2, round 10; `BusinessIngestReplaces`, `BUSINESS_SCOPED_MEASURE_METRICS` and
`resolveIngestReplaces` in `ingest-plan.ts`; `planBatch` and `ingestBusinessBatch` take the optional `replaces`). A
batch now zeroes only what it replaces: `replaces: { ledger: boolean; measures: BusinessMeasureMetric[] }`. Without it, a
batch replaces the ledger and every metric except the scoped ones, `installs`, `trials_started_by_install`,
`new_paid_by_install`, `screen_revenue_net` and `screen_revenue_gross`, which only a batch that names them replaces. A
batch that carries a row outside what it replaces is refused with 422 `ingest_rows_invalid`, reason `not_replaced`.
The pull's cohort batches replace nothing (`BUSINESS_RETURNS_COHORT_REPLACES`), each run of consecutive funnel days
replaces only the funnel's three metrics (`BUSINESS_RETURNS_FUNNEL_REPLACES`: `trials_started_by_install`,
`new_paid_by_install`, `installs`) and a screen revenue batch only `screen_revenue_net` and `screen_revenue_gross` of the
screens it read (`businessReturnsScreenReplaces`: round 11 adds the optional `campaignKeys` to `replaces`, so a batch
scoped to some campaigns zeroes only their rows and another screen's rows of the same days stay; §8.8.2). Without
this a funnel or cohort batch would zero the phase-1a window's ledger and measures of the same days, and the reverse.
The device and the phase-1a window pass no `replaces`.

Since 2026-12-01 a pull window may name what it replaces too (`BusinessPulledBatch.replaces` in `pull-schedule.ts`,
forwarded by `pull-service.ts` to `ingestBusinessBatch`): a DigitalOcean month with neither an invoice nor a readable
preview answers no row and `replaces: { ledger: false, measures: [] }`, so the month's existing row (its estimate) is
neither rewritten nor zeroed (§8.11.4). Every other window of AdMob and DigitalOcean passes none, so the ledger of its
days is replaced as before (an AdMob day the report no longer carries goes to zero on a re-read).

#### 6.6.5 Server-built dedupe keys

The client never supplies a key; every key starts with the source id, so one source can never overwrite another
source's rows.

| Row | Key |
|---|---|
| Adapty ledger | `src:<sourceId>:l:<day>:<category>:<kind\|->:<acquisition\|->:<country\|->` |
| Apple Ads ledger (any ad channel) | `src:<sourceId>:l:<day>:<category>:<campaignExternalId>:<country\|->` (built with `<category>`, decided in the build, 2026-11-28; Apple may write only `ad_spend`, so its keys are unchanged) |
| Measure | `src:<sourceId>:m:<day>:<metric>:<campaignExternalId\|->:<country\|->:<acquisition\|->` |
| AdMob and DigitalOcean ledger (2026-12-01, §8.10.4, §8.11.4) | the Adapty form without kind, acquisition or country: `src:<sourceId>:l:<day>:in_app_ads:-:-:-` (an AdMob Los Angeles day) and `src:<sourceId>:l:<YYYY-MM-01>:servers:-:-:-` (a DigitalOcean UTC month, dated its 1st) |
| Attribution (AppsFlyer, §8.9.5) | `src:<sourceId>:a:<day>:<sha256 of agency, media source and campaign, 32 hex>` |
| Cohort | `src:<sourceId>:c:<scope>:<campaignKey\|->:<installDay>:<ageDays>` |
| Manual and replacement | `manual:<random uuid>` |
| Close adjustment | `close:<month>:<category>:<projectId\|->:<areaId\|->` |
| Prior-period adjustment | `ppa:<original dedupe key>:r<revision>` |

`campaignExternalId` must match `^[A-Za-z0-9._:-]{1,64}$` and `country` `^[A-Z]{2}$`; `-` stands for "none".

Phase 2 rows of an Adapty source use the same forms: a cohort row
`src:<sourceId>:c:campaign:<attribution key>:<installDay>:<age>`, a funnel row
`src:<sourceId>:m:<installDay>:<metric>:<attribution key>:-:-` (the app's `installs` row has `-` for the campaign) and a
screen revenue row `src:<sourceId>:m:<day>:screen_revenue_net|screen_revenue_gross:<screen id>:-:-` (round 11). The key holds the value Adapty read, not the campaign id, so a row keeps its key when it is linked or
unlinked later (§6.6.6).

#### 6.6.6 Update-in-place semantics

For each incoming row, inside one transaction with `pg_advisory_xact_lock(hashtextextended('paperclip:business-finance:source:<sourceId>', 0))`
(the repository's advisory-lock idiom; `withAccountingTransaction` is not used):

1. Build the key and resolve links: `project_id` = the campaign's product, else the source's; `business_campaign_id`
   from the upserted campaign; `area_id` (ledger `ad_spend` only) = the campaign's mapped area (while it is live, since
   round 11), else the single non-archived area with the source's channel and product, else null ("Alana bağlı
   değil"); FX from §3.5.
2. **New key** → insert (`entry_kind = 'source'`, `certainty = 'estimated'`, `writer_kind`, `source_key_id`,
   `batch_key`). Counted `inserted`.
3. **Same key, same amount and currency** → nothing. Counted `unchanged`.
4. **Same key, voided row** → nothing; the owner's void wins. Counted `skippedVoided`.
5. **Same key, changed value, open month** → update in place: new `amount_cents`, `usd_cents`, FX fields,
   `revision + 1`, the previous value appended to `revision_history` (at most 20 entries), `batch_key`,
   `updated_at`. Counted `updated` (the Kayıtlar "İlk gelen değer → Düzeltilmiş değer" timeline reads the history).
6. **Same key, changed value, closed month** (phase 3) → the row stays; a `prior_period_adjustment` row with the
   difference is written on the first day of the first open month (`adjusts_month` = the closed month). Counted
   `adjusted`.
7. Campaigns: upsert by `(company, source, externalId)`; update `name`, `provider_status`, `countries`,
   `first_seen_day`, `last_seen_day`.
8. Cohorts: upsert by key; `measured_at = now`.
9. Store report (phase 3): stored in `business_month_closes.store_reports[sourceId]` for its month.

Decided in the build, 2026-11-28:

- Lock order: the advisory lock first, then `FOR UPDATE` on the source row, which the writer re-reads itself; the
  pull's outcome write takes the same order. A device batch then moves its setup to `connected` before it updates the
  key's `last_used_at` (round 6, decision 5), so the device channel's order source → setup → key holds here too (§9.7).
- Step 6 is not built in phase 1a (no month is closed before phase 3), so `adjusted` stays 0. Step 9 is minimal: the
  report is merged into the month row per source.

As built in phase 3 (round 14, `ingest.ts` with the helpers of `month-adjustments.ts` and `month-locks.ts`; round 15
for step 9):

- **Step 6.** A closed month's row is never changed. A re-sent changed value, a key the window drops (zeroing) and a
  new key in a closed month each become a `prior_period_adjustment` row: dated the first day of the first open month,
  with the corrected row's currency and links, priced with its booking day's rate (§3.5), `estimated`,
  `adjusts_month` = the closed month, key `ppa:<key>:r<n>` (the revision numbers the original row's values: the
  original's own revision, then each adjustment, ingest and exchange-rate alike, takes the next one). A new key is held
  by a zero placeholder row in the closed month (marked `final`) plus the adjustment. "Booked" is the row's amount plus
  the live device and pull adjustments of its key, so the same value sent again adds nothing; there is one delta per
  currency (a currency reset gives two). The key's `adjusted` count goes up once per batch. An owner's void of an
  adjustment does not stick against a re-send of the same value: to reject a late provider correction for good, the
  owner reopens the month and voids the original row. Measures, campaigns and cohorts keep the open-month rules (a
  measure is not money and a cohort row is upserted). Lock order: the source lock, then the month lock (shared), then
  the rate lock.
- **Step 9** (decision 4 of round 15, `month-store-reports.ts`, `bookBusinessClosedStoreReport`). A store report is
  stored in `business_month_closes.store_reports[sourceId]` for its month as before; a report for an open month waits
  for the close, which turns it into close adjustments (§6.5). When that month is closed, its difference is booked like
  a changed row's, inside the batch writer's transaction (source lock, then the month lock shared): per line of the
  report's product (the close line's key `close:<month>:<category>:<project|->:-`), the report's figure in USD at the
  rate of the month's last day (as the close converts it) less what is booked for the line (the month's own rows of that
  category and product without an area, the line's close adjustment and what earlier late reports booked for it). Each
  difference is a `prior_period_adjustment` in USD, dated the first day of the first open month, `adjusts_month` = the
  month, key `ppa:<line key>:r<n>` (`BUSINESS_STORE_REPORT_ADJUSTMENT_PREFIX` `ppa:close:`), `estimated`, written by the
  batch's writer with its source and key, and counted `adjusted`. A line the report no longer names goes back to the
  month's rows; a line without a close adjustment gets a zero one in the closed month (final), so a reopen folds the late
  adjustments into it and a new close recomputes it. The close of the month such an adjustment is booked in leaves it
  out of its comparison with that month's own report (it corrects another month). A report currency without a rate on
  or before the month's last day refuses the batch with 422 `fx_rate_missing`, as the close does.
- A campaign that appears only in rows is created with `name` = its external id. A named campaign with no rows in the
  batch gets first and last seen = the window's last day, because those columns are required.
- Unchanged cohorts are not rewritten: `measured_at` changes only on insert or update. Changed in round 13 (decision D
  of the phase-2 review): a returns row a batch carries unchanged still records the read, so a day read again after an
  owner's re-pull or a screen's new filter counts as read for good, restart or not. An unchanged cohort row gets
  `measured_at = now`, and an unchanged funnel or screen measure (`installs`, `trials_started_by_install`,
  `new_paid_by_install`, `screen_revenue_net`, `screen_revenue_gross`) gets `updated_at = now`, in batched updates of
  at most 1,000 rows; nothing else moves (no revision, history or `batch_key` change), and the row still counts
  `unchanged`.

Note on step 1's area (decision B of the phase-1b review, 2026-11-29;
`server/src/services/business-finance/ledger-default-area.ts`): the batch writer still resolves `area_id` only when it
first inserts a row; steps 3 and 5 never set it. A row written while no area matched (Finance switched on before the
template, a product's source connected before its area) stays without an area until an area of its channel and product
is created or moved onto that pair, which attaches it in the same transaction (`attachUnassignedAdSpend`, §6.3.1). The
row rule both sides share: this company's non-voided `ad_spend` rows without an area, written by a source of the
channel's service (a null product is a pair of its own, as here), whose ad campaign has no area of its own, in a month
that is not closed. Lock order: the company's area lock, then this advisory lock of every source of the channel's
service in id order; the batch writer takes a source lock and never the area lock, so a batch that is writing such rows
finishes first and its rows are attached, and a later batch finds the new area. Meanwhile Bütçe counts such a row in the
live area that alone holds its pair (`loadDefaultAreaSpend`, §4.3, §6.3.5).

**Campaign links of Adapty rows** (phase 2; `server/src/services/business-finance/campaign-links.ts` since round 11,
with the per-source lock moved to `source-lock.ts`, which `ingest.ts` re-exports, to avoid an import cycle). An Adapty
source writes no campaigns: its cohort and funnel rows name an ad campaign by Adapty's attribution value, which
`resolveAttributedCampaigns` matches against `coalesce(attribution_key, external_id)` of the company's `ad_campaign`
rows, creating nothing; a value no campaign or two campaigns hold links none (the row is kept without a campaign). A
screen revenue row belongs to its source's own `adapty_screen` row with the same external id (`resolveSourceScreens`),
never to an ad campaign. Rows written while no campaign matched keep a null `business_campaign_id`, and two paths link
them:

- **On the next re-read** (round 10): a re-read row whose value now resolves gains the campaign, counted `updated` with
  `revision + 1` (measures and cohorts alike), even when its value is unchanged. The pull re-reads cohorts until day
  61 and the funnel for 30 days, so older rows are linked only by the next path.
- **When the holder of a value changes** (decision 3 of round 11, `reconcileBusinessAttributionKeys`): when the batch
  writer creates an ad campaign (step 7; its external id is the value) and when `PATCH /campaigns/:id` maps a campaign
  or changes its attribution key (its old and its new value), the same transaction takes the batch writer's lock of
  every Adapty source of the company in id order and sets every cohort and funnel row (`trials_started_by_install`,
  `new_paid_by_install`) that carries one of those values to the value's current holder: a campaign, or none. So rows
  written before their campaign existed join it, and after a key change the rows of the old value leave the campaign
  for every install day (they stay, unlinked, for a campaign that takes that value later), so no install day counts
  twice in a campaign's curve, funnel or paid subscribers; the next pull reads the campaign's days again under the new
  value. Rows are updated in place (`revision + 1`), never deleted; a measure's product follows its campaign, else its
  source. `business-finance-campaign-links.test.ts` proves it (no day counts twice after a key change).

Device rows (Apple) carry their campaign's external id and are linked when written; neither path touches them. Since
round 11 a campaign's mapped area counts only while that area is live: a mapping to an archived area takes no new rows,
which fall back to the channel and product's default area, as `GET /campaigns` resolves them.

#### 6.6.7 Currency and time-zone locks

The first accepted batch sets `provider_currency` and `provider_time_zone` on the source. A later batch with
another value is refused (device: 409 `currency_changed` / `timezone_changed`; pull: the source shows Hata with
that code). `PATCH /sources/:id { resetProviderLocks: true }` (owner) clears both.

#### 6.6.8 Source bookkeeping and audit

In the same transaction: `last_success_at = now`, `last_data_day = max(last_data_day, window.to)`, a device batch's
move of the re-read cursor `resend_from` (below), the setup moved to `connected` on a device source's first batch, then
the key's `last_used_at` (setup before key since round 6, the lock order of §9.7). One activity row per batch:
`business_finance.source_pulled` (actor `system`, `business-finance-pull`) or `business_finance.device_ingested` (actor
`system`, `business-finance-device`), details `{ sourceId, batchKey, window, counts, keyFingerprint? }`. Publications
go out after commit (`logActivity(tx, input, publications)`, then `publishActivity`). The first accepted batch also
sets the provider locks (§6.6.7). Decided in the build, 2026-11-28: an accepted device batch clears an earlier refusal
(`error` becomes `connected`, code and message cleared); since round 5 (D3) it also clears a `read_failed` warning on a
connected source (`status_code` and `last_error`), because the device read its provider again (the setup's last check,
which the setup screen shows, changes only with the next check); the pull writes its own status (§8.3). Phase 2: a
cohort batch's `window` is the newest install day it carries (bookkeeping only) and its activity row adds
`cohortWindow` (days only, H11); the returns batches write the same `business_finance.source_pulled` rows.

**Re-read cursor** (`resend_from`, decided in the build, 2026-11-28; the 88-day clamp and the chunk order 2026-11-29):
a device batch whose window covers the cursor (`from ≤ resend_from ≤ to`) moves it to `to + 1` while `to` is before
the device's yesterday, and clears it once `to` reaches that day (`nextDeviceResendFrom` in `ingest.ts`). The device's
yesterday is taken in the time zone of the report days: the locked `provider_time_zone`, else the batch's own, else UTC.
A cursor older than that yesterday − 87 counts as yesterday − 87: Apple keeps 88 days of reports, so the older days can
never come (the status route clamps `resumeFromDay` the same way, §9.8, and `POST /device/ingest` stores the clamp
before the batch). A window before or after the cursor (the regular 7-day push) leaves it, so the cursor never passes a
day that was not sent again, in whatever order the kit sends its chunks: after a failed later chunk the device resumes
from the cursor (`resumeFromDay`, §9.8), and with chunks sent newest first it sends some days again on its next runs
but loses none. A pull's batches never touch `resend_from`: the pull's outcome write keeps that cursor (§8.4).

**Owed days** (round 5, D1): before the cover rule above, a device batch opens the cursor at the first day the device
still owes when its window starts after it (`deviceOwedDayBefore` in `ingest.ts`): the owed day is
`last_data_day + 1`, or the floor (yesterday − 87) before any data, never before the floor and never after yesterday,
in the report days' zone. The cursor becomes the earlier of `resend_from` and that day, and the batch's transaction logs
`business_finance.resend_requested { sourceId, from, to }` as system `business-finance-device` (nothing on a refused
batch), so the card's re-send progress starts there; `to` (round 6) is the day before the batch's window, the last
skipped day, so the card's coverage leaves the days not sent yet out (§7.2). So a first 7-day batch of a source with
no data leaves `resumeFromDay` at the floor (2026-09-01 in the tests) instead of the day after the batch, and a
newest-first run whose older chunk was refused no longer skips that chunk's days. The kit needs no change; a pull batch
never opens the cursor. The floor, the report zone and the device's yesterday come from `device-history.ts` (round 5,
D4), the one copy that `ingest.ts` and `device-channel.ts` share.

#### 6.6.9 Limits

`BUSINESS_INGEST_LIMITS`: window 31 days, 400 days back, 5,000 ledger rows, 20,000 measures, 5,000 campaigns (500
until round 6), 20,000 cohorts, 2,000 store-report lines per batch; device bodies at most 2 MB (checked from
`Content-Length` and `req.rawBody.length`, 413 `device_body_too_large`; the global JSON parser allows 10 MB).

Device batches (round 5, review finding #3): the kit splits a chunk only by days and at 1.5 MB, never by row count,
so the row limit must never bind before the body limit. `deviceRows` is 28,000: the smallest valid row is 71 bytes
plus a comma, so a 2 MB body holds at most 27,775 rows, and any body the 2 MB limit lets through passes the row count.
The device ingest schema caps neither rows nor campaigns (a zod refusal is a 400 without `code`); before anything else
`deviceIngestBatch` refuses more rows than `deviceRows` and more campaigns than `campaignRows` (5,000; round 6,
decision 4), both counts checked together, with 422 `ingest_rows_invalid` (`details.invalid: [{ list: "rows" |
"campaigns", index: null, reason: "too_many_rows" }]`), so the source shows Hata with `bad_request` and nothing is
written. `planBatch(source, provision, batch, now, limits?)` (`ingest-plan.ts`) allows a device batch `deviceRows`
ledger rows and `deviceRows` × 4 measures (112,000); pull batches keep 5,000 and 20,000. Its campaign cap is the same
5,000 on both paths and, on the device path, also counts campaigns that only rows name. The old sizing note (2
campaigns × 10 countries × 31 days, about 620 rows) predates Phase 0, which counted far more campaigns per app; with
the body limit binding first, the account's shape no longer matters.

---

## 7. Data sources and the two connection flows

### 7.1 Source kinds

| Service | Mode | Created by | Brings | Connected through |
|---|---|---|---|---|
| `adapty` (one per app) | `server_pull` | owner (Kurulum, Kaynaklar) or an approved connection request | customers paid, store tax, refunds, store commission (new vs renewal, ad vs organic); paid, active, expired subscribers, trials, refunds; phase 2: campaign cohorts, funnel counts, campaign screen revenue | key entry (§7.3) |
| `apple_ads` (one per app) | `device_push` | same | ad spend, impressions, taps, installs (total, and tap installs when sent) per day, campaign and country; campaign names | device setup (§7.4) |
| `manual_expenses` | `manual` | `POST /enable` | servers, tools, subscriptions, creative and other invoices typed by the owner | — |
| `manual_income` | `manual` | `POST /enable` | in-app ad income and other income typed by the owner (plan §11 item 10) | — |
| `paperclip_costs` | `internal` | `POST /enable` | AI and agent cost read from `cost_events` (never stored) | always connected |
| `app_store_payouts` (phase 3) | `device_push` | owner | the store payout report for the month close | device setup with an App Store Connect finance key |
| `meta_ads`, `google_ads`, `tiktok_ads` (phase 3) | `server_pull` | owner | ad spend per day and campaign | key entry |
| `appsflyer` (one per app, 2026-11-30) | `server_pull` | owner (Kaynaklar, with the app id) | installs, clicks, impressions and AppsFlyer's cost per UTC day, agency, media source and campaign; no money (§8.9) | key entry (one Finance token may serve every app's source) |
| `admob` (one per app, 2026-12-01) | `server_pull` | owner (Kaynaklar, with the AdMob app id; an approved connection request creates none) | the app's in-app ad income (AdMob Network estimated earnings) per Los Angeles day, in the account's currency (§8.10) | key entry through "Google'a bağlan", Finance's own Google sign-in, or the credentials JSON pasted without https (one sign-in may serve every app's source) |
| `digitalocean` (one per company, 2026-12-01) | `server_pull` | owner (Kaynaklar, with the DigitalOcean project names; the product optional; an approved connection request creates none) | the server cost of the chosen DigitalOcean projects per UTC month, one `servers` row dated the 1st: the invoice once invoiced, else the daily preview's estimate (§8.11) | key entry (a `billing:read` token with its expiry; another company may paste the same token into its own vault) |

As built in phase 3 (round 14): neither `app_store_payouts` nor the other ad channels can be created yet
(`BUSINESS_CREATABLE_SOURCE_SERVICES` stays `adapty` and `apple_ads`, with `appsflyer` added on 2026-11-30 and `admob` and `digitalocean` on 2026-12-01; their flows and providers are not built), so the
month close's store-report check finds no payout source and passes, and a month's subscription income is final when
its sources are complete (§6.5, §13.4).

For the first company (plan §8.7) the owner creates `Adapty · Örnek uygulama A`, `Adapty · Örnek uygulama B`,
`Apple Ads · Örnek uygulama A` and `Apple Ads · Örnek uygulama B`; each source has its own key (plan §8.9 rule 4).

### 7.2 Statuses and how each is computed

The stored `connection_status` holds what the flows decided. The six statuses of plan §8.8 are computed **at read
time** (no timer; a background scan would be idle polling):

```ts
function displayStatus(source: SourceRow, now: Date): SourceDisplayStatus {
  if (source.mode === "manual" || source.mode === "internal") return "connected";      // manual sources show reminders instead
  if (source.connectionStatus === "setting_up" && source.mode === "device_push" && isDeviceCheckCode(source.statusCode))
    return "error";                                                                      // a re-check stopped its key (round 5, D2)
  if (source.connectionStatus !== "connected") return source.connectionStatus;          // not_connected | setting_up | error
  if (source.expiresAt && source.expiresAt <= now) return "error";                       // code credential_expired (computed)
  const lastData = source.lastSuccessAt ?? source.connectedAt!;
  if (lastData.getTime() + source.lateAfterHours * 3_600_000 < now.getTime()) return "late";          // "Gecikti"
  if (source.expiresAt && source.expiresAt.getTime() - now.getTime() <= BUSINESS_EXPIRY_WARNING_DAYS * 86_400_000) return "expiring";  // "Süresi doluyor"
  return "connected";                                                                    // "Bağlı"
}
```

Built as `computeSourceDisplayStatus(source, now) → { displayStatus, statusCode }` in `sources.ts` (decided in the
build, 2026-11-28): the computed expiry returns `statusCode: "credential_expired"`; a stored state outside the four
reads as `error`; a connected source with neither `last_success_at` nor `connected_at` is never `late`.
`sourceNeedsAttention(status, lateWarningEnabled)` counts Hata, Süresi doluyor and, while the late warning is on,
Gecikti (`GET /access` counts, §4.1.4). Round 5 (D2): a device source stored `setting_up` whose `status_code` is a
device check code (`scope_too_broad`, `account_count`, or `read_failed` as the latest code of a stopped key) reads
`error` with that code and is counted. Only a failed re-check that stopped an activated key stores such a code on the
source, so a first setup still reads `setting_up`; a re-setup started on a stopped source keeps the code (the start
moves a source to `setting_up` only when it is not there already), so the card stays Hata until the new key passes. A
connected device source with a `read_failed` warning stays `connected` (or late, expiring) with the code and is not
counted.

| Status (tr) | Meaning | Set by |
|---|---|---|
| `not_connected` (Bağlı değil) | no key or no active device key | creation, disconnect |
| `setting_up` (Kuruluyor) | key saved but not activated; device setup running before its check passed (a working device key that a re-check stopped is stored `setting_up` too, but reads as Hata, below) | connect, device setup start |
| `connected` (Bağlı) | data arrives within `late_after_hours`; a device re-check whose read failed (`read_failed`) leaves it connected with that code as a warning until an accepted batch or a passing check (round 5, D3) | activate, passing device check |
| `late` (Gecikti) | no accepted data for `late_after_hours` (default 36 h, the drafts' value; a daily source plus 12 h) | computed |
| `error` (Hata) | permanent pull failure; refused data (pull: `bad_request`, `response_shape`, `response_too_large`, `fx_rate_missing`, still retried at their §8.5 timing); refused device batch; expired credential; a working device key that a re-check stopped (`scope_too_broad`, `account_count`; stored `setting_up` with the code, computed as Hata since round 5, D2) until a check passes | pull failure write, device batch refusal, computed expiry, a failed device re-check (decided 2026-11-28, §9.5); a successful pull or an accepted device batch moves it back to `connected` (decided in the build, 2026-11-28), a passing check ends a stop |
| `expiring` (Süresi doluyor) | `expires_at` within 14 days (plan §8.8) | computed |

- **Expected frequency** is `late_after_hours` per source (plan §8.6). Switching the late warning off in Ayarlar
  only removes the attention item; the status stays.
- **Coverage** for the selected month: days 1..`asOfDay` (the whole month for a past month); a day is covered when
  it is not after `last_data_day`, not before the source's first data and not an unread day of a gap (below);
  `missingDays` lists the unread days, then the uncovered days after `last_data_day` ("26–27 Kas eksik"). Gaps are
  read back: after an outage the pull reads back to `last_data_day + 1`, the last 92 days in its regular window and
  older days, back to the batch writer's 400-day limit, as resend windows (round 5, §8.4), and the device resumes from
  `resumeFromDay` (§9.8), where a batch that skips owed days opens the re-read at the first of them (round 5, D1,
  §6.6.8). While such a system-opened re-read runs, its unread days are not counted as covered (round 6, decision 6):
  the days of the gap (`from`..`to` of the system `resend_requested` row, §12.1) at or after the cursor (`resend_from`)
  that hold no ledger row of the source yet appear in `missingDays` and are left out of the backfill progress
  (`backfill.doneDays`, §6.2.4). A day the re-read wrote holds a row (a zeroed one counts), so a finished gap adds
  none, and the owner's re-reads (rows without `to`) never add any. Both limits err on the safe side: a quiet day (no
  row) that was read inside a running gap reads as missing until the cursor passes it, which happens only after the
  owner moved the cursor back into the gap; and only ledger rows count, so a device day with measures but no spend row
  counts as unread while its gap is open (measures have no per-source day index). The first data day is the source's
  earliest ledger row or `backfill_cursor`, whichever is earlier; a source that never delivered shows no missing days
  (decided in the build, 2026-11-28).
- Every numbers screen that uses a late source's rows adds "eksik gün var" next to them (plan §8.6).
- Each day's first accepted batch is the proof that the connection still works; no separate test runs (plan §8.8).
- If a late or expiring source must ever push a card or e-mail, that becomes a real deadline in the same pull
  worker (`min(next_pull_at, late_alert_at)`), never a periodic scan.

### 7.3 Key entry ("Anahtar girişi") for server-pull sources

Plan §8.8. Code: `server/src/services/business-finance/source-credentials.ts` (the vault side: `listBusinessSecretOptions`,
`saveBusinessSourceKey`, `releaseBusinessSourceKey`, the read `resolveBusinessSourceKey`) and `source-actions.ts` (the
transactions, the source row, the queue notice and the activity rows). Precedents: agent-observability
(`server/src/services/agent-observability.ts:76-131`) and agent-integrations.

1. **The owner opens the source** (`/finance/sources/:sourceId/connect`).
2. **The screen shows the steps** for the service (static text in `finance.json`): Adapty → App settings → API
   keys; create a **separate key for Finans** (an app can have several keys; all keys of an app share its
   2 requests/second limit); the key is not read-only, so it is typed only on this screen and never given to an
   agent; an optional expiry date.
3. **Key or vault pick** → `POST /sources/:id/connect`:
   - The account-home secret file lock is taken **before** the database transaction:
     `withAccountHomeSecretMutationLock(undefined, companyId, () => db.transaction(...))`
     (`@paperclipai/adapter-codex-local/server`; the documented lock order).
   - The source row is locked `FOR UPDATE`; its mode must be `server_pull`.
   - **New value**: when the source already owns an active secret with `secret_origin = 'created'` that is bound
     nowhere else (re-entering a key is fresh consent: a secret something else uses is never rotated),
     `secretService(tx).rotate(secretId, { value }, { userId, agentId: null })` (mode `rotated`); otherwise
     `secretService(tx).create(companyId, { name: "finans/<sourceKey>-<8 hex>", key: "business-finance.<sourceId>.<8 hex>",
     provider: getConfiguredSecretProvider(), value, description: "Finans › Kaynaklar ekranından yönetilir. Ajana bağlama.",
     providerMetadata: { businessFinance: { sourceId, service } } }, { userId, agentId: null })` (mode `created`). The random
     suffix avoids clashes with archived secrets, which keep their name and key. A replaced finance-created secret
     (active or disabled) is archived with the rename `<name> · değiştirildi <YYYY-MM-DD>` (today in the finance time
     zone).
   - **Vault pick**: an unknown secret or another company's secret answers 404 `not_found`; `getById` must give scope
     `company`, status `active` (else 422 `secret_not_selectable`); `listBindings(companyId, secretId)` may show no
     binding other than this source's (else 409 `business_finance_secret_shared`: a key bound to an agent or another
     consumer is never shared, plan §8.9 rules 3 and 4). The one exception (owner decision of 2026-11-30, §8.9.2): an
     AppsFlyer source may use the secret another live AppsFlyer source of the same company uses (one Finance token for
     every app); a value typed again on the source that created the secret rotates it in place for both, while on the
     source that picked it the value becomes that source's own new secret. Since 2026-12-01 the same holds for AdMob
     sources (one Google sign-in for the AdMob account; §8.10.2): `BUSINESS_SHARED_TOKEN_SERVICES` is `appsflyer` and
     `admob`, and only sources of the same service share (`sharedTokenSiblingTargets`), so an AdMob and an AppsFlyer
     source never do. A DigitalOcean source is the company's only one; another company pastes the same token into its
     own vault (§8.11.2). Finance never rotates or deletes a selected secret, and archives one only when it is a
     Finance key that nothing is bound to any more (the last of sibling sources to leave, since `f0cff5d47d`; below).
     Picking the source's own finance-created secret again keeps `secret_origin = 'created'`. The screen preselects
     no vault entry (round 5, review finding #4: a preselected unrelated secret would have gone to Adapty on "Dene"):
     "Yeni anahtar yaz" is the default, and "Kasada kayıtlı değeri kullan" shows the list with nothing checked until
     the owner clicks an entry (§11.1).
   - `secretService(tx).syncSecretRefsForTarget(companyId, { targetType: "system", targetId: "business-finance-source:<sourceId>" },
     [{ secretId, configPath: "business_finance.api_key", versionSelector: "latest", required: true }], { replaceAll: true })`.
     The binding is the read guard and the designation (no new `SECRET_BINDING_TARGET_TYPES` value; `system` exists).
   - The source gets `secret_id`, `secret_origin`, `expires_at` (null when the body leaves it out),
     `connection_status = 'setting_up'`, `last_test_ok_at = null`, `last_test_secret_version = null`,
     `next_pull_at = null`, the lease cleared (a pull still running with the old key drops its result) and
     `failure_count = 0`, `status_code = null`, `last_error = null`; the pull queue is notified before the write.
     Re-entering a key on a connected source therefore pauses its pulls until "Dene" passes and the owner activates it
     again; activation keeps the backfill progress (`backfill_from` changes only to the newly chosen range;
     `backfill_cursor` is always kept, so days already pulled are not pulled again) and a waiting re-read
     (`resend_from`).
   - Activity is logged with publications and published after commit (`logActivity(tx, input, publications)`).
4. **"Dene"** → `POST /sources/:id/test`: resolves the value with
   `secretService(db).resolveSecretValue(companyId, secretId, "latest", { bindingContext: ctx, accessContext: ctx })`,
   `ctx = { consumerType: "system", consumerId: "business-finance-source:<sourceId>", configPath: "business_finance.api_key",
   actorType: "user", actorId: ownerUserId }` (the scheduled pull uses `actorType: "system", actorId: null`). Before
   every read it refuses a secret that has any other binding (`secret_shared`). One small Adapty read (two requests,
   `revenue` then `refund_money`, §8.8.7) shows yesterday's customers-paid, after-commission and net figures.
   Resolution errors map to codes: `binding_missing`,
   `secret_inactive`, `secret_missing`, else `key_read_failed`; provider errors keep their `BusinessPullError` code and
   stored message (`{ ok: false, code, message }`, HTTP 200). The read runs outside any transaction; a short
   transaction then writes the result. A pass stores `last_test_ok_at = now` and `last_test_secret_version` = the
   vault version the read used, unless the key changed while the read ran: the source must still name the same
   `secret_id`, and that secret's `latest_version` must be the same before the read and in the write transaction
   (versions only grow, so the read used that version); else the pass is not recorded, though the response still says
   `ok: true`. On a source stored `error` a pass also moves it to `connected` (`connected_at = now`,
   `next_pull_at = now`, failure state cleared, the queue notified before the write, §8.6). A failed test leaves
   `last_test_ok_at` and `last_test_secret_version` as they were. Every attempt writes
   `business_finance.source_tested`. At most 5 attempts per source and minute (in-memory, per process, no timer: old
   attempts are dropped when the source is tried again); the sixth answers 429 with `Retry-After`.
5. **"Geçmişi doldur"** → `POST /sources/:id/activate` with `month` (the first day of yesterday's month), `6m`
   (suggested: the first day of the month five months back) or `12m` (eleven months back, inside the 400-day limit):
   needs the designated secret to be active (round 5, D5: else 409 `secret_missing`, `details.reason` `missing` for a
   deleted or vanished secret, `inactive` for one archived or disabled on the vault page), bound to this source only
   (round 6, decision 7: else 409 `business_finance_secret_shared` when anything else is bound to it, or 409
   `binding_missing` when the source's own binding is gone; read from the binding rows, never the value) and a passing
   test of the key's current version (`businessSourceTestHolds`): `last_test_ok_at` set and `last_test_secret_version`
   equal to the designated secret's `latest_version`, read `FOR SHARE` in the activation transaction. `connect` clears
   both, and a key rotated on the vault page (Kasa) after its test has a newer version, so it needs a new "Dene"; else
   409 `source_not_tested`. No refusal changes anything (the queue is not notified); the screen sends the owner back to
   the key step after `secret_missing`, `binding_missing` or `business_finance_secret_shared` and back to "Dene" after
   `source_not_tested` (§11.1). The screen labels the three choices
   from yesterday's month, like the server (round 5, review finding #13): "Son 6 ay (öneri): Haziran–Kasım 2026",
   "Son 12 ay: Aralık 2025 – Kasım 2026" and "Yalnız Kasım 2026" on 1 December. Then `connected`
   (`connected_at = now` when it was not connected), `next_pull_at = now`, `backfill_from` = the chosen day, failure
   state cleared, notified first; the first pass pulls the last 7 days, then fills history newest to oldest with
   visible progress ("183 günün 41'i tamam"). After a stop (for example a revoked key, then a new one) the regular
   window reaches back to the day after the last data, at most 92 days, and since round 5 older missed days follow as
   resend windows before the backfill, even when the backfill cursor is already below the chosen range (§8.4). Since
   2026-12-01 "yesterday" is the source's report zone's (UTC for AppsFlyer and DigitalOcean, Los Angeles for AdMob;
   §6.2.5), and an AdMob or DigitalOcean source answers 409 `manual_overlap` after the checks above while manual rows
   of the money it will own lie on or after the chosen day (§8.10.5, §8.11.5); nothing changes, and the owner voids
   them and activates again.
6. **Bağlı.** The pull runs every morning at `pull_local_time` (07:00 in the finance time zone). **"Şimdi çek"**
   (`POST /sources/:id/pull-now`) sets `next_pull_at = now` for a connected source whose lease is free.
7. **"Şu günden yeniden çek"** (`POST /sources/:id/resend { from }`, owner decision of 2026-11-28 that moves the phase-3
   action into phase 1a): when Adapty recalculates past days (for example after the owner adds an app's Small Business
   Program period in the Adapty dashboard, which changes past `proceeds` and `net_revenue` within 24 hours), the
   owner asks for a re-read from that day. `resend_from` keeps the earlier of a waiting day and the new one and
   `next_pull_at = now`; the pulls re-read every day from `from` to yesterday (§8.4), so the batch writer updates the
   changed rows in place with their history; daily rows stay "Tahmini" until the month close anyway. There is no
   per-source commission override (it could count a commission twice). Since round 13 (decision D of the phase-2
   review) the re-pull reaches the returns data too: right after the re-read ledger windows, in the same or the next
   claims, the cohorts of the install days from `from − 60` and the funnel days from `from` (both within the 120-day
   returns look-back) and the screen revenue of campaign days from `from` are read again (§8.8.2).

**Disconnect** (`POST /sources/:id/disconnect`), in the same lock and transaction: notify the queue; remove the binding
(`syncSecretRefsForTarget(…, [], { replaceAll: true })`, so reads fail at once with `binding_missing`); archive a
finance-created active (or disabled) secret with `update(id, { status: "archived", name: "<name> · kesildi <YYYY-MM-DD>" })`
(archive, never delete: its access history stays; archived whatever else it is bound to, since it is Finance's key; since
2026-11-30 not while a sibling AppsFlyer source, and since 2026-12-01 a sibling AdMob source, still reads it, §8.9.2); leave
a selected secret alone (since `f0cff5d47d`, unless it is a Finance-designated secret that nothing is bound to any more:
a sibling's shared key whose creator left first is archived by the last source to leave); set `not_connected`, `secret_id = null`, `secret_origin = null`, `last_test_ok_at = null`,
`last_test_secret_version = null`, `expires_at = null`, `next_pull_at = null`, clear the lease, `failure_count = 0`,
`status_code = null`, `last_error = null`, `disconnected_at = now` (`backfill_from`, `backfill_cursor`, `resend_from`
and the provider locks stay for a later reconnect). A pull already in flight finishes its HTTP calls and its final write
is dropped (lease check).

**Remove** ("Kaynağı kaldır", `POST /sources/:id/archive`, fork, owner 2026-12-03: "VPN Platform'un reklamlaması yok …
O reklamlanmıyor"): owners remove a source that takes no data from Kaynaklar. A device source must be `not_connected` or
`setting_up`: its pending or active keys are revoked with `source_archived` and an open setup is cancelled with its open
tasks, as a disconnect does. A server-pull source must be `not_connected` with no key bound. A source that takes data
answers 409 `source_already_connected` ("Önce bağlantıyı kes"), a manual or Paperclip source 409 `source_wrong_mode`.
The row keeps its data with `archived_at = now` and `next_pull_at = null`: archived sources accept nothing and are hidden,
the ledger keeps what the source booked, the key is never reused, and a new source for the same service and product can
be added later (the unique indexes skip archived rows). Answer 204. Activity `business_finance.source_archived
{ sourceId, service, keysRevoked, setupCancelled }`. The card shows "Kaynağı kaldır" to owners on such sources, with an
inline confirmation ("Kaynak listeden kalkar; geçmiş kayıtları silinmez.").
The screen reminds the owner to delete the key in Adapty. A device source goes through `disconnectDevicePushSource`
(§7.5) in one transaction; the same activity row carries its `keysRevoked` and `setupCancelled`.

### 7.4 Device setup ("Cihazda kurulum") for device-push sources

Plan §8.8 second flow, binding decisions, `device.md` research. Code:
`server/src/services/business-finance/device-setup.ts`. No secret ever passes through the agent or Paperclip.

#### 7.4.1 Candidates

`GET /sources/:id/device-candidates` lists the company's (agent, environment) pairs where the agent is **pinned**
(`agents.default_environment_id`, `packages/db/src/schema/agents.ts:39`) to an environment the company may use
(`assertEnvironmentSelectionForCompany`, `server/src/services/environment-selection.ts:3`), with the device from
`deviceForEnvironment` (`server/src/services/execution-devices.ts:773`) and its availability from
`environment_availability`. **Apple guard** (plan §3.3, §8.9 rule 5): a device that another non-archived
`apple_ads` source of the same company with a **different product** uses — as that source's `device_id` (active
key) or as the `device_id` of its open setup (pending key; an `active` setup counts even past its expiry, round 5,
§7.4.5) — is `blockedReason: "apple_device_in_use"`. The guard is company-local, so it leaks nothing across companies.

As built: terminated agents are left out; paused and pending agents are listed with `agent_inactive`; the environment
rules are those of `assertEnvironmentSelectionForCompany` applied to the row (archived, another company's, the
probe-only `fake` sandbox provider → `environment_not_allowed`); devices are resolved with `{ create: false }` (a read
creates no device row); a missing `environment_availability` row reads `available`. A source whose product was removed
counts as another product for the guard. `agent_not_pinned` is never a candidate's reason (only pinned agents are
listed); start uses it.

#### 7.4.2 Start: "Bu cihazda başlat"

`POST /sources/:id/device-setup { agentId, environmentId, restart? }`:

1. Checks: the source is `device_push` and has a product; the agent belongs to the company and is active (not
   terminated, pending or paused); the agent is pinned to exactly this environment (an inherited default is not
   enough, 422 `agent_not_pinned`); the environment is allowed; `resolveRunEnvironment(db, { companyId, agent, projectId:
   source.projectId, … })` (`server/src/services/resource-waits/run-environment.ts:69`) returns this environment;
   the Apple guard passes; no open setup unless `restart`.
2. One transaction: on `restart` the open setup becomes `superseded` and its pending key `revoked`
   (`superseded`); insert the setup (`expires_at = now + 7 days`); create the task with
   `issueService(db).create(companyId, { title, description, status: "todo", projectId: source.projectId,
   assigneeAgentId: agentId, createdByUserId: ownerUserId, originKind: "business_finance_device_setup", originId: setupId }, tx)`
   (`issues.origin_kind` is free text; lookups use the existing `issues_company_origin_idx`); store `issue_id`; move
   a source without an active key to `setting_up`, code cleared, unless it is there already (a connected source stays
   connected during a re-setup, and a source a re-check stopped keeps its code, so it reads Hata, §7.2). The agent,
   environment and device stay on the setup row and are copied to the source (`device_agent_id`, `environment_id`,
   `device_id`) when the check passes.
3. After commit: `issue.created` (details `source: "business_finance_device_setup"`) and
   `business_finance.device_setup_started` activity rows, then `queueIssueAssignmentWakeup({ heartbeat, issue,
   reason: "issue_assigned", mutation: "create", contextSource: "business_finance.device_setup",
   requestedByActorType: "user", requestedByActorId: ownerUserId })` (`server/src/services/issue-assignment-wakeup.ts`;
   the precedent is `departments/design-approval.ts`). The heartbeat comes from `heartbeatService(db, { pluginWorkerManager })`
   built in the finance router factory, as `departmentRoutes` does (`server/src/routes/departments.ts:341`).
4. The task's project is the product, because Mac Fleet admits a run only for projects the Mac ticks for the
   company. An offline device, a paused Mac or the agent's Claude limit are not errors: the task waits and the setup
   view shows the wait reason from the task's run.

As built: the activity rows are written inside the transaction (with their publications sent after commit), so the
setup, the task and their audit commit together; a restart (and an expired open setup found on the way, stored
`expired`) also cancels the old setup's open tasks, so the agent never runs a stale setup id; the agent is woken after
commit through the router's heartbeat (built lazily with the plugin workers). An agent missing from the company
answers 404, one of another company 422 `link_not_in_company`; a source without a product 409 `source_wrong_mode`.

Fixed task text (server template, `deviceSetupTaskTexts({ sourceKey, setupId })`; the agent must not get any other
instruction from Finance). It follows the device agents' role-file rule (installed 2026-11-28): the title starts with
"Finans kurulumu: ", the description's first line says the task comes from Finans, and it holds exactly one command,
which is always the fixed kit invocation `BUSINESS_DEVICE_KIT_COMMAND` (`node ~/growth-pull/growth-pull.mjs`) followed
by one subcommand. Round 5 (review finding #1): every line is fixed words plus the source key or the setup id, never a
source or product name (a project name, which any agent that reads the project may change, used to reach the title
through the default source name). A guard (`taskSafe`) accepts only a source key of dash-separated `[a-z0-9]` words of
at most 64 characters (what `businessSlug` makes) and a UUID setup id; anything else, which only an edited database row
could give, throws before a task exists (500, nothing created). The title is thus, for example,
`Finans kurulumu: apple-ads-ornek-uygulama-a`:

```
Başlık: Finans kurulumu: {kaynak anahtarı}

Bu görev Finans › Kaynaklar ekranından sahibin isteğiyle açıldı.
Yapılacak tek iş: bu cihazda şu komutu çalıştır ve çıktısının son satırını yorum olarak yaz.

    node ~/growth-pull/growth-pull.mjs setup --setup {setupId}

Kurallar:
- Başka komut çalıştırma.
- Anahtar dosyalarını ve config.json dosyasını açma, kopyalama, yazdırma.
- Hiçbir değeri sohbete, göreve ya da yoruma yazma.
- Komut hata verirse yalnız hata kodunu yorum olarak yaz.
Komut bitince görevi kapat.
```

The "Tekrar kontrol et" task (`deviceRecheckTaskTexts({ sourceKey })`) has the title "Finans kontrolü: {kaynak
anahtarı}" (round 5: the source key, as above), the first line
"Bu görev Finans › Kaynaklar ekranından sahibin isteğiyle açıldı (Tekrar kontrol et).", the same rules and exactly the
command `node ~/growth-pull/growth-pull.mjs check --source {sourceKey}`; its origin kind is
`business_finance_device_recheck`.

#### 7.4.3 The kit's report (agent identity)

`POST /device-setups/:setupId/report` accepts only `assertBoundSetupRun(db, req, setup)`:

1. `req.actor.type === "agent"`, `req.actor.source === "agent_jwt"` and `req.actor.runId` is set (long-lived agent
   keys are refused: their run id header is unsigned).
2. `req.actor.companyId === setup.companyId` and `req.actor.agentId === setup.agentId`.
3. The `heartbeat_runs` row of that run (same company and agent) has `status = 'running'` and its `issue_id` (or
   `context_snapshot->>'issueId'`) is the setup task or its open re-check task.
4. An `environment_leases` row with `heartbeat_run_id = runId`, `status = 'active'` and
   `environment_id = setup.environment_id` proves Paperclip placed the run on the bound environment. A test must show
   that a resumed Mac Fleet reusable lease writes this row (`device.md` §2.4 marks it inferred); if it does not, the
   implementation checks the run's resolved environment with `resolveRunEnvironment` instead and says so in the PR.

**Lease proof, as built (2026-11-28).** The resumed reusable lease does write the row, so the lease proof stays and
the fallback is not used. `environmentService.acquireLease` (`server/src/services/environments.ts`), called by the
sandbox driver when a new run resumes the previous run's retained Mac Fleet lease, retires the old row
(`replacesReusableLeaseId`: status `expired`) and inserts a new `active` row carrying the new run id and the
environment; a same-run reacquisition reactivates that run's own row (`reusesReusableLeaseId`).
`server/src/__tests__/business-finance-device-setup.test.ts` runs that handoff and then accepts the report from the
new run. The fallback would be weaker: `resolveRunEnvironment` tells where a run would go, not where it went.

Before step 2 the bound run also passes `assertCompanyAccess` (the run's responsible user must be an active member).

**Refusals, as built in round 5** (review finding #7). Step 1, with the path company, is checked before anything is
read: a caller that is not an `agent_jwt` run token (with a run id and an agent id) of the path company gets 403
`setup_agent_required` and nothing is logged. A missing setup, or another company's, gets the same 403 (a malformed
setup id is still 404). A run token of the company that fails the bound-run proof gets it too. All three carry one
fixed message ("Bu rapor yalnız kurulum görevinin bu cihazdaki çalışmasından gelir"), so the answer never tells
whether a setup exists. Only run tokens of the company write `business_finance.device_report_rejected`
`{ setupId, code, reason }`, with the agent as the actor and no run id (the run id column is a foreign key): code
`setup_agent_required` with the proof's `reason` (`company_access`, `wrong_agent`, `run_not_running`, `wrong_issue` or
`no_lease`), or code `device_report_invalid` from the secret detector (its problem as the reason) or from key parsing
(`public_key`). At most one such row per agent and setup per hour, by the database clock (an advisory lock per agent
and setup keeps two refusals at once from both writing), like the device router's once per key per hour; no
system-actor rejection rows exist any more.
The body and responses are in §9.3. The server stores only public keys and fingerprints: the provider public key on
the setup and the device key as a `pending` row of `business_source_keys`.

#### 7.4.4 Steps 3–7 on the screen

| Draft step | Server state | What happens |
|---|---|---|
| 3 Açık anahtar | `keys_reported` | `GET /sources/:id/setup` returns `providerKey.publicKeyPem` (public) with a copy button. |
| 4 API kullanıcısı (owner) | `keys_reported` → `provider_done` | The owner creates the API user in Apple Ads from this app's own device, read-only ("API Read Only") or with a campaign management role (owner 2026-12-02), pastes the public key, then presses "Yaptım" (`POST /device-setups/:id/provider-done`). |
| 5 Kimlikleri cihazda yaz (owner) | `provider_done` | The screen shows one command to run in Terminal on that device: `node ~/growth-pull/growth-pull.mjs configure --source {sourceKey}` (`configureCommand`). The kit asks for Client ID, Team ID, Key ID (only when they are not on the Mac yet), writes its config with mode 0600 and runs `check`. Since growth-pull 1.2.0 (2026-12-02) it then lists the ad accounts the user sees and, when there are several, asks which one to read (names only; it stores `adAccountId`). These values never reach Paperclip. |
| 6 Kontrol et | `check_failed` or `active` (and later `connected`) | The kit's signed `POST /device/check` (§9.5). A pass activates the key; the source becomes `connected`. "Tekrar kontrol et" (`POST /device-setups/:id/recheck`) opens a fixed task for the device agent running `node ~/growth-pull/growth-pull.mjs check --source {sourceKey}` on the setup the server picks (the open setup when it can be checked, else the one holding the working key; below); it also works on a connected source (a passing re-check refreshes the proof, and the kit rewrites its timer). |
| 7 Gönderme anahtarı ve zamanlayıcı | `active` → `connected` | The device key made in step 2 is now active ("Cihazda üretilen gönderme anahtarı etkinleştirildi; yalnız bu kaynağa rakam yazabilir, hiçbir şeyi okuyamaz"). The kit installs its LaunchAgent (05:00 UTC) and sends the first 88 days; the first accepted batch moves the setup to `connected`. |

`check` is accepted while the setup is `keys_reported`, `provider_done`, `check_failed`, `active` or `connected` (the
owner may run `configure` before pressing "Yaptım"; a connected source can be checked again at any time, board decision
2026-11-28), also while Finance is off (round 5, §9.4 step 11). A passing check that activates a key also revokes
(`superseded`) a previous active key of the source, so a re-setup never stops pushes before the new key works.

**Which setup "Tekrar kontrol et" checks** (round 5, review finding #6): the path's setup only names the source. The
task goes to the source's open setup when it can be checked, else to the setup that holds the working key (the active
key, else a pending key a failed re-check stopped); §6.2.6 has the rule. A newer re-setup that still waits for its keys,
failed (for example with `device_provider_key_in_use`), was cancelled or expired therefore never blocks the re-check of
the connection that still sends. The setup screen (`GET /sources/:id/setup`) shows the open re-setup while it runs
(with a note that the old key still sends, §11.1) and the setup of the working key again once the re-setup was
cancelled, failed or expired. Once a re-setup has reported its keys, the server checks its new key. Since round 6
(decision 2) the source card offers no "Tekrar kontrol et" at all while a re-setup's open setup has not activated
(`task_queued`, `keys_reported`, `provider_done`, `check_failed`): it says a new setup runs and links to the setup
page, where the new key is checked (§11.1). The server's target rule is unchanged. While the re-setup runs, no screen
offers a re-check of the old key (for example to repair its timer after a Node upgrade): once the re-setup activates,
its key replaces the old one, and once it is cancelled, fails or expires, the card offers the re-check again.

**A failed check on a key that is already active** (board decision 2026-11-28, §9.5): `read_failed` does not stop the
source; it is recorded as the setup's last check and shown as a warning (the card keeps "Bağlı" with `statusCode:
"read_failed"` until an accepted batch or a passing check clears it, round 5, D3), the key stays active and the kit's
pushes go on. `scope_too_broad` (since 2026-12-02 only a list without roles; `account_count` is no longer produced) stops
it: the key goes back to `pending`, the source to `setting_up` with the code (shown as Hata since round 5, D2), and the kit's next daily run gets 403 `device_key_pending` (no leak
signal is logged for it) until a check passes; "Tekrar kontrol et" then runs the check again. The setup keeps its status
(`active` or `connected`) either way.

**Reuse (§9.12).** When the kit reused the provider key and its config already holds the ids, `setup` runs the signed
`check` right after the report: a passing check activates the key and connects the source straight from
`keys_reported`, without "Yaptım" and without `configure`, and the setup view marks steps 3–5 done with
`note: "reused"` ("Bu cihazda daha önce yapıldı"). Without the ids `setup` ends after the report and the owner runs
`configure` (step 5). The server needs no switch for this: `keys_reported` is already a check state.

As built: the check belongs to the key's own setup (`business_source_keys.setup_id`, and the setup's `device_key_id` is
that key); a key made by rotation takes over its predecessor's setup (§9.7), so its check works too. A setup that never
activated becomes `check_failed` on a failed check; an activated one keeps its status, and step 6 of its view shows the
last check as a warning (`read_failed`) or a block (the key was stopped). When a key activates, a pending key that a
failed re-check left on another, closed setup of the source is revoked (`superseded`) as well, so it can never come
back over the new key; the pending key of another open setup (a re-setup in progress) stays. Activity:
`business_finance.device_checked` (with `keyState`), `.device_key_activated` on an activation and
`.device_key_suspended` `{ sourceId, setupId, keyFingerprint, code }` when a failed check puts an active key back to
pending.

#### 7.4.5 Expiry

A setup that has not activated (`task_queued`, `keys_reported`, `provider_done`, `check_failed`) and is older than
`expires_at` reads as `expired` (computed in the setup view); a report or check for it gets 409 `device_setup_closed`,
and the next mutation stores `expired`. No timer runs for it.

As built: `settleExpiredDeviceSetups` stores `expired` in its own small transaction before the mutation that may then
refuse (so the stored state survives the 409), revokes the expired setup's pending key (`setup_cancelled`), cancels its
open tasks and puts a source left `setting_up` back to `not_connected`. Owner routes on an expired setup answer as the
stored state says: provider-done 409 `device_setup_wrong_state`, cancel 409 `device_setup_closed`, and a re-check goes
to another setup of the source that can be checked or answers 409 `device_setup_wrong_state` (§6.2.6). A `connected`
setup is closed and never expires, so its re-checks keep working. Since round 5 (D6) an `active` setup (activated, no
batch yet) never expires either (`deviceSetupExpired`, `effectiveDeviceSetupStatus` and its SQL twin
`openDeviceSetupWhere` in `device-setup.ts`; `settleExpiredDeviceSetups` never stores `expired` on it): it stays open
until its first batch connects it, or until a restart (which needs `restart: true`) or a disconnect (since round 6
cancel refuses it, §7.5). While it is open, the check and the re-check accept it, it is the source card's
`openSetupId`, and the Apple device guard (§7.4.1) and the provider-key rule (§9.3) count it. (Before, it was stored
`expired` after seven days while its key kept working, for example while Finance was off and every batch was refused.)

### 7.5 Disconnect, rotation, re-setup and a suspected leak

- **Disconnect** (device): one transaction revokes every key of the source (`disconnected`, or `leak_suspected`
  with body `{ reason: "leak_suspected" }`), cancels the open setup and its tasks, and sets `not_connected`. The
  kit's next request gets 401 `device_key_revoked` and stops. The screen reminds the owner to remove the API user in
  Apple Ads (the provider key stays valid there until then).
  Code: `disconnectDevicePushSource(tx, { companyId, sourceId, reason, actor, publications?, postCommitActions? })` in
  `device-setup.ts`, called by the disconnect route inside its transaction; it locks the source row `FOR UPDATE`, then
  the open setups (round 5: setups before keys, the module's lock order, §9.7), revokes every pending or active key,
  cancels the open setup (one already past its expiry is stored `expired`) and its open
  tasks through the issue service (one `issue.updated` row each), and sets `connection_status = 'not_connected'`,
  `disconnected_at = now`, `status_code = null`, `last_error = null`. It returns `{ keysRevoked, setupCancelled }` for
  the route's `business_finance.source_disconnected` row; the caller publishes the activity and runs the issue
  post-commit actions after commit.
- **Rotation** is started on the device by hand (`rotate --source <sourceKey>`; growth-pull 1.1.0's `push` never
  rotates, §9.7); no step is needed in Paperclip. The new key takes over the old key's setup, so "Tekrar kontrol et"
  keeps working after it. It works while Finance is off too (round 6, decision 1: only batches wait for the switch).
- **Re-check** ("Tekrar kontrol et") works on a connected source too (§7.4.4, §9.5): a pass refreshes the proof,
  `read_failed` is a warning, `scope_too_broad` (no role) stops the key until a check passes. It runs on the
  open setup when that can be checked, else on the setup that holds the working key (round 5, §6.2.6).
- **Re-setup** ("Baştan başlat") supersedes the open setup; the active key keeps working until the new one passes
  its check. That pass also revokes a key a failed re-check had stopped (pending) on the old setup. A new setup of the
  same source may reuse the device's provider key; another source may not (409 `device_provider_key_in_use`, §9.3).
  While the new setup waits for its keys, the re-check route still goes to the setup of the working key (the screen
  shows the new setup and says the old key still sends); after the new setup is cancelled, fails or expires, the screen
  shows the working setup again (round 5). Since round 6 (decision 2) the source card offers no "Tekrar kontrol et"
  while the new setup has not activated; it links to the setup page instead (§7.4.4, §11.1).
- **Cancel after activation** (round 6, decision 3): the cancel route refuses an `active` setup with 409
  `device_setup_wrong_state` (`details.status: "active"`) and changes nothing; "Bağlantıyı kes" stops a working key.
  The screen offers "Bağlantıyı kes" instead of "Kurulumu iptal et" on an activated setup and warns when a closed
  setup's key still sends (round 5, §11.1).
- **Suspected leak:** a device key can write only its own source's allowed rows inside the date window and read
  nothing. After disconnecting, the owner filters Kayıtlar by source and voids the rows written by that key
  (`source_key_id`, shown in the row detail), then runs the setup again.

### 7.6 Connection requests ("Erişim ve güvenlik" card)

- Since 2026-11-30 a marketing decider (a person) asks the owners too, from the marketing room's "Bilgiler" tab
  ("Bağlanmasını iste"), with or without a product; §7.7 has the people's side, the guides and why connecting stays
  optional. Owners connect a source themselves on Kaynaklar. The agents' side below is unchanged.
- When an authorized agent (or a source's bound device agent) needs data whose connection does not exist, it calls
  `POST /connection-requests { service, projectId, reason? }`. It asks for a connection, never for a key value;
  secret proposals are not used (they carry values and target agents).
- The server opens a card (§10.5) in category `access_security` for the active owners. Its money block names the
  data, the connection and permission (Apple Ads "Apple Ads API kullanıcısı (okuma; yazma yetkisi de olabilir, Finans yalnız
  okur)" since 2026-12-02; Adapty "uygulamaya özel,
  yalnız Finans'ın kullandığı ayrı anahtar"), the device (for a device flow: the requesting agent's pinned device
  when it has one) and the flow (key entry or device setup).
- Approving ("Kurulumu başlat") creates the source row for that service and product when it is missing
  (`not_connected`) and the answered card links to the flow; the owner still runs the flow (for AppsFlyer, AdMob and
  DigitalOcean no row is created: below). "Şimdi değil" closes the
  link. While a request for the same service and product is open, a second one gets 409 `connection_request_open`.
- As built in phase 1b (round 7): on approval `createBusinessSource` runs as the deciding owner (so
  `business_finance.source_created` names that owner as actor) and the link's `source_id` is set. Only a stored
  `connected` source refuses a request (409 `source_already_connected`). The request body names only the service, the
  product and an optional digit-free reason; an agent that needs a source asks with ids, never with a key value
  (`skills/paperclip/references/business-finance.md`).
- Round 9 (review #9 and #19 of phase 1b, 2026-11-29): a run outside upstream's company-wide read boundary (a low-trust
  run) is refused with 403 `business_finance_forbidden`, the bound device agent's included (§5.1, §6.3.6); the money
  block's permission is worded on the screen in the UI language from the service (§10.7).
- Since 2026-12-01 `admob` and `digitalocean` can be asked for too (every creatable service can, by agents and people
  alike). An approval creates neither source, because only the owner types what it needs: the AdMob app id or the
  DigitalOcean project names (`businessSourceNeedsOwnerInput`, as for AppsFlyer's app id); the answered card links to
  "Kaynak ekle" on that service (§10.7), and the card's permission line is the server's text (§10.5). DigitalOcean has
  one source per company, so the 409 `source_already_connected` check looks up the company's DigitalOcean source
  whatever product the request names, or none, for agents and people alike (review fixes, `f0cff5d47d`): once that
  source is stored `connected`, nobody asks for it again.

### 7.7 Connection guides and optional connections (owner request 2026-11-30)

Owner request (2026-11-30, Turkish): "Bu tokenların girilme işini panelde direktif olarak yazalım. Nasıl girileceği
açıklansın. Projelerde zorunlu olmasın ama eklenmek istediğinde bildirilsin." The panel explains, step by step, how
each connection's key is obtained and entered; no company has to connect anything; when someone wants a connection
added, the owners are told with the connection card.

**The guides** (`ui/src/components/departments/finance/connection-guides.ts`, texts in `finance-guides.json`,
`financeGuides`; the disclosure `ConnectionGuide.tsx`, "Nasıl bağlanır?"). One guide per service that needs a key or a
device, as data: what it brings (`finance.card.brings.*`), who creates the key or user at the provider (by role), the
steps at the provider, the steps in Paperclip (Finans › Kaynaklar › "Kaynak ekle" → service and product → "Ekle ve
bağla" → key or device steps → "Dene", or "Kontrol et" for a device), the safety lines (never in a chat, task, comment
or message; never to an agent; the key stays in the vault or on the device) and that connecting is optional. Every line
is an i18n key; the provider steps reuse the connection flows' own texts, so a guide and its flow never disagree, and a
Paperclip step names the screen's own button or step label through `refs` (another i18n key):

| Service | Way (`finance.sources.howTo.*`) | Who creates it | At the provider | In Paperclip |
|---|---|---|---|---|
| `adapty` | Anahtar girişi | someone who can open the app's App settings in Adapty (`financeGuides.who.adapty`; the role names are not in the repository) | `finance.key.s1.a1Generic`, `a2`, `a3` (App settings › API keys, a separate key for Finans, the key is not read-only) | "Kaynak ekle" → Adapty and the product → "Ekle ve bağla" → "Yeni anahtar yaz" → "Kaydet ve devam et" → "Dene" → "Bağla ve doldurmaya başla" |
| `apple_ads` | Cihazda kurulum | an admin of the Apple Ads account adds the API user, read-only or with a campaign management role (`financeGuides.who.apple_ads`, owner 2026-12-02) | each app's Mac talks only to that app's Apple Ads account (`financeGuides.apple.ownMac`), then `finance.device.provider_user.i1Generic`, `i2`–`i4` and `note` (Hesap Ayarları › Kullanıcı Yönetimi, the API tab, Client ID, Team ID, Key ID) | "Kaynak ekle" → Apple Ads and the product → "Ekle ve bağla" → "Cihazı seç" / "Bu cihazda başlat" → "Açık anahtar" → "Apple Ads'te okuma kullanıcısını aç" / "Yaptım" → "Kimlikleri cihazda yaz" → "Kontrol et" |
| `appsflyer` | Anahtar girişi | an AppsFlyer admin (`financeAttribution.key.s1.a1`) | `financeAttribution.key.s1.a2` (the "Paperclip Finans" API V2 token in Security Center), `financeGuides.appsflyer.menu` (Security Center from the account menu at the top right, AppsFlyer API tokens; from the agent-integrations catalog), `a3`, `a4`, the ROI360 note | as Adapty with "AppsFlyer uygulama kimliği" before "Ekle ve bağla", and `a5` (the second app picks the same vault entry) |

A service without a guide shows none (manual and internal sources need no connection). AdMob and DigitalOcean got
theirs with their sources (2026-12-01), as data only (one entry and its strings each) with `marketing: false`, which
keeps a guide out of the marketing room (DigitalOcean is a server cost, AdMob company income), so neither is offered
there as an optional connection, and the room's owner cards (`ownerSourceCards` in `room-info-model.ts`) leave a source
of such a service out too; their steps are listed with the screens (§11.1).

**Where the guide shows.** In "Kaynak ekle" (`AddSourceDialog.tsx`), under the service choice, for the chosen service,
readable before anything is added (the dialog scrolls; reading it sends nothing). In the marketing room's "Bilgiler" tab
on every optional connection (below). In a connection card's money block (`FinanceDecisionBlock.tsx`, §10.7), whoever
asked. A person's card also names it in its technical details ("Nasıl bağlanır: Finans › Kaynaklar › Kaynak ekle ›
{servis} › "Nasıl bağlanır?"").

**Optional, never a warning.** A marketing service the company has not connected is an optional connection: in the
room's "Bağlantılar ve veriler" (`room-info-model.ts`, `RoomConnectionsBlock.tsx`) a neutral card "İsteğe bağlı · bağlı
değil" replaces the "Eksik: …" card, for each service with a guide marked `marketing` (Adapty, Apple Ads, AppsFlyer) that
the viewer sees no source of (`optionalServiceCards`, nothing claimed while a card's service is unknown), and a source
of such a service that is stored `not_connected` reads the same way instead of its status pill. Each says connecting is
optional and carries "Nasıl bağlanır?"; owners get "Bağla" (Kaynaklar with `?add=<service>`, which opens "Kaynak ekle"
on that service once and drops the parameter, or the source's own flow), marketing deciders "Bağlanmasını iste"
(below). Nothing about a connection nobody started raises a warning, a count or a red state: the attention list and
`GET /access` counts never counted `not_connected` (§4.1.4, §7.2), Kaynaklar's "Bağlı değil" tile and pill are neutral,
and Kurulum's sources step waits only on a started connection that does not work yet (`setup.sourcesWaiting`,
§6.2.2): with nothing connected it reads "İsteğe bağlı" and counts as done, so no company has to connect a source to
finish the setup (before, the step waited for at least one source, all connected). A marketing decider's AppsFlyer
sources come from `GET /attribution` (Getiri lists only money sources), so the room no longer offers AppsFlyer while it
works, and shows its table to deciders too; a failed read is said and no AppsFlyer card is claimed meanwhile.

**People ask; the owners are told** (§6.3.6, §10.5). "Bağlanmasını iste" sends `POST /connection-requests` with the
service, and the product when the viewer's read names one (a decider's Getiri sources name none; their AppsFlyer
sources do). The owners get the "Erişim ve güvenlik" card in the Decision Center and Kararlarım, with who asked, the
service and product, that connecting is optional and the guide. The button says "İsteniyor…" while it sends, then
"İstendi: …"; a request someone already opened (409 `connection_request_open`) reads as a status, not a failure; a
connection made meanwhile (409 `source_already_connected`) says so; any other refusal is said with its reason and the
button stays. Owners never ask (403, they connect directly); agents keep their own rules.

---

## 8. Server pull scheduler and the Adapty provider

The daily Adapty pull follows `rules/sleep-aware-background-work.mdc` and `rules/runtime-dependency-boundaries.mdc`:
one fork queue on the shared delivery-work coordinator, durable per-source deadlines in `business_data_sources`, no
`setInterval`, no heartbeat-tick duty, and nothing scheduled while no source is connected.

### 8.1 Files

| File | Owns |
|---|---|
| `server/src/services/business-finance/pull-schedule.ts` | Pure functions: `nextDailyPullAt`, `businessPullRetryAt`, `pullWindows`, `regularPullFrom`, `backfillProgress` (the card's "183 günün 41'i"; since round 6 it leaves a re-read gap's unread days out, §7.2), and for the re-read `pullOutageGap` (round 6: the gap's `{ from, to }`; `pullOutageGapFrom` stays as its wrapper) and `pullResendFrom` (round 5: an outage longer than 92 days), `nextResendFrom` and `resendProgress` (§8.4). Also the §8.5 failure table (`businessPullFailure`, `businessPullFailureShowsError`, the `BusinessPullError` class), the stored Turkish messages `BUSINESS_SOURCE_ERROR_MESSAGES`, and the provider contract (`BusinessPullProvider`, `BusinessPullWindowInput`, `BusinessPullFetcher`). No database imports. |
| `server/src/services/business-finance/pull-work.ts` | `registerBusinessFinancePullWork(coordinator, service)`: the coordinator wiring only (`BUSINESS_PULL_RETRY_MS`, `BUSINESS_PULL_OVERDUE_CLAMP_MS`). |
| `server/src/services/business-finance/pull-service.ts` | `businessFinancePullService(db, opts)` → `{ runDue, nextDeadline, claimNextDue, pullOne }`: claim, pull, write, the eligibility predicate `businessPullEligible` and its SQL twin `BUSINESS_PULL_PENDING_SQL`. Options (tests): `now`, `fetcher`, `resolveKey`, `providers`, `sourcesPerPass`, `passBudgetMs`, `leaseMs`, `requestBudget`, `claimTimeoutMs`. |
| `server/src/services/business-finance/pull-notifications.ts` | `notifyBusinessPullSchedule(tx)` = `notifyDeliveryWork(tx, DELIVERY_QUEUES.businessFinancePulls)`. |
| `server/src/services/business-finance/providers/adapty.ts` | The Adapty protocol (§8.8): the request bodies, parsing and the mapping to rows. Returns a `NormalizedBusinessBatch`; shared code never sees Adapty payloads (rules/module-boundaries.mdc). `readAdaptyDayTotals` is the "Dene" read. It re-exports the public names of the two files below, so importers use this file only. |
| `server/src/services/business-finance/providers/adapty-http.ts` | The transport, split out in round 3: the process-wide request spacer (§8.8.6), the POST with its timeouts and its one in-claim retry, the bounded body read (2 MB) and the error classification (§8.8.4, §8.8.5). |
| `server/src/services/business-finance/providers/adapty-tax.ts` | The store tax and commission arithmetic (§3.2, §8.8.2), split out in round 3: the per-country derivation and the spread of a day's tax over its cells. Pure, on money units. |
| `server/src/services/business-finance/ingest.ts` | The batch writer (§6.6), with the device re-read cursor (§6.6.8). Its validation and plan (§6.6.3–§6.6.5, §6.6.9) are in `ingest-plan.ts`, which reads no database. |
| `server/src/services/business-finance/source-credentials.ts` | The pull-time key read `resolveBusinessSourceKey(db, source, reader?)` (§7.3; the read side was built with the pull), the binding constants the cards share, and the vault side of key entry (`listBusinessSecretOptions`, `saveBusinessSourceKey`, `releaseBusinessSourceKey`, added in round 2). It builds its own refusals, so the pull worker's import chain stays free of route and access helpers; the transactions, queue notices and activity rows of key entry are in `source-actions.ts` (§6.2.5). |
| `server/src/services/business-finance/fx.ts` | `rateFor` and `ratesForDays` (§3.5), used by the batch writer. |
| `server/src/services/business-finance/pull-returns.ts` | Phase 2 (round 10): the returns reads' campaign list (`loadBusinessReturnsCampaigns`), the day's plan with its durable markers (`loadBusinessReturnsItems`), the per-process day progress (`createBusinessReturnsProgress`) and the batches with what each replaces (`businessReturnsBatches`, `BUSINESS_RETURNS_COHORT_REPLACES`, `BUSINESS_RETURNS_FUNNEL_REPLACES`), §8.8.2. Round 13 (decision D) adds the owner's re-pull requests (`loadBusinessReturnsRereads`, `BUSINESS_RETURNS_REREAD_REQUESTS`), markers that count only when read after them or after a screen's `mapped_at`, and the progress's per-item `readSince`; `pull-schedule.ts` gains `businessReturnsReadAfter`, `businessReturnsItemReadAfter` and the screens' `heldFrom`. |
| `server/src/services/business-finance/providers/adapty-returns.ts` | Phase 2 (round 10): `adaptyReturnsReader` (the `BusinessPullReturnsReader` of the cohort and funnel reads, one request each through the process spacer; since round 11 also its optional `screenRevenue` read), `adaptyFunnelMeasures` and `adaptyReadableCampaignKey`. Not re-exported from `providers/adapty.ts`, which would make an import cycle. The pull service's default provider is `{ ...adaptyPullProvider, returns: adaptyReturnsReader() }`. |
| `server/src/services/business-finance/campaign-links.ts` and `source-lock.ts` | Round 11 (decision 3): which campaign or screen an Adapty row belongs to (`resolveAttributedCampaigns`, `resolveSourceScreens`) and the re-link of rows already written (`reconcileBusinessAttributionKeys`), §6.6.6; `source-lock.ts` holds the batch writer's per-source lock, `lockBusinessSourceForIngest`, which `ingest.ts` re-exports. |
| `server/src/services/business-finance/pull-long-term.ts` | Phase 3 (round 14): the long-term cohort reads of a claim (`businessLongTermReturnsPlan`, `loadBusinessLongTermItems`, `businessLongTermFloor`, `businessLongTermHeldKey`, and since round 15 `isBusinessLongTermItem`, which tells the pull a long-term read from a phase-2 one; constants `BUSINESS_LONG_TERM_COHORT_AGES` [60, 120, 180, 270, 365], `BUSINESS_LONG_TERM_FIRST_AGE` 120, `BUSINESS_LONG_TERM_FLOOR_MARGIN_DAYS` 2, `BUSINESS_LONG_TERM_APP_KEY` `"app"`), §8.8.2. The reader contract (`pull-schedule.ts`) gains `appCohorts?` and `campaignCohorts`' `ages?`; a cohort item's `campaignKey` may be null (the app's every install) and carries `ages?`, with the keys `app:<from>:<to>` and `cohort:<key>:<from>:<to>:long`; `providers/adapty.ts` builds a cohort body without `attribution_campaign` (scope `all` rows), and `adaptyReturnsReader({ longTerm })` adds `appCohorts`. |
| `server/src/services/business-finance/providers/appsflyer.ts`, `appsflyer-http.ts`, `rfc4180.ts` | AppsFlyer (2026-11-30, §8.9.4): the protocol (report URL, strict CSV header, media source → channel, app list, the provider with `reportTimeZone`, `claimRequestBudget` and `minWindowDays`, the "Dene" read), the transport (the GET, the redirect followed by hand without the token, bounded reads, classification) and the RFC 4180 reader. `pull-schedule.ts` gains the provider contract's optional `reportTimeZone`, `claimRequestBudget`, `minWindowDays`, the window input's `appId` and `widenPullWindows`; `pull-service.ts` registers `appsflyer` and applies them. |
| `server/src/services/business-finance/ingest-attribution.ts`, `attribution.ts` | AppsFlyer (§8.9.5, §8.9.7): the batch writer's attribution rows and the `GET /attribution` read. |
| `server/src/services/business-finance/providers/provider-http.ts` | AdMob and DigitalOcean (2026-12-01): the transport both JSON providers share: one request with a timeout and no redirect followed (`redirect: "manual"`, so a redirect is an unexpected answer), the bounded body read, the JSON parse, the wait before the next try (`Retry-After` in seconds or as a date, else DigitalOcean's `ratelimit-reset`) and `ProviderShapeError`, which carries only the names an odd answer held (`seen`). Each provider classifies its own answers; nothing here logs. |
| `server/src/services/business-finance/providers/google-oauth.ts`, `admob.ts` | AdMob (§8.10): Finance's own Google OAuth (the sign-in URL, the code exchange that keeps only the refresh token and the granted scopes, the access-token refresh, the credentials JSON v1) and the AdMob protocol (the report body and its strict parse, micros to cents, the provider with `reportTimeZone` and `claimRequestBudget`, the "Dene" read). |
| `server/src/services/business-finance/providers/digitalocean.ts` | DigitalOcean (§8.11): the invoice list, an invoice's or the preview's items summed for the chosen projects, the provider with `monthAlignedWindows`, the preview's once-a-day memory and the "Dene" read with its scope probe. `pull-schedule.ts` gains the window input's `sourceId` and `projectNames`, `BusinessPulledBatch` (a batch with an optional `replaces` and `proof`), the provider flag `monthAlignedWindows` and the pure `monthAlignPullWindows` (§8.4); `pull-service.ts` registers `admob` and `digitalocean`, aligns the windows, forwards `replaces`, merges a window's `proof` into `scope_proof` and lets a month-aligned provider's regular months move the backfill cursor. The review fixes (`f0cff5d47d`) add the provider flag `readsFromHistoryStart` (both providers set it), the pure `clipPullWindowsToHistory` and the `historyFrom` bound of `monthAlignPullWindows` (§8.4). |
| `server/src/services/business-finance/google-oauth-flow.ts`, `source-tests.ts`, `source-coverage.ts` | AdMob and DigitalOcean (§8.10.2, §8.10.3, §8.11.3, §8.10.5, §8.11.5): the pending Google sign-ins with the start and the callback; the two "Dene" reads and their card proofs (`serverSourceProofOf`); one record per money (`assertEntryNotCovered`, `loadBusinessManualOverlap`, `loadBusinessCoveredRecurringKeys`). |
| `server/src/services/business-finance/long-term-reads.ts` | Round 15 (decision 2): the state of a source's long-term reads, kept apart from its status: `recordBusinessLongTermReadFailure` (the activity row `business_finance.long_term_read_failed`, `BUSINESS_LONG_TERM_READ_FAILED_ACTION`), which `pull-service.ts` calls in the claim's outcome transaction, and `loadBusinessLongTermReads`, the view's `reads` (§6.5, §8.8.2). |

### 8.2 Durable state and the pending-work predicate

The schedule columns are on `business_data_sources` (§2.3.8): `pull_local_time`, `next_pull_at`, `failure_count`,
`last_attempt_at`, `last_success_at`, `last_data_day`, `backfill_from`, `backfill_cursor`, `lease_token`,
`lease_expires_at`. One predicate, used by the claim, the deadline query and the idle-sleep blocker:

```ts
export const businessPullEligible = () => and(
  eq(businessDataSources.mode, "server_pull"),
  isNotNull(businessDataSources.nextPullAt),
  isNull(businessDataSources.archivedAt),
  ne(companies.status, "archived"),             // paused companies keep pulling: revenue flows while agents are paused
  isNotNull(businessFinanceSettings.enabledAt),
);
export const BUSINESS_PULL_PENDING_SQL = `SELECT 1 FROM business_data_sources s
  JOIN companies c ON c.id = s.company_id JOIN business_finance_settings f ON f.company_id = s.company_id
  WHERE s.mode = 'server_pull' AND s.next_pull_at IS NOT NULL AND s.archived_at IS NULL
    AND c.status <> 'archived' AND f.enabled_at IS NOT NULL`;
```

A test checks that both select the same rows over a mixed fixture.

### 8.3 Registration and the pass

```ts
// pull-work.ts
export const BUSINESS_PULL_RETRY_MS = 60_000;          // infrastructure failure and drain fallback
export const BUSINESS_PULL_OVERDUE_CLAMP_MS = 5_000;
export function registerBusinessFinancePullWork(
  coordinator: Pick<ReturnType<typeof createDeliveryWorkCoordinator>, "register">,
  service: { runDue(signal: AbortSignal): Promise<void>; nextDeadline(): Promise<number | null> },
) {
  let requested = 0, completed = -1, nextDeadline: number | null = null;
  return coordinator.register(DELIVERY_QUEUES.businessFinancePulls, {
    retryMs: BUSINESS_PULL_RETRY_MS,
    pausePassiveMaintenance: true,
    onSettled: () => { requested++; },                 // a producer commit is retained until a pass completes
    async run(signal) {
      const generation = requested;
      await service.runDue(signal);
      if (signal.aborted) return;
      const at = await service.nextDeadline();         // throws → the coordinator retries at retryMs
      if (at !== null && !Number.isFinite(at)) throw new Error("Invalid finance pull deadline");
      nextDeadline = at === null ? null : at <= Date.now() ? Date.now() + BUSINESS_PULL_OVERDUE_CLAMP_MS : at;
      completed = generation;
    },
    hasPending: async () => false,                     // never SQL here
    nextRunAt: () => completed !== requested ? Date.now() + BUSINESS_PULL_OVERDUE_CLAMP_MS : nextDeadline,
  });
}
```

- Wiring in `server/src/index.ts` right after `skillSourceSync.start(deliveryWork);` (built at line 1384), without
  awaiting `ready` (the first pass may call Adapty for overdue sources; readiness must not wait for it):
  `registerBusinessFinancePullWork(deliveryWork, businessFinancePullService(db as any));`
- **One pass** (`runDue`): up to 20 sources and 5 minutes. For each: `claimNextDue(now, token)` selects the earliest
  eligible row with `next_pull_at <= now` and a free or expired lease, then claims it with a guarded update that sets
  `lease_token`, `lease_expires_at = now + 10 min`, `last_attempt_at` (the application clock is passed into SQL,
  never `now()`). `pullOne` resolves the key once (§7.3, system context), runs the provider for the claim's windows
  (§8.4) with at most 60 requests (a window is never split across claims), then:
  - **success write**: one transaction locks the source (the §6.6.6 advisory lock, then `FOR UPDATE`); when the
    lease token no longer matches or `next_pull_at` is null (disconnected meanwhile) the result is dropped; else
    `ingestBusinessBatch` for each window, then `failure_count = 0`, `status_code = null`, `last_error = null`,
    `connection_status = 'connected'`, lease cleared, backfill cursor advanced, and `next_pull_at` = `now` when windows
    remain, else `nextDailyPullAt(settings.timeZone, pull_local_time, now)` from fresh settings. No notify from the
    worker's own writes.
  - **failure write**: guarded by the lease token: `failure_count + 1`, `status_code`, mapped `last_error`, lease
    cleared, `next_pull_at = businessPullRetryAt(failure, failureCount, now)`; a permanent failure or refused data
    (`businessPullFailureShowsError`, §8.5) also sets `connection_status = 'error'` and logs
    `business_finance.source_error` once per transition into it.
  - **abort** (shutdown): release the lease, keep `failure_count`, set `next_pull_at = now`.
- **Deadline**: `SELECT min(greatest(next_pull_at, CASE WHEN lease_token IS NOT NULL THEN lease_expires_at END))`
  over eligible rows. No eligible row → `null` → no timer and no further SQL.

Decided in the build, 2026-11-28:

- A source is claimed at most once per pass: a claim with windows left continues on the next pass after the 5-second
  clamp (§8.4), instead of being claimed again in the same pass. The guarded claim update is retried up to three
  times when another worker wins the row.
- A lease row with a token but no expiry counts as free (every claim sets both), so inconsistent data cannot make the
  deadline query clamp-loop.
- Each claim's provider calls stop after 8 minutes (`BUSINESS_PULL_CLAIM_TIMEOUT_MS`, below the 10-minute lease), so a
  slow provider cannot outlive its lease; the timeout fails as `provider_unavailable`. An error the provider did not
  classify fails as `response_shape` and is logged with the source id and code only. A server-pull service without a
  provider fails as a permanent `bad_request`.
- A claim whose later window fails still writes the windows fetched before the failure, in the same transaction as
  the failure fields (the backfill cursor advances for them). When the batch writer refuses a window, nothing of the
  claim is written and the refusal is mapped as §8.5 shows.
- The success write also sets `connected_at = now` when the source was not `connected` before.

**Phase 2 returns reads** (round 10; decided in the build, the schema being final: no deadline or cursor of their
own). After a claim has pulled every one of its windows, it spends the rest of the same 60-request budget on the day's
returns reads (§8.8.2), one request each (`requestsPerRead` 1) through the process-wide 550 ms spacer. No read starts
past `BUSINESS_PULL_RETURNS_TIME_BUDGET_MS` (4 minutes, at most half the claim timeout) into the claim. Reads that do
not fit continue on the next pass after the 5-second clamp, but only when the claim made at least one read, so a claim
never loops without progress. They use the source's stored deadline, so a source that is not connected is never read.
They follow `BUSINESS_FINANCE_FEATURES.returns` (the service's `returnsReads` option defaults to it, and a test may set
`returnsTimeBudgetMs`); the outcome gains an optional `returns: { reads, left }`. A failed read fails the claim with its
code, keeping the windows and the earlier reads, and goes last on the next claim; a returns batch the writer refuses is
rolled back in its savepoint and fails the claim with the mapped code (`response_shape`, Hata at the 6-hour cap).
Progress within a day is kept per source in the process, so passes never repeat a read; after a restart the stored
deadline and the durable markers (the day-60 cohort rows and the funnel's `installs` rows) rebuild the day, and only the
recent re-reads run again (with several server replicas some reads would repeat; the fork runs one process). Nothing
new triggers, waits or keeps the instance awake: the reads exist only inside claims of eligible sources, so §8.7's
quiet condition is unchanged.

### 8.4 Windows and backfill

`pullWindows({ asOfDay, lastDataDay, backfillFrom, backfillCursor, resendFrom?, oldestDay? })` returns the claim's
windows in order:

1. **Regular**: `to = asOfDay`; `from = asOfDay − 6`, or `lastDataDay + 1` when that is earlier (an outage), never
   more than 92 days back; split into chunks of at most 31 days, oldest first. Today's partial day is never pulled.
2. **Resend** ("Şu günden yeniden çek", and since round 5 the older days of an outage, after the regular window):
   `[pullResendFrom, regularFrom − 1]`, **oldest first**, in chunks of the same size (31 days), never starting before
   `oldestDay` (the pull passes `UTC today − 400`, the batch writer's window limit, §6.6.4). `pullResendFrom` is the
   earlier of the owner's `resendFrom` and `pullOutageGapFrom`: `lastDataDay + 1` (never before `oldestDay`) when the
   capped regular window starts after it, else null. Empty when that day lies inside the regular window, which
   re-reads those days on every pull anyway.
3. **Backfill** (after the resend windows), newest to oldest: the next chunk ends at
   `(backfillCursor ?? regularFrom) − 1` and starts at `max(backfillFrom, end − 30)`; finished when the cursor reaches
   `backfillFrom`. Progress = days from the cursor to `asOfDay`, less a re-read gap's unread days (round 6, §7.2), ÷
   days from `backfillFrom` to `asOfDay`.

When the request budget ends with windows left, `next_pull_at = now`, and the 5-second overdue clamp continues on the
next pass. Phase 1a uses 10 requests per window whatever its length (`ADAPTY_REQUESTS_PER_WINDOW`, §8.8.2), so the
60-request claim budget (`BUSINESS_PULL_REQUEST_BUDGET`) covers six windows. There is no per-day fallback: Phase 0
confirmed the series shape, every Adapty window is a 31-day chunk at most, and `pullWindows` keeps a smaller chunk size
only as an option (`maxWindowDays`, 1 to 31).

**Month-aligned windows** (DigitalOcean, 2026-12-01, §8.11.4). A provider with `monthAlignedWindows` books one row per
month, so after `pullWindows` the claim's windows pass through `monthAlignPullWindows(windows, { asOfDay, oldestDay })`
(pure, `pull-schedule.ts`): each window becomes the months it touches, from the month's 1st to its last day or
`asOfDay`, whichever is earlier; the regular windows also take the month before `asOfDay`'s month, so it is re-read
every day until its invoice comes (an invoiced month reads the same total again and writes nothing); a month is planned
once, the first window's kind winning; regular and resend months run oldest first and backfill months newest first, so
the backfill cursor (the oldest first day fetched) and the re-read cursor (the first unread resend window's first day)
stay first days and never skip a month; months whose 1st lies before `oldestDay` (UTC today − 400) are dropped. Because
regular months reach below the regular window, a month-aligned provider's regular windows also move the backfill
cursor (`pull-service.ts`, only once `backfill_from` is set). AdMob (§8.10.4) keeps the ordinary windows, in Los Angeles
days (its `reportTimeZone`), at most 14 a claim.

**History start** (AdMob and DigitalOcean, review fixes `f0cff5d47d`). A provider with `readsFromHistoryStart` owns its
money from the source's `backfill_from` (§8.10.5, §8.11.5), so the claim reads nothing before it: not the regular week,
an outage gap or a re-read, and not DigitalOcean's previous month. The pull passes `backfill_from` as `historyFrom` to
`monthAlignPullWindows`, which plans no month before that day's month, and for other providers clips the windows with
the pure `clipPullWindowsToHistory(windows, from)` (a window that ends before the day is dropped, one that starts before
it starts at it; without a history start nothing changes). So a source never books a day it does not cover, and days
the owner may still have typed by hand before the history start stay theirs.

**Outage longer than 92 days** (round 5, review finding #2). Before, the days from `lastDataDay + 1` to
`asOfDay − 92` were never read: the backfill reads only below its cursor, and the regular windows moved
`last_data_day` past them, while the card showed full coverage. Now the claim plans them as resend windows (above),
passes its re-read start (`pullResendFrom`) to `nextResendFrom`, and its outcome write keeps the gap in `resend_from`
until every day of it was read (later passes continue at once, `next_pull_at = now`). A claim that opens the re-read
for a gap, or moves it back to one, logs `business_finance.resend_requested { sourceId, from, to }` as system
`business-finance-pull` in the outcome transaction, so the card's re-read progress starts at the gap; `to` (round 6,
decision 6) is the gap's last day, the day before the capped regular window (`pullOutageGap`), so the card does not
count the gap's unread days as covered (§7.2). A claim whose batches the writer refuses passes no gap (nothing is
written, and the next claim finds the gap again). With no column for a gap's end (only the activity row names it, for
the card), the resend windows of later claims run up to `regularFrom − 1` and read again some days the regular windows
already read (once per outage; correct, only wasteful).

**Re-read cursor.** A re-read of months needs several claims (with the 60-request budget a claim takes the regular
window and five 31-day resend windows), so `resend_from` is a cursor: it always names the oldest day not read again
yet. `nextResendFrom({ resendFrom, windows, fetched })` (pure; `resendFrom` is the claim's re-read start) gives the
cursor after a claim that pulled the first `fetched` of its `windows`: the first unread resend window's first day; null
once every resend window was read (and, when there were none, the regular window too); unchanged when the claim
planned or read nothing. Both outcome writes (success and failure, §8.3) store it **explicitly after the batches**; they
are the only writers of a server pull's cursor, because the batch writer moves `resend_from` only for device batches
(§6.6.8). The writes are fenced by the lease token like the rest of the outcome. When `resend_from` or `backfill_from`
changed while the claim ran (the owner asked for a re-read or activated a new range meanwhile), a success sets
`next_pull_at = now`; when `resend_from` changed, the stored value is the earlier of the owner's day and the claim's
cursor (round 5: before, the owner's day, which could drop an outage gap the claim still held; the result differs
only then). The source card's progress is `resendProgress({ asOfDay, resendFrom, startedFrom })`: `startedFrom` is
the newest `business_finance.resend_requested` day at or before the cursor (the asked day, or an outage gap's or owed
days' first day from a system row; the cursor alone cannot tell where the re-read began), `doneDays` = days from it to
the cursor, `totalDays` = days from it to `asOfDay`. A device source's cursor is moved by the batch writer: a batch that
skips owed days opens it at the first of them (round 5, D1), each accepted chunk whose window covers it moves it to the
day after the chunk, and the chunk that reaches the device's yesterday clears it (§6.6.8), so the same progress grows
as the device sends.

`nextDailyPullAt(timeZone, localTime, after)` (local pure helper with `Intl.DateTimeFormat(…, { hourCycle: "h23" })`,
not an import of `routines.ts`): the first instant strictly after `after` whose wall clock reads `HH:MM` in the zone.
It is computed from now, not from a missed slot: a server down at 07:00 pulls once at startup and next at tomorrow's
07:00. The 04:00–10:59 limit on `pull_local_time` avoids daylight-saving gaps. Istanbul is UTC+3 all year, so 07:00
local is 04:00 UTC.

### 8.5 Failure classes and backoff

```ts
export type PullFailure = { permanent: boolean; capImmediately?: boolean; retryAfterMs?: number; code: SourceErrorCode; message: string };
export function businessPullRetryAt(f: PullFailure, failureCount: number, now: Date): Date | null {
  if (f.permanent) return null;                                     // stop until the owner reconnects or a test passes
  if (f.capImmediately) return new Date(now.getTime() + 6 * 3_600_000);
  const backoff = Math.min(6 * 3_600_000, 5 * 60_000 * 2 ** Math.min(failureCount, 7));
  const delay = typeof f.retryAfterMs === "number" && Number.isFinite(f.retryAfterMs)
    ? Math.max(backoff, Math.min(24 * 3_600_000, f.retryAfterMs)) : backoff;
  return new Date(now.getTime() + delay);
}
```

| Class | Cases | Code |
|---|---|---|
| Permanent (`next_pull_at = null`, status `error`) | HTTP 401/403; secret missing, inactive, unbound or shared; currency or time-zone lock broken; expired credential; a service with no provider; since 2026-11-30 an app the token's account does not hold (HTTP 404, AppsFlyer and since 2026-12-01 AdMob); since 2026-12-01 Google's `invalid_grant`, `invalid_client` or `unauthorized_client` (an AdMob token refresh; a 400 that is not `bad_request`) and an AdMob vault value that is not the credentials JSON; in DigitalOcean's "Dene" only, a chosen project the invoice items do not carry and a token that can read Droplets | `auth_rejected`, `secret_missing`, `secret_inactive`, `binding_missing`, `secret_shared`, `currency_changed`, `timezone_changed`, `credential_expired`, `bad_request` (no provider only), `app_not_found`, `project_not_found`, `scope_too_broad`. The device-only check codes are listed as permanent too, so an unexpected use cannot loop. |
| Transient (5, 10, 20, 40, 80, 160, 320 min, then 6 h; `Retry-After` honored up to 24 h, since 2026-12-01 DigitalOcean's `ratelimit-reset` when it sends no `Retry-After`) | HTTP 429, 5xx, network errors, timeouts (the 8-minute claim timeout too), a key read that failed, a missing exchange rate | `rate_limited`, `provider_unavailable`, `key_read_failed`, `fx_rate_missing` (shows Hata while it is retried) |
| Straight to the 6-hour cap, status `error` while retried | HTTP 400/422, unknown response shape (and any error the provider did not classify), body over the limit | `bad_request`, `response_shape`, `response_too_large` |
| Batch-writer refusal (nothing of the claim is written) | `currency_changed`, `timezone_changed` → permanent; `fx_rate_missing` → transient; `source_scope`, `ingest_rows_invalid` → `response_shape` (a provider bug); `business_finance_disabled`, `source_not_accepting`, `not_found` → the lease is cleared and no failure is counted | as mapped |
| Infrastructure | the database throws in `runDue` or `nextDeadline` | the coordinator retries at 60 s; expired leases are reclaimed |

Decided in the build, 2026-11-28: refused data shows Hata while it keeps its retry timing
(`businessPullFailureShowsError`: permanent, capped, or `fx_rate_missing`), because §3.5, §6.6.3, §7.2 and §8.8.4 say
the source shows Hata and the card reads only `connection_status`; §8.3 named only permanent failures.
`key_read_failed` is transient (it had no class). The stored `last_error` texts are generic Turkish messages
(`BUSINESS_SOURCE_ERROR_MESSAGES`: cause and next step, never a key, header, URL or body); the UI shows its own
`finance.json` text for the code.

### 8.6 Producers that notify

Every write that makes a source eligible, moves its deadline earlier or cancels it calls
`notifyBusinessPullSchedule(tx)` **before** the write, in the same transaction:

| Producer | Write |
|---|---|
| `POST /sources/:id/connect` (since 2026-12-01 also AdMob's Google callback, which saves through the same `connectBusinessSource`) | `next_pull_at = null` (a stale deadline is dropped), lease cleared |
| `POST /sources/:id/test` passing on an `error` source | `connected`, `next_pull_at = now` |
| `POST /sources/:id/activate` | `connected`, `next_pull_at = now`, backfill set |
| `POST /sources/:id/pull-now` | `next_pull_at = now` (409 while leased, so the pull's own write cannot overwrite it) |
| `POST /sources/:id/resend` on a server-pull source | `resend_from` (the earlier day), `next_pull_at = now`; not refused while leased: the pull's outcome write keeps the earlier of a day asked meanwhile and its own cursor and sets `next_pull_at = now` itself (§8.4). A device source's re-read has no server deadline and does not notify |
| `PATCH /sources/:id` with a changed `pullLocalTime` | a waiting daily pull (connected, `failure_count = 0`, `next_pull_at` in the future) moves to the new time; a due or overdue pull, a backfill in progress and a retry keep their deadline (`rescheduledDailyPull`, §6.2.2) |
| `PATCH /sources/:id` with new DigitalOcean `projectNames` on a working source (`f0cff5d47d`) | the source pauses: `setting_up`, `next_pull_at = null`, the lease cleared (§6.2.4) |
| `POST /sources/:id/disconnect` (server pull), source archive | `next_pull_at = null`, lease cleared (a device disconnect has no server deadline and does not notify) |
| `PUT /settings` with a changed `timeZone` | the waiting daily pull of each connected server-pull source of the company moves to the new zone, by the same rule; the others keep their deadline |
| `POST /enable`, `POST /disable` | eligibility changes |
| `server/src/services/companies.ts`: the status change in `update()` and `archive()` | one added line each, right after the existing `skillSourceSync` notify |
| the worker's own success and failure writes | no notify |

### 8.7 Upstream lines, idle sleep and the PR statement

| File | Change |
|---|---|
| `server/src/services/delivery-work-notifications.ts` | `businessFinancePulls: "business-finance-pulls",` in `DELIVERY_QUEUES` (`// Fork (finance):`). The coordinator test "leaves empty queues with no deadlines, timers, or periodic queries" covers it automatically. |
| `server/src/index.ts` | one registration line (above) |
| `server/src/services/idle-sleep-safety.ts` | `BUSINESS_PULL_PENDING_SQL` in `WORK_CHECKS` right after the skill-source entries, plus the import |
| `server/src/services/companies.ts` | two notify lines (§8.6) |
| `doc/idle-sleep-safety.md` | one line naming the blocker |

- The departments decision-escalation `setInterval` (`sweepDecisionEscalations` in `server/src/index.ts`) is out of
  scope for this module; it is not a precedent.
- Device sources have no server deadline (the device pushes); "Gecikti" and expiry are computed on read.
- PR statement (the rule's required fields): **trigger** — owner commits (connect, test re-arm, activate, pull now,
  re-read, pull time, time zone, disconnect, enable/disable, company status) notify `business-finance-pulls` before
  their write; the
  stored daily deadline drives every regular run. **Source of truth** — `business_data_sources` (`next_pull_at`,
  lease, `failure_count`, `pull_local_time`) and `business_finance_settings.time_zone`. **Pending-work predicate** —
  §8.2. **Next deadline and retry** — `min(greatest(next_pull_at, lease_expires_at))`; success sets the next local
  pull time; transient failures back off from 5 minutes to 6 hours honoring `Retry-After`; permanent failures set
  null; infrastructure failures retry at 60 seconds. **Quiet condition** — no eligible row means no deadline, no
  timer and no SQL; between two daily pulls there is one timer and no SQL. **Exception evidence** — Adapty's
  aggregated analytics have no push or replay feed; webhooks carry per-subscriber events, which plan §3.3 forbids;
  the owner asked for "her sabah"; pulling stops on disconnect, permanent error, module off and archived company.
  **Sleep** — the in-process deadline cannot wake stopped compute; the blocker is kept in `idle-sleep-safety.ts`;
  no sleep or cost claim is made from unit tests.
- Phase 2 (rounds 10 and 11) adds no trigger, deadline, timer or idle-sleep blocker: the returns reads (cohorts,
  funnel and screen revenue) run only inside claims of eligible sources, after their windows and within their request
  and time budget (§8.3), so the statement above and the quiet condition are unchanged.
- AdMob and DigitalOcean (2026-12-01) add none either: both are providers inside the same claims and deadlines. The
  pending Google sign-ins live in the router's memory with no timer (an expired one is dropped when the store is next
  used), and DigitalOcean's preview memory (one UTC day per source) is per process and read only inside claims.

### 8.8 The Adapty provider

#### 8.8.1 Protocol facts (measured in the account by Phase 0 part A, 2026-11-28; binding)

Sources: the Phase 0 data dictionary and Adapty report (VPN-1294 / VPN-1295; every request body and header there;
real figures stay in those documents) and Adapty's API reference. Facts:

- Endpoints, all `POST`: analytics `https://api-admin.adapty.io/api/v1/client-api/metrics/analytics/`, cohort
  `…/metrics/cohort/`, funnel `…/metrics/funnel/`.
- Headers: `Authorization: Api-Key <secret>`, `Content-Type: application/json`, `Adapty-Tz: <finance time zone>`.
  With the header the days are that zone's days (Istanbul: a day runs 21:00 → 21:00 UTC); **without it the days are
  UTC**; the dashboard's own time-zone setting does not apply to the API.
- Rate limit: **2 requests per second per app, shared by every key of that app** (the agents' own Adapty use draws on
  the same budget), plus a platform-wide cap, so a 429 can come below the app limit. Adapty's docs say the 429 carries
  **no `Retry-After`**: wait, then retry with exponential backoff. Phase 0's calls ran at least 0.65 s apart per app
  and every one answered `200`.
- Analytics body: `{ chart_id, filters, period_unit: "day", segmentation?, format: "json" }`. `filters.date` is
  `["YYYY-MM-DD", "YYYY-MM-DD"]` (both days included); other filters take arrays (`country: ["DE"]` with upper-case
  codes, `attribution_status: ["non_organic"]`). One chart and at most one `segmentation` per request, and there is
  **no `period` filter**: period × country takes one call per country. `date_type: "profile_install_date"` returns the
  same numbers as the purchase date on `trials_new` and `subscriptions_new`: install-date counts come from the funnel.
- Analytics answer: `data` keyed by metric. Money charts (`revenue`, `refund_money`) answer in `data.revenue` (the
  customer price **with tax**), `data.proceeds` (after the store commission, tax still in) and `data.net_revenue` (after
  commission and tax), all USD (Adapty converts). Count charts (`subscriptions_new`, `subscriptions_active`,
  `subscriptions_expired`, `trials_new`, `refund_events`, `installs`) answer in `data.common`. Each metric object has
  `value` (the range total; for `subscriptions_active` the **last day**, not a sum), `unit` and `data`: a list of
  series `{ type, title, values: [{ x, y }] }`. `x` is the local start of the day with its offset
  (`2026-11-01T00:00:00+0300` under Istanbul). An unsegmented chart has one series; a segmented chart has one series
  per segment plus `type: "total"`. Only the point's number key (`y`) is not named in the Phase 0 record; the parser
  reads `value` when `y` is absent.
- Money meaning: refunds are **already deducted in all three** money fields, on the refund day, so a day (or a
  country-day) can be negative. `refund_money` gives the refunded amounts in the same three fields, positive, dated on
  the refund day; they are inside `revenue` already and are never subtracted again. Customers paid = `revenue` +
  `refund_money`'s `revenue`.
- Store tax and commission: **no field**. Per country (`segmentation: "country"`; `type` = the upper-case ISO code,
  `title` = the name): tax = `revenue × (1 − net_revenue ÷ proceeds)`, commission = `revenue − tax − net_revenue`.
  Exact because Adapty applies one tax rate per country (it matched Adapty's webhook tax to the cent for one app);
  Adapty takes the commission on the price without tax and picks its rate by store country, purchase date and
  subscription age. The tax is Adapty's own estimate, so Apple's payout can differ slightly (month close, phase 3).
- `segmentation: "period"`: series `Trial` (always 0), `Activation` (the first payment, trial conversions included),
  `Renewal 1` … `Renewal 5`, `Renewals 6+` (the labels are in `title`; `type` is 0–7). A refund is subtracted inside
  the period of the refunded payment.
- `segmentation: "attribution_status"` (and the same filter key): `non_organic` = from ads (it carries an
  `attribution_campaign`), `organic` and `No Data` = without ads. `attribution_source: apple_search_ads` alone is not
  enough: Adapty gives that source to organic installs too.
- `attribution_campaign` carries the **Apple Ads campaign id** (Adapty's own Apple Ads link), with no name, country or
  spend; names and spend come from the device pack. `business_campaigns.attribution_key` = that id. Adapty also lists
  `1234567890` (Apple's test value, installs only): it is never a campaign.
- Cohort body (one call per campaign; the cohort call has no segmentation): `{ filters: { date: <install range>,
  attribution_campaign: [<id>] }, period_unit: "day", period_type: "days", renewal_days: [7, 14, 21, 30, 45, 60],
  value_type: "absolute", value_field: "revenue", accounting_type: "net_revenue", format: "json" }`. Answer: `data[]`
  with one segment per install day (`segment_start_date`) plus `type: "total"`; each segment's `values[]` has one entry
  per `period` = the day number (7, 14, … 60, then one per day up to today), cumulative, with `revenue_usd`,
  `proceeds_usd` and `net_revenue_usd` **whatever `accounting_type` says**, `subscribers` and
  `currently_active_period`. A day-N value is final only N full days after the install day
  (`currently_active_period: false`); periods not started yet are left out; values can still fall later (refunds).
- Funnel body: `{ filters: { date: <install range> }, show_value_as: "absolute", segmentation: "attribution_campaign",
  format: "json" }`. Answer: `data[]`, one series per campaign (`title` = the id) plus `type: "total"`; steps
  `Install`, `Paywall displayed`, `Trial`, `Paid`, `2 Period` … (`values[].title`, `values[].value`). Recent install days
  are still open (trials convert later).
- Funnel shapes seen in production on 2026-12-04 (read-only diagnosis, Securefield): in a campaign series a step nobody
  of that series reached is titled generically, `-1 period`, `0 period` or `1 period` (value 0), in the place of
  `Paywall displayed`, `Trial` or `Paid`; every series still has the total series' steps in order. On the newest
  install day no series (the total included) has a `Paid` step. Some series are titled with a campaign name instead of
  its id (for example `UAE_AI_BASED`); they are not linked to a campaign (§6.6.6).
- Errors: 400 and 401 bodies `{ errors, error_code, status_code }`.

#### 8.8.2 Requests per pull window

Phase 1a, one window (`ADAPTY_WINDOW_REQUESTS` in `providers/adapty.ts`; every body has `filters.date: [from, to]`,
`period_unit: "day"`, `format: "json"`):

| # | Endpoint | Body | Normalized rows |
|---|---|---|---|
| 1 | analytics | `chart_id: "revenue"`, `segmentation: "country"` | the day's exact store tax (Σ countries) and its totals |
| 2 | analytics | `chart_id: "revenue"`, `segmentation: "period"` | revenue, proceeds, net revenue per day × kind |
| 3 | analytics | same, `filters.attribution_status: ["non_organic"]` | the ads part; without ads = #2 − #3 |
| 4 | analytics | `chart_id: "refund_money"`, `segmentation: "period"` | refunds per day × kind |
| 5 | analytics | same, `filters.attribution_status: ["non_organic"]` | the ads part of refunds |
| 6 | analytics | `chart_id: "subscriptions_new"`, `segmentation: "attribution_status"` | `new_paid_subscribers` by acquisition |
| 7 | analytics | `chart_id: "subscriptions_active"` | `active_paid_subscribers` (end-of-day snapshot, zeros kept) |
| 8 | analytics | `chart_id: "subscriptions_expired"` | `expired_subscribers` (the "lost" of §4.2) |
| 9 | analytics | `chart_id: "trials_new"` | `trials_started` |
| 10 | analytics | `chart_id: "refund_events"` | `refund_count` |

Ledger rows, per day × kind (`new` | `renewal`; none for an unknown period label) × acquisition (`ad` | `organic`),
never with a country (Adapty splits one dimension per request; §13.3 item 13):

- From #2–#5 each cell has exact revenue, proceeds, net revenue and refunds. `customers_paid = revenue + refunds`,
  `refunds = −refund_money` (Adapty already deducted it inside revenue; it is never subtracted again).
- The day's store tax comes from #1: the per-country tax of §8.8.1 (rounded once per country to whole cents, §3.2),
  summed; a country bucket the total series has and the countries miss is derived the same way. It is spread over the
  day's cells in proportion to each cell's own estimate (`revenue × (proceeds − net) ÷ proceeds`, exact for a single
  tax rate), in whole cents with the largest remainder, never above the cell's room for tax and commission (revenue −
  net revenue). The cell's commission is the rest of that room (less any refunds moved in, below). Each cell's four
  lines add up to its own net revenue, and the day's four lines to Adapty's: customers paid = revenue + refunds,
  tax = Σ countries, refunds = `refund_money`, commission = revenue − tax − net revenue.
- Signs: the ledger stores deductions negative (`_sign_check`). A refund-heavy cell (revenue below its net revenue,
  for example a refunded first payment on a day without first payments) carries no tax or commission line; its
  refunds line is lowered by the tax and commission the store gave back, and that much of the day's refunds moves to
  cells with commission room, so the day's refunds stay equal to `refund_money`. A day whose countries give a negative
  tax total (or more tax than the cells can hold) is clamped; every cell's identity still holds.
- Revenue the period split does not carry (the country total minus the period sum, beyond a few cents of rounding,
  for example a one-time purchase outside every period) becomes its own cell with no kind and acquisition `unknown`;
  a period sum above the country total fails the window.
- Zero amounts are left out (the window is authoritative, so a missing row reads as zero). Daily rows stay `estimated`
  until the month close (H7).

Cost: 10 requests per window whatever its length (up to 31 days); at the 550 ms spacer a window takes at least
5.5 seconds. The pull service's claim budget of 60 requests (§8.3) therefore covers six windows: the regular 7-day
window and five 31-day backfill chunks, so a 6-month backfill fits in two claims and a 12-month one in three. The
2 requests per second per app stay unreached: the spacer is process-wide (≤ 1.8 per second for every app together).

Phase 2 and 3 reads (exported from `providers/adapty.ts`, not part of a phase-1a window; since round 10 the phase-2
reads run inside the pull's claims, below):

| Function | Endpoint | Requests | Rows |
|---|---|---|---|
| `pullAdaptyCampaignCohorts({ request: { installFrom, installTo, attributionCampaign, country?, ages? }, asOfDay })` | cohort, `filters.attribution_campaign: [attribution_key]` (Apple's test id refused) | 1 per campaign and install range (`ADAPTY_COHORT_REQUESTS_PER_CAMPAIGN`) | cohort rows (scope `campaign`) for the final ages only, with `cohortWindow` |
| `pullAdaptyCampaignFunnel({ installFrom, installTo })` | funnel, `segmentation: "attribution_campaign"` | 1 per install range for every campaign (`ADAPTY_FUNNEL_REQUESTS_PER_RANGE`) | installs, trials, paid per campaign id (the source of `trials_started_by_install` / `new_paid_by_install` per install day when called per day) |
| (phase 2) | analytics per `adapty_screen`: `chart_id: "revenue"`, `filters.<screen_filter>: [external_id]` | 1 per screen and window | `screen_revenue_net` / `screen_revenue_gross` |
| (phase 3) | cohort, no campaign filter, ages 120–365, install window 400 days back | about 1 per month of installs | cohort rows (scope `all`) |
| (phase 3, as built) | cohort per campaign (`attribution_campaign`) and once for the app (no campaign filter), `renewal_days` [60, 120, 180, 270, 365], calendar-month install chunks from the floor to asOfDay − 120 | per month and age: campaigns + 1 | cohort rows (scope `campaign` and `all`), below |

With a few dozen campaigns per app, a daily cohort re-read of every maturing install window (one request per
campaign) plus one funnel call per open install day does not fit next to the regular window in one 60-request claim;
phase 2 must plan its own claim (or raise the budget) and keep the process-wide spacing.

**As built in phase 2** (round 10: `pull-schedule.ts`, `pull-returns.ts`, `providers/adapty-returns.ts`; round 11:
the screen revenue reads, `pullAdaptyScreenRevenue` in `providers/adapty.ts`). The reads share the claim's budget after
its windows (§8.3). A day's reads, in the order a claim takes them (`loadBusinessReturnsItems`):

1. **Screen re-reads** (decision 2 of round 11, `businessScreenReturnsPlan`): for each Adapty screen of this source
   that a Paperclip campaign's money settings name (`loadBusinessReturnsScreens`: `adapty_screen` rows with a
   `roadmap_item_id` of a `campaign` item), one analytics request over the campaign's days among the last 7
   (`BUSINESS_SCREEN_REREAD_DAYS`, the regular window's re-send), never past `asOfDay` or the campaign's end (its target
   date, else the day it was completed). The body is the `revenue` chart filtered by the screen
   (`{ chart_id: "revenue", filters: { date: [from, to], <screen_filter>: [external_id] }, period_unit: "day",
   format: "json" }`, `adaptyScreenRevenueBody`); each day of the range is written as `screen_revenue_gross` (the
   mapping's gross field, `revenue`) and `screen_revenue_net` (`net_revenue`), a day without a point at 0 and a
   refund-heavy negative day at 0 (a measure is never negative). One batch per day range, which replaces only those
   screens' two metrics (`businessReturnsScreenReplaces`, §6.6.4); its rows link to the source's own screen row
   (`resolveSourceScreens`, §6.6.6). They come first so the campaign money view's delivered days stay filled.
2. **Campaign reads** (`businessReturnsPlan`, round 10; constants `BUSINESS_COHORT_FIRST_FINAL_AGE` 7,
   `BUSINESS_COHORT_REREAD_DAYS` 61, `BUSINESS_COHORT_BACKFILL_CHUNK_DAYS` 31, `BUSINESS_FUNNEL_REREAD_DAYS` 30,
   `BUSINESS_FUNNEL_ATTRIBUTION_DAYS` 30), in order: **cohort re-reads**, one request per campaign over install days
   `asOfDay − 61` to `asOfDay − 7` (day 61 is one extra day for Adapty's `currently_active_period` flag), clipped to
   the days the campaign was seen, with the `attribution_campaign` filter keyed by `attribution_key`, else the external
   id; **funnel re-reads**, one request per install day of the last 30 days, newest first, from the first day any
   campaign was seen to 30 days after the last; **cohort backfill** of the older days of the 120-day lookback, read
   once, in ranges of at most 31 days, while any day still lacks its day-60 row from this source; **funnel backfill**,
   older install days while the day has no `installs` row from a funnel read.
3. **Screen backfill**: the campaign's older days, newest first, in ranges of at most 31 days
   (`BUSINESS_SCREEN_BACKFILL_CHUNK_DAYS`) that still miss a day with the screen's `screen_revenue_net` row from this
   source; a campaign without a start date has no backfill (its screens are read from the re-read days on), except,
   since round 13, over the older days its screen already holds: they are read from the oldest one (`heldFrom`), so
   they are read again after a new filter or a re-pull and gaps among them fill.

No screen named means no screen read, and a source that is not connected is never claimed, so a company without a
connected Adapty source reads nothing.

The campaigns read are the `apple_ads` campaigns, and campaigns with an owner-set attribution key, of the source's
product; a key that two campaigns of the company share is skipped, and so is Apple's test id `1234567890`
(`adaptyReadableCampaignKey`); for another channel the external id is not known to be Adapty's value, and a zero cohort
would read as a losing campaign. Written: cohort rows at the final ages with all three amounts and zero rows for days
without a segment (§2.3.7); funnel rows with zeros for the campaigns Adapty lists, plus the app's `installs` per install
day from the funnel total (§4.7). Cost: daily, one window plus one cohort request per campaign seen in the last ~61
days plus up to 30 funnel requests, plus the screen reads; with about 28 campaigns that is about 68 requests, two
claims and about 40 seconds of spacing per app. The first day the reads run also adds the backfill: one or two cohort
requests per campaign plus up to 90 funnel days, about four or five claims. Cohort values are not read again after day
61 (later refunds are missed) and funnel days older than 30 days keep their last read (later trial conversions are
missed), except after an owner's re-pull or a corrected screen filter (below).

**Re-reads after a re-pull or a corrected filter** (round 13, decision D of the phase-2 review; `pull-returns.ts`,
`pull-schedule.ts`, `ingest.ts`, `source-actions.ts`). Before it, an owner's re-pull (`POST /sources/:id/resend`)
corrected only the ledger windows, so after the Small Business Program recalculation (§13.2) the cohorts' net values and
older screen revenue kept the old commission, and a corrected screen filter re-read only the last 7 days. Now:

- **The request is durable.** The owner's `business_finance.resend_requested` row carries `requestedAt` (§12.1).
  `loadBusinessReturnsRereads` reads the source's newest 50 people's rows (`BUSINESS_RETURNS_REREAD_REQUESTS`; the
  system's outage-gap and owed-day rows are the ledger's own and are left out).
- **A marker counts only when read after every re-pull that reaches its day** (`businessReturnsReadAfter`): a day-60
  cohort row of install day D is reached by a re-pull from F when D ≥ F − 60 (a day-60 value holds the purchases up to
  60 days after install, so a recalculation from F changes it); a funnel `installs` row and a screen revenue row of day
  D when D ≥ F. A screen's revenue rows also count only after the screen's last `mapped_at` (any change of the screen
  row, a corrected filter above all, §2.3.4). The markers' read time is the cohort's `measured_at` and the measure's
  `updated_at`, which the batch writer now moves for a row it reads again unchanged (§6.6.6), so a re-read day stays
  read after a restart, with no schema change and no new activity action.
- **The day's progress redoes earlier reads.** `pending()` takes a per-item `readSince` (`businessReturnsItemReadAfter`):
  a read this process made earlier the same day, before the request or the new mapping, runs again in the claims right
  after the re-read ledger windows, not the next morning; a read that failed goes last.
- **Reach.** Cohort ranges from F − 60 and funnel days from F within the 120-day returns look-back, and screen ranges
  of the campaign's days from F (never before the batch writer's oldest day); only the corrected screen is re-read after
  a filter change, no other. Cost of a re-pull: the day's recent returns reads once more, plus the asked older days;
  the writer adds one batched update per 1,000 unchanged returns rows.
- The funnel re-read starts at F, not F − 30, so later trial conversions of earlier install days are still missed, as
  above. A re-pull asked while a claim is mid-read: that claim's rows are stamped at its outcome write, after the
  request, so their older days count as read although they were read moments before; the next claim still redoes the
  day's recent reads.

**Long-term reads** (phase 3, round 14: `pull-long-term.ts`, with small marked edits in `pull-returns.ts`,
`pull-schedule.ts`, `pull-service.ts`, `providers/adapty.ts` and `providers/adapty-returns.ts`; round 15 for decision 2):

- **When.** Only for a reader with `appCohorts` (the Adapty reader with `longTerm`; the production default follows
  `BUSINESS_FINANCE_FEATURES.longTerm`, which is on, §2.4.6; `adaptyReturnsReader()` without the option makes none, so
  the phase-2 pull tests keep their exact call lists). They come last in a day's plan, after the phase-2 reads, inside
  the same claim budget, time budget and spacer; a source that is not connected is never claimed, so never read.
- **What.** Install days from the floor (UTC today − 400 + 2, `businessLongTermFloor`: two days inside the batch
  writer's limit, so a claim that runs past midnight UTC is never refused as too old) to asOfDay − 120 (older than
  Getiri's 120-day look-back, so a long read never touches a phase-2 row of the look-back), in calendar-month chunks of
  at most 31 install days. Each chunk is read per campaign (the phase-2 campaign list over the long range, so a
  campaign that stopped months ago still gets its later values; its seen days; `attribution_campaign` = its key) and once
  for the app (no campaign filter, scope `all` rows, project = the source's), with `renewal_days` [60, 120, 180, 270,
  365]: the day-60 value is the multiplier's divisor, so long reads also write 60-day rows for install days older than
  120 days.
- **When a chunk is due.** It enters once its last day is 120 days old. It is due when, for an age its last day has
  reached, it holds fewer final rows of this source than it has days, or the oldest of them was read before an owner's
  re-pull that reaches it (a re-pull from F reaches the age-A rows of install days from F − A, the rule of decision D
  above), so each month is read about once per age (at 120, 180, 270 and 365 days), not daily, and a value Adapty still
  marks open is read again the next day.
- **Writes.** Through the batch writer, one batch per install month (key `pull:<sourceId>:long<n>:…`, `cohortWindow` =
  that month), upserted and never zeroed, each with the usual `business_finance.source_pulled` row (days and counts
  only, §12.1).
- **Failures** (decision 2 of round 15; `pull-service.ts` with `long-term-reads.ts`). The long-term request bodies are
  not verified against the account (`renewal_days` beyond 60, a cohort call without `attribution_campaign`; §13.4). A
  failed long-term read (a provider error, an answer of an unknown shape) or a long-term batch the writer refused never
  changes the Adapty source's status, failure count or deadline: the claim's windows and its phase-2 reads are written
  as usual, and the failure is recorded for the long-term view only, as one activity row
  `business_finance.long_term_read_failed { sourceId, code, failedAt }` (system `business-finance-pull`) when the source
  moves into the failed state or its code changes (a repeat with the same code and no successful read since writes
  nothing). After a failure the source makes no other long-term read that day (this process remembers the day), and
  the failed chunk is due again on a later day. `GET /returns/long-term`'s `reads` names each source's state (`ok`,
  `unverified` "doğrulanmadı", `failed` "okunamadı", §6.5). So a long-term read can never stop the daily P&L feed.
- **Cost.** On the first day about (months in range, ~9) × (campaigns + 1) requests, about 260 with 28 campaigns, spread
  over several claims; then about 4 × (campaigns + 1) a month. An owner's re-pull re-reads every chunk it reaches.
- **Side effect.** Refreshing the 60-day rows of install days older than 120 days makes the budget history's 60-day
  result (`request-results.ts`, §4.8) more complete for old months, later refunds included.

#### 8.8.3 Field mapping

`business_data_sources.field_mapping` overrides these defaults (`adaptyFieldMappingSchema`, strict). The meanings are
confirmed by Phase 0; an override fixes a field name or a label, never a rate:

```ts
export const ADAPTY_FIELD_MAPPING_DEFAULTS = {
  moneyFields: { gross: "revenue", afterCommission: "proceeds", afterCommissionAndTax: "net_revenue" },
  refundsIncludedInRevenue: true,        // refunds are deducted inside all three on the refund day; only `true` is accepted
  period: {                              // series labels (`title`, else `type`) of segmentation "period"
    newLabels: ["Activation", "Trial"],  // the first payment, trial conversions included (Trial is always 0)
    renewalLabels: ["Renewal 1", "Renewal 2", "Renewal 3", "Renewal 4", "Renewal 5", "Renewals 6+"],
    otherLabelsAre: "unknown",           // a label in neither list: rows without a kind ("Belirsiz"), never dropped
  },
  acquisition: { dimension: "attribution_status", adLabels: ["non_organic"], organicLabels: ["organic", "No Data"] },
  cohortCountrySplit: false,             // phase 2: extra cohort requests per campaign × country
} as const;
```

- A label may sit in only one list (checked with the defaults applied, case-insensitively); `adLabels` is never empty.
- Revenue without ads is total − ads, so any `attribution_status` value other than `non_organic` counts as without ads
  in money; in new-subscriber counts a label in neither list is `unknown`.
- **No commission-rate override** (decided 2026-11-28; every app is in Apple's Small Business Program): the rate is
  fixed at the source in Adapty's dashboard, Adapty recalculates past days, and the owner's "re-pull from a day"
  (`POST /sources/:id/resend`) reads the corrected days again (§13.2), since round 13 the returns data of those days
  too (cohorts, funnel and screen revenue, §8.8.2). An override would count the correction twice.
- Removed with Phase 0: `dateFilter` (the format is fixed), `cohortPeriodBase` (a cohort `period` is the day number),
  `seriesMode` and its per-day fallback (the series shape is known), and the `refundsIncludedInRevenue: false` branch.
- `cohortCountrySplit` is not implemented (phase 2, round 10): `business_cohort_returns` has no country column and the
  schema is final, so per-country paid subscribers and 60-day ratios stay null whatever the flag says (§6.4).

#### 8.8.4 Parsing

- The body is read with a 2 MB cap (`readBoundedJson` in `providers/adapty-http.ts`, a copy of `boundedJson` from
  `server/src/services/provider-billing-import.ts:53-77`, which is module-private) and parsed with zod schemas narrowed
  to the Phase 0 shapes (§8.8.1). The synthetic fixtures
  that mirror them (field names, nesting, labels, date formats; made-up numbers) are
  `server/src/__tests__/fixtures/business-finance/adapty-{window,shapes,cohort,funnel}.synthetic.json`, and
  `adapty-synthetic.ts` next to them builds the same shapes for any window; since phase 2 `adapty-returns-synthetic.ts`
  builds synthetic cohort and funnel answers for any range and day. Phase 0's real answers are never committed.
- Money is read from `data.<moneyFields>` (three metrics joined per series), counts from `data.common`. A series
  `{ type, title, values: [{ x, y }] }` is matched to a label by its `title` or its `type`, case-insensitively; a
  `type: "total"` series is never a segment (at most one per metric). An unsegmented chart has one series (or its
  total); no series at all reads as no data.
- `x` must be a day (`YYYY-MM-DD`) or the local start of that day; with an offset the instant must be the start of the
  day in the finance time zone (`businessDayStartUtc`), so an answer grouped in another zone (the header ignored) fails
  instead of landing on the wrong days. A point outside the window, a duplicate day or a point without a number fails.
- Guards (each fails the window with `response_shape`): over the window `|net revenue| ≤ |proceeds| ≤ |revenue|`
  when the three agree in sign (swapped fields); refund amounts are never negative; the snapshot's top-level `value`
  equals its last day; a cell's customers paid below zero beyond two cents of rounding (the refund and revenue charts
  disagree on a period); the period sum above the country total. A per-country tax share `(proceeds − net) ÷ proceeds`
  outside [0, 1] (possible only on a day that mixes payments of two tax rates, around a rate change) is clamped, not
  refused.
- Any unrecognized shape fails the window with `response_shape`; nothing of that window is written and the source
  shows Hata with that code.
- Funnel (fork, 2026-12-04): a step is found by its title, else, where a campaign series titles it generically
  (`/^-?\d+\s*period$/`), by its place among the total series' titles; a step the whole answer lacks (no `Trial` or
  `Paid` in the total series) counts 0. `Install` is required; a step out of place, a series shorter than the total, an
  unknown title, a generic title without a total series or two total series stay `response_shape`.
- A phase-2 returns read (cohorts, funnel, screens) that answers in an unknown shape fails only that read (fork,
  2026-12-04): the claim makes the day's other returns reads, then fails with `response_shape` (the source shows Hata)
  and retries the failed reads last. Any other failure (provider down, key refused, rate limit) still ends the claim's
  reads at once. Before this, one funnel shape stopped every Securefield claim at its first funnel read, so the cohort
  backfill and the long-term reads never ran.
- Amounts are USD from Adapty, converted with `usdToUnits` (decimal strings, never floats beyond parsing); money may be
  negative (refund-heavy days). Counts must be whole and non-negative.

#### 8.8.5 Requests, errors and logging

- Every request: `await slot(signal)` (below), `fetcher(url, { method: "POST", headers, body, redirect: "error",
  signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) })` (Node 24 has `AbortSignal.any`); `fetcher`
  defaults to `fetch` and is injected in tests.
- Classification: 401/403 → permanent `auth_rejected`; 429 → transient `rate_limited` after one in-claim wait (a
  `Retry-After` of 5 s or less, else 2 s when there is none, which Adapty's docs say is always; a second 429 or a longer
  `Retry-After` ends the source's attempt, with `retryAfterMs` when given, and the scheduler backs off from 5 minutes);
  5xx, network and timeout → `provider_unavailable`; 400/422 → `bad_request` (straight to the cap).
- The key is resolved once per claim and kept in a local variable. Logs carry only `{ sourceId, code, err: error.name }`;
  URLs, headers and bodies are never logged or stored; `last_error` is a mapped Turkish message.

#### 8.8.6 Rate limiting

```ts
const MIN_INTERVAL_MS = 550;                        // ≤ 2 requests per second, with margin
let nextSlot = 0;
async function slot(signal: AbortSignal) {
  const now = Date.now(), at = Math.max(now, nextSlot);
  nextSlot = at + MIN_INTERVAL_MS;                  // reserved synchronously: safe for concurrent callers
  if (at > now) await wait(at - now, signal);       // global setTimeout, abortable (fake timers drive it in tests)
}
```

One spacer for the whole process (`processSpacer` in `providers/adapty-http.ts`, built by `createAdaptyRequestSpacer`,
which tests call with their own interval), shared by the pull, "Dene" and the phase 2 reads, so an owner's test during
a pull still keeps the spacing. The agents' own Adapty use is invisible to it; the 429 handling covers that. Phase 0 ran
every call at least 0.65 s apart per app without a single 429; the 550 ms spacing stays.

#### 8.8.7 "Dene" (the owner's test read)

Two unsegmented analytics requests for yesterday (finance time zone), `filters.date: [yesterday, yesterday]`:
`chart_id: "revenue"`, then `chart_id: "refund_money"` (`ADAPTY_TEST_READ_REQUESTS`; a refused key stops after the
first). The answer is `{ customersPaidCents: revenue + refund_money's revenue, proceedsCents: proceeds, netCents:
net_revenue }` from the metrics' top-level `value`s, so the three figures mean what the ledger will show (proceeds and
net are after refunds and can be negative on a refund-heavy day). At most 5 tests per minute per source (in-memory
limiter). The drafts also show "Yeni ücretli abone" and "İade" in the test result; the binding decision is one small
read, so those rows appear only after the first pull (§11.4).

### 8.9 The AppsFlyer provider (attribution, built 2026-11-30)

AppsFlyer is a server-pull source of **attribution counts**: installs, clicks, impressions and AppsFlyer's cost per
UTC day, agency, media source and campaign of one app. It writes **no ledger row**: the P&L, Bütçe, Getiri, the
cash view and the month close are unchanged, Apple Ads spend stays the device source's (§7.4) and revenue stays
Adapty's, so nothing counts twice. Owner decisions of 2026-11-30 (they override the research note where they differ):
one source per app, a typed app id, one Finance token shared by both apps' sources, "Dene" as the first real contact
(no separate phase 0), no ledger row and the "carries money" filter, the attribution read, the finance-area UI, and
migration 0390.

#### 8.9.1 Facts and their sources

How each fact was read: **D** a dev.appsflyer.com page read directly; **S** a support.appsflyer.com page known from
search excerpts only (the site refuses automated fetches); **T** third-party code, corroboration only; **W** an
appsflyer.com page. S and T facts are unverified until the first real "Dene".

| Fact | Source |
|---|---|
| The Aggregate Pull API report `partners_by_date_report/v5` answers one CSV per app and day range, grouped by date, agency, media source and campaign; installs are counted by install day (LTV data). | D1, S1 |
| `GET https://hq1.appsflyer.com/api/agg-data/export/app/{app-id}/partners_by_date_report/v5?from=YYYY-MM-DD&to=YYYY-MM-DD` with `Authorization: Bearer <API V2 token>`. | D1, D8 |
| Days are UTC when no `timezone` parameter is sent; amounts are always in the app's currency ("Aggregate Pull API reports always use the app-specific currency"). | D1 |
| The answer is a redirect to a `text/csv` file. | D1, D7 |
| At most 200K rows a call; at exactly 200K, "assume rows are missing". | S1 |
| The column names `Date`, `Agency/PMD (af_prt)`, `Media Source (pid)`, `Campaign (c)`, `Impressions`, `Clicks`, `Installs`, `Total Cost` (and per-event columns). | S2 (the field set), T1, T2 (the exact strings) |
| Cost can be `N/A`; organic installs come in a row whose media source is `Organic`. | T2, T3 |
| Only admins create API tokens, in Security Center; a standard account holds 2 tokens; tokens cannot be edited. | S3, S4 |
| Every V2 token created before 2026-03-10 19:00 UTC was revoked. | D1, W1 |
| An optional API IP allowlist blocks every other address. | S6 |
| Quotas: a range of 2 days or less, 1 call a minute per app and report; 3 days or more, 24 calls a day per app and 120 per account, reset at 00:00 UTC. A quota answer is a 400 "Your API call limit has been reached for the given report type" (D1); one puller saw a 403 (T3). | S7, D1, T3 |
| Cost can lag several hours and is re-pulled up to 7 days back. | S1, S8 |
| Apple Ads cost in AppsFlyer requires an ROI360 subscription; campaign names need the Cost tab. | S8, S10 |
| An iOS app id is `id` and the App Store number. | D1 |
| `GET https://hq1.appsflyer.com/api/mng/apps` lists the account's apps with `id`, `name`, `platform`, `currency`, `time_zone`; 20 calls a minute and 100 a day. | D9, S11 |
| Errors: 401 "Supplied API token is invalid" / "Account may be suspended"; 404 "App ID wasn't found" (a wrong id, a missing `id` prefix or another account's token); 403 and 429 are not documented. | D1, D7 |

Sources: D1 dev.appsflyer.com/hc/reference/get_app-id-partners-by-date-report-v5-1; D7 …/get_app-id-partners-report-v5-1;
D8 …/overview-11; D9 …/app-list-ad-nets-api-get; W1 appsflyer.com/march-2026-faq; S1–S11 support.appsflyer.com
articles 207034346, 360005437257, 4409128270481, 34053592094737, 4406016140817, 207034366, 207040526, 213747963,
360011999877; T1 airbytehq/airbyte `source-appsflyer`, T2 ManhHung1501/Appsflyer_Pipeline, T3 Sy2RK/Appsflyer_Hotspot_System.

#### 8.9.2 The source, its app id and its token

- `appsflyer: { mode: "server_pull", phase: "3", perProduct: true, tr: "AppsFlyer" }` in `BUSINESS_SOURCE_SERVICES`,
  creatable (`BUSINESS_CREATABLE_SOURCE_SERVICES`), and `BUSINESS_SOURCE_PROVIDES.appsflyer` = no ledger category, no
  measure, no campaigns, no cohorts, no store report, `attribution: true`. One source per app (product), like Adapty.
- **App id.** "Kaynak ekle" takes `appId`, the app as AppsFlyer names it (`^id[0-9]+$`, at most 32 characters;
  `businessSourceCreateSchema` refuses it missing for AppsFlyer, sent for another service or malformed, with a 400).
  It is stored in `business_data_sources.provider_app_id` and never changes (`PATCH /sources` has no such field); a
  live source of the company reads one app (409 `source_app_taken`, `details.field: "appId"`, from the service check
  and the partial unique index). A mistyped id is found by the first "Dene" (`app_not_found`); there is no way to edit
  it (§13.3 item 72).
- **The token (owner decision 2, 2026-11-30).** An AppsFlyer admin creates **one** API V2 token for Finance. Both apps'
  AppsFlyer sources may use the same vault secret: the one narrow exception to "one key per source" (plan §8.9 rule 4).
  `source-credentials.ts` treats the designating binding (`system` / `business-finance-source:<id>` at
  `business_finance.api_key`) of another **live AppsFlyer source of the same company** as no foreign use of an
  AppsFlyer source's secret (`appsflyerSiblingTargets`, `businessSourceBindingProblem(…, siblings)`), in every place the
  rule is read: the vault picker (the token is selectable and counts as no other use), `connect` (a vault pick; a value
  typed again on the source that created the secret rotates it in place, so both apps follow it; typed on the source that
  picked it, it becomes that source's own new secret), activation and the key read of the pull and
  "Dene". Every other sharing stays refused as before: an agent, another consumer, an Adapty or Apple source, another
  company (`business-finance-appsflyer-sources.test.ts` proves each). Disconnecting one AppsFlyer source does not
  archive a Finance-created token its sibling still reads; the last one lets it go (a token picked from the vault is
  never archived, §7.3, except, since 2026-12-01, a Finance token nothing is bound to any more: when the creator left
  first, the last sibling to leave archives it).
- **No agent ever gets the token.** It is typed only on the key screen and read only by the server; agents read the
  figures through `GET /attribution` as authorized agent readers (§5.1). A token bound to an agent is refused for
  every source (`secret_shared`).
- The card (`BusinessSourceView.providerApp`): the app id, and the app's name and currency as the last passing "Dene"
  read them (kept in `scope_proof` as `{ kind: "appsflyer_app", appName, currency, checkedAt }`, a check's normalized
  result like a device's; the currency falls back to the one the first batch locked), and "Gün sınırı: UTC". The
  generic "Gün sınırı farklı" warning is not repeated on it.

#### 8.9.3 "Dene" is the first real contact (owner decision 3)

`POST /sources/:id/test` on an AppsFlyer source (`runAppsflyerTestRead` in `source-actions.ts`,
`readAppsflyerTest` in `providers/appsflyer.ts`):

1. The app list. The typed id must be in it (at most 5 pages, a next page only on AppsFlyer's API host), else the
   permanent code `app_not_found`.
2. Yesterday's UTC report, one day: a one-day range uses the per-minute bucket, so the pull's daily quota stays
   untouched. The route allows **one test a minute** per AppsFlyer source (`BUSINESS_APPSFLYER_TESTS_PER_MINUTE`;
   the sixth test of an Adapty source, the second of an AppsFlyer source, answers 429 without a code).

A pass answers `{ ok: true, kind: "attribution", day, appId, appName, currency, installs, clicks, impressions,
costCents }` (`costCents` in the app's currency, null when AppsFlyer sent no cost) and stores the tested version
like any pass. **When the CSV header (or the app list) is not the shape the parser needs**, the answer is `{ ok: false,
code: "response_shape", message, seen: { part: "report" | "app_list", names } }` with **only the names it saw** (the
CSV header, or the app list's field names; cleaned, at most 80 of them): never a value, never the redirect URL. So the
first real test tells the shape. The server log carries the source id, the code and the part only.

#### 8.9.4 The pull

- **Files.** `providers/appsflyer.ts` (the protocol: the report URL, the strict CSV header, the media-source → channel
  map, the app list, the provider object), `providers/appsflyer-http.ts` (the transport) and `providers/rfc4180.ts`
  (a small RFC 4180 reader; the repository had none and no dependency is added).
- **Transport.** A `GET` with `Authorization: Bearer <token>` to `hq1.appsflyer.com` only. A 3xx is followed by hand
  (`redirect: "manual"`), at most 3 times, `https` only, to a host under `appsflyer.com`, `amazonaws.com`,
  `cloudfront.net` or `googleapis.com` (the file host is not documented: the first "Dene" shows whether it is on the
  list; when it is not, the test answers `response_shape` and the log has the reason `redirect_host`, never the URL),
  **without the `Authorization` header**, so the token never reaches the file host. Bodies are read up to 5 MB (the app
  list 2 MB), else `response_too_large`; an HTML body is `response_shape`. 60 seconds per request.
- **Parsing.** RFC 4180 (CRLF, LF or CR records, quoted fields with commas, line breaks and doubled quotes, a BOM
  dropped); strict on the eight required columns (§8.9.1), each row the header's width, every day inside the window,
  counts whole (empty or `N/A` is 0), the cost a decimal of the app currency's major unit (empty or `N/A` is null) ×
  100 = cents. Rows of the same day, agency, media source and campaign are summed. 200,000 rows or more:
  `response_too_large`. `None`, `N/A` and empty agency or campaign read as null; an empty media source as `unknown`.
- **Channels** (`appsflyerChannel`; the pid values are third-party facts, unverified): `Organic` → organic (null);
  `Apple Search Ads` → `apple_ads`; `Facebook Ads`, Instagram, Meta → `meta`; `googleadwords_int`, Google Ads →
  `google_ads`; `tiktokglobal_int`, `bytedanceglobal_int` → `tiktok`; anything else → `other`.
- **Days and budget** (the provider contract's new optional fields, `pull-schedule.ts`): `reportTimeZone: "UTC"` (the
  claim's yesterday and windows are UTC's, like the Apple rows; activation's history range starts from UTC's yesterday
  too), `claimRequestBudget: 6` (report calls a claim) and `minWindowDays: 3` (`widenPullWindows` grows a shorter
  window: later days first, never past yesterday; a resend or backfill window keeps its first day, so the cursors are
  unchanged), so the pull never uses the per-minute bucket. The window input carries `appId` (the source's
  `provider_app_id`). Each claim reads the app list once (its first window; the app's currency labels the cost) and at
  most 6 reports of up to 31 days. Steady state: 2 calls an app a day; a 12-month history: 13 report calls an app over
  3 claims, within the 24 a day per app and 120 per account.
- **Errors** (`appsflyer-http.ts`): 401 → `auth_rejected`; 403 → `rate_limited` when its body names a call limit, else
  `auth_rejected`; 404 → `app_not_found` (permanent, a new source error code); 400 → `rate_limited` with quota text,
  else `bad_request`; 429 → `rate_limited`; a quota is retried after the next 00:00 UTC (`retryAfterMs`); 5xx, network
  and timeouts → `provider_unavailable`; anything else → `response_shape`. The token, the redirect URL and every figure
  stay out of logs, errors and activity rows (§8.8.5's hygiene).
- **The batch.** `{ currency: <app currency>, providerTimeZone: "UTC", ledger: [], measures: [], campaigns: [],
  cohorts: [], attribution: [...] }`. The first batch locks the currency and `UTC` (§6.6.7).

#### 8.9.5 Storage: `business_attribution_days` (migration 0390)

In its own schema file, `packages/db/src/schema/business_finance_attribution.ts` (`business_finance.ts` is near 1,000
lines). Columns: `id`; `company_id` (cascade); `source_id` and `project_id` (set null); `day` (UTC); `media_source`
(1–200 characters), `agency` (null or 1–200), `campaign` (null or 1–300); `channel` (null = organic, else
`apple_ads`, `meta`, `google_ads`, `tiktok`, `other`); `installs`, `clicks`, `impressions` (integers ≥ 0); `cost_cents`
(`numeric(24,7)` in `currency`, null = no cost); `currency` (`^[A-Z]{3}$`); `dedupe_key`; `batch_key`; `revision`;
`created_at`, `updated_at`. Unique `(company_id, dedupe_key)`; index `(company_id, source_id, day)`.

- **Writer.** Only the batch writer: `ingestBusinessBatch` hands a source whose provision has `attribution` to
  `writeBusinessAttributionRows` (`ingest-attribution.ts`) in the same transaction, after the source lock and checks.
  The batch is authoritative for its window: a row the batch no longer carries goes to zero (never deleted), a changed
  row is updated with `revision + 1`. Keys `src:<sourceId>:a:<day>:<sha256 of agency, media source and campaign, 32
  hex>` (§6.6.5). The activity row's `counts` gain `attribution` (counts only, H11).
- **Refusals.** `planBatch` refuses attribution rows from a service that does not provide them (an Adapty or Apple
  batch: 403 `source_scope`) and a ledger row from AppsFlyer (`source_scope`); a row's day outside the window, a name
  out of bounds, an unknown channel, a count that is not whole or a negative cost is 422 `ingest_rows_invalid` (list
  `attribution`); at most 200,000 rows.
- **Migration 0390** (`0390_fluffy_mac_gargan.sql`, generated with `pnpm db:generate`, snapshot `0390_snapshot.json`,
  0385's snapshot pruned by the five-snapshot rule): strictly additive and backward compatible, so the image before it
  still runs on it. It re-adds `business_data_sources_service_check` and `_service_mode_check` with `appsflyer` under
  `server_pull`, adds `provider_app_id` with `business_data_sources_provider_app_check` (`(service = 'appsflyer') =
  (provider_app_id is not null)` and the pattern) and the partial unique index `business_data_sources_company_app_uq
  (company_id, provider_app_id) where archived_at is null and provider_app_id is not null`, and creates the table. The
  old image never writes `appsflyer` and never reads the new column.

#### 8.9.6 Money rules (owner decision 4)

- AppsFlyer writes no ledger row; its cost is informational only. Apple Ads spend stays the device's `ad_spend`, other
  networks stay manual until their phase-3 sources exist, revenue stays Adapty's: nothing counts twice.
- `businessSourceCarriesMoney(service)` (shared): true for a service whose batches carry ledger rows or a store report.
  The month close's source check (`month-close.ts`) and Getiri's source list (`returns.ts`; since 2026-12-01 through the
  narrower `businessSourceFeedsReturns`, which leaves AdMob and DigitalOcean out too, §8.10.6) keep only those, so a late
  or failing AppsFlyer source never holds up a month close and is never listed as a money source. Its errors and
  lateness still show on Kaynaklar and in "Dikkat isteyenler" like any source.

#### 8.9.7 The attribution read (owner decision 5)

`GET /companies/:companyId/business-finance/attribution?month=YYYY-MM` (`routes/business-finance-attribution.ts`,
`services/business-finance/attribution.ts`; default month: the current month of the finance time zone; any other
query parameter is 400 `invalid_query`). The same readers as `GET /returns`: owners, deciders of the room that decides
marketing and authorized agents, non-owners only while the module is on (`business_finance_forbidden`,
`business_finance_disabled`). One read-only snapshot, no activity row, `Cache-Control: no-store`, amounts canonical.

`BusinessAttributionView`: `month`, `asOfDay` (UTC's yesterday), `dayBoundary: "UTC"`, `sources` (each AppsFlyer
source: name, product, app id, display status, status code, last data day) and `products` (one per AppsFlyer source:
product id and name, hidden for a caller who may not read the product; the app's currency; `totals`; `channels` in
the order `apple_ads`, `meta`, `google_ads`, `tiktok`, `other`, then organic, each with installs, clicks, impressions,
cost and the top 5 campaigns by installs then cost). A cost is `{ amountCents, currency, usdCents, unconverted }`: the
app currency's amount; its USD at the owner's typed rates (§3.5, the currency's rate on or before each day; USD is
1); when a day with cost has no rate, `usdCents` is null and `unconverted` true.

#### 8.9.8 Screens (owner decision 6, finance area only)

- **Kaynaklar › Kaynak ekle** (`AddSourceDialog.tsx`): AppsFlyer is a choice ("Kurulum ve tıklama sayıları · Paperclip
  çeker · anahtar girişi · kâr-zarara girmez"); it asks the app id, checks its form at once with the shared pattern,
  and says a taken app at the field.
- **Anahtar girişi** (`SourceKeyFlowPage.tsx` with `AppsflyerKeyFlowParts.tsx`): five plain steps: find the AppsFlyer
  admin; the admin creates an API token named "Paperclip Finans" in Security Center; the admin hands it over outside
  Paperclip, never to an agent; the admin adds the server's IP if the account's API IP allowlist is on; one token
  serves both apps (pick the same vault entry on the second app's source). The time zone reads "UTC (AppsFlyer'ın gün
  sınırı)". "Dene" shows the app, its currency and yesterday's UTC counts and cost, or the names an odd answer
  carried; the side panel says what the source brings, that it is not P&L, the UTC schedule and the ROI360 condition.
- **Source card** (`SourceCard.tsx`): app id, app name and currency (once "Dene" read them), "Gün sınırı: UTC".
- **`AttributionTable.tsx`** (with `attribution-model.ts`): a reusable component that reads `GET /attribution`
  itself (`companyId`, `month`, optional `projectId`) and is headed "AppsFlyer'ın saydığı · kâr-zarara girmez": per
  product the source's status and newest day, the channels with their top campaigns and a total, a cost in the app's
  currency with its USD where every day had a rate ("kur yok" otherwise, and a note). It is not placed in a room page
  here; the marketing room places it later.
- Texts: `finance.json` (the service choice, `finance.card.brings.appsflyer`, `finance.sourceErrors.app_not_found`,
  `finance.errors.codes.source_app_taken`) and `finance-attribution.json` (`financeAttribution`), Turkish and English.

#### 8.9.9 What the owner does

1. Find the person who is an **admin** of the AppsFlyer account (only admins create API tokens, S3).
2. Ask them to create **one** API V2 token named "Paperclip Finans" in Security Center (a standard account holds 2
   tokens, S4; tokens from before 2026-03-10 19:00 UTC were revoked, W1) and hand it over **outside Paperclip**, never
   to an agent or into a chat, task or comment.
3. If the account's **API IP allowlist** is on (S6), the admin adds the Paperclip server's IP address.
4. Check whether **ROI360** is active: without it AppsFlyer sends no Apple Ads cost (the cost column stays empty, S8,
   S10); installs and clicks still come.
5. In Finans › Kaynaklar add an AppsFlyer source per app with its app id, enter the token on the first one, pick the
   same vault entry on the second, press "Dene" on each, then "Geçmişi doldur".

Not done in this build: the marketing room's placement of `AttributionTable` (another change), the device's Apple
spend and Adapty's installs beside AppsFlyer's figures (the research note's suggestion; the owner's read lists
AppsFlyer's own figures only), and any ledger use of AppsFlyer cost (default no, owner decision 4).

### 8.10 The AdMob provider (in-app ad income, built 2026-12-01)

AdMob is a server-pull source of **in-app ad income**: one app's AdMob Network estimated earnings, one `in_app_ads`
income row per Los Angeles day for the source's product, in the AdMob account's currency. It carries money: the P&L's
in-app line, the month close and the cash view count it, and Getiri does not list it (§8.10.6). The research is the
design note `doc/plans/2026-11-30-admob-digitalocean.md` (§1.1, §1.2, §2.2, §2.4, §2.5); its §5 owner decisions of
2026-12-01 override its §2, and its other defaults stand until the owner says otherwise. Built: one source per app with
a typed AdMob app id, Finance's own Google sign-in (never the tool-access OAuth), one sign-in for the company's AdMob
sources, "Dene" as the first real contact, one record per money (§8.10.5), in-app ad income paid one month later by
default (owner decision 1) and migration 0391 (§2.1). The screens are in §11.1.

#### 8.10.1 Facts and their sources

From the design note's research of 2026-11-30; **(U)** marks what the note calls unverified, plan-dependent or
unofficial. The build called no Google or AdMob endpoint, so every fact is unverified against the owner's account until
the first real "Dene" (§8.10.8).

| Fact | Source |
|---|---|
| The report: `POST https://admob.googleapis.com/v1/accounts/{pub-id}/networkReport:generate` with `reportSpec { dateRange { startDate, endDate: { year, month, day } }, dimensions, metrics, dimensionFilters, localizationSettings, maxReportRows (at most 100,000), timeZone }`; it streams a `header`, `row`s and a `footer` (with `warnings`). `DATE` is `YYYYMMDD`, `APP` the app id `ca-app-pub-…~…`. | A1 |
| `ESTIMATED_EARNINGS` is a `microsValue`, a decimal string (one million to a unit), in `localizationSettings.currencyCode`, by default the account currency; another currency uses "the daily average rate" and warns `REPORT_CURRENCY_NOT_ACCOUNT_CURRENCY`, "a weaker estimate of the final payment". | A1, A3–A5 |
| The network report holds the AdMob Network's own earnings; `mediationReport:generate` adds third-party ad sources (`AD_SOURCE`), which the note reads as paid by those networks (U). | A2 |
| Without `timeZone` the account's default zone applies, and "America/Los_Angeles is the only supported value"; app reports use the account's changeable zone, but **finalized earnings and payments are calculated in America/Los_Angeles**. `accounts.get` answers `reportingTimeZone` and `currencyCode`. | A1, A13, A6 |
| Most data arrives within four hours; a month freezes after 3 AM Pacific on the 1st; estimates move for about 48 hours (U, a search excerpt). A month's earnings are finalized on the 3rd of the next month and paid around its 21st when the payment threshold is met. No API reads payments (`admob.readonly` excludes them). | A11, A12, A9 |
| 900 reporting reads a minute per Google Cloud project, then `429 RESOURCE_EXHAUSTED`; documented errors 400, 401, 403 (the API off, or a user without access) and 429. | A7, A8 |
| OAuth 2.0 only; AdMob API staff said service accounts are unsupported (forum, U). `admob.report` (reports, the publisher id, its zone and currency) is narrower than `admob.readonly`; reports and `accounts.get` accept either, `apps.list` only `readonly`. Consent screen External, Published or Testing. | A9, A10, A1, A6 |
| Google's sign-in: `https://accounts.google.com/o/oauth2/v2/auth` with `access_type=offline`, `state` and `prompt=consent`; the code and every refresh at `https://oauth2.googleapis.com/token`; a refresh token comes on first consent or with `prompt=consent`; `invalid_grant` means expired or revoked; users may untick scopes; redirect URIs are https (localhost excepted), exact, never a raw IP. PKCE S256 is documented for installed apps, not on the web-server page (U). | G1, G5 |
| Refresh tokens die when revoked, unused for six months, past 100 per account and client, or by admin policy; an External consent screen left in "Testing" gives tokens that expire after 7 days. Internal needs a Cloud organization. Unverified apps asking sensitive scopes show a warning (100-user cap); whether AdMob scopes count as sensitive is not public (U). | G2, G3, G4, G6 |

Sources: A1 developers.google.com/admob/api/v1/reference/rest/v1/accounts.networkReport/generate; A2
…/accounts.mediationReport/generate; A3 …/v1/LocalizationSettings; A4 …/v1/ReportRow; A5 …/v1/ReportFooter; A6
…/v1/accounts, …/accounts/get; A7 developers.google.com/admob/api/limits; A8 developers.google.com/admob/api/v1/errors;
A9 developers.google.com/admob/api/v1/auth, …/getting-started; A10
groups.google.com/g/google-admob-api-developer-forum/c/FupUkRnJ2TI; A11 support.google.com/admob/answer/2751663; A12
support.google.com/admob/answer/2772140; A13 support.google.com/admob/answer/7276705; G1
developers.google.com/identity/protocols/oauth2/web-server; G2 developers.google.com/identity/protocols/oauth2#expiration;
G3 support.google.com/cloud/answer/15549945; G4 support.google.com/cloud/answer/7454865; G5
developers.google.com/identity/protocols/oauth2/native-app; G6 developers.google.com/identity/protocols/oauth2/scopes.

#### 8.10.2 The source, its app id and the Google sign-in

- `admob: { mode: "server_pull", phase: "3", perProduct: true, tr: "AdMob" }` in `BUSINESS_SOURCE_SERVICES`, creatable,
  and `BUSINESS_SOURCE_PROVIDES.admob` = `ledger: ["in_app_ads"]` (no measure, campaign, cohort or store report). One
  source per app (product), like Adapty.
- **App id.** "Kaynak ekle" takes `appId`, the app as AdMob shows it under App settings (`ca-app-pub-<publisher
  digits>~<app digits>`, at most 52 characters, `isAdmobAppId`; refused missing, malformed or for another service with a
  400). It is stored in `provider_app_id` and never changes; a live source of the company reads one app (409
  `source_app_taken`, `details.field: "appId"`; the per-company unique index), while another company may read the same
  app. The publisher id the reports are read from is its `pub-` part (`admobPublisherId`: `ca-app-pub-123~456` →
  `pub-123`); "Dene" checks it against the account (§8.10.3).
- **The key** is Finance's credentials JSON v1, `{"v":1,"clientId","clientSecret","refreshToken"}`: the owner's own
  Google Cloud web client and a refresh token for `admob.report` (`parseAdmobCredentials` accepts nothing else: a client
  id ending in `.apps.googleusercontent.com`, a secret of at most 200 and a refresh token of at most 2,048 characters,
  without spaces, and no other key). Access tokens are never stored: each claim and each "Dene" asks for one, kept in a
  local variable or the claim's state and refreshed a minute before Google says it expires.
- **"Google'a bağlan"** (owner only; `google-oauth-flow.ts`, `providers/google-oauth.ts`, router
  `business-finance-oauth.ts`). It is not the tool-access OAuth (`server/src/services/tool-access/oauth/`): that one's
  states belong to tool connections, which reach agents, while a Finance key is the owner's and never bound to an agent.
  It reuses `randomOauthToken` and `base64UrlSha256`, `resolveBaseUrl`, the repository's OAuth browser-return page and
  `connectBusinessSource`.
  1. `GET /sources/:id/oauth/google` answers `BusinessGoogleOauthInfo` `{ available, redirectUri, code, scope }`. The
     redirect URI is `<public address>/api/business-finance/oauth/google/callback`, the public address the runtime
     canonical origin, else `authPublicBaseUrl` (`resolveBaseUrl`), never a request header, so a forged `Host` cannot
     choose where Google sends the code; https only and without user info, else `available: false` with
     `code: "oauth_public_url_missing"`. The owner's web client lists it as its only redirect URI.
  2. `POST /sources/:id/oauth/google/start` `{ clientId, clientSecret }` answers `{ authorizationUrl, redirectUri,
     expiresAt }` (409 `oauth_public_url_missing`, 409 `source_wrong_mode` for another service, 400 for the schema). The
     pending sign-in (company, source, user, the client id and secret, a PKCE verifier, the redirect URI) is kept in the
     process's memory under the base64url SHA-256 of a random state (the state itself is never kept), single use, for
     10 minutes (`BUSINESS_GOOGLE_OAUTH_STATE_TTL_MS`), at most 3 a person (their oldest goes first, so nobody pushes
     other companies' sign-ins out by pressing start again and again) and 200 in all (the oldest goes first), with no
     timer: expired entries, each holding a client secret, are dropped whenever the store is used (review fixes).
     The URL is Google's sign-in page with the owner's client id, `response_type=code`, the scope
     `https://www.googleapis.com/auth/admob.report` only, `access_type=offline`, `prompt=consent` and
     `code_challenge_method=S256`. Nothing is stored; the secret is never echoed.
  3. `GET /api/business-finance/oauth/google/callback`, mounted under `/api` after `actorMiddleware`, so the owner's
     session comes with it. A cross-site navigation (`Sec-Fetch-Site: cross-site`, `Sec-Fetch-Mode: navigate`, an HTML
     `Accept`) first gets the same-origin continuation page of `lib/oauth-browser-return.ts` (a meta refresh) without
     taking the state. Then, in order: the state is taken once (unknown, used or expired: `state_invalid`); the caller
     must be the user who started it and still own the company (`resolveFinanceViewer`; else `owner_required`);
     Google's `error` → `denied`; no code → `exchange_failed`; the source must still be the company's AdMob source, checked
     before Google is asked anything (since the review fixes, so a source gone meanwhile never makes Google mint a
     refresh token that would be dropped; else `save_failed`); the code is exchanged with the verifier (refused or odd:
     `exchange_failed`; only the refresh token and the granted scopes are kept, the access token is dropped); no refresh
     token → `refresh_token_missing`; no `admob.report` among the granted scopes → `scope_missing`; then
     `connectBusinessSource` saves the credentials JSON as `connect` does (the vault, the source binding,
     `business_finance.source_key_saved`; the source moves to `setting_up` and needs "Dene"), else `save_failed` (logged
     with the source id and the error's name only); then `connected`. Every outcome is a 303 to
     `/<issuePrefix>/finance/sources/<sourceId>/connect?google=<result>` (an unknown state: `/finance/sources?google=…`)
     with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
- **Without an https address** the owner pastes the same JSON through `connect` (for example a refresh token from
  Google's OAuth Playground with the owner's own client); another shape answers 400 `invalid_body` with
  `details: { field: "credentials", reason: "admob_credentials" }`, never echoing the value.
- **One sign-in for the company's apps.** AdMob joins AppsFlyer in `BUSINESS_SHARED_TOKEN_SERVICES`: a live AdMob
  source may use the secret another live AdMob source of the same company uses (the second app's source picks the first
  one's vault entry) in the vault picker, `connect`, activation and the key read, and disconnecting one keeps a
  Finance-created secret its sibling still reads (§7.3, §8.9.2); when the source that created it leaves first, the
  last source to leave archives it (review fixes). An AdMob and an AppsFlyer source never share; every other sharing
  stays refused.
- **No agent ever gets the credentials.** The three routes are owner-only (agents 403
  `business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`, before the body is read),
  board-only in OpenAPI and absent from the run bridge's allowlist; the callback is the owner's own browser and session.
- **The card**: `providerApp` (the app id, and the app's name and the account currency from the last passing "Dene",
  `scope_proof` kind `admob_app`; the currency falls back to the one the first batch locked). Its days are Los Angeles
  days.

#### 8.10.3 "Dene"

`POST /sources/:id/test` on an AdMob source (`runAdmobTestRead` in `source-tests.ts`, `readAdmobTest` in
`providers/admob.ts`), at most 5 tests a minute per source, like Adapty's:

1. An access token from the stored refresh token (a vault value that is not the credentials JSON is `auth_rejected`
   before any request; since the review fixes a token answer of another shape is `response_shape` with
   `seen: { part: "token", names }`, its field names only, never a value).
2. The AdMob account of the app id's publisher, `GET https://admob.googleapis.com/v1/accounts/{pub-id}`: a 404 is
   `app_not_found`; an answer that names another `publisherId` is `response_shape` with `seen.part: "account"`.
3. One report of the 90 Los Angeles days up to yesterday (`ADMOB_TEST_DAYS`): no row at all is `app_not_found`.

A pass answers `BusinessAdmobTestPass` `{ ok: true, kind: "admob", day, appId, appName, currency, earningsCents,
daysWithData, timeZone: "America/Los_Angeles" }`: yesterday's (Los Angeles) estimated earnings in the account currency,
the number of days the report had, and the app's name from the first `displayLabel` the rows carry, cleaned like a
source name. It stores the tested version like any pass and `scope_proof` `{ kind: "admob_app", appName, currency,
checkedAt }`. An answer of an unknown shape is `response_shape` with `seen: { part: "token" | "account" | "report",
names }`, field names only; the log carries the source id, the code and the part. Refusals map as in the pull
(§8.10.4).

#### 8.10.4 The pull

- **Files.** `providers/admob.ts` (the report body and its parse, the provider object, the "Dene" read) with
  `providers/google-oauth.ts` (the token refresh) and `providers/provider-http.ts` (the transport).
- **Days and budget.** `reportTimeZone: "America/Los_Angeles"` (the claim's yesterday and windows are Los Angeles days,
  and activation's history range starts from Los Angeles' yesterday), `readsFromHistoryStart` (since the review fixes
  the claim reads no day before `backfill_from`, not even the regular week: `clipPullWindowsToHistory`, §8.4), windows
  of at most 31 days, one report call each,
  `claimRequestBudget: 14` (fourteen 31-day windows cover the 400-day history in one claim) plus one token refresh a
  claim (kept in the claim's state, refreshed when it is about to expire). Steady state: 2 calls an app a day (the
  refresh and the regular 7-day window).
- **The request.** `Authorization: Bearer <access token>`, body `{ reportSpec: { dateRange, dimensions: ["DATE", "APP"],
  metrics: ["ESTIMATED_EARNINGS"], dimensionFilters: [{ dimension: "APP", matchesAny: { values: [appId] } }],
  sortConditions: [{ dimension: "DATE", order: "ASCENDING" }], timeZone: "America/Los_Angeles" } }`; no
  `localizationSettings`, so the amounts are in the account currency and the report never warns about a converted
  currency. 60 seconds a request, at most 5 MB (`response_too_large`), no redirect followed.
- **Parsing (strict).** A JSON array of messages: the `header` must carry a three-letter
  `localizationSettings.currencyCode` and, when it sends `reportingTimeZone`, America/Los_Angeles; each `row` must be the
  asked app, a `DATE` inside the window and a whole non-negative `microsValue` of at most 20 digits; a `footer` is
  skipped, and an answer without a header is refused too. Anything else is `response_shape` naming only the fields it
  saw.
- **Rows.** One `in_app_ads` income row per day with earnings, for the source's product, without an area,
  `amountCents = micros ÷ 10,000` exactly (`unitsToCents(micros × 1000)`), key `src:<sourceId>:l:<day>:in_app_ads:-:-:-`
  (§6.6.5). A day without a row is not carried, so a re-read zeroes it (§6.6.4). The batch's currency is the account's
  and its zone America/Los_Angeles; the first batch locks both (§6.6.7). A non-USD account is priced at the owner's
  typed rates like any foreign amount (§3.5: the day's rate, else the last known one, marked estimated; with none at all
  the batch is refused with `fx_rate_missing` and retried). Rows stay "Tahmini" until the month close (H7), and the
  7-day re-read follows the estimates' drift. AdMob's finalized figure (invalid traffic removed) has no API: the owner
  corrects a month with a void and a replacement when it differs.
- **Errors.** Google's `invalid_grant`, `invalid_client` and `unauthorized_client`, a token 401 or 403, and AdMob's 401
  and 403 → permanent `auth_rejected` (the owner signs in again); a refresh whose granted scopes lack `admob.report` →
  `auth_rejected`; 429 → `rate_limited` (its `Retry-After` honoured); another 400 → `bad_request`; AdMob's 404 →
  `app_not_found`; 5xx, network errors and timeouts → `provider_unavailable`; a refresh answer without an access token
  (since the review fixes a shape error naming only its field names, `part: "token"`), a redirect and anything else →
  `response_shape`. The credentials, the access token and every figure stay out of logs, errors and activity rows
  (§8.8.5's hygiene).

#### 8.10.5 One record per money (`source-coverage.ts`)

The rows live in `business_ledger_entries` like every source's (no new table; migration 0391 only lets
`provider_app_id` hold an AdMob app id, §2.1). An AdMob source owns its product's in-app ad income from its history
start, so the same income is never booked twice, once by the source and once by hand; the pull reads nothing before
`backfill_from` (§8.4), so the source never books a day it does not cover. A source that is not archived and has
`backfill_from` covers from the earlier of `backfill_from` and its first non-voided row (a later activation with a
shorter range keeps the days it already holds); while it is stored `setting_up`, `connected` or `error` it covers on, and
once disconnected it keeps covering the days it holds, through its `last_data_day`, while later days are the owner's to
type (the coverage rules of the review fixes, `f0cff5d47d`).

1. `POST /entries` refuses a manual `in_app_ads` entry of the source's product on a covered day (409
   `source_covers_entry`, `details: { sourceId, service: "admob", from }`); an entry without a product is not refused.
   A source's row is corrected with a void and a replacement; the void refuses a replacement that is new money for a
   covered day, unless it corrects that source's own row (§6.3.2).
2. Activation lists the manual rows of the same money on the days the source will own: `in_app_ads` rows of its
   product and, at the first activation only (no `last_data_day` yet), rows **of no product** too (in-app income typed
   before AdMob had a product; once the source holds data such a row is another network's, which the owner may type, so
   a new Google consent never asks to void it); `manual` or a `replacement` that does not stand for a source's row, not
   voided, at most 200, oldest first, with their `total` (409 `manual_overlap`, `BusinessManualOverlapDetails`). Nothing
   changes; the owner voids them (the screen with a fixed reason) and activates again.

#### 8.10.6 Money rules

- **P&L.** In-app ad income in the in-app line (`inAppAdsCents`), "Tahmini" until the month close.
- **Month close.** The AdMob source joins the sources check (`businessSourceCarriesMoney`). The in-app check counts only
  rows a person typed (`writer_kind = 'user'` since the review fixes: manual entries, replacements and a person's
  prior-period corrections), so AdMob's estimated rows never hold the close up; the close turns them
  final with every other row, and a later change for a closed month books a prior-period adjustment in the first open
  month (§6.5, §6.6.6).
- **Cash (owner decision 1 of 2026-12-01).** `in_app_ads` rows feed `inAppAdsCents`, paid on day `inAppAdsPayoutDay`
  (21) of the month `inAppAdsPayoutMonthsLater` later, **default 1** (it was 2; AdMob finalizes a month on the 3rd of
  the next and pays around its 21st, §8.10.1): November's income on 21 December. A stored
  `cashSettings.inAppAdsPayoutMonthsLater` keeps its value. Los Angeles months are the months AdMob pays by.
- **Getiri.** In-app ad income is company income outside campaign returns, Bütçe and verdicts:
  `businessSourceFeedsReturns` (campaigns, cohorts, a store report, or subscription or marketing ledger categories)
  leaves AdMob and DigitalOcean off Getiri's source list, which read `businessSourceCarriesMoney` before.

#### 8.10.7 What the owner does

1. Decide which Google account reads AdMob (it must see the AdMob account's reports) and whose Google Cloud project
   Finance uses.
2. In that project: turn on the AdMob API; set the OAuth consent screen to External and **In production** (left in
   Testing, its tokens die after 7 days); create a **Web application** OAuth client whose only redirect URI is the one
   Paperclip names (`GET /sources/:id/oauth/google`); keep the client id and secret out of chats, tasks, comments and
   agents.
3. "Google'a bağlan" needs Paperclip's https public address (`authPublicBaseUrl` or the runtime canonical origin).
   Without one, get a refresh token for `admob.report` with the same client (for example in Google's OAuth Playground)
   and paste the credentials JSON.
4. In Finans › Kaynaklar add one AdMob source per app with its AdMob app id (`ca-app-pub-…~…`, under App settings in
   AdMob), sign in with "Google'a bağlan" on the first (leave the AdMob scope ticked), pick the same vault entry on the
   second, press "Dene" on each, then "Geçmişi doldur"; if activation lists manually typed in-app rows
   (`manual_overlap`), void them and activate again.

#### 8.10.8 Not verified

No Google or AdMob endpoint was called: the tests use invented answers through injected fetchers (§12.5). Unverified
until the first real sign-in and "Dene": the report's exact JSON (an array of header, rows and footer, as documented);
`displayLabel` on `APP`; Google's PKCE on a web client; whether AdMob scopes show an unverified-app screen; a consent
screen left in Testing (tokens die in 7 days); and an account whose reporting zone is not Los Angeles (app reports use
the account's zone, finalized earnings Los Angeles'; Finance asks for Los Angeles days). Mediation earnings of
third-party networks are not read (the network report only, §8.10.1).

### 8.11 The DigitalOcean provider (server cost, built 2026-12-01)

DigitalOcean is a server-pull source of **server cost**, split by DigitalOcean project (owner decision 2 of 2026-12-01:
each company's servers are a separate DigitalOcean project). A company's source books only the invoice items whose
`project_name` is one of the project names chosen for it: one `servers` expense row per UTC month, dated its 1st, in
USD. The account-wide `month_to_date_usage` of `GET /v2/customers/my/balance` is never read: it holds every project's
money. Several companies may paste the same `billing:read` token into their own vaults. This replaces the design note's
§2.3 (one source per company with the whole invoice); its other parts stand. Built: one source per company with its
project names and the manual invoice it replaces, a `billing:read` token with an expiry, "Dene" with a scope probe,
month-aligned pull windows, one record per money (§8.11.5) and migration 0391 (§2.1). The screens are in §11.1.

#### 8.11.1 Facts and their sources

Read on 2026-12-01 in DigitalOcean's API reference (D1) and the `digitalocean/openapi` sources (D7), and on 2026-11-30
for the design note (D1–D6). No DigitalOcean API was called in the build.

| Fact | Source |
|---|---|
| `GET /v2/customers/my/invoices` answers `invoices` and `invoice_preview` in one model: `invoice_uuid`, `invoice_id`, `amount` ("This will reflect month-to-date usage in the invoice preview"), `invoice_period` (`YYYY-MM`), `updated_at`; `per_page` 1–200. | D1, D7 |
| `GET /v2/customers/my/invoices/{invoice_uuid}` answers `invoice_items`: `product`, `resource_uuid`, `resource_id`, `group_description`, `description`, `amount`, `duration`, `duration_unit`, `start_time`, `end_time` and `project_name` ("Name of the DigitalOcean Project this resource belongs to."); "All resources will be shown on invoices, regardless of permissions." | D1, D7 |
| **The preview's items.** The billing reference says: "An invoice preview is generated daily, which can be accessed with the `preview` keyword in place of `$INVOICE_UUID`." The OpenAPI sources do not repeat that sentence, and nothing says that the preview's own `invoice_uuid` works in that path. Finance therefore reads `/v2/customers/my/invoices/preview` and takes a 404 or 400 there as "no estimate yet". Which read works is **unsettled until the first real "Dene"**, whose `previewReadable` says whether the keyword answered. | D1, D7 |
| Amounts are USD strings ("We bill exclusively in USD"). What an item without a project looks like is not documented: Finance treats a missing, null and empty `project_name` alike. | D1, D7 |
| `billing:read` covers the balance, the invoice list and an invoice; `GET /v2/droplets` needs `droplet:read`; the status for a missing scope is not documented. | D1, D3 |
| Errors are `{ id, message, request_id }`; the headers `ratelimit-limit`, `ratelimit-remaining` and `ratelimit-reset`; 5,000 requests an hour and 250 a minute per token; 429 `too_many_requests`. `retry-after` is not documented in the reference read on 2026-12-01 (the note's reading of 2026-11-30 named it). | D1, D2 |
| Invoiced "on the first day of each month … for the previous month's usage"; taxes in some countries; since 18 November 2026 each Inference and Agents top-up has its own paid invoice. The billing months' zone is not stated (UTC assumed). | D5 |
| Tokens: Custom Scopes, Read Only, or Full Access (every scope, future ones too: control of the infrastructure); shown once; scopes fixed and expiry set at creation; bounded by and tied to the creator's team role. Teams bill separately unless they are in an organization; Owner and Biller see billing. | D3, D4, D6 |

Sources: D1 docs.digitalocean.com/reference/api/reference/billing/; D2 …/reference/api/reference/public-apis/; D3
…/reference/api/scopes/; D4 …/reference/api/create-personal-access-token/; D5 docs.digitalocean.com/platform/billing/,
…/billing/invoices/; D6 docs.digitalocean.com/platform/teams/, …/teams/roles/predefined/; D7 the billing specification
in the `digitalocean/openapi` repository.

#### 8.11.2 The source, its project names and its token

- `digitalocean: { mode: "server_pull", phase: "3", perProduct: false, tr: "DigitalOcean" }` in
  `BUSINESS_SOURCE_SERVICES`, creatable, and `BUSINESS_SOURCE_PROVIDES.digitalocean` = `ledger: ["servers"]` only.
- **One live source per company** (409 `source_exists`; the partial unique index
  `business_data_sources_company_digitalocean_uq`). The product is optional: none means "Ortak", the company's shared
  cost; a product makes it that product's cost. Default name "DigitalOcean" ("DigitalOcean · <product>" with a
  product), key `digitalocean` (`digitalocean-<product slug>`).
- **Project names.** `projectNames`, required at add: 1–10 names, each 1–175 characters as DigitalOcean spells it (NFC
  and trimmed, case kept, no control or line-break character, duplicates dropped; `cleanDigitaloceanProjectNames`),
  stored in `provider_project_names`. `PATCH /sources/:id` changes them: new names clear the stored passing "Dene"
  (`last_test_ok_at`, `last_test_secret_version`) and, since the review fixes (`f0cff5d47d`), pause a working source
  (stored `setting_up`, no deadline) until "Dene" sees them and the owner activates it again; `resend_from` moves back
  to `backfill_from`, so its whole history is then read again with the new names (other names change money already
  booked). A "Dene" that read the old names while they changed records no pass.
- **The replaced invoice.** `replacesRecurringKey` (default `servers:digitalocean`, the recurring key of a manual
  "DigitalOcean" invoice; any other `servers:` key, or null for none; changeable with `PATCH`): the manual recurring
  invoice the source stands for (§8.11.5). Set on a source that already owns its history, a key answers 409
  `manual_overlap` while manual rows of it lie on or after `backfill_from` (since the review fixes, as at activation).
- **The token.** One field: a team Owner or Biller creates a **Custom Scopes** token with only `billing:read` and an
  expiry. `connect` needs `expiresAt` (400 `invalid_body`, `details.field: "expiresAt"`), so "Süresi doluyor" warns
  before it dies, and, since the review fixes, a typed token must be one printable word of 20 to 500 characters (no
  space, line break or brace, which a header could not carry; 400 `invalid_body`, `details: { field: "credentials",
  reason: "digitalocean_token" }`; DigitalOcean's tokens start with `dop_v1_`). Nothing shares it inside a company (one
  source); another company pastes the same token into its own vault (vault secrets are per company). No agent ever gets
  it: the key routes are owner-only, as for every source.
- **The card**: the `digitalocean` block of `BusinessSourceView` (§6.2.4): the project names, the replaced invoice, the
  last invoiced month and whether the preview could be read (`scope_proof` kind `digitalocean_projects`, written by
  "Dene" and merged by each pull), and the source's own row of this and last UTC month.

#### 8.11.3 "Dene"

`POST /sources/:id/test` on a DigitalOcean source (`runDigitaloceanTestRead` in `source-tests.ts`,
`readDigitaloceanTest` in `providers/digitalocean.ts`), at most 5 tests a minute per source:

1. **The scope probe.** `GET /v2/droplets?per_page=1`, the body discarded. A 200 means the token can read Droplets, more
   than `billing:read` (a Read Only or Full Access token): permanent `scope_too_broad`, refused like a device's scope
   proof (H9) before any bill is read. 401, 429 and 5xx answer their failures; any other answer (a billing-only token's
   403 is expected; the status for a missing scope is not documented) means the token cannot read the infrastructure,
   and the read goes on.
2. The invoice list (`per_page=200`, at most 5 pages), the items of every invoice of the latest invoiced period (at
   most 20 pages of 200, else `response_too_large`: never a partial sum) and the preview's items
   (`/v2/customers/my/invoices/preview`; a 404 or 400 means `previewReadable: false`). Since the review fixes a next
   page is read only when the answer names one (`links.pages.next`; a short page is not taken for the last), and a
   preview entry the list cannot read means no preview (`previewReadable: false`), never a failure.
3. Every chosen name must be among the project names those items carried, else `project_not_found` with
   `seen: { part: "projects", names }`: the names seen, sorted, at most 50; names only, never another project's amount.

A pass answers `BusinessDigitaloceanTestPass`: `projects` (each chosen name, seen), `namesSeen`, `unassignedItems` (items
without a project, which no source books), `invoice` (the chosen projects' total of the latest invoiced month) and
`estimate` (their month to date from the preview; null when the preview cannot be read, `previewReadable: false`), each
booked like a month's row (a credit larger than the usage as 0). It stores the tested version like any pass, unless the
source's project names changed while it read (then no pass is recorded), and `scope_proof` `{ kind:
"digitalocean_projects", invoicedMonth, estimateAvailable, checkedAt }`. An answer of an unknown shape names field names
only (`seen.part` `invoices` or `items`).

#### 8.11.4 The pull

- **Files.** `providers/digitalocean.ts` with `providers/provider-http.ts` (the transport).
- **Whole UTC months.** `reportTimeZone: "UTC"`, `monthAlignedWindows: true`: the claim's windows pass through
  `monthAlignPullWindows` (§8.4): each becomes the months it touches, from the 1st to the last day or UTC's yesterday;
  the regular windows also take the month before yesterday's month, so it is re-read every day (an invoiced month reads
  the same total again and writes nothing; the day its invoice appears, the invoice replaces the estimate in place); a
  month is planned once; regular and resend months run oldest first and backfill months newest first; months whose 1st
  lies before the 400-day floor are dropped, and since the review fixes so are months before the month of the source's
  history start (`readsFromHistoryStart`: not even the previous month is read before it); a month-aligned provider's
  regular months also move the backfill cursor. `claimRequestBudget: 45`, 3 requests a window
  (`DIGITALOCEAN_REQUESTS_PER_WINDOW`): a 13-month history fits in one claim, and the steady state is about 3 requests a
  day (the list, the previous month's items, the preview's).
- **One month window.** The invoice list is read once a claim (the claim's state; at most 5 pages, each next page only
  when the answer names one, so invoices beyond them are not read and their months book nothing; an invoice entry of
  another shape fails the read, while an unreadable preview entry is no preview). The invoices whose
  `invoice_period` is the month (an Inference or Agents top-up has its own invoice since 18 November 2026: all of them
  are summed) give the sum of the items whose `project_name`, NFC and trimmed, is a chosen name. Else, for the month the
  preview names, the preview's items give the estimate; after a 404 or 400 the preview is tried again at most once a UTC
  day per source (`digitaloceanPreviewMisses`, per process: a restart tries again). Else the window answers no row and
  `replaces: { ledger: false, measures: [] }`: nothing is written or zeroed, so the previous month keeps its estimate on
  the 1st, before its invoice (§6.6.4). Item amounts must be decimal USD strings, else `response_shape`.
- **The row.** `servers`, expense, USD, dated the month's 1st, key `src:<sourceId>:l:<YYYY-MM-01>:servers:-:-:-`, the
  source's product or none; a month whose chosen items sum below zero (a credit larger than the usage) books 0. The
  invoice updates the estimate in place (`revision + 1`, with history); a closed month's change books a prior-period
  adjustment in the first open month (§6.6.6). The first batch locks USD and UTC (§6.6.7). The window's `proof`
  (`invoicedMonth`, and `estimateAvailable` when the preview was tried) is merged into `scope_proof` with `pulledAt`.
  `/v2/customers/my/balance` is never read.
- **Errors.** 401 and 403 → permanent `auth_rejected`; 429 → `rate_limited` (`Retry-After`, else `ratelimit-reset`);
  400 → `bad_request`; 5xx, network errors and timeouts → `provider_unavailable`; more than 20 pages of items, or a body
  over 2 MB (the list) or 5 MB (items) → `response_too_large`; anything else, a redirect included → `response_shape`
  (field names only, parts `invoices` and `items`). The token travels only in the `Authorization` header to
  `api.digitalocean.com`, 60 seconds a request; nothing here logs.

#### 8.11.5 One record per money (`source-coverage.ts`)

The rows live in `business_ledger_entries`; migration 0391 adds `provider_project_names` and `replaces_recurring_key`
to the source (§2.1, §2.3.8). A DigitalOcean source owns the invoice it replaces from its history start; the pull reads
no month before `backfill_from`'s (§8.4). It covers, like an AdMob source (§8.10.5), from the earlier of `backfill_from`
and its first non-voided row, on while it is stored `setting_up`, `connected` or `error`, and once disconnected through
the month of its `last_data_day` (its row is dated the 1st), so nothing it booked is typed again (the coverage rules of
the review fixes, `f0cff5d47d`):

1. `POST /entries` refuses a manual `servers` entry whose `servers:<vendor slug>` (whether or not it repeats) is the
   source's `replaces_recurring_key`, on a covered day, whatever its product (409 `source_covers_entry`, `details: {
   sourceId, service: "digitalocean", from }`); a void refuses such a replacement too unless it corrects that source's
   own row (§6.3.2).
2. Activation lists the `servers` rows of the replaced key on or after the new `backfill_from` (`manual` or a
   `replacement` that does not stand for a source's row, not voided, at most 200, oldest first, with their `total`;
   409 `manual_overlap`). Nothing changes; the owner voids them and activates again. Since the review fixes a replaced
   invoice set with `PATCH` on a source that already owns its history is checked the same way (§6.2.4).
3. The replaced key stops reminding: for a month whose 1st the source covers, `loadBusinessCoveredRecurringKeys` adds it
   to the dismissed keys of `recurringReminders` (Kaynaklar's manual expenses card, Genel bakış's freshness line and its
   `missing_invoice` attention item) and of `monthCloseInvoices` (listed `dismissed: true`, never blocking); the pure
   functions are unchanged. Every other recurring server invoice keeps reminding.

With `replacesRecurringKey: null` the source replaces no invoice and none of the three applies.

#### 8.11.6 Money rules

- **P&L.** Server cost in the servers line, "Tahmini" until the month close; without a product it is shared cost
  ("Ortak").
- **Month close.** The source joins the sources check (`businessSourceCarriesMoney`), and its replaced invoice is listed
  as handled (§8.11.5). The close does not wait for the invoice (the design note's default, §4 question 9): a month
  closed on the preview's estimate takes the invoice's difference as a prior-period adjustment in the first open month.
- **Cash.** The month's `servers` rows, DigitalOcean's included, leave on the 1st and the 15th of the next month (§6.5).
- **Getiri.** Not listed (`businessSourceFeedsReturns`, §8.10.6).

#### 8.11.7 What the owner does

1. In each DigitalOcean team that bills these servers, a team Owner or Biller creates a **Custom Scopes** token with
   only `billing:read` and an expiry (never Read Only or Full Access: "Dene" refuses a token that can read Droplets)
   and hands it over outside Paperclip, never to an agent or into a chat, task or comment.
2. Note the expiry and each company's project names exactly as DigitalOcean shows them.
3. In Finans › Kaynaklar add one DigitalOcean source per company with its project names (a product only when the cost
   belongs to one), keep or change the replaced invoice (`servers:digitalocean` by default), enter the token with its
   expiry date, press "Dene" (every chosen project must appear in the latest invoice or the preview), then "Geçmişi
   doldur"; if activation lists manually typed server rows of the replaced invoice (`manual_overlap`), void them and
   activate again. Another company of the same DigitalOcean account adds its own source with its own projects and
   pastes the same token.
4. Before the expiry, create a new token and enter it ("Süresi doluyor" warns).

#### 8.11.8 Not verified

No DigitalOcean API was called: the tests use invented answers through injected fetchers (§12.5). Unverified until the
first real "Dene" and pulls: the `preview` keyword (and whether the preview's own uuid would work instead), what an item
without a project looks like, the status `/v2/droplets` answers for a token without `droplet:read`, the billing months'
zone (UTC assumed), what a top-up invoice's items carry, and what an invoice's amounts include (taxes, credits).

---

## 9. Device contract (the `growth-pull` kit)

Paperclip publishes this contract; the device kit implements it. The kit lives outside this repository, is
written and changed by the company's own device agents through their QA, and is distributed with a pinned hash
(plan §8.1). Paperclip stores only public keys; there is no bearer token, so nothing secret can appear in a run
log, a response, the database or a backup.

The kit task's board copy (VPN-1299, document `finance-device-contract`, revision 6 of 2026-11-28; growth-pull 1.1.0
conforms to it with no change) carries this section; the server accepts exactly what it specifies. Revisions 4–6 added
the board's answers to the kit's proposals; the server side of them (nullable check fields, the re-check of a connected
source, `keyState` in every check answer, the rotated key taking over the setup, 409 `device_provider_key_in_use`, no
leak signal for `device_key_pending`, the `resumeFromDay` rule) was built on 2026-11-29 and is described in the
subsections below. There is **no exit-address (egress) check** anywhere (owner,
2026-11-15: "no IP lock on the collector"). In this section `growth-pull <subcommand>` stands for the kit's command
line, which on the Mac is `node ~/growth-pull/growth-pull.mjs <subcommand>` (`BUSINESS_DEVICE_KIT_COMMAND`; there is no
`growth-pull` on PATH).

### 9.1 Subcommands and files

| Subcommand | Run by | Talks to | Prints |
|---|---|---|---|
| `setup --setup <setupId>` | the device agent, in the setup task's run | Paperclip report route with the run's identity (§9.3); with a reused provider key and ids already in its config, then `POST /device/check` (§9.12) | `OK provider=<16 hex> device=<16 hex> reused=<true\|false>` or `ERR <code>`; on the §9.12 path the check's result line last |
| `configure --source <sourceKey>` | the owner, in Terminal on the device | then runs `check` | prompts, then `OK` or `ERR <code>` |
| `check --source <sourceKey>` | `configure`, `setup` (§9.12), or a fixed re-check task (also on a connected source) | Apple Ads (read), `POST /device/check` (signed) | `OK activated` or `FAIL <code>` |
| `push --source <sourceKey>` | the LaunchAgent every day at 05:00 UTC, and once right after activation (88-day backfill) | Apple Ads (read), `GET /device/status`, `POST /device/ingest` (signed) | a local log only (`push.log`) |
| `rotate --source <sourceKey>` | by hand (growth-pull 1.1.0's `push` never rotates) | `POST /device/rotate` (signed) | `OK device=<16 hex>` |
| `deactivate --source <sourceKey>` | a fixed task, after a disconnect (optional) | — | removes the LaunchAgent and the device key |

File locations are the kit's own choice, within these rules (contract revision 3). The Paperclip device key
(`device-key.pem`, PKCS#8), the Paperclip settings (`keyId`, `sourceId`, the routes, `publicBaseUrl`, `companyId`) and
the state (last acknowledged day, locked currency and time zone) live in a folder of their own per source, for example
`~/PaperclipFinance/<sourceKey>/`, with mode 0700 and files 0600. The provider key pair and the provider ids of 1.0.0
may stay where they are (`~/growth-pull/`); the kit does not have to move them, and an existing pair is reused and
reported as such. Two sources never share a key or a folder (plan §8.9 rule 4). The kit makes no exit-address or IP
check and calls no IP echo service.

growth-pull 1.1.0 keeps one Apple Ads provider key per Mac (`~/growth-pull/`), so **one Mac serves one Apple Ads
source**: a second source's setup on the same Mac gets 409 `device_provider_key_in_use` (§9.3). Its timer (contract
revision 5): launchd has no time zone setting, so the LaunchAgent wakes the kit every hour and `push --scheduled` sends
once per UTC day at the first wake at or after 05:00 UTC; a run that ends with an Apple read failure, 429, 5xx, network
or internal error is tried again at the next two hourly wakes (at most 3 tries per UTC day), each starting with
`GET /device/status`; the other wakes call nobody. Only a passing `check` writes the timer (it records the path of the
`node` that ran the check), and a failed `check` changes nothing on the Mac.

### 9.2 Key generation (Node.js, no dependencies)

```js
import { generateKeyPairSync, createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });   // ECDSA P-256
writeFileSync(`${dir}/device-key.pem`, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
const devicePublicKeyPem = publicKey.export({ type: "spki", format: "pem" });                 // "-----BEGIN PUBLIC KEY-----"
const deviceFingerprint = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex");
```

The provider (Apple Ads API) key pair is made the same way; only its public half leaves the device (the owner
pastes it into Apple Ads).

### 9.3 The setup report (agent identity)

The only call that uses the agent's run identity. The kit reads `PAPERCLIP_API_URL`, `PAPERCLIP_API_KEY`,
`PAPERCLIP_RUN_ID` and `PAPERCLIP_COMPANY_ID` from the run's environment (set by the adapter; on Mac Fleet the URL and
key are the run's bridge, which swaps in the signed run token):

```
POST {PAPERCLIP_API_URL}/api/companies/{PAPERCLIP_COMPANY_ID}/business-finance/device-setups/{setupId}/report
Authorization: Bearer {PAPERCLIP_API_KEY}
X-Paperclip-Run-Id: {PAPERCLIP_RUN_ID}
Content-Type: application/json
```

Body `businessDeviceReportSchema` (strict):

```json
{ "kind": "keys",
  "kit": { "name": "growth-pull", "version": "1.1.0", "sha256": "<64 hex of the kit file>" },
  "providerPublicKeyPem": "-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----\n",
  "providerKeyReused": false,
  "devicePublicKeyPem": "-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----\n" }
```

or `{ "kind": "failure", "kit": { … }, "code": "node_missing" | "permission" | "key_unreadable" | "kit_mismatch" | "network" | "other" }`.

The server keeps accepting all six failure codes. growth-pull 1.1.0 sends only `permission`, `key_unreadable` and
`other`: it cannot run without Node, has no pin to compare itself with, and cannot report while offline. In those
three cases the setup screen shows the state of the setup task and its link instead.

Server rules: the bound-run check (§7.4.3); a secret detector refuses any `PRIVATE KEY` PEM block, any JWT-shaped
string, the prefixes `sk-`, `pcp_`, `ghp_`, `secret_live_`, and over-long fields (422 `device_report_invalid`, "Gizli
değer kabul edilmez"); both keys must parse with `createPublicKey` as EC `prime256v1` SPKI public keys; a provider key
that another source of the same company uses is refused (409 `device_provider_key_in_use`, below); the device key
fingerprint must not exist yet (409 `device_key_in_use`). The kit version is compared with the expected pin only to
flag drift, not as proof. `{setupId}` is a UUID (a malformed one answers 404 `not_found`), and a closed or expired
setup answers 409 `device_setup_closed`, here and on `check`.

**One provider key, one source** (board decision 2026-11-28). A provider key fingerprint that another non-archived
source of the same company uses answers 409 `device_provider_key_in_use`. Nothing of the report is stored; in its own
transaction after the refusal the setup ends `failed` with `failureCode: "device_provider_key_in_use"` (step 2 blocked
with that code, so the screen names the reason; the owner starts again on another device), a source left `setting_up`
goes back to `not_connected`, and `business_finance.device_setup_failed` records it. "Uses" means: it is the provider key
of that source's open setup, or of the setup that holds that source's device key (active, or pending after a failed
re-check stopped it, since it comes back with a passing check; a key made by rotation counts through the setup it took
over). A new setup of the same source may reuse its key. The rule is company-local, so it reveals nothing across
companies. growth-pull 1.1.0 keeps one Apple Ads key per Mac, so this is what makes one Mac serve one Apple Ads source:
the kit prints the code, exits 22 and stores nothing for the second source. Two reports with the same provider key are
serialized (a transaction advisory lock on company and fingerprint), so both cannot pass at once.

As built (`reportDeviceSetup`, `businessDeviceSecretProblem`, `parseBusinessDevicePublicKey`): the order is a run token
of the path company, checked before anything is read, then the setup of this company, then the bound run (one 403 for
all three, §7.4.3), the setup open (409 `device_setup_closed`), the detector over every key and value of the raw body
before the schema (so an unknown field cannot carry a secret either; a field longer than 2,000 characters, more than 100
strings or nesting deeper than 6 levels are refused too), the strict schema (400), then the keys. A key must be a
`-----BEGIN PUBLIC KEY-----` SPKI PEM of an EC `prime256v1` key (a certificate, another curve or algorithm is 422); the
stored PEM is the canonical re-export and the fingerprint is sha256 hex of the DER SPKI. The provider and device keys
must differ (422). An identical repeat is answered before the provider-key rule (the kit re-sends the same report when
`setup` runs again). A failure report (`kind: "failure"`) is accepted while the setup still waits for the keys
(`task_queued`; after the keys 409 `device_keys_already_reported`): the setup ends `failed` with the code, a source left
`setting_up` goes back to `not_connected`, and the answer is `{ setupId, sourceId, status: "failed", failureCode }`.
The kit drift is shown on the setup view (`kitDrift`, §6.2.6) against the expected kit in Ayarlar. Locks of the keys
transaction (round 5, review finding #9): the provider-key advisory lock (taken nowhere else), then the source row,
then the setup row. The key insert takes `KEY SHARE` on the source row, so locking the setup first could deadlock with
cancel, restart or disconnect, which lock the source row first (§9.7 has the module's order).

Response 200 (an identical repeat gets the same answer; different keys get 409 `device_keys_already_reported`):

```json
{ "setupId": "…", "companyId": "…", "sourceId": "…", "sourceKey": "apple-ads-urun-b",
  "deviceKeyId": "…", "deviceKeyFingerprint": "<64 hex>", "providerKeyFingerprint": "<64 hex>",
  "publicBaseUrl": "https://paperclip.example.com",
  "routes": { "check": "/api/companies/…/business-finance/device/check", "ingest": "/api/companies/…/business-finance/device/ingest",
              "rotate": "/api/companies/…/business-finance/device/rotate", "status": "/api/companies/…/business-finance/device/status" },
  "expectedAccountCount": 1, "allowedRoles": ["API Read Only", "API Account Read Only", "…", "API Campaign Manager", "…"], "next": "configure" }
```

`publicBaseUrl` is the server's public URL (`authPublicBaseUrl`): later calls come from the LaunchAgent, outside any
run, and cannot use the run bridge. The kit compares the fingerprints with its own, stores `keyId` and the routes in
`config.json`, and prints only the fingerprints' first 16 hex characters.

### 9.4 Signed requests

Every call to `/device/*` carries four headers and no `Authorization` header or cookie:

| Header | Value |
|---|---|
| `X-Paperclip-Source-Key` | the key id (`deviceKeyId`, a UUID) |
| `X-Paperclip-Timestamp` | Unix time in seconds, decimal |
| `X-Paperclip-Nonce` | 16–64 characters of `[A-Za-z0-9_-]`, new for every request |
| `X-Paperclip-Signature` | ECDSA P-256 / SHA-256 signature in IEEE P1363 form (r‖s, 64 bytes), base64url without padding |

Canonical string (lines joined with `\n`, no trailing newline):

```
PCF1
{METHOD}
{path + query, exactly as sent, starting with /api/…, no scheme or host}
{timestamp}
{nonce}
{sha256 hex of the exact body bytes; of the empty string for a body-less GET}
```

Example (`GET /device/status` at 2026-11-28T05:00:00Z, empty body):

```
PCF1
GET
/api/companies/11111111-2222-4333-8444-555555555555/business-finance/device/status
1795842000
q1w2e3r4t5y6u7i8o9p0aZ
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

With the body `{"batchKey":"0f6d7c1e-3b7a-4a55-9d1e-2c8f7f9b1a20","window":{"from":"2026-11-21","to":"2026-11-27"},"currency":"USD","accountTimeZone":"America/New_York","rows":[]}`
the last line is `225784b95242ded1802e415f43b7568bdf4985b1a05af4e9c9f5fe60495b1cc3`.

Reference signing code for the kit (checked with Node: the server-side verification below accepts it):

```js
import { createHash, randomBytes, sign } from "node:crypto";

export function signedHeaders({ keyId, privateKeyPem, method, pathWithQuery, body = "" }) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(18).toString("base64url");                       // 24 characters
  const bodyHash = createHash("sha256").update(body, "utf8").digest("hex");  // sign the exact string you send
  const canonical = ["PCF1", method.toUpperCase(), pathWithQuery, timestamp, nonce, bodyHash].join("\n");
  const signature = sign("sha256", Buffer.from(canonical, "utf8"), { key: privateKeyPem, dsaEncoding: "ieee-p1363" })
    .toString("base64url");
  return { "X-Paperclip-Source-Key": keyId, "X-Paperclip-Timestamp": timestamp,
           "X-Paperclip-Nonce": nonce, "X-Paperclip-Signature": signature };
}
```

Server verification (`server/src/services/business-finance/device-auth.ts`), in this order:

1. All four headers well formed (UUID key id, `^\d{1,12}$` timestamp, nonce pattern, a signature that decodes to
   64 bytes); otherwise 401 `device_signature_missing`. A request that also carries `Authorization`, `Cookie` or
   `Origin` is refused with 403 `device_sole_credential`, so a device request is never mixed with a board, agent or
   browser credential (the GitHub-capability route precedent, `server/src/routes/connection-intents.ts`).
2. Per-IP limiter before any database work: `createInviteRateLimiter({ windowMs: 60_000, maxRequests: 60 })`
   (`server/src/services/invite-rate-limit.ts`) → 429 with `Retry-After`.
3. Key by id; unknown → 401 `device_key_unknown`.
4. `key.company_id` must equal `:companyId` (compared in JavaScript; the raw parameter is never cast in SQL) → else
   403 `device_key_wrong_company`.
5. Key state: `revoked` → 401 `device_key_revoked` (the only exception: for 10 minutes after a rotation the old key
   may repeat the identical rotate call); `pending` → only `POST /device/check`, else 403 `device_key_pending`.
6. `|now − timestamp| <= 300` seconds → else 401 `device_timestamp_skew`.
7. `verify("sha256", canonical, { key: createPublicKey(key.public_key_spki), dsaEncoding: "ieee-p1363" }, signature)`
   over the canonical string built from `req.method`, **`req.originalUrl`** (the router is mounted at `/api`, so
   `req.url` would lack the prefix), the headers and `sha256(req.rawBody ?? "")` (the global JSON parser keeps the
   raw bytes, `captureRawBody` in `server/src/app.ts`) → false → 401 `device_signature_invalid`.
8. Nonce unused: an in-memory cache of `<keyId>:<nonce>` kept 10 minutes, checked after the signature so
   unauthenticated calls cannot fill it → reused → 401 `device_nonce_reused`. Ingest is idempotent, so a replay inside
   the window could only rewrite the same rows; a second server replica would need a shared store.
9. Per-key limiter: 120 requests per hour → 429.
10. POST bodies must be `application/json` (415) and at most 2 MB (413 `device_body_too_large`).
11. The source must be accepting (409 `source_not_accepting`) and, for `ingest` only, the module enabled (409
    `business_finance_disabled`; `BUSINESS_DEVICE_MODULE_GATED_ROUTES = ["ingest"]` in `device-auth.ts`). Since round 5
    (review finding #5) `check` and `status` work while the module is off, so a device setup started during Kurulum
    activates like a server-pull source and the status answers, and since round 6 (decision 1) `rotate` does too:
    turning Finance off refuses only device batches, which wait for the switch.

Rejections of a known key in steps 5–8 log `business_finance.device_request_rejected` `{ sourceId, keyFingerprint,
code }` at most once per key per hour (a leak signal); unknown keys log nothing. `device_key_pending` is not logged
and uses no hourly slot (board decision 2026-11-28): a key that a failed check put back to pending (§9.5) is refused
once a day by the kit's scheduled `GET /device/status`, an expected refusal and no leak signal. Accepted requests update
`last_used_at`. Activity rows use `actorType: "system"`, `actorId: "business-finance-device"`, details with the source
id, key fingerprint and counts, never values or bodies. Responses carry `Cache-Control: no-store`. During an idle
drain the global admission middleware answers 503 `instance_preparing_to_sleep` with `Retry-After: 1`.

As built (`createBusinessDeviceAuth`, the store `businessDeviceAuthStore(db)`): a signature header is valid when it is
base64url in canonical form (no padding) that decodes to exactly 64 bytes; the four headers are checked before the
sole-credential rule; the key id header is compared lower-cased; a malformed path company simply differs from the
key's company (403); the 415 check uses `req.is("application/json")` and the 2 MB limit reads both `Content-Length`
and `req.rawBody.length`. A non-JSON body is not kept by the global parser, so its hash is the empty string's and a
signature over real bytes fails at step 7 (401) before step 10 can answer 415. The nonce cache, both limiters and the
rejection throttle live in memory and are pruned on use (no timer: an idle server stays idle); the nonce cache holds at
most 100,000 entries. The rotate grace accepts a revoked key only on `POST /device/rotate`, only with
`revoked_reason = 'rotated'`, a successor and `revoked_at` at most 10 minutes ago; the rotate handler then answers the
identical new key with the successor's id and refuses anything else with 401 `device_key_revoked`.

### 9.5 Check

`POST /api/companies/:companyId/business-finance/device/check`, signed with the pending (or active) key. Body
`businessDeviceCheckSchema` (strict; no provider ids are accepted):

```json
{ "kit": { "name": "growth-pull", "version": "1.1.0" },
  "scope": { "accountCount": 1, "roles": ["API Read Only"], "readOk": true, "campaignsSeen": 2,
             "currency": "USD", "timeZone": "America/New_York" },
  "credentialExpiresAt": "2027-05-27T00:00:00.000Z" }
```

The body is strict: it carries only `kit`, `scope` and `credentialExpiresAt`. Any other field (for example an `egress`
block) gets 400. `credentialExpiresAt` may be `null` or left out (read as `null`; growth-pull 1.1.0 always sends
`null`, it re-signs its client secret every run); `kit.sha256` is optional here. `scope.currency` and `scope.timeZone`
may be `null` or left out. `scope.timeZone` is the Apple account's own time zone and is only kept with the stored
check: the time zone lock comes from `accountTimeZone` in `ingest` (`"UTC"`, the zone of the report days, §9.6).

**`readOk` first** (board decision 2026-11-28). After a failed read the kit sends `readOk: false`, the values it read
before the failure, and 0, `[]` or `null` for the rest. Every scope field but `readOk` is therefore nullable, and such a
body is answered `read_failed`, never 400, whatever combination it carries. A scope that did read (`readOk: true`) must
carry `accountCount`, `roles` and `campaignsSeen` (400 otherwise).

Server rule for Apple Ads, codes checked in this order (owner 2026-12-02: "Write ve read yetkisi olabilir apple ads te
bunu ilerde zaten kullanacağız. Kuralları çok daha esnet sadece müdahale için onay alması zorunlu"):

1. `scope.readOk`, else `read_failed`;
2. `scope.roles` not empty, else `scope_too_broad` (any role passes, read-only or one that can also write).

Any number of ad accounts passes: the kit reads the one chosen at `configure` (growth-pull 1.2.0). Until 2026-12-02 the
rule also needed `scope.accountCount === source.expected_account_count` (else `account_count`) and only read-only roles
(else `scope_too_broad`); `account_count` is no longer produced and stays in the code list for stored checks. The
source's `expected_account_count` is still sent in the setup answer, because growth-pull 1.1.0 needs it to be 1.
`allowedRoles` in that answer is `BUSINESS_DEVICE_ALLOWED_ROLES` (12 Apple Ads role names, read and write): 1.1.0
refuses to push with a role outside it, 1.2.0 leaves the role to this check. Finance itself still only reads (the kit's
Apple endpoints are read-only), and an agent changes nothing in Apple Ads without the owner's approval. Apple reports the
read-only API role as "API Read Only" since its Platform API (seen 2026-12-02), earlier as "API Account Read Only".

Response 200, pass:

```json
{ "activated": true, "keyState": "active", "sourceId": "…", "schedule": { "utcTime": "05:00" },
  "backfillDays": 88, "resendDays": 7, "windowMaxDays": 31, "currencyLocked": null, "timeZoneLocked": null }
```

The kit needs `activated: true`, `keyState: "active"` and `sourceId` in a passing answer (it reads `schedule.utcTime`
when present); a re-check of a key that is already active passes the same way.

Response 200, fail: `{ "activated": false, "code": "scope_too_broad", "keyState": "pending" }`. `keyState` is the
key's state after this check: `"pending"` for a key that never activated (it stays pending and the source stays
unconnected, "Erişim beklenenden genişse kaynak bağlanmaz") and for an active key the check stopped; `"active"` after
`read_failed` on an active key. growth-pull 1.1.0 ignores fields it does not know in a failed answer.

**When `check` is accepted.** Only with the key of the setup itself (the setup's `device_key_id`; a key made by
`rotate` takes over its predecessor's setup, §9.7), while that setup is `keys_reported`, `provider_done`,
`check_failed`, `active` or `connected` and not expired (an `active` or `connected` setup never expires, round 5,
§7.4.5); otherwise 409 `device_setup_closed` (growth-pull 1.1.0 maps it to exit 22, §9.9). The check works while
Finance is off (§9.4 step 11). So a connected source can be checked again at any time: "Tekrar kontrol et" opens the
fixed re-check task (§7.4.4; the source card offers it except while a re-setup has not activated, round 6), and a
passing re-check refreshes the stored proof and makes the kit write its timer again (which also repairs a timer after
a Node upgrade moved the `node` binary).

**A failed check with a key that is already active** (board decision 2026-11-28):

- `read_failed` does not stop the source. It is recorded as the setup's last check and shown as a warning: the source
  stays `connected` with `status_code = 'read_failed'` (the card's `statusCode`, `message` "Cihaz sağlayıcıdan
  okuyamadı."), the key stays active and `push` goes on. Since round 5 (D3) an accepted batch clears the warning, as
  does the next passing check (the setup's last check changes only with the next check).
- `scope_too_broad` (since 2026-12-02 only a list without roles; `account_count` before) stops it: the key goes back to
  `pending`, the source to `setting_up` with the code in `status_code` (the card reads it as Hata since round 5, D2, §7.2), and the kit's next daily run gets 403
  `device_key_pending` on its first request
  (`GET /device/status`; exit 20, no Apple call, no leak signal, §9.4) until a check passes. A failure on a key that is
  already stopped keeps it stopped and stores the latest code.
- On the Mac a failed check changes nothing: the timer stays loaded and the key and state files stay as they are. After
  a passing re-check the missed days are sent through `resumeFromDay` (§9.8).

On a pass, one transaction: the key becomes `active` (if it was pending), the setup `active` (a `connected` setup stays
`connected`), the source `connected` (`connected_at` on a move to connected, `status_code = null`, `last_error =
null`), `scope_proof` = the normalized payload with `checkedAt`, `expires_at = credentialExpiresAt`, and the setup's
agent, environment and device copied to `device_agent_id`, `environment_id`, `device_id`. An activation also revokes
(`superseded`) a previous active key of the source and a pending key that a failed re-check left on another, closed
setup; the pending key of another open setup (a re-setup in progress) stays. A re-check of an active key leaves a source
that is in `error` (a refused batch) as it is: the check proves the key, not the data. A failed check stores the check
as the setup's last check; a setup that never activated becomes `check_failed`, an activated one keeps its status.
Activity `business_finance.device_checked` `{ sourceId, setupId, keyFingerprint, passed, code, keyState, roles,
accountCount, campaignsSeen }` on every check, `business_finance.device_key_activated` `{ sourceId, setupId,
keyFingerprint }` on an activation, and `business_finance.device_key_suspended` `{ sourceId, setupId, keyFingerprint,
code }` when a failed check puts an active key back to pending. The screen derives "Yazma yetkisi: yok" from the roles;
the kit never attempts a write. `credentialExpiresAt` is the Apple client secret's expiry (at most 180 days); it is
`null` when the kit renews that secret itself.

As built (`evaluateDeviceCheck`, `evaluateBusinessDeviceCheck` in `device-channel.ts`; 2026-11-29 for the board
decisions): `BUSINESS_DEVICE_CHECK_STATES` (`device-setup.ts`) lists the five states; `connected` is closed, and neither
it nor `active` expires (round 5, D6). The normalized payload kept as `last_check` / `scope_proof` is `{ at, passed,
code, roles, accountCount, readOk, campaignsSeen, currency, timeZone, credentialExpiresAt, kit: { name, version } }`
(plus `checkedAt` on the source); a failed read's missing values are stored as `0`, `[]` and `null`. The setup view
shows the last check as `check` and on step 6 (§6.2.6), and the source card the last check of its key's setup as
`device.lastCheck` (round 5, D8). Tests: `business-finance-device-recheck.test.ts` (re-checks, the stop and its
recovery, the takeover, the provider-key rule, the cursor clamp; round 5: the re-check target and the screen's setup
after a re-setup, an activated setup that never expires) and `business-finance-device-routes.test.ts` (codes and
`keyState`; round 5: the check activating a setup while the module is off).

### 9.6 Ingest

`POST /api/companies/:companyId/business-finance/device/ingest`, signed with the active key. Body
`businessDeviceIngestSchema` (strict):

```json
{ "batchKey": "0f6d7c1e-3b7a-4a55-9d1e-2c8f7f9b1a20",
  "window": { "from": "2026-11-21", "to": "2026-11-27" },
  "currency": "USD",
  "accountTimeZone": "UTC",
  "rows": [
    { "day": "2026-11-27", "campaignId": "1500000001", "campaignName": "ABD genel arama", "country": "US",
      "spend": "44.10", "impressions": 1830, "taps": 21, "installs": 9, "tapInstalls": 7 } ],
  "campaigns": [ { "campaignId": "1500000001", "name": "ABD genel arama", "status": "ENABLED" } ] }
```

- `batchKey` is a UUID the kit makes per request; `window` covers whole days in the time zone of the report days
  (`accountTimeZone`; the kit asks Apple for UTC days and sends `"UTC"`), at most 31 days; every row's `day` is inside
  it. The batch is authoritative for the window: a day/campaign/country absent from it is zero (§6.6.4), so rows with
  all-zero values may be left out. The finance time zone stays Europe/Istanbul (plan §11 item 4); the source card shows
  the difference (`providerLocks.timeZoneDiffersFromFinance`).
- `campaignId` matches `^[A-Za-z0-9._:-]{1,64}$`; `country` is ISO 3166-1 alpha-2 or `null` (Apple's unknown
  country); `spend` is a non-negative decimal string in `currency` (`^\d{1,12}(\.\d{1,6})?$`); `impressions`, `taps`,
  `installs` and `tapInstalls` are whole non-negative numbers (`impressions` and `tapInstalls` optional). `installs` is
  Apple's total installs (`total_installs` in the 1.0.0 pack) and `tapInstalls` is Apple's tap installs
  (`tap_installs`); `(day, campaignId, country)` is unique within a batch. The example campaign id is a made-up value
  (examples never use Apple's test campaign id, which Adapty excludes).
- Mapping to the batch writer (`deviceIngestBatch` in `ingest.ts`): `ad_spend` ledger rows
  (`amountCents = majorToCents(spend)`), `ad_impressions`, `ad_taps`, `ad_installs` (from `installs`) and
  `ad_tap_installs` (from `tapInstalls`) measures, campaign upserts from `campaigns` and the rows' names. Zero values
  write no row (the window zeroes an earlier one). A row day outside the window and a repeated
  `(day, campaignId, country)` answer 422 `ingest_rows_invalid` with indexes into `rows` (list `"rows"`); the funnel's
  tap → install step uses `ad_tap_installs` when present (§4.7).
- Row count (round 5, review finding #3): the schema sets no row cap, and a batch may carry up to 28,000 rows
  (`BUSINESS_INGEST_LIMITS.deviceRows`), more than a 2 MB body can hold, so any body under 2 MB passes the row count
  whatever the kit's split (it splits by days and at 1.5 MB only). More rows answer 422 `ingest_rows_invalid` with
  `{ list: "rows", index: null, reason: "too_many_rows" }` and show the source as Hata (§6.6.9). Campaigns (round 6,
  decision 4): the schema sets no campaign cap either, and more than 5,000 (`campaignRows`) answer the same 422 with
  `list: "campaigns"`, never a 400 without a code.
- The first accepted batch locks `currency` and `accountTimeZone`; a later change gets 409 `currency_changed` /
  `timezone_changed` until the owner resets the locks. A refused batch (409 lock, 422 rows or rate, 403 scope) shows
  the source as "Hata" with the code (`bad_request` for rows and scope) and writes `business_finance.source_error` once
  per move into `error`; the next accepted batch clears it, and since round 5 also a `read_failed` warning (D3, §6.6.8).
- Response 200, counts only (the key reads nothing):

```json
{ "batchKey": "…", "window": { "from": "2026-11-21", "to": "2026-11-27" },
  "ledger": { "inserted": 0, "updated": 3, "unchanged": 18, "zeroed": 0, "skippedVoided": 0, "adjusted": 0 },
  "measures": { "inserted": 0, "updated": 4, "unchanged": 38, "zeroed": 0 },
  "campaigns": { "inserted": 0, "updated": 2 }, "resumeFromDay": "2026-11-28" }
```

- **The answer's `window` is exactly the `{ from, to }` the kit sent** (contract revision 6, a go-live rule): no other
  key inside it and the same day strings. growth-pull 1.1.0 compares it with `isDeepStrictEqual`; anything else makes
  it exit 40 after the server stored the batch, re-send three times a day, and nothing shows in Finans. Pinned by a
  server test (`business-finance-device-routes.test.ts`, and the cursor test of
  `business-finance-device-recheck.test.ts`; round 5 adds a 5,022-row batch in `business-finance-ingest.test.ts`).
  New top-level fields and new counters inside `ledger`, `measures` and `campaigns` are fine; the next kit version
  compares only `from` and `to`.
- Re-send in parts (contract revision 4): each accepted window that covers a waiting re-read day moves the cursor to
  `window.to + 1` (§6.6.8), and the answer's `resumeFromDay` is computed after the write (§9.8), so after a failed part
  the next run goes on from there. A window that starts after the first owed day opens the cursor there first (round 5,
  D1), so `resumeFromDay` can move back to that day. The kit's windows are at least 2 days (Apple refuses a one-day
  daily report, §9.9).
- Errors: 400 validation, 401/403 (§9.4), 409 `source_not_accepting` / `currency_changed` / `timezone_changed` /
  `business_finance_disabled` (the module is off), 413, 415, 422 `ingest_rows_invalid` (first 20 indexes in `details`,
  or `too_many_rows`) / `fx_rate_missing`, 429, 503 during an idle drain.

#### 9.6.1 Keyword rows (2026-12-03, server side; a kit that sends them: growth-pull 1.3.0)

`keywordRows` is an optional list in the ingest body: `{ day, campaignId, adGroupId, adGroupName?, keywordId, keyword,
matchType?, country (ISO or null), spend, impressions?, taps, installs, tapInstalls? }`, spend in the batch's
`currency`. Absent = the batch leaves the source's keyword rows alone (every kit up to 1.2.1). Present, even empty =
it replaces the source's keyword rows of the window's days, in the batch's transaction, after the campaign rows. A
day outside the window, a repeated (day, keyword, country) or more rows than `BUSINESS_INGEST_LIMITS.deviceRows`
refuse the whole batch with 422 `ingest_rows_invalid` (list `keywordRows`); a row of a campaign the source does not
know is left out. The answer is unchanged (no new field; `window` echoes the request). Keep the body under the 2 MB
limit: send keywords with `country: null` (all countries together) unless a per-country split is asked for, since
the campaign rows of the same window must go in the same batch (a batch is authoritative for its window).

### 9.7 Rotate

`POST /api/companies/:companyId/business-finance/device/rotate`, signed with the active key. Body
`{ "newPublicKeyPem": "-----BEGIN PUBLIC KEY-----\n…" }`. The server checks a P-256 SPKI key with a new fingerprint
(409 `device_key_in_use`), then in one transaction inserts the new key as `active` and revokes the old one
(`rotated`, `replaced_by_key_id`). Response `{ "keyId": "…", "fingerprint": "<64 hex>" }`. For 10 minutes the old key
may repeat the identical call and gets the same answer (a lost response must not lock the device out). The kit stores
the new key before the call (`device-key.next.pem`, contract revision 4), repeats the identical call after a lost
answer, makes the new key its active key only after the answer and then deletes the old one. Rotation is by hand only
(`rotate --source <sourceKey>`); growth-pull 1.1.0's `push` never rotates. Activity
`business_finance.device_key_rotated` `{ sourceId, setupId, oldFingerprint, newFingerprint }`.

**The new key takes over the setup** (board decision 2026-11-28, contract revision 5): in the same transaction the
setup that names the old key gets the new key as its `device_key_id`, and the new key's `setup_id` is that setup. So
`check`, "Tekrar kontrol et" and the kit's timer repair keep working after a rotation by hand (§9.5), and a first batch
signed with the new key still moves an `active` setup to `connected`.

As built (`rotateDeviceKey`): the body passes the §9.3 secret detector and the strict schema; a key that is not an EC
P-256 SPKI public key answers 422 `device_report_invalid`. Locks: the source row, the setup that names the old key, then
the key. The old key is revoked before the new one is inserted (one active key per source). A key whose setup no longer
names it (none in practice) gives its successor no setup (`setup_id = null`), and that key's `check` answers 409
`device_setup_closed`. Rotation works while Finance is off (round 6, decision 1; §9.4 step 11): its 409 codes are
`device_key_in_use` and `source_not_accepting`.

**Lock order of the device channel** (round 5, review finding #9): every transaction that touches a device source locks
the source row first, then setup rows, then key rows: the setup start (with a restart), cancel, the expiry settle, the
check, the rotation, the report's failure branch and `failSetupForProviderKey` already did; the keys report now takes
the source row after its provider-key advisory lock (taken nowhere else) and before the setup row (§9.3), disconnect
locks the open setups before it revokes keys (§7.5), and the re-check locks the source row before it reads setups and
keys (§6.2.6). The batch writer takes its source lock first too (§6.6.6) and, since round 6 (decision 5), moves the
setup to `connected` before it updates the key's `last_used_at` (it updated the key first before), so the order holds
in every device transaction. `business-finance-device-setup.test.ts` probes the report, the disconnect and (round 6)
the batch writer's order with `NOWAIT` locks.

### 9.8 Status

`GET /api/companies/:companyId/business-finance/device/status`, signed with the active key. Response:

```json
{ "sourceId": "…", "keyState": "active", "connectionStatus": "connected", "schedule": { "utcTime": "05:00" },
  "resumeFromDay": "2026-11-26", "resendDays": 7, "backfillDays": 88, "windowMaxDays": 31,
  "currencyLocked": "USD", "timeZoneLocked": "UTC", "serverTime": "2026-11-28T05:00:02.000Z" }
```

`resumeFromDay` is the earlier of `resend_from` and `last_data_day + 1` when both exist, else the one that exists,
else `yesterday − 87`; then it is clamped to no earlier than `yesterday − 87` (decided 2026-11-28, built 2026-11-29).
The earlier day wins so that a re-read asked from a day after an outage does not skip the outage's missing days (before,
`resend_from` won even when it was later). The clamp follows Apple's 88-day report history: an older day can never be
sent. `keyState` stays in the answer; a value other than `"active"` makes `push` stop with exit 20. Each `push` reads
it first and sends from
`min(resumeFromDay, yesterday − 6)` to yesterday in chunks of at most 31 days, oldest first: the server moves a waiting
re-read's cursor (`resend_from`) past each accepted chunk that covers it (§6.6.8), so after a failed chunk the next
`push` resumes where the last accepted one ended. (The order is not written in the kit task's board copy, revision 3.
A waiting re-read does not depend on it: with chunks sent newest first the device sends some days again on its next
runs and loses none, §6.6.8. The gap left open on 2026-11-29, a newest-first run after an outage whose older chunk is
refused while its newer one moves `last_data_day` past the refused days, is closed in round 5 (D1): the newer chunk's
batch opens `resend_from` at the first owed day, so the next `resumeFromDay` starts there, §6.6.8.) Nothing else is
readable with the key. The status answers while Finance is off too (round 5, §9.4 step 11).
"Yesterday" is in the time zone of the report days (the locked `provider_time_zone`, `"UTC"` before the first batch);
the ingest answer carries the same `resumeFromDay` after its write (`businessDeviceResumeFromDay` in `device-channel.ts`).

As built: the floor is `businessDeviceHistoryFloor` (since round 5 in `device-history.ts`, the one copy of the formula,
with `businessDeviceReportTimeZone`, `businessDeviceYesterday` and `businessDeviceHistoryFloorFrom`; the batch writer's
cursor rules use the same helpers, D4). A re-read cursor that aged past it (an outage
longer than 88 days, or a request near the limit) could otherwise never be covered by a window, and the device would
send 88 days every day without the re-read ever ending; so `POST /device/ingest` first moves such a `resend_from` up to
the floor, in the batch's own transaction (taking the batch writer's source lock first; the report zone is the locked
one, else the batch's), and the batch writer's cover rule (§6.6.8) then moves it on as usual. A refused batch rolls
the move back with everything else.

### 9.9 Exit codes

| Code | Meaning |
|---|---|
| 0 | done |
| 1 | not macOS (kept from 1.0.0; contract revision 4) |
| 2 | usage error (kept from 1.0.0; contract revision 4) |
| 10 | configuration missing (run `configure`) |
| 12 | Apple authentication failed |
| 13 | Apple read failed |
| 14 | provider access wider than allowed (`scope_too_broad`) |
| 15 | provider account count differs (`account_count`) |
| 20 | Paperclip refused the key (401/403) |
| 21 | Paperclip refused the request (400/415/422) |
| 22 | Paperclip conflict (409) |
| 23 | Paperclip rate limit after retries (429) |
| 24 | Paperclip unavailable after retries (5xx, 503, network) |
| 30 | setup closed or expired |
| 31 | key revoked |
| 40 | internal error |

Notes from the board's answers to growth-pull 1.1.0 (contract revisions 4–6):

- A closed or expired setup answers 409 `device_setup_closed` (report and `check`); growth-pull 1.1.0 maps it to exit
  22 and prints the code. That is accepted for 1.1.0; the next version maps it to 30.
- The kit reads the machine code from `code`, then `error.code`, then `error` when it is code-shaped
  (`^[a-z][a-z0-9_]{0,63}$`), else it prints `http_<status>`; it never prints or stores `error` text or `details`.
- One Mac serves one Apple Ads source: a second source's setup on the same Mac gets 409 `device_provider_key_in_use`
  (§9.3); the kit prints it, exits 22 and stores nothing for that source.
- A key that a failed check stopped (§9.5) makes the daily run exit 20 on its first request (`GET /device/status`,
  403 `device_key_pending`), without an Apple call.
- The kit's windows are at least 2 days: it never sends a one-day chunk, because Apple refuses a one-day daily report.

### 9.10 What the kit must never print or log

Private keys (device or provider), provider ids (Client ID, Team ID, Key ID, org id), Apple client secrets and access
tokens, IP addresses, HTTP request or response bodies, environment variables (agent runs carry the device's
Claude credentials), and the run's `PAPERCLIP_API_KEY`. It prints only fingerprints (first 16 hex characters), counts,
day ranges and codes, and never passes a secret on a command line.

The kit never calls any IP echo or other third-party IP service and never changes the Mac's network (owner,
2026-11-15: no IP lock on the collector). It talks only to Apple Ads (read) and to Paperclip.

### 9.11 Retries and clock

Retry 429, 503, other 5xx and network errors with exponential backoff (1 s doubling, at most 5 tries per run,
honoring `Retry-After`); never retry other 4xx (the source card shows Hata with the code). An unsent day range is
re-sent on the next run through `resumeFromDay`. The device clock must be within 300 seconds of real time (NTP).

### 9.12 Setup on a Mac that already has a working 1.0.0 key (added 2026-11-28, contract revision 2)

When `setup` reuses the provider key (`providerKeyReused: true`) and the provider ids are already in the kit's config,
`setup` does not stop after the report. It runs `check` at once, signed with the pending device key, and prints the
check's result line (`OK activated` or `FAIL <code>`) as its last line. The server accepts `check` in that state
(`keys_reported`, §7.4.4), and a passing check activates the key and connects the source with no further step from the
owner (no "Yaptım", no `configure`). The setup view then shows steps 3 to 5 as done earlier on this device
(`steps[].note: "reused"`, "Bu cihazda daha önce yapıldı"; only when `providerKey.reused` and the last check passed).

When the ids are not there yet, `setup` ends after the report as in §9.1, and the owner runs `configure` (step 5).

---

## 10. Decision cards

### 10.1 Common mechanics

- **One host task per card.** An agent's new confirmation on a task expires its own older pending confirmations
  there (`superseded_by_newer_request`), so finance cards never share a task. The host task:
  `issueService(db).create(companyId, { title, description, status: "todo", projectId: <area or source product> ?? null,
  assigneeAgentId: null, createdByUserId | createdByAgentId, originKind: "business_finance_card", originId: linkId }, tx)`.
  Nobody works on a host task: its fixed description says the task only carries the card and links to Finans, and
  agents read outcomes through the finance routes (so `wake_assignee` wakes nobody). The first design assumed that
  owners can read every task, so the deciders always see it; that is wrong for a private product, whose host task is
  private too (decision B of the phase-2 review, as built below).
- **Route.** Finance builds the `PreparedDecisionRoute` (`server/src/services/departments/decision-routing.ts:53`)
  itself: `{ category, departmentId, deciderUserIds, card, urgency: "normal",
  deadlineAt: now + DECISION_DEADLINE_HOURS.normal × 1 h, source }`.
  - Budget request, overrun and connection cards: `deciderUserIds = departmentService(db).activeOwnerUserIds(companyId)`,
    `departmentId = null`, `source = "business_finance_owners"`: explicit owners, so a marketing room never approves its
    own budget, and the card works in a company without rooms.
  - Stop cards: `decisionRoutingService(db).prepare({ …, category: "marketing", enforceCard: true })`; when it returns
    `null` (no rooms) the owners decide as above. As built (phase 2): the deciders of the room that decides marketing,
    resolved with `departmentService.resolveRoutingTarget({ category: "marketing" })`, else the owners (§10.4).
  - Every card is checked with `lintDecisionCard` (`packages/shared/src/departments.ts:1942`) → 422
    `decision_card_invalid`.
- **Creation.** `createRoutedDecisionCard(tx as unknown as Db, { issue, actor, kind: "request_confirmation", title,
  payload: { version: 1, prompt, acceptLabel, rejectLabel }, continuationPolicy: "wake_assignee",
  idempotencyKey: "business-finance:link:<linkId>", route })` (`server/src/services/departments/decision-cards.ts:57`)
  creates the interaction, records the `decision_routes` row (so the answer hook fires) and logs
  `issue.thread_interaction_created` and `decision.routed`. `actor` is built as in `server/src/routes/departments.ts`
  (an agent needs its run id).
- **Sequence.** (a) Compute every number on the server; (b) one transaction: advisory lock
  `paperclip:business-finance:<kind>:<subject>`; duplicate check through the link indexes; the budget row change
  (requests); the host task; the link (`interaction_id` null); the card with the same transaction handle; the link's
  `interaction_id`; the finance activity row; commit. If the interaction service cannot run inside the caller's
  transaction (to verify while implementing), the card step runs after commit and a failure is compensated: link →
  `cancelled`, budget → `draft`, host task → `cancelled`, and the error is returned.
- **Answers** go through the existing answer routes and the Decision Center; owners may answer every routed card. No
  undo, no counter-amount, default deadlines (H10). Unanswered cards escalate to the owners after 48 hours (a no-op
  for owner cards).
- **Texts** are Turkish server templates in `server/src/services/business-finance/card-texts.ts`, built from the frozen
  numbers (§3.3 formatting, no suffix on variables except after `$`). Names are cut with an ellipsis to fit
  `DECISION_CARD_LIMITS` (question 100, what and why 300, ifYes and ifNo 240); numbers are never cut.
  `technicalDetails` (≤ 20,000, shown collapsed) carries every number as plain lines.

As built in phase 1b (round 7, 2026-11-29; `decision-cards.ts`, `decision-hook.ts`, `card-texts.ts`):

- **One transaction, no compensation path.** Opening a card holds, in one transaction, the advisory lock, the
  duplicate checks, the budget row change, the host task, the link, the card (`createRoutedDecisionCard` on the
  transaction handle; the interaction service nests its own transaction as a savepoint), the link's `interaction_id`
  and the activity rows. A test injects a fault after the card step and sees the task, link, interaction and route
  roll back together, so the compensation path above is not built (§13.4). The card helper publishes its two upstream
  live events (`issue.thread_interaction_created`, `decision.routed`) as soon as it writes them, before the commit; every
  other row is published after the commit.
- **Agent openers** pass `assertAgentRunWriteAllowed` inside the card transaction (§5.2 notes).
- **Host task.** `originKind: "business_finance_card"` (now in `ISSUE_ORIGIN_KINDS`) with the link id as `originId`,
  status `todo`, unassigned, `projectId` = the area's or the requested product. Its fixed three-line description says the
  task only carries the card, the answer is final, and the result shows on Finans › Bütçe or Kaynaklar. Titles:
  "Bütçe isteği: {alan} · {Ay YYYY}", "Bütçe aşımı: {alan} · {Ay YYYY}", "Bağlantı isteği: {servis} · {ürün}".
- **The host task stays with its open card** (decision A of the phase-1b review, 2026-11-29;
  `server/src/services/business-finance/card-task-guard.ts`, three marked calls in `server/src/routes/issues.ts`).
  Deleting the task would delete the card's interaction and, by cascade, its link, leaving a requested budget with no
  card; closing it would end the card without an answer. So, while the card's link is open: `DELETE /api/issues/:id`
  answers 409 `business_finance_card_open` for every actor, owners included (`assertFinanceCardTaskDeletable`, next to
  `assertIssueNotInDesignHistory`); the card is answered, or its task closed, instead. A status change to `done` or
  `cancelled` (`PATCH /api/issues/:id`, right after the mutation-access check) and a review-approval comment whose
  execution-policy transition would close the task (the comment route) are allowed only for the company's owners and
  the local board (`assertFinanceCardTaskClosable`, `resolveFinanceViewer`'s owner rule; they decide every finance
  card); anyone else, agents included, gets 403 `business_finance_card_owner_required`, and a refused comment is not
  stored. Both refusals carry `details.params` `{ linkId, kind }` and a Turkish-only message, and both read nothing for
  a task of another origin. Once the link is settled, the host task is an ordinary task again. A tree-control cancel is
  guarded since phase 2 (round 10, a phase-1b follow-up; `assertFinanceCardTreeCancellable` in `card-task-guard.ts`,
  one marked import and one marked call in the upstream `server/src/routes/issue-tree-control.ts`):
  `POST /api/issues/:id/tree-holds` with mode `cancel` whose tree (the root or any descendant) holds a host task that is
  not closed and whose finance card link is open answers 403 `business_finance_card_owner_required` (`details.params`
  `{ linkId, kind, issueId }`) before the hold is created, unless the caller is an owner or the local board; other modes
  and trees without an open card are not affected, and the guard makes one recursive read, only for a cancel. Still not
  guarded: other system paths that move a task to `done` or `cancelled` through the issue service (§13.4); settle-on-read
  recovers such a card. A delete that bypasses the routes (a database-level delete) is recovered by settle-on-read
  (§10.6).
- **Route.** `departmentId: null`, source `business_finance_owners`, the active owners named explicitly (a marketing
  room is never asked, also when one exists), deadline now + 24 h, categories `budget` and `access_security`.
- The "Açan: …" footer is in `technicalDetails` and in the money block's `openedBy`.

As built in round 13 (decision B of the phase-2 review, 2026-11-29; `card-audience.ts`):

- **A card on a private product stays visible to the people who decide it.** The host task sits in its product's
  project (the area's, the requested source's, the ad campaign's or the Paperclip campaign's), and upstream makes a task
  in a private project private: only its creator, its access grants and the project's access members read it. The
  Decision Center leaves out cards on tasks the viewer cannot read (`issueReadSqlCondition`), and an unseen open card
  would block the next card for the same work (`stop_card_exists`, `budget_request_open`). So when the created task is
  private, `openFinanceDecisionCard` gives the card's audience (the route's deciders and the company's active owners,
  who may answer every routed card) an explicit read grant in the card transaction (`grantFinanceCardAudience`: one
  upstream `issue_access_grants` row per person, subject `user`, source `explicit`, under upstream's per-person lock),
  each logged as `issue_access_grant.created` by the opener (§12.1). This covers stop cards, campaign budget requests
  and the budget, overrun and connection cards. The task stays in its private project, so other members never see the
  product's name through it.
- Settle-on-read restores a missing grant (§10.6), so a person who became an owner later, a project made private later
  or a revoked grant are fixed on the next finance read; giving back a grant someone revoked by hand on an open
  card's task is intended, because the deciders always see their card.

### 10.2 Budget request ("Bütçe ve para")

- Opened by `POST /budget-requests` (a marketing decider, or an owner who prefers a card; an owner usually sets the
  budget directly). Deciders: the active owners. Category `budget`, which is never offered as a standing rule
  (`DECISION_DELEGATION_EXCLUDED_CATEGORIES`).
- Host task title: "Bütçe isteği: {alan} · {Ay YYYY}".

| Field | Template |
|---|---|
| question | "{alan} {Ay} bütçesi {mevcut} $'dan {istenen} $'a çıksın mı?" (increase) · "… {istenen} $'a insin mi?" (decrease) · "{alan} için {Ay} bütçesi {istenen} $ olsun mu?" (no current plan) |
| what | "Aylık bütçe {istenen} $ olur." + " Artış şu kampanyalara gider: {adlar}." when campaigns are selected |
| why | the requester's reason (a person's words), cut to 300 |
| ifYes | "{Ay} planı {istenen} $ olur. Harcama tavanını reklam panelinde doğru cihazdan bir kişi ya da uygulamanın ajanı değiştirir." |
| ifNo | "{Ay} bütçesi {mevcut} $ kalır." · "Bu ay için onaylı bütçe olmaz." |
| buttons | "Onayla" / "Reddet" |
| technicalDetails | evidence per campaign (spend, paid subscribers, cost per subscriber, 7/30/60-day ratios, payback, verdict, "Dikkat"), this month's status (plan, spent, forecast, fill day), the expected effect (§4.10), the expected targets, the last two requests of the area with their results (§4.8) |

Answer hook mapping (every update guarded by `status = 'requested'`, so it runs once):

| Outcome | Budget | Link | Host task | Activity |
|---|---|---|---|---|
| `approved` | `approved` (`decided_by_user_id`, `decided_at`); the previous approved budget of the same subject and month → `superseded`; a draft area → `active` | `approved` | `done` | `business_finance.budget_approved` |
| `rejected` | `rejected` | `rejected` | `done` | `business_finance.budget_rejected` |
| `changes_requested` | `draft`, `decision_note` = the answer's note | `changes_requested` | `done` | `business_finance.budget_changes_requested` |
| `expired` / `cancelled` (deadline expiry, supersede, withdraw, closed task) | `draft` | `expired` / `cancelled` | `cancelled` | `business_finance.budget_request_closed` |

The last row never reaches the answer hook; it is settled on read (§10.6). A budget row is therefore never stuck in
`requested`. Since the phase-1b review (decision A, 2026-11-29) this also holds when the card's link is gone: the
issue routes refuse to delete an open card's host task (§10.1), and a budget still `requested` with no open link goes
back to a draft on the next finance read (§10.6).

As built in phase 1b (round 7):

- **Opening.** With `fromDraftId`, that draft row itself becomes `requested` and keeps its `drafted_by_*` (404 when it is
  not a draft of the same area and month) and, when the body leaves `expected` out, the draft's expected targets
  (review #6, 2026-11-29; `expected: {}` drops them, §6.3.5); without it a new row is inserted. `previous_budget_id`
  is the plan in effect in the requested month. The frozen evidence's `monthStatus` is the **current** month's status
  (`planCents` `0` without a plan); the selected campaigns carry this month's spend inside the area, `ratio60` null and
  verdict `early` until phase 2, and `expected_effect` is computed with the shared `expectedEffect` and is null in phase
  1b (no 60-day ratios). A campaign belongs to the area when it is mapped to it, or unmapped with spend rows in it
  (else 422 `campaign_not_in_area`). A campaign budget request (`roadmapItemId`) answered 422 `area_required` until
  round 12, which builds it (below).
- **Hook.** `approved` also sets `previous_budget_id` to the superseded plan; `rejected` sets `decided_by` and
  `decided_at` and no note; `changes_requested` sets the draft and `decision_note` (the decider's reason, cut to 1,000
  characters) and leaves `decided_by` null; `expired` and `cancelled` go back to draft. When the area already has
  another draft for that month (written while the card waited), that draft moves to `superseded`, because the partial
  unique index allows one draft per area and month and the returning request, which carries the decider's note, keeps
  the slot; the activity row names them (`supersededDraftIds`). Host tasks are closed `done` after an answer and
  `cancelled` when the card ended without one. Round 8 (decision 2): the hook locks the area row first; an approval
  that meets an archived area (a race, since archiving is refused while a request waits) is not applied: the request
  goes back to a draft so no budget row stays `requested`, the link keeps the answer and the activity row says
  `applied: false`.
- **Text variants** beyond the table: an amount equal to the current plan uses the no-plan question; `ifNo` without a
  plan reads "{Ay} için onaylı bütçe olmaz." (the table's "Bu ay için…" is wrong for a later month); non-ad areas
  (`creative`, `store_page`, `content`) drop the ad-panel sentence from `ifYes`; `what` names campaigns only for an
  increase or a first plan.

**A Paperclip campaign's own budget request** (round 12, `campaignBudgetRequestCardTexts`; opened by
`openCampaignBudgetRequestCard`, §6.3.5). Deciders: the active owners; category `budget`; buttons "Onayla" /
"Reddet"; no expected effect.

| Field | Template |
|---|---|
| question | "{kampanya} kampanya bütçesi {mevcut} $'dan {istenen} $'a çıksın mı?" (increase) · "… {istenen} $'a insin mi?" (decrease) · "{kampanya} kampanyası için bütçe {istenen} $ olsun mu?" (no approved budget, or the same amount) |
| what | "Kampanyanın toplam bütçesi {istenen} $ olur." |
| why | the requester's reason, cut to 300 |
| ifYes | "Kampanya bütçesi {istenen} $ olur; elle girilen giderler ve ajan maliyeti bu bütçeye sayılır, reklam harcaması alanının bütçesinde kalır." |
| ifNo | "Kampanya bütçesi {mevcut} $ kalır." · "Kampanyanın onaylı bütçesi olmaz." |
| technicalDetails | the campaign, product and dates, the current and requested budget and the difference, what counts against the budget up to `asOfDay` (manual and agent cost, budget use), the linked ad spend (counted in its areas' budgets), screen revenue and ratio, payback, verdict with the campaign's target, the expected targets and the requester (with "ajan taslağından" for an agent's draft) |

The host task title names the product only, "Kampanya bütçesi isteği: {ürün}" (never the campaign: the title goes into
`issue.created`, which agents read, H11); the card and its thread title name it, "Kampanya bütçesi isteği:
{kampanya}"; the task description points to Yol haritası › kampanya › Para. The answer hook maps the outcomes as the
table above does, under the campaign budget lock: an approval supersedes the campaign's approved budget; an approval
that meets an archived or deleted campaign is kept as an answer only (the request goes back to a draft, `applied:
false`), and a budget request whose subject is gone (its area or campaign row deleted) is not applied either (before
round 12 it was approved with no subject); a request that goes back to a draft supersedes the campaign's other drafts.

### 10.3 Overrun ("Bütçe ve para")

- Opened by `POST /budget-overruns` (an authorized agent with a run, or an owner) for an area of the current month
  whose status is `will_exceed`; one per area and month. Frozen `details`: plan, spent, forecast, `overByCents`
  (rounded up to whole dollars), `newAmountCents = plan + overBy`, fill day, pace.
- Deciders: the active owners. The host task is unassigned (§10.1).

| Field | Template |
|---|---|
| question | "{alan} bütçesi ay bitmeden dolacak: {fark} $ ek verilsin mi?" |
| what | "{plan} $'ın {harcanan} $'ı harcandı; bu hızla {gün} tarihinde dolar." |
| why | "Ay sonu tahmini {tahmin} $; son 7 günün harcama hızıyla hesaplandı." |
| ifYes | "Tavan {yeni} $ olur, reklamlar ay sonuna kadar sürer. Tavanı reklam panelinde bir kişi değiştirir." |
| ifNo | "Tavan {plan} $ kalır; dolunca reklamlar ay sonuna kadar durur." |
| buttons | "{fark} $ ek ver" / "Tavanı koru" |

Hook: `approved` → a new approved budget (`amount = newAmountCents`, `previous_budget_id` = the old one, reason "Aşım
kartı") and the old one `superseded`; link `approved`; activity `business_finance.overrun_approved`. `rejected` → link
`rejected`; activity `business_finance.overrun_declined`. The card footer says who opened it ("Açan: {ajan ya da
sahip} · ay sonu tahmini bütçeyi aştığı için").

As built in phase 1b (round 7; decisions 2 and 4 in round 8): the numbers come from `loadBusinessBudgetMonth`, the
loader Bütçe reads (§6.3.5), so the card and Bütçe always agree; `overByCents` is rounded up to whole dollars and the
link freezes the extra fields of §2.3.11. Only the current month can get a card (409 `no_overrun` otherwise). The hook
writes the frozen new amount only while the month's approved budget is still the one the card was computed from (none
yet when the plan was carried over) and the area is not archived; otherwise the link is still approved, no budget
moves and the activity row says `applied: false`. With a carried-over plan, a new approved budget is inserted for the
month and the earlier month's budget is not superseded. On the new budget `previous_budget_id` is the frozen plan,
`requested_by_user_id` the opener when a person opened the card, `requested_at` the time it opened. A card that ends
without approval (rejected, changes requested, expired, cancelled) logs `.overrun_declined` with its `outcome`. Text
variants: a plan already used up reads "{alan} bütçesi doldu: {fark} $ ek verilsin mi?" with `what` "…; bütçe {gün}
tarihinde doldu."; with no fill day `what` ends after "harcandı."; a non-ad area reads `ifYes` "Tavan {yeni} $ olur; bu
alanda harcama ay sonuna kadar sürebilir." and `ifNo` "Tavan {plan} $ kalır; bu ay için ek harcama onaylanmaz."

### 10.4 Stop or continue ("Pazarlama", phase 2)

- Opened by `POST /campaign-stops` (owner, marketing decider, or an authorized agent with a run) for an ad campaign
  whose verdict is `losing`, while stop cards are on; one open card per campaign; after "Devam et" a new card is
  allowed 14 days later (`BUSINESS_STOP_CARD_COOLDOWN_DAYS`).
- Deciders: the room that decides `marketing` (first answer counts; owners may answer too).

| Field | Template |
|---|---|
| question | "{ürün} · {kampanya} reklamı durdurulsun mu?" |
| what | "“{kampanya}” kampanyası reklam panelinde durdurulur." |
| why | "{Ay} harcaması {harcama} $, {n} ücretli abone (abone başı {maliyet} $); 60 günde her 1 $ {oran} $ getiriyor, hedef en az {hedef} $." |
| ifYes | "Kampanya durur; ayda yaklaşık {harcama} $ harcanmaz. Durdurmayı doğru cihazdan bir kişi ya da uygulamanın ajanı yapar." |
| ifNo | "Yayında kalır; 14 gün sonra yeniden ölçülür." |
| buttons | "Durdur" / "Devam et" |

Hook: `approved` → link `approved`, the Getiri row shows "Durduruldu (karar)", activity `business_finance.stop_decided`
`{ decision: "stop" }`; `rejected` → `{ decision: "keep" }`. Paperclip changes nothing in the ad panel.

As built in phase 2 (round 10: `stop-cards.ts`, `stop-decisions.ts`, `card-texts.ts` `stopCardTexts`, the stop block of
`decision-hook.ts`; round 11: decisions 4 and 5):

- **Opening.** Who may call, the refusal order and the codes are in §6.4. Every number is computed on the server with
  Getiri's rules (`loadBusinessCampaignNumbers`) and frozen in the link's details (§2.3.11), so the card and the
  campaign's Getiri row agree; the body carries the campaign id only (H2). The card opens through the finance card
  core, `openFinanceDecisionCard` (`decision-cards.ts`, now exported with an optional `route` from `prepare`; the owner
  route stays the default): one transaction with the host task, the routed `request_confirmation`, the link and the
  activity rows. Category `marketing`, buttons "Durdur" / "Devam et".
- **Deciders** (decision 4 of round 11): the deciders of the room that decides `marketing`, the same people who read as
  marketing deciders (§5.1 item 3), resolved with `departmentService.resolveRoutingTarget({ category: "marketing" })`;
  a company without such a room, or a room without deciders, sends the card to the owners. The area's own room
  (`business_areas.department_id`) is not used for stop cards in this version; owners may answer every routed card.
- **Texts.** The table above, with these variants: the paid-subscriber clause reads "ücretli abone verisi yok" when
  Adapty sent no paid-subscriber row and "ücretli abone gelmedi" for zero; `why` names the verdict's age from
  `verdict_days` ("{n} günde her 1 $ …", correct for 30 or 45 too) and the profitable minimum the verdict used (the
  area's own target or the settings value); `why`'s month is the month of the last complete day, so on the 1st the
  card reads the whole previous month instead of an empty one. `ifYes`'s "ayda yaklaşık {harcama} $" uses the
  campaign's spend over the last 30 complete days (`last30SpendCents`, `asOfDay − 29` … `asOfDay`; decision 5 of round
  11), not the month to date, so a card opened early in a month does not read a partial month as a month. The technical
  details list every frozen number, the "Dikkat" line for a brand-search campaign, and at most three profitable
  campaigns of the same product with their cost per paid subscriber, cheapest first. The host task's title is
  "Durdurma kararı: {ürün} · {kanal}" and never names the campaign, because the task title goes into the upstream
  `issue.created` activity row, which agents read (H11); the card and its thread title ("Durdurma kararı: {ürün} ·
  {kampanya}") name it. The host task's description points to Finans › Getiri.
- **Answers** (the stop block of `settleDecisionLink`, §10.6). "Durdur" (`approved`) writes `answer: "stop"` on the
  link's details; "Devam et" (`rejected`, and a "change it", `changes_requested`, which also leaves the campaign
  running) writes `answer: "keep"` and `reopenAfter` = the answer's `outcome_at` + 14 × 24 h; an expired or cancelled
  card records neither. Only "Devam et" starts the 14-day wait: an approved card does not hold the campaign back, so a
  campaign that still loses may get a new card. `business_finance.stop_decided` carries `decision` `stop`, `keep` or
  null.
- **Where it shows.** Getiri's row `decision` (§6.4), the money block's `stop` variant (§6.3.6, §10.7), the marketing
  room's "Para" tab and the phone's "Kararlar" (§11.1), and since round 12 the attention list of Genel bakış and the
  phone: an open card, and a losing campaign that needs one (`stop_card`, §4.1.4).
- **The 14-day wait on the screens** (round 13, decision C of the phase-2 review). Getiri's row `decision` carries
  `reopenAfter` while a "Devam et" wait runs and turns null once it is over, by the same rule as `stop_card_too_soon`
  and the attention list (`stopDecisionStands`, §6.4). Getiri, its side panel and the room's tab show the day ("Devam ·
  {gün} tarihine dek; o gün yeniden ölçülür", "{gün} tarihinde yeniden ölçülür") and offer no new card before it; a
  refused card's `stop_card_too_soon` names the day from `details.reopenAfter`. A "Devam et" with no known end holds
  nothing.
- **Cards on a private product** (round 13, decision B): the marketing deciders and the owners get a read grant on the
  host task (§10.1), so the card shows in their Decision Center and its answer routes accept them.

### 10.5 Connection request ("Erişim ve güvenlik")

- Opened by `POST /connection-requests` (§7.6). Deciders: the active owners. Category `access_security`. The host
  task is unassigned (§10.1).

| Field | Template |
|---|---|
| question | "{ürün} için {servis} {okuma} bağlantısı kurulsun mu?" (for example "Örnek uygulama A için Apple Ads okuma bağlantısı kurulsun mu?") |
| what | device flow: "Uygulamanın kendi cihazında yalnız okuyan bir {servis} bağlantısı kurulur. Anahtar cihazda kalır." · key flow: "Paperclip'in her sabah çektiği bir {servis} bağlantısı kurulur. Anahtar kasada durur; hiçbir ajan görmez." |
| why | the agent's reason (no digits), else "Bu veri bugün Finans'a gelmiyor." |
| ifYes | device: "Cihazda kurulum akışı açılır; adımlardan biri sende: sağlayıcıda okuma kullanıcısını açmak." · key: "Anahtar girişi akışı açılır; anahtarı yalnız sen yazarsın." |
| ifNo | "Bu veri gelmez; ilgili rakamlar elle girilir ya da boş kalır." |
| buttons | "Kurulumu başlat" / "Şimdi değil" |

Hook: `approved` → link `approved`; the source for that service and product is created when missing (`not_connected`);
activity `business_finance.connection_request_approved`. `rejected` → link `rejected`; activity
`business_finance.connection_request_declined`. The answered card's block links to the flow.

As built in phase 1b (round 7): the requests come from authorized agents and from the bound device agent of the named
service and product (§6.3.6); on approval the source is created as the deciding owner and the link's `source_id` set
(§7.6, activity detail `sourceId`); a card that ends without approval logs `.connection_request_declined` with its
`outcome`.

Since 2026-11-30 (owner request, §7.7; `personConnectionRequestCardTexts` in `card-texts.ts`) a marketing decider's
request opens the same card for the same owners with the same flow texts, permission and buttons, and these
differences: the question names no product when none was asked ("AppsFlyer okuma bağlantısı kurulsun mu?"); `why` is
the person's note, else "{kişi} bu verinin Finans'a gelmesini istiyor. Bağlamak isteğe bağlı; bağlanmazsa Finans olduğu
gibi çalışır."; `ifYes` says the flow opens only when an approval gives the product a source (a named Adapty or Apple
Ads product, or an existing source), else "Kaynaklar'da Kaynak ekle ile ürünü seçip {servis} kaynağını eklersin; anahtarı
yalnız sen yazarsın." (the device variant starts the device setup there); the technical details add "Ürün: seçilmedi;
sahip Kaynak ekle'de seçer" without a product, "İsteyen: {kişi} · pazarlama kararlarını veren kişi; anahtar istemez,
yalnız bağlantı ister", the guide's place and "Bağlamak isteğe bağlı; bağlanmazsa Finans ve projeler olduğu gibi
çalışır."; the host task reads "Bağlantı isteği: {servis}" without a product. An agent's card is unchanged. The hook
applies the mapping above to both.

AdMob and DigitalOcean (2026-12-01, §7.6) are key-entry cards. The "Yetki:" line of the technical details (and the money
block's `connection.permission`) is the server's text from `connectionPermissionText`: AdMob "Google'da yalnız AdMob
raporlarını okuma izni (admob.report), sahibin kendi Google Cloud istemcisiyle", DigitalOcean "yalnız billing:read
kapsamlı, süresi olan özel DigitalOcean anahtarı"; the money block words both itself in the UI language, as it does for
Apple Ads, Adapty and AppsFlyer (§10.7, §11.1). The hook creates no source for either
(`businessSourceNeedsOwnerInput`, as for AppsFlyer), so a person's card says in `ifYes` that the owner adds the source
in "Kaynak ekle"; an agent's card keeps its key-flow `ifYes` unchanged, as for AppsFlyer.

### 10.6 Links, the answer hook and settle-on-read

- `business_decision_links` holds one row per card; its partial unique indexes refuse a second open card for the
  same work (409 `budget_request_open`, `overrun_card_exists`, `stop_card_exists`, `connection_request_open`).
- `settleDecisionLink(db, link, outcome, actor)` (`server/src/services/business-finance/decision-hook.ts`) applies the
  mappings of §10.2–§10.5 with guarded updates, so a second call changes nothing.
- **Answer hook.** In `recordDecisionOutcomeOnAnswer` (`server/src/services/departments/decision-outcome.ts:339`),
  after the design-approval step:

  ```ts
  if (outcome) {
    const { onDecisionRecorded } = await import("./design-approval.js");
    await onDecisionRecorded(db, { interactionId: input.interactionId, outcome, actor: input.actor }, deps);
    // Fork (finance): a finance card's answer settles its budget, overrun, stop or connection link.
    const { onBusinessFinanceDecisionRecorded } = await import("../business-finance/decision-hook.js");
    await onBusinessFinanceDecisionRecorded(db, { interactionId: input.interactionId, outcome, actor: input.actor });
  }
  ```

  The finance step looks up the link by `interaction_id`, returns at once when there is none, catches and logs its own
  errors (like the design step), and never fails the answer. The dynamic import avoids an import cycle.
- **Settle on read.** `GET /budgets`, `GET /returns`, `GET /summary`, `GET /access` (counts) and
  `GET /decision-links/:interactionId` first settle open links whose interaction is no longer pending, with the
  outcome derived by `interactionOutcome` / `effectiveDecisionOutcome` (`decision-outcome.ts:65`, `:111`): accepted →
  approved, rejected → rejected or changes_requested, superseded or withdrawn → cancelled, expired → expired. This
  covers cards that end without an answer route and a failed hook. Activity actor: `system`,
  `business-finance-decisions`. At most 50 links per read.
- Host tasks are closed through the issue service (`done` after an answer, `cancelled` after an ended card).

As built in phase 1b (round 7; round 8 decision 1 for `GET /access`):

- `settleBusinessDecisionLinks(executor, companyId, now)` (`decision-cards.ts`) settles the company's open links whose
  card is no longer pending, oldest first, up to 50 per call, one transaction per link (a savepoint inside a caller's
  transaction); it logs and skips a failing link, never throws, and returns the count. It handles expired, superseded and
  withdrawn cards and accepted cards whose hook did not run; a settled approval takes `decided_by` from the
  interaction's `resolvedByUserId`. `GET /budgets`, the direct approval, `GET /summary`, `GET /decision-links` and
  `GET /access` call it; the all-companies read never does (H6).
- **A fresh "no" is left to the answer hook** (review #14 of phase 1b, 2026-11-29). The answer route stores a "change
  it" as `rejected` first and records `changes_requested` on the route a moment later, right before its hook settles
  the card, so a read in that window must not settle it as a plain no. Settle-on-read leaves a card whose interaction
  is `rejected` and whose route has no outcome yet to the hook for 2 minutes after its `resolvedAt`
  (`BUSINESS_DECISION_ANSWER_GRACE_MS`, 120 s); after that it settles it from the interaction as `rejected`, the fallback
  for a hook that never ran (it failed before `recordInteraction`, or the process stopped), because the "change it"
  marker exists only in the request body. Every ending settle-on-read applies is read again under the link's row lock
  (`refreshOutcome` of `settleDecisionLink`); a link whose ending is gone, or is again left to the hook, stays open.
- **Stale requests** (decision A of the phase-1b review, 2026-11-29; `settleStaleBudgetRequests` in `decision-hook.ts`).
  After the links, `settleBusinessDecisionLinks` sends every area budget still `requested` with no open link naming it
  back to a draft (its card's task was deleted outside the guarded issue routes, so the interaction and the link went
  with it), as a card that ended without an answer does: under the area-and-month lock, then the area row, then the
  budget `FOR UPDATE`, checked again there; another draft of the same area and month is superseded, and
  `decision_note` stays as it was. The system actor `business-finance-decisions` writes one
  `business_finance.budget_request_closed` row on entity type `business_budget` with
  `{ budgetId, areaId, month, outcome: "cancelled", stale: true, supersededDraftIds? }`. At most 50 per read, oldest
  request first, each in its own
  transaction; a failure is logged and left for the next read, and the call still returns the number of links settled.
  So every reader that settles (`GET /budgets`, the direct approval, `GET /summary`, `GET /access` with counts,
  `GET /decision-links`) recovers such a budget, and the area's archive no longer counts it (§6.3.1);
  `POST /budget-requests` did not settle first until round 13, which makes it and the other card openers settle first
  (§6.3.5). Phase 1b had no campaign requests; round 12 gives them the same treatment (below).
- The hook (`onBusinessFinanceDecisionRecorded`) reads the interaction first and then looks up the link inside that
  company, an explicit company boundary. Its fork call in `decision-outcome.ts` sits right after the design-approval
  step, as sketched above.
- Upstream does not expire a card at its 24-hour deadline; settle-on-read handles an expiry only once upstream expires,
  supersedes or withdraws the interaction, or the host task closes (§13.4).

As built in phase 2 (round 10):

- **Stop cards** settle through the same `settleDecisionLink`; its stop block keeps the answer on the link (§10.4):
  `approved` writes `answer: "stop"`, `rejected` and `changes_requested` write `answer: "keep"` with `reopenAfter`, an
  expired or cancelled card records neither, and `.stop_decided` carries `{ linkId, outcome, campaignId, decision }`
  with `decision` `stop`, `keep` or null. Settle-on-read covers stop cards like the other kinds.
- **More readers settle first**: `GET /returns`, `GET /returns/campaigns/:id` (beyond the list above, so its row's
  decision is current), `GET /roadmap-items/:id/money` and `PUT …/money-settings` (so `pendingDecisions` lists live
  cards only), and `POST /campaign-stops` (so an expired card never blocks a new one).
- **Campaign budget requests** (round 12). The answer hook and settle-on-read take `lockBusinessCampaignBudget` (the
  campaign budget lock of `decision-hook.ts`) for a request with no area, then read whether the campaign is still a
  live `kind = 'campaign'` item (`businessCampaignBudgetOpen`): an approval that meets an archived or deleted campaign is
  kept as an answer only (draft, `applied: false`), as is a budget request whose area or campaign row is gone; an
  approval otherwise supersedes the campaign's approved budget, and a request that goes back to a draft supersedes the
  campaign's other drafts. The stale-request reset covers campaign requests under the same lock. Settle rows of a
  campaign request and the stale reset's row add `roadmapItemId` (§12.1).
- **Read grants restored on read** (round 13, decision B of the phase-2 review; `repairFinanceCardAudiences` in
  `card-audience.ts`). After the links and the stale-request reset, `settleBusinessDecisionLinks` finds, in one query,
  the open cards whose private host task a person of the card's audience cannot read through a grant (the route's
  deciders and the active owners, who must be active members and not viewers) and adds the missing grants as the system
  actor `business-finance-decisions`, one transaction per task, at most 200 (task, person) pairs per read; it never
  throws (a failure is logged and left for the next read). Every reader that settles runs it, `POST /campaign-stops`
  included, so whenever an open card blocks the next one (409 `stop_card_exists`) the people who decide it can see it.
  The three other card openers, `POST /budget-requests`, `POST /budget-overruns` and `POST /connection-requests`, settle
  first too since late in round 13 (after the body, before any row is read), so their 409s (`budget_request_open`,
  `overrun_card_exists`, `connection_request_open`) never come from a card hidden from its deciders.
  The repair adds one query to every settling read, which returns no rows unless an open card on a private product
  lacks a grant.

### 10.7 The money block in the Decision Center

`ui/src/components/departments/DecisionCenterCard.tsx` (a fork component) renders
`ui/src/components/departments/finance/FinanceDecisionBlock.tsx` when the card's category is `budget`, `marketing` or
`access_security` and `GET /decision-links/:interactionId` answers 200 (404 renders nothing). The block draws the
drafts' "Rakamlar": tiles, the spend bar against the cap, the campaign table, the expected effect, previous requests and
the "Dikkat" line, with design tokens only. The answer buttons stay the card's own; the live label "Ne öneriyoruz"
stays.

As built in phase 1b (round 7, three marked edits in `DecisionCenterCard.tsx`): the block sits between the card's rows
and its buttons and is asked for routed `request_confirmation` cards of the categories `budget` and `access_security`
only (`financeDecisionInteractionId` in `budget-model.ts`); `marketing` joins once `BUSINESS_FINANCE_FEATURES.returns`
is on, so phase 1 makes no 404 call per marketing card. 404 and 403 render nothing; any other error shows a line with its
text. Variants: a budget request (plan tiles, a comparison bar, the campaign table with subscriber columns only when
there is data, the "Dikkat" line, the expected effect when the server sends one, the expected targets, this month's
status, the requester and "Bütçe'de aç"; earlier requests' results only once returns ship); an overrun (a spend bar
against the cap with the part past it in red, a legend, the fill day, the pace and the new cap); a connection request
(Sistem, Yetki, Cihaz or Ürün, Akış; "Kurulum ekranını aç" to `flowPath` once approved, "Kaynakları aç" before). Each
variant names its opener from `openedBy` ("Açan: {name}", "(ajan)" for an agent) when the server sends a name. Round 9
(review #19, 2026-11-29): the Yetki tile is worded on the screen in the UI language from `service`, because
`permission` is Turkish text the server builds on each read, not a stored card text (§11.3): Apple Ads "{role} (yalnız
okuma)" / "{role} (read-only)" with the role from `BUSINESS_DEVICE_ALLOWED_ROLES`, Adapty "Uygulamaya özel, yalnız
Finans'ın kullandığı ayrı anahtar" / "An app-specific key that only Finance uses"; another service keeps the server's
`permission`. Since 2026-11-30 (§7.7) the connection variant also shows the service's "Nasıl bağlanır?" guide, AppsFlyer's
permission is worded as the one Finance token its apps may share, a key-entry card without a product shows "Ürün:
Seçilmedi; Kaynak ekle'de seçilir", a person's card says "Anahtar istenmez; anahtarı yalnız sen girersin." instead of
the agents' line, and an answered card whose service has no source for it yet links "Kurulum ekranını aç" to "Kaynak
ekle" on that service (`/finance/sources?add=<service>`). Since 2026-12-01 AdMob's and DigitalOcean's permission is
worded on the screen too ("Yalnız AdMob raporlarını okur (Google izni: admob.report), …"; "Yalnız billing:read izni
olan, bitiş tarihli Custom Scopes anahtarı"; §11.1).

As built in phase 2 (round 10: `FinanceDecisionBlock.tsx` with `history-model.ts`; round 11: decision 6):

- **The stop variant** (draft FinansKararlar card A), asked for `marketing` cards now that returns are on: four tiles
  ("{Ay} harcaması" from `stop.month`, else "Aylık harcama"; paid subscribers; cost per subscriber with "Diğer
  kampanyalarda: …"; "60 günde her 1 $ →" with "hedef {target}" and the verdict pill), a 7/30/60-day bar chart against a
  dashed target line (`role="img"` with a text alternative) with the sentence "Üç ölçümde de / Ölçülen her noktada / 60
  günde hedef çizgisinin altında kaldı.", notes on payback and on the verdict's age when `verdictDays` is not 60, the
  answered state ("stop", "keep" with "{gün} tarihinden sonra yeniden ölçülür", or ended without an answer; no undo),
  "Getiri'de hüküm Zararda çıkınca açıldı.", "Açan: …" and "Getiri'de aç" while Getiri has a page. The block keeps the
  shared header "Kart açıldığı andaki rakamlar".
- **Budget requests**: once returns are on, the campaign table gains "Her 1 $ için 7 / 30 / 60 günde", "Geri ödeme"
  and "Hüküm", and earlier requests show their results.
- **A campaign's own budget request** (round 12, `CampaignRequestFigures.tsx` with four small edits in
  `FinanceDecisionBlock.tsx`; shown when `budgetRequest.campaign` is set and `month` is null): the tiles "Bugünkü
  kampanya bütçesi", "Önerilen kampanya bütçesi" and "Fark" (no "ayda"); the spend that counts against the budget with
  its share, the screens' revenue with "Harcanan her 1 $ … getirdi" and the verdict with the target and payback; the
  linked ad spend, noted as outside this budget; the frozen day ("Rakamlar {gün} gününe kadar."); a "Bütçeye sayılan"
  row; and "Kampanyanın parasını aç" to `/roadmap/:id?tab=money`. It shows no ad campaign table.
- **Owners' cards in the Decision Center.** A routed card of a finance category with no room (`budget`,
  `access_security`, and `marketing` once returns are on), that is a card routed to the company's owners, shows the chip
  "Şirket sahibi · {category}" instead of "Odaya yönlenmemiş" (`financeCardForOwners` in `history-model.ts`, one marked
  edit in `DecisionCenterCard.tsx`; other unrouted cards keep "Odaya yönlenmemiş"). Decision 6 of round 11 carries the
  same grouping into the Decision Center's lists, its today rail and its room filter (fork-marked edits in
  `decision-list-model.ts`, `DecisionTodayRail.tsx`, `DecisionFilters.tsx` and `pages/departments/DecisionCenter.tsx`):
  `decisionRoomKey` gives such a card the room filter value `_owners` (`OWNERS_VALUE`, `room=_owners`), the room filter
  offers it as "Sahip kararları" ("Owner decisions", `financeHistory.card.ownersGroup`) while such a card is listed or
  picked, and the rail gives it its own row with the count `ownerFinanceCardCount` taken out of the server's "no room"
  count (the server still counts them in `counts.unrouted`); the owners' group has no room powers to show. "Verdiğim
  kararlar" (`DecisionHistory.tsx`) names an answered finance decision with no room the same way
  (`financeHistoryForOwners`). A stop card falls into the group only when no room decides marketing, because it then
  goes to the owners.

---

## 11. UI map

### 11.1 Screens, routes and files

Routes are inside the company tree (`/:prefix/…`), registered in `ui/src/App.tsx` right after `my-decisions` (built at
lines 450-455), with `"finance"` added to the board roots in `ui/src/lib/company-routes.ts` (fork block, line 46) and to
the unprefixed redirects (`App.tsx` lines 887-888). Pages are in `ui/src/pages/departments/finance/`, components in
`ui/src/components/departments/finance/`. A `FinanceRoute` wrapper reads `GET /access` and sends a person without
the tab to their first allowed tab, or shows "Bu sayfayı görme iznin yok" for role `none`; the server still enforces
every rule.

| Draft | Route | Page / main components | Endpoints | Who | Phase |
|---|---|---|---|---|---|
| FinansBaslik | (component) | `FinanceHeader.tsx`: title, tab bar from `access.tabs`, period picker (months with data; default the current month, "Kasım 2026 · 1–27 Kas"), tab counts, "Tüm şirketler" link for owners of several companies | `GET /access` | owner, MD | 1a |
| FinansGenel | `finance` (redirects to the first tab), `finance/overview` | `FinanceOverviewPage.tsx`; `OverviewTiles.tsx`, `PnlBreakdown.tsx`, `SixMonthsChart.tsx`, `SubscriberMovement.tsx`, `ProductContribution.tsx`, `AttentionList.tsx`, `FreshnessList.tsx`, `EmptyMonthNote.tsx` | `GET /summary` | owner | 1b |
| TelefonFinans | `finance/overview` below 768 px | `FinancePhoneSummary.tsx` (segmented "Özet · Kararlar"; "Kararlar" lists the viewer's open money cards and opens them in the Decision Center card) | `GET /summary`, `GET /budgets`, Decision Center API | owner | 1b |
| FinansButce | `finance/budget` | `FinanceBudgetPage.tsx`; `BudgetAreaTable.tsx` (expandable children), `BudgetNextMonth.tsx`, `BudgetHistory.tsx` (phase 2, built in round 10) | `GET /budgets`, `PUT /budgets/areas/:areaId/months/:month`, `PUT /budget-drafts`, `POST /budgets/copy-month`, `POST /budget-overruns` | owner, MD | 1b (history 2) |
| FinansButceIstegi | `finance/budget?request=new&areaId=&month=` (dialog) | `BudgetRequestDialog.tsx`: area, month, current plan (read-only), requested amount, campaigns to receive the increase (verdicts from phase 2), reason, expected targets, system preview of the card | `GET /budgets`, `POST /budget-requests` (non-owners), `PUT /budgets/areas/…` (owner: "Bütçeyi değiştir"), `PUT /budget-drafts` ("Taslak olarak kaydet") | MD, owner | 1b |
| FinansKararlar | no new page: the Decision Center (`decision-center`) | `FinanceDecisionBlock.tsx` inside `DecisionCenterCard.tsx` | `GET /decision-links/:interactionId` | card deciders | 1b (stop cards 2) |
| FinansKayitlar | `finance/entries` | `FinanceEntriesPage.tsx`; `LedgerTable.tsx`, `LedgerEntryPanel.tsx` (history, links, attachment), `FinanceChoiceChips.tsx` | `GET /entries`, `GET /entries/:id`, `GET /entries?format=csv`, `GET /sources` (`asOfDay`, the finance time zone and the source filter), `GET /areas` | owner | 1b |
| FinansGiderGir | `finance/entries?new=expense\|income` (dialog) | `EntryDialog.tsx` (expense or income mode; void-and-replace mode from a row) | `POST /entries`, `POST /entries/:id/void`, `POST /api/companies/:companyId/assets/images`, `GET /areas`, `GET /fx-rates`, `PUT /fx-rates` (the day's rate typed on the spot) | owner | 1b |
| FinansKaynaklar | `finance/sources` | `FinanceSourcesPage.tsx`; `SourceCard.tsx`, `DayStrip.tsx`, `AddSourceDialog.tsx`, `ResendDialog.tsx` ("Şu günden yeniden çek" for owners on connected, late, expiring or failed server-pull and device sources: a first day, by default the first day of the current finance month, checked against `businessResendRange`; the card then shows `source.resend` and the page refetches every 15 s only while a server pull still re-reads; a device re-read shows "{total} günün {done} günü tamam" with a bar once chunks arrive, without polling); the late rule names each source's own `lateAfterHours`; round 4: "Tekrar kontrol et" for owners on device sources whose key is active (connected, late, expiring, error) or whose failed check left the key pending (the open setup's id, else the id of the setup `GET /sources/:id/setup` shows, then the recheck route; since round 5 the server picks the setup it checks: the open one when it can be checked, else the one holding the working key, §6.2.6; the card then says "Kontrol görevi açıldı; cihazın ajanı çalıştırınca sonuç bu kartta ve kurulum ekranında görünür." until the last check changes, its time included), and the device's last check (round 5: `device.lastCheck`, else `statusCode`) with `device.keyState`: `read_failed` on an active key is a warning ("Son kontrol Apple'ı okuyamadı; kaynak çalışmaya devam ediyor"), a check that left the key pending reads "Gönderim durdu · {code text}" (with data before) or "Kontrol geçmedi · {code text}" with what to fix, and the card is drawn as failed; round 5: a stopped source arrives as Hata (D2) and is treated the same, with "Tekrar kontrol et" also on Hata with a pending key, and a device card shows "Son kontrol: {when} · geçti\|geçmedi" under its status line (D8; not for a source that is not connected); round 6: a device source with an open setup beside a key of an earlier setup (one that sends, or one a failed re-check stopped) first reads `GET /sources/:id/setup` (the setup page's cache, no polling), and while that setup has not activated (`task_queued`, `keys_reported`, `provider_done`, `check_failed`) the card offers no "Tekrar kontrol et" but "Yeni bir kurulum sürüyor; yeni anahtarın kontrolü kurulum ekranında yapılır." (adding "Şu anki bağlantı, yeni anahtar kontrolü geçene dek göndermeye devam ediyor." while the old key sends) with the link "Kurulum ekranını aç"; once it activates the button returns and re-checks it, a failed read shows "Kurulumun durumu okunamadı: {reason}" and offers nothing, and a first setup's failed check is still re-checked from the card (decision 2, `sourceRecheckOffer` in `finance-model.ts`); the 15-second refresh for a server pull's re-read runs only while Finance is on (`sourcesPageRefreshes`, decision 10); "Kaynak ekle" shows a 422 `source_name_invalid` under the name field, marked invalid until the name changes, other refusals at the foot of the form (decision 8) | `GET /sources`, `POST /sources`, `POST /sources/:id/disconnect`, `POST /sources/:id/archive` (fork, 2026-12-03), `POST /sources/:id/resend`, `GET /sources/:id/setup`, `POST /device-setups/:id/recheck`, `POST /enable` (owners, while the module is off; phase 1a only: since phase 1b the off notice links to Kurulum) | owner | 1a |
| FinansKaynakAnahtar | `finance/sources/:sourceId/connect` | `SourceKeyFlowPage.tsx` (four steps: steps text, key or vault pick, "Dene", "Geçmişi doldur"; a saved key whose passing test the server holds, `lastTestOkAt`, opens on "Geçmişi doldur"; round 4: "Geçmişi doldur" is reachable only after a passing "Dene" the screen holds, so a 409 `source_not_tested` there goes back to "Dene" with "Anahtar Dene'den sonra değişti; yeniden dene." — the key changed after the test, for example rotated on the vault page; round 5: "Yeni anahtar yaz" is always the default and no vault entry is preselected, not even one Finance created (#4): "Kasada kayıtlı değeri kullan" shows the list with nothing checked and "Kullanacağın kaydı seç; hiçbiri kendiliğinden seçilmez.", "Kaydet ve devam et" waits for an explicit pick, and step 2's summary names the entry picked on this screen ("Kasadaki kayıt seçildi: {name}"; after a reload "Kasadaki kayıt seçildi"); a held pass no longer counts while `secret.testedVersionMatches` is `false` (D7): the flow opens on "Dene" with that note and "Devam" needs a new passing "Dene"; the "Geçmişi doldur" labels count from yesterday's month like the server (`backfillChoiceRange`, #13): "Son 6 ay (öneri): {range}", "Son 12 ay: {range}", "Yalnız {month}"; a connected panel of a source in Hata is headed "Hata" with the code's text, never "Bağlı · her sabah … çekilir" (#10); round 6: while Finance is off, owners see the off notice ("Anahtarı şimdiden kaydedip deneyebilirsin. Finans kapalıyken Paperclip rakam çekmez; geçmişi doldurma da Finans açılınca başlar.") and the 15-second refresh of a running history fill stops until Finance is on (`keyFlowRefreshes`, decision 10); an activation refused with 409 `secret_missing`, `binding_missing` or `business_finance_secret_shared` goes back to the key step with the code's text there (`secret_missing` by `details.reason`: "Kasadaki anahtar etkin değil; anahtarı yeniden gir." or "Kasadaki anahtar bulunamadı; anahtarı yeniden gir."), nothing preselected and nothing in step 4, cleared once a key is saved (`keyFlowStepAfterRefusal`), while `source_not_tested` still goes back to "Dene"; `testedVersionMatches` `null` or missing (an older server) keeps a held pass) | `GET /sources`, `GET /sources/:id/secret-options`, `POST /sources/:id/{connect,test,activate}`, `POST /enable` (owners, while the module is off; phase 1a only: since phase 1b the off notice links to Kurulum) | owner | 1a |
| FinansKaynakCihaz | `finance/sources/:sourceId/device-setup` | `SourceDeviceFlowPage.tsx` with `DeviceCheckNotes.tsx` (seven steps driven by the setup view; refetches every 10 s only while the page is open and the setup is open, or a connected setup's re-check task is queued, running or waiting, or for at most 2 minutes after "Tekrar kontrol et" until that run shows up; round 4: an activated setup (`active`, `connected`) offers "Tekrar kontrol et" in the footer and a failed check in its step; the note after it follows the re-check task's run (waiting with its reason, failed, ended without a result) until a newer check arrives ("Kontrol geçti (…)"), scoped to the setup it was asked for; `read_failed` on an active key is a warning above the steps with the check's time; a check that put an activated key back to pending reads "Gönderim durdu: son kontrol (…) geçmedi" with what to fix in its blocked step and hides "Bağlı"; the done check step names the last passing check's time in the finance time zone (read from `GET /sources`); a setup whose `failureCode` is a finance error code, such as `device_provider_key_in_use`, shows that code's text; steps with `note: "reused"` read "Bu cihazda daha önce yapıldı" and offer nothing to open; the configure command comes from the view with a copy button; `kitDrift.matches === false` shows a warning that never blocks; no exit-address text; a connected setup of a disconnected source reads as history, and a source that is not connected after Apple got its public key shows the reminder to remove the API user in Apple Ads; round 5: the page renders the setup the server shows (the open setup, else the one holding the working key) and records a re-check under the setup id the server answered with; while an open re-setup has not activated and the active key still sends, it says "Şu anki bağlantı çalışmaya devam ediyor: …" (#6); an activated setup offers "Bağlantıyı kes" (`POST /sources/:id/disconnect`, one step) in the footer, "Kurulumu iptal et" shows only for open setups that have not activated, and a cancelled, expired or superseded setup whose device key is still active warns that the device keeps sending with it and offers "Bağlantıyı kes" (#12); a source in Hata whose code is not a device check code shows a danger box above the steps ("Hata" and the code's text) and hides the "Bağlı" box and the first-send wait (#10); the check results list the rules in the server's order (read, account count, roles), mark the rules after the first failing one "kontrol edilmedi" and carry screen-reader text "geçti" / "geçmedi" (#11, `CheckResults` in `DeviceCheckNotes.tsx`); `recheckTask` is linked as "Kontrol görevi: {identifier}" next to "Tekrar kontrol et" (D8); "Yaptım" is a plain primary button, described by its help text, with a screen-reader status after it is saved (#14); round 6: while Finance is off, owners see the off notice ("Kurulumu şimdiden tamamlayabilirsin; cihazın kontrolü de çalışır. Finans kapalıyken cihazın gönderdiği rakamlar kabul edilmez; Finans açılınca cihaz sıradaki gönderiminde eksik günleri de yollar.", decision 10); a re-check is followed on the setup the server answered with, measured from that setup's own last check, and the page then shows the setup `GET /sources/:id/setup` returns, so an older check of another setup is never announced as the result) | `GET /sources/:id/device-candidates`, `POST /sources/:id/device-setup`, `GET /sources/:id/setup`, `POST /device-setups/:id/{provider-done,recheck,cancel}`, `POST /sources/:id/disconnect`, `GET /sources` (the finance time zone), `POST /enable` (owners, while the module is off; phase 1a only: since phase 1b the off notice links to Kurulum) | owner | 1a |
| FinansBaglantiIstegi | Decision Center card | `FinanceDecisionBlock.tsx`, `connection` variant | `GET /decision-links/:interactionId` | owners | 1b |
| FinansAyarlar | `finance/settings` | `FinanceSettingsPage.tsx`; `AreasEditor.tsx`, `SettingsSections.tsx`, `FxRatesEditor.tsx`, `AgentReadersEditor.tsx` | `GET/PUT /settings`, area routes, `GET/PUT /fx-rates`, `GET /api/companies/:companyId/departments` (rooms and deciders), the company's agents (the picker) and projects (the products) | owner | 1b |
| FinansKurulum | `finance/setup` | `FinanceSetupPage.tsx` with `SetupSteps.tsx` (areas template, sources, this month's budget, return target, "Kurulumu başlat") | `GET /settings`, `GET /areas?includeArchived=true`, `POST /areas/apply-template`, `GET/POST /sources`, `PUT /budgets/areas/…`, `PUT /settings`, `POST /enable`, `POST /disable`, the company's projects | owner | 1b |
| FinansSirketler | `finance/companies` | `FinanceCompaniesPage.tsx`; `CompanyProfitCard.tsx`; the header's `AllCompaniesLink.tsx` | `GET /api/me/business-finance/summary` | owner | 1b |
| FinansGetiri | `finance/returns` | `FinanceReturnsPage.tsx`; `ReturnsTable.tsx`, `TotalPicture.tsx`, `ReturnCurve.tsx`, `CampaignFunnel.tsx`, `CountryTable.tsx`, `ReturnDetail.tsx`, `VerdictRulePanel.tsx`, `CampaignMapping.tsx`, `ReturnsBits.tsx`, rules in `returns-model.ts` | `GET /returns`, `GET /returns/campaigns/:id`, `POST /campaign-stops`, `GET /campaigns`, `PATCH /campaigns/:id` | owner, MD | 2 (built in round 10) |
| FinansKampanya | `roadmap/:itemId?tab=money` | `RoadmapItemPage.tsx` gets a `money` tab (shown for `kind = 'campaign'` when the module is on, the viewer is an owner or a marketing decider and `features.campaignMoney` is on, like the `release-notes` kind gate) → `CampaignMoneyTab.tsx` with `CampaignRevenueChart.tsx`, `CampaignMoneySettings.tsx` and (round 12) `CampaignBudgetPanel.tsx` | `GET /roadmap-items/:id/money`, `PUT /roadmap-items/:id/money-settings`, `GET /sources` (owners, when the server sends no `screenSources`); round 12: `PUT /budgets/campaigns/:id` (owners), `POST /budget-requests` (marketing deciders), `PUT /budget-drafts` | owner, MD | 2 (built in round 10; budget in round 12) |
| FinansPazarlama | `rooms/:roomKey?tab=money` | `RoomPage.tsx` gets a `money` tab for rooms that decide marketing (`handlesMarketing`) while `features.returns` is on → `RoomMoneyTab.tsx` with `RoomMoneyBudget.tsx`, `RoomReturnsTable.tsx` and `RoomMoneyAside.tsx` (rules in `money-tabs-model.ts`, shared bits in `MoneyTabBits.tsx`) | `GET /budgets`, `GET /returns`, Decision Center API | MD, owner | 2 (built in round 10) |
| FinansKasa | `finance/cash` | `FinanceCashPage.tsx` (route `cash`, not `kasa`: "Kasa" names the secret store, plan §4); `CashTiles.tsx`, `CashPayoutTable.tsx` with `CashPayoutDaysForm.tsx`, `CashFlowTable.tsx`, `CashWeeksChart.tsx`, `CashBalanceForm.tsx`, `CashBits.tsx`; rules in `cash-model.ts`, wording in `cash-text.ts` (built in round 14) | `GET /cash`, `PUT /cash/balance`, `GET /settings` and `PUT /settings` (the payout days; the typed balance's fallback) | owner | 3 |
| FinansAyKapanisi | `finance/close/:month` | `FinanceMonthClosePage.tsx`; `MonthCloseChecklist.tsx`, `MonthCloseParts.tsx` (header, difference table, close bar, later corrections, summary), `MonthCloseDialogs.tsx` (close and reopen confirmations), `MonthCloseLink.tsx` (Genel bakış's link and Kaynaklar's section), `MonthCloseEntryBits.tsx` (the entry dialog's closed-month parts); rules in `close-model.ts` (built in round 14) | `GET /month-closes/:month`, `POST …/close`, `POST …/reopen`, `POST …/reminders/:key/dismiss`, `GET /sources?month=`, `POST /sources/:id/resend` (built in phase 1a, §6.2.5), `GET /entries` (later corrections), `POST /entries` | owner | 3 |
| FinansUzunVade | `finance/returns/long-term` | `FinanceLongTermPage.tsx`; `LongTermTable.tsx`, `LongTermDetail.tsx`, `LongTermBits.tsx`; rules in `long-term-model.ts` (built in round 14) | `GET /returns/long-term` | owner, MD | 3 |

As built in phase 1a (decided in the build, 2026-11-28):

- `FINANCE_TAB_PAGES` in `ui/src/components/departments/finance/finance-model.ts` lists the tabs that have a page (only
  `sources` in 1a). The header, `FinanceRoute`, the `finance` index and the `finance/*` catch-all read it, so `finance`
  and a tab without a page open the person's first allowed tab that has one. A later phase registers its tab there and
  adds its route in `App.tsx`; links to pages that do not exist yet (Kayıtlar, Ayarlar, Kurulum, Getiri) stay hidden.
- The period picker lists the current finance month and the eleven before it (`?month=`, passed to `GET /sources`): no
  phase-1a endpoint lists the months with data. The header's "Tüm şirketler" link waited for FinansSirketler (built in
  phase 1b, below).
- While the module is off, owners see "Finans bu şirkette kapalı" with "Finans'ı aç" (`POST /enable`): Kurulum (1b)
  did not exist yet, and nothing else in 1a switched the module on (phase 1b replaced the button with a link to
  Kurulum, below). Since round 6 (decision 10) the notice is one
  component, `FinanceOffNotice.tsx` (shown when `financeOffForOwner`), on Kaynaklar, the key page and the device page,
  each with its own sentence (`finance.off.sources`, `.key`, `.device`; the texts moved from `finance.sources.off.*`);
  a refused request shows the code's text, and a success reads every finance query again. No page polls what waits for
  the switch (the key page's history fill, Kaynaklar's server re-read). The key page's connected panel ("Bağlı · her
  sabah … çekilir") and the device page's first-send wait keep their texts while it is off; the notice above explains.
- `PATCH /sources/:id` and `POST /sources/:id/pull-now` have no control on a phase-1a screen (API only). The late
  banner's "Görev aç" opens the standard new-task dialog, prefilled, and calls no finance endpoint.
- The tasks Finans opens itself carry the issue origin kinds `business_finance_device_setup` (the setup task) and
  `business_finance_device_recheck` (the re-check task), with the setup id as origin id; both are in the shared
  `ISSUE_ORIGIN_KINDS` (`packages/shared/src/constants.ts`, one fork line). `issues.origin_kind` is free text in the
  database, so no migration was needed. The task page header shows "Finans kurulumu" / "Finans kontrolü" ("Finance
  setup" / "Finance check") with a tooltip saying the task was opened from Finans › Kaynaklar
  (`FinanceIssueOriginBadge.tsx`, a fork slot in `ui/src/pages/IssueDetail.tsx` next to the Routine and Watchdog
  badges; texts under `finance.issueOrigin`). Phase 1b adds the third kind, `business_finance_card` (a card's host
  task), which reads "Finans kararı" / "Finance decision" with a tooltip saying the task carries a Finance decision card
  that is answered in the Decision Center (`finance.issueOrigin.cardTitle`).

As built in phase 1b (round 7, 2026-11-29; round 8 for decisions 7, 8, 10 and 11):

- **Registration.** `FINANCE_TAB_PAGES` holds `overview` (`FINANCE_OVERVIEW_PATH = "/finance/overview"`), `budget`,
  `entries`, `sources` and `settings`; `App.tsx` routes `finance/overview`, `finance/companies`, `finance/budget`,
  `finance/entries`, `finance/settings` and `finance/setup` before `finance/*`. Owners land on Genel bakış (the index,
  the menu row and the palette), marketing deciders on Bütçe, which gives them the menu row and the palette entry.
  `FINANCE_COMPANIES_PATH = "/finance/companies"` is not a tab. `FINANCE_SETUP_PAGE = "/finance/setup"`: Kurulum is not a
  tab either (`BUSINESS_FINANCE_TABS` has no `setup`, and adding one would change the server's access tabs); it is
  gated by `FinanceRoute tab="settings"` (owners only; a marketing decider is sent to Bütçe) and its header shows Genel
  bakış with the crumb "Kurulum".
- **Off notice.** The phase-1a stop-gap is gone: `FinanceOffNotice` shows a "Finans'ı kur" link to Kurulum
  (`finance.off.setup`) on every finance page where an owner sees it, and only Kurulum's "Kurulumu başlat" calls
  `POST /enable` (`finance.off.enable` and `finance.off.enabling` were removed).
- **Genel bakış** (`FinanceOverviewPage.tsx`). Tiles: income (net or gross), expenses, profit "şirket vergisi öncesi"
  and margin, each against the same days of the previous month (the whole month for a past month), worded without a
  suffix on the month ("Ekim ayının aynı gününe göre"). `PnlBreakdown`: customers paid, the three deductions, what is
  kept, the new and renewal split, in-app ad income with its "Tahmini · ay sonunda kesinleşir" or "Kesin" pill, each
  expense group with its share and lines (ad spend per area), the profit row, and the month's pill from
  `summary.certainty` ("Tahmini · ay kapanınca kesinleşir" / "Kesin · ay kapandı", H7). `SixMonthsChart`: paired bars
  on one scale, profit on top, the months as buttons (`aria-pressed`, full `aria-label`) with a detail box, the running
  month "(ilk 27 gün)". `FreshnessList`: the six statuses; a manual source reads "Elle girilir", or "N fatura girilmedi
  (…)" with the "Girilmedi" pill, from the row's `mode` and `reminders` (decision 7); Paperclip's own record reads
  "otomatik". `SubscriberMovement`: five tiles with "Geri dönen ve diğer" (also per product, may be negative), the
  formula line and the §4.6 paragraph; the Getiri link waits for phase 2. `ProductContribution`: the products, "Ortak
  giderler" and the total. `AttentionList`: phase-2 kinds hidden until `features.returns`, most severe first, each title
  and detail worded on the screen from the item's `kind` and `params` in the UI language (decision 11,
  `attention-text.ts`; the server's Turkish text only as the fallback), one action; an
  open card opens in the Decision Center, other links are followed only for company-relative `/finance…` and
  `/decision-center…` paths (`safeFinanceLink`), else the item shows without an action. The note box drops the phase-3
  links, adds the H7 sentence and states the salary and fixed-cost switches. Also: empty-month states (`noData`,
  `notStarted`, `future`; `EmptyMonthNote`), the gross warning, refusals with the code's text and a retry, and
  `?month=` passed to `GET /summary`.
- **Phone summary** (below 768 px: `useFinancePhoneWidth`, `matchMedia("(max-width: 767px)")`). A tablist "Özet ·
  Kararlar" with arrow, Home and End keys. Özet: the profit card drawn in the profit tone (status tokens; the draft's
  inverted dark card made the pills unreadable in dark mode) with the certainty pill; the marketing budget (`GET /budgets`
  under Bütçe's query key; the totals bar red when the forecast passes the plan, else neutral; the soonest-filling
  `will_exceed` area with "+N alan daha"; "Karar" switches to Kararlar when that area's overrun card of the viewed
  month is open (round 9), else "Bütçeyi aç"); a compact attention list in place of the phase-2 Getiri block.
  Kararlar: the viewer's Decision Center "mine" items whose interaction is an open `budget_request`, `budget_overrun`
  or `campaign_stop` link (from `GET /budgets` and the summary's attention links); each opens
  `/decision-center/interaction/:id`, with no answer buttons, "Geri al" or "Başka tutar yaz" on the phone (H10);
  connection requests are not money decisions and stay out; if the budgets cannot be read, the panel says money cards
  may be missing.
- **Tüm şirketler** (`FinanceCompaniesPage.tsx`, not wrapped in `FinanceRoute`, so it works whatever the current
  company's Finance state; crumb Finans › Tüm şirketler). Tiles with per-company notes and the totals note; the period
  picker (`?month=`; the menu and label use the browser's yesterday, because the companies' zones can differ, and the
  current month's label ends at the companies' latest `throughDay`); "Yalnız sahip görür". A table with selectable
  rows, a dashed "Bu şirkette Finans kurulmadı" row with "Kurulumu başlat" (`/<prefix>/finance/setup`) for a company
  with Finance off (decided by `enabled` alone since round 9) and a total row;
  one `CompanyProfitCard` per company: a six-month profit chart (`role="img"` with a text alternative, one scale for
  every card, losses drawn downwards, mixed months around a middle zero line), a trend pill that ignores the running
  month, the caption with the row's same-days comparison ("Ekim ayında aynı gün 9.580 $ idi." with a change pill;
  round 8, decision 9; only a month without a day falls back to the previous month's whole profit), marketing against
  plan, waiting money decisions (to the
  company's Decision Center), data health (to its Kaynaklar) and "Finans'ı aç" or "Bu şirkete geç" (to its Genel
  bakış). Companies with Finance on come first; an empty list reads "Sahibi olduğun şirket yok"; phase-2 parts (ad
  return, verdicts) were hidden in phase 1b and show since rounds 11 and 12 (the column, then each card's line; below).
- **Header.** "Tüm şirketler" (`AllCompaniesLink`) shows for an owner of this company who owns at least two live
  companies (read from the board access snapshot's memberships; the implicit local board owns every live company), and
  that snapshot is read only when the person sees more than one live company. `PeriodPicker` is exported for Tüm
  şirketler.
- **Bütçe** (`FinanceBudgetPage.tsx`). Four tiles: the plan and its make-up ("5 alan · 4 onaylı · 1 önceki aydan"),
  spent ("Bütçenin %79 kadarı · ayın %90 kadarı geçti"), the month-end forecast under or over the budget, and the areas
  that will overrun with their fill day, a card state worded by role ("kart sende" / "kart şirketin sahibinde") and
  "Kartı aç". A month switch: this month and the two after it, tagged from the data "bu ay", "öneri" or "boş", plus a
  past month picked in the header ("geçmiş ay"). "Bütçe iste veya değiştir" opens the dialog at
  `?request=new&areaId=&month=`. `BudgetAreaTable`: the area with its channel, product ("görme iznin olmayan bir ürün"
  when the server hides its name, decision 6) and marketing deciders; the plan
  with "{Ay} bütçesi geçerli" for a carried-over plan; spent with a bar (`budgetBarTone`: red over, amber at the
  warning, blue otherwise; `role="img"`, a tick for the elapsed month, none for a past month); the forecast and its
  difference ("+140 $ aşar", "{n} $ kalır", "tam bütçe"; a past month "aştı" / "kaldı"); "{n} gün eksik; tahminle
  dolduruldu" with a footnote; one pill (Aşacak · {gün}, Doldu · {gün}, Yolunda, Altında, Başlamadı, Bütçe yok); "Kartı
  aç" when an overrun card of the viewed month is open (round 9), else, for owners in the current month, "Aşım kartı
  aç" when `cardNeeded` and
  `can.openOverrunCard` (`POST /budget-overruns`); an expand button (`aria-expanded`) for the area's children (a
  Paperclip campaign links to `/roadmap/:id`, entries to Kayıtlar for owners, ad campaigns have no link until phase 2);
  an "Alana bağlı değil" row and a total row. A later month shows `BudgetNextMonth` from the previous month's `next`:
  each line the open request, else a draft written after the month's approval (round 9), else the approval, else
  "Aynı kalıyor"; "Taslağı aç" opens the dialog
  prefilled, "Kartı aç" the waiting card, and "{Ay} bütçesini taslak olarak kopyala" (`POST /budgets/copy-month`) appears
  only while the month has no proposal. A side panel lists the waiting budget cards and the rules, worded by role with
  no names and never printing the warning percent (settings are owner-only and `GET /budgets` does not send it).
- **Bütçe isteği** (`BudgetRequestDialog.tsx`). Area (archived ones left out), month (this month or the two after,
  next month by default), today's plan read-only and the amount, read strictly in the UI language ("6.000,50" tr,
  "6,000.50" en). Owners get "Bütçeyi değiştir" (`PUT /budgets/areas/…` with an optional note) and no card option;
  marketing deciders get "Karar kartını aç" (`POST /budget-requests`) with a required reason, optional campaigns (this
  month's spend, at most 20), the two expected-result fields, "Sistem karta şunları ekler" and a preview of the card
  question built from texts that copy the §10.2 templates (`card-texts.ts` makes the real card, so the two can drift).
  Both get "Taslak olarak kaydet" (`PUT /budget-drafts`; the campaign choice is not saved with a draft). A saved draft,
  an agent's included, fills the form (its amount and reason and, since round 9, its expected targets; never a draft
  written before the month's approval) and the request then sends `fromDraftId`. A known open request blocks a second
  one and links to its card; an amount equal to an already approved plan is blocked; refusals show the code's text.
- **Kayıtlar** (`FinanceEntriesPage.tsx`). URL parameters `month`, `kind=income|expense|corrections`,
  `line=area:<uuid>|line:<pnlGroup>`, `product=<uuid>|shared`, `source=<uuid>`, `estimated=1`, `fxEstimated=1` (round
  9), `voided=1`, `entry=<id>`,
  `new=expense|income` and `recurringKey=<key>`; the page reads `asOfDay` and the finance time zone from
  `GET /sources`. Filters: Tür, Alan ya da kalem (areas, archived ones marked, plus the P&L lines that have categories),
  Ürün, Kaynak (connections, "Elle girilen giderler" and "Elle girilen gelirler", which send the manual sources' ids,
  and "Paperclip (otomatik)"), "Yalnız tahmini olanlar" and "İptal edilenleri de göster"; `includeAgentCost=false` is
  sent whenever the filter rules the AI rows out. The strip shows the server's totals; pages follow the server's cursor
  and belong to their filter; "Dışa aktar (CSV)" is a download link of the same filter without cursor or limit. Rows
  (`LedgerTable`): the type pill reads "Düzeltme" for replacement and adjustment rows, an income deduction shows as a
  red negative Gelir, amounts are signed USD with two decimals plus the original currency, the source carries its
  schedule ("cihaz gönderir · her sabah 05:00 UTC"), and nothing is selected until a row is picked. The entry panel
  (`LedgerEntryPanel`) reads `GET /entries/:id` (never for a virtual `agent-cost:` row): history from
  `revision_history` ("İlk gelen değer → Düzeltilmiş değer"; each entry is a previous value with the time it was
  replaced, the first value is dated `firstReceivedAt`, and when values were dropped past 20 the oldest kept one has no
  time), "Neye bağlı" (area to Bütçe, campaign, budget line, P&L line
  to Genel bakış, source to Kaynaklar, rate, replacement chain), the invoice (`/api/assets/:id/content`) or "Fatura ekle",
  which opens the correction dialog because rows never change, and "Düzeltme kaydı ekle". Round 8 (decision 7): a
  missing-invoice item's `new=expense&recurringKey=<key>` opens "Gider gir" prefilled from that reminder (vendor, line,
  monthly repeat), and `estimated=1` filters to the estimated rows (the rate attention item links `fxEstimated=1`
  since round 9, below).
- **Gider gir / Gelir gir** (`EntryDialog.tsx`): expense, income and correct modes; every manual category of the
  direction (a marketing line needs an area whose channel fits, the only allowed area is picked, and the area's plan is
  shown from `GET /areas`); a warning while salaries or other fixed costs are switched off (since round 9 also a note
  with "Tekrar dene" when the settings cannot be read, below); the monthly repeat for
  expenses only; Kesin or Tahmini; the invoice upload (namespace `finance-invoices`, PDF, JPG or PNG); USD, EUR, TRY or
  "Başka" with the day's rate, a last-known rate marked "Tahmini" with an inline form for the day's rate
  (`FxRateQuickEntry`, one `PUT /fx-rates` row), Save disabled with no rate at all; a preview of how the amount enters
  the P&L; the body checked with the shared schema first; correction mode with a required reason, void and replace (a
  source row keeps its own category) or void only; refusals at their field or at the foot.
- **Kurlar** (`FxRatesEditor.tsx`, embedded in Ayarlar): the last 92 days of rates newest first with both readings
  and who entered each, a currency filter, "Değiştir", a multi-row form in either direction ("1 $ = ? birim" converted
  by an exact 12-decimal division since round 9; round 7 used the shared `ratio`), checks per row, and how many rates
  were saved and entries recomputed.
- **Ayarlar** (`FinanceSettingsPage.tsx`). `AreasEditor`: each area with its channel, product, this month's plan,
  deciders, return target and status (Taslak, Etkin, Arşivlendi); add a draft (the name cleaned as the server stores
  it), edit (room and own target), delete an unused draft or archive another one, each confirmed first, refusals in
  plain words. One form with one "Kaydet" sending only the changed fields, checked first so nothing is sent with a
  problem: the return target with every threshold and the verdict rule spelled out, the salaries and other-fixed-costs
  switches (the other lines always count), "Kim görür" with `AgentReadersEditor`, the currency read-only (USD), the
  finance time zone and the income basis, the warnings with the warning percent ("Bütçe dolmaya yaklaşınca uyar"), and
  the device kit pin (version and SHA-256; an empty field clears it). Deciders read "Bütçe: şirket sahibi" and
  "Pazarlama: {names}" from the rooms. The Kurlar editor sits below with its own save. Hidden until phase 2: verdict
  counts, "Getiri'de gör", the stop-card switch and the Getiri column. Round 8 (decision 10): while setup steps remain,
  Ayarlar shows "Kurulum tamamlanmadı · {done} / {total} adım tamam" with the next step and the link "Kurulumu aç" to
  Kurulum.
- **Kurulum** (`FinanceSetupPage.tsx`). Four steps with a progress bar and their own states (`settings.setup`; the
  sources step was done only when `sourcesTotal > 0` and every source was connected; since 2026-11-30 it is optional
  and done while no started connection waits, `sourcesWaiting` 0, reading "İsteğe bağlı" with nothing connected, §7.7):
  the "Uygulama şirketi" template
  previewed with the server's skip rule and applied in one request; each source with a link into its flow, "Kaynak
  ekle" and the two connection ways; this month's budget per area, saved directly by the owner with one
  `PUT /budgets/areas/…` per changed area (no card; a refused area is named); the return target saved with
  `targetConfirmed: true`. An untouched page opens the first open step, and a step the owner just acted in stays open.
  "Kurulumu başlat" calls `POST /enable`; once
  on, "Finans'ı aç" opens the owner's first page and "Finans'ı kapat" calls `POST /disable` after a confirmation (no data
  is deleted). "Sonra" goes to the fork home. No "Geri al"; the Getiri sketch and the verdict-day item wait for phase 2.
- **Kaynaklar** (phase-1b polish): the "Bağlı değil" tile says "Henüz kaynak eklenmedi" while no server-pull or device
  source exists (`sourcesOffTileNote`); on a phone the late banner is a column with "Görev aç" under the text; the
  Adapty step reads "Adapty panelinde {ürün} için ayarları (App settings) aç…"; a refused "Kurulumu iptal et" with 409
  `device_setup_wrong_state` (a stale page; the setup activated meanwhile) reads "Kurulum zaten etkin; durdurmak için
  Bağlantıyı kes." and reloads the setup (`cancelRefusalText`). The links "Kayıtları aç", "Gelir gir" and "Gider gir"
  now show. Round 8 (decision 8): a manual card's month total and its invoice reminders count the rows a person typed,
  but not a replacement of an Adapty or Apple Ads row (a corrected source figure; `ledger-provenance.ts`, the same rule
  as Kayıtlar's manual source filter, §6.3.2).

Round 9 (2026-11-29, the screen findings of the phase-1b review; rules in `budget-model.ts`, `overview-model.ts` and
`entries-model.ts`):

- **Bütçe, next month** (#4). A line shows the open request, else a draft written after the month's approval
  (`liveDraft`, compared by `updatedAt`; a tie counts as the approval's), else the approval. A draft written before the
  approval is history: it shows under "Onaylandı" as the note "Onaydan önce yazılmış taslak: {amount} (geçerli değil)",
  with no "Taslağı aç". A newer draft or an open request shows the note "Onaylı bütçe: {amount}", and the total adds
  the approval. This fits §6.3.5's rule that an approval leaves the month's drafts as they are.
- **Bütçe, this month** (#5). `GET /budgets` reports drafts and requests only for the month after the one it reads, so
  the page also reads `GET /budgets` of the month before (the same query key as that month picked in the header); its
  `next` is this month's own draft and open request (`areaMonthProposals`). The live table's plan cell then shows "Bu
  ay için taslak: {amount}" (with "Ajan taslağı · {agent}" and "Taslağı aç" for people who may change budgets, not on
  archived areas) or "Bu ay için istek: {amount} · onay bekliyor" with "İstek kartını aç". "Taslağı aç" opens
  `?request=new&areaId=&month=<this month>`; closing the dialog drops a `month` equal to the current one. If that read
  fails, the dialog shows "{month} için kayıtlı taslak ve açık istek okunamadı. {reason}" with "Tekrar dene" and still
  lets the person send.
- **Overrun cards of other months** (#8). `openLinks` lists cards of any month, and a card left unanswered when the
  month turned stays open, so "Kartı aç", the tile's "kart sende" / "kart şirketin sahibinde" and the phone's "Karar"
  use only the viewed month's open overrun card (`areaOpenOverrunCard`), and "Aşım kartı aç" shows when `cardNeeded`
  even while an earlier month's card is open. The side panel lists every open card; another month's overrun card reads
  "{area} · {month} aşım kartı hâlâ cevap bekliyor", or "{area} · önceki bir ayın aşım kartı hâlâ cevap bekliyor" while
  the month is unknown, without the viewed month's forecast and plan. The link's own month (`openLinks[].month`) decides
  once the server sends it; until then an area whose month needs a card (`cardNeeded`) is taken to have no card of its
  own, and otherwise the newest open card counts (§13.4).
- **Other entries** (#10). `ChildRows` labels the `entries` child "Diğer kayıtlar" / "Other entries"
  (`financeBudget.table.entriesChild`) whatever name the server sends.
- **Bütçe isteği** (#6, #18, #21). The two expected-result fields are filled from the draft's `expected`. An owner
  filled from an agent's draft reads "Ajanın taslağından dolduruldu ({agent}). Kaydedince bütçe hemen geçerli olur."
  (a marketing decider keeps "… Kartı sen açarsın."). For the month after next, when next month's `GET /budgets`
  cannot be read, "Bugünkü bütçe" reads "Okunamadı" and a blocking note says "{month} bütçeleri okunamadı; seçilen
  ayın bugünkü bütçesi bilinmeden gönderilemez. {reason}" with "Tekrar dene". This month's draft fills the form and its
  open request blocks a second one, as for later months (#5).
- **Phone summary** (#20, `phoneBudgetWording`, `phoneBudgetHref`). A past month reads "Ay sonu {amount}" instead of a
  forecast; "{area} {day} tarihinde doldu" shows whenever the plan was reached, this month included; a past month
  without a fill day reads "{area} bütçesini aştı", and one without a plan "{month} için onaylı bütçe yoktu; harcanan
  {spent}."; "Bütçeyi aç" carries `?month=` for a month other than the current one.
- **Tüm şirketler** (#7; §11.4 #60 is now reachable). The setup state is decided by `enabled` alone. An enabled company
  whose month has no complete day yet (no `pnl`) keeps its card (the chart, a trend that ignores the running month,
  "{Ay} ayının ilk günü henüz bitmedi; ilk rakamlar ertesi gün gelir." with the previous month's whole profit from the
  chart, marketing "—" with "Ayın ilk günü bitince görünür", waiting decisions with their link, data health, the open
  button) and its row (dashes and "ilk gün bitmedi", with waiting decisions and data health). The waiting tile's note
  counts every company with Finance on, and the totals note adds "{names} için ayın ilk günü henüz bitmedi; rakamları
  ertesi gün gelir."
- **Gider gir** (#22). For salaries or other fixed costs, when `GET /settings` fails, the dialog says "Ayarlar
  okunamadı; bu kalemin kâr-zarara girip girmediği denetlenemedi. Kalem Ayarlar'da kapalıysa kayıt saklanır ama
  kâr-zarara girmez. {reason}" with "Tekrar dene".
- **Kurlar** (#23). "1 $ = ? birim" is converted with an exact division of the rate's own digits at up to 12 decimals,
  rounded half away from zero (`invertRate`), so 34,48 typed that way shows as 34,48 again; the shared `ratio` read
  rates as 7-decimal cents. A row "Değiştir" filled keeps its stored rate and sends it unchanged while its text is not
  edited, in either reading, and switching the reading rewrites such rows from the stored rate.
- **Off notices** (#24). Bütçe: "Finans kapalıyken de bütçeleri girebilir, aşım uyarılarını görebilir ve aşım kartı
  açabilirsin. Pazarlama karar verenleri ve yetkili ajanlar bu sayfayı Finans açılınca görür; o zamana dek otomatik
  kaynaklardan yeni harcama gelmez." Genel bakış: "Finans kapalıyken Paperclip rakam çekmez ve cihazların gönderdiği
  rakamlar kabul edilmez. Daha önce gelen rakamlar bu sayfada kalır; yeni rakam yalnız elle girilen kayıtlardan ve
  ajan maliyetinden gelir."
- **Kayıtlar** (#16). `fxEstimated=1` filters to the rows priced with a last-known rate (sent as `fxEstimatedOnly=true`
  with `includeAgentCost=false`), with the toggle "Yalnız son bilinen kurla çevrilenler" while it is on, cleared by
  "Süzgeçleri temizle"; the `fx_estimated` attention item links there (§4.1.4).
- **Money block** (#19): the connection card's Yetki tile in the UI language (§10.7).

As built in phase 2 (round 10, 2026-11-29, three UI parts with their own text files, §1.4; round 11 for decisions 6
and 7). Every phase-2 element renders from `access.features.returns` (the campaign tab from `features.campaignMoney`),
and every page test states the features it needs:

- **Registration.** `FINANCE_TAB_PAGES` gains `returns` (`FINANCE_RETURNS_PATH = "/finance/returns"`), and `App.tsx`
  routes `finance/returns` before `finance/*`; the header shows the Getiri tab for owners and marketing deciders.
- **Getiri** (`FinanceReturnsPage.tsx`). URL parameters: `?month=` (the period picker), `?product=<projectId>` (chips
  shown only with two or more products; they filter the total picture and the table on the client, a row without a
  product appears under every product, the tiles stay company-wide and `?projectId=` is not sent), `?campaign=<row id>`
  (the selected row, else the first) and `?mapping=1` (scrolls once to "Alana bağlı olmayan kampanyalar"). Four tiles:
  "{Ay} reklam harcaması" ("{n} reklam kampanyası · {channels}"), "Harcanan her 1 $ (30 günde)" (`adReturn30`, or "30
  günlük ölçüm henüz yok"), "Zararda duran harcama" (danger tone above zero; names the losing rows, with "karar
  bekliyor" while a card is open) and "Hükümler (N iş)" (all four counts, zeros included, with "Hedef: {days} günde her
  1 $ en az {ratio} getirsin"). The total picture (`TotalPicture.tsx`: ad and non-ad subscribers with shares and
  income so far, the total and ad-only ratios, "Ay bitmedi", a share bar with `role="img"`; the drafts' "Kasım'da ilk
  kez ödeyen" reads "{scope} · {period}: ay içinde ilk kez ödeyen aboneler", §3.3). The table (`ReturnsTable.tsx`) in
  the server's order, with 7/30/60-day bars full at 1,00 $ and coloured by the rule's inclusive thresholds, payback
  ("{n} günde geri dönüyor", "60 günde dönmüyor", "{age} gündür yayında", Paperclip "{n}. günde geri döndü"), the
  verdict pill, the stop card's state and the "Öneri" column from the verdict rule (decide, "Panelde durdur" once
  stopped, "Devam" until a keep's 14-day wait ends (with its day since round 13), "Durdur" for a losing ad campaign
  ("Gözden geçir" while stop cards are off, round 13), "Gözden geçir" for a losing non-ad or
  Paperclip row, "İzle", "Kapatıp dene" for a profitable brand-search campaign, "Devam et ya da büyüt", and "Bekle" with
  the wait text). Erken rows say when the verdict comes: "hüküm N gün sonra", N = days from `asOfDay` to the server's
  `verdictFrom`, which counts to the 60-day value (a 9-day-old campaign reads "hüküm 52 gün sonra", never 21); the long
  form is "Hüküm {day} tarihinde gelir (N gün sonra)." plus "Hüküm için ayrıca {amount} daha harcanmalı." when the spend
  is under the minimum too; after the day "hüküm için {amount} daha harcanmalı", "ölçüm bekleniyor" (missing cohort) or
  "harcama yok". The selected ad row reads `GET /returns/campaigns/:id`: the curve (`ReturnCurve.tsx`, `role="img"`
  whose label reads every value, drawn whenever an age is measured, Erken included), the payback sentence, the
  incomplete note, the funnel with weak and pending steps and the strict-rule note (`CampaignFunnel.tsx`), the country
  table with Intl region names and a "not split" note while per-country returns are null (`CountryTable.tsx`), and
  freshness ("· gecikti"); Paperclip and non-ad rows read no detail and get a box that explains how they are measured,
  and a brand-search campaign gets the "Dikkat" box. The side panel (`ReturnDetail.tsx`): the stop card box (an open
  card links to its Decision Center card and is never answered here; "Durduruldu (karar)" / "Devam (karar)" without a
  name, because the row carries no answerer), "Durdurma kartı aç" (`POST /campaign-stops`) for a losing ad campaign
  while `can.openStopCard`, with no open card, no "Durdur" answer and, since round 13, no running "Devam et" wait (a
  wait without a known end is left to the server's `stop_card_too_soon`); a success shows a status with "Kartı aç" and reads every finance and departments query again, a
  refusal "Kart açılamadı. {code text}"; the advice with the grow link (owner "Bu alanın bütçesini değiştir",
  marketing decider "Bu kampanya için bütçe artışı iste" → `/finance/budget?request=new&areaId=`); the 2×2 figures; and
  the campaign settings. "Hüküm nasıl veriliyor?" (`VerdictRulePanel.tsx`) states the rule from `view.rule`, including
  "{days} günlük değer gelene dek de Erken kalır: ilk hüküm {max(verdictDays, earlyAgeDays)}. günde gelir, öncesinde
  tahmini hüküm verilmez.", the basis, brand and area-target sentences, and the Ayarlar link for owners only. The
  sources line follows; loading, error and empty states show the code's text with a retry.
- **Campaign mapping** (`CampaignMapping.tsx`, for `can.mapCampaigns`): the "Dikkat" switch (`role="switch"`,
  `PATCH /campaigns/:id { brandSearch }`), the read-only "Harcamanın sayıldığı alan" (`resolvedAreaId`; none → a warning
  with the owner's Ayarlar link or "Alanı şirketin sahibi Ayarlar'dan açar.") and the list "Alana bağlı olmayan
  kampanyalar" (campaigns with `resolvedAreaId` null, same hint). No area picker: the server maps a campaign only to
  the one live area of its own channel and product, so a picker could only re-pin the default; `attributionKey` and
  `roadmapItemId` stay API-only.
- **Verdict surfaces.** Bütçe: each area gets "Getiri: {non-zero counts}" from `children[].verdict`, or "toplam
  yöntemle, tahmini", "kampanyanın getirisinde ölçülür" or "harcama yok"; ad campaign children get a verdict pill,
  "Dikkat işaretli" and "Getiri'de aç" (`/finance/returns?campaign=…`, with `?month=` for a past month), Paperclip
  children a verdict pill next to "Kampanyayı aç" (the counts and pills read `children[].verdict`, which the server
  sends since round 12, §6.3.5; no UI change was needed). Bütçe isteği: a verdict pill and Dikkat mark per campaign, "Yanındaki hüküm Getiri
  sayfasından gelir.", a note per picked Sınırda or Zararda campaign ("{name} şu an {verdict}; kart bunu açıkça
  yazar.") and " · hüküm: {verdict}" in the card preview; ticking campaigns stays optional, and while the area has
  campaigns and none is ticked the dialog shows the note "En az bir kampanya işaretlemen önerilir: kart, hükümleri ve
  beklenen etkiyi işaretli kampanyalardan yazar. İşaretlemeden de gönderebilirsin." (decision 7 of round 11); it shows
  no expected-effect preview (§4.10). Kayıtlar: "Neye bağlı › Kampanya" links to
  `/finance/returns?month=<entry month>&campaign=<id>` with the verdict and any open or stopped card from `GET /returns`
  of that month (a failed read keeps the plain link).
- **Bütçe's history** (`BudgetHistory.tsx`, draft FinansButce): "Önceki bütçe istekleri: beklenen ne idi, ne oldu?",
  full width under the tables, from the current month's `GET /budgets` `history` whatever month tab is picked, oldest
  month first like the draft. A summary line "Sonuçlanan N istek: x tuttu · y kısmen · z tutmadı" (non-zero parts; from
  `historySummary`, else the shared `summarizeRequestResults`; "Henüz sonuçlanan istek yok" when none settled); columns
  İstek ("{Ay YYYY} bütçesi · onay: {name}, {day}", the decision day in the browser's time zone), Beklenen (the two
  evaluated targets, or "Hedef yazılmadı"), Gerçekleşen (spend · new subscribers · 60-day return, one sentence per
  result: running "60 günlük sonuç {gün} tarihinde kesinleşir" from `finalOn`, partly met names the target that fell
  short, missed "Harcama 60 günde geri dönmedi.", not measured without a target or a ratio) and Sonuç (one pill per
  result); an empty state when no request was approved, and the draft's footnote.
- **The campaign "Para" tab** (FinansKampanya; `CampaignMoneyTab.tsx`, visible per `campaignMoneyTabVisible`: a
  `campaign` item, Finans on, owner or marketing decider, `features.campaignMoney`; the item page reads Finans access
  only for campaigns, sits the tab after the checklist and before decisions, and opens the tasks for a `?tab=money`
  link without the tab). Four tiles (the campaign budget and its status, spent with Bütçe's bar colours, revenue labelled
  by `basis`, "Harcanan her 1 $" in the verdict's tone); revenue by day (`CampaignRevenueChart.tsx`: total or extra
  revenue, extra only with a baseline; days not measured yet dashed with "bekleniyor"; a dashed baseline with a legend;
  over 14 days no figure per bar and a label each week; a note when the server sent only the latest 92 days; a box with
  `role="img"` whose label lists every day); the cost breakdown ("Otomatik · Paperclip" or "Elle · name"; a manual line
  "{area} bütçesine sayılır"; the total row says what counts against area budgets: since round 11 manual entries and
  the linked ad spend, since round 13 only the manual lines that carry an area, review #9); revenue by product
  (no country column: revenue rows have none, §13.3 item 13); the verdict next to the campaign's own target; how it is
  measured; "Sonra ne olacak" (only the end date while it runs); waiting money cards as Decision Center links; and the
  settings form (`CampaignMoneySettings.tsx`, owners and marketing deciders): the target and up to 10 screens, source
  choices from `screenSources`, else `GET /sources` for owners, else the sources the saved screens name; fields
  checked, then the body with the shared schema; only changed parts sent (`targetRatio: null` clears); refusals with
  the code's text. The draft's right column is drawn as rows inside the tab, because the item page already has a side
  rail.
- **The marketing room's "Para" tab** (FinansPazarlama; `RoomMoneyTab.tsx`, visible per `roomMoneyTabVisible`: a room
  that decides marketing, Finans on, owner or marketing decider, `features.returns`; placed after Overview, and after
  Kreatif when the room has it; `?tab=money&month=` with the shared period picker). Four tiles (spent, forecast or month
  end, the 30-day return, spend on losing campaigns with the stop card's state); "Bu ayın bütçesi" (`RoomMoneyBudget.tsx`:
  per area spent against plan with Bütçe's bar rule and elapsed-month tick, §4.3 item 10, its forecast and pill, the
  total, the unmapped line, a legend that never prints the warning percent, next month's proposal naming no person,
  "Bütçe'de aç" and "Bütçe isteği" or "Bütçeyi değiştir"); the returns table (`RoomReturnsTable.tsx`, the server's
  order, the "Öneri" column worded only from the stop card and the verdict, a summary line, notes for late or failing
  sources, "Getiri'de aç" only for viewers who have the Getiri tab, carrying the month); and the aside
  (`RoomMoneyAside.tsx`): "Senden beklenen karar" (open stop cards the viewer may answer, found through `GET /returns`
  rows' open decisions and, since round 11, through the decision links of the viewer's open marketing cards
  (`useStopCardLinks`, `openStopLinks`), so a stop card whose campaign has no row in the viewed month is listed too; each
  with its 7/30/60-day bars against the target; then for owners the open budget and overrun cards of the marketing
  areas from `GET /budgets` `openLinks`; all links to the Decision Center, no answer buttons),
  "Burada ne var?" and "Kim ne yapar?" by role, and "Hüküm ne demek?" with the company's thresholds and this month's
  counts.
- **Ayarlar** (phase 2): under the return target "{Ay} ayında bu kuralla: N Kârlı · N Sınırda · N Zararda · N Erken" with
  "Getiri'de gör", from this month's `GET /returns` (while the form changes the rule it says the counts follow the saved
  rule), and under the warnings "Zararda görünen kampanya için durdurma kartı öner" (`stopCardSuggestionsEnabled`,
  saved with Kaydet).
- **Phone summary** (phase 2): a Getiri block under the budget (the 30-day return line, the four verdict pills and up to
  three campaigns, losing, borderline, then early ones with "{n} gündür yayında · ilk hüküm {gün} tarihinde", linking
  to Getiri), with the compact attention list below it; open stop cards from `GET /returns` rows and (round 11) from
  the decision links of the viewer's open marketing cards join "Kararlar".
- **Polish folded into phase 2** (`polish-after-1b`): Genel bakış says "Abonelik geliri için bu ay henüz veri gelmedi;
  harcamanın kendini çıkarıp çıkarmadığı söylenemez." instead of judging the total picture when no revenue source
  delivered data (no subscriber counts and no subscription income line); one comparison rule for the income, expense
  and profit tiles and the phone's profit card (the change when the server sends one, else "{Ay} ayında karşılaştıracak
  rakam yok"; the profit tile no longer says "aynı gün 0 $ idi"); Ayarlar and Kurulum offer no "Bütün ürünler" for ad
  channels (`BUSINESS_AD_CHANNELS`: a disabled "Ürün seç", "Reklam kanalı bir ürüne bağlanır: bir ürün seç."; an older
  ad area without a product reads "Ürün seçilmedi · Reklam harcaması bu alana bağlanmaz; Düzenle'den bir ürün seç." and
  stays editable while its channel stays; Kurulum labels it "Kanal: {channel} · ürün seçilmedi; reklam harcaması bu
  alana bağlanmaz"); Bütçe stacks its side panel under the tables below Tailwind's `xl` width (1280 px; a bracket
  breakpoint would need a token-gate exception).

As built in round 12 (2026-11-29, the gap fill; the screens follow the server as built):

- **The campaign's own budget** (FinansKampanya; `CampaignBudgetPanel.tsx`, rules in `campaign-budget-model.ts`, in
  `CampaignMoneyTab.tsx`'s right column above "Para kararları"): a "Kampanya bütçesi" section with the budget's state
  and a pill (approved with who and when in the viewer's day, requested, draft or none), the open `budget_request`
  card from `pendingDecisions` as "İstek kartını aç", and a line saying the budget covers manual and agent cost while
  linked ad spend stays in its area's budget. Owners get "Bütçeyi belirle" / "Bütçeyi değiştir"
  (`PUT /budgets/campaigns/:id` `{ amountCents, note? }`; the same amount without a note is refused on the screen);
  marketing deciders "Bütçe iste" (`POST /budget-requests` `{ roadmapItemId, amountCents, reason, fromDraftId? }`: a
  reason, more than 0 and an amount other than the approved one); both "Taslak olarak kaydet" (`PUT /budget-drafts`
  `{ roadmapItemId, amountCents, reason? }`). Bodies are checked with the shared schemas first; a shown draft fills the
  amount and a request made from it names it; while a request card is open no form is offered and a note says why; a
  success shows a status line ("Kartı aç" after a request); refusals show the code's text.
- **The money block** shows a campaign budget request as its own variant (§10.7).
- **Phone "Kararlar"** also finds open budget-category cards that `GET /budgets` does not name (today a Paperclip
  campaign's own request): once Bütçe's read settles it reads their decision links (`unknownBudgetCards`,
  `openBudgetCardLinks`, `useStopCardLinks().budgetCards`; cached 30 s, a 404 means a card from outside Finance), with
  its own failure line "Bir bütçe kartının kampanya bütçesi isteği olup olmadığı okunamadı: … Kart Karar merkezinde
  görünür." and "Tekrar dene". Bütçe's side panel and the room's "Senden beklenen karar" still read `GET /budgets`
  `openLinks`, so a campaign's own request shows on the campaign tab, in the Decision Center and on the phone only.
- **Genel bakış and the phone** word `stop_card` items (§4.1.4); `unmapped_spend` reads "Kampanyaları eşle" and opens
  Getiri's mapping list. With `?mapping=1` and no campaign left without an area, Getiri shows "Şu an bir alana bağlı
  olmayan kampanya yok. …" with the area hint and scrolls to it once.
- **Tüm şirketler**: each company card gains "Reklamın getirisi (30 günde her 1 $)" (`companyAdReturnLine`, under the
  column's rule `companiesShowAdReturn`): the value, or "—" with "30 günlük ölçüm henüz yok", the non-zero verdict pills
  in verdict order, and "Kampanya hükümleri; ayrıntısı şirketin Getiri sayfasında" or "Bu ay hükmü olan kampanya yok";
  a company with Finance off gets no line.
- **Bütçe**: a Paperclip campaign child links to `/roadmap/:id?tab=money` while `features.campaignMoney` is on, else to
  the item page; its verdict line and pills show now that the server sends the verdicts (§6.3.5).

As built in round 13 (2026-11-29, the phase-2 review's screen fixes):

- **The "Devam et" wait** (decision C): Getiri's table note ("{gün} tarihine dek; o gün yeniden ölçülür"), side box and
  advice text name the wait's end from `decision.reopenAfter`, and "Durdurma kartı aç" is not offered before it; the
  room's tab and its loss tile read "{gün} tarihinde yeniden ölçülür"; once the wait has ended the row reads by its
  verdict again (on the next render or refetch: no timer re-renders an open page at that moment). A refused card's
  `stop_card_too_soon` names the day ("Devam kararı {gün} tarihine dek geçerli; yeni kart o gün açılabilir."), and the
  code's general text gives the 14-day reason.
- **Advice by switch and kind** (review #18): with stop cards off, a losing ad campaign reads "Gözden geçir · Durdurma
  kartları kapalı" with a long text pointing to the ad panel, and "Hüküm nasıl veriliyor?" says the cards are off;
  borderline Paperclip and non-ad rows read "İzle · Hedefin biraz altında", with no bid advice. In the room, losing
  work without a stop card reads "Gözden geçir", and a losing ad campaign while the cards are off gets the note that
  they are off.
- **Area targets** (review #16): Getiri's bars and the room's stop card bars are coloured against the row's area's own
  target as the profitable minimum when it has one (`rowRule`, from `GET /areas?includeArchived=true`), else the
  company's, as the server judged the verdict; a stop card without a returns row keeps the target frozen on the card. A
  failed areas read shows a note and the bars fall back to the company target.
- **Paperclip campaign cost** (review #11): its amount on Getiri reads "kampanyanın toplam maliyeti" (table note and
  detail line), never "{Ay} harcaması"; the detail text and the cost note say the cost includes linked ad spend. The
  room's table still marked it "hazırlık" until round 15 (decision 9, below).
- **Charts** (review #15): the payback line and the baseline sit in the same scale box as the bars
  (`data-finance-chart-scale`), in `ReturnCurve.tsx` and `CampaignRevenueChart.tsx`.
- **Phone rows** (review #14) are worded by kind: an ad campaign at its latest measured age ("{n} günde her 1 $ → X",
  60, else 30, else 7 days), "Her 1 $ → X · şimdiye dek, maliyetine göre" for a Paperclip campaign, "Her 1 $ → X ·
  tahmini, toplam yöntemle" for a row without ads, "Getiri henüz ölçülmedi" when nothing is measured; never "→ —".
- **The room's tab**: a product the viewer may not read is "görme iznin olmayan bir ürün" (or "… {n} ürün"), and
  "bütün ürünler" only for a row that names no product (decision A, review #17); when `GET /budgets` fails, the spent and
  forecast tiles read "Bütçe okunamadı" with "Tekrar dene" (review #19).
- **The campaign budget panel** (reviews #20, #21, #12): owners read "… senin onayını bekliyor" and, refused with
  `budget_request_open`, "önce kartı Karar merkezinde cevapla"; others read "… şirketin sahibinin onayını bekliyor" and
  "kart cevaplanınca yeni istek açılabilir". An archived campaign's budget is read-only with "Kampanya arşivlendi:
  bütçesi değiştirilemez, istenemez ve taslağı kaydedilemez." (`RoadmapItemPage.tsx` passes `archived`); its money
  settings stay editable. The panel shows the live draft the server sends next to an approved or requested budget
  ("Kayıtlı bir taslak da var: …", or "{ajan} bir taslak önerdi: …"), fills the form from it and sends `fromDraftId`
  (§6.4).
- **Money settings** (decision E, review #13): while the campaign has no budget the form says the target is kept for
  its first budget; the status line says what was saved (target and screen count); `screen_in_other_campaign` and
  `not_a_screen` are worded per screen ("Ekran {n} …"), the refused row is marked (`aria-invalid`), and the typed
  screens stay in the form.
- **Tüm şirketler** (review #22): the ad-return note now says how the figure is measured: each 1 $ of ad spend in its
  first 30 days, counting only spend at least 30 days old from the last 120 days, so the last 30 days' spend is not in
  it yet (§4.4).
- **Texts**: `finance.json` gains `attribution_key_invalid` (decision F); the UI has no attribution-key input, so it
  shows only if such a refusal reaches a screen.

As built in phase 3 (round 14, 2026-11-29, three UI parts with their own text files, §1.4; round 15 for the screen
side of decisions 2 and 6 to 9; checked in jsdom only, §13.4):

- **Registration.** `FINANCE_TAB_PAGES` gains `cash` (`FINANCE_CASH_PATH = "/finance/cash"`), so `financeTabPath("cash")`
  returns it and owners get the Nakit tab while `features.cash` is on; `finance-model.ts` adds `FINANCE_CLOSE_PATH` and
  `financeClosePath(month)`, and `long-term-model.ts` `FINANCE_LONG_TERM_PATH` and `longTermHref({ month, campaignId })`.
  `App.tsx` adds `finance/returns/long-term`, `finance/cash` and `finance/close/:month` before `finance/*` (the
  unprefixed `finance/*` redirect covers them).
- **Ay kapanışı** (FinansAyKapanisi, `finance/close/:month`, `FinanceRoute tab="overview"`: owners; marketing deciders go
  to their own page). It sends people home while `features.monthClose` is off and explains an address that is not a
  month and a month that has not started. The header shows Genel bakış with the crumb "{Ay YYYY} kapanışı", and the
  period picker moves between months. Header: "{Ay YYYY} · kapanmadı/kapandı · n/4 kontrol tamam" with four progress
  segments (§11.4 #47). One card per check: **Kaynaklar** ("{d}/{n} gün" per source; for missing days "Eksik günleri
  iste", which calls `POST /sources/:id/resend` from the month's first missing day, read from `GET /sources?month=`,
  never before the allowed re-read range of 88 days for a device and 400 for a server pull; the row then shows a note
  and the re-read's progress, says the days are too old, or links to Kaynaklar for a source that cannot re-read),
  **Faturalar** (Girildi / Girildi sayıldı / Bekliyor; a waiting invoice gets "Gider gir", the entry dialog on the page
  filled from the reminder and dated the month's last day, and "Girildi say", the dismiss route with the key
  URL-encoded), **Mağaza ödeme raporu** (Geldi with "fark ±%x") and **Uygulama içi reklam geliri** (the final figure;
  else "Kayıtlarda kesinleştir", a link to the month's estimated in-app rows, or "Gelir gir"). A closed month shows the
  checklist as it stood at close, with no actions. The difference table follows the draft's order (profit last); a
  line whose evidence is not in reads "bekleniyor". The close bar has four states: running (the month has not ended),
  not ready ("Kapatmak için kalan: …", with a link to the previous month's close when that month blocks), ready ("Ayı
  kapat", confirmed first) and closed (green: who closed it and when, "Yeniden aç" with a reason of 1–500 characters,
  blocked while the next month is closed, and "Gider/Gelir düzeltmesi gir"). The page reads `closeBlocker` and
  `reopenBlocker` (`monthCloseNextState` in `close-model.ts`); since both are required (decision 7 of round 15) it never
  reads the next month, as round 14's page did for a server that did not send them. Refusals show the
  code's text; `previous_month_open` and `next_month_closed` link to the blocking month, and `month_not_ready` and
  `month_closed` read the month again (`details.missing` is not read). Below the bar a closed month shows "Kapanıştan
  sonra gelen düzeltmeler" (its prior-period adjustments from `GET /entries?from=<next month's 1st>&to=<today, at most
  92 days later>&corrections=true&includeAgentCost=false&limit=100`, filtered by `entryKind` and `adjustsMonth`, with
  their effect on profit; older ones through the link to Kayıtlar) and "Aylık özet" from the stored summary.
- **The entry dialog's correction mode** (`EntryDialog.tsx`, request `{ kind: "create", adjustsMonth }`): title "{Ay
  YYYY} için düzeltme" with a note, the day limited to that month, no monthly repeat (forced off: the row is booked in
  the first open month, where a repeat flag would answer that month's reminder), and the body carries `adjustsMonth`.
  A new row refused with 409 `month_closed` offers "{Ay YYYY} için düzeltme olarak gir"; a refused correction of an
  existing row of a closed month links to that month's close; a 400 on `adjustsMonth` has its own text. Corrections
  add income or expense only (positive amounts, manual categories), as `POST /entries` does.
- **Links to the close.** Genel bakış's note box shows "{Ay YYYY} kapanışını aç" (the viewed month once it has ended,
  else last month) and Kaynaklar a short "Ay sonu karşılaştırması" section with the same link (§11.4 #21), both for
  owners while `features.monthClose` is on; Nakit's note links "Ay kapanışını aç" under the same rule.
- **Nakit** (FinansKasa, `FinanceRoute tab="cash"`, owners; the tab is hidden and the page sends the owner to their first
  page while `features.cash` is off). Title "Nakit: {Ay Yıl}" and a month switch of this month and the two after it
  (plus a month opened by link): there is no header period picker, because a budget proposal is usually for a coming
  month and the picker only goes back. Four tiles: the opening balance with "Bakiyeyi güncelle" ("Bugünkü bakiye" for a
  balance typed today, "Bakiye · {gün} · elle girildi" for an older one, "Ay başı bakiyesi · {gün} itibarıyla, tahmini"
  when a later month opens with the projected balance), "{Ay} ayında girecek" with the largest payout, "{Ay} ayında
  çıkacak" with the budget it assumes, and "Ay sonu beklenen bakiye" against the other scenario. "Para ne zaman yatar":
  one row per income month with what you keep, the store and ad-network payout days and a Kesin/Tahmini pill; the
  current month reads "Henüz oluşuyor" with the server's estimate; its footer states the payout days in force and holds
  the payout-day editor (`CashPayoutDaysForm`, `PUT /settings { cashSettings }` with all three keys and the shared
  schema's ranges). "{Ay}: giriş ve çıkış": the approved/proposal switch, money in by day and out by schedule with the
  totals and the month-end formula, the other scenario's amount under the marketing line and the total out (amber
  while the proposal is shown), "Ay bitmedi; {ay} ayının rakamıyla tahmin" under projected payouts and "{ay} ayındaki
  gibi" under cost lines. "Her haftanın sonunda bakiye": a picture with a full text alternative, the low point as a
  dashed line, and a balance below zero under a zero line in the danger tone ("Bakiye eksiye düşüyor."). A note on the
  budget increase's or decrease's effect on cash (hidden when the proposal changes nothing) and "Bu ekran ne, ne değil".
  States: 409 `cash_balance_missing` puts the balance form first (no "Vazgeç"); its `balance_after_month` reason reads
  "Bakiye bu aydan sonraki bir güne girildi" with "Bu aya dön" (since round 15 also in place of a month already shown,
  once a newer balance's day lies after it, instead of keeping the view built on the old balance); a failed read shows
  the code's text and a retry; while Finans is off the owner sees the off notice and still gets the view; below 768 px
  the tables become lists. One
  `GET /cash` per month and scenario: the view carries the other scenario's month end, marketing and total out, and
  while a picked month or scenario loads the previous view stays dimmed and `aria-busy` (same company only). The
  balance form (`CashBalanceForm`, `PUT /cash/balance`) reads the amount strictly in the UI language (a leading minus is
  an overdrawn account) and a day between today and 400 days back (`businessCashBalanceRange`), and shows the saved
  amount with its cents. Since round 15 (decision 6) a day the server refuses (400 `cash_balance_day_out_of_range`)
  reads "Bakiyenin günü {aralık} aralığında olmalı." with the days of the refusal's `details.min` and `details.max`
  (`cashBalanceRefusalText` in `cash-text.ts`), and any other refusal, `invalid_body` included, shows its code's text.
  The screen uses the shared cash constants and helpers, never its own copy.
- **60 günden sonrası** (FinansUzunVade, `finance/returns/long-term`, `FinanceRoute tab="returns"`: owners and marketing
  deciders; while `features.longTerm` is off the route opens Getiri, keeping `?month=`). Header crumb "Finans › Getiri ›
  60 günden sonrası", `?month=` (the period from the response's `month` and `asOfDay`) and `?campaign=<campaign id>`;
  "Getiri'ye dön" keeps both. One request (`GET /returns/long-term?month=`; the route's `projectId` and `areaId` are not
  sent). The table "Her 1 $, zamanla": Reklam kampanyası (name, product · channel, "Dikkat"), 60 gün (ölçülen), 6 ay
  (ölçülen or tahmini), 12 ay (tahmini, which shows `expected12.ratio`, never the 365-day point, so it cannot contradict
  the pill beside it), the solid 60-day verdict and a dashed "12 ayda beklenen" pill ("{verdict} olması bekleniyor"
  when it differs from the 60-day verdict, the plain verdict when equal, "Erken" for a new campaign, else "Tahmin yok"
  with the reason under it: "En az 6 aylık geçmiş gerekir", "12 aya varan kuşak yok", "60 günlük değer yok"). The
  selected campaign: its two verdicts, a bar chart (measured bars solid, forecast bars dashed, a 1,00 $ line,
  `role="img"` with a label that reads every value) and a sentence worded from the data, with notes for a history that is
  too short (its days), no 12-month cohort, and a forecast standing on the product's cohorts; a new campaign or one
  without a 60-day value shows "Henüz erken: tahmin yapılmaz". The side panel "Tahmin nasıl yapılır" states the 180-day
  rule, the product fallback and the 60-day verdict rule (the draft's renewal-rate line is replaced: no annual-renewal
  model). Loading, a refused read (the code's text and a retry) and an empty month are handled. Getiri's "Hüküm nasıl
  veriliyor?" panel ends with a "60 günden sonrası" link (`longTermHref`, carrying the month and the selected ad
  campaign) while `features.longTerm` is on. Since round 15 (decision 2) a notice above the table, "Bazı kaynakların 60
  günden sonraki okumaları eksik" (`LongTermReads` in `LongTermBits.tsx`, rules in `longTermReadIssues`), lists each
  Adapty source of the view's `reads` whose long-term reads are `unverified` ("doğrulanmadı": none has worked yet, so the
  4–12 month values may be missing) or `failed` ("okunamadı", with the source error's text, the day it failed and the
  day of the last read that worked), named by its product ("görme iznin olmayan bir ürün" for one the viewer may not
  read; plain "Adapty" while no row of the month names the product, §13.4), and says that only this page is affected:
  the daily figures, the source's status on Kaynaklar and the next pull stay as they are. Nothing shows while every
  read works.
- **Genel bakış's note** also shows "Nakit görünümünü aç" (`/finance/cash`) while the Nakit tab shows, next to the close
  link; the draft's "Aşama 3 taslakları" sentence stays dropped.
- **Getiri's top spend tile** (decision 8 of round 15). The tile counted only campaign-linked ad spend ("Kasım reklam
  harcaması 0 $ · 0 reklam kampanyası") while the total picture below said "Reklama 2.520 $ harcandı" (manual ad spend
  without a campaign). It now reads "Kampanyalara bağlı reklam harcaması · {Ay}" over the campaign rows' spend
  (`summary.adSpendCents`), and when the total picture counts more ad spend (`unlinkedAdSpendCents` in
  `returns-model.ts`: `totalPicture.all.adSpendCents` less the tile's amount) it adds "Bir kampanyaya bağlı olmayan
  {tutar} reklam harcaması bu rakamda yok; aşağıdaki toplam resim onu da sayar.", so the two numbers no longer
  contradict (exactly so with every product shown: the tiles stay company-wide while a product is picked, and the total
  picture then shows that product's, §13.4). The marketing room's tab names the same amount the same way (its 30-day
  tile and the returns table's summary line: "{Ay} · kampanyalara bağlı reklam harcaması {tutar}").
- **The "hazırlık" mark** (decision 9 of round 15). A Paperclip campaign's amount on the marketing room's returns table
  was marked "hazırlık" although its cost includes linked ad spend (§4.9, round 13's Getiri wording); the note under the
  amount now reads "kampanyanın toplam maliyeti", as on Getiri's table (`RoomReturnsTable.tsx`). The campaign "Para"
  tab's verdict rule had the same defect and now says that the revenue is divided by the campaign's total cost (manual
  entries, agent cost and linked ad spend); the budget's own note ("Kampanya bütçesi hazırlık içindir") stays, because
  linked ad spend counts in its area's budget.

API client: `ui/src/api/business-finance.ts` (`businessFinanceApi`, the `ui/src/api/departments.ts` style); query keys
under `businessFinance` in `ui/src/lib/queryKeys.ts`; access hook `ui/src/hooks/useBusinessFinanceAccess.ts`. Phase 1b
adds `summary(companyId, month?)`, `companiesSummary(month?)`, `budgets`, `setAreaBudget`, `saveBudgetDraft`,
`copyBudgetMonth`, `requestBudget`, `openBudgetOverrun`, `decisionLink`, `areas`, `createArea`, `updateArea`,
`archiveArea`, `deleteArea`, `applyAreaTemplate`, `entries`, `entriesCsvUrl` (no cursor or limit), `entry`,
`createEntry`, `voidEntry`, `fxRates` and `setFxRates`, with the keys `summary`, `companiesSummary` (under
`["business-finance", "me", …]`), `budgets`, `decisionLink`, `areas`, `entries`, `entry` and `fxRates`. Phase 2 adds
`returns(companyId, month?, projectId?)`, `returnDetail(companyId, campaignId, month?)`, `campaigns(companyId, query?)`,
`updateCampaign`, `openCampaignStop`, `campaignMoney(companyId, roadmapItemId, month?)` and
`setCampaignMoneySettings`, with the keys `returns(companyId, month, projectId)`, `returnDetail(companyId, campaignId,
month)`, `campaigns(companyId, query)` and `campaignMoney(companyId, roadmapItemId)`. Round 12 adds
`setCampaignBudget(companyId, roadmapItemId, body)` (`PUT /budgets/campaigns/:id`, returns a `BusinessBudgetView`;
tested in `ui/src/api/business-finance.test.ts`); campaign requests and drafts use the existing `requestBudget` and
`saveBudgetDraft` with `roadmapItemId` and no month. Phase 3 (round 14) adds `monthClose(companyId, month)`,
`closeMonth`, `reopenMonth(companyId, month, { reason })` and `dismissMonthReminder(companyId, month, recurringKey)`
(each answering a `BusinessMonthClose`), `cash(companyId, month?, scenario)` (`scenario` always sent, `month` only when
picked) and `setCashBalance(companyId, body)` (answering the settings), and `longTermReturns(companyId, month?)`, with
the keys `monthClose(companyId, month)`, `cash(companyId, month, scenario)` with `cashAll(companyId)`, and
`longTermReturns(companyId, month)`; their tests are `ui/src/api/business-finance-close.test.ts`,
`business-finance-cash.test.ts` and `business-finance-long-term.test.ts`, so the shared `business-finance.test.ts` is
not edited.

**AdMob and DigitalOcean** (2026-12-01, `474c8a11c8` with the UI parts of `f0cff5d47d`; §8.10, §8.11; finance area
only). Texts `finance-admob.json` (`financeAdmob`) and `finance-digitalocean.json` (`financeDigitalocean`), Turkish and
English; the rules in the pure `admob-digitalocean-model.ts`; the key flow's per-service texts in `key-flow-profiles.ts`
(step 1's lines, the day boundary, whether an expiry is asked, the intro of "Dene" and the side panel of Adapty,
AppsFlyer, AdMob and DigitalOcean); the API client's `googleOauthInfo` and `startGoogleOauth` with the query key
`googleOauth(companyId, sourceId)`.

- **Kaynak ekle** (`AddSourceDialog.tsx`). AdMob ("Uygulama içi reklam geliri · Paperclip çeker · anahtar girişi
  (Google'a bağlan)") asks "AdMob uygulama kimliği", checked at once with the shared `isBusinessSourceAppId("admob", …)`;
  a taken app is said at the field ("Bu AdMob uygulaması bu şirkette başka bir kaynakta kullanılıyor."). DigitalOcean
  ("Sunucu gideri, DigitalOcean projesine göre · Paperclip çeker · anahtar girişi"): the product is optional, "Ortak
  (şirketin ortak sunucu gideri)" by default (the body then leaves `projectId` out); "DigitalOcean proje adları" one per
  line, cleaned like the shared rule, with its problems said at the field (none, more than 10, longer than 175
  characters, an invisible character); "Yerini aldığı elle girilen fatura", a choice of `servers:digitalocean` (the
  default), the `servers:` keys of the manual expenses card's reminders and "Hiçbiri" (null); a DigitalOcean source the
  company already has is said before anything is sent ("Bu şirketin zaten bir DigitalOcean kaynağı var. …").
- **Anahtar girişi, AdMob** (`SourceKeyFlowPage.tsx` with `AdmobKeyFlowParts.tsx`). Six steps: the owner's own Google
  Cloud project; the AdMob API on; the consent screen External and "In production", never Testing (its tokens die
  after 7 days); a Web client whose only redirect URI is the one shown; the client id and secret, then "Google'a
  bağlan"; the second app's source picks the same vault entry. The redirect URI comes from `GET …/oauth/google`, with a
  copy button. The key step takes "Client ID" (checked against Google's pattern) and "Client secret"; "Google'a bağlan"
  starts the sign-in and sends the browser to the address the server answered, only when it is
  `https://accounts.google.com`. Without an https address the step says why and offers "Bağlantı bilgilerini
  yapıştır": five steps through Google's OAuth 2.0 Playground with the owner's own client, then a textarea whose
  credentials JSON is checked for its shape on the screen, sent through `connect`, cleared and never shown; a 409
  `oauth_public_url_missing` from the start switches to the paste. `?google=<result>` is read once, its text shown (the
  eight results of `financeAdmob.google.*`) and dropped from the address; a sign-in that saved nothing opens on the key
  step. No expiry is asked. The day boundary reads "Los Angeles (AdMob'un gün sınırı)"; "Dene" shows the app, its
  currency, yesterday's Los Angeles estimated earnings and the days with data; a refused key (`auth_rejected`) reads
  "…Google'a yeniden bağlan." in the flow and on the card, and the connected view offers "Google'a yeniden bağlan".
- **Anahtar girişi, DigitalOcean** (`DigitaloceanKeyFlowParts.tsx`). Five steps: a team Owner or Biller; a Custom
  Scopes token with only billing:read; an expiry; the hand-over outside Paperclip; the chosen projects. The expiry date
  is required ("Anahtarın bitiş tarihini yaz."); a token the server refuses as not one piece reads "Anahtarı boşluksuz ve
  tek parça olarak yapıştır (DigitalOcean anahtarı dop_v1_ ile başlar)."; the boundary reads "UTC (DigitalOcean'ın ay
  sınırı)". "Dene" (a pass is shown in each service's words by `KeyFlowTestPass.tsx`) lists each chosen project as found
  or not, the project names seen (names only), the items without a project, the chosen projects' last invoice, and this
  month's estimate or "Ay içi tahmin yok; bu ayın tutarı faturayla gelir."; `project_not_found` shows the projects seen with an editor of the names
  (`PATCH … { projectNames }`), then "Dene" again; `scope_too_broad` has DigitalOcean's own wording.
- **Manual rows at activation** (`ManualOverlapParts.tsx`, both services). A 409 `manual_overlap` in "Geçmişi doldur"
  lists the rows under "Bu günlerde elle girilmiş kayıtlar var" (day, vendor, line, amount; the first 200 with the
  total); "Kayıtları iptal et ve bağla" voids each with the fixed reason "Yerini {service} kaynağı aldı"
  (`POST /entries/:id/void`; `entry_already_voided` counts as done) and activates again; another refusal stops and says
  how many rows were voided.
- **Source card** (`SourceCard.tsx`, `source-text.ts`, `DigitaloceanSourceParts.tsx`). An AdMob card names the app (its
  id, name and currency) and "Gün sınırı: Los Angeles". A DigitalOcean card shows its projects, "Yerini aldığı fatura:
  Sunucular · digitalocean" (or "yok"), "Ay sınırı: UTC", this month (the estimate, or "bu ayın tutarı yalnız faturayla
  gelir" while the preview cannot be read or there is no row), the previous month (its invoice, or the estimate while
  the invoice is awaited) and an older last invoice; owners change the projects and the replaced invoice there
  ("Projeleri ve faturayı değiştir": the `PATCH` sends only what changed, and the note says that new names stop the
  source until "Dene" and activation and read the past months again with them; a refusal stays open with its code's
  text). The generic "Gün sınırı farklı" warning is not shown for a service with its own report zone, and after a
  disconnect the reminder says where the access is taken back (the Google account's security page; DigitalOcean's API ›
  Tokens). The cards come after AppsFlyer's, before the payout report and the manual sources.
- **Kaynaklar** says once a Google sign-in it could not place (`?google=state_invalid`) and drops it from the address.
- **Guides** (`connection-guides.ts`, `finance-guides.json`): AdMob and DigitalOcean entries with `marketing: false`,
  the provider steps reusing `financeAdmob.key.s1.*` and `financeDigitalocean.key.s1.*`, the Paperclip steps naming the
  buttons through `refs`. The marketing room's owner cards (`ownerSourceCards` in `room-info-model.ts`) leave AdMob and
  DigitalOcean sources out.
- **Connection card** (`FinanceDecisionBlock.tsx`): the permission in the UI language, AdMob "Yalnız AdMob raporlarını
  okur (Google izni: admob.report), sahibin kendi Google Cloud istemcisiyle", DigitalOcean "Yalnız billing:read izni
  olan, bitiş tarihli Custom Scopes anahtarı".
- **Entry dialog** (`MonthCloseEntryBits.tsx`): `source_covers_entry` reads "{day} gününden beri bu para {service}
  kaynağından gelir; elle ikinci kez girilmez. … "Düzeltme kaydı ekle" ile iptal edip yerine yenisini yaz."
- **Nakit** (`CashPayoutDaysForm.tsx`): the default text names one month (plural-aware).
- **Texts of refusals**: `finance-errors.ts`'s `sourceCodeText(code, message, t, service?)` takes a service's own
  wording (AdMob's `auth_rejected` and `app_not_found`, DigitalOcean's `scope_too_broad`); `oauth_public_url_missing`,
  `source_covers_entry`, `manual_overlap` and `project_not_found` have texts; an odd answer's names are labelled per
  service and part (`ProviderShapeSeen` in `AppsflyerKeyFlowParts.tsx`, for example "AdMob raporunda görülen alanlar").
- Not done: no browser or end-to-end run; the replaced-invoice choices come only from the manual expenses card's
  reminders, which list `servers:` keys not yet entered in the month shown (a key already entered is not offered, and
  reminders show from the 25th of a month, §4.1.3).

### 11.2 Menu entry and the costs row

- `ForkMenuRow` (`ui/src/components/departments/nav/fork-nav-model.ts:73`) gains `"finance"`, placed right after
  `"roadmap"` in the full and the simple menu. It is shown only when the module is on and the person may see it
  (`access.enabled && role ∈ { owner, marketing_decider }`, from `useBusinessFinanceAccess`); while the access is
  unknown it is not shown, so nothing appears and then disappears. Target: owners → `finance/overview`, marketing
  deciders → `finance/budget`. The phone drawer follows the same rule; the live bottom bar is unchanged. As built in
  phase 1a (decided in the build, 2026-11-28): the target is the person's first allowed tab that has a page
  (`financeMenuTarget`), so owners open `finance/sources` until Genel bakış ships, and a marketing decider sees no row
  until Bütçe (1b) exists, because the row would lead to an empty page. "Finans'ı kur" opens Kurulum once it is
  registered (`FINANCE_SETUP_PAGE`, 1b) and the owner's first page until then. As built in phase 1b (2026-11-29): Genel
  bakış and Bütçe are registered, so the row opens `finance/overview` for owners and `finance/budget` for marketing
  deciders, who now get the row and the palette entry while the module is on; "Finans'ı kur" (and "Kurulumu başlat" on
  Tüm şirketler) opens `finance/setup` (`financeSetupTarget`, `companySetupPath`).
- While the module is off, owners find "Finans'ı kur" in the "Daha fazla" group of `ForkSidebar.tsx` (owners only) and
  "Kurulumu başlat" on the all-companies page; the "Finans" row itself stays hidden (plan §6).
- While the module is on, the costs row is labelled "Ajan maliyeti" / "Agent costs" (new fork key `nav.agentCosts` in
  `ui/src/i18n/fork/{tr,en}/core.json`) instead of `nav.costs` in `ui/src/components/Sidebar.tsx` and "Costs" in
  `ui/src/components/CommandPalette.tsx` (both read `useAgentCostsLabel` from `useBusinessFinanceAccess.ts`), and
  `ForkSidebar`'s "Daha fazla" group (which has no costs row otherwise) gets a `/costs` row with that label. Upstream
  locale files get no key.
- The command palette's fork pages (`ForkCommandPages.tsx`) list "Finans" right after "Yol haritası" with the menu
  row's rule and target (`financeMenuTarget`), reading the access only while the palette is open.
- `isMoreRoute` (`fork-nav-model.ts`) opens "Daha fazla" by itself on `/costs` only while the "Ajan maliyeti" row is in
  it (module on) and on `/finance/…` only while "Finans'ı kur" is (module off, owners); with the module on, Finans is
  a row of the main group.

### 11.3 Common UI rules

- Design tokens only (`pnpm check:token-gates`); pills reuse the `toneSurface(statusTone(…))` pattern
  (`ui/src/components/departments/roadmap/roadmap-format.ts:23`) with tones for source statuses, budget statuses,
  verdicts, certainty and request results. No chart library: charts are boxes with `role="img"` and a text
  alternative, keeping the drafts' accessibility markup (`role="status"`, `radiogroup`, `role="switch"`,
  `aria-expanded`; `aria-pressed` only on a real toggle: "Yaptım", a one-way action, is a plain button since round 5).
- Numbers go through the shared formatters (§3.3) with the UI language.
- Server text is shown as it is only where it is stored in a card (card texts, §10). Every other line the screens show
  is worded on the screen in the UI language from codes and values: the attention list from each item's `kind` and
  `params` (round 8, decision 11; the server's Turkish `title` and `detail` are a fallback only), the connection block's
  permission from its `service` (round 9, review #19), refusals from their code.
- Loading, error and empty states use `PageSkeleton` and `EmptyState`; errors show the code's `finance.json` text and
  are never swallowed (AGENTS.md §9). Dialog footers: secondary left, primary right (`DESIGN.md`).
- Draft-only elements are dropped: "Değerler örnektir", "Baştan göster", "Örnek bağlantı isteğini aç", the phase-3
  links in Genel's note, hard-coded people and device names (resolved from rooms and devices), and every answered-card
  "Geri al". Since phase 3 the note's draft links ("Aşama 3 taslakları") are replaced by real ones to Ay kapanışı and
  Nakit, and the "Aşama 3 · taslak" pills are dropped (§11.1).
- Texts that only fit one viewer ("kart sende", "Sen (sahip)", "Karar veren: sen") are chosen by role.
- Phase gating (`BUSINESS_FINANCE_FEATURES`): until phase 2 ships, hide the Getiri tab and counts, verdict pills and
  "Getiri'de aç" links (Bütçe, Bütçe isteği, Kayıtlar, Şirketler, phone), the stop card and the "Hüküm nasıl
  veriliyor?" panel, Bütçe's history table, the Getiri skeleton and the "30 gün sonra" item in Kurulum, and Ayarlar's
  verdict counts and stop-card switch. Until phase 3: Nakit, the month-end comparison on Kaynaklar, and Ay kapanışı.
  As built (rounds 10 and 11): `returns` is on, so every element above shows (Kurulum's Getiri page in the template
  preview and its verdict-day item were built in phase 1b behind the flag); the screens read `access.features` from
  `GET /access`, except Tüm şirketler and the Decision Center card's money-block and owners'-chip rules, which read the
  shared constant. The
  campaign "Para" tab follows `campaignMoney`, the marketing room's tab `returns`. Since round 12 Bütçe's Paperclip
  campaign link follows `campaignMoney` too (`/roadmap/:id?tab=money` while it is on, the plain item page otherwise),
  and the `stop_card` attention items follow `returns` (§4.1.4).
  As built for phase 3 (round 14; on since then, decision 1 of round 15): the Nakit tab, its route and Genel bakış's
  "Nakit görünümünü aç" follow `cash` (the owner's `cash` tab from `GET /access`); the Ay kapanışı page, its links on
  Genel bakış, Kaynaklar and Nakit, Kaynaklar's "Ay sonu karşılaştırması" section and the entry dialog's correction offer
  follow `monthClose`; the "60 günden sonrası" page and Getiri's link to it follow `longTerm`. The screens read
  `access.features`; the tests state every flag they rely on.

### 11.4 Draft-versus-plan conflicts and the chosen resolution

The research reports list these conflicts (and I1–I33 of the sample month). In the third column, § numbers refer
to the plan; in the fourth, to this document.

| # | Draft shows | Plan or decision says | Resolution |
|---|---|---|---|
| 1 | "Hata" and "Süresi doluyor" are never drawn; no 14-day warning | six statuses, warning 14 days ahead (§8.8) | Both are drawn with the other pills (tokens); the card and Genel's attention list show the expiry warning. |
| 2 | "Geri al" after every answer (cards, phone, Kaynaklar disconnect) | answers are final; disconnect is one step | No undo anywhere; a disconnected device source is reconnected by running the setup again. |
| 3 | "Başka tutar yaz" on budget cards | no counter-amount | Dropped; reject, then a new request. |
| 4 | "Süre yok", "Aralık başlamadan", "29 Kas'tan önce" | default deadlines | Default deadline (24 h); the card shows the live deadline. |
| 5 | Adapty and Apple Ads daily rows "Kesin" | "Kesin" only after an invoice or store report (H7) | Automatic rows are "Tahmini" until the month close; Kayıtlar's note says so. |
| 6 | Phase 2–3 content inside phase-1 screens | phases | Hidden until the phase ships (§11.3). Bütçe isteği in phase 1 lists campaigns with spend only; selecting them is optional until verdicts exist. |
| 7 | Manual rows "Elle · {karar veren}" | only the owner writes manual entries (§7) | Owner only. |
| 8 | Overrun card "Açan: Sistem" | the agent opens it during its check (§9.4) | An authorized agent or the owner triggers it; the server computes every number; the footer names the opener. |
| 9 | AI cost as stored daily ledger rows | read from `cost_events`, not copied (§8.5) | Virtual daily rows in Kayıtlar; Ayarlar says "Paperclip kendi kaydından okur". |
| 10 | Ayarlar: no time-zone field; EUR/TRY reporting currency; switches for ads, servers, AI, tools | finance time zone; USD; only salaries and fixed costs switch (§5.1, §5.3, §11 items 1 and 4) | Time-zone field added; currency shown read-only (USD); only the two switches. The warning percent and all verdict thresholds are editable. |
| 11 | Phase-1 needs with no plan §9.3 endpoint (income entry, reminders, invoice upload, drafts and copy, coverage and backfill progress, "Yaptım", re-check, connection card, money block, all-companies entry) | — | Added: income mode of `POST /entries`, recurring reminders, the asset upload route, `PUT /budget-drafts`, `POST /budgets/copy-month`, coverage and backfill fields, `provider-done`, `recheck`, `POST /connection-requests`, `GET /decision-links/:interactionId`, the header's "Tüm şirketler" link. |
| 12 | Mixed words: "Bağlandı"/"Kaldır", "Güncel"/"Bekliyor", "Aşacak · 29 Kas" and "Aşacak (+140 $)", "05:00" without zone, one Adapty source | one vocabulary | "Bağlı" and "Bağlantıyı kes" everywhere; freshness uses the six statuses ("Girilmedi" for a missing invoice); one pill "Aşacak · {gün}" with the amount in the row; "05:00 UTC" always; one Adapty source per app (§8.9 rule 4). |
| 13 | A different sidebar (Görevler, Fikirler, "Takip") | the live fork menu | Live menu plus the `finance` row (§11.2). |
| 14 | "Kasada kayıtlı değeri kullan": the agents' shared Adapty key | §8.9 rules 3–4 | Only secrets with no other binding are selectable; agent-bound ones are shown disabled: "Ajana bağlı — Finans için ayrı anahtar aç". |
| 15 | A time-zone field per source in the key flow | one finance time zone (§5.1) | Removed; the finance time zone is shown read-only. |
| 16 | Budget request without expected-result inputs | every request states its expected result (§5.10) | Two fields: new subscribers per month and the 60-day minimum per dollar. |
| 17 | "Onaylanmayan alanlarda Kasım bütçesi geçerli kalır" | only approved budgets count (§5.5) | Carry-over adopted and shown ("önceki ayın bütçesi"); §13.3. |
| 18 | "Altında" without a threshold; a 95% amber bar | warning at 80% (§5.5) | Under = forecast below 80% of the plan; one bar rule: red over plan, amber at the warning percent (§4.3). |
| 19 | Store-page work gets a verdict like ads | no per-item measurement; total method, "tahmini" (§5.6) | Rows use the total ratio, marked "Tahmini · toplam yöntemle"; the early rule of §4.5 applies (120 $ is Erken). |
| 20 | Meta source and budget in phase 1 | other channels are phase 3 (§8.7, §10) | Meta areas may exist as drafts; the Meta source arrives in phase 3. |
| 21 | Month-end comparison on Kaynaklar | phase 3 | Moves to Ay kapanışı. Built in round 14: Kaynaklar keeps a short "Ay sonu karşılaştırması" section that links "{Ay YYYY} kapanışını aç" (owners, `monthClose` on). |
| 22 | "Reklamın getirisi (30 günde her 1 $)" next to the 1,29 $ total ratio | undefined | Defined as `adReturn30` (§4.4), phase 2; the total ratio stays the plan's §5.8 figure (§4.6). |
| 23 | Şirketler lists member companies | owned companies (§9.3, decisions) | Owned companies only. |
| 24 | Kurulum: "ajana yetki ver, betiği kur" three-step text; one Adapty source | two flows (§8.8) | The two flows are described; one Adapty source per app. |
| 25 | No gross-mode warning on Genel | §5.2 | Added (§4.1). |
| 26 | "Gelir gir" opens the expense form | in-app income entered at month end (§11 item 10) | Income mode of the entry dialog. |
| 27 | Kurulum has a fourth step (return target) | three steps (§6) | Kept: it saves the target into settings. |
| 28 | The owner's first budget goes to the owner as a card | the owner approves budgets (§7) | Owner-entered budgets are approved directly; cards are for marketing deciders' requests (§13.3). |
| 29 | Kurulum sends one card for five areas | a link ties a card to one budget | Owners save each area directly; non-owners request per area. |
| 30 | "Günlük tavan 150 $ → 200 $" | no source for the ad panel's daily cap | Dropped. |
| 31 | Getiri: owner has live buttons on the deciders' card; "Durdur dedin" vs "{karar veren} durdurdu" | owners may answer every routed card (live rule) | Buttons for deciders and owners; the answered line names who answered. |
| 32 | Payback 24 and 26 days | interpolation (§5.6) | `ceil` of the interpolated day: 23, 26, 7. |
| 33 | One weak step each for ABD and Türkiye | strict rule (§5.9) | Strict rule: two each. |
| 34 | Black Friday "Kârlı", "2. günde" | §5.7 default (§11 item 3) | `early` until 30 days and a 60-day value; payback on total revenue: day 1; the campaign's own target shown next to it (§13.3). |
| 35 | "29 Kas'ta dolar" | fill day | First day the projected spend reaches the plan: 30 Nov (§13.3). |
| 36 | Kreatif counts 230 $ of Black Friday (agent cost included) | agent cost read from `cost_events` | Agent cost never counts against an area: 70 $ (§4.9). |
| 37 | Different row orders on Getiri and Pazarlama | — | One order: open decision first, ads by spend, then the rest. |
| 38 | "25 Kas 05:08" next to "26–27 Kas eksik" | data day vs arrival time | Both shown: "son veri günü 24 Kas · geldi 25 Kas 05:08". |
| 39 | Nakit: outflows equal the whole marketing budget; other outflows copy the previous month | — | Phase-3 cash rules (§6.5): the scenario's marketing plan spread per day, the costs of `min(M−1, last complete month)` on their schedule days. |
| 40 | "Önceki isteği tuttu" cites August and skips the ongoing October request | §5.10 | The last two approved requests of the area with their results, including "Sürüyor". |
| 41 | "+2.500 $" expected revenue with no formula | — | §4.10 (2.600 $ in the sample). |
| 42 | Store report percentages that do not give the shown difference | — | Differences are computed from the received report lines. |
| 43 | Ay kapanışı shows "Kesin" before the checks pass | — | `final` is null until that line's source reported. |
| 44 | Long-term forecasts for rows with one measured point vs "no forecast without 6 months" | — | No forecast below 180 days of history (§6.5). Built in round 14 with the reason under the "Tahmin yok" pill ("En az 6 aylık geçmiş gerekir"). |
| 45 | Campaign Para tab for "Kampanyayı görenler" | other members see nothing (§7) | The plan's §7 wins: owner, marketing deciders, authorized agents (§5.2). |
| 46 | Campaign budget 600 $ and a "Sonuç kartı" | no table, no card kind | Campaign budgets use `business_budgets.roadmap_item_id`; the result card is not built (not in the plan). |
| 47 | Ay kapanışı progress text with suffixes only for 2–4 | — | "{n}/4 kontrol tamam". |
| 48 | Ayarlar links shown to non-owners | — | Hidden. |
| 49 | Day counts mix 27 and 28 Nov as "now" | — | `asOfDay` (yesterday) everywhere. |
| 50 | Phase-3 pages dated December reuse the 1–27 Nov figures | — | Whole-month data for the close and cash; tests use separate datasets. |
| 51 | "Ekim'in aynı gününe göre" computed from the whole of October | — | Same days of the previous month (§4.1.2). |
| 52 | Owner of a company without Finance cannot reach Kurulum (row hidden) | row only when on | "Finans'ı kur" under "Daha fazla" and on Şirketler (§11.2). |
| 53 | "Dene" result lists new paid subscribers and refunds | "Dene" makes one small read | One read of two requests (`revenue`, then `refund_money`): customers paid, after commission, net (§8.8.7). |
| 54 | Phone "Kararlar" with answer buttons, "Geri al" and "Başka tutar yaz" | answers are final (H10); cards are answered in the Decision Center | Each money card is a link to its Decision Center card; connection requests are left out (not money decisions). Built in phase 1b. |
| 55 | Phone profit card drawn inverted (dark) | tokens in both themes | The profit tone box (status tokens); the inverted card made the pills unreadable in dark mode. |
| 56 | Phone "Getiri" block | phase 2 | Hidden; a compact "Dikkat isteyenler" list takes its place so late or failing sources show on the phone. |
| 57 | Suffixes on variables ("Ekim'in", "Ekim'de", "%26'sı", "2'sinde", "%79'u") | §3.3 | Suffix-free wording: "Ekim ayının aynı gününe göre", "Ekim ayında aynı gün 9.580 $ idi", "ay başındakilere oranı %26", "3 şirket · Finans kurulu: 2", "Bütçenin %79 kadarı". |
| 58 | Company-specific labels ("VPN sunucuları", "Adapty, …", "Apple'ın aldığı", "Bu ay ilk kez ödeyenler") | the module serves every company | Generic labels: "Sunucular ve altyapı", "Yazılım araçları, geliştirici hesapları ve abonelikler", "Mağaza payı (Apple'ın ya da Google'ın aldığı)", "Ay içinde ilk kez ödeyenler". |
| 59 | Four subscriber tiles; "26–27 Kas eksik" | Phase 0: start + gained − lost ≠ end; missing days come as a count | Five tiles with "Geri dönen ve diğer" and the formula line; "2 gün eksik; son veri günü 25 Kas". |
| 60 | Tüm şirketler card caption "Ekim 9.580 $ · +%17" (October's whole month) | §11.4 #51 | The caption uses the row's same-days comparison ("Ekim ayında aynı gün 9.580 $ idi." with a change pill; round 8, decision 9), the previous month's whole profit only for a month without a day (reachable since round 9: an enabled company whose month has no complete day keeps its card, review #7, §11.1); "Değerler örnektir" and the 30-day verdict note are dropped; "Sahibi olduğun şirketler" (#23). |
| 61 | Bütçe: "Hazırlayan: Pazarlama Yöneticisi", "15 Aralık'a kadar", the Meta rule, "Günlük tavan", "Getiri: …" | no data source; phase 2 | Dropped; the rules panel never prints the warning percent (settings are owner-only). |
| 62 | Kayıtlar "Alan" mixes areas with cost lines, one "Elle girilenler" source, a refund as "Düzeltme · İade", the first row auto-selected | §2.4.3, §6.3.2 | Areas plus the P&L lines that have categories (AI cost through the source "Paperclip (otomatik)"); two manual sources by direction; a refund is a red negative Gelir; nothing is selected until a row is picked. |
| 63 | "Düzeltme kayıtları kaynaktan kesin gelir; tahmini düzeltme olmaz." and "Ay sonunda fatura toplamıyla karşılaştırılır" | H7; month close is phase 3 | Dropped. |
| 64 | Gider gir: five line chips, USD/EUR/TRY only, no state for a missing rate, "Giren: Mithat" | every manual category; any ISO currency; §3.5 | Every manual category of the direction; "Başka" for any code; an inline form for the day's rate and Save disabled without any rate; "Giren: sen". |
| 65 | Ayarlar: "Bütçenin %80'i harcanınca uyar", sample monthly amounts, "Başlamadı" as an area status | §3.3; §11.1 lists no summary read for Ayarlar | "Bütçe dolmaya yaklaşınca uyar" with an editable "Uyarı eşiği"; no amounts; area statuses Taslak, Etkin, Arşivlendi only. |
| 66 | Kurulum: "Kurulumu geri al" and "Geri al" on each step | no undo (#2) | "Finans'ı kapat" (`POST /disable` after a confirmation; no data deleted); no step undo. |
| 67 | Getiri and the room tab with "Durdur" / "Devam et" buttons; "Durdur dedin" vs "{karar veren} durdurdu" (#31) | cards are answered in the Decision Center (H10) | Built in phase 2: no answer buttons on Getiri, the room tab or the campaign tab; an open stop card links to its Decision Center card, where deciders and owners answer; the answered line reads "Durduruldu (karar)" / "Devam (karar)" without a name, because the row carries no answerer. |
| 68 | "Öneri" column with hand-written advice ("Büyüt", "Kapatıp dene", "30 Kas'ta biter", "2 gün kaldı") | no data source in the API | Worded only from the verdict and the stop card (Getiri and the room tab, §11.1). |
| 69 | Campaign mapping with an area picker | one live area per channel and product (decision 5); the server maps a campaign only to its own pair | No picker: the "Dikkat" switch, a read-only area line and the unmapped list pointing to Ayarlar (owners); `attributionKey` and the Paperclip link stay API-only. |
| 70 | Campaign "Para" tab with a right column (Hüküm, Nasıl ölçülüyor, Sonra ne olacak, Para kararları) | the item page already has a side rail | Drawn as two-column rows inside the tab. |
| 71 | "Gelir: ürün ve ülke" with "En çok gelen ülkeler" | revenue rows have no country (§13.3 item 13) | "Gelir: ürünlere göre", no country column. |
| 72 | "En az bir kampanya işaretle" in Bütçe isteği once verdicts exist (#6) | the server keeps `campaignIds` optional | Decision 7 of round 11: optional on the server; the dialog suggests ticking the campaigns that receive the increase. |
| 73 | An expected-effect preview in Bütçe isteği | it needs each campaign's matured spend, which `GET /returns` does not carry | No preview; the server computes the expected effect when the card opens (§4.10). |
| 74 | Room tab budget bars with the draft's colours and a forecast marker; "Günlük tavana takılıyor", "bütçenin %X'i", job titles, named deciders, "Geri al", the phase-3 "60 günden sonrası" link, a per-row "hedef {target}" | §4.3 item 10; no data source; H10; phase 3 | Bütçe's bar rule with the elapsed-month tick and the "Aşacak · {gün}" pill; the rest dropped (a row does not carry its area's own target, so rows state the measured ratio only). Phase 3 keeps the room's "60 günden sonrası" link dropped: the current FinansPazarlama draft has no such element; the link lives in Getiri's verdict panel. |
| 75 | Stop card's "60 günde her 1 $" for every company | `verdict_days` may be 30 or 45 (§11 item 3 keeps 60 as default) | The card and its block name `verdict_days` ("{n} günde her 1 $"); the default stays 60. |
| 76 | Ay kapanışı: "Kasım'ı kapat", "Geri aç", "4 kontrolden 2'si tamam", "Abone: 3.180 → 3.412", "5 alandan 1'i bütçesini aştı" | §3.3 (no suffix on a variable) | "Ayı kapat", "Yeniden aç", "2/4 kontrol tamam" (#47), "Abone: ay başında 3.180, ay sonunda 3.412.", "5 alandan 1 tanesi bütçesini aştı" (built in round 14). |
| 77 | Ay kapanışı: "Farkın nedeni: mağaza raporundaki kur ve vergi düzeltmeleri." and the "Aşama 3 · taslak" pill | no data says why a line differs; draft-only | A general note on what a difference means; the pill is dropped. |
| 78 | Ay kapanışı: a missing source day "Yeniden gönder"; an invoice "Gider gir" link to another page; nothing for in-app income that is not final | `POST /sources/:id/resend` (phase 1a); one dialog | "Eksik günleri iste" (the draft's own text) from the month's first missing day within the re-read range; "Gider gir" opens the entry dialog on the page, filled from the reminder; "Kayıtlarda kesinleştir" or "Gelir gir" for in-app income. |
| 79 | Corrections after the close inside the green "kapandı" box | that box is a live status region | A separate section "Kapanıştan sonra gelen düzeltmeler" under it (at most 92 days after the month; older ones through Kayıtlar). |
| 80 | Nakit: no balance entry and no payout-day setting; "yaklaşık bir ay sonra öder" | the view needs a typed balance and the settings' payout days | "Bakiyeyi güncelle" in the balance tile (the form comes first while no balance exists); the payout days are stated in "Para ne zaman yatar"'s footer with their editor there, not on Ayarlar. |
| 81 | Nakit: the header period picker; "Bugünkü bakiye" for any balance | proposals are for coming months; the balance has a day | A month switch of this month and the two after it; "Bugünkü bakiye" only for a balance typed today, else "Bakiye · {gün} · elle girildi" or "Ay başı bakiyesi · {gün} itibarıyla, tahmini". |
| 82 | Nakit: "Aralık'ta girecek/çıkacak", "Ekim'in geliri 4 Aralık'ta yatar", "(Apple)", "Haftalık, karttan", "Ay içinde", "Reklam harcaması", "(Apple ödemesinden bir gün önce)" | §3.3; §11.4 #58; the schedule codes of §6.5 | "Aralık ayında girecek/çıkacak", "Ekim ayının abonelik geliri 4 Aralık tarihinde yatar", "(mağaza)", the schedule's words ("Ay içinde, her güne yayılır", "Ayın 1'i ve 15'i", "Ay sonu", "Ayın 1'i"), "Pazarlama bütçesi" (the scenario's whole plan), "(sonraki giriş {gün} tarihinde)"; the effect note's title follows the direction and hides when the proposal changes nothing; the "Aşama 3 · taslak" pill is dropped. |
| 83 | 60 günden sonrası: "12 ay" column from the 365-day point; per-sample pill texts ("Sınırda" without "bekleniyor"); "yenileme oranı geçmişten alınır (örnekte %38)"; "Bu sayfadaki 12 ay rakamları tahmindir." | `expected12` is always the forecast (§6.5); no annual-renewal model (§13.3 item 27) | The column shows `expected12.ratio`; one pill rule ("{verdict} olması bekleniyor" when it differs from the 60-day verdict); the side panel states the product fallback instead of a renewal rate; "Bu sayfadaki 12 ay rakamları ve ölçülmemiş her rakam tahmindir." |
| 84 | Getiri's top tile "Kasım reklam harcaması 0 $ · 0 reklam kampanyası" next to "Reklama 2.520 $ harcandı" | one month, one ad spend | Decision 8 of round 15: the tile names campaign-linked ad spend as such and shows the ad spend without a campaign with a note (§11.1). |

---

## 12. Activity, OpenAPI, redaction, docs and tests

### 12.1 Activity actions

Every row uses `logActivity` (`server/src/services/activity-log.ts`); details never carry amounts, campaign or vendor
names, key material or bodies (H11), because company activity is readable by agents with company read access.

| Action | Actor | Entity type / id | Details |
|---|---|---|---|
| `business_finance.enabled`, `.disabled` | user | `business_finance_settings` / company id | `{}` |
| `business_finance.settings_updated` | user | same | `{ changed }` |
| `business_finance.area_created`, `.area_updated`, `.area_archived`, `.area_deleted`, `.areas_template_applied` | user | `business_area` / area id (company id for the template) | `{ areaId, key, channel, projectId }`, `{ areaId, changed }`, `{ areaId }`, `{ areaId, key }`, `{ created }` (phase 1b: the template row only when something was created; a `PATCH` or archive that changes nothing writes no row; round 9: `.area_created`, `.area_updated` and `.areas_template_applied` add `attachedEntries`, a count, when earlier ad spend joined the area, decision B) |
| `business_finance.source_created`, `.source_updated` | user | `business_data_source` / source id | `{ sourceId, service, projectId }`, `{ sourceId, changed }` |
| `business_finance.source_key_saved`, `.source_tested`, `.source_activated`, `.source_pull_requested`, `.source_disconnected`, `.resend_requested` | user (the owner; `local-board` for the implicit local board); since round 5 `.resend_requested` also comes from the system: `business-finance-pull` when a claim opens or moves back the re-read for an outage gap (§8.4), `business-finance-device` when a device batch skipped owed days (D1, §6.6.8) | `business_data_source` / source id | `{ sourceId, mode: "created" \| "rotated" \| "selected", secretVersion }` (never the secret id or name), `{ sourceId, ok, code }` (`code` null on a pass; every "Dene" attempt), `{ sourceId, backfillFrom }`, `{ sourceId }`, `{ sourceId, secretArchived, keysRevoked, setupCancelled }` (server pull: `keysRevoked` 0, `setupCancelled` false; device: `secretArchived` false), `{ sourceId, from, requestedAt }` (the asked day, which the source card reads back for the re-read progress, §8.4; since round 13 `requestedAt`, the request's instant on the application clock, which the returns re-reads read, decision D, §8.8.2); a system row is `{ sourceId, from, to }` (round 6: `to` is the owed range's last day, which the card's coverage and backfill progress read, §7.2) |
| `business_finance.source_pulled` | system `business-finance-pull` | `business_data_source` | `{ sourceId, batchKey, window, counts }` |
| `business_finance.source_error` | system `business-finance-pull` (a refused device batch: `business-finance-device`) | `business_data_source` | `{ sourceId, code }` (once per transition into `error`) |
| `business_finance.device_setup_started`, `.device_setup_superseded`, `.device_setup_cancelled`, `.device_provider_confirmed`, `.device_recheck_requested` | user | `business_device_setup` / setup id | ids (`.device_recheck_requested` `{ setupId, sourceId, issueId }`, with `requestedSetupId` when the task went to another setup than the path's, round 5) |
| `business_finance.device_keys_reported`, `.device_report_rejected`, `.device_setup_failed` | agent (the run; since round 5 always the agent: only a run token of this company writes a rejection row, with no run id, at most one per agent and setup per hour, §7.4.3) | `business_device_setup` | fingerprints, `code`, `reason` (fixed token), `failureCode` |
| `business_finance.device_checked`, `.device_key_activated`, `.device_key_suspended`, `.device_key_rotated`, `.device_ingested`, `.device_request_rejected` | system `business-finance-device` | `business_data_source` | `{ sourceId, setupId?, keyFingerprint, passed?, code?, keyState?, roles?, accountCount?, campaignsSeen?, batchKey?, window?, counts? }`; a rotation `{ sourceId, setupId, oldFingerprint, newFingerprint }`. `.device_key_suspended` (2026-11-29): a failed re-check put an active key back to `pending` (`scope_too_broad`, `account_count`, §9.5). `.device_request_rejected` is written at most once per key and hour for a known key's refusal, never for `device_key_pending` (an expected daily refusal, §9.4). |
| `business_finance.entry_created`, `.entry_voided`, `.entries_exported`, `.fx_rates_set` | user | `business_ledger_entry` / entry id (company id for export and rates) | `{ entryId, direction, category, day, recurring }`, `{ entryId, replacementId }`, `{ month, rowCount, truncated, filters }`, `{ count, currencies, from, to, recomputedEntries }` (phase 1b: the changed rates only; no row when nothing changed) |
| `business_finance.budget_set`, `.budget_draft_saved`, `.budgets_copied`, `.budget_requested` | user or agent (an agent's draft or copy has the agent as actor) | `business_budget` / budget id (company id for the copy) | `{ budgetId, areaId, month, previousBudgetId }` (a campaign budget, round 12: `{ budgetId, roadmapItemId, previousBudgetId }`), `{ budgetId, areaId, roadmapItemId, month, byAgent }`, `{ fromMonth, toMonth, created }` (no row when nothing was copied), `{ budgetId, linkId, areaId, roadmapItemId, month, campaignCount }` (a campaign request: `areaId` and `month` null, `campaignCount` 0) |
| `business_finance.budget_approved`, `.budget_rejected`, `.budget_changes_requested`, `.budget_request_closed`, `.overrun_approved`, `.overrun_declined`, `.stop_decided`, `.connection_request_approved`, `.connection_request_declined` | the answering person (hook) or system `business-finance-decisions` (settle on read) | `business_decision_link` / link id | `{ linkId, budgetId?, areaId?, month?, campaignId?, outcome, decision? }`; phase 1b adds `applied` (requests and overruns), `supersededDraftIds` (a request back to draft) and `sourceId` (an approved connection). An overrun or connection card that ends without approval (rejected, changes requested, expired, cancelled) logs `.overrun_declined` / `.connection_request_declined` with its `outcome`; stop cards (phase 2) log `.stop_decided` with `decision` `stop`, `keep` or null. Round 9 (decision A): `.budget_request_closed` is also written by the system actor on entity type `business_budget` / budget id for a stale request, `{ budgetId, areaId, month, outcome: "cancelled", stale: true, supersededDraftIds? }`, with no `linkId` (§10.6). Round 12: a campaign request's settle rows and its stale-reset row add `roadmapItemId`. |
| `business_finance.overrun_card_opened`, `.stop_card_opened`, `.connection_requested` | user or agent | `business_decision_link` | ids (`.stop_card_opened`: `{ linkId, campaignId }`, phase 2; `.connection_requested`: `{ linkId, service, projectId }`, `projectId` null for a person's request without a product, 2026-11-30) |
| `business_finance.campaign_mapped`, `.campaign_money_settings_updated` | user | `business_campaign` / campaign id; `roadmap_item` / roadmap item id | `{ campaignId, changed, movedEntries?, relinkedRows? }` (field names; `movedEntries` a count of moved spend rows, `relinkedRows` of re-linked Adapty rows, round 11; a row move alone logs `changed: []` with the count), `{ roadmapItemId, screenCount, changed }` (no row when nothing changed; no label, ratio or Adapty id) (phase 2, round 10) |
| `business_finance.month_closed`, `.month_reopened`, `.reminder_dismissed`, `.cash_balance_set` | user | `business_month_close` / month row id; the balance: `business_finance_settings` / company id (as built, like `settings_updated`, because the balance lives on the settings row) | `{ month, adjustments }` (a count), `{ month, foldedAdjustments? }` (a count, only when the reopen folded adjustments back), `{ month, category }` (as built: the recurring key holds the vendor's slug, and H11 forbids names), `{ day }` (never the amount; no row when the balance and its day did not change) |

The card helpers also write the upstream rows `issue.created`, `issue.thread_interaction_created`, `decision.routed`
and `decision.answered`, as for any routed card. The vault writes `secret_access_events` for every key read. As built in
phase 1b: a host task's `issue.created` details are `{ title, identifier, status, assigneeAgentId: null, source:
"business_finance_card", linkId, kind }`, the card's activity rows carry ids, outcomes and booleans only, and a test
scans every `business_finance.*` row of the company for amounts, names and notes. A row written for an agent carries the
run id (`activity_log.run_id` references `heartbeat_runs`), so a stale run id would make the write fail (§13.4).

Phase 2 (round 10): `.stop_decided` carries `{ linkId, outcome, campaignId, decision }` (`decision` `stop`, `keep` or
null, §10.6); a stop card's host task title, which lands in `issue.created`, names the product and the channel, never
the campaign (§10.4; a test checks it); a cohort batch's `business_finance.source_pulled` row adds `cohortWindow` (days
only, §6.6.8). The phase-2 reads (`GET /returns`, `GET /returns/campaigns/:id`, `GET /campaigns`,
`GET /roadmap-items/:id/money`) write no activity row beyond the endings settle-on-read writes.

Round 13 (decision B of the phase-2 review): finance also writes upstream's `issue_access_grant.created` (entity type
`issue_access_grant` / grant id, `{ issueId, subjectType: "user", subjectId, source: "explicit" }`) for a private
card's audience: by the card's opener (person or agent, with the run) when the card opens, and by the system actor
`business-finance-decisions` when settle-on-read restores a missing grant (§10.1, §10.6). The row names a user id and
the task, never an amount or a name.

Phase 3 (round 14): `.fx_rates_set` adds `adjustedEntries` (a count) when a rate booked closed-month adjustments (§3.5);
`.source_pulled` and `.device_ingested` counts carry a non-zero `adjusted` when a batch booked prior-period adjustments
(§6.6.6); the pull's long-term batches write the usual `.source_pulled` rows (days and counts only). `GET /cash`,
`GET /month-closes/:month` and `GET /returns/long-term` write no activity row (`GET /cash` writes only the endings its
settle writes). Round 15 (decision 2): `business_finance.long_term_read_failed` (system `business-finance-pull`,
`business_data_source` / source id, `{ sourceId, code, failedAt }`: a source error code and the application clock's
time, no amount or name) is written when a source's long-term reads move into the failed state or their code changes
(§8.8.2); `GET /returns/long-term` reads it back for `reads`.

AppsFlyer (2026-11-30, §8.9): an AppsFlyer batch's `business_finance.source_pulled` row adds `counts.attribution`
(`inserted`, `updated`, `unchanged`, `zeroed`; counts only, never a campaign, a media source or a cost). Creating an
AppsFlyer source writes the usual `.source_created` `{ sourceId, service, projectId }` (no app id), and its "Dene" the
usual `.source_tested` `{ sourceId, ok, code }`; `GET /attribution` writes no activity row.

AdMob and DigitalOcean (2026-12-01, §8.10, §8.11) add no action. `.source_created` keeps `{ sourceId, service,
projectId }` (no app id, project name or recurring key; `projectId` null for a DigitalOcean source without a product);
`.source_updated`'s `changed` may hold `projectNames` and `replacesRecurringKey` (field names only); the Google callback
saves the key through `connectBusinessSource`, so a `connected` outcome writes the usual `.source_key_saved` `{ sourceId,
mode, secretVersion }` with the owner as actor, while `GET …/oauth/google`, `POST …/oauth/google/start` and every other
outcome of the callback write none; a 409 `source_covers_entry` or `manual_overlap` writes nothing; "Dene" writes the
usual `.source_tested` and each pull the usual `.source_pulled` (counts only).

### 12.2 OpenAPI registration

- Every route is registered with `registerForkRoute` (`registerForkRouteOptionalBody` when the JSON body may be left
  out) in `server/src/routes/openapi.ts`, tag `business-finance`, with a description that names who may call, what is
  left out for privacy, and the activity action. Errors use `codedError` with the codes of §6.1 (`forkNotFound` for
  malformed or unknown ids). Every success response documents `Cache-Control: no-store` (`businessFinanceBody`); a 429
  or 503 documents it with `Retry-After`. Other refusals carry the header too (§6.1) without listing it.
- **Board-only** (`BOARD_ONLY_OPERATIONS`, a `// Fork (finance):` block): every owner-only route of §5.2 and, from
  phase 1b, `GET /api/me/business-finance/summary`; phase 2's one owner-only route,
  `PUT /budgets/campaigns/{roadmapItemId}` (round 12), joins them; since 2026-12-01 so do AdMob's three Google sign-in
  operations, `GET /sources/{sourceId}/oauth/google`, `POST /sources/{sourceId}/oauth/google/start` and
  `GET /api/business-finance/oauth/google/callback` (the owner's browser coming back from Google with its session; no
  agent path, §8.10.2).
- **Board or agent** (left `authenticated`): `GET /access` and `POST /device-setups/{setupId}/report` (only the setup
  agent's bound run passes it; everyone else gets 403 `setup_agent_required`); from phase 1b on, `GET /areas`,
  `GET /budgets`, `PUT /budget-drafts`, `POST /budgets/copy-month`, `POST /budget-requests` (agents get 403 at run time;
  listed so the contract is discoverable), `POST /budget-overruns`, `POST /connection-requests`, `GET /returns`,
  `GET /returns/campaigns/{campaignId}`, `POST /campaign-stops`, `GET /roadmap-items/{roadmapItemId}/money`,
  `GET /returns/long-term`, `GET /attribution` (AppsFlyer, 2026-11-30, §8.9.7), `GET /decision-links/{interactionId}`; and, like `POST /budget-requests`, `GET /campaigns`,
  `PATCH /campaigns/{campaignId}` and `PUT /roadmap-items/{roadmapItemId}/money-settings`, which agents get 403 on at run
  time (round 11).
- **Device** routes go into `PUBLIC_OPERATIONS` with the comment "the device signature is the credential" (the
  password-reset precedent) and carry a new security scheme `BusinessFinanceDeviceSignature` (`type: "apiKey"`,
  `in: "header"`, `name: "X-Paperclip-Signature"`, description naming all four headers and the canonical string),
  applied through a special case in `resolveOperationAuthLevel` like `isVoiceSessionOperation`.
- `GET /entries` (phase 1b) documents `text/csv` (`content: { "text/csv": { schema: z.string() } }`) next to JSON.

As built (phase 1a, rounds 1 and 3, 2026-11-28). Two blocks at the end of `openapi.ts`: round 1's
`// ─── Fork (finance): business finance (routes/business-finance.ts; …)` for §6.2.1–§6.2.4, and round 3's
`// ─── Fork (finance): key entry, device setup and the signed device routes` for §6.2.5–§6.2.7. 26 operations:

| Group | Operations (under `/api/companies/{companyId}/business-finance`) | `security` / `x-paperclip-authorization` |
|---|---|---|
| Owner (13 + 7 of round 1) | `GET`/`PUT /settings`, `POST /enable`, `POST /disable`, `GET`/`POST /sources`, `PATCH /sources/{sourceId}`; `GET /sources/{sourceId}/secret-options`, `POST /sources/{sourceId}/{connect,test,activate,pull-now,disconnect,resend}`, `GET /sources/{sourceId}/{device-candidates,setup}`, `POST /sources/{sourceId}/device-setup` (201), `POST /device-setups/{setupId}/{provider-done,recheck,cancel}` | `BoardSessionAuth`, `BoardApiKeyAuth` / `{ actor: "board" }`; 403 codes `business_finance_owner_required`, `business_finance_agent_forbidden`; 404 `not_found` |
| Board or agent (2) | `GET /access`, `POST /device-setups/{setupId}/report` | the two board schemes and `AgentBearerAuth` / `{ actor: "board_or_agent" }` |
| Device (4) | `POST /device/check`, `POST /device/ingest`, `POST /device/rotate`, `GET /device/status` | `BusinessFinanceDeviceSignature` / `{ actor: "device_key" }` |

Refusal codes documented for the round-3 routes (round 1's are in §6.2.1–§6.2.4):

| Operation | Codes (besides the zod 400, a plain 401 and, on owner routes, the owner 403 and the 404) |
|---|---|
| `GET /sources/{sourceId}/secret-options` | 409 `source_wrong_mode` |
| `POST /sources/{sourceId}/connect` | 409 `source_wrong_mode`, `business_finance_secret_shared`; 422 `secret_not_selectable`; 404 also for an unknown or other company's secret |
| `POST /sources/{sourceId}/test` (body optional) | 409 `source_wrong_mode`, `secret_missing`; 429 without a code, `Retry-After` |
| `POST /sources/{sourceId}/activate` | 409 `source_wrong_mode`, `source_not_tested`, `secret_missing` (round 5; `details.reason` `missing` or `inactive`), `business_finance_secret_shared`, `binding_missing` (round 6) |
| `POST /sources/{sourceId}/pull-now` (body optional) | 409 `source_wrong_mode`, `source_not_connected`, `source_pull_running` |
| `POST /sources/{sourceId}/disconnect` (body optional) | 409 `source_wrong_mode` |
| `POST /sources/{sourceId}/resend` | 400 without a code (`details: { field, min, max }`); 409 `source_wrong_mode`, `source_not_connected` |
| `GET /sources/{sourceId}/device-candidates`, `GET /sources/{sourceId}/setup` | 409 `source_wrong_mode` |
| `POST /sources/{sourceId}/device-setup` | 409 `device_setup_open`, `source_wrong_mode`; 422 `agent_not_pinned`, `agent_inactive`, `environment_not_allowed`, `apple_device_in_use`, `link_not_in_company`; 404 also for an unknown agent |
| `POST /device-setups/{setupId}/provider-done` (body optional) | 409 `device_setup_wrong_state` |
| `POST /device-setups/{setupId}/recheck` (body optional) | 409 `device_setup_wrong_state`, `device_recheck_open` |
| `POST /device-setups/{setupId}/cancel` (body optional) | 409 `device_setup_closed`, `device_setup_wrong_state` (round 6: an activated setup) |
| `POST /device-setups/{setupId}/report` | 403 `setup_agent_required` (round 5: one fixed answer, also for a missing or another company's setup; 404 only for a malformed id); 409 `device_setup_closed`, `device_keys_already_reported`, `device_provider_key_in_use` (round 4), `device_key_in_use`; 422 `device_report_invalid` (body: the `keys` / `failure` union) |
| every device route | 401 `device_signature_missing`, `device_key_unknown`, `device_key_revoked`, `device_timestamp_skew`, `device_signature_invalid`, `device_nonce_reused`; 403 `device_sole_credential`, `device_key_wrong_company`; 429 without a code, `Retry-After`; 503 `instance_preparing_to_sleep` (idle drain) |
| `POST /device/check` | 409 `device_setup_closed`, `source_not_accepting` (round 5: no `business_finance_disabled`, the check works while the module is off); 400, 413 `device_body_too_large`, 415 |
| `POST /device/ingest` | 403 also `device_key_pending`, `source_scope`; 409 `source_not_accepting`, `business_finance_disabled`, `currency_changed`, `timezone_changed`; 422 `ingest_rows_invalid` (also `too_many_rows`, round 5), `fx_rate_missing`; 400, 413, 415 |
| `POST /device/rotate` | 403 also `device_key_pending`; 409 `device_key_in_use`, `source_not_accepting` (round 6: no `business_finance_disabled`, the rotation works while the module is off); 422 `device_report_invalid`; 400, 413, 415 |
| `GET /device/status` | 403 also `device_key_pending`; 409 `source_not_accepting` (round 5: no `business_finance_disabled`) |

Decided in the build (round 3, 2026-11-28):

- `resolveOperationAuthLevel` gets the fork level `device_signature`: a `PUBLIC_OPERATIONS` key whose path matches
  `isBusinessFinanceDeviceOperation` returns it before the plain `public` answer, and `applyDocumentFixups` then sets
  `security: [{ BusinessFinanceDeviceSignature: [] }]` and `x-paperclip-authorization: { actor: "device_key" }` (next to
  the voice-session case). The actor is the §5.2 "DK" principal, not `public`: the routes need a credential, only not a
  board or agent one. The scheme's text is built from the shared constants (`BUSINESS_DEVICE_HEADERS`,
  `BUSINESS_DEVICE_SIGNATURE_VERSION`, `BUSINESS_DEVICE_MAX_SKEW_SECONDS`), so it cannot drift from the verifier.
- Each device route documents the statuses it can answer rather than one list for all four: `check` has no 422 (its
  codes come back in a 200 `{ activated: false, code }`), and `GET /device/status` has no body, so no 400, 413 or 415.
  503 is documented because the kit retries it (§9.11).
- The setup start and re-check descriptions name the one command of their fixed task from `BUSINESS_DEVICE_KIT_COMMAND`.
- Round 4 (2026-11-29, the kit decisions of 2026-11-28): the report documents 409 `device_provider_key_in_use`, the
  re-check accepts a connected setup, and `POST /device/check` documents `keyState` on a pass and on a fail (§9.5).
- Round 5 (2026-11-29, the phase-1a review): `POST /device/check` and `GET /device/status` no longer list
  `business_finance_disabled` and say they work while the module is off (only ingest and rotate list it); the report's
  403 names its one fixed answer and its 404 only a malformed id; the re-check describes the setup the server picks;
  the setup start says the task text carries no key, provider id or name; `GET /sources/{sourceId}/setup` names the
  displayed setup and `recheckTask`; `activate` lists 409 `secret_missing` with its `reason` schema and needs "an active
  designated key and a passing test of its current vault version"; `GET /sources` mentions the stopped status, the last
  check and the tested-version flag; `POST /sources` and `PATCH` describe the name cleaning and its 400; the ingest 422
  names the row cap. `openapi-routes.test.ts` pins the device 409 lists, the check text, the report's 403 text and the
  activate 409 codes.
- Round 6 (2026-11-29, the decisions on round 5's open items): `POST /device/rotate` no longer lists
  `business_finance_disabled` and says it works while the module is off (only ingest lists it now); cancel lists 409
  `device_setup_wrong_state` and says an activated setup is stopped by disconnecting; activate lists 409
  `business_finance_secret_shared` and `binding_missing` and says the key's bindings are read without its value;
  `POST /sources` lists 422 `source_name_invalid` (with its `field` schema) next to `service_not_available` and
  `link_not_in_company`, and `PATCH` gains a 422 with it; the ingest 422 names the lists `rows` and `campaigns` and the
  5,000-campaign cap; provider-done and cancel name their activity details `{ setupId, sourceId }`.
  `openapi-routes.test.ts` pins the new 409 and 422 lists, the rotate text and the activity details named in the
  provider-done and cancel texts.
- No operation's summary or description may contain the word "nothing": the native runner's API search test
  (`server/src/services/native-runtime/runner-api.test.ts`, "ranks natural language…") expects the query
  `nothing-zzzzzzzzzz` to match no operation, and the search splits the query into words. Finance descriptions say
  "Read-only" instead of "writes nothing" (round 3, round 1's `GET /access` text included). Round 4 (2026-11-29)
  reworded the seven fork department and agent-integration descriptions that still matched (all from fork commit
  `0c51aafc07`; upstream's `openapi.ts` has none): `PUT /api/departments/{id}/categories` and the three
  `PUT /api/departments/{id}/{members,agents,projects}` ("written only when something changed"),
  `POST /api/departments/{id}/archive` and `PATCH /api/departments/{id}` ("an empty room"), the members text ("a viewer
  cannot answer decisions") and `GET /api/agents/{agentId}/integrations/brief` ("its runs get no brief"). The test
  passes again (2,271 of 2,271).
- `server/src/__tests__/openapi-routes.test.ts`: `apiPrefixes` has `"business-finance.ts"`,
  `"business-finance-key-entry.ts"`, `"business-finance-device-setup.ts"` and `"business-finance-device.ts"`, all
  `"/api"` (the device router declares its paths without `/api` and is mounted with `app.use("/api", …)`; an empty
  prefix is treated as unknown by the test). The device router builds its four paths from a `DEVICE_PATH` constant, so
  the test maps `${DEVICE_PATH}` in `routePathConstantSubstitutions` to the value read from that file
  (`routeFileConstant`) and "covers the mounted server routes exactly" sees them. The "fork business-finance OpenAPI
  contract" block asserts per group the security, `x-paperclip-authorization`, tags, the owner 403 and 404 codes,
  every route's refusal codes, the optional bodies, `no-store` on successes, `Retry-After` on 429s, the scheme's text
  and that no board or agent scheme appears on a device route.
- The mounts these operations describe (`server/src/app.ts`: the device router with `app.use("/api", …)` right after
  `voiceWebhookRoutes` and before `actorMiddleware`; the key-entry and device-setup routers right after
  `businessFinanceRoutes`) are checked end to end in `server/src/__tests__/business-finance-app-wiring.test.ts`.

As built (phase 1b, round 8 integration, 2026-11-29; round 9 notes at the end). A third block at the end of
`openapi.ts`, `// ─── Fork (finance): phase 1b — areas, ledger and rates, budgets, decision cards and summaries`,
registers 22 operations:

| Group | Operations (under `/api/companies/{companyId}/business-finance` unless absolute) | `x-paperclip-authorization` |
|---|---|---|
| Board-only (14, in `BOARD_ONLY_OPERATIONS`) | `POST /areas` (201), `POST /areas/apply-template`, `PATCH /areas/{areaId}`, `POST /areas/{areaId}/archive` (optional body), `DELETE /areas/{areaId}` (204 with `no-store`), `GET /entries`, `GET /entries/{entryId}`, `POST /entries` (201), `POST /entries/{entryId}/void`, `GET`/`PUT /fx-rates`, `PUT /budgets/areas/{areaId}/months/{month}`, `GET /summary`, `GET /api/me/business-finance/summary` | `{ actor: "board" }` |
| Board or agent (8, left `authenticated`) | `GET /areas`, `GET /budgets`, `PUT /budget-drafts`, `POST /budgets/copy-month`, `POST /budget-requests` (201; agents get 403 at run time), `POST /budget-overruns` (201), `POST /connection-requests` (201), `GET /decision-links/{interactionId}` | `{ actor: "board_or_agent" }` |

Each operation documents the refusal codes of §6.3 with `codedError` (404s with `forkNotFound`), and every code on a
finance route is one of `BUSINESS_FINANCE_ERROR_CODES` under its own status, except `binding_missing` (409) and
upstream's run codes `agent_run_cancelled` and `case_handoff_run_yielded` (403). `GET /entries` documents
`application/json` and `text/csv` with `Content-Disposition` and `X-Paperclip-Truncated`. The texts of `GET /access`,
`GET /budgets`, `GET /summary`, `GET /decision-links` and the direct approval say that ended cards are settled first.
`openapi-routes.test.ts` has the five phase-1b route files in `apiPrefixes` and four tests: the security and actor of
the owner, open and `/me` routes; the refusal codes, bodies and the CSV contract; the code-table rule above; and that
every documented finance path is private and secret-sensitive under the log policy (§12.3).

Round 9 (the phase-1b review, 2026-11-29): the shared settle text of `GET /budgets`, `GET /summary` and
`GET /decision-links` (`businessFinanceSettlesCards`) names the 2-minute wait for a fresh "no" and the stale-request
reset (§10.6); `POST /budget-requests` describes the `fromDraftId` rule for `expected` (review #6); `GET /entries`
takes `fxEstimatedOnly` from the shared query schema (review #16). Not yet in the texts (an `openapi.ts` edit): the
archive description still says a `requested` budget blocks it, the area writes do not name `attachedEntries`, the read
and card routes do not say that a low-trust run reads as role `none`, and the issue routes' finance codes are not
listed (§6.1, §13.4). **Round 11 fixed the first two** (the archive text no longer names a stale `requested` budget;
`POST`/`PATCH /areas` and the template name `attachedEntries`), and also documents 422 `area_product_required` on
`POST` and `PATCH /areas`, `history`, `finalOn` and `historySummary` on `GET /budgets`, and the stop variant on
`GET /decision-links`. Still open: the low-trust note on the phase-1b read and card routes (the phase-2 reader texts
say it) and the issue routes' finance codes, now also the 403 on `POST /api/issues/{id}/tree-holds`.

As built (phase 2, round 11 integration, 2026-11-29; rounds 12 and 13 at the end). A fourth block at the end of
`openapi.ts`, `// ─── Fork (finance): phase 2 — returns, campaign mapping, stop cards and campaign money`, registers 7
operations, all left `authenticated` (`{ actor: "board_or_agent" }`, none in `BOARD_ONLY_OPERATIONS`, with a comment
there saying why):

| Group | Operations (under `/api/companies/{companyId}/business-finance`) | Refusal codes |
|---|---|---|
| Readers (owners, marketing deciders, authorized agents) | `GET /returns`, `GET /returns/campaigns/{campaignId}`, `GET /roadmap-items/{roadmapItemId}/money` | 400 `invalid_query`; 403 `business_finance_forbidden`; 404; 409 `business_finance_disabled` |
| Marketing writers (owners and marketing deciders; agents 403 at run time) | `GET /campaigns`, `PATCH /campaigns/{campaignId}`, `PUT /roadmap-items/{roadmapItemId}/money-settings` (body may be left out) | 403 `business_finance_agent_forbidden`, `business_finance_forbidden` (and `business_finance_owner_required` for `attributionKey`); 409 `business_finance_disabled`; `PATCH`: 409 `area_archived`, 422 `link_not_in_company` `{ field }`, `area_channel_mismatch` `{ field, reason, channel, areaChannel }`, `campaign_not_in_area` `{ field, reason }`; money settings: uncoded 400s with their `reason`, 422 `link_not_in_company` `{ field, index, reason }`, `source_name_invalid` `{ field, index }` |
| Stop card | `POST /campaign-stops` (201) | 401 `agent_run_required`; 403 `business_finance_forbidden` and upstream's run codes `agent_run_cancelled`, `case_handoff_run_yielded`; 409 `business_finance_disabled`, `stop_cards_off`, `stop_card_exists` `{ linkId? }` (a concurrent duplicate carries none), `stop_card_too_soon` `{ linkId, reopenAfter }`, `not_losing` `{ verdict }`; 422 `decision_card_invalid` |

Each text names its callers, what is left out for privacy, the activity action (or "Read-only"), and `no-store` on
success; the OpenAPI converter keeps no array bounds, so the cap of 10 screens appears only in the description. The
round also fixed the phase-1b texts listed above, and `PATCH /campaigns` describes the re-link and `relinkedRows`. Not
in the texts yet: `GET /campaigns`'s fallback for a mapping to an archived area, the stop block's optional
`last30SpendCents` and the `lossSpendCents` rule (§13.4). `openapi-routes.test.ts` has the four phase-2 route files in `apiPrefixes` and four new tests:
every code of `BUSINESS_FINANCE_ERROR_CODES` is documented under its own status (round 11 exempted the five codes of
the phase-3 routes, `month_not_ready`, `previous_month_open`, `next_month_closed`, `cash_balance_missing` and
`month_not_past`; since round 15 the exempt list is empty, so an undocumented new code fails); per group the security, the actor, the 2xx code,
`no-store`, the codes and the caller and activity wording; the phase-2 queries, strict bodies, refusal details and
privacy notes; and the phase-1b text fixes. The log-policy test pins the phase-2 paths (§12.3).

Round 12 (the gap fill): `PUT /budgets/campaigns/{roadmapItemId}` is registered next to the area approval in the
phase-1b block (now 23 operations) and listed in `BOARD_ONLY_OPERATIONS` (400, 403 owner, 404, 409
`budget_request_open`; its body schema and activity text). `POST /budget-requests` describes campaign budgets, its 404
and 409 wording and `evidence.campaign`, and its 422 list no longer has `area_required`. `GET /budgets` (children's
verdicts), `GET /decision-links` (the campaign request block), `GET /summary` (`stop_card`, the mapping link), the
`/me` summary and `PUT /budget-drafts` (a campaign draft's target) say what was built. `openapi-routes.test.ts` adds the
`PUT` to the owner-route checks and a phase-2 integration contract test; `runner-api.test.ts` still passes (no finance
text uses "nothing").

Round 13 (the phase-2 review): `PATCH /campaigns` lists 422 `attribution_key_invalid` (`details: { code, field:
"attributionKey", reason: "pattern" | "test_campaign" }`) and says why; `GET /returns` says that `decision.reopenAfter`
is sent and that a hidden product's sources are named by their service only; `POST /campaign-stops` names the read
grants and `issue_access_grant.created`; the two shared settle texts (`businessFinanceSettlesCards`,
`businessFinancePhase2Settles`) name the grant repair; `POST /sources/{sourceId}/resend` names the returns re-read,
`GET /roadmap-items/{roadmapItemId}/money` the baseline's data days, and `PUT …/money-settings` loses
`campaign_budget_missing` from its 400 list and says what a target without a budget saves. `openapi-routes.test.ts`
asserts the new code, that `campaign_budget_missing` is gone and that the target text is present. Late in the round,
`GET /roadmap-items/{roadmapItemId}/money` came to name `draft` (review #12), and `POST /budget-requests`,
`POST /budget-overruns` and `POST /connection-requests` to say that they settle first, so an open card that refuses
the request is visible to the people who decide it.

As built (phase 3, round 15 integration, 2026-11-29 and 30). A fifth block at the end of `openapi.ts`,
`// ─── Fork (finance): phase 3 — month close, cash view and beyond 60 days`, registers 7 operations:

| Group | Operations (under `/api/companies/{companyId}/business-finance`) | Refusal codes |
|---|---|---|
| Board-only (6, in `BOARD_ONLY_OPERATIONS`; owners, also while the module is off) | `GET /month-closes/{month}`, `POST /month-closes/{month}/close` (body may be left out), `POST /month-closes/{month}/reopen` (body required), `POST /month-closes/{month}/reminders/{recurringKey}/dismiss` (body may be left out), `GET /cash`, `PUT /cash/balance` | 400 `invalid_query` (`details.issues`; on `GET /cash` also `details.field` and `max`), `invalid_body` (`details.issues`), `cash_balance_day_out_of_range` (`{ field, min, max }`); 403 owner; 404 (also a recurring key that is malformed or not one the month expects); 409 `month_closed`, `previous_month_open`, `month_not_ready`, `next_month_closed`, `cash_balance_missing`; 422 `month_not_past`, `fx_rate_missing` |
| Readers (left `authenticated`; owners, marketing deciders, authorized agents) | `GET /returns/long-term` | 400 `invalid_query`; 403 `business_finance_forbidden`; 404; 409 `business_finance_disabled` |

Each text names its callers, the activity action (or "Read-only"), `no-store` on success and the month lock where the
route takes it; `GET /returns/long-term` documents `reads` (each connected, unarchived Adapty source with `readAt` and
`failedAt`) and names the `business_finance.long_term_read_failed { sourceId, code, failedAt }` row (decision 2). The
older routes' texts gain their phase-3 notes: `PUT /fx-rates` (`adjustedEntries`, the month lock), `POST /entries` and
the void (the month lock, `adjustsMonth`), `PATCH /campaigns` (the month lock, decision 3), `PUT /settings` (a partial
`cashSettings` merges, decision 5), `POST /device/ingest` (a closed month's rows never change; a changed, dropped or
new row becomes a prior-period adjustment in the first open month, counted in `ledger.adjusted`, under the month
lock) and `POST /areas`, `POST /areas/apply-template` and `PATCH /areas` (one shared sentence,
`businessFinanceAreaAttachClosedMonths`: a closed month's rows stay as they are, and the attach holds the month lock).
The close's text also says that a store payout report arriving after the close books its difference in the first open
month (decision 4). Upstream's plain 401 and its company-access 403 ("company access, no code") stay documented
without a code, and the JSON parser's 400 for a body that is not JSON is not listed (§6.1). `openapi-routes.test.ts`
has the three phase-3 route files in `apiPrefixes` and two phase-3 tests (the owner routes board-only and beyond 60
days open to its readers; the refusal codes, bodies, queries and activity details, with the phase-3 sentences of the
older texts); the code-table test expects an empty exempt list, and the log-privacy test covers the phase-3 paths
(§12.3).

AdMob and DigitalOcean (2026-12-01, §8.10, §8.11). A block `// ─── Fork (finance) AdMob: Finance's own Google sign-in`
registers the two company operations with `registerForkRoute` (owner only, `no-store`; `GET …/oauth/google` "works
while the module is off", 409 `source_wrong_mode`; `POST …/oauth/google/start` with `businessGoogleOauthStartSchema`,
409 `source_wrong_mode` and `oauth_public_url_missing`) and the callback with `registry.registerPath` (its query
`state`, `code`, `error`, `scope`; a 200 continuation page and the 303 back to the key page, whose description lists
`BUSINESS_GOOGLE_OAUTH_RESULTS` and says that access tokens are never stored and the query is never logged); all three
are in `BOARD_ONLY_OPERATIONS`. The older texts gain their AdMob and DigitalOcean sentences: `POST /sources` (`admob`
with its app id, `digitalocean` with `projectNames`, the optional product and `replacesRecurringKey`; `source_exists`
and `source_app_taken` worded for both), `PATCH /sources/{sourceId}` (the project names and the replaced key),
`connect` (a coded 400 `invalid_body` with `details.field` `expiresAt` or `credentials`; the shared AdMob sign-in),
`test` (both pass shapes, `scope_too_broad`, `project_not_found` with project names only), `activate` (the report
zones, and 409 `manual_overlap` last in its list), `POST /entries` (409 `source_covers_entry`) and `GET /cash` (the
defaults now "34, 21 and 1"). `openapi-routes.test.ts` has `business-finance-oauth.ts` in `apiPrefixes`, asserts the
three operations board-only with their 403 and 409 codes, the start body's two fields and the callback's outcomes, the
`connect` 400 code and the new `test` and `POST /sources` texts, `manual_overlap` in the activation list and
`source_covers_entry` in the entry list, and the log-privacy test covers the three paths. The review fixes' texts
(`7ab3f6123e`): `PATCH /sources/{sourceId}` says that new project names pause a working source until "Dene" and
activation and read its history from `backfill_from` again, and lists 409 `manual_overlap` (a replaced invoice set over
manual rows of it); the void lists 409 `source_covers_entry` (a replacement that is new money on a covered day);
`openapi-routes.test.ts` pins both 409 lists. `connect`'s text and its 400 also name the DigitalOcean token shape
(`details.reason: "digitalocean_token"`; the 400's `field` enum already allows `credentials`).

### 12.3 Redaction and logging additions

| Where | Change | State (2026-11-28) |
|---|---|---|
| `server/src/middleware/http-log-redaction.ts` `HTTP_LOG_REDACT_PATHS` | `req.headers["x-paperclip-source-key"]`, `req.headers["x-paperclip-timestamp"]`, `req.headers["x-paperclip-nonce"]`, `req.headers["x-paperclip-signature"]` (hygiene: none is a reusable secret, the signature binds one request) | Done (round 3) |
| `server/src/middleware/http-log-policy.ts` `SECRET_SENSITIVE_HTTP_PATHS` | `/^\/api\/companies\/[^/]+\/business-finance\/sources\/[^/]+\/(?:connect\|test)(?:\/\|$)/i` (POST): failure logs keep only generic error metadata, and the error handler scrubs submitted credential strings | Done (round 3); the next row also covers it at run time |
| `server/src/middleware/http-log-policy.ts` + `server/src/middleware/logger.ts` | new `isPrivateBusinessFinanceHttpRequest(url)` for `^/api/companies/[^/]+/business-finance(?:/\|$)` and `^/api/me/business-finance(?:/\|$)`: failure log lines carry `reqBody: "[REDACTED]"` (finance numbers are private), wired like `isPrivateAgentObservabilityHttpRequest` | Done (round 3), including `isSecretSensitiveHttpRequest` (below) |
| Connect body | the value travels under `credentials.value`, which `redact-sensitive.ts` and `reqBody.credentials` already blank | Holds; the whole body is now left out of failure lines anyway |
| `packages/adapter-utils/src/command-redaction.ts` | a rule for PEM private-key blocks (`-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----` → redacted) with its hint, so a kit or agent that prints a private key never leaves it in a stored run log (stored run-log chunks are pattern-redacted when they are written; this rule joins those patterns) | Done (round 3), plus the head and tail of a key cut by a chunk boundary |
| `server/src/routes/secrets.ts` `GET /companies/:companyId/secrets/catalog` | leave out finance-designated secrets (`providerMetadata.businessFinance` set, or a `business-finance.` key), so agents do not see their id and name (a one-line fork filter) | Done (round 3) |
| Activity details | no amounts, names or secrets (§12.1); a test asserts it | Round 2 (`business-finance-device-routes.test.ts`, `business-finance-ingest.test.ts`) |
| Device report | the secret detector of §9.3 | Round 2 (`business-finance-device-setup.test.ts`) |
| Run-secret registry | not used: no finance secret is ever handed to a run | Holds |

As built (round 3, 2026-11-28):

- **Every finance route is private and secret-sensitive.** `isPrivateBusinessFinanceHttpRequest(url)` (one
  case-insensitive pattern for both roots; any method; query strings and absolute-form URLs included; device,
  device-setup and unknown finance paths too) is wired the way the observability classifier is:
  `isSecretSensitiveHttpRequest` returns true for it, `customProps` writes `reqBody: "[REDACTED]"` (plus
  `errorContext: { name: "Error" }` after an error; no `reqParams` or `routePath`), and `customErrorObject` replaces the
  error with "Business finance request failed". Through `isSecretSensitiveHttpRequest` the failure message ends with
  "— request failed", and the error handler replaces a thrown error (message and stack) before the log line and the
  crash report and scrubs submitted credential strings from error responses; 4xx responses keep their `error` and
  `code`. Reason: a Drizzle error message lists the query parameters, so a failed write would otherwise put amounts in
  the log line and in a crash report. Request URLs and headers keep their normal form (ids only; the device headers
  are redacted by path). Cost: a finance 500 leaves no stack trace in the log or the crash report; reproduce it
  locally. The connect/test entry in `SECRET_SENSITIVE_HTTP_PATHS` stays as the explicit listing of the key routes.
- **PEM private keys.** Three patterns run first in `redactCommandText` (so also in `redactDiagnosticText` and in the
  server's `redactSensitiveText`): a whole block (BEGIN to END; the body may not hold another BEGIN line), the head of
  a key cut at the end of a text (the BEGIN line and the base64 lines after it) and the tail of a key cut at the start
  of a text (a text that starts inside the key and holds its END line). The hint `private key-----` joins
  `COMMAND_SECRET_HINTS`. Real and JSON-escaped newlines both count. Stored run-log chunks pass through these patterns
  before they are written (`compactRunLogChunk` in `server/src/services/heartbeat/run-log.ts` → `redactSensitiveText`),
  and so do run-event payloads, run diagnostics and chat publication text (where a key now reads `***REDACTED***`
  instead of `[REDACTED]`). Public keys, certificates and code that only names a marker stay as they are. Limit: a key
  cut into three or more chunks keeps its middle chunk. Each pattern runs in linear time (a test feeds hostile
  0.5–1 MB inputs).
- **Secrets catalog.** The catalog filters with `isFinanceDesignatedSecret` (`source-credentials.ts`, the same test
  the vault picker uses), for board and agent callers alike; the board's full list (`GET /companies/:companyId/secrets`)
  is unchanged. A vault secret the owner picked (not created by Finance) carries neither marker and stays listed
  (§13.4).
- **Tests.** `server/src/__tests__/http-log-policy.test.ts` ("finance HTTP privacy"),
  `server/src/__tests__/http-log-redaction.test.ts` (the device headers at 200, 401 and 500; a made-up amount and a
  credential absent from 4xx and 500 lines on device, setup, connect, settings, unknown and `/me` paths),
  `packages/adapter-utils/src/command-redaction.test.ts` ("PEM private keys": key types, JSON-escaped run-log events,
  every two-chunk cut with LF, CRLF and JSON-escaped newlines, untouched public material, hostile input) and
  `server/src/__tests__/secrets-routes.test.ts` (the catalog filter).
- **Phase 2** adds no redaction rule: its routes live under `/api/companies/:companyId/business-finance`, so
  `isPrivateBusinessFinanceHttpRequest` already keeps their bodies and errors out of the log lines, and none of them
  takes a credential.
- **Phase 3** adds none either: `/month-closes/…`, `/cash`, `/cash/balance` and `/returns/long-term` sit under the same
  root, so the classifier keeps their bodies (the typed bank balance included) and errors out of the log lines, and
  none takes a credential.
- **AdMob and DigitalOcean** (2026-12-01, §8.10.2): `isPrivateBusinessFinanceHttpRequest` also matches
  `/api/business-finance/...`, Finance's own namespace outside a company (one case-insensitive pattern,
  `^/api/(?:(?:companies/[^/]+|me)/)?business-finance(?:/|$)`), so Google's callback, whose query carries the code and
  the state, is private and secret-sensitive for every method; the logger already leaves query strings out, so neither
  reaches a log line, and adjacent paths (`/api/business-finances/…`, `/api/business-finance-extra`) stay ordinary.
  The start route, whose body carries the owner's client secret, was already covered by the company root. No new
  redaction rule: a pasted AdMob credential travels under `credentials.value` like any key, and the callback builds its
  value inside the server; the callback's own log line names the source id and an error's name only.
  `http-log-policy.test.ts` pins both lists. The review fixes (`f0cff5d47d`) also strip the query string from upstream's
  session-failure warning in `actorMiddleware` (`server/src/middleware/auth.ts`, "Failed to resolve auth session from
  request headers", through `stripSecretBearingUrlParts`), so a callback whose session cannot be read never logs Google's
  code or state.

### 12.4 Docs, maps and skills (plan §9.6)

- `doc/business-finance.md`: this document; kept current with the code.
- `doc/SPEC-implementation.md`: a `## Fork: Finance (budgets, returns, company P&L) (2026-11-28)` section that adds to
  the board model (tables, the two flows, hard rules H1–H11) and links here; `doc/SPEC.md` stays aligned. Added on
  2026-11-29 with phase 1b. `doc/SPEC.md` got no line: the section changes neither upstream's cost and budget system nor
  any rule SPEC.md states, the same as the fork's rooms section. Phase 2 (round 11) adds to it, without replacing a
  line: the phase status, who reads returns and opens stop cards, the returns reads inside the daily pull, and the
  stop card among the decision cards. Phase 3 (round 15) adds the same way: the phase status, the month close (owner
  only, closed months locked, later corrections booked in the first open month), the cash view (owner only) and the
  long-term returns (read by owners, marketing deciders and authorized agents).
- `AGENTS.md` §5.1, a new paragraph: "Explicit exception (fork): the Finance all-companies summary
  (`GET /api/me/business-finance/summary`) reads one person's profit and loss in every company where that person is an
  active owner, on one page. It is a read only; nothing is written across companies. Archived companies stay out. Each
  company is read with that company's own owner check. See [Finance](doc/business-finance.md)." And under §5.3: "Fork:
  marketing budgets (`business_budgets`) never stop agents, runs or ad spending; upstream `budget_policies` and its hard
  stop are unchanged." Both added on 2026-11-29 with phase 1b (the second under rule 3, the control-plane invariants).
- `doc/idle-sleep-safety.md`: one line naming the `business-finance-pulls` blocker (added in round 1).
- Maps: `maps/feature-map/business-finance.md` and `maps/agent-access-map/business-finance.md` with capability ids
  `business-finance/access`, `/overview`, `/budget`, `/budget-requests`, `/decision-cards`, `/ledger`, `/fx-rates`,
  `/sources`, `/key-entry`, `/device-setup`, `/device-ingest`, `/settings`, `/setup`, `/companies-summary` (phase 1),
  `/returns`, `/campaigns`, `/stop-cards`, `/campaign-money`, `/room-money` (phase 2), `/month-close`, `/cash`,
  `/long-term` (phase 3).
  The agent-access entries mark the owner-only capabilities `restricted` for agent identity (board-only, the map
  contract's word), the budget and returns reads and drafts available to authorized agents, the setup report as the
  bound setup agent's run only, and device ingest as device-key only. Run `node scripts/check-maps.mjs`. Added on
  2026-11-28 with the phase-1a capabilities only (`access`, `sources`, `key-entry`, `device-setup`, `device-ingest`,
  `settings`); each later phase adds its own entries. Phase 1b (2026-11-29) added `overview`, `budget`,
  `budget-requests`, `decision-cards`, `ledger`, `fx-rates`, `setup`, `companies-summary` and `areas` (its own id rather
  than an operation of `settings`, because its read is open to marketing deciders and authorized agents while
  `settings` is owner-only throughout): the owner-only ones `restricted` for agent identity, the budget and area reads
  and the drafts available to authorized agents, the overrun and connection cards available to authorized agents with
  a run, and the budget request `restricted` (agents save drafts; a person opens the card). Phase 2 (round 11) adds
  `returns` (both reads available to authorized agents), `campaigns` (mapping, `restricted` for agent identity: owners
  and marketing deciders only), `stop-cards` (opening one available to authorized agents with a run; the money block
  and the answer restricted), `campaign-money` (the read available to authorized agents, the settings `restricted`) and
  `room-money` (a screen of the marketing room: no API of its own, its reads reviewed under `budget`, `returns` and
  `stop-cards`), and records the phase-2 parts of `access`, `budget`, `decision-cards`, `areas` and `overview` (the
  tree-control guard, the history, the stop variant, the ad-channel product rule, `unmapped_spend`). Rounds 12 and 13
  add no capability: they record the campaign budget routes (`budget`/`set`, `budget-requests`), the children's
  verdicts, the `stop_card` items, the read grants of decision B (`decision-cards`, `stop-cards`), the source names
  and the wait of decisions A and C (`returns`), the returns re-read of decision D (`sources`), the target-only row
  and the live draft (`campaign-money`) and decision F (`campaigns`). Phase 3 (round 15) adds `month-close` (the read,
  close, reopen and dismissal, owner-only: `restricted` for agent identity), `cash` (the read and the balance,
  owner-only: `restricted`) and `long-term` (the read, available to authorized agents while the module is on), and
  records the phase-3 parts of `access` (the owner's `cash` tab), `ledger` and `fx-rates` (the month lock and the
  closed-month adjustments), `areas` (the `PATCH` lock order), `campaigns` (decision 3), `settings` (decision 5),
  `sources` and `device-ingest` (prior-period adjustments, the long-term reads and decision 2) and `room-money`
  (decision 9). AdMob and DigitalOcean (2026-12-01) add no capability: they record the two services (`sources`), the
  Google sign-in routes, owner-only with no agent path, the shared AdMob sign-in and `manual_overlap` (`key-entry`),
  the askable services whose approval creates no source (`decision-cards`), `source_covers_entry` (`ledger`), the month
  close's in-app and invoice checks (`month-close`) and the one-month in-app payout default (`cash`); the run bridge's
  allowlist is unchanged.
- Agent skill: `skills/paperclip/references/business-finance.md` — how authorized agents read budgets and returns, save
  drafts, open overrun, stop and connection cards with ids only, and that they never write or carry numbers (H2); linked
  from the paperclip skill's reference list. Added on 2026-11-29 with the phase-1b routes (budgets, areas, drafts, the
  month copy, overrun cards and connection requests; returns and stop cards join with phase 2) and linked from a
  "Finance (Finans)" section of `skills/paperclip/SKILL.md`. The device agents' role files carry the owner-approved
  Finance setup-task rule (installed 2026-11-28 18:33Z, §13.2); the device contract (§9, with its copy on the kit task
  VPN-1299) is not copied into them. Round 9 (2026-11-29) added to the reference and to both maps: an agent can neither
  delete (409) nor close or cancel (403) an open card's host task, a low-trust run reads as role `none`, a card opened
  from an agent's draft keeps its expected targets, and Bütçe counts ad spend that arrived before its area. Phase 2
  (round 11) added to the reference: reading Getiri (`GET /returns`, `GET /returns/campaigns/:id`), a campaign's money
  (`GET /roadmap-items/:id/money`) and Bütçe's history, and opening a stop card from a run (`POST /campaign-stops`, the
  campaign id only); that campaign mapping, the money settings and every answer stay with people; and that an agent
  never writes or carries a number. The "Finance (Finans)" section of `skills/paperclip/SKILL.md` still names only the
  phase-1b uses (a change outside this round's doc files). Round 13 added to the reference: a hidden product's sources
  named by their service only, a row's `decision.reopenAfter` and its null after the wait, which campaign budget routes
  an agent may not use, and a campaign draft as the agent's proposal. Phase 3 (round 15) added reading the long-term
  returns (`GET /returns/long-term`: measured and forecast points, the 12-month expectation as an estimate only) and
  that the month close and the cash view are owner-only (403 `business_finance_agent_forbidden`). AdMob and
  DigitalOcean (2026-12-01) add to the reference: `admob` and `digitalocean` in the connection request's services (an
  approval creates no source: the owner adds it with the AdMob app id or the DigitalOcean project names), and that no
  agent ever gets either key.
- Release notes for the deploy that ships each phase (`releases/`), per the fork's release practice.

### 12.5 Test plan

On this 16 GB machine every server test file runs alone through the queue script
(`…/scratchpad/tools/heavy.sh npx vitest run <one file>` from the package directory; UI files at most two at a time with
`--maxWorkers=2`, and the shared finance tests as one directory run, `npx vitest run --maxWorkers=2
src/business-finance/` from `packages/shared`); embedded-Postgres files never run together with anything else; no
repo-wide type check, build or suite runs on this machine.

**Fixture.** The sample month is data in `packages/shared/src/business-finance/test-fixtures.ts`, which the calculation
tests next to it import (decided in the build, 2026-11-28; no `sample-month.json` file is committed; the budget fixtures
stay local to `calc-budget.test.ts`). It is the research fixture with
every real name replaced — company "Örnek şirket", products "Örnek uygulama A" (was the first app) and "Örnek
uygulama B" (the second); the card tests of phase 1b use the people "Sahip", "Karar veren 1" and "Karar veren 2".
Campaign names (Körfez ülkeleri, ABD genel arama, Türkiye, Birleşik Krallık, Marka aramaları, Black Friday 2026,
Mağaza sayfası testi) stay. Tests feed amounts through `usdToCents` and compare results after formatting. Daily rows
are built so that last-7-day sums and matured cohort spend reproduce the fixture's back-solved paces and weights. The
P&L tests take the fixture's expense lines as ledger rows (creative 380 + 230); the campaign-money test takes Black
Friday's own cost lines (70 manual, 160 + 180 agent). Under §4.9 those two parts of the fixture describe different data
(draft inconsistency I12), so they are separate datasets, as are the month-to-date and whole-month figures (I1, I2).

**Provider fixtures** (built in round 1, rebuilt on the Phase 0 shapes in round 2, 2026-11-28):
`server/src/__tests__/fixtures/business-finance/adapty-{window,shapes,cohort,funnel}.synthetic.json`, each saying
"synthetic" in its `_fixture` field, and `adapty-synthetic.ts` next to them, which builds the same shapes for any window
(`syntheticAdaptyFetcher`, used by the provider and pull-service tests). Country codes are neutral (`DE`, `US`, `JP`)
and campaign ids made up (`1500000001`, `1500000002`, plus Apple's test id where a test needs it). Phase 0 samples
(§13.4) carry real figures: they enter the repository only rebuilt with made-up numbers in the same shape.

**Sample-month expectations** (✓ = equals the drafts; Δ = differs on purpose, see §13.3):

| Value | Expected | Draft |
|---|---|---|
| Total income | **26.110 $** (binding) | ✓ |
| Subscription net; new / renewal | 24.980 $; 9.240 $ (%37) / 15.740 $ (%63) | ✓ |
| In-app ad income | 1.130 $, "Tahmini" | ✓ |
| Total expense; shares | **14.910 $** (binding); %48 · %33 · %11 · %8 | ✓ |
| Profit; margin | **11.200 $** (binding); %43 | ✓ |
| Products | A 17.900 − 4.680 = 13.220 (%69); B 8.210 − 2.470 = 5.740 (%31); shared −7.760; Σ = 11.200 | ✓ |
| Subscribers | 3.180 → 3.400; gained 1.040 (446 / 594); lost 820 (%26); net +220 (+%7) | ✓ |
| Total ratio; ad-only ratio | **1,29 $** (binding); 0,62 $ | ✓ |
| Per product ratios | A 1,38 $ / 0,69 $; B 1,13 $ / 0,49 $; ad share %43 / %57 | ✓ |
| Apple Ads · A forecast | **4.640 $** (binding), `will_exceed` +140 $ | ✓ |
| Apple Ads · A fill day | 30 Nov | Δ (29 Nov) |
| Apple Ads · B (data through 25 Nov) | 2.656,67 $, `will_exceed` +156,67 $, fill 29 Nov | Δ (2.490 $, Yolunda) |
| Kreatif; Mağaza; İçerik | 680 $ `on_track`; 120 $ `under`; 0 $ `not_started` | ✓ |
| Budget totals | plan 9.100 $, spent 7.150 $ (%79), forecast 8.096,67 $, 2 areas over | Δ (7.930 $, 1 area) |
| Ratios (7/30/60) | as the fixture, per campaign | ✓ |
| Payback | Körfez A 23, UK 26, Marka 7 days; ABD and Türkiye none | Δ (24, 26, 6) |
| Verdicts | ABD Zararda, Körfez A Kârlı, UK Kârlı, Türkiye Sınırda, Körfez B Erken (from 18 Jan 2027), Marka Kârlı + Dikkat, Black Friday Erken, Mağaza Erken → 3 · 1 · 1 · 3 | Δ (BF Kârlı; 4 · 1 · 1 · 2; Körfez B "18 Ara") |
| `adReturn30`; loss spend | 1,05 $; 1.240 $ | ✓ |
| Weak steps | ABD: tap, download; Türkiye: trial, paid | Δ (one each) |
| Request results | Tuttu, Kısmen, Sürüyor, Sürüyor, Başlamadı; "Sonuçlanan 2 istek: 1 tuttu · 1 kısmen" | ✓ |
| Expected effect | "yaklaşık 2.600 $" | Δ (2.500 $) |
| Black Friday | cost 410 $ (70 manual + 340 agent), budget use %68, 190 $ left, revenue 3.260 $, extra 2.120 $, ratio 7,95 $, extra ratio 5,17 $, payback day 1; Kreatif area counts 70 $ | Δ (payback "2. günde"; 230 $ on Kreatif) |
| Month close (whole November) | subscription net 24.980 → 25.140 (+160), in-app 1.130 → 1.162 (+32), ad spend 6.420 → 6.447 (+27), other expense 8.490 → 8.490, profit 11.200 → 11.365 (+165); marketing 7.177 $; areas over plan counted from each area's final spend (the fixture has no per-area final split) | ✓ except "5 alandan 1'i bütçesini aştı", which the fixture cannot reproduce (I2) |
| Cash (December) | month end 25.040 $ (approved) / 21.840 $ (proposal); weekly balances and low point by the §6.5 rules. As built (round 14; 18.400 $ on 1 December, October's 22.480 $ subscriptions and 1.020 $ in-app ads paid on 4 and 21 December, November's servers 4.960 $, AI 1.640 $ and tools 1.160 $, a marketing plan of 9.100 $ or 12.300 $): weeks 36.083,23 / 33.766,45 / 29.989,68 / 25.040 $ and the low point 3 December 14.927,10 $ (approved); 35.360,65 / 32.321,29 / 27.821,94 / 21.840 $ (proposal). The draft predates the owner's one-month in-app payout default of 2026-12-01, so since then the tests pin `inAppAdsPayoutMonthsLater: 2` for this sample (`calc-cash.test.ts`, `business-finance-cash.test.ts`) | ✓ month end; Δ weekly values by up to about 70 $ (approved) and 90 $ (proposal), low point 14.920 $ in the draft |
| Long term | 60-day values equal Getiri; 12-month expectations by §4.5 thresholds (Türkiye 1,35 → Kârlı bekleniyor; ABD 0,80 → Sınırda) | ✓ (the screen's fixture, `long-term-test-fixtures.ts`; the server's tests use their own cohorts) |
| Comparison | built from same-day October rows in the test (the drafts used the whole of October) | Δ (method) |

**Phase 1a**

The phase-1a test files, as built in rounds 1 to 6 (2026-11-28 and 29), found with the globs
`packages/shared/src/business-finance/*.test.ts` (11 files), `server/src/__tests__/business-finance-*.test.ts` (14),
`server/src/services/business-finance/**/*.test.ts` (2) and `ui/src/components/departments/finance/*.test.ts{,x}` (9),
plus the finance cases in upstream and fork test files, all listed below. Round 5 added
`server/src/__tests__/business-finance-device-history.test.ts` and `business-finance-key-activation.test.ts`; round 6
added `packages/shared/src/business-finance/types.test.ts` and the UI files `FinanceSourcesResetup.page.test.tsx`,
`FinanceOffNotice.page.test.tsx` and `AddSourceDialog.test.tsx`. Fixtures:
the shared `test-fixtures.ts`, the UI's `finance-test-fixtures.ts` and the synthetic Adapty files in
`server/src/__tests__/fixtures/business-finance/`.

- Shared, `packages/shared/src/business-finance/` (round 1; round 3 split the single file into one test file per source
  file, with the same 60 tests; round 4 added `device.test.ts`, round 5 one schema case and round 6 one more schema
  case and `types.test.ts`, 66 tests in all; each imports the barrel, so the public contract is what is tested):
  - `constants.test.ts`: key tuples equal to their records, the category groups, each service's fixed mode and allowed
    rows, every error code's HTTP status and every attention kind's severity, the plan §11 defaults, the category,
    channel, certainty and threshold helpers, slugs, recurring keys, the virtual AI-cost row and the §9.4 canonical
    string of the doc example.
  - `money.test.ts`: `roundDiv`, `majorToCents`, `multiplyCentsByRate`, `scaleCents`, `ratio`, `percent`,
    `changePercent`, `compareDecimal`, `sumCents` and `roundCentsTo`.
  - `time.test.ts`: days and months validated and moved, local days and `asOfDay` in Istanbul and New York, DST-safe
    month windows, and the current month's reading window ending at local midnight after `asOfDay`.
  - `format.test.ts`: Turkish and English money (`26.110 $`), four-digit grouping, one rounding and no minus zero,
    ratios, percents, counts, thousands, days, months and periods.
  - `schemas.test.ts`: settings (cents normalized, unknown fields refused), the two ways of connecting a key (the value
    never echoed), the Adapty field mapping without a commission override, the device report, check and ingest bodies,
    areas, the ledger query, entries and voids, rates and budgets; round 5: a device batch's row count left to the 2 MB
    body limit and the batch writer's coded cap (the byte arithmetic of `deviceRows`, and `deviceRows` + 1 rows parsed
    without a zod error); round 6: `campaignRows` is 5,000 and 5,001 campaigns parse without a zod error, while a bad
    campaign id is still refused (decision 4).
  - `types.test.ts` (round 6, decision 9): compile-time checks that `recheckTask`, `secret.testedVersionMatches` and
    `device.lastCheck` are required and allow null, so the shared type check fails when one turns optional again.
  - `device.test.ts` (round 4): the device check body (a failed read with whatever it read before, or 0, `[]` and
    null; a successful read's required fields; nullable currency, time zone and credential expiry), and the error
    codes (409 `device_provider_key_in_use`, all six kit failure codes still accepted).
  - `calc-pnl.test.ts`: the sample month's P&L (26.110 $ income, 14.910 $ expenses, 11.200 $ profit), the salary switch
    and the gross warning, products with the identity to profit, the same-day comparison and six months, and reminders
    from the 25th.
  - `calc-subscribers.test.ts`: 3.180 → 3.400 with 1.040 gained and 820 lost from the expired chart, "geri dönen ve
    diğer" of either sign, no loss without expired rows, and the 3-day snapshot fallback.
  - `calc-budget.test.ts`: the plan and its carry-over, the data-through day, the forecasts of both Apple Ads areas
    (area B late, projected at its pace), the other areas' statuses, totals, overrun cards, past and future months, the
    pace, fill-day, warning and bar rules; then request results, the expected effect (about 2.600 $) and Black Friday's
    campaign money.
  - `calc-returns.test.ts`: curves from matured cohorts with gaps flagged, `adReturn30` = 1,05 $, payback days 23, 26
    and 7, the sample verdicts and their inclusive boundaries with an area's own target, the total picture (1,29 $ and
    0,62 $) and the weak funnel steps by the strict rule.
- `server/src/services/business-finance/pull-schedule.test.ts` (round 1): `nextDailyPullAt` (Istanbul 07:00 → 04:00Z;
  strictly after; from now, not from a missed slot; the New York fall-back; the Berlin gap and overlap; an unknown zone
  or a malformed time throws), `businessPullRetryAt` (5 → 320 min, the 6-hour cap, `Retry-After` up to 24 h, permanent →
  null, the §8.5 code table with provider-free messages), `pullWindows` (the 7-day window, an outage in 31-day chunks
  oldest first, the 92-day cap, backfill newest to oldest from the cursor, an outage with backfill, and a smaller
  `maxWindowDays` option, one above 31 refused; Adapty itself has no per-day fallback since Phase 0) and
  `backfillProgress`. The re-read windows, `nextResendFrom` and `resendProgress` are tested in the key-entry test below.
  Round 5: the 92-day test now expects the older outage days as resend windows after the capped regular windows; "reads
  an outage longer than 92 days even when the backfill cursor is already below the asked history" (every day of the
  gap in exactly one window, the cursor after each claim) and "finds an outage gap only before the capped regular
  window, never before the oldest writable day". Round 6 (decision 6): `backfillProgress` does not count the days a
  gap's re-read has not reached, and `pullOutageGap` names a gap's first and last day.
- `server/src/__tests__/business-finance-pull-work.test.ts` (round 1; no database; template
  `server/src/__tests__/scheduled-work.test.ts`). Decided in the build, 2026-11-28: it lives in `__tests__` instead of
  `services/business-finance/pull-work.test.ts` because it needs `installDatabaseWorkSignals`, which `@paperclipai/db`
  does not export, and importing that file from under `services/` breaks the server type check (TS6059, `rootDir`).
  It covers: no source → no timer and no calls after the first pass; the 07:00 deadline; the first producer re-arms;
  an uncommitted producer holds; drain keeps the wake; infrastructure retry at 60 s; overdue clamp; a slow pull does not
  block another queue; shutdown aborts; restart rebuilds the deadline.
- `server/src/services/business-finance/providers/adapty.test.ts` (rebuilt in round 2 on the Phase 0 shapes): a window
  sends ten requests, one chart each, with the `Api-Key` header, `Adapty-Tz` and `redirect: "error"`; the four
  subscription lines from the per-country tax with refunds already netted; new vs renewal by the period labels and ads
  vs without ads by `attribution_status`; every line's sign on a refund-heavy day, with the day's refunds equal to
  Adapty's; the measures (acquisition labels, the last-day snapshot, zeros kept only for the snapshot); a whole 7-day
  window from the synthetic helper; label overrides and a refused invalid stored mapping; money under an unknown period
  label and revenue outside every period kept in rows without a kind; the per-country tax formula, proceeds of 0 and the
  spread of the day's tax over the cells; parsing (accepted and refused shapes, `value` when `y` is absent, a non-JSON
  body and one over 2 MB); 401/403 as permanent, a long `Retry-After` handed to the scheduler, one short `Retry-After`
  waited out, one 2-second wait after a 429 without `Retry-After`, 5xx and network errors versus other statuses, no key
  or body in an error, an abort rethrown, callers at least 550 ms apart under fake timers, `Retry-After` read as seconds
  or a date; "Dene" with two requests (a refused key stops after one); the phase-2 cohort and funnel reads (final ages
  only, Apple's test id refused or left out).
- `server/src/__tests__/business-finance-ingest.test.ts` (round 1, extended since; embedded Postgres): a batch written
  once and a re-sent 7-day window left unchanged (plan §9.6); a changed value updated in place with its history, and rows
  the window no longer carries zeroed; the owner's void wins; the company and source boundaries (another company's
  write 403 `source_scope`, keys that start with the source id, an Apple key that writes income 403 `source_scope`, a
  pull that lost its lease and a revoked key 409 `source_not_accepting`); windows and rows outside the rules with the
  offending indexes (422 `ingest_rows_invalid`); an Apple batch with campaigns, areas and a last-known exchange rate
  (rows estimated), then its currency lock (409); nothing accepted while Finance is off or the source is archived; Apple
  tap installs accepted from a device and refused from Adapty (round 3); the device re-read cursor moved past each
  covering chunk and ended at the device's yesterday in the report days' zone, while a pull's cursor is left alone
  (round 3). Round 4: a device re-read whose middle chunk is refused loses no day, with chunks sent oldest first (two
  runs) and newest first (four runs); a cursor older than Apple's 88 days counts as yesterday − 87 in the report days'
  zone (a pull's cursor is still left alone); and a seeded random test of 300 scenarios (any chunking, order and
  refusal) in which the cursor never passes a day not sent again, never moves back and always ends. Round 5: the
  cursor opened at the first owed day a window skips, never for a pull, with its system activity row (D1; the first
  Apple batch now expects that row too), the pure `deviceOwedDayBefore`, and a second 300-scenario test in which every
  day the server counts as held was sent; a device batch clearing a `read_failed` warning while a pull leaves the
  status alone (D3); and, through `device-channel.ts`'s `ingestDeviceBatch`, a 5,022-row batch with 20,088 measures
  accepted with its `window` deep-equal to the request's, and a batch over `deviceRows` refused with the coded 422 and
  the source in Hata with nothing written (review finding #3). Round 6: a device batch with 600 campaigns accepted,
  exactly 5,000 passing `deviceIngestBatch` and `planBatch`, and 5,001 refused with the coded 422 (list `campaigns`) by
  the device mapping, the device path and the plan, the source in Hata `bad_request` and none of its campaigns
  written (decision 4); a newest-first batch after an outage whose card leaves the skipped days out of coverage (18
  of 27, the owed days missing) until they arrive (27 of 27; decision 6); the D1 rows now carry `to`.
- `server/src/__tests__/business-finance-key-entry.test.ts` (round 2; pure parts and embedded Postgres; the plan called
  it `business-finance-sources.test.ts`): the re-read windows after the regular window and before the backfill (oldest
  first, 31-day chunks, the chunk size and the oldest day honoured, nothing extra inside the regular window), the cursor
  moved past the fetched windows and cleared when done, and the progress from the asked day; the history choices; five
  "Dene" per source and minute without a timer; through the pull, a re-read over several claims that keeps its cursor
  between them, a day asked while a claim runs kept, and a failure that keeps the cursor; connect creating a Finance key
  bound to the source, never answering with the value, with the account-home secret lock taken before any row lock; the
  vault list without values, and shared, inactive and unknown picks refused; "Dene" reading yesterday with the saved key
  and storing the pass, answering each failure as `ok: false` with its code, and the sixth in a minute answered 429 with
  `Retry-After`; activation refused before a passing test and connected with the chosen history after one; a passing
  "Dene" on a source in error reconnecting it and pulling at once; pull-now only for a connected source without a running
  pull; disconnect removing the binding, archiving a created key and leaving a selected one alone; a device disconnect
  revoking its keys (suspected leak); the re-read day checked, the earlier day kept and a server source pulled at once;
  404 for another company's source and 403 for another company's path; people who are not owners and agents refused
  before the body is read; no key value in a response or an activity row. Round 4, the tested-version rule
  (`last_test_secret_version`, §2.3.8): a pure case (a passing "Dene" counts only while the secret is at the version
  that test read), activation refused after the key was rotated on the vault page until "Dene" passes on the new
  version, and no pass stored when the key is rotated while "Dene" reads.
- `server/src/__tests__/business-finance-device-auth.test.ts` (round 2; no database: an in-memory key store behind an
  express app mounted at `/api` with app.ts's raw-body capture): the §9.4 canonical string and both body hashes; P1363
  signatures from a generated P-256 key only; canonical unpadded base64url of 64 bytes; EC prime256v1 SPKI keys only;
  then the request checks in order: a signed request covering the path, its query and the exact body, touching the key;
  malformed or missing headers 401 `device_signature_missing` before any lookup; another credential next to the
  signature 403 `device_sole_credential`; the per-IP limit before any database work (429); an unknown key 401 and
  another company's path 403, both without logging; a revoked key 401, logged once per key per hour, and a pending key
  outside the check 403, not logged (round 4: an expected daily refusal, no leak signal); a timestamp outside ±300 s; a
  signature over another path, body, method or key; a reused nonce
  after the signature, forgotten after 10 minutes; the per-key limit; 415 and 413; a source that accepts nothing (409
  on every route); a module that is off refusing only batches (409 `business_finance_disabled`) while the check and
  status (round 5) and the rotation (round 6) pass and only accepted calls touch the key; the 10-minute rotation grace.
- `server/src/__tests__/business-finance-device-routes.test.ts` (round 2; embedded Postgres; the signed routes mounted
  like app.ts mounts them, at `/api` behind the raw-body JSON parser and without the actor middleware): a strict-body
  violation and each check code in order, with the key kept pending; activation straight from `keys_reported` on the
  reuse path, with steps 3–5 marked `reused`; the resume day before any data, after a batch and with a re-read request;
  a batch through the batch writer (`ad_spend` rows, `ad_*` measures with tap installs, the campaign), whose answer's
  `window` deep-equals the request's `{ from, to }` (`toStrictEqual`, round 3: the kit compares it strictly, contract
  revision 6, §9.6); a changed currency or time zone (409), repeated rows (422), a text body (415) and a big body (413);
  409 `business_finance_disabled` for batches while the module is off, while the status answers 200 and a new source's
  pending key activates through the check, its first batch still refused (round 5), and an activated key rotates (200:
  the old key revoked as `rotated`, the new one taking over the setup) while a batch with the new key still gets 409
  (round 6); rotation, where the new key takes over the setup (round 4) and the old key repeats the identical call for
  10 minutes and nothing else; a multi-chunk re-read resumed from the cursor after a later chunk fails (422), with
  `GET /device/status` answering from the cursor and the source card's progress growing chunk by chunk until it is
  cleared at yesterday (round 3). Round 5 (D1): after the first 7-day batch of a source with no data, `resumeFromDay`
  is the 88-day floor (2026-09-01).
- `server/src/__tests__/business-finance-device-recheck.test.ts` (round 4; embedded Postgres; the signed routes and the
  setup routes mounted as app.ts mounts them; the kit decisions of 2026-11-28): a connected source checked again, where
  a pass refreshes the proof and leaves the setup connected; `read_failed` on an active key, with partial and empty
  scope bodies, kept as a warning (`statusCode` on the card, the check on the setup screen) while pushes go on, until a
  passing check clears it; `scope_too_broad` and `account_count` stopping an active key (back to `pending`, the source
  setting up) until a check passes, with the re-check task working on it, also for an active setup that has no batch
  yet; a key a failed re-check left pending superseded when a new setup activates, while another open setup's key
  stays; the setup handed to a rotated key, so check and re-check keep working after a rotation by hand; a provider key
  that another source of the company uses refused (409 `device_provider_key_in_use`) and that setup ended; and a re-read
  cursor older than 88 days clamped, so the device's first chunk moves it and a refused chunk does not. Round 5: the
  `read_failed` test checks that a passing check and an accepted batch each clear the warning (D3); "re-checks and shows
  the setup that holds the live key, whatever a newer re-setup did" (a re-setup waiting for its keys, then cancelled,
  then a stopped key, then a re-setup that reported its keys: the screen's setup, the re-check target with
  `requestedSetupId` and `recheckTask`, and the 409 when no setup can be checked; #6); a re-check named on a setup whose
  key was revoked now goes to the setup with the working key; "never expires an activated setup that waits for its
  first batch" (eight days on it still checks, re-checks and connects on its batch, while a setup that never activated
  expires; D6). Round 6: "refuses to cancel an activated setup" (409 `device_setup_wrong_state`; the setup stays
  active with no `finishedAt`, its key active, the source connected and no cancel row written; a `keys_reported` setup
  still cancels with its pending key revoked as `setup_cancelled`, and a second cancel gets `device_setup_closed`;
  decision 3).
- `server/src/__tests__/business-finance-device-setup.test.ts` (round 2; embedded Postgres): pinned agents listed with
  their device, availability and blocked reasons; a start that breaks a rule refused; a start that creates the fixed task
  in the product's project (title, Finans first line, exactly one kit command), wakes the agent and moves the source to
  `setting_up`; a second start without restart refused and the Apple device guarded across products; a restart that
  supersedes the open setup and cancels its task; the report accepted only from the bound run on the bound environment
  and refused for the board, an agent key, another agent, another company's agent, an unknown or finished run, a run of
  another task, a run without a lease and a lease on another environment (logging rules below); the secret
  detector (a private key, a JWT, the four prefixes, an unknown field, an over-long field) and an RSA key (422); an
  identical repeat answered alike and other keys 409; the setup view with the public key, the kit drift and steps 3–4;
  the resumed Mac Fleet reusable lease (`acquireLease` with `replacesReusableLeaseId`) followed by the report from the new
  run; a device key already registered (409); "Yaptım" and its second press; "Tekrar kontrol et" with exactly the check
  command, and 409 while one is open; cancel (the pending key revoked, both tasks cancelled, the source back to
  `not_connected`, a second cancel 409); an open setup past its expiry read as expired and stored on the next report;
  the kit's failure report; `disconnectDevicePushSource` inside the caller's transaction. Round 5: the task titles in
  the key form (`Finans kurulumu: <sourceKey>`, `Finans kontrolü: <sourceKey>`) and `recheckTask` after a re-check
  (`todo`) and a cancel (`cancelled`); the report refusals: the board, an agent key and another company's agent get the
  one 403 with no row, a missing and a foreign setup the identical answer, the six refusals of the company's run tokens
  write one row per agent (two), and a new one after an hour (#7); "keeps a product name that carries a command out of
  the setup and re-check tasks" (backticks, a `deactivate` command, a `cat` of the private key, a newline, `$(id)` and
  `| tee` in the project name, through the default source name; #1); "takes the source row before the setup row in the
  keys report, and setup rows before keys in the disconnect" (`NOWAIT` probes that fail with either fix reverted; #9);
  round 6: "takes the setup row before the key row when a device batch connects its setup" (another transaction holds
  the active setup row; the batch waits without locking the key row, which a `FOR NO KEY UPDATE NOWAIT` probe proves,
  then the setup is connected and `last_used_at` set; decision 5); and the pure task-text guard, which refuses
  backticks, newlines, upper case, `;`, spaces, `~`, an empty key, a leading dash, `--`, 65 characters and a setup id
  that is not a UUID.
- `server/src/__tests__/business-finance-pull-service.test.ts` (round 1; embedded Postgres, alone). Decided in
  the build, 2026-11-28: it replaces `services/business-finance/pull-work.integration.test.ts`. It covers: the
  predicate and its SQL twin select the same rows; no deadline while nothing is eligible, and a held lease is waited
  for; a due source is claimed once and reclaimed only after its lease expires; a success schedules the next 07:00 in
  the finance time zone; transient failures back off and a success resets the count; a permanent failure stops pulling
  and logs the transition into `error` once; refused data shows Hata at the 6-hour cap and recovers; an unusable key
  never reaches the provider; shutdown releases the lease and keeps the count; a late result is dropped when the source
  was disconnected meanwhile; a backfill continues on the next pass without splitting a window; a 7-day Adapty window in
  the finance zone re-pulls idempotently (through the synthetic Adapty helper: ten requests, then twenty); the
  `companies.ts` notifies wake the queue; the idle-sleep blocker holds exactly while a deadline is stored; the key is
  read through its system binding, and shared, unbound and inactive keys are refused. The provider-level 5xx, 401 and
  429 cases are in `adapty.test.ts`; the time-zone change is in the settings test, the re-read over several claims in
  the key-entry test. Round 5 (#2): "reads every day of an outage longer than 92 days and shows the re-read progress
  from the gap" (three claims: the exact windows, `resend_from` then null, the card's progress from the gap, every day
  of the gap in the ledger and one system request row) and "keeps an outage gap when the owner asks for a later re-read
  while the claim runs". Round 6 (decision 6): the outage test also checks the card during and after the gap (after
  the first claim June reads 0 of 30 with every day missing and the backfill 92 of 180; once a claim passes the gap's
  end, 30 of 30 and 180 of 180 while the re-read goes on) and the system row's `to`.
- `server/src/__tests__/business-finance-access.test.ts` (round 1; pure helpers and embedded Postgres): each
  helper lets through exactly the roles of the §5.1 table; non-owners are kept out while the module is off and agents
  are asked for a run; an active owner membership and the implicit local board are owners (every built tab and the
  counts); marketing deciders come from the room that decides marketing; a listed agent reads as an authorized agent
  and never as an owner; its scoped key and every other agent are refused; an admin member is an owner since 2026-12-03
  and an instance admin outside the company is not;
  other members and viewers read as role `none` and a viewer's writes are refused; another company's ids are refused
  and a malformed or unknown company answers 404; round 5 (D2): a stopped device source is counted in
  `sourcesNeedingAttention`, a read warning and a first setup are not. The full §5.2 matrix stays in the phase 1b
  permissions test.
- `server/src/__tests__/business-finance-settings.test.ts` (round 1; embedded Postgres): defaults before a row
  exists; the validation codes, with no row created by a refused request; changed fields saved once with an activity
  row that names fields only; enable once (default sources, the queue woken); disable once with data untouched; waiting
  daily pulls moved to a new time zone with the queue woken before the write; no amounts, names or secrets in finance
  activity details.
- `server/src/__tests__/business-finance-source-routes.test.ts` (round 1; pure and embedded Postgres). Decided in the
  build, 2026-11-28: named so because `business-finance-sources.test.ts` was kept for the key-entry flows (which round 2
  then named `business-finance-key-entry.test.ts`). It covers: computed statuses (Gecikti after 36 h, Süresi doluyor at
  14 days, expired → Hata) and coverage; an Adapty and an Apple Ads source per product with key, default name, schedule
  and activity; refusals for a second source of a service, a service not shipped yet and another company's product; the
  pull time limited to 04:00–10:59 and to server-pull sources; a new pull time moving a waiting daily pull with the
  queue woken before the write; 404 for another company's source, a malformed id and an archived source; secret metadata
  through the source's binding and never a value; the card fields (coverage, backfill, device, provider locks, month
  totals, reminders). Round 5: the pure stopped-device statuses (D2) and name cleaning with the default name (#1); the
  route's name cleaning (a hostile project name, a typed name, the refusal, `PATCH`, activity rows with ids only); the D7
  flag on the secret card; the D8 last check of the key's own setup in the cards test (an older setup's newer failed
  check ignored); a stopped card's lifecycle (failed, passed, read warning, first setup); and "names an active setup
  past its expiry as the open setup, never an unactivated one past it". Round 6: that refusal of a typed name that
  cleans to nothing is now 422 `source_name_invalid` with `details.field` on `POST` and `PATCH` (decision 8), and the
  pure coverage case lists an outage gap's unread days as missing, each once (decision 6).
- `server/src/__tests__/business-finance-key-activation.test.ts` (round 5; embedded Postgres): activation refused with
  409 `secret_missing` for a tested key archived or disabled on the vault page (each re-activated afterwards) and for
  a deleted one, with nothing changed (D5); the `secret.testedVersionMatches` lifecycle (null, true after "Dene", false
  after a vault rotation with activation refused, true after a new "Dene", null after saving a key again; D7); no key
  value in any response. Round 6 (decision 7): an agent binding added after the test gives 409
  `business_finance_secret_shared`, and removing the source's own binding gives 409 `binding_missing`; neither refusal
  notifies the queue, changes the source, writes an activation row or records a secret access event (the value is not
  read), and activation passes once the key is bound again.
- `server/src/__tests__/business-finance-device-history.test.ts` (round 5, no database): the 88-day floor is
  yesterday − 87 in the report days' zone (UTC and Honolulu), a missing or invalid zone reads as UTC, and the locked
  zone wins over the batch's (D4).
- UI (rounds 1 to 3; jsdom, `ui/src/components/departments/finance/`, shared data in `finance-test-fixtures.ts`):
  `finance-model.test.ts` (tabs that have a page, landing and menu rules, the tiles and the day strip, the key flow's
  first step after a held test, each source's own late limit, re-read offers, ranges and progress, device steps after a
  disconnect, the `reused` note and the kit drift, a Turkish and an English text for every code, status, tab and
  service); `FinanceSources.page.test.tsx` (header, tiles, statuses, banners and "Görev aç", the one-step disconnect
  and its reminders, expiry and day-boundary warnings, "Şu günden yeniden çek" with its default day, range, refusal and
  progress, links to phase-1a pages only, adding a source, empty, failed, module-off and no-access states);
  `SourceKeyFlow.page.test.tsx` (the four steps with a key kept nowhere, a failed and a rate-limited "Dene", a vault
  pick with an expiry date, a held test after a reload, a new key asking for a new test, the connected view);
  `SourceDeviceFlow.page.test.tsx` (the device choice and the Apple rule, the wait reason, the public key and "Yaptım",
  the configure command, a blocked check and a re-check, the first send, the `reused` steps, the kit drift warning that
  never blocks, connected, failed and expired setups, the history after a disconnect and the Apple Ads user reminder);
  `FinanceNav.test.tsx` (the Finans row and "Finans'ı kur", the costs-row label in both menus and the palette, "Daha
  fazla" opening by itself, the palette's Finans entry); `FinanceIssueOriginBadge.test.tsx` (round 3: the setup and
  re-check task labels in Turkish and English, nothing for other origins, kinds that are in the shared issue origin
  list). In the fork nav tests: `ui/src/components/departments/nav/fork-nav-model.test.ts` adds the `isMoreRoute` case
  for the costs page and Finans, and `ForkSidebar.test.tsx` and `ForkShellParts.test.tsx` mock `@/api/business-finance`
  ("Finans off, role none", so no request is made and no Finans row shows; round 3, which also made a `ForkSidebar`
  case wait for the account-menu row, a timing fix with no product change). Round 4 adds: `finance-model.test.ts` (the
  last check's notice, the card's reader from `statusCode` and the device key's state, the setup's reader, who may
  re-check, the device page's refresh rule, a device re-read's progress, `device_provider_key_in_use` in both
  languages); `FinanceSources.page.test.tsx` (the card's re-check through the open setup or the one the server shows,
  its note and refusals, a stopped and a kept check, a device re-read's bar); `SourceDeviceFlow.page.test.tsx`
  (re-check from the footer of a connected setup and the task's run states up to the result, a request not carried to a
  new setup, the read warning, the stop in the blocked step, a refused re-check, a setup failed with
  `device_provider_key_in_use`);
  `SourceKeyFlow.page.test.tsx` (a 409 `source_not_tested` after a passing "Dene" reads "Anahtar Dene'den sonra
  değişti"). Round 5 adds: `finance-model.test.ts` (`backfillChoiceRange`, `keyStepSecretId`, `keyTestStale`,
  `deviceCheckRuleStates`, `deviceSetupKeepsSending`, `deviceSourceError`, `sourceCheckBlocked`, `setupRecheckTask`,
  `deviceLiveConnectionDuringSetup`); `SourceKeyFlow.page.test.tsx` (no vault entry preselected, not even a key Finance
  created, and an explicit vault pick; the history labels from yesterday's month, also on the 1st; "Dene" again after a
  vault rotation, D7; a source in Hata headed "Hata"); `SourceDeviceFlow.page.test.tsx` ("Yaptım" as a plain action
  with its description and announcement; "Bağlantıyı kes" on an activated setup and on a closed setup whose key still
  sends; the Hata box; the rules after the first failing one not checked; the re-check task link; the working
  connection's note during a re-setup); `FinanceSources.page.test.tsx` (a stopped source as Hata with "Gönderim durdu",
  D2; the last-check line and the asked note ending once a newer check arrives, D8). Each new or changed test fails with
  its fix reverted (checked with a scratch script). Assertions that pinned the old behaviour were changed, not deleted:
  the 1st-of-month labels, the card's re-check signature (now with the check's time and result), the explicit vault
  pick, "Yaptım" without `aria-pressed`, "Bağlantıyı kes" instead of "Kurulumu iptal et" on an activated setup, and the
  card's re-check note text. Round 6 adds: `FinanceSourcesResetup.page.test.tsx` (decision 2: no "Tekrar kontrol et"
  but the note and the setup link for a sending and for a stopped key, the button back once the open setup activates,
  re-checking it; a failed read said with nothing offered; no read for a marketing decider);
  `FinanceOffNotice.page.test.tsx` (decision 10, fake timers: the notice on the key page with no history-fill refetch
  while Finance is off and the refresh back once it is on; the device page's notice with a refused, then a successful
  "Finans'ı aç"; Kaynaklar's re-read poll only while on); `AddSourceDialog.test.tsx` (decision 8: the name refusal at
  the name field, marked until the name changes; other refusals at the foot); `finance-model.test.ts` (the decision 2
  and 10 helpers, `keyFlowStepAfterRefusal` and `keyRefusalText`, the `source_name_invalid` text, a missing
  `testedVersionMatches` from an older server); `SourceKeyFlow.page.test.tsx` (activation refusals back to the key
  step: `secret_missing` with its reason, an unbound or shared key); `SourceDeviceFlow.page.test.tsx` (a re-check
  followed on the setup the server answered with, from that setup's own last check). Changed: in
  `FinanceSources.page.test.tsx` a stopped source's open setup is now read (a first setup's is not). The fixtures set
  `recheckTask`, `lastCheck` and `testedVersionMatches` (decision 9). Each new or changed test fails with its change
  reverted (14 scratch reverts).
- `server/src/__tests__/business-finance-app-wiring.test.ts` (round 3; one part without a database, one on embedded
  Postgres with the real `createApp` in `authenticated` mode): each finance router answers `Cache-Control: no-store` on
  its own refusals (the core, key-entry and device-setup routers, the setup report included, and the signed device
  router); a signed device request served with no Authorization header before any actor is resolved; the signature
  checked over the exact body bytes the app's JSON parser kept; an Authorization header or a cookie sent with the device
  headers refused (403 `device_sole_credential`); a device router error reaching the global error handler without
  `req.actor`; the key-entry and device-setup routes answering under `/api` for an owner and refusing others.
- Finance cases in upstream test files (rounds 1 and 3, each in a fork block of its file):
  `server/src/__tests__/openapi-routes.test.ts` (the finance route files in `apiPrefixes`, with `DEVICE_PATH` read from
  the device router, so "covers the mounted server routes exactly" sees every finance router; the "fork business-finance
  OpenAPI contract" block: board-only owner routes, the access read and the setup report open to their callers, the
  device routes under the device-key scheme, the refusal codes, §12.2; round 5: `business_finance_disabled` listed only
  on ingest and rotate, the check's text, the report's one 403, activate's `secret_missing`; round 6: only ingest lists
  it, rotate's exact 409 list and its text, cancel's `device_setup_wrong_state`, activate's binding codes, the 422
  `source_name_invalid` on `POST` and `PATCH /sources`, and the activity details in the provider-done and cancel texts);
  `server/src/__tests__/http-log-redaction.test.ts` (the four device headers redacted at 200, 401 and 500; finance
  figures and a key kept out of the failure logs of device, setup, key, settings, unknown and `/me/business-finance`
  paths); `server/src/__tests__/http-log-policy.test.ts` (every finance path private, adjacent routes left alone);
  `server/src/__tests__/secrets-routes.test.ts` (Finance-designated secrets left out of the catalog for board and agent
  callers); `packages/adapter-utils/src/command-redaction.test.ts` (PEM private keys redacted in a JSON-encoded run log
  event and across a chunk boundary; public keys, certificates and code naming the markers kept; linear on hostile
  input).
- Not covered by a phase-1a test yet: the device routes under `local_trusted` (the wiring test runs the
  `authenticated` mode; the router reads no actor in either mode); a rolled-back connect leaving no deadline; a re-setup
  keeping the old active key until the new key passes its check.

**Phase 1b**

- The phase-1 rows of the table above are already checked by the shared calculation tests (`calc-pnl.test.ts`,
  `calc-subscribers.test.ts` and `calc-budget.test.ts` in `packages/shared/src/business-finance/`, next to the §4 rules);
  no server-side calculation test is needed. Phase 1b adds the service-level tests below.

The phase-1b test files as built in round 7 (2026-11-29; each new or changed test was checked to fail with its rule
undone on a backup copy, then the file restored with a checksum check), and the round-8 additions listed after them:

- Shared, `packages/shared/src/business-finance/` (13 files with phase 1a's):
  - `areas.test.ts` (4): a name on one line without invisible characters and at most 80 characters; keys the key schema
    accepts, with free suffixes within 60 characters; `app_company` expanded into one Apple Ads area per product and the
    three shared areas; safe names and unique keys for awkward product names.
  - `calc-attention.test.ts` (4): the sample month's items most severe first with each kind's severity; an overrun with
    and without its open card; the source, reminder, warning and rate items and each one's link; late sources left out
    while the warning is off and budget items outside the current month.
  - `format.test.ts`: cases for `formatMonthName`, `formatDayLong`, `formatCurrencyCents` and `formatRateValue`.
- Server, embedded Postgres, one file per run:
  - `server/src/__tests__/business-finance-areas.test.ts` (13): the readers and refusals, the module switch, the
    template once and its skips (also after a product rename, an archive or a channel change), the create codes in
    order with nothing written for a refused request, the patch fields with the key fixed, upper-case ids and links, a
    channel refused by live ledger rows or mapped campaigns (voided rows do not block), the plan in effect with
    carry-over, archive with open cards, the delete reasons and the freed key, the sort-order clamp, and activity
    details without amounts or names.
  - `server/src/__tests__/business-finance-ledger.test.ts` (15): the cursor round trip (pure); owner-only before any
    query; the month newest first with a day's AI-cost row before its ledger rows and totals over the whole filter;
    paging through ledger and AI rows without gaps or repeats; every filter; 400 `invalid_query`; the CSV with fixed
    columns, neutralized formulas and an activity row without amounts; one entry with its history and links; a manual
    expense with its recurring key; marketing spend on an allowed area with a campaign, an invoice and switched-off
    categories; the category, area, link, vendor and amount refusals; a closed-month correction booked in the first
    open month and one without `adjustsMonth` refused; a void kept visible but out of the totals; a source row replaced
    with its category and source-only fields and the chain followed; voids refused in a closed month, for another
    company's row and for unknown or malformed ids.
  - `server/src/__tests__/business-finance-fx-rates.test.ts` (9): the rate text (pure); a manual entry's day rate, else
    the last known one as an estimate, else 422; rates validated and listed newest first inside the company; the
    recompute cap with nothing saved; a day's rate recomputing the rows it prices with a revision and history; an equal
    rate changing nothing, a changed one recomputing, a closed month left alone; several currencies in one call; a
    pricing read waiting for a rate change's lock; a void with a replacement waiting for the lock before the row lock.
  - `server/src/__tests__/business-finance-budgets.test.ts` (16): a number in any script refused in an agent's reason
    (H2); the sample month from database rows (A 4.640 $, B 2.656,67 $ "Aşacak", totals 8.096,67 $ with two areas over);
    the children; the next month's draft and open request with its card and each area's open cards; settle-on-read (an
    expired request back to draft, no longer blocking the owner); the same count of areas over on `GET /access` as on
    Bütçe; the overrun card rule; past and future months; the readers and the module switch; the company boundary and
    archived areas only with spend; the direct approval's refusals and its rules (superseding, a carried plan, a draft
    area activated, a no-op); drafts with an agent's numbers refused; one draft per Paperclip campaign; the month copy;
    no amount, name or reason in any budget activity row, and nothing stopped.
  - `server/src/__tests__/business-finance-decision-cards.test.ts` (15): the host task's origin kind; a budget request
    card on its own unassigned host task decided by the owners and not the marketing room; approve, "change it" (the
    draft sent again and its approval activating the area) and reject through the real answer routes; settle-on-read
    of ended cards and of a card whose hook did not run; refused requests (agents, other members, past months, archived
    areas, unknown subjects, other companies); an overrun card from an authorized agent's run with its numbers frozen
    and its approval raising the plan; refused overrun cards; a carried-over plan's overrun; a declined overrun and an
    approval that no longer fits (answer only, `applied: false`); one transaction (a refused run or a fault after the
    card step leaves nothing behind); connection requests (authorized agents and the device agent, the source created
    on approval, closed on a no); the money block for owners and its deciders and 404 for everyone else; a company
    without rooms (the card reaches the owner's Decision Center and the owner answers it); no amount, name or note in
    any finance activity row. At 987 lines, further card cases go into a new file.
  - `server/src/services/business-finance/card-texts.test.ts` (8, no database): raise, lower or set questions with the
    suffix only after `$`; every number in the technical details; the non-ad variant; names cut with an ellipsis but
    never a number; the overrun question and its frozen numbers; a used-up plan, a carried-over plan and the non-ad
    text; the device and key flows with the agent's reason or the default; cutting without splitting a character.
  - `server/src/__tests__/business-finance-summary.test.ts` (9): the sample month (income 26.110 $, expenses 14.910 $,
    profit 11.200 $, margin %43) from rows that include October same-day rows, a voided row, another company's rows and
    `cost_events` across the Istanbul midnight; the same-days comparison and six months; freshness and the attention
    list with the budget overruns from the budgets service; ended cards settled before a read that writes nothing; a
    past and a future month; the salary and fixed-cost switches; owners only, also while off; the all-companies list of
    owned live companies; each company read with its own owner check.
  - Phase-1a files re-run after the phase-1b edits: `business-finance-access.test.ts` (the `GET /access` count now from
    the loader), `business-finance-settings.test.ts`, `business-finance-ingest.test.ts` and
    `business-finance-device-routes.test.ts` (the new currency lock), and the departments answer-hook regressions
    `departments-decision-outcome.test.ts`, `departments-design-revisions.test.ts` and
    `departments-decision-center-answer.test.ts`.
- UI (jsdom, `ui/src/components/departments/finance/`, at most two files per run; each screen group with its own
  fixtures computed with the shared §4 rules from the sample month: `overview-test-fixtures.ts`,
  `budget-test-fixtures.ts`, `entries-test-fixtures.ts`, `settings-test-fixtures.ts`):
  - Genel bakış and Tüm şirketler: `overview-model.test.ts` (25), `FinanceOverview.page.test.tsx` (19: every block, the
    estimated and final marks of in-app ads and of the month, empty, future and not-started months, the gross basis,
    refusal and retry, the module off, no access, the header link, `?month=`, owners sent from `/finance` to Genel
    bakış), `FinancePhoneSummary.page.test.tsx` (9) and `FinanceCompanies.page.test.tsx` (7).
  - Bütçe and the money block: `budget-model.test.ts`, `FinanceBudget.page.test.tsx`, `BudgetRequestDialog.test.tsx`
    and `FinanceDecisionBlock.test.tsx` (proposal priority included).
  - Kayıtlar: `entries-model.test.ts` (22), `FinanceEntries.page.test.tsx` (12), `EntryDialog.test.tsx` (10) and
    `FxRatesEditor.test.tsx` (5).
  - Ayarlar and Kurulum: `settings-model.test.ts` (the form and its update body, thresholds and the kit pin, the agent
    set, rooms and deciders, products, targets, the area form, the setup steps, the template preview with the server's
    skip rule, the budget plan, the sources split), `FinanceSettings.page.test.tsx` (14) and
    `FinanceSetup.page.test.tsx` (11).
  - Changed phase-1a files, assertions changed, none deleted: `finance-model.test.ts` (an explicit phase-1a page map,
    the Kurulum target, the empty-source tile, the Ayarlar gate), `FinanceNav.test.tsx` (the start page from the
    registry; the marketing decider's menu row and palette entry to Bütçe; module-off cases added),
    `FinanceSources.page.test.tsx` (tabs and crumb from the registry, the Kayıtlar, Ayarlar and Kurulum links, the
    Kurulum notice, the empty tile, the late banner), `FinanceOffNotice.page.test.tsx` (the notice links to Kurulum),
    `SourceKeyFlow.page.test.tsx` (the crumb, the new Adapty step text and a product name ending in "uygulaması") and
    `SourceDeviceFlow.page.test.tsx` (the stale cancel).
  - The locale tests (`ui/src/i18n/fork/fork-locales.test.ts`, `locale-validation.test.ts`) cover the four new text
    files' key parity between `tr` and `en`; `pnpm check:token-gates` covers the new components.
- Not built from the first plan: `business-finance-permissions.test.ts` (the whole §5.2 matrix in one file; each route
  file tests its own readers and refusals instead) and `business-finance-budget-cards.test.ts` (its cases are in
  `business-finance-decision-cards.test.ts` and `business-finance-budgets.test.ts`).

Round 8 (2026-11-29, the integration: the mounts, OpenAPI and the eleven decisions of §13.3 items 35–45):

- `server/src/__tests__/business-finance-integration-1b.test.ts` (new, embedded Postgres): the overrun card freezes
  exactly the numbers Bütçe shows for the area (decision 4); a budget request and an overrun card wait for an archive of
  their area and are refused once it commits, and an approval that meets an archived area stays an answer only
  (decision 2); an agent's reason with any number character, not only a decimal digit, is refused (decision 3); a
  second live area of one channel and product is refused and an archived area frees the pair (decision 5); a private
  product's name is hidden from non-owners on Bütçe and the area list (decision 6); Kaynaklar's manual cards count only
  rows a person typed and Kayıtlar lists a corrected source row under its source, out of the manual filters (decision
  8).
- Changed server files: `business-finance-access.test.ts` (a card that ended unanswered is settled before counting,
  only for viewers who get counts; decision 1), `business-finance-summary.test.ts` (freshness `mode` and `reminders`,
  the attention links and `params`, `comparison` on every company row; decisions 7, 9 and 11),
  `business-finance-budgets.test.ts` (the shared number rule; decision 3), `business-finance-areas.test.ts` (the create
  codes in order with `area_channel_product_taken` and its `details.areaId`; decision 5),
  `business-finance-app-wiring.test.ts` (the five
  phase-1b routers mounted under `/api` in the real app, `no-store` on their refusals, owners served and others
  refused as §5.2 says, the all-companies summary listing only owned companies) and `openapi-routes.test.ts` (the
  phase-1b route files in `apiPrefixes`; the owner routes board-only and the budget routes and cards open to agents;
  the phase-1b refusal codes, bodies and the ledger's CSV export).
- Shared: `format.test.ts` (`businessTextHasNumbers` in any script, decision 3) and `calc-attention.test.ts` (the
  links and `params` of decisions 7 and 11).
- UI: `attention-text.test.ts` (new: every kind worded in the UI language, the server's text kept for a phase-2 kind
  and for values it cannot use; decision 11), `overview-model.test.ts` and `FinanceOverview.page.test.tsx` (the
  estimated-rate link, the server's certainty mark, the attention wording; decisions 7, 9 and 11),
  `FinanceCompanies.page.test.tsx` (the same-days caption; decision 9), `entries-model.test.ts` (another screen's link
  written the way Kayıtlar reads it; decision 7), `FinanceBudget.page.test.tsx` (a hidden product name; decision 6),
  `FinanceSettings.page.test.tsx` (the `area_channel_product_taken` text and the Kurulum reminder; decisions 5 and 10),
  `FinanceDecisionBlock.test.tsx` (the opener), `FinanceIssueOriginBadge.test.tsx` (the card's host-task kind) and
  `finance-model.test.ts`.

Round 9 (2026-11-29, the phase-1b review fixes: decisions A–C and the review items; each fix was turned off one at a
time and its test seen to fail for the intended reason, then restored):

- `server/src/__tests__/business-finance-card-review.test.ts` (new, embedded Postgres, 7): an open card's host task is
  deleted by nobody (409 for an owner, a member and an agent) and closed or cancelled only by an owner (403 for a
  member's done or cancel and an agent's cancel; the owner's cancel settles the card as cancelled with the budget back
  to draft; after settling, the task deletes); a member's review-approval comment that would close the task gets 403
  and stores no comment; a request whose host task was deleted at the database level goes back to a draft on the next
  `GET /budgets`; an agent draft's targets reach `next.draft.expected`, the card's technical details and the money
  block when a person requests from the draft, `expected: {}` drops them and a new `expected` replaces them; a fresh
  "no" without a route outcome stays open through settle-on-read until the hook makes it a draft with the note, while
  an old one settles as rejected; the ending is read again under the link's lock; an approved overrun card's budget is
  not listed among an area's earlier requests.
- `server/src/__tests__/business-finance-area-spend.test.ts` (new, embedded Postgres, 7): earlier ad spend attached on
  create, on a `PATCH` onto a new pair and by the template, while voided, closed-month, mapped-campaign, archived-area,
  other-product and other-company rows stay where they are; an area waits for a batch holding the source lock and
  attaches its rows; the read side counts a row that escaped the attach, never twice; closed months stay out on both
  sides; a pair two live areas share counts nowhere until one is archived.
- Changed server files: `business-finance-areas.test.ts` (13; a `requested` budget with no link no longer blocks the
  archive, the open-link cases still do), `business-finance-access.test.ts` (15; `requireWithinReadBoundary`, and
  low-trust runs of a listed agent and of the bound device agent reading role `none` and refused on the read, draft,
  overrun and connection routes, while standard runs still pass), `business-finance-ledger.test.ts` (16;
  `fxEstimatedOnly` lists exactly the last-known-rate rows without AI-cost rows, and a bad value is 400),
  `business-finance-summary.test.ts` (10; 51 owned companies with the first one refused give 50 rows; the rate item's
  link) and `business-finance-budgets.test.ts` (16; the "Alana bağlı değil" fixture row has no product, so decision B
  leaves it unassigned; the `entries` child named "Diğer kayıtlar").
- Shared: `calc-attention.test.ts` (the `fxEstimated=1` link).
- UI (jsdom; a mutation script reverted each of 26 screen fixes and saw its test fail): `budget-model.test.ts` and
  `FinanceBudget.page.test.tsx` (an approval against an older and a newer draft, this month's draft and request, other
  months' overrun cards, the `entries` label), `BudgetRequestDialog.test.tsx` (the expected fields, the owner's
  agent-draft text, the unreadable next month), `overview-model.test.ts` and `FinancePhoneSummary.page.test.tsx` (the
  past-month wording and link), `FinanceCompanies.page.test.tsx` (an enabled company without a day, in the server's
  shape), `EntryDialog.test.tsx` (the unreadable settings), `entries-model.test.ts`, `FinanceEntries.page.test.tsx` and
  `FxRatesEditor.test.tsx` (the `fxEstimated` filter, the exact inversion, the stored rate kept),
  `FinanceDecisionBlock.test.tsx` (the permission in English and the Adapty text) and `FinanceOverview.page.test.tsx`
  (the reworded off notice).

**Phase 2**: the phase-2 rows of the table (curves, payback, verdicts, weak steps, total picture, `adReturn30`, request
results, expected effect, campaign money) are already in the shared `calc-returns.test.ts` and `calc-budget.test.ts`.
The first plan named one server file, `business-finance-returns.test.ts` (stop card flow and cooldown, campaign
mapping, Para tab permissions); it was not created under that name: each part of round 10 tested its own routes, so
those cases are in the files below (`business-finance-returns-routes.test.ts` is the returns API's file). Each new or
changed test was seen to fail with its rule undone on a backup copy, then the file was restored with a checksum check.
The phase-2 test files as built in round 10 (2026-11-29):

- Shared, `packages/shared/src/business-finance/`: `calc-returns-total-method.test.ts` (3, new: `totalMethodVerdict`,
  Erken until the area's first spend is `verdictDays` old), `campaign-money.test.ts` (5, new: `adCents` in the total
  and the verdict but not in budget use, null ratios before a measured day, `businessBasisIncomeCategories`, the
  ratio-schema 400, duplicate screens refused), and cases in `areas.test.ts` (`businessAreaNeedsProduct`) and
  `calc-attention.test.ts` (`unmapped_spend`).
- Server, embedded Postgres unless noted, one file per run:
  - `server/src/__tests__/business-finance-returns-pull.test.ts` (11): request bodies and headers, finality by age,
    scheduling across passes, the restart rebuild, the time and request budgets, the 550 ms spacing, dedupe, re-read
    and update in place, zeroing a dropped campaign, scope isolation from the phase-1a rows, failure and refusal paths,
    campaign mapping and re-linking on the next re-read, and no reads without a connected Adapty source.
  - `server/src/services/business-finance/pull-returns.test.ts` (10, no database) and
    `server/src/services/business-finance/providers/adapty-returns.test.ts` (6, mocked fetch): the day's plan and its
    order, the markers, the batches and what each replaces, and the reader's parsing; with the synthetic builder
    `server/src/__tests__/fixtures/business-finance/adapty-returns-synthetic.ts`.
  - `server/src/__tests__/business-finance-returns-routes.test.ts` (10): the sample month from database rows (paybacks
    23, 26 and 7; verdicts 3 · 1 · 1 · 3; total ratio 1,29 $ and ad-only 0,62 $; `adReturn30` 1,05 $; weak steps ABD
    tap and download, Türkiye trial and paid; Körfez B's pending paid step), the product and area filters, past and
    future months, settle-on-read, every reader and the module switch, bad ids and queries, the company boundary,
    decision 6 and canonical cents.
  - `server/src/__tests__/business-finance-campaigns.test.ts` (8): every route, actor and code, the company boundary,
    unmapped spend, the row moves, the activity contents and the area product rule.
  - `server/src/__tests__/business-finance-followups.test.ts` (5): the money normalizer on its own and through the
    routes (amounts stored in an older format, the budgets view, a budget request response) and the tree-control guard.
  - `server/src/__tests__/business-finance-stop-cards.test.ts` (7): the card's paths and texts, both answers,
    settle-on-read, the 14-day wait, every code and actor rule, the routing, the money block, the company boundary and
    activity rows without amounts or names (the host task's `issue.created` without the campaign name), with
    `server/src/services/business-finance/stop-decisions.test.ts` (8, no database: the answer helpers and the texts).
  - `server/src/__tests__/business-finance-request-results.test.ts` (4): history results met, partial, missed,
    running, not started and not evaluated with the summary, the history's bounds, and the expected effect with the
    earlier results on the card.
  - `server/src/__tests__/business-finance-campaign-money.test.ts` (16): the pure daily range, the Black Friday sample
    (410 $, %68, 3.260 $, extra 2.120 $, 7,95 $, 5,17 $, payback day 1, Erken; the Kreatif area counts 70 $), the gross
    basis (4.070 $, baseline 350 $, 9,93 $), the delivered-day rule, linked ad spend and no ratio without screens,
    `?month=`, the read and write actors before the body and the module switch, the company boundary, private product
    names and `screenSources`, screen replace, unlink and relink with activity rows, settings validation, target rows,
    settle-on-read and the H11 scan.
  - Changed: `business-finance-access.test.ts` (the owner's `returns` tab, `can.mapCampaigns` and `can.openStopCard`,
    `features.returns`, the marketing decider's `["budget", "returns"]`) and `business-finance-areas.test.ts` (three
    assertions adapted to the product rule; changed, not deleted).
- UI (jsdom, at most two files per run, `--maxWorkers=2`): `returns-model.test.ts` (21), `FinanceReturns.page.test.tsx`
  (14), `FinanceReturnsActions.page.test.tsx` (11) and `FinanceReturnsSurfaces.test.tsx` (8) with
  `returns-test-fixtures.ts`; `money-tabs-model.test.ts` (23), `CampaignMoneyTab.test.tsx` (15), `RoomMoneyTab.test.tsx`
  (10), `ui/src/pages/departments/roadmap/RoadmapItemMoneyTab.test.tsx` (5) and
  `ui/src/pages/departments/building/RoomMoneyTab.page.test.tsx` (4) with `money-tabs-test-fixtures.ts`;
  `history-model.test.ts` (14), `BudgetHistory.test.tsx` (4), `ReturnsSummary.test.tsx` (5) and
  `FinanceStopBlock.test.tsx` (10) with `history-test-fixtures.ts`. Changed (assertions kept; phase-1 tests now state
  `returns: false`, phase-2 tests `returns: true`): `FinanceBudget.page.test.tsx`, `FinanceSettings.page.test.tsx`,
  `FinancePhoneSummary.page.test.tsx`, `FinanceOverview.page.test.tsx`, `FinanceSetup.page.test.tsx`,
  `FinanceDecisionBlock.test.tsx`, `overview-model.test.ts`, `settings-model.test.ts` and `budget-model.test.ts`;
  `finance-model.test.ts` and `FinanceCompanies.page.test.tsx` follow decision 8 of round 11 (the later-phase test
  targets `monthClose`, `cash` and `longTerm`). The locale tests cover the three new text files' key parity.

Round 11 (2026-11-29, the integration and the eight decisions of §13.3 items 49–56):

- `server/src/__tests__/business-finance-campaign-links.test.ts` (new, 5, embedded Postgres; decision 3): the Adapty
  rows written before a campaign are linked in the transaction that creates it, and only that value's rows; after an
  attribution key change the old value's rows leave the campaign and the new value's join it, so no day counts twice; a
  value two campaigns share links neither until one lets it go; a mapping `PATCH` links the rows of the campaign's
  value that no campaign held; a campaign's new spend goes to the default area once its mapped area is archived.
- `server/src/__tests__/business-finance-money-coverage.test.ts` (new; decision 1): it lists every finance router file,
  so a new one cannot skip the normalizer, and checks for each router that the normalizer covers every route and
  rewrites amounts to the canonical form.
- `server/src/services/business-finance/screen-reads.test.ts` (new, 7, no database; decision 2): a screen's last 7
  campaign days read daily and its older days once in ranges of at most 31 days, an older range read again only while
  a day lacks the screen's row and never before the writer's oldest day; the revenue chart filtered by the screen,
  every day of the range with 0 for a day without a point or with refunds above its revenue; one request through the
  reader, refusing a range or id it cannot ask for; one batch per day range that replaces only the screens it read,
  and the writer's guard against another screen's row. `business-finance-returns-pull.test.ts` adds two cases on
  embedded Postgres: the screens a campaign's money settings name are read inside the claim and their revenue lands on
  the screens; a batch replaces only the screens it read, a refund-heavy day reads 0, and no screen is read without a
  connected source.
- Changed server files: `business-finance-stop-cards.test.ts` and `stop-decisions.test.ts` (decisions 4 and 5: a
  campaign whose area names a room goes to the room that decides marketing, a company without rooms to its owners; the
  monthly clause from the last 30 days), `business-finance-app-wiring.test.ts` (the four phase-2 routers in the real
  app) and `openapi-routes.test.ts` (§12.2).
- UI: decision 6 in `decision-list-model.test.ts`, `DecisionTodayRail.test.tsx`, `DecisionFilters.test.tsx`,
  `DecisionHistory.test.tsx` and `DecisionCenter.page.test.tsx`; decision 7 in `FinanceReturnsSurfaces.test.tsx` (the
  suggestion while none is ticked, the request still sent without one, no suggestion with returns off); decision 8 in
  `finance-model.test.ts`, `FinanceCompanies.page.test.tsx`, `budget-model.test.ts`, `overview-model.test.ts` and the
  other phase-1 files; the stop cards found through their decision links in `money-tabs-model.test.ts`,
  `RoomMoneyTab.test.tsx`, `history-model.test.ts` and `FinancePhoneSummary.page.test.tsx`; `unmapped_spend` worded in
  `attention-text.test.ts`; and a finance API mock in `RoadmapItemPage.test.tsx` and `RoomPage.test.tsx`, so their
  campaign and marketing-room cases no longer send an unmocked access request.

Round 12 (2026-11-29, the gap fill; each new rule was undone once to see its test fail, then restored with a checksum
check: 18 server and 18 UI mutations):

- Server: `server/src/__tests__/business-finance-campaign-budgets.test.ts` (new, 6, embedded Postgres, through the real
  answer routes: the owner's direct approval, superseding, the kept target and the no-op repeat; the approval refused to
  everyone but owners and for items that are not live campaigns; the request card for the owners with the campaign's
  money frozen and its approval superseding the budget; "change it" back to a draft with one draft per campaign; cards
  that ended unanswered, a stale request and an archived campaign's approval kept as an answer only; the company
  boundary and activity rows without amounts, notes or campaign names) and `business-finance-stop-attention.test.ts`
  (new, 3: the open card first, then the losing campaigns that may get one, with Getiri's numbers; only the open card
  for a past month and while stop cards are off; a card that ended unanswered dropped on read, and the company
  boundary); `business-finance-returns-routes.test.ts` +1 (every
  Bütçe child's verdict equals its Getiri row, for an owner, a marketing decider and an authorized agent); two
  `card-texts.test.ts` cases (the campaign request card); the shared `calc-attention.test.ts` (`stop_card` items, the
  mapping link) and schema cases (a campaign request names no month and no ad campaigns). Adapted (assertions kept):
  `business-finance-access.test.ts` (returns and campaignMoney on, the phase-3 flags off), `-app-wiring` (the new route's
  refusals and reach), `-decision-cards` (a campaign request answers 404 where it answered 422 `area_required`),
  `-campaigns` (the mapping link), and `-budgets`, `-campaign-money` and `-area-spend` (children now carry a verdict).
- UI: `campaign-budget-model.test.ts` (5) and `CampaignBudgetPanel.test.tsx` (6, one in English),
  `ui/src/api/business-finance.test.ts` (2), a campaign case in `FinanceDecisionBlock.test.tsx`, two phone cases in
  `FinancePhoneSummary.page.test.tsx`, a `money-tabs-model.test.ts` unit, `attention-text.test.ts` (open, losing,
  no ratio, malformed), the mapping note in `FinanceReturnsActions.page.test.tsx`, the company line in
  `overview-model.test.ts` and `FinanceCompanies.page.test.tsx`, and the `?tab=money` link (with a case for
  `campaignMoney` off) in `FinanceReturnsSurfaces.test.tsx`; `FinanceBudget.page.test.tsx`'s phase-1 case states
  `campaignMoney: false`.

Round 13 (2026-11-29, the phase-2 review; each fix was undone once to see its own test fail, then restored with a
checksum check: 9, 17 and 23 mutations in its three parts):

- Server: `server/src/__tests__/business-finance-card-audience.test.ts` (new, 3, decision B: an agent's stop card on a
  private product is in the real Decision Center query of the marketing decider and the owner, not of another member,
  and the decider reads the money block and answers; one `GET /returns` restores a revoked grant and a late owner's
  while the 409 still blocks a second card; a campaign budget request on a private product is visible to both owners);
  `business-finance-campaign-links.test.ts` +3 (decision F's 422 for a key with a space, a 65-character key and Apple's
  test id, with nothing changed; and two lock probes, an Adapty and a device writer against `PATCH`, which the old lock
  order fails with 40P01); `business-finance-returns-routes.test.ts` +1 (a hidden product's source named "Adapty" for
  the decider and the agent, decision A; one `toEqual` gains `reopenAfter: null`); `business-finance-stop-cards.test.ts`
  (the Getiri decision one minute before and after the wait ends, decision C); `business-finance-stop-attention.test.ts`
  +1 (the month in the link on 1 December, review #4); `business-finance-returns-pull.test.ts` +3 (an owner's re-pull
  re-reading cohorts 60 days back, funnel and screen days, then only the recent days after a restart; a corrected
  filter re-reading only that screen; a campaign without a start); `business-finance-campaign-money.test.ts` +1 (the
  baseline over the days with data, review #10; its fixture gains subscriber snapshots) with the target test rewritten
  for decision E, and a late case for review #12 (the live draft next to an approved or requested budget, never one
  older than the approval or the target-only row); a late fourth case in `business-finance-card-audience.test.ts` (a
  budget, overrun or connection card asked again settles first); `business-finance-key-entry.test.ts` (the resend
  row's `requestedAt`); `pull-returns.test.ts` +3 and
  `screen-reads.test.ts` +1 (no database); and `openapi-routes.test.ts` (§12.2).
- Shared: `calc-attention.test.ts` +1 (the month in a `stop_card` link) and `calc-budget.test.ts` +1 (the baseline's
  data days).
- UI: `returns-model.test.ts`, `money-tabs-model.test.ts`, `history-model.test.ts`, `campaign-budget-model.test.ts`,
  `CampaignMoneyTab.test.tsx`, `CampaignBudgetPanel.test.tsx`, `FinanceReturns.page.test.tsx`,
  `FinanceReturnsActions.page.test.tsx`, `RoomMoneyTab.test.tsx`, `ReturnsSummary.test.tsx`,
  `FinanceCompanies.page.test.tsx` and `ui/src/pages/departments/roadmap/RoadmapItemMoneyTab.test.tsx` cover the
  screen fixes of §11.1 (the wait's day, the advice by switch and kind, the area targets, the Paperclip cost label, the
  chart scale, the phone rows, the room's product text and failed budget read, the panel's role texts, archived campaign
  and live draft, the money settings' refusals and saved line, the companies note); the locale tests cover the new keys'
  parity.

**Phase 3**: `month-close.test.ts` (diff lines, close adjustments, the lock, a prior-period adjustment for a re-sent changed
value, reopen rules), `cash.test.ts` (month-end balances, weeks, low point), `long-term.test.ts`. As built in round 14
(2026-11-29, six parts; each part undid its rules one at a time on backup copies to see its tests fail, then restored
them with a checksum check: 4, 19, 9, 17, 20 and 11 mutations):

- Server (embedded Postgres unless noted): `server/src/__tests__/business-finance-month-close.test.ts` (new, 7: owner-only
  and company-scoped with a malformed month or key refused before any read; November checked against its sources,
  invoices, store report and in-app income and refused; October closed because its previous month holds no row, its
  rows final; what is missing listed, then November closed once each check is done, with the store report's
  adjustment; a closed month locked, a correction landing in December and a void refused; only the newest closed month
  reopened, its rows estimated again and the adjustment recomputed on the next close; activity rows without amounts,
  vendors or names); `business-finance-month-locks.test.ts` (new, 5: a device batch's change to a closed month booked in
  the first open month; an Adapty re-pull booked after every closed month while open days write as before; a rate for a
  closed day booked as a USD adjustment and folded back by a reopen; a close waiting for a writer that holds the month
  lock; `PATCH /areas` never deadlocking with a device batch); `business-finance-cash.test.ts` (new, 7: the draft's
  December from database rows, later months across the year end with the proposal carried over, the refusals before
  any settle, owner-only with the company boundary, the stored balance with the day-only activity row, the day range and
  the strict body, and `PUT /settings`' cash settings with the defaults for a stored value out of range);
  `business-finance-long-term-routes.test.ts` (new, 5: numbers from database rows, filters and another month, the §5.2
  readers with 403/409/404/400 and no-store, the company boundary with no activity row, private product names hidden);
  `business-finance-long-term-pull.test.ts` (new, 4: every month at least 120 days old read after the day's phase-2
  reads, once per age and again after a re-pull, another company's rows never counted, nothing without the option or for
  a source that is not connected); `server/src/services/business-finance/month-close-rules.test.ts` (new, 16, no
  database), `pull-long-term.test.ts` (new, 6, no database) and `providers/adapty-long-term.test.ts` (new, 3: the
  `renewal_days` bodies with and without the campaign filter, scope `all` rows, final ages only, Apple's test id refused
  before any request). Changed: `business-finance-fx-rates.test.ts` (the closed-October rate now expects
  `{ saved: 1, recomputedEntries: 0, adjustedEntries: 1 }` and asserts the adjustment rows, while the October row stays
  untouched: a phase-3 behaviour change that strengthens the test), `business-finance-money-coverage.test.ts` (the three
  phase-3 routers' normalizer cases) and `business-finance-access.test.ts` (every flag true, the owner's `cash` tab).
- Shared: `calc-cash.test.ts` (new, 21: the settings, payout days, the month's figures, both scenarios, the draft's
  December, balances typed in or before the month, projected months, the tie rule and the payout table) and
  `calc-long-term.test.ts` (new, 11: multipliers, product source keys, a zero 60-day revenue, single rounding, inclusive
  thresholds, finality, the own multiplier first, the product fallback, 179 against 180 days, the reasons, the area
  target).
- UI: `close-model.test.ts`, `MonthCloseLink.test.tsx`, `FinanceMonthClose.page.test.tsx`, `EntryDialogAdjustment.test.tsx`
  and `ui/src/api/business-finance-close.test.ts` (Ay kapanışı, the links and the correction mode, with
  `close-test-fixtures.ts`); `cash-model.test.ts` (21), `FinanceCash.page.test.tsx` (16), `FinanceCashForms.page.test.tsx`
  (8) and `ui/src/api/business-finance-cash.test.ts` (2), with `cash-test-fixtures.ts`; `long-term-model.test.ts` (20),
  `FinanceLongTerm.page.test.tsx` (13) and `ui/src/api/business-finance-long-term.test.ts` (1), with
  `long-term-test-fixtures.ts`. Changed: `finance-model.test.ts` (the cash tab's path), `FinanceSources.page.test.tsx`
  (the month-end section, plus a case with `monthClose` off), `FinanceOverview.page.test.tsx` (the two note links) and
  `FinanceReturns.page.test.tsx` (the decider's rule note with its new link). The locale tests cover the parity of
  `finance-close.json`, `finance-cash.json` and `finance-long-term.json`.

Round 15 (2026-11-29 and 30, the integration and the decisions of §13.3 items 63–71; the parts' own runs and
mutation checks are in their reports):

- Server: `business-finance-closed-store-reports.test.ts` (new, 3, decision 4: a corrected report of a closed month
  booked in December without touching November, and nothing for the same report again; a report line without a close
  adjustment given a zero one, which a reopen folds together with the late adjustments; a late report's adjustment left
  out of the comparison when the month it is booked in closes). Changed: `business-finance-month-close.test.ts` (now
  8: a late store report's adjustment counted in the month it is booked in but never against that month's own report,
  a read that answered 500 before the month ledger query's fix; `invalid_body` for the close, reopen and dismissal
  bodies), `business-finance-month-locks.test.ts` (now 6: `PATCH /campaigns` waits for a close in flight before it
  moves spend rows, decision 3), `business-finance-long-term-pull.test.ts` (now 6, decision 2: a failed long-term read
  kept off the source, with no other one that day and shown in the long-term view only, and a refused long-term batch
  recorded the same way while the claim's other rows are kept), `business-finance-long-term-routes.test.ts` (each
  company's `reads`, decision 2), `business-finance-cash.test.ts` (`cash_balance_day_out_of_range` with its days and
  `invalid_body`, decision 6), `business-finance-settings.test.ts` (a partial `cashSettings` merged into the stored one,
  decision 5), `business-finance-access.test.ts` (the low-trust run on `GET /returns/long-term`), and for the mounts
  `business-finance-app-wiring.test.ts` (each phase-3 router's no-store refusals, and the three routers in the real
  `createApp`: the month close and the cash view for owners only, beyond 60 days for its readers),
  `business-finance-money-coverage.test.ts` (the phase-3 routers' cases and their mounts) and `openapi-routes.test.ts`
  (the phase-3 entries with the long-term `reads` text, and the phase-3 sentences of the older texts: the device
  ingest, the area writes, the rates, entries and voids, `PATCH /campaigns` and `PUT /settings`; no code is exempt any
  more).
- Shared: `types.test.ts` (the phase-3 view fields required, decision 7) and `constants.test.ts` (the two new codes,
  decision 6).
- UI: decision 6 in `finance-model.test.ts` (the phase-3 refusals worded by their code) and
  `FinanceCashForms.page.test.tsx` (now 10: a refused balance day named with the server's days, and a shown month
  replaced by the after-month note once a newer balance's day lies after it); decision 7 in `close-model.test.ts` (now
  23), `cash-model.test.ts`, `FinanceCash.page.test.tsx`, `FinanceMonthClose.page.test.tsx` (now 19) and
  `long-term-model.test.ts`; decision 8 in `returns-model.test.ts`, `FinanceReturns.page.test.tsx` and
  `RoomMoneyTab.test.tsx`; decision 9 in `CampaignMoneyTab.test.tsx` and `RoomMoneyTab.test.tsx`; the read state of
  decision 2 in `long-term-model.test.ts` (now 22) and `FinanceLongTerm.page.test.tsx` (now 14); and
  `RoomMoneyTab.page.test.tsx` gains the `areas` and `decisionLink` mocks (§13.4).

AppsFlyer (2026-11-30, §8.9). Fixtures are invented (`__tests__/fixtures/business-finance/appsflyer-report.synthetic.csv`
with a BOM, CRLF, quoted commas and quotes, `N/A`, `Organic` and event columns, and `appsflyer-apps.synthetic.json`);
no test reaches AppsFlyer or any network: every call goes through an injected fetcher, and each AppsFlyer test file
replaces the global `fetch` with a guard and checks at the end that it was never called.

- Server, pure: `providers/rfc4180.test.ts` (the reader's records, quotes, BOM, refusals and bounds),
  `providers/appsflyer.test.ts` (the report's rows, a header it does not know named by its names only, a day outside
  the window, 200,000 rows, the channels, the app list's two shapes and its paging, the redirect followed without the
  token and refused off the allowlist or without `https`, the error classes with the quota's retry at 00:00 UTC, the
  5 MB cap, the provider's UTC days, 6 calls and 3-day windows, the "Dene" read), `pull-schedule.test.ts`
  (`widenPullWindows`).
- Server, embedded Postgres: `business-finance-appsflyer-sources.test.ts` (migration 0390's checks, adding a source
  with its app id once per app, the service's own guard, one token for both apps and every other sharing refused,
  rotation in place, a disconnect that keeps the sibling's token, "Dene" as the first contact with the names of an odd
  answer and one test a minute, `app_not_found`, activation's UTC range) and `business-finance-appsflyer-data.test.ts`
  (the plan of attribution rows and its refusals for Adapty and Apple, written, updated and zeroed rows with no ledger
  row and a count-only activity row, the pull with the real provider on a fake AppsFlyer, the month close and Getiri
  without AppsFlyer, `GET /attribution`'s figures and its unconverted cost). `business-finance-decision-cards.test.ts`
  (an approved AppsFlyer connection request creates no source), `business-finance-app-wiring.test.ts` (the attribution
  router's no-store refusal and its readers in the real app), `business-finance-money-coverage.test.ts` (its normalizer)
  and `openapi-routes.test.ts` (its entry, the AppsFlyer texts and `source_app_taken`).
- UI: `attribution-model.test.ts`, `AttributionTable.test.tsx`, `AddSourceDialog.test.tsx` (the app id field),
  `SourceKeyFlow.page.test.tsx` (the AppsFlyer steps, "Dene" and the names of an odd answer),
  `FinanceSources.page.test.tsx` (the card's app and day boundary) and `finance-model.test.ts` (every new code and the
  service have texts in both languages).

Connection guides, optional connections and people's requests (owner request 2026-11-30, §7.7):

- Shared: `schemas.test.ts` (a person's body: the service, an optional product and note, strict; an agent still names
  the product).
- Server: `card-texts.test.ts` (a person's card: who asked, the product or none, the note or the default, the guide
  line, `ifYes` per service and product, the limits and the lint; an agent's card unchanged),
  `business-finance-connection-asks.test.ts` (embedded Postgres: a marketing decider asks with and without a product;
  owners told to connect directly, other members and viewers refused; the agents' product and number rules unchanged;
  `service_not_available`, the product's 404 and 422, `source_already_connected` for a named product only, Finance off;
  the card's route, texts, host task and activity row; 409 `connection_request_open` with the open link for a second
  person's or an agent's request of the same subject; the Apple Ads device name; approvals per service; no name in any
  activity row), `business-finance-settings.test.ts` (`sourcesWaiting` counts started connections only) and
  `openapi-routes.test.ts` (the route's description and the person's body).
- UI: `connection-guides.test.ts` (one guide per creatable keyed or device service, every key and button in both
  languages, the flows' own provider steps, Kaynak ekle to "Dene" or the check, the safety lines, a later service as
  data), `AddSourceDialog.test.tsx` (the closed disclosure, the guide following the choice, nothing sent),
  `FinanceSourcesAdd.page.test.tsx` (`?add=` opens "Kaynak ekle" on the service once; an unknown service opens
  nothing), `finance-model.test.ts` (the add path and parameter), `settings-model.test.ts` and
  `FinanceSetup.page.test.tsx` (the optional sources step: done with nothing connected, "İsteğe bağlı", next only for a
  started connection), `FinanceDecisionBlock.test.tsx` (a person's AppsFlyer card without a product, the guide, the
  answered card's link to "Kaynak ekle"), `room-info-model.test.ts` (optional service cards, sources never connected,
  the decider's AppsFlyer cards, the actions, the ask's body and states) and `RoomInfoTab.page.test.tsx` (owners'
  "Bağla", deciders' "Bağlanmasını iste" with its pending, asked, already-open and failed states, no "Eksik", a failed
  attribution read).

AdMob and DigitalOcean (2026-12-01, §8.10, §8.11; the review fixes `f0cff5d47d` add to the server suites). Every
answer is invented (ids, app ids, project names and amounts); no test reaches Google, AdMob or DigitalOcean: every call
goes through an injected fetcher, and the three embedded-Postgres files replace the global `fetch` with a guard and
check at the end that it was never called. All pass, one file per run.

- Shared: `admob-digitalocean.test.ts` (new, 8: two creatable server-pull sources with one ledger category each and off
  Getiri, one report-zone map for the pull and activation, an approved request adding neither, the one-month payout
  default, the AdMob app id and its publisher, the project names and the replaced key, the create bodies, the Google
  start body that never echoes the secret), `constants.test.ts` (the services' modes, `businessSourceCarriesMoney`,
  `businessSourceNeedsAppId`) and `calc-cash.test.ts` (day 21 of the next month by default; the draft's sample keeps
  two months).
- Server, pure: `providers/admob.test.ts` (new, 10: the credentials JSON v1, the sign-in URL with the one scope,
  offline, consent and S256, the code exchange keeping only the refresh token and the scopes, the report body, micros
  to exact cents, the parse naming only fields on an odd answer, one token refresh a claim and one row per Los Angeles
  day, the error classes and, since the review fixes, an odd token answer named by its field names only, "Dene" over 90
  days and its `app_not_found`), `providers/digitalocean.test.ts` (new, 9: an invoiced month from every invoice of the
  period, the preview's estimate and a refused preview tried once a day, no row and nothing replaced for a month
  without either, paging, a credit booked as zero and odd windows refused, the error classes without the token, the
  scope probe before any bill, the chosen projects' figures and the names seen, `project_not_found`, and since the
  review fixes the next page followed even after a short page and an unreadable preview read as no estimate) and
  `pull-schedule.test.ts` (now 29: three for `monthAlignPullWindows`, this month and the previous one every day,
  backfill months newest first down to the 400-day floor, a re-read's months oldest first with the cursor on a 1st;
  and two for the history start of the review fixes, windows before it dropped and one across it started at it, and no
  month before its month, not even the previous one).
- Server, embedded Postgres: `business-finance-admob-do-sources.test.ts` (new, 10: migration 0391's checks, adding an
  AdMob source once per app and a DigitalOcean source once per company with its projects, connect with the expiry and
  the credentials JSON only, both "Dene" reads and the card, one AdMob sign-in shared and nothing else, activation in
  each provider's zone only after the overlapping manual rows are voided, `source_covers_entry`, the replaced invoice
  no longer reminding while another vendor's does, and since the review fixes one record per money through later
  changes: keys, replacements, names, a new Google consent and disconnects), `business-finance-admob-do-data.test.ts`
  (new, 8: the AdMob pull and its locks, a EUR account at the owner's rate, a refused grant kept out of every row and
  log, the DigitalOcean estimate left alone on the 1st and replaced in place by the invoice, a closed month's late
  invoice as a prior-period adjustment, the month close's sources, in-app and invoice checks, a correction by
  replacement on a covered day, November's AdMob income paid on 21 December, Getiri without either, and since the
  review fixes nothing read before a source's history start, neither AdMob's week nor DigitalOcean's previous month) and
  `business-finance-google-oauth.test.ts` (new, 7: the redirect URI and why there is none, owner only and https, PKCE
  and the one scope, the credentials saved through connect, an unknown, used or expired state, another person, lost
  ownership and Google's error, a missing refresh token or scope, the interstitial and the log policy, and since the
  review fixes at most three pending sign-ins a person and nothing asked of Google for a source gone meanwhile).
- Changed: `openapi-routes.test.ts` (§12.2, with the `PATCH` and void 409 lists of `7ab3f6123e`), `http-log-policy.test.ts`
  (§12.3), `business-finance-app-wiring.test.ts` (the sign-in router's `no-store` refusals; owners only, members and
  agents refused, the callback through the app's actor middleware), `business-finance-money-coverage.test.ts` (the
  sign-in router carries no money field), `business-finance-cash.test.ts` (the draft's December pins two months) and
  `business-finance-connection-asks.test.ts` (3; a marketing decider asks for AdMob and DigitalOcean, an approval creates
  neither source, and since the review fixes a working DigitalOcean source refuses a request with or without a product).
- UI (`474c8a11c8`, `f0cff5d47d`; mocked API calls and made-up figures only; no browser or end-to-end run): new
  `admob-digitalocean-model.test.ts` (18: the report zones' names, the app id fields, the project names and their
  problems, the replaced-invoice options and labels, the card's month lines, Google's results and their texts in both
  languages, the sign-in address, the client id and the pasted credentials' shape, the overlap rows and their fixed void
  reason, the services' wording of source codes, every key-flow line in both languages), `AdmobKeyFlow.page.test.tsx`
  (7: the owner's Google Cloud steps with the one redirect URI and the browser sent to Google, never to another address,
  a sign-in that saved the key said once and dropped from the address before "Dene", why one saved nothing on the key
  step, the pasted credentials checked and never shown, a refused paste and a server without https, a rejected key asked
  to connect with Google again), `DigitaloceanKeyFlow.page.test.tsx` (7: the token with its required expiry in UTC
  months, "Dene"'s projects, names seen, items without a project, invoice and estimate, a project name fixed in place
  and tested again, a token refused as not one piece, a too-wide token in DigitalOcean's words, the manual rows voided on
  the owner's word before activating again, and the stop that says how many were voided) and
  `FinanceSourcesServers.page.test.tsx` (6: an AdMob card's app, currency and Los Angeles boundary, an AdMob source in
  Hata and where its access is taken back, a DigitalOcean card's projects, replaced invoice, UTC months and amounts, the
  owner's change of the projects and the invoice among the company's server keys, a refused change kept open with its
  code's text, a Google sign-in Kaynaklar could not place said once and dropped); changed `AddSourceDialog.test.tsx` (8),
  `connection-guides.test.ts` (8), `cash-model.test.ts` (22), `FinanceCashForms.page.test.tsx` (10),
  `FinanceDecisionBlock.test.tsx` (13), `EntryDialog.test.tsx` (12) and `room-info-model.test.ts` (23), with the
  fixtures `cash-test-fixtures.ts` (the draft's two months) and `finance-test-fixtures.ts`; and the suites around them
  still pass: `FinanceCash.page.test.tsx` (16), `EntryDialogAdjustment.test.tsx` (4), `SourceKeyFlow.page.test.tsx`
  (21), `FinanceSources.page.test.tsx` (30), `FinanceSourcesAdd.page.test.tsx` (3), `finance-model.test.ts` (50),
  `fork-locales.test.ts` (3) and `RoomInfoTab.page.test.tsx` (19).

**Exit criteria** stay the plan's (§10): November and December income within 2% of the Adapty dashboard and ad spend
within 2% of the Apple Ads invoice; a budget request approved by card shows on Bütçe; a stopped source shows "Gecikti";
screens checked in a browser on a local instance at desktop and phone width; phase 2: two campaigns' verdicts match a hand
calculation, a stop card opened from Getiri is answered and shows on its row, an approved request's expected and actual
row fills in.

---

## 13. Open items

**2026-11-28, after Phase 0 part A and the phase-1a build rounds.** Where older text in this document differs, these
documents win: the Phase 0 data dictionary (document `finance-data-dictionary` on VPN-1294, revision 2: every figure's
request body and headers) with its Adapty detail report (`finance-adapty` on VPN-1295), and the device contract copy on
the kit task VPN-1299 (document `finance-device-contract`; revision 3 came with board comments dd81dace and a3b0ff84,
revision 4 with comment 747d628c, and revisions 5 and 6 of 2026-11-28 settled how the kit reads error codes and the
strict ingest `window`, §9). The owner's decisions since then are in §13.2 and §13.3, the verified facts in §13.4. The
Phase 0 documents hold real figures: never copy one into the repository, a fixture or a test.

### 13.1 Waiting for VPN-1294 (plan Aşama 0)

Phase 0 part A (2026-11-28) answered every Adapty question of this list: the field meanings, the labels and the
cohort–campaign link below are marked answered and built into the provider (§8.8). What still waits is named in each
item.

- **Adapty field meaning: answered 2026-11-28** (Phase 0 part A, VPN-1295; §8.8.1). `revenue` = customer price with
  tax, `proceeds` = after commission, `net_revenue` = after commission and tax, refunds already deducted on the refund
  day; no tax or commission field (derived per country, §3.2); `period` labels `Activation` / `Renewal 1` …
  `Renewals 6+`; `attribution_status` `non_organic` vs `organic` + `No Data`; `filters.date` is two `YYYY-MM-DD` days;
  series `{ type, title, values: [{ x, y }] }`, counts in `data.common`; a cohort `period` is the day number. The
  defaults are in §8.8.3 and synthetic fixtures mirror the shapes (§8.8.4); the provider and its tests were rebuilt on
  these facts in round 2; the real answers stay out of the repository. Still open: one app's API revenue runs a few
  percent above Adapty's webhook totals (weekly renewals; a read-only comparison is running); the point's number key
  (`y`) is not named in the record (the parser also reads `value`); and the first-year commission of an app whose Small
  Business Program period is not yet entered in Adapty (fixed at the source, then re-pulled, §13.2).
- **Cohort–campaign link: answered.** `attribution_campaign` carries the Apple Ads campaign id (no name, no spend), so
  `business_campaigns.attribution_key` = that id; most new paid subscribers carry one (`non_organic`). The cohort
  endpoint takes it as a filter (one call per campaign) and gives the 7…60-day values, final N full days after install;
  the funnel endpoint by campaign gives installs → trials → paid. No app × country fallback is needed; the reads are
  built for phase 2 (§8.8.2).
- **Apple Ads kit facts** (Aşama 0 items 6 and 8): answered, except what needs a live account. Item 8 was settled in
  the device contract (revision 3): the kit asks Apple for UTC days and sends `accountTimeZone: "UTC"`, so Apple's days
  are UTC days while Adapty's are finance days (Istanbul) and the source card shows the difference (§3.4). growth-pull
  1.1.0 (VPN-1299; QA passed and merged on 2026-11-28, built against fixtures and a local fake server, no live call)
  settled the rest (§9): its command lines match `BUSINESS_DEVICE_KIT_COMMAND` (`setup --setup <setupId>`,
  `check --source <sourceKey>` and `deactivate --source <sourceKey>` in agent tasks, `configure --source <sourceKey>` by
  the owner, `rotate --source <sourceKey>` by hand); it reuses 1.0.0's key pair and ids in `~/growth-pull/`
  (`providerKeyReused: true`, §9.12); it re-signs the client secret on every run and always sends
  `credentialExpiresAt: null`; a run with a second currency stops; and it reads the account roles on every run and
  sends nothing while they are wider than the allowed roles. Still open until a live run: the exact read-only role
  string Apple returns (`BUSINESS_DEVICE_ALLOWED_ROLES`).
- **In-app ad income source** (plan §11 item 10): manual at month end until a source is chosen. Since 2026-12-01 an
  AdMob source per app brings the AdMob Network's earnings (§8.10); other in-app ad income stays manual.
- **The November trial (item 9): done 2026-11-28** (document `november-pnl-trial` on VPN-1294). Every subscription
  line of §4.1 maps to Adapty (rule 1); not in Adapty: Apple Ads spend (the device pack), in-app ad income (manual at
  month end) and Apple's real payout (the store report at month close, phase 3).

### 13.2 Steps only the owner can take

- AppsFlyer (§8.9.9): find the account's admin; the admin creates one API V2 token "Paperclip Finans" in Security Center
  and hands it over outside Paperclip (never to an agent); the admin adds the server's IP when the API IP allowlist is
  on; check whether ROI360 is active (else no Apple Ads cost); then add one AppsFlyer source per app with its app id,
  type the token on the first, pick the same vault entry on the second, and press "Dene" on each.
- AdMob (§8.10.7): decide which Google account reads AdMob and whose Google Cloud project Finance uses; in it turn on
  the AdMob API, set the consent screen to External and "In production" (never Testing), and create a Web client whose
  only redirect URI is the one Paperclip names; give Paperclip an https public address (else paste the credentials
  JSON); then add one AdMob source per app with its AdMob app id, sign in with "Google'a bağlan" on the first, pick the
  same vault entry on the second, press "Dene" on each, and void any manual in-app rows activation lists.
- DigitalOcean (§8.11.7): a team Owner or Biller creates a Custom Scopes token with only `billing:read` and an expiry
  and hands it over outside Paperclip (never to an agent); add one DigitalOcean source per company with its project
  names (and the replaced invoice), enter the token with its expiry date, press "Dene", void any manual server rows of
  the replaced invoice that activation lists, and renew the token before it expires.
- Create a separate Adapty key for each app (Finans only) and type it in Kaynaklar, or pick a vault secret that no agent
  uses.
- For each app, on that app's own device: create the Apple Ads read-only user, paste the public key, type the ids into the
  kit. **Under way with growth-pull 1.0.0 (2026-11-28):** both devices already hold a provider key pair, and the owner
  types the ids into the kit's own config. Kit 1.1.0 reuses that pair (`providerKeyReused: true`) and adopts the ids
  without showing them, so the owner repeats neither the Apple step nor the typing: `setup` then runs the signed `check`
  right after its report, and a passing check connects the source with no "Yaptım" and no `configure` (§9.12, §7.4.4).
- Enter the expected kit version and SHA-256 in Ayarlar ("Cihaz aracı: sürüm ve SHA-256", §2.3.1; a go-live checklist
  item). The kit task delivered them on 2026-11-28: version `1.1.0`, SHA-256
  `58e49720a259d1ddcd880302d8a76946e704deb9dee7eeb0caa75b70d1eb63bb`, Node 22 or later. Since phase 1b they go in on
  Ayarlar ("Cihaz aracı"); before it, through `PUT /settings` (`deviceKitVersion`, `deviceKitSha256`, §6.2.2). A setup
  report that differs shows a warning, never a block.
- **Small Business Program** (owner, 2026-11-28: every app is in it): add the program period for each app in the Adapty
  dashboard (App Settings → General → Small Business Program; there is no CLI for it). Adapty then recalculates revenue,
  proceeds, MRR and ARR within 24 hours, back to the start of the period: past days' `proceeds` and `net_revenue`
  change, `revenue` (gross) and tax do not, and webhooks already sent keep the old rate. Then re-pull each Adapty
  source from the period's first day (`POST /sources/:id/resend`, §6.2.5) so the ledger takes the corrected days and,
  since round 13, the returns data reads them too (cohort net values, the funnel and screen revenue, §8.8.2), right after
  the re-read ledger windows; daily rows stay "Tahmini" until the month close anyway. Never run `adapty apps get` where its output is kept: it prints
  the app's `sdk_key` and `secret_key`.
- List the authorized agents in Ayarlar (Growth Analyst until the planned Pazarlama Yöneticisi agent exists).
- First setup: areas, this month's budgets, the return target; the first manual expenses; exchange rates for any non-USD
  amount.
- **Done 2026-11-28 18:33Z:** the owner approved ("Evet, ekle") the role-file rule for the device agents, and it is
  installed in both device agents' role files (section "Finans setup tasks (board, 2026-11-28)"): (1) run only the
  single command the task gives, exactly as written, and only when it is the fixed growth-pull tool
  (`node ~/growth-pull/growth-pull.mjs …`); a task with another command or several commands is not run and is reported
  to the PM; (2) write only the output's last line or the error code as a comment, then close the task; (3) never open,
  copy or print growth-pull's or Finance's key and config files; (4) never write any value into a task, comment or
  chat. The server's fixed task texts (setup, re-check and deactivate; §7.4, §7.5) must therefore: open the description
  with a line saying the task comes from Finance ("Bu görev Finans › Kaynaklar ekranından sahibin isteğiyle açıldı.",
  or an equivalent first line for re-check and deactivate); carry exactly one command, in the form
  `node ~/growth-pull/growth-pull.mjs <subcommand> …`; and, for the setup task, use a title that starts with
  "Finans kurulumu:" (re-check and deactivate titles start with "Finans" too).
- Approve every go-live (plan §12); decide later what happens to the agents' existing Adapty keys (plan §11 item 12: they
  stay for now).

### 13.3 Choices the owner did not confirm

Choices made in this document (each can be changed before its phase is built):

1. **Forecast with late data** counts the remaining days from the area's last data day, so undelivered days are projected
   at the pace (area B becomes 2.656,67 $ "Aşacak"; the total 8.096,67 $ with two areas over). Alternative: count missing
   days as zero (the drafts' 2.490 $ and 7.930 $).
2. **"Altında"** = forecast below 80% of the plan.
3. **Fill day** = the first day the projected cumulative spend reaches the plan (30 Nov; drafts 29 Nov).
4. **Carry-over**: a month without an approved budget uses the area's latest approved budget (the drafts' rule).
5. **Owner budgets are approved directly**; cards are for marketing deciders' requests.
6. **Verdict between day 30 and day 59**: stays "Erken" until a 60-day value exists, so a campaign's first verdict
   comes after 60 days (the drafts show one at day 30: "hüküm 21 gün sonra"). The §11 item 3 thresholds are unchanged;
   the plan has no rule for that window, and showing a verdict there would need a projection the plan does not define.
   **Confirmed by the owner on 2026-11-28** ("Evet, Erken kalsın"): the first verdict comes at day 60.
7. **Paperclip campaigns** use the same verdict rule (Black Friday is "Erken" at 4 days) and pay back on total revenue
   (day 1); the campaign's own target is shown next to it.
8. **Payback day** = the interpolated day rounded up (23 / 26 / 7).
9. **Weak steps** by the strict plan rule (two steps each for ABD and Türkiye).
10. **Expected effect** = increase × the spend-weighted 60-day ratio of the selected campaigns without brand-search
    campaigns, rounded to 100 $ (2.600 $).
11. **Agent cost** never counts against an area budget; it appears only in campaign views (Kreatif counts 70 $ of Black
    Friday, not 230 $).
12. **Campaign agent cost** counts tasks linked directly to the campaign (no sub-tasks), including tasks the viewer may
    not open.
13. **Revenue rows have no country** (Adapty splits one dimension per request and has no period filter, so period ×
    country would take one call per country). Ledger rows are day × kind × acquisition; the store tax is derived per
    country (`segmentation: "country"`) and only the day's exact total is spread over those rows by each row's own
    estimate (§8.8.2), so the day's tax, commission, refunds and customers paid match Adapty exactly while one row's
    tax-versus-commission split is an estimate. Getiri's per-country subscribers and 60-day values stay empty unless
    `cohortCountrySplit` is switched on (more requests, phase 2). As built in phase 2: the flag is not implemented,
    because the cohort table has no country column and the schema is final, so they stay empty (§8.8.3); per-country
    paid subscribers show only where `new_paid_by_install` rows carry a country.
14. **"Şimdiye dek gelir"** in the total picture = first payments booked in the month (`Activation`, trial conversions
    included), until cohort data extends it: phase 2 reads each campaign's cohort with one call per campaign
    (`pullAdaptyCampaignCohorts`, §8.8.2). As built in phase 2: no extension is defined in §4.6, so it stays the first
    payments booked in the month.
15. **Lost subscribers** = Adapty's own `subscriptions_expired` chart (`expired_subscribers`), not start + gained − end;
    the reconciliation line "Geri dönen ve diğer" = end − (start + gained − lost) closes the movement (§4.2). Decided
    2026-11-28 after Phase 0 measured that start + gained − lost does not give the end (returning subscribers, refunded
    subscriptions taken out of past days).
16. **Month comparison** against the same days of the previous month.
17. **AI cost** is not split by product (shared costs).
18. **"Dene"** shows one read (customers paid, after commission, net), made of two requests (`revenue`, then
    `refund_money`, §8.8.7).
19. **Times**: server pull 07:00 finance time; device push 05:00 UTC; "Gecikti" after 36 hours.
20. **Paused companies keep pulling** (only archived companies stop).
21. **Stop-card cooldown** of 14 days after "Devam et" (from the drafts' "14 gün sonra yeniden ölçülür").
22. **Connection requests** may come from authorized agents and from a source's bound device agent only.
23. **Direct budget changes** only for the current or a later month.
24. **Activity rows carry no amounts or names** (stricter than other fork modules, because agents read company activity).
25. **Invoices** use the generic asset upload and read routes (§13.4).
26. **Month views end at yesterday** (`asOfDay`); today's partial data is never shown.
27. **Phase 3**: prior-period adjustments are dated the first day of the first open month; cash payout lags (store 34 days
    after month end, in-app ads on day 21 two months later); the long-term forecast uses the campaign's own multipliers,
    falls back to the product's, needs 180 days of history and has no annual-renewal model. As built in round 14:
    every one of these; a month's cash inflows are the payouts dated in it (so with the defaults both come from M−2),
    and the 12-month expectation is always the forecast `r60 × m(365)`, never the measured 365-day point (§6.5).
    Superseded for in-app ads by the owner's decision of 2026-12-01 (§8.10.6): day 21 of the **next** month
    (`inAppAdsPayoutMonthsLater` default 1), so with the defaults a month's in-app ad payout comes from M−1.
28. **Setup details**: the fixed task text (§7.4.2), setup expiry after 7 days (only for setups that have not
    activated, round 5), the per-IP (60/min) and per-key (120/hour) limits, the 2 MB device body limit, the 10-minute
    rotation grace.
29. **Schema safety**: "exactly one of area or campaign" on a budget is enforced by the service, while the database
    CHECK allows none (`<= 1`) so a company deletion cannot trip over cascade ordering (§2.2). Rows that exist only
    through a parent (`business_campaigns`, `business_source_keys` and `business_device_setups` under their source; a
    decision link under its interaction) cascade with that parent; every optional link is `SET NULL`.
30. **Host tasks of finance cards are unassigned** (§10.1), so no agent spends a run on them; agents read outcomes
    through the finance routes.
31. **Device requests refuse mixed credentials** (`Authorization`, `Cookie` or `Origin` with the signature, §9.4).
32. **Key rotation while Finance is off: decided 2026-11-29 (round 6, decision 1).** Rotation works while Finance is
    off, so turning Finance off refuses only device batches: `BUSINESS_DEVICE_MODULE_GATED_ROUTES` (`device-auth.ts`)
    is `["ingest"]`, and rotate's OpenAPI 409 list no longer names `business_finance_disabled` (§9.4 step 11, §9.7).
33. **"Tekrar kontrol et" during a re-setup: decided 2026-11-29 (round 6, decision 2).** While a re-setup's open setup
    has not activated its key, the source card offers no "Tekrar kontrol et": it says a new setup runs (and, while the
    old key sends, that the connection keeps sending until the new key passes its check) and links to the setup page,
    where the new key is checked (§11.1). The server's target rule is unchanged (§6.2.6); while the re-setup runs, no
    screen offers a re-check of the old key (for example to repair the timer after a Node upgrade) until the re-setup
    activates (its key replaces the old one) or ends; a first setup's failed check is still re-checked from the card
    (§7.4.4).
34. **Cancel on an activated setup: decided 2026-11-29 (round 6, decision 3).** The cancel route answers 409
    `device_setup_wrong_state` (`details.status: "active"`) and changes nothing; "Bağlantıyı kes" stops a working key
    (§7.5). The screen never offers cancel there; a page that still sends it (a stale view) shows the code's existing
    text, "Kurulum bu adıma henüz gelmedi.", which does not fit this case (a better text or a route to "Bağlantıyı
    kes" is left to the UI). Phase 1b's polish gave the stale case its own text (§11.1, Kaynaklar).

Decisions on round 7's open items, taken by the orchestrator on 2026-11-29 and built in round 8 (phase 1b):

35. **`GET /access` settles ended cards first** (decision 1), like `GET /budgets` and `GET /summary` (§6.2.1, §10.6).
36. **Budget writers lock the area row** (decision 2): the direct approval, drafts, budget requests, overrun cards, the
    card answer hook and the month copy take `loadBusinessArea(tx, companyId, areaId, { forUpdate: true })` after the
    area-and-month advisory lock; the first four refuse an archived area with `assertBusinessAreaOpen`, the hook keeps
    such an approval as an answer only and the copy skips the area (§6.3.5).
37. **One rule for "the reason has numbers"** (decision 3): one shared helper with Unicode `\p{N}` decides it for
    drafts, budget requests and connection-request reasons (H2).
38. **One per-area month loader** (decision 4): `loadBusinessBudgetMonth` feeds Bütçe and the overrun card;
    `decision-cards.ts` uses it instead of its own loader (§6.3.5, §10.3).
39. **One live area per channel and product** (decision 5): a second one answers 409 `area_channel_product_taken`
    (shared `errors.ts` and a screen text; §6.3.1).
40. **Product names for non-owners** (decision 6): `GET /areas` and `GET /budgets` never name a project the viewer
    could not read in the company; owners see every name (§5.2).
41. **Freshness and attention links** (decision 7): freshness rows carry `mode` and, for manual sources, `reminders`;
    a missing invoice links to `finance/entries?new=expense&recurringKey=<key>` and estimated rates to
    `finance/entries?estimated=1`, which Kayıtlar reads (§4.1.4, §6.3.4, §11.1). Round 9 (review #16) narrowed the rate
    link to `finance/entries?fxEstimated=1`, the rows priced with a last-known rate only.
42. **Manual cards on Kaynaklar** (decision 8) do not count replacements of Adapty or Apple rows as manual entries
    (§11.1).
43. **Required fields** (decision 9): `certainty` on the summary and `comparison` on every company row (null while the
    month has no day or Finance is off) are required now that the screens ship, and Tüm şirketler's card caption uses
    the comparison (§6.3.4, §6.3.7, §11.1).
44. **Ayarlar links to Kurulum** while setup steps remain (decision 10, §11.1).
45. **Attention texts in the UI language** (decision 11): the screen words each item from its `kind` and `params` in
    Turkish or English; the server's Turkish text stays only as a fallback (§4.1.4, §11.3).

Decisions on the phase-1b review, taken by the orchestrator on 2026-11-29 and built in round 9:

46. **An open card's host task stays, and a stale request recovers** (decision A). (1) While a finance card's link is
    open, deleting its host task is refused with 409 `business_finance_card_open` for every actor; (2) closing or
    cancelling it (a status change, or a review approval that closes it) is for the company's owners and the local
    board only, 403 `business_finance_card_owner_required` for everyone else, agents included (§10.1); (3) an area
    budget still `requested` with no open link goes back to a draft on the next finance read, written as
    `business_finance.budget_request_closed` with `stale: true`, and no longer blocks the area's archive (§6.3.1,
    §10.6).
47. **Earlier ad spend joins a new area** (decision B). Creating an area (by hand or by the template) or moving one
    onto another channel or product attaches the company's unassigned ad spend of that channel and product in the
    same transaction, under the sources' batch locks; and the budget loader counts the unassigned rows of a channel
    and product that only one live area holds, so Bütçe, the access count, the summaries and the cards never
    undercount an area (§4.3, §6.3.1, §6.3.5, §6.6.6).
48. **The all-companies cap comes after the owner checks** (decision C): companies are checked in name order and the
    read stops once 50 have passed (§6.3.7).

Review fixes built in round 9, each recorded where it applies: an agent draft's targets reach the card (#6, §6.3.5,
§10.2); a low-trust run reads as role `none` (#9, §5.1, §5.2); the `entries` child is named "Diğer kayıtlar" (#10,
§6.3.5); a fresh "no" is left to the answer hook for 2 minutes (#14, §10.6); an approved overrun card's budget is no
earlier request (#15, §4.8, §6.3.6); `fxEstimatedOnly` and the narrower rate link (#16, §4.1.4, §6.3.2); and the
screens' fixes #4, #5, #7, #8, #18–#24 (§11.1, §10.7).

Choices made while building phase 1b (round 7, 2026-11-29), each recorded where it applies: a default area key from
the cleaned name and a wider template skip rule, private projects left out of the template, extra delete refusals, the
`PATCH` channel rule, idempotent archive and no plan on an archived area (§6.3.1); the whole calendar month in
Kayıtlar with AI rows to yesterday, the totals' meaning, the manual and internal source filters, uncoded 400s for the
invoice type and `adjustsMonth`, closed-month booking, "Kesin" without an attachment, the void response and
inheritance, the generalized recompute and the currency lock (§3.5, §6.3.2, §6.3.3); archived areas with spend on
Bütçe, the children rules, the direct approval's note and no-op, settle-on-read on the direct approval too, campaign
drafts, past-month drafts refused (§6.3.5); one-transaction cards, the run check for agent openers, a returning
request superseding another draft, the overrun `applied` rule and carried-over plans, campaign budget requests refused
until phase 2, connection requests only for a stored `connected` source (§10); the all-companies listing, its 50 cap
(before the checks in round 7, after them since decision C) and its default month (§6.3.7); and the screens'
resolutions of the drafts (§11.4 #54–66).

Decisions on round 10's open items (phase 2), taken by the orchestrator on 2026-11-29 and built in round 11:

49. **Money stays canonical** (decision 1): amounts keep the 7-decimal cents form of §3.1 (`"300000.0000000"`), and the
    response-edge normalizer keeps every finance response canonical, on every finance router (§3.1). The phase-1b note
    asking for trimmed strings is withdrawn.
50. **The screen revenue pull is built** (decision 2): Adapty analytics per `adapty_screen` campaign with the money
    settings' screen filters, inside the returns reads' claim budget and spacing, written as `screen_revenue_net` and
    `screen_revenue_gross` through the batch writer, only for campaigns whose money settings name screens and never
    without a connected Adapty source (§8.8.2).
51. **Rows are re-linked to their campaign** (decision 3): when an ad campaign row is created or mapped, or its
    attribution key changes, the cohort and measure rows with no campaign that carry its key are linked in the same
    transaction; after a key change the rows written under the old key are no longer counted for the campaign, so
    nothing counts twice, and a test proves it (§6.6.6). As built, the old value's rows are unlinked (kept, linked to
    no campaign, for every install day) rather than removed or zeroed; the next pull reads the campaign's days again
    under the new value.
52. **Stop cards go to the marketing deciders** (decision 4): the deciders of the room that decides marketing, the
    people with marketing-decider access; area-room routing is not used for stop cards in this version (§10.4).
53. **The stop card's monthly clause uses the last 30 days of spend** (decision 5), not the month to date
    (`last30SpendCents`, §10.4).
54. **Owners' finance cards get their own group in the Decision Center** (decision 6): "Sahip kararları" ("Owner
    decisions") in its lists, rail and room filter, instead of "Odaya yönlenmemiş"; a small, fork-marked change (§10.7).
55. **A budget request's campaigns stay optional** (decision 7) on the server; the dialog suggests ticking them (§6.3.5,
    §11.1).
56. **Tests assume `returns` and `campaignMoney` on** (decision 8); the "later phase hidden" tests target `monthClose`,
    `cash` and `longTerm` (§2.4.6).

Choices made while building phase 2 (round 10, 2026-11-29), each recorded where it applies: the returns reads ride the
source's claim and budget, with in-memory day progress, durable markers and a loop guard, and no deadline or cursor of
their own (§8.3); the re-read windows (cohorts to day 61, the funnel's last 30 days), the campaigns read (`apple_ads`
or an owner-set key, unique and readable) and zero rows for cohort days without a segment and for listed campaigns in
the funnel, with the app's `installs` as the funnel's marker (§2.3.7, §4.7, §8.8.2); the batch writer's `replaces` and
scoped metrics (§6.6.4); `cohortCountrySplit` not implemented (§8.8.3); the Getiri rows, their order and summary, the
ad row's area from its newest spend row, cost to date for Paperclip rows, `totalMethodVerdict` waiting until day 60,
`areaId` as a filter, product names hidden from non-owners, the detail settling first (§4.6, §6.4); `GET /campaigns` for
ad campaigns only and its order, `PATCH`'s extra codes and the move of a campaign's spend rows, `attributionKey` for
owners only (§6.4); `unmapped_spend` linking Bütçe (§4.1.4); the canonical money form at the response edge (§3.1); the
ad-channel product rule without `other` (§6.3.1); the stop card's texts (`verdict_days`, the subscriber variants, the
host task title without the campaign name, the card's month), the 14-day wait after "Devam et" only, the money block's
stop variant (§10.4, §6.3.6); `history` over 12 months and 50 rows with superseded requests, the area's stored rows as
the actual spend (§4.8, §6.3.5); linked ad spend in a Paperclip campaign's cost but not its budget use, the revenue
days and the delivered-day rule, null ratios before data, a screen unlinked rather than deleted and one campaign per
screen, the target on every live budget row, archived campaigns editable, manual lines without vendor or note and agent
lines per agent (§2.3.3, §2.3.4, §4.9, §6.4); and the screens' resolutions of the drafts (§11.4 #67–75).

Choices made while filling round 11's gaps (round 12, 2026-11-29), each recorded where it applies: a campaign's own
budget card goes to the owners with no expected effect, its host task title names the product only, and a finished or
cancelled campaign that is not archived can still be budgeted and requested (§6.3.5, §10.2); every new campaign row
takes the campaign's target (§2.3.3); an approval that meets an archived or deleted campaign, or a request whose
subject row is gone, is kept as an answer only (§10.6); Bütçe's children verdicts come from Getiri's own loaders and
are read as of the last complete day (§6.3.5); the `stop_card` items list every open card in any month and the needed
ones for the current month only, and a campaign answered "Durdur" never gets a "needs a card" item, even if it keeps
spending (§4.1.4); `unmapped_spend` links Getiri's mapping list (§4.1.4).

Decisions on the phase-2 review (22 findings), taken by the orchestrator on 2026-11-29 and built in round 13 (the other
findings were fixed without a decision, each recorded where it applies; #12's server side came last, in a late change
of the same round, with the card openers settling first):

57. **Source names follow the product read rule** (decision A): on Getiri a viewer who is not an owner, agents
    included, gets each automatic source of a product they may not read under its service's label only; the room's table
    names such a product "görme iznin olmayan bir ürün". The money block keeps the product name for the card's own
    deciders, who are its only readers besides the owners (§5.2, §6.3.6, §11.1).
58. **The deciders of a card on a private product see it** (decision B): explicit read grants on the private host task
    for the route's deciders and the active owners, at card creation and restored on read (§10.1, §10.6).
59. **Getiri shows the end of a "Devam et" wait** (decision C): the row's `decision.reopenAfter`, cleared once the wait
    is over; no stop card is offered before it (§6.4, §10.4, §11.1).
60. **An owner's re-pull and a corrected screen filter re-read returns data** (decision D): durable through the resend
    row's `requestedAt`, the screen's `mapped_at` and the writer's read marks, without a schema change (§8.8.2,
    §6.6.6).
61. **A campaign target can be saved before its budget** (decision E): on a target-only row that the first budget row
    takes (§2.3.3, §6.4).
62. **An attribution key the pull cannot read is refused** (decision F): 422 `attribution_key_invalid`, nothing changed
    or unlinked (§6.1, §6.4).

Decisions on round 14's open items (phase 3), taken by the orchestrator on 2026-11-29 and built in round 15:

63. **Phase 3 ships with this build** (decision 1): `monthClose`, `cash` and `longTerm` stay on (§2.4.6).
64. **A long-term Adapty read never stops the daily feed** (decision 2): the long-term request bodies are not verified
    against the account (§13.4), so a failure or an unknown shape in those reads changes neither the Adapty source's
    status nor its failure count or deadline; it is recorded for the long-term view only ("doğrulanmadı / okunamadı":
    the view's `reads` and the page's notice; §6.5, §8.8.2, §11.1).
65. **`PATCH /campaigns` takes the month lock** (decision 3), shared, like every other ledger writer, before it moves
    rows (§6.4, §6.5).
66. **A store report for a closed month books its difference** (decision 4) as a prior-period adjustment in the first
    open month, like a changed row (§6.6.6 step 9).
67. **`PUT /settings` merges a partial `cashSettings`** (decision 5) into the stored one instead of resetting the
    missing keys (§2.3.1, §6.2.2).
68. **Every refusal of the cash and month-close routes carries a code** (decision 6) from
    `BUSINESS_FINANCE_ERROR_CODES`, with Turkish and English texts for the new codes `invalid_body` and
    `cash_balance_day_out_of_range` (§6.1); upstream's plain 401, its company-access 403 and the JSON parser's 400,
    which come before every route's own checks, stay as they are.
69. **The phase-3 view fields are required** (decision 7): the optional shared fields the server always sends
    (`BusinessMonthClose.closeBlocker` and `reopenBlocker`, the added `BusinessCashView` and `BusinessLongTermView`
    fields) become required (§6.5).
70. **Getiri's top spend tile agrees with the total picture** (decision 8): it names campaign-linked ad spend as such
    and shows the unlinked ad spend with a note (§11.1, §11.4 #84).
71. **The room table's "hazırlık" mark is corrected** (decision 9) now that a Paperclip campaign's cost includes its
    linked ad spend (§11.1).
72. **An AppsFlyer app id cannot be corrected** (§8.9.2): it is immutable by owner decision, and a source of a product
    cannot be added twice, so a mistyped id (found by "Dene" as `app_not_found`) needs a developer or a later
    "remove an unused source" action. The column names, the media-source values behind each channel and the redirect
    host are unverified until the first real "Dene" (§8.9.1, §8.9.4).

Choices made while building AdMob and DigitalOcean (2026-12-01, §8.10, §8.11) that the owner did not confirm (the two
owner decisions of 2026-12-01, the one-month in-app payout and the split by DigitalOcean project, are not among them):

73. **One DigitalOcean source per company** (§8.11.2): a partial unique index; its product is optional ("Ortak" without
    one). Companies that share a DigitalOcean account each add their own source with their own project names and paste
    the same token.
74. **Project names are typed at add and editable** (`PATCH`, §6.2.4): new names clear the stored "Dene" and, since the
    review fixes, pause a working source until "Dene" sees them and the owner activates it again; its whole history is
    then read again with the new names (`resend_from` moves back to `backfill_from`).
75. **A strict "Dene"** (§8.11.3): every chosen name must appear among the project names of the latest invoiced period's
    items or the preview's, else `project_not_found` with the names seen; a project newer than the last invoice passes
    only once the preview is readable and carries it.
76. **The `preview` keyword** (§8.11.1, §8.11.4): the preview's items are read as `/v2/customers/my/invoices/preview`, the
    billing reference's sentence; a 404 or 400 means "no estimate yet", tried again at most once a UTC day per source
    (process memory), and this month's row then comes with the invoice.
77. **A month whose chosen items sum below zero is booked as 0** (a credit larger than the usage; servers are an
    expense), and items without a project are booked by no source ("Dene" counts them as `unassignedItems`).
78. **Covered invoices read as handled** (§8.11.5): the month close lists the replaced `servers:` key `dismissed: true`
    and never blocks on it, and the manual expenses card, Genel bakış's freshness line and the attention list stop
    reminding; only that key, so every other recurring server invoice keeps reminding.
79. **The close does not wait for the DigitalOcean invoice** (the design note's default, its §4 question 9): a month
    closed on the preview's estimate takes the invoice's difference as a prior-period adjustment (§8.11.6).
80. **AdMob reads the AdMob Network report only** (no mediation report, §8.10.1), in the account currency (priced in USD
    at the owner's typed rates) and in Los Angeles days, the zone AdMob finalizes and pays in, whatever the account's
    reporting zone (§8.10.8). Its app id is immutable like AppsFlyer's (item 72).
81. **The pending Google sign-ins live in process memory** (§8.10.2: single use, 10 minutes, at most 3 a person and
    200 in all): a restart
    forgets them (the owner presses "Google'a bağlan" again), and two server processes would not share them (the fork
    runs one). The consent asks for `admob.report` only, the narrower scope.
82. **A manual in-app entry without a product is not refused** on a covered day (`source_covers_entry` needs the AdMob
    source's product), and since the review fixes activation lists such rows only at the first activation (in-app
    income typed before AdMob had a product); once the source holds data, a row without a product is another network's,
    so a new Google consent never asks to void it (§8.10.5).
83. **A DigitalOcean connection request finds the company's one source** (§7.6): since the review fixes the
    `source_already_connected` check looks up the company's DigitalOcean source whatever product the request names, or
    none, so nobody asks for it again once it works.
84. **The scope probe** (§8.11.3, design note §4 question 7): "Dene" refuses a DigitalOcean token that can list
    Droplets (`scope_too_broad`), so only a Custom Scopes token passes.
85. **The replaced invoice defaults to `servers:digitalocean`** and activation asks to void the overlapping manual
    history instead of keeping both (design note §4 question 8; §8.11.5).
86. **A disconnected AdMob or DigitalOcean source keeps covering what it holds** (§6.3.2, review fixes): from the earlier
    of `backfill_from` and its first row through its `last_data_day` (DigitalOcean: that month), so nothing it booked is
    typed again, while later days are the owner's to type; and the pull reads nothing before `backfill_from` (§8.4).

Choices made while building phase 3 (round 14, 2026-11-29), each recorded where it applies: one company month lock that
every ledger writer takes shared and the close, the reopen and a dismissal exclusive, with one lock order (§6.5); a
source owes the days from its first data day, and a re-read or unread day is missing (§6.5); "Tahmini" counts a final
replacement as the estimate it replaced, and close adjustments come only from store reports (§6.5); exchange-rate and
close adjustments are booked in USD with no source, so they never wait for a batch's source row (§3.5, §6.5);
adjustments from the batch writer are priced with their booking day's rate, and a new key of a closed month gets a zero
placeholder row there (§6.6.6); a reopen folds the system's adjustments back into their rows and voids them, and an
owner's void of an adjustment does not count against a re-send (§6.5, §6.6.6); a payout source owes a report every month
it closes (§6.5); `reminder_dismissed` logs the category, not the recurring key, and `cash_balance_set` sits on the
settings row (§12.1); the close's `month_closed` and `fx_rate_missing`, and a reopen of an open month answering 200
(§6.5); the cash view's payouts dated in the month, the projected months, the proposal scenario's pending budgets and
the balance at the start of its day (§6.5); the long-term rows (the month's ad campaigns with spend), the campaign's
own multiplier over spend days only, the product's over every install day, no minimum sample, measured points over the
whole history, `expected12` always the forecast, and the extra reasons `no_ratio60` and `no_multiplier` (§6.5); the
long-term reads in calendar-month chunks, read once per age, starting two days inside the writer's floor, with the
app's read as a cohort item without a campaign key and asking 60 days too (§8.8.2); and the screens' resolutions of the
drafts (§11.4 #76–84): the payout-day editor on Nakit, not Ayarlar; Nakit's month switch of this month and the two after
it; the other scenario's figures read from the same view; the long-term page's one request.

Notes marked "decided in the build, 2026-11-28" (§1.4, §4, §5, §6, §7.2, §8, §11, §12.5) are choices of the same kind,
made while building phase 1a.

Binding build decisions of 2026-11-28 that the owner has not reviewed one by one either: device-signed requests instead of
a bearer push token (`business_source_keys` replaces `business_source_tokens`); "owner" excluded admins and instance
admins (changed by the owner on 2026-12-03: an admin member is an owner, see the conventions at the top); budget cards go to the owners explicitly, not by room routing; agents only draft budget requests; key entry uses
the company vault with a system binding; one migration with every table; the all-companies page lists owned companies;
no per-source commission-rate override for the Small Business Program (an override would count the correction twice
once Adapty recalculates): the rate is fixed at the source by the owner's Adapty setting (§13.2), and the owner's
"re-pull from a day" action (`POST /sources/:id/resend`, moved from phase 3 to phase 1a, §6.2.5) re-reads the corrected
days through the batch writer's update-in-place with history: a server pull re-reads from that day itself, and a device
source gets the day back as `resumeFromDay` and sends it again. The server decisions on the kit's proposals (posted on
VPN-1299, contract revisions 4 to 6; built in round 4): a check accepts nullish scope fields and a failed read; a working
source can be checked again, where a failed read is only a warning and wider roles or another account count stop the
key; a provider key serves one source per company (409 `device_provider_key_in_use`); a rotation's new key takes over
its setup; every check answer carries `keyState`; `device_key_pending` writes no rejection row; and the ingest answer's
`window` repeats the request's exactly (§9). The decisions of the phase-1a review, built in round 5 (2026-11-29): a
device batch that skips owed days opens the re-read (D1, §6.6.8); a source a failed re-check stopped reads Hata (D2,
§7.2); an accepted device batch clears a read warning (D3); one copy of the 88-day floor (D4, `device-history.ts`);
activation refuses a designated key that was deleted, archived or disabled (D5, §6.2.5); an activated setup never
expires (D6, §7.4.5); the card says whether the stored test is of the key's current vault version (D7) and names the
device's last check, and the setup view names its re-check task (D8, §6.2.4, §6.2.6). The ten decisions on round 5's
open items, built in round 6 (2026-11-29): a device key rotates while Finance is off (1, §9.7); no card re-check while
a re-setup has not activated (2, §11.1); cancel refuses an activated setup (3, §7.5); a device batch names up to 5,000
campaigns and every count over a cap is a coded 422 (4, §6.6.9); the batch writer moves the setup before the key's
`last_used_at` (5, §9.7); a system-opened gap's unread days count neither in coverage nor in backfill progress while
it is re-read (6, §7.2); activation refuses a key bound anywhere else or no longer bound to its source (7, §6.2.5); a
typed name that cleans to empty answers 422 `source_name_invalid` (8, §6.2.4); the view fields `recheckTask`,
`secret.testedVersionMatches` and `device.lastCheck` are required (9, §6.2.4, §6.2.6); and owners see the "Finans bu
şirkette kapalı" notice on Kaynaklar and both setup pages, which poll nothing that waits for the switch (10, §11.1).

### 13.4 Not verified

- **AdMob (2026-12-01, §8.10.8).** No Google or AdMob endpoint was called. Unverified: the report's exact JSON (an
  array of header, rows and footer, as documented), `displayLabel` on `APP`, Google's PKCE on a web client, whether
  AdMob scopes show an unverified-app screen, a consent screen left in Testing (tokens die in 7 days), and how an
  account's reporting zone other than Los Angeles relates to its app reports (finalized earnings are Los Angeles').
- **DigitalOcean (2026-12-01, §8.11.8).** No DigitalOcean API was called. Unverified: the `preview` keyword (and whether
  the preview's own uuid would work instead), what an item without a project looks like, the status `/v2/droplets`
  answers for a token without `droplet:read`, the billing months' zone (UTC assumed), what a top-up invoice's items
  carry, and what an invoice's amounts include (taxes, credits).
- **Provider menu paths in the connection guides (2026-11-30, §7.7).** The guides reuse the repository's texts and add
  nothing a provider was not already said to show. Not checked against the live provider screens: who may create an
  Adapty API key (the guide says "someone who can open the app's App settings"; Adapty's role names are not in the
  repository) and Adapty's "App settings › API keys" path (from §7.3); Apple Ads' "Hesap Ayarları › Kullanıcı
  Yönetimi", the API tab and that an account admin adds the read-only user (from the device flow and the agent
  permissions catalog, `packages/shared/src/agent-integrations.ts`); AppsFlyer's Security Center in the account menu at
  the top right and its "AppsFlyer API tokens" section (from that catalog), and that only admins create tokens (S3 of
  §8.9.1, a search excerpt).

- **Now verified (Phase 0 part A, VPN-1294 and VPN-1295, measured in the account on 2026-11-28):** `data.revenue` is
  gross (tax included), `data.proceeds` is after store commission and `data.net_revenue` is after commission and tax,
  all in USD (Adapty converts). Refunds are already deducted in all three on the refund day (a day can be negative), so
  `refund_money` is never subtracted again; customers paid = `revenue` + `refund_money.revenue`. There is no tax or
  commission field: both are derived per country (§3, §4.1). `period` segments: `Activation` (the first payment, trial
  conversions included) and `Renewal 1` … `Renewals 6+`; there is no `period` filter, so period × country takes one
  call per country. `attribution_status`: `non_organic` is from ads, `organic` and `No Data` are without ads
  (`attribution_source: apple_search_ads` alone is not enough). `attribution_campaign` carries the Apple Ads campaign
  id, with no name and no spend (`business_campaigns.attribution_key` = that id). The `cohort` endpoint takes an
  `attribution_campaign` filter (one call per campaign) and returns `revenue_usd`, `proceeds_usd` and
  `net_revenue_usd` whatever `accounting_type`; a day-N value is final N full days after install. Funnel steps come
  from the `funnel` endpoint with `segmentation: "attribution_campaign"`; `date_type: profile_install_date` changes
  nothing in analytics charts. Country codes are upper case; numbers are in `data.common`; the top-level `value` of
  `subscriptions_active` is the last day, not a sum; start + gained − lost does not give the end (returning
  subscribers, refunds; §4.2). Every Phase 0 call answered 200 with calls at least 0.65 s apart per app, so the 550 ms
  spacing stays.
- **Still not verified on the Adapty side:** a live 429. Adapty's docs say a 429 carries no `Retry-After`, and Phase 0
  saw none (no call was limited), so the provider waits 2 seconds once inside the claim and then lets the scheduler back
  off (§8.8.5); a `Retry-After` that does come is still honoured. Also unverified: response sizes, which size the 2 MB
  cap and the 31-day chunk; the point's number key `y` (another key fails the window with `response_shape`, never
  wrong numbers); why one app's API revenue runs a few percent above Adapty's webhook totals (weekly renewals; a
  read-only comparison is running); the Small Business Program recalculation and the re-pull after it (§13.2). The
  provider was rebuilt on the Phase 0 facts in round 2 (§8.8) and runs only against synthetic answers in their shapes;
  it has not called Adapty yet.
- **Not verified against the account: the long-term Adapty request bodies** (phase 3, §8.8.2). Phase 0 measured the
  cohort endpoint with an `attribution_campaign` filter and `renewal_days` up to 60 only. The long-term reads send
  `renewal_days` [60, 120, 180, 270, 365], and the app's read sends a cohort call without `attribution_campaign`; both
  are built and tested against synthetic answers only. Decision 2 of round 15 keeps a failure or an unknown shape there
  out of the source's status, failure count and deadline, so the daily P&L feed cannot stop on them; the long-term
  view's `reads` says "doğrulanmadı" (`unverified`) until a long-term read succeeds and "okunamadı" (`failed`) while the
  latest one failed (§6.5, §8.8.2). Go-live: one read-only call per body with a key
  made for the check (the owner's go-ahead, §13.2), before relying on the long-term page.
- The Mac Fleet lease proof: verified in round 2 by reading `environmentService.acquireLease` and in the device-setup
  test on embedded Postgres (a resumed reusable lease gets a new `active` row with the new run id), not on a live Mac
  Fleet run (§7.4.3).
- **Now verified (phase 1b, round 7, 2026-11-29, embedded Postgres in `business-finance-decision-cards.test.ts`):**
  `createRoutedDecisionCard` and `issueThreadInteractionService.create` run correctly inside the caller's transaction
  (the interaction service nests a savepoint) and roll back with it, so §10.1's compensation path is not built; and the
  Decision Center (`decisionRoutingService.center`) lists a finance card in a company without rooms, where the owner
  answers it.
- Telemetry (AGENTS.md §5 rule 7, H11): `createRoutedDecisionCard` → `issueThreadInteractionService.create` emits
  upstream's "interaction created" event. It carries only the interaction kind and no finance data, but it is an event
  from a finance code path; the privacy reviewer should confirm that this is acceptable.
- The card helper publishes its two upstream live events before the card transaction commits, so a rolled-back card
  can leave a stale live event on open screens until they refetch.
- A `local_trusted` company without an owner membership row: `activeOwnerUserIds` is empty, so a finance card has no
  deciders and only the local board can answer it (it skips the route check). Not tested.
- Cards do not expire at their 24-hour deadline (upstream behaviour); settle-on-read sees an expiry only once upstream
  expires, supersedes or withdraws the interaction or the host task closes.
- An agent's budget activity row carries `req.actor.runId` (`activity_log.run_id` references `heartbeat_runs`): a real
  run token is fine, a stale run id would make the write fail. The budget tests use agent keys without a run.
- Phase 1b screens were checked in jsdom only: no browser run at desktop or phone width yet (an exit criterion).
- The fx recompute's guard (skip a row whose revision changed or that was voided meanwhile) is defensive and has no test
  of its own.
- The production secret provider (`local_encrypted` or AWS; with AWS, `create` and `rotate` write remotely inside the
  connect transaction).
- `TRUST_PROXY` in production: without it every device shares Caddy's address in the per-IP limiter (harmless at two
  devices).
- Which UI shell production uses for the costs-row rename (`Sidebar.tsx` with the fork key, or the upstream
  `Sidebar.production.tsx`, which hard-codes "Costs").
- Invoice privacy: the generic asset content route lets any company reader with an asset id read a non-task asset
  (`server/src/services/asset-content-access.ts`); finance returns asset ids only to owners. Hardening option: a
  finance-owned read route.
- Agents and the vault: agents can list secret names through `GET /secrets/catalog` (filtered by §12.3: a secret
  Finance created is left out, while a vault secret the owner picked carries no Finance marker and stays listed) and
  can bind a secret through their own configuration edit where policy allows; the pull and "Dene" refuse a secret bound
  anywhere else (`secret_shared`), and since round 6 activation does too (409 `business_finance_secret_shared`), but
  the vault does not prevent the binding (by convention, not enforcement).
- Claude subscription fees: whether subscription-covered runs carry a cost in `cost_events`; if they do not, the owner
  enters the subscription fee as a `subscriptions` row; if they do, it must not be entered twice.
- A body over the global 10 MB JSON limit may end as a 500 before the device route's own 413 check (inferred from the
  error handler, not run).
- Left open by round 9 (the phase-1b review, 2026-11-29):
  - The host-task guards cover the issue routes' delete, status change and review approval only. A tree-control cancel
    hold (`POST /api/issues/:id/tree-holds` with mode `cancel`, board-only, with no owner check) and other system
    paths that move a task to `done` or `cancelled` through the issue service can still end an open card without an
    owner; guarding them needs an edit in `server/src/routes/issue-tree-control.ts` or the issue service. **Fixed in
    round 10 for the tree-control cancel** (`assertFinanceCardTreeCancellable`, §10.1); other system paths through the
    issue service stay unguarded, and settle-on-read recovers such a card.
  - A "change it" whose answer hook runs more than 2 minutes late, or never (the process stops between the reject and
    the outcome record), still ends as `rejected`, the documented fallback (§10.6). The re-check under the link's lock
    narrows the window but cannot close it; closing it needs the outcome recorded inside the reject transaction (an
    upstream route change).
  - `POST /budget-requests` does not settle first, so a stale request of the same area and month answers 409
    `budget_request_open` until a finance read resets it (§6.3.5). **Fixed in round 13**: the three card openers settle
    first (§6.3.5, §10.6).
  - The server does not send `openLinks[].month` yet (`buildBusinessBudgetsView` would add `businessDecisionLinks.month`
    to its select and to each item; the OpenAPI entry of `GET /budgets` too). The screens' fallback cannot tell that an
    earlier month's overrun card, still open on an area that needs no card in the viewed month, is not that month's.
    **Fixed** by the final phase-1b check (2026-11-29): `GET /budgets` sends each link's `month` (§6.3.5).
  - When a person clears Bütçe isteği's prefilled expected fields, the request leaves `expected` out and the server
    keeps the draft's targets; clearing them needs the dialog to send `expected: {}`. **Fixed** by the same check: the
    dialog sends `expected: {}` when a draft's targets were cleared.
  - `previousRequests` rest on the request link: a closed host task deleted after its card settled takes the interaction
    and the link with it, and that request drops out of the list (a dedicated origin column would be sturdier; the
    schema is final).
  - The stale-request reset covers area budgets only; phase-2 campaign requests need the same under the campaign draft
    lock. **Fixed in round 12**: the reset covers campaign requests under the campaign budget lock (§10.6).
  - Decision B: a `PATCH` onto another channel or product keeps the rows the area holds from its old pair, so
    correcting a wrong product mixes both products' spend (there is no detach). Genel bakış's ad lines per area and
    Kayıtlar's area filter follow the stored area, so a row only the loader's read side counts shows under the generic
    ad-spend line there while Bütçe counts it in the area (the totals agree). An ad area without a product ("İki ürün")
    never takes a product's spend (the exact-pair rule), while the screens still offer it for ad channels (an owner or
    design decision; **settled in round 10**: the server refuses it for source-backed ad channels with 422
    `area_product_required` and the screens no longer offer it, §6.3.1). An attach and an exchange-rate recompute that update the same non-USD ad rows in another order
    can deadlock, and Postgres then fails one of them (ad sources are USD today). Every budget read runs one more areas
    query, plus one ledger query when a live ad-channel area exists. The areas test's activity-key guard does not list
    `attachedEntries`, because no row is attached in that file.
  - Four OpenAPI texts lag the code (§12.2). Round 11 fixed two (the archive text and `attachedEntries`); the low-trust
    note on the phase-1b read and card routes and the issue routes' finance codes are still missing.
  - The round-9 screens were checked in jsdom only, like the rest of phase 1b.
- Left open by phase 2 (rounds 10 and 11, 2026-11-29):
  - Not verified against live Adapty: whether a cohort answer omits the segment of a day without installs (the zero
    rows assume so), the response sizes of 55-day and 31-day cohort ranges against the 2 MB cap, the funnel's 30-day
    attribution lag, and the screen revenue chart's answer per screen filter. The phase-2 reads ran only against the
    synthetic answers of `adapty-returns-synthetic.ts`.
  - `GET /budgets` sends no `children[].verdict`, so Bütçe's per-area verdict line and its campaign verdict pills, and
    the verdict pills of Bütçe isteği, stay hidden although returns are on (§6.3.5, §11.1). **Fixed in round 12**
    (`budget-verdicts.ts`).
  - `stop_card` attention items are not produced (§4.1.4); `attention-text.ts` words `unmapped_spend` since round 11
    and keeps the server's words for `stop_card`. **Fixed in round 12**: the summary lists them and the screens word
    them; `unmapped_spend` links Getiri's mapping list.
  - Campaign budgets cannot be approved: `POST /budget-requests` with `roadmapItemId` answers 422 `area_required` and
    `PUT /budgets/campaigns/:roadmapItemId` is not built, so the campaign "Para" tab's budget use stays null (§6.3.5,
    §6.4); the stale-request reset covers area budgets only. **Fixed in round 12** (`campaign-budgets.ts`, §6.3.5,
    §10.2, §10.6).
  - `lossSpendCents` may count an ad campaign's spend twice when both its ad row and its linked Paperclip campaign's row
    are losing (the Paperclip row's cost includes the linked ad spend, §4.9). **Fixed in round 11** (`sharedAdSpend` in
    `returns.ts`: a losing Paperclip row's share leaves out the linked ad spend a losing ad row already counts); its
    window query has a unit test of the view rule only, no database test.
  - The shared `campaignMoney` starts a Paperclip campaign's flat ratio one day before `verdictFor`'s `verdictFrom` and
    `totalMethodVerdict` (§4.5).
  - `PATCH /campaigns/:id` accepts an attribution key that another ad campaign of the company already resolves to; the
    batch writer then links neither (no fitting error code exists). A key the pull cannot read is refused since round 13
    (decision F).
  - A spend-row move (`PATCH /campaigns/:id`) and an exchange-rate recompute that update the same non-USD ad rows in
    another order can deadlock, as decision B's attach can (ad sources are USD today).
  - Day progress of the returns reads is kept per process: with several replicas some reads would repeat (bounded,
    still correct). The delivered-day rule of a campaign's revenue reads the screen sources' `last_data_day`, which the
    regular window moves, so a screen read that lags the window reads such days as 0 until it reaches them.
  - `budgets.ts` still computes "Alana bağlı değil" inline with the same rule as `loadBusinessUnmappedAdSpend` (a test
    asserts both give the same amount); `decision-cards.ts` is at 955 lines after round 13, close to the 1,000-line
    cap.
  - The phone's Getiri rows link to the plain `/finance/returns` (the selected row is not carried), and three copies
    of the verdict tone and pill exist (`money-tabs-model.ts` with `MoneyTabBits.tsx`, `history-model.ts`,
    `returns-model.ts` with `ReturnsBits.tsx`). **The link is fixed in round 11** (`returnsHref({ campaignId, month })`,
    the month only for a past month); the three copies remain.
  - The UI's ad-channel product rule uses `BUSINESS_AD_CHANNELS` (with `other`), stricter than the server's
    `businessAreaNeedsProduct` (without `other`): a shared `other` area the server accepts cannot be added in Ayarlar.
    **Fixed in round 11**: `settings-model.ts` calls the shared `businessAreaNeedsProduct`, so "Diğer" may be shared.
  - The campaign tab has no month control for days older than the latest 92, although the server accepts `?month=`.
    (Round 10's other UI gap, the room tab naming only the stop cards of `GET /returns` rows, was closed in round 11 by
    `useStopCardLinks`.) A campaign mapped to an area that is archived later no longer takes new rows there (round 11);
    the rows it already holds stay in that area.
  - The phase-2 screens were checked in jsdom only; no browser run at desktop or phone width yet (an exit criterion).
- Left open by rounds 12 and 13 (2026-11-29):
  - Review #12 was built in two steps: the screen first, then (late in round 13, together with the card openers
    settling first) `GET /roadmap-items/:id/money` filling `draft` (§6.4), so this document was reconciled with that
    late change by reading the code, not with a report of its checks. A target-only row stays a hidden live draft after
    a request or an approval (harmless: never shown as a budget or as `draft`, a later draft reuses it, a returning
    request supersedes it); any future code that lists campaign drafts must skip `isBusinessCampaignTargetRow` rows.
  - A campaign's own budget request shows on its "Para" tab, in the Decision Center and on the phone, but not in
    Bütçe's "Bekleyen bütçe kartları" or the owner part of the room's "Senden beklenen karar", which read
    `GET /budgets` `openLinks` (area links only). The campaign request form has no expected-target fields and the
    owner's form sends no `targetRatio` (the money settings keep the target). The campaign tab's budget tile still
    reads "Hazırlık için · onaylı" while a new request waits (the panel below says it), and the room's table still marks
    a Paperclip campaign's amount "hazırlık" although its cost includes linked ad spend (corrected in round 15,
    decision 9, §11.1).
  - Pre-existing, the pattern of review #7 in another file: when `PATCH /areas` changes an area's channel or product it
    locks the area row `FOR UPDATE` and only then takes the source locks of the area's channel (`attachUnassignedAdSpend`),
    so a device batch that holds such a source lock and inserts spend rows of that area can deadlock with it; it needs
    the same fix (advisory locks first, then row locks that a foreign-key check does not wait for). Fixed in round 14
    (§6.3.1), with a lock probe in `business-finance-month-locks.test.ts`.
  - A "Devam et" wait clears on the next render or refetch after `reopenAfter` (window focus, or the server's null
    decision); no timer re-renders an open page at that moment.
  - Costs not measured live: `GET /budgets` adds one campaign-numbers read plus about eight queries per Paperclip
    child; `GET /summary` adds the stop links, the month's spend campaigns and one campaign-numbers read; every settling
    read adds the grant-repair query; a re-pull adds the day's recent returns reads once more and one batched update
    per 1,000 unchanged returns rows.
  - A re-pull asked while a claim is mid-read lets that claim's older days count as read (§8.8.2); only the newest 50
    owner re-pull rows are read; the funnel re-read starts at F, not F − 30.
  - Review #16 is fixed on the screen with one more read per page (`GET /areas?includeArchived=true`); a per-row
    target on `GET /returns` rows would make it exact on the server.
  - Not in the OpenAPI texts: `GET /campaigns`'s fallback for a mapping to an archived area, the stop block's optional
    `last30SpendCents` and the `lossSpendCents` rule (§12.2).
  - File sizes: `server/src/routes/openapi.ts` and `server/src/__tests__/openapi-routes.test.ts` (upstream files) were
    already well over 1,000 lines; `ui/src/pages/departments/roadmap/RoadmapItemPage.test.tsx` is 1,098 lines (1,089 at
    HEAD); `RoomMoneyTab.page.test.tsx` mocked the finance API without `areas` or `decisionLink` (those reads failed inside
    the test, which still passed; round 15 added both mocks and a check that the areas read is answered).
  - No browser check, live Adapty pull, device push or live agent run in either round (jsdom and synthetic fixtures
    only).
- Left open by phase 3 (rounds 14 and 15, 2026-11-29 and 30):
  - The long-term Adapty bodies (above) and the first day's long-term load on production data (each long batch is
    compared with a month of the source's cohort rows; a claim carries two or three month batches) are not measured.
  - The long-term rules have no minimum sample (one cohort day can set a campaign's own multiplier) and measured points
    no history window (the stored cohort history grows, about 28 campaigns × 5 ages × days, per page read); both are
    open choices. A low-trust agent run on `GET /returns/long-term` is refused by the shared `requireBudgetReader` path,
    as on Getiri; round 14 left it without a test of its own, and round 15 added the route to the low-trust case of
    `business-finance-access.test.ts`.
  - Decision 2's day stop lives in the process only (`longTermFailedDays` in `pull-service.ts`): after a restart a
    source whose long-term read failed that day tries its long-term reads once more; a repeat failure with the same code
    writes no new activity row, and the source's status is untouched either way. The view's read state rests on the
    latest `business_finance.long_term_read_failed` row and the long-age cohort rows' `measured_at` (§6.5).
  - The reads notice names a source by its product only when a row of the viewed month names that product: the view's
    `products` lists the rows' products (`long-term.ts`), so a source whose product has no ad campaign row that month
    reads plain "Adapty", and two such sources read the same. Adding the reads' product ids to `products`, under the
    same hidden-name rule, would fix it without a screen change (found in round 15, not built).
  - Getiri's tiles stay company-wide while a product is picked, but the total picture below then shows only that
    product, so decision 8's note ("aşağıdaki toplam resim onu da sayar") is exact only with every product shown (the
    tiles' scope predates decision 8; found in round 15, not changed).
  - A closed month's rows priced with a last-known rate still read "Tahmini" (`effectiveCertainty`); the close does not
    require exact rates, and a later rate books a USD adjustment while the row's own display stays.
  - `app_store_payouts` sources cannot be created yet (`BUSINESS_CREATABLE_SOURCE_SERVICES`), so the store-report check
    always passes and the subscription line's final equals its estimate; once such a source is connected, every month to
    close needs its report (there is no owed-months rule for payout sources).
  - An owner's void of a system adjustment does not stick against a re-send of the same value; to reject a late
    provider correction for good, the owner reopens the month and voids the original row. A reopen does not fold the keys
    whose source changed currency in between; their adjustments stay as booked.
  - Exchange-rate and close adjustments have no `source_id`, so Kayıtlar's source filter does not list them under the
    source.
  - The cash view walks a balance of up to 400 days forward with the model's flows, not real bank movements, so a stale
    balance gives a stale projection (the screen shows the balance's day). Its weekly values differ from the draft's by
    tens of dollars (§12.5); the month-end figures match.
  - Ay kapanışı's later corrections list reaches 92 days after the month (older ones through Kayıtlar); a source in the
    checklist but missing from `GET /sources?month=` reads as one that cannot re-read; `details.missing` of a 409
    `month_not_ready` is not read (the page reads the month again); corrections add income or expense only, so a
    subscription income deduction cannot be corrected by hand.
  - On a phone, Nakit's weekly chart labels can overflow their column for balances of seven digits or more (cosmetic).
  - `FinanceSources.page.test.tsx` asserts the close section's selector and heading text; renaming either needs the
    same change there.
  - File sizes: the batch writer `ingest.ts` is at 989 lines after decision 4's call (round 14 left it at 984), so its
    next change needs a cohesive split first (rules/pull-request-review.mdc); `month-close.ts` is at 887.
  - No browser check at desktop or phone width (jsdom only), and no live pull, device push or agent run in either round.
- What has run: every phase-1a test file of §12.5 (round 3's full pass on 2026-11-28; in rounds 4 to 6 the files each
  change touched), one server file or two UI files at a time on this machine, with synthetic data and no outside call;
  the server, shared, UI, adapter-utils and db type checks, the token gates and the maps check; `check:migrations` ran
  in round 3, before the migration was generated again; and the reference signing code (§9.4), checked with Node: it
  signs, and the server-side verification accepts the signature. In round 6 each server and UI change was also undone
  on a backup copy to see its test fail, then restored with a checksum check (round 5 did so for most of its fixes).
  Phase 1b (round 7): every phase-1b test file of §12.5 and the phase-1a files its edits touch, one server file or two
  UI files at a time, with the server, shared and UI type checks and the token gates; each agent undid its rules one at
  a time on backup copies to see the tests fail. Round 8's verification (2026-11-29) ran every finance server test file
  and the three service tests (341 tests), the listed upstream and departments tests, the shared finance suite (76),
  25 finance UI files (375) and the type, token, migration and map checks, all clean. Round 9 (the phase-1b review
  fixes, 2026-11-29): the two new server
  files and every finance server file the fixes touch, one file per run, `openapi-routes.test.ts`, the departments
  answer-hook files (`departments-decision-outcome`, `departments-decision-center-answer`), three issue-route files
  (`issue-agent-mutation-ownership-routes`, `departments-design-revisions`, `issue-thread-interaction-routes`), the
  shared finance tests, the finance UI pairs and the locale tests, with the shared, server and UI type checks and the
  token gates; each fix was turned off to see its test fail, then restored. Phase 2 (round 10, 2026-11-29): each of the
  eight parts ran its new test files and the existing files its edits touch, one server file or two UI files at a
  time, with the type checks of the packages it changed and the token gates for the screens, and undid its rules one
  at a time on backup copies to see the tests fail (restored with checksum checks); four phase-1 UI tests that relied
  on the returns flag being off were left failing for round 11 (decision 8). Round 11's verification (2026-11-29,
  14:10–14:23, 114 runs, all green on the first try): the 32 finance server files (369 tests) and the 8 service unit
  files (108), `openapi-routes`, `runner-api`, the departments decision, issue-route and tree-control tests and the
  http-log, secrets, delivery-work, idle-sleep, companies and startup tests, adapter-utils command-redaction, the shared
  finance suite (15 files, 86 tests), 79 UI files (1,183 tests, 36 of them finance files with 571), the type checks of
  shared, server, ui, adapter-utils and db plus the finance server test files under a temporary tsconfig, the token
  gates, `check:migrations` and the maps check. Round 12: the shared and server type checks and a temporary tsconfig
  over the touched server test files; 21 server test files one per run, the 8 service unit files (110), the shared
  finance suite (87), `openapi-routes` (45) and `runner-api` (2,331); the finance UI tests in 21 pair runs, the
  RoadmapItemPage, RoomPage, locale and queryKeys tests, the UI type check and the token gates; 36 mutations. Round 13:
  the shared, server and UI type checks (with temporary tsconfigs over the touched server test files) and the token
  gates; every touched server test file one per run (card-audience, returns-routes, stop-cards, campaign-links,
  decision-cards, stop-attention, returns-view, openapi-routes, app-wiring, card-review, campaigns, campaign-budgets,
  integration-1b, campaign-money, returns-pull, key-entry, pull-service, ingest, device-routes, stop-decisions) and the
  finance service unit files; the shared finance suite (15 files, 89 tests); all 38 finance UI test files in pairs,
  with the RoadmapItemPage, RoomPage, RoomMoneyTab page and locale tests; 49 mutations. Not run in either round, per
  this machine's rules: `pnpm -r typecheck`, `pnpm build`, `pnpm test` and `pnpm test:run`. No live Adapty pull, device
  push, agent run or browser check has run. Phase 3 (round 14): each part's new test files (§12.5) and the existing
  files its edits touch, one server file or two UI files at a time (the month close part ran 13 existing finance server
  files, the long-term part the phase-2 pull and provider files, the UI parts the finance page pairs they touch), the
  shared finance suite (17 files, 121 tests), the server, shared and UI type checks (with temporary tsconfigs over the
  touched server test files) and the token gates for the screens; 80 mutations in all. Round 15: the code parts' test
  runs, type checks and mutations are listed in their own reports. The round's verification (2026-11-30, 00:54–01:05,
  after the code parts had finished; 120 runs, all green on the first try, no supertest flake) ran the 41 finance server
  test files (435 tests) and the 11 finance service unit files (139) one per run, `openapi-routes` (47), `runner-api`
  (2,345), the departments decision and issue-route tests, the http-log, secrets, delivery-work, idle-sleep, companies
  and startup tests, adapter-utils command-redaction (32), the shared finance suite (17 files, 122 tests), 82 UI files
  in 42 runs of one or two files (1,273 tests; the 53 finance files hold 783), the type checks of shared, server, ui,
  adapter-utils and db plus the 41 finance server test files under a temporary tsconfig, the token gates,
  `check:migrations` and the maps check; then a read-only check of this document's, the maps' and the skill
  reference's statements on decisions 1–9 against the final code. The same commands stay unrun, and no live call or
  browser check has run.
