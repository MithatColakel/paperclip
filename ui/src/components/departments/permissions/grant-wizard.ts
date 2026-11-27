import {
  AGENT_INTEGRATION_LIMITS_MAX,
  AGENT_INTEGRATION_VALUE_MAX_LENGTH,
  isKeylessAgentIntegration,
  type AgentIntegrationCatalogEntry,
  type AgentIntegrationEnvVar,
  type AgentIntegrationLimits,
} from "@paperclipai/shared";
import type { GrantAgentIntegrationRequest, RotateAgentIntegrationRequest } from "../../../api/agentIntegrations";
import { localizedText, type PermissionLanguage } from "./integration-status";

/**
 * Pure rules of the grant wizard (Talimat → Anahtar → Sınırlar → Dene) and the
 * key renewal form. The checks mirror the server's (`checkValues`, the limits
 * schema), so a person sees a problem before anything is sent.
 */

export const WIZARD_STEPS = ["instructions", "key", "limits", "test"] as const;
export type WizardStepKey = (typeof WIZARD_STEPS)[number];
export const LAST_STEP_INDEX = WIZARD_STEPS.length - 1;

type CatalogEntry = { envVars: ReadonlyArray<EnvVar & { required?: boolean }> };
type EnvVar = Pick<AgentIntegrationEnvVar, "name" | "secret">;

/** Built-in variables are all required; a company-defined one may be optional. */
function isRequired(envVar: { required?: boolean }) {
  return envVar.required !== false;
}

/** PEM keys and service-account JSON are pasted as whole files, so they get a multi-line box. */
export function isMultilineSecret(envVar: EnvVar): boolean {
  return envVar.secret && /(?:_PRIVATE_KEY|_JSON)$/.test(envVar.name);
}

/** The server's identifier rule: a short single-line value. */
const IDENTIFIER_RE = /^\S{1,200}$/;

export type CredentialIssue = "required" | "tooLong" | "identifierFormat";

export function credentialIssue(envVar: EnvVar, raw: string | undefined): CredentialIssue | null {
  const value = (raw ?? "").trim();
  if (!value) return "required";
  if (value.length > AGENT_INTEGRATION_VALUE_MAX_LENGTH) return "tooLong";
  if (!envVar.secret && !IDENTIFIER_RE.test(value)) return "identifierFormat";
  return null;
}

export interface CredentialCheck {
  valid: boolean;
  issues: Record<string, CredentialIssue>;
  filledCount: number;
}

/**
 * `grant`: every required variable needs a value; an optional one may stay
 * empty. `rotate`: at least one new value, and every filled one must be valid.
 * Systems without a key have nothing to fill.
 */
export function checkCredentials(
  entry: CatalogEntry,
  values: Readonly<Record<string, string>>,
  mode: "grant" | "rotate",
): CredentialCheck {
  if (isKeylessAgentIntegration(entry)) return { valid: mode === "grant", issues: {}, filledCount: 0 };
  const issues: Record<string, CredentialIssue> = {};
  let filledCount = 0;
  for (const envVar of entry.envVars) {
    const raw = values[envVar.name] ?? "";
    const filled = raw.trim().length > 0;
    if (!filled && (mode === "rotate" || !isRequired(envVar))) continue;
    const issue = credentialIssue(envVar, raw);
    if (issue) issues[envVar.name] = issue;
    if (filled) filledCount += 1;
  }
  const valid = Object.keys(issues).length === 0 && (mode === "grant" || filledCount > 0);
  return { valid, issues, filledCount };
}

export interface LimitsDraft {
  allowed: string[];
  needsDecision: string[];
  note: string;
}

export type LimitListIssue = "tooMany" | "tooLong";

export interface LimitsCheck {
  valid: boolean;
  allowed: LimitListIssue | null;
  needsDecision: LimitListIssue | null;
  note: "tooLong" | null;
}

export function normalizeLimitItems(items: readonly string[]): string[] {
  return items.map((item) => item.trim()).filter((item) => item.length > 0);
}

function limitListIssue(items: readonly string[]): LimitListIssue | null {
  const normalized = normalizeLimitItems(items);
  if (normalized.length > AGENT_INTEGRATION_LIMITS_MAX.items) return "tooMany";
  if (normalized.some((item) => item.length > AGENT_INTEGRATION_LIMITS_MAX.itemLength)) return "tooLong";
  return null;
}

export function checkLimits(draft: LimitsDraft): LimitsCheck {
  const allowed = limitListIssue(draft.allowed);
  const needsDecision = limitListIssue(draft.needsDecision);
  const note = draft.note.trim().length > AGENT_INTEGRATION_LIMITS_MAX.noteLength ? "tooLong" : null;
  return { valid: !allowed && !needsDecision && !note, allowed, needsDecision, note };
}

/** Step 3 starts from the system's suggested limits, already split, in the person's language. */
export function initialLimitsDraft(
  entry: Pick<AgentIntegrationCatalogEntry, "recommendedLimits">,
  language: PermissionLanguage,
): LimitsDraft {
  const lines = (items: AgentIntegrationCatalogEntry["recommendedLimits"]["allowed"]) =>
    items.map((item) => localizedText(item, language)).filter((text) => text.length > 0);
  return {
    allowed: lines(entry.recommendedLimits.allowed),
    needsDecision: lines(entry.recommendedLimits.needsDecision),
    note: "",
  };
}

