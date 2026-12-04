/**
 * Fork (finance): the Finans HTTP error codes (doc §6.1); the server builds every `{ error, code, details }` body
 * from this table and the UI maps each code to a text in `finance.json`. Public through `../business-finance.ts`.
 */

/** Common error codes with the HTTP status each one uses (§6.1). */
export const BUSINESS_FINANCE_ERROR_CODES = {
  invalid_query: 400,
  // Phase-3 integration, decision 6 (2026-11-29): every refusal of the month close and cash routes carries a code: a body
  // the route's schema refuses (`details.issues`), and a bank balance day outside today − 400 … today
  // (`details: { field: "day", min, max }`).
  invalid_body: 400, cash_balance_day_out_of_range: 400,
  agent_run_required: 401, device_signature_missing: 401, device_key_unknown: 401, device_key_revoked: 401,
  device_timestamp_skew: 401, device_signature_invalid: 401, device_nonce_reused: 401,
  business_finance_owner_required: 403, business_finance_forbidden: 403, business_finance_agent_forbidden: 403,
  setup_agent_required: 403, device_key_pending: 403, device_key_wrong_company: 403, device_sole_credential: 403, source_scope: 403,
  not_found: 404,
  business_finance_disabled: 409, source_exists: 409, source_wrong_mode: 409, source_not_tested: 409, source_not_connected: 409,
  secret_missing: 409, source_pull_running: 409, source_not_accepting: 409, business_finance_secret_shared: 409,
  device_setup_open: 409, device_setup_closed: 409, device_setup_wrong_state: 409, device_keys_already_reported: 409,
  device_key_in_use: 409, device_provider_key_in_use: 409, device_recheck_open: 409, area_key_taken: 409, area_archived: 409, area_has_open_request: 409,
  area_in_use: 409,
  // Decision 5 of the phase-1b integration (2026-11-29): one live area per channel and product.
  area_channel_product_taken: 409,
  budget_request_open: 409, overrun_card_exists: 409, overrun_cards_off: 409, no_overrun: 409,
  stop_card_exists: 409, stop_cards_off: 409, stop_card_too_soon: 409, not_losing: 409, connection_request_open: 409,
  source_already_connected: 409, entry_already_voided: 409, month_closed: 409, month_not_ready: 409, previous_month_open: 409,
  next_month_closed: 409, currency_changed: 409, timezone_changed: 409, cash_balance_missing: 409,
  // Fork (finance) AppsFlyer (2026-11-30): another live AppsFlyer source of the company already reads this app id.
  source_app_taken: 409,
  // Fork (finance) AdMob and DigitalOcean (2026-12-01, doc §8.10, §8.11): "Google'a bağlan" needs an https public
  // address; a manual entry on a day a connected source covers (`details: { sourceId, service, from }`); activation over manual
  // rows of the same money (`details: { entries, total }`, the screen voids them and activates again).
  oauth_public_url_missing: 409, source_covers_entry: 409, manual_overlap: 409,
  device_body_too_large: 413,
  link_not_in_company: 422, invalid_time_zone: 422, reporting_currency_fixed: 422, thresholds_invalid: 422,
  agent_not_in_company: 422, agent_not_pinned: 422, agent_inactive: 422, environment_not_allowed: 422, apple_device_in_use: 422,
  secret_not_selectable: 422, service_not_available: 422, source_name_invalid: 422, vendor_required: 422, category_not_manual: 422, area_required: 422,
  area_not_allowed: 422, area_channel_mismatch: 422, campaign_not_in_area: 422, budget_month_past: 422, reason_has_numbers: 422,
  // Phase 2 (2026-11-29): an area of a source-backed ad channel belongs to one product (`businessAreaNeedsProduct`).
  area_product_required: 422,
  // Phase-2 review decision F (2026-11-29): an attribution key the Adapty pull cannot read (`PATCH /campaigns`).
  attribution_key_invalid: 422,
  // Fork (finance) plan 2026-12-04 Faz 2 (K2, K8): a 1-year target outside 1.00–10.00, or a stop probability not below keep.
  forecast_thresholds_invalid: 422,
  fx_rate_missing: 422, fx_recompute_too_large: 422, ingest_rows_invalid: 422, device_report_invalid: 422,
  decision_card_invalid: 422, month_not_past: 422,
} as const satisfies Record<string, 400 | 401 | 403 | 404 | 409 | 413 | 422>;
export type BusinessFinanceErrorCode = keyof typeof BUSINESS_FINANCE_ERROR_CODES;
