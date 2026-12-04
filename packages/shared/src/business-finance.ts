/**
 * Fork (finance): the shared contract of the Finans module (budgets, returns and company P&L).
 *
 * Design: doc/business-finance.md — §2.4 enumerations, §3 money and time, §4 calculation rules, §6 API bodies,
 * queries and responses, §6.6 the batch writer's normalized shape. The server
 * (`server/src/services/business-finance/`) and the UI (`ui/src/pages/departments/finance/`) both import it through
 * `@paperclipai/shared`, so every rule is computed the same way on both sides.
 *
 * One contract, split by concern into `business-finance/` (the single file had passed 3,600 lines;
 * rules/pull-request-review.mdc asks for a cohesive extraction past 1,000). This barrel re-exports every public file
 * there, so importers keep using `@paperclipai/shared`; `business-finance/internal/` holds the helpers the files share
 * and stays out of the contract. Imports run one way: constants, errors and device first; then money, time, settings
 * and format; then adapty and schemas; then the calculations; the response types last (they import calculation
 * results as types only). The tests sit next to the files and import this barrel.
 *
 * Pure code only: no database, no network and no Node-only API (the browser bundle imports it). Money is a cents
 * string with 7 decimals (`numeric(24,7)`) and all arithmetic uses the bigint units of `./money.ts`; no floating
 * point touches an amount. Nothing here emits Telemetry (AGENTS.md §5.7, doc H11).
 */
export * from "./business-finance/constants.js";
export * from "./business-finance/errors.js";
export * from "./business-finance/device.js";
export * from "./business-finance/money.js";
export * from "./business-finance/time.js";
export * from "./business-finance/settings.js";
export * from "./business-finance/format.js";
export * from "./business-finance/areas.js";
export * from "./business-finance/adapty.js";
// Fork (finance) plan 2026-12-04 Faz 1 (doc §8.8.8): the insight rows (cohort curves, predictions, retention, events, keywords).
export * from "./business-finance/insights.js";
// Fork (finance) AppsFlyer (2026-11-30, doc §8.9): the app id, the report day boundary and the attribution channels.
export * from "./business-finance/appsflyer.js";
// Fork (finance) AdMob and DigitalOcean (2026-12-01, doc §8.10, §8.11): the AdMob app id and OAuth scope, the
// DigitalOcean project names and the replaced recurring invoice.
export * from "./business-finance/admob.js";
export * from "./business-finance/digitalocean.js";
export * from "./business-finance/schemas.js";
export * from "./business-finance/calc-pnl.js";
export * from "./business-finance/calc-subscribers.js";
export * from "./business-finance/calc-budget.js";
export * from "./business-finance/calc-returns.js";
export * from "./business-finance/calc-long-term.js";
// Fork (finance) plan 2026-12-04 Faz 2 (doc §4.12): the 1-year forecast, its probability and the decision.
export * from "./business-finance/calc-forecast.js";
export * from "./business-finance/calc-attention.js";
export * from "./business-finance/calc-cash.js";
export * from "./business-finance/types.js";
export * from "./business-finance/types-views.js";
// Fork (finance) plan 2026-12-04 Faz 2: `GET /returns/forecast`.
export * from "./business-finance/types-forecast.js";
