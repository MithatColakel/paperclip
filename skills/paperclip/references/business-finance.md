# Finance (Finans): budgets and returns for authorized agents

Finans is a company's money view: a monthly marketing budget per area, a ledger, the company's profit and loss, the returns of campaigns (Getiri, with the returns beyond 60 days), and the owner's month close and cash view. An agent takes part only as an **authorized agent**: the company owner lists it in Finans › Ayarlar ("Kim görür"). Every other agent gets nothing from Finans. The design is [doc/business-finance.md](../../../doc/business-finance.md) (§5 permissions, §6 API, §10 cards).

All paths below are under `/api/companies/{companyId}/business-finance`. Send the normal `Authorization` header; send `X-Paperclip-Run-Id` too, and always when you open a card. Refusals answer `{ "error": "...", "code": "...", "details": { ... } }`; act on the `code`. Amounts are cents strings with seven decimals (`"600000.0000000"` is 6.000 $), ratios are decimal strings (`"1.2923"` is 1,29 $ back for every 1 $).

## Check your role first

```
GET /api/companies/{companyId}/business-finance/access
```

- `role: "agent_reader"` means you are authorized. `can.draftBudget`, `can.openOverrunCard` and `can.openStopCard` say what you may do now; `features.returns` says whether Getiri has shipped in this build, and `features.longTerm` whether the long-term returns have. The company's campaign agent ("Kampanya sorumlusu": the agent chosen in Finans › Ayarlar, else the lead agent of the room that decides marketing) is authorized too, so it can read the campaigns people talk to it about.
- `role: "none"` means you are not listed, your key is scoped to one task or a skill test, or your run is outside the company-wide read boundary (a low-trust run, for example work that came from outside content). Stop and ask a person in your task; the one exception is the device agent of an app's Mac, which may ask for its source's connection (below), but not from a low-trust run.
- While Finans is off in the company, every ability is `false` and the routes below answer `409 business_finance_disabled`.

## Hard rules

