/**
 * Fork (finance): DigitalOcean as a server-pull source of server cost (doc/business-finance.md §8.11): what the screens
 * and the server share. The owner decision of 2026-12-01 splits the DigitalOcean invoice by DigitalOcean project: a
 * company's source books only the invoice items whose project is one of the project names chosen for that source, so
 * several companies can share one DigitalOcean account (each pastes the same `billing:read` token into its own vault).
 * The protocol (URLs, invoice items, the scope probe) stays with the server provider. Public through
 * `../business-finance.ts`.
 */
import type { BusinessSourceService } from "./constants.js";

/** DigitalOcean's limit for a project name. */
export const BUSINESS_DIGITALOCEAN_PROJECT_NAME_MAX_LENGTH = 175;
/** Project names one source may book (one company's servers are normally one DigitalOcean project). */
export const BUSINESS_DIGITALOCEAN_MAX_PROJECTS = 10;

/** Services whose source books only the provider projects the owner names (`provider_project_names`). */
export const BUSINESS_PROJECT_NAME_SOURCE_SERVICES = ["digitalocean"] as const satisfies readonly BusinessSourceService[];
export function businessSourceNeedsProjectNames(service: BusinessSourceService): boolean {
  return (BUSINESS_PROJECT_NAME_SOURCE_SERVICES as readonly string[]).includes(service);
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

/**
 * One typed project name as it is stored and compared: NFC and trimmed, exactly as DigitalOcean spells it (case kept),
 * 1 to 175 characters, no control character or line break; null when it is not a usable name.
 */
export function cleanDigitaloceanProjectName(value: string): string | null {
  const name = value.normalize("NFC").trim();
  if (name.length === 0 || name.length > BUSINESS_DIGITALOCEAN_PROJECT_NAME_MAX_LENGTH || CONTROL_CHARACTERS.test(name)) return null;
  return name;
}

/** The typed names cleaned, duplicates dropped (first kept); null unless 1 to 10 usable names remain and none was unusable. */
export function cleanDigitaloceanProjectNames(values: readonly string[]): string[] | null {
  const names: string[] = [];
  for (const value of values) {
    const name = cleanDigitaloceanProjectName(value);
    if (name === null) return null;
    if (!names.includes(name)) names.push(name);
  }
  return names.length >= 1 && names.length <= BUSINESS_DIGITALOCEAN_MAX_PROJECTS ? names : null;
}

/** DigitalOcean bills calendar months; their zone is not stated, so its months and days are taken as UTC (§8.11.1). */
export const BUSINESS_DIGITALOCEAN_REPORT_TIME_ZONE = "UTC";

/**
 * The manual recurring invoice a DigitalOcean source replaces (`replaces_recurring_key`): a `servers:` recurring key
 * (`businessRecurringKey("servers", vendor)`). New sources take the key of a "DigitalOcean" vendor; the owner may pick
 * another `servers:` key or none.
 */
export const BUSINESS_DIGITALOCEAN_DEFAULT_REPLACED_KEY = "servers:digitalocean";
/** A recurring key as the database check accepts it on `replaces_recurring_key`. */
export const BUSINESS_REPLACED_RECURRING_KEY_PATTERN = /^[a-z_]+:[a-z0-9-]{1,80}$/;
/** Whether a key may be a DigitalOcean source's replaced recurring invoice (a `servers:` key). */
export function isBusinessServersRecurringKey(value: unknown): value is string {
  return typeof value === "string" && BUSINESS_REPLACED_RECURRING_KEY_PATTERN.test(value) && value.startsWith("servers:");
}
