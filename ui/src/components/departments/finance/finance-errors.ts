/**
 * Fork (finance): every refusal and source problem is shown with its `finance.json` text, never swallowed
 * (AGENTS.md §9, doc/business-finance.md §5.3, §11.3). The server's error body is `{ error, code?, details? }`.
 */
import { BUSINESS_FINANCE_ERROR_CODES, BUSINESS_SOURCE_ERROR_CODES } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function isFinanceErrorCode(code: string): code is keyof typeof BUSINESS_FINANCE_ERROR_CODES {
  return Object.prototype.hasOwnProperty.call(BUSINESS_FINANCE_ERROR_CODES, code);
}

function isSourceErrorCode(code: string): boolean {
  return (BUSINESS_SOURCE_ERROR_CODES as readonly string[]).includes(code);
}

/** The `code` of a refused request, when the server named one. */
export function financeErrorCode(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const body = error.body;
  if (body && typeof body === "object" && "code" in body && typeof (body as { code?: unknown }).code === "string") {
    return (body as { code: string }).code;
  }
  return null;
}

/** `details.reason` of a refused request (a fixed token, e.g. `inactive` or `missing` on `secret_missing`). */
export function financeErrorReason(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const details = (error.body as { details?: unknown } | null | undefined)?.details;
  const reason = details && typeof details === "object" ? (details as { reason?: unknown }).reason : undefined;
  return typeof reason === "string" ? reason : null;
}

function errorDetails(error: unknown): Record<string, unknown> | null {
  if (!(error instanceof ApiError)) return null;
  const details = (error.body as { details?: unknown } | null | undefined)?.details;
  return details && typeof details === "object" ? (details as Record<string, unknown>) : null;
}

/** A string field of a refused request's `details` (e.g. `reopenAfter` on `stop_card_too_soon`), else null. */
export function financeErrorDetail(error: unknown, key: string): string | null {
  const value = errorDetails(error)?.[key];
  return typeof value === "string" ? value : null;
}

/** `details.index` of a refused request (the position of the refused entry in a sent list), else null. */
export function financeErrorIndex(error: unknown): number | null {
  const value = errorDetails(error)?.index;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * A refused activation that sends the owner back to the key step (`secret_missing`, `binding_missing`,
 * `business_finance_secret_shared`): the code's text; `secret_missing` says whether the vault key is gone or no longer
 * active (`details.reason`), in the words of the source errors.
 */
export function keyRefusalText(error: unknown, t: Translate): string {
  if (financeErrorCode(error) === "secret_missing") {
    return t(financeErrorReason(error) === "inactive" ? "finance.sourceErrors.secret_inactive" : "finance.sourceErrors.secret_missing");
  }
  return financeErrorText(error, t);
}

/**
 * Fork (finance, phase 1b polish): a refused "Kurulumu iptal et". A page that still shows an open setup the device has
 * activated meanwhile gets 409 `device_setup_wrong_state` (round 6: an activated setup is never cancelled); the text
 * says it is already active and is stopped with "Bağlantıyı kes", instead of the code's general text.
 */
export function cancelRefusalText(error: unknown, t: Translate): string {
  return financeErrorCode(error) === "device_setup_wrong_state" ? t("finance.device.cancelActivated") : financeErrorText(error, t);
}

/**
 * Refusals whose `details.reason` changes what the owner should do, with a text of their own (decision 6 of the phase-3
 * integration): 409 `cash_balance_missing` for a month that ends before the typed balance's day must not ask for a
 * balance that already exists.
 */
const FINANCE_REASON_TEXTS: Readonly<Record<string, readonly string[]>> = {
  cash_balance_missing: ["balance_after_month"],
};

/** The text of a failed finance request in the UI language. */
export function financeErrorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError) {
    const code = financeErrorCode(error);
    const reason = financeErrorReason(error);
    if (code && reason && FINANCE_REASON_TEXTS[code]?.includes(reason)) return t(`finance.errors.reasons.${code}.${reason}`);
    if (code && isFinanceErrorCode(code)) return t(`finance.errors.codes.${code}`);
    if (code && isSourceErrorCode(code)) return t(`finance.sourceErrors.${code}`);
    if (error.status === 429) return t("finance.errors.rateLimited");
    if (error.status === 400) return t("finance.errors.validation");
    if (error.status === 401) return t("finance.errors.signedOut");
    return t("finance.errors.server", { status: error.status });
  }
  return t("finance.errors.network");
}

/**
 * Fork (finance) AdMob/DigitalOcean (doc §8.10, §8.11): source codes a service words its own way. AdMob's rejected key
 * means connecting with Google again ("Google'a yeniden bağlan") and its missing app is about the Google account's AdMob;
 * DigitalOcean's broad scope is a token that reaches more than billing:read.
 */
const SERVICE_SOURCE_CODE_TEXTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  admob: { auth_rejected: "financeAdmob.sourceErrors.auth_rejected", app_not_found: "financeAdmob.sourceErrors.app_not_found" },
  digitalocean: { scope_too_broad: "financeDigitalocean.sourceErrors.scope_too_broad" },
};

function serviceCodeKey(service: string | null | undefined, code: string): string | null {
  if (!service || !Object.hasOwn(SERVICE_SOURCE_CODE_TEXTS, service)) return null;
  const texts = SERVICE_SOURCE_CODE_TEXTS[service]!;
  return Object.hasOwn(texts, code) ? texts[code]! : null;
}

/**
 * A source's stored problem (`statusCode`) or a "Dene" failure code; an unknown code falls back to the server's text.
 * `service` picks a service's own wording of a code where it has one.
 */
export function sourceCodeText(
  code: string | null | undefined,
  message: string | null | undefined,
  t: Translate,
  service?: string | null,
): string {
  const own = code ? serviceCodeKey(service, code) : null;
  if (own) return t(own);
  if (code && isSourceErrorCode(code)) return t(`finance.sourceErrors.${code}`);
  if (code && isFinanceErrorCode(code)) return t(`finance.errors.codes.${code}`);
  if (message && message.trim()) return message;
  return t("finance.sourceErrors.unknown");
}