- **You never write or carry figures.** The server computes every number from provider data, the owner's entries and Paperclip's own records. Cards take ids only. The only figures you send are a draft's proposal (`amountCents` and the optional `expected` targets), labelled "Ajan taslağı", which a person reviews. Never copy a figure you read into a card, a draft's `reason`, a task, a comment or a document: link the Finans page or name the campaign instead. One exception: in a campaign chat (a chat turn whose brief starts with `## Bu sohbetin konusu: bir reklam kampanyası`), answer the person with the figures you just read for that campaign, saying which days they cover; still never put them into a card, a draft, a task or a document, and never into your knowledge.
- **Your free text holds no number**, in any script: no digits, fractions or numerals in a `reason`. Otherwise `422 reason_has_numbers`. Say why in words ("son haftada harcama hızlandı"), not with figures.
- **No profit and loss, ledger, sources, month close or cash for agents.** (AppsFlyer's counts are readable: see "Read what AppsFlyer counted" below; they are not money.) `GET /summary`, `/entries`, `/fx-rates`, `/sources`, `/settings`, the month close (`/month-closes/...`), the cash view (`GET /cash`, `PUT /cash/balance`), the area writes, campaign mapping (`GET`/`PATCH /campaigns`) and a campaign's money settings (`PUT /roadmap-items/{id}/money-settings`) answer `403 business_finance_agent_forbidden`. Do not retry them; if a task needs one of them, ask a person in the task. Only the owner closes or reopens a month and types the bank balance.
- **Never ask for or handle a key.** To get a missing data source, open a connection request (below). Never put a Finance key into a task, comment, document or secret proposal. This holds for every source: you never get an AdMob sign-in (the owner's Google client and its token) or a DigitalOcean token either; only the company owner enters them on Finans › Kaynaklar, and the Google sign-in routes are not open to agents.
- **Answers are final.** Owners and the deciders a card names answer finance cards in the Decision Center; agents never answer them. A card's host task is unassigned: do not work on it or comment on it. While the card is open you can neither delete that task (`409 business_finance_card_open`) nor close or cancel it (`403 business_finance_card_owner_required`); only the company's owners end a card that way.

## Read areas and budgets

```
GET /api/companies/{companyId}/business-finance/areas
GET /api/companies/{companyId}/business-finance/areas?includeArchived=true
GET /api/companies/{companyId}/business-finance/budgets
GET /api/companies/{companyId}/business-finance/budgets?month=2026-12
```

- An area is a marketing channel × product, for example "Apple Ads · <product>" or "Kreatif üretim". `projectName` is null when you may not read that project; use the `projectId` you got.
- `GET /budgets` answers for the current finance month unless you name one. Per area: `plan` (with `carriedOverFrom` when an earlier month's plan still applies), `spentCents`, `forecastCents`, `paceStatus` (`on_track`, `will_exceed`, `under`, `not_started`, `no_budget`), `fillDay`, `cardNeeded`, `openLinks` (the open budget and overrun cards, of any month, each with its own `month`) and `next` (the next month's draft, open request and approval, each with its `expected` targets). `spentCents` also counts ad spend of the area's channel and product that has no area yet, while only that area holds the pair. Ended cards are settled before the answer, so what you read is current.
- `history` lists the approved budget requests of the month and the eleven before it with what each expected and what happened (`actual`: spend, new paid subscribers, the 60-day return), its `result` (`met`, `partial`, `missed`, `running`, `not_started`, `not_evaluated`) and `finalOn`, the day a running result becomes final; `historySummary` counts the settled ones.
- Marketing budgets never stop anything: Paperclip does not pause agents, runs or ads. A cap is changed in the ad panel by a person or the app's own agent.

## Read returns (Getiri)

```
GET /api/companies/{companyId}/business-finance/returns
GET /api/companies/{companyId}/business-finance/returns?month=2026-11&projectId=<project id>&areaId=<area id>
GET /api/companies/{companyId}/business-finance/returns/campaigns/{campaignId}?month=2026-11
GET /api/companies/{companyId}/business-finance/returns/campaigns/{campaignId}?from=2026-10-01&to=2026-11-30
GET /api/companies/{companyId}/business-finance/returns/campaigns/{campaignId}/keywords?from=2026-11-01&to=2026-11-30
```

- `rows` are the month's ad campaigns (`kind: "ad_campaign"`), Paperclip campaigns (`"paperclip_campaign"`) and areas without ads (`"non_ad"`, an estimate from the product's total ratio), open decision first, then ads by spend. Each row has `ratios` (`d7`, `d30`, `d60`: how many dollars came back for every dollar after 7, 30 and 60 days; null until measured), `payback`, `verdict` (`profitable` Kârlı, `borderline` Sınırda, `losing` Zararda, `early` Erken), `verdictFrom` (the day an early row gets its verdict), `brandSearch` (the "Dikkat" mark: part of that spend would have come anyway) and `decision` (its open or answered stop card; after "Devam et", `answer: "keep"` with `reopenAfter`, the end of the 14-day wait, and once that moment passes `decision` is null again).
- A campaign stays `early` until it is old enough, has spent the minimum and has a value at the verdict age (`rule.verdictDays`, 60 by default), so with the defaults its first verdict comes at day 60. Do not treat `early` as good or bad.
- `summary` has the month's ad spend, `adReturn30`, the spend standing at a loss and the verdict counts; `totalPicture` compares the month's new income with the marketing spend (`all` and each product); `products[].name` is null for a product you may not read, and its sources are named by their service only (for example "Adapty").
- The campaign detail adds the return curve, the funnel (taps, downloads, trials, paid, with `weak` steps against the other campaigns of the channel), the country table (per-country returns are not measured), freshness and the money of the Paperclip campaign it is linked to. A campaign of another company, an unknown one or an Adapty screen answers `404 not_found`.
- It also gives `campaign` (the channel's id and status, countries, `firstSeenDay`, `lastSeenDay` and `startDay`, the first day with spend), `window` (the install days the curve counts: the last 120 days, from `startDay` when the campaign is younger, or the `from`/`to` you name, at most 366 days, stopping at the last complete day) and `daily` (each day of the window: spend, taps, installs). Each curve point names the install days it counted (`installFromDay`, `installThroughDay`): an age counts only days old enough to have reached it, so say which days a figure covers.
- `/keywords` lists the campaign's Apple Ads keywords over the window (default: the last 30 complete days), by spend: `spendCents` in the report's currency (`currencies`), `impressions`, `taps`, `installs`, `costPerInstallCents`, `conversionPercent` (installs ÷ taps), `spendSharePercent`, the ad group and the countries. `lastDay` null means the app's device kit has not sent keywords yet; per-keyword revenue is not measured.
- Both reads settle ended cards first and otherwise write nothing.

## Read returns beyond 60 days

```
GET /api/companies/{companyId}/business-finance/returns/long-term
GET /api/companies/{companyId}/business-finance/returns/long-term?month=2026-11&projectId=<project id>&areaId=<area id>
```

- `rows` are the month's ad campaigns with spend, by the month's spend. Each row's `points` hold the return per dollar at 60, 120, 180, 270 and 365 days (`ageDays`): the 60-day point is Getiri's; a later point is `measured: true` when the campaign's own cohorts reached that age, else a forecast (`measured: false`, `multiplier: "campaign"` or `"product"` says whose history it uses), else null.
- `expected12` is the 12-month expectation (the current 60-day value times the 12-month multiplier) with its `verdict`; it is **always an estimate** and never replaces `verdict60`, the verdict that counts. `expected12` is null with `reasonNoForecast`: `history_too_short` (less than `rules.minHistoryDays`, 180, since the first day with spend), `no_ratio60` (no 60-day value yet) or `no_multiplier` (no cohort has reached that age, for the campaign or its product).
- Do not treat a forecast as a measurement, and never copy a figure from this page into a card, a draft's `reason`, a task or a comment; name the campaign or link the Finans page instead.
- `products[].name` is null for a product you may not read. The read settles nothing and writes nothing; `409 business_finance_disabled` while Finans is off.
- The long-term data fills in slowly: Paperclip reads each install month about once per age (120, 180, 270 and 365 days), so a young source shows few points. `reads` says per Adapty source whether those reads have worked yet: `unverified` (none has succeeded yet), `failed` (the latest one failed; its `code` is a source error code) or `ok`. A `failed` or `unverified` source means the long-term points of its product may be missing; it does not affect Getiri or the daily figures. Do not open a connection request for it; tell a person in your task if it matters.

## Read what AppsFlyer counted (not P&L)

```
GET /api/companies/{companyId}/business-finance/attribution
GET /api/companies/{companyId}/business-finance/attribution?month=2026-11
```

- AppsFlyer's own counts for each product with an AppsFlyer source: per channel (`apple_ads`, `meta`, `google_ads`, `tiktok`, `other`, then organic as `channel: null`) the `installs`, `clicks`, `impressions` and `cost`, the month's `totals` and the top campaigns of each channel. `sources` lists each AppsFlyer source with its status and `lastDataDay`. Days are UTC days (`dayBoundary: "UTC"`, `asOfDay` is yesterday in UTC).
- A `cost` is `{ amountCents, currency, usdCents, unconverted }`: AppsFlyer's figure in the app's currency, and in USD only at the owner's exchange rates (`usdCents` null with `unconverted: true` when a day has no rate; `amountCents` null when AppsFlyer sent no cost, for example without ROI360 for Apple Ads).
- **These are not money.** They never enter the ledger, the profit and loss, Bütçe or Getiri; Apple Ads spend comes from the app's own Mac and revenue from Adapty. AppsFlyer's numbers and Apple's or Adapty's will differ: never add them together, never "correct" one with the other, and never copy a figure into a card, a draft's `reason`, a task or a comment.
- **You never get the AppsFlyer token.** Only the company owner types it on Finans › Kaynaklar; this read is the only way agents see AppsFlyer figures. If AppsFlyer data is missing, open a connection request with `"service": "appsflyer"` (below); the owner adds the source with the app id.
- `products[].projectName` is null for a product you may not read. The read writes nothing; `409 business_finance_disabled` while Finans is off; `400 invalid_query` for any parameter other than `month`.

## Read a Paperclip campaign's money

```
GET /api/companies/{companyId}/business-finance/roadmap-items/{roadmapItemId}/money
GET /api/companies/{companyId}/business-finance/roadmap-items/{roadmapItemId}/money?month=2026-11
```

- For a roadmap item of kind `campaign`: its budget, its cost (manual entries, agent cost of the tasks linked directly to it, and the spend of the ad campaigns linked to it), its revenue per day from the Adapty screens it names, the extra revenue over the week before it started, the verdict and the open money cards. `?month=` limits only the daily list. Another item answers `404 not_found`.
- `budget` is the campaign's approved budget, else its open request, else its latest draft, and null while it has none; a target saved before any budget shows only in `verdict.target`. The owner sets a campaign's budget directly and a marketing decider asks for it with a card; agents get `403 business_finance_agent_forbidden` on both. You may propose one with a draft (`PUT /budget-drafts` with `roadmapItemId` and no `month`), which a person sees on the campaign's "Para" tab and may turn into a card; next to an approved or requested budget it comes as `draft` (only when saved after the approval).
- You get no `screenSources` and cannot change the screens or the target; a person does that on the campaign's "Para" tab.

## Save a budget draft

```
PUT /api/companies/{companyId}/business-finance/budget-drafts
{ "areaId": "<area id>", "month": "2026-12", "amountCents": "600000.0000000",
  "reason": "Yeni kampanyalar ay sonuna kadar sürecek; hedef kitle genişliyor.",
  "expected": { "newSubscribersPerMonth": 250, "ratio60Min": "1.2000" } }
```

- `month` is the current month or a later one (`422 budget_month_past`). One draft per area and month: your write replaces the draft's amount, reason and expected result, and you become its drafter. Sending the same draft again writes nothing.
- `amountCents` is a cents string (`"600000.0000000"` is 6.000 $). `amountCents` and the optional `expected` (new paying subscribers per month, the minimum 60-day return per dollar) are your proposal; a person reviews both before any card opens, and a card opened from your draft keeps your `expected` targets unless that person changes them. Only `reason` is free text.
- `409 area_archived`; `404 not_found` for an unknown area; `422 link_not_in_company` for another company's area.
- A draft is a proposal, not a card: a marketing decider or the owner opens the card from it (and may tick the campaigns that get the increase). Do not call `POST /budget-requests`; agents get `403 business_finance_agent_forbidden` there.

To start next month from this month's plans:

```
POST /api/companies/{companyId}/business-finance/budgets/copy-month
{ "fromMonth": "2026-11", "toMonth": "2026-12" }
```

It creates a draft for each live area that has a plan in `fromMonth` and nothing yet in `toMonth`, and answers `{ "created": <count> }`. `toMonth` must be this month or later; the same month twice is a 400.

## Open an overrun card (inside a run)

When `GET /budgets` shows an area of the **current** month with `paceStatus: "will_exceed"` and `cardNeeded: true`, you may ask the owners whether to raise its cap:

```
POST /api/companies/{companyId}/business-finance/budget-overruns
{ "areaId": "<area id>", "month": "2026-11" }
```

- Send it from your run (`401 agent_run_required` without one; a stopped or handed-off run gets `403 agent_run_cancelled` or `403 case_handoff_run_yielded`).
- The server computes and freezes the plan, spend, forecast, overrun and fill day, and opens one card per area and month for the owners. The answer is `201 { link, issue }`.
- `409 no_overrun` (the forecast does not pass the plan, or not the current month), `409 overrun_card_exists` (already opened for that month), `409 overrun_cards_off` (switched off in Ayarlar), `409 area_archived`.
- Read the outcome later on `GET /budgets`: the card leaves `openLinks`, and an approval raises `plan`.

## Open a stop card (inside a run)

When an ad campaign's Getiri row reads `verdict: "losing"` and has no open card (`decision` null, or an answered one that is not a running "Devam et" wait), you may ask whether it should stop:

```
POST /api/companies/{companyId}/business-finance/campaign-stops
{ "campaignId": "<ad campaign id>" }
```

- Send it from your run (`401 agent_run_required` without one; a stopped or handed-off run gets `403 agent_run_cancelled` or `403 case_handoff_run_yielded`). The body is the campaign id only.
- The server computes and freezes every number (spend, paid subscribers, the 7/30/60-day returns, the verdict, the last 30 days' spend) and opens one card for the deciders of the room that decides marketing (the owners when there is none). The answer is `201 { link, issue }`.
- `409 not_losing` (`details.verdict` says what the campaign is now), `409 stop_card_exists` (one is open), `409 stop_card_too_soon` (a "Devam et" holds the campaign back for 14 days; `details.reopenAfter`), `409 stop_cards_off` (switched off in Ayarlar); `404 not_found` for an unknown campaign, another company's or an Adapty screen.
- "Durdur" means a person or the app's own agent stops the campaign in the ad panel; Paperclip changes nothing there. Read the outcome on the Getiri row's `decision` (`answer: "stop"` or `"keep"`).

## Ask for a data connection (inside a run)

When data a task needs does not reach Finans (for example Apple Ads figures for a product), ask the owners for a connection. Never ask for a key value.

```
POST /api/companies/{companyId}/business-finance/connection-requests
{ "service": "apple_ads", "projectId": "<product's project id>",
  "reason": "Bu ürünün reklam harcaması Finans'a gelmiyor." }
```

- Authorized agents, and the device agent bound to that service's source for the product, may ask, from a run. Other agents, people and low-trust runs (the device agent's included) get `403 business_finance_forbidden`. Since 2026-11-30 a person who decides marketing may also ask from the marketing room, sometimes without a product; you still always name the product.
- `service` is `adapty`, `apple_ads`, `appsflyer`, `admob` (in-app ad income) or `digitalocean` (server cost) (others: `422 service_not_available`). `reason` is optional, at most 300 characters, with no number. For `appsflyer`, `admob` and `digitalocean` an approval creates no source: the owner adds it on Kaynaklar with the app's AppsFlyer id, the app's AdMob app id, or the company's DigitalOcean project names (one DigitalOcean source per company). You never get any of their keys.
- `409 connection_request_open` while the same request waits, whoever opened it (a person's request counts too; do not ask again); `409 source_already_connected` when the source works (for `digitalocean`, the company's one source, whatever product you name).
- Connecting is optional for the company: if the owners answer "Şimdi değil", work without that data and do not ask again for the same thing in the same task.
- The card names the data, the read-only permission, the device and the flow. On approval the owner runs the connection flow on Kaynaklar; you do nothing with keys.

## Device setup tasks

A device agent may get a task titled "Finans kurulumu: <source key>" or "Finans kontrolü: <source key>". Follow your role file: run exactly the one `node ~/growth-pull/growth-pull.mjs …` command the task gives, write only the output's last line or the error code as a comment, close the task, and never open, copy or print the kit's key and config files.