/** Whether "Next" may leave this step. The last step submits instead. */
export function canAdvance(
  step: number,
  input: { entry: CatalogEntry; values: Readonly<Record<string, string>>; limits: LimitsDraft },
): boolean {
  if (step === 0) return true;
  if (step === 1) return checkCredentials(input.entry, input.values, "grant").valid;
  if (step === 2) return checkLimits(input.limits).valid;
  return false;
}

export function limitsForRequest(draft: LimitsDraft): AgentIntegrationLimits {
  const note = draft.note.trim();
  return {
    allowed: normalizeLimitItems(draft.allowed),
    needsDecision: normalizeLimitItems(draft.needsDecision),
    ...(note ? { note } : {}),
  };
}

/**
 * The grant body: only the system's own variable names, trimmed values (an
 * empty optional variable is left out); none for keyless systems.
 */
export function buildGrantRequest(
  entry: CatalogEntry,
  values: Readonly<Record<string, string>>,
  limits: LimitsDraft,
): GrantAgentIntegrationRequest {
  const credentials: Record<string, string> = {};
  if (!isKeylessAgentIntegration(entry)) {
    for (const envVar of entry.envVars) {
      const value = (values[envVar.name] ?? "").trim();
      if (value || isRequired(envVar)) credentials[envVar.name] = value;
    }
  }
  return { credentials, limits: limitsForRequest(limits) };
}

/** The renewal body: only the filled variables of this system. */
export function buildRotateRequest(
  entry: CatalogEntry,
  values: Readonly<Record<string, string>>,
): RotateAgentIntegrationRequest {
  const credentials: Record<string, string> = {};
  for (const envVar of entry.envVars) {
    const value = (values[envVar.name] ?? "").trim();
    if (value) credentials[envVar.name] = value;
  }
  return { credentials };
}

/**
 * What stays in the form after a submit: no secret value ever; identifiers
 * (IDs, not keys) stay so a refused request can be fixed without retyping them.
 */
export function withoutSecretValues(
  entry: CatalogEntry,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const envVar of entry.envVars) {
    const value = values[envVar.name];
    if (!envVar.secret && value) kept[envVar.name] = value;
  }
  return kept;
}

/** The secret fields that carried a value when a request was sent (they are cleared right after). */
export function filledSecretNames(entry: CatalogEntry, values: Readonly<Record<string, string>>): string[] {
  return entry.envVars
    .filter((envVar) => envVar.secret && (values[envVar.name] ?? "").trim().length > 0)
    .map((envVar) => envVar.name);
}

/**
 * After a refused request, the cleared secrets that are still empty. While any
 * is left, a renewal must not go out with only the kept identifiers: that would
 * renew the ID and leave the old key in place.
 */
export function secretsToRefill(cleared: readonly string[], values: Readonly<Record<string, string>>): string[] {
  return cleared.filter((name) => (values[name] ?? "").trim().length === 0);
}

/** Moves one row from a limit list to the other, keeping its id and text (step 3). */
export function moveLimitRow<T extends { id: number }>(
  from: readonly T[],
  to: readonly T[],
  rowId: number,
): { from: T[]; to: T[] } {
  const row = from.find((item) => item.id === rowId);
  if (!row) return { from: [...from], to: [...to] };
  return { from: from.filter((item) => item.id !== rowId), to: [...to, row] };
}

/**
 * Translation keys for a check's progress and outcome. A company system's
 * check (`env_binding`) only reads the agent's variables and calls no
 * provider, so it never says "connection".
 */
export function checkOutcomeKeys(test: AgentIntegrationCatalogEntry["test"]) {
  const binding = test === "env_binding";
  return {
    running: binding ? "permissions.wizard.test.checking" : "permissions.wizard.test.testing",
    okTitle: binding ? "permissions.wizard.test.checkOkTitle" : "permissions.wizard.test.okTitle",
    failedTitle: binding ? "permissions.wizard.test.checkFailedTitle" : "permissions.wizard.test.failedTitle",
    at: binding ? "permissions.wizard.test.checkAt" : "permissions.wizard.test.at",
  } as const;
}

/**
 * The last step's name and hint in the stepper: a provider test, a check of the
 * agent's variables (company systems; no system is called), or only saving
 * (systems that cannot be checked).
 */
export function finalStepKeys(test: AgentIntegrationCatalogEntry["test"]) {
  if (test === "env_binding") {
    return { label: "permissions.wizard.steps.check", meta: "permissions.wizard.stepMeta.check" } as const;
  }
  if (test === "none") {
    return { label: "permissions.wizard.steps.save", meta: "permissions.wizard.stepMeta.save" } as const;
  }
  return { label: "permissions.wizard.steps.test", meta: "permissions.wizard.stepMeta.test" } as const;
}

/** While a request runs, Esc and a click outside must not close a dialog (its result would be lost). */
export function holdWhileBusy(busy: boolean): ((event: Event) => void) | undefined {
  return busy ? (event: Event) => event.preventDefault() : undefined;
}
