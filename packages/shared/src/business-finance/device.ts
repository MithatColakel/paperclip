/**
 * Fork (finance): constants of the device channel (doc §2.4.4, §6.2.6, §9): device key and setup states, check and
 * kit failure codes, the signed-request headers and canonical string, the kit invocation and the setup steps.
 * Public through `../business-finance.ts`.
 */

export const BUSINESS_SOURCE_KEY_STATES = ["pending", "active", "revoked"] as const;
export type BusinessSourceKeyState = (typeof BUSINESS_SOURCE_KEY_STATES)[number];
export const BUSINESS_SOURCE_KEY_REVOKE_REASONS = ["disconnected", "rotated", "superseded", "setup_cancelled", "leak_suspected", "source_archived"] as const;
export type BusinessSourceKeyRevokeReason = (typeof BUSINESS_SOURCE_KEY_REVOKE_REASONS)[number];

export const BUSINESS_DEVICE_SETUP_STATES = ["task_queued", "keys_reported", "provider_done", "check_failed", "active",
  "connected", "failed", "cancelled", "expired", "superseded"] as const;
export type BusinessDeviceSetupState = (typeof BUSINESS_DEVICE_SETUP_STATES)[number];
export const BUSINESS_DEVICE_SETUP_OPEN_STATES = ["task_queued", "keys_reported", "provider_done", "check_failed", "active"] as const;
export function isBusinessDeviceSetupOpen(state: BusinessDeviceSetupState): boolean {
  return (BUSINESS_DEVICE_SETUP_OPEN_STATES as readonly string[]).includes(state);
}
/**
 * Device check codes (§9.5), evaluated in the order read_failed → account_count → scope_too_broad. No exit-address
 * check exists (owner, 2026-11-15). On a key that is already active, `read_failed` is only a warning; the other two put
 * the key back to pending.
 */
export const BUSINESS_DEVICE_CHECK_CODES = ["scope_too_broad", "account_count", "read_failed"] as const;
export type BusinessDeviceCheckCode = (typeof BUSINESS_DEVICE_CHECK_CODES)[number];
/** Kit failure codes of the setup report (§9.3). The server accepts all six; growth-pull 1.1.0 sends only `permission`, `key_unreadable` and `other`. */
export const BUSINESS_DEVICE_KIT_FAILURE_CODES = ["node_missing", "permission", "key_unreadable", "kit_mismatch", "network", "other"] as const;
export type BusinessDeviceKitFailureCode = (typeof BUSINESS_DEVICE_KIT_FAILURE_CODES)[number];
/** Read-only provider roles a device check accepts. Exact string to confirm in Aşama 0 item 6. */
export const BUSINESS_DEVICE_ALLOWED_ROLES = { apple_ads: ["API Account Read Only"] } as const;
export const BUSINESS_DEVICE_HEADERS = {
  keyId: "X-Paperclip-Source-Key", timestamp: "X-Paperclip-Timestamp",
  nonce: "X-Paperclip-Nonce", signature: "X-Paperclip-Signature",
} as const;
export const BUSINESS_DEVICE_SIGNATURE_VERSION = "PCF1";
export const BUSINESS_DEVICE_MAX_SKEW_SECONDS = 300;
export const BUSINESS_DEVICE_SCHEDULE_UTC = "05:00";
export const BUSINESS_DEVICE_BACKFILL_DAYS = 88;
/**
 * How the device kit is invoked on the Mac (§9.1, phase0-facts item 2): the fixed task texts and the setup screen's
 * configure command start with it, followed by one subcommand (`setup --setup <id>`, `check --source <key>`, …).
 */
export const BUSINESS_DEVICE_KIT_COMMAND = "node ~/growth-pull/growth-pull.mjs";
export const BUSINESS_SETUP_EXPIRES_DAYS = 7;

/** `X-Paperclip-Nonce`: 16–64 characters of `[A-Za-z0-9_-]` (§9.4). */
export const BUSINESS_DEVICE_NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
/** `X-Paperclip-Timestamp`: Unix seconds, decimal (§9.4). */
export const BUSINESS_DEVICE_TIMESTAMP_PATTERN = /^\d{1,12}$/;
/**
 * The string a device signs (§9.4): lines joined with "\n", no trailing newline. `pathWithQuery` is exactly what
 * was sent (`/api/…`, no scheme or host); `bodySha256Hex` is the sha256 of the exact body bytes (of "" for a GET).
 */
export function buildBusinessDeviceCanonicalString(input: {
  method: string;
  pathWithQuery: string;
  timestamp: string;
  nonce: string;
  bodySha256Hex: string;
}): string {
  return [BUSINESS_DEVICE_SIGNATURE_VERSION, input.method.toUpperCase(), input.pathWithQuery, input.timestamp, input.nonce, input.bodySha256Hex].join("\n");
}
/** Device setup screen steps (§6.2.6) and their states. */
export const BUSINESS_DEVICE_SETUP_STEPS = ["choose_device", "device_setup", "public_key", "provider_user", "device_ids", "check", "schedule"] as const;
export type BusinessDeviceSetupStep = (typeof BUSINESS_DEVICE_SETUP_STEPS)[number];
export const BUSINESS_DEVICE_STEP_STATES = ["done", "current", "waiting", "blocked"] as const;
export type BusinessDeviceStepState = (typeof BUSINESS_DEVICE_STEP_STATES)[number];
/** Why a done step needed nothing now: `reused` = done earlier on this device (§9.12, steps 3–5). */
export const BUSINESS_DEVICE_STEP_NOTES = ["reused"] as const;
export type BusinessDeviceStepNote = (typeof BUSINESS_DEVICE_STEP_NOTES)[number];
export const BUSINESS_DEVICE_CANDIDATE_BLOCKED_REASONS = ["agent_not_pinned", "agent_inactive", "environment_not_allowed", "apple_device_in_use"] as const;
export type BusinessDeviceCandidateBlockedReason = (typeof BUSINESS_DEVICE_CANDIDATE_BLOCKED_REASONS)[number];
export const BUSINESS_DEVICE_AVAILABILITY = ["available", "unavailable", "retired", "unknown"] as const;
export type BusinessDeviceAvailability = (typeof BUSINESS_DEVICE_AVAILABILITY)[number];
