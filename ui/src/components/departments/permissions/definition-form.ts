import {
  AGENT_INTEGRATION_LIMITS_MAX,
  COMPANY_INTEGRATION_DEFINITION_LIMITS,
  CUSTOM_AGENT_INTEGRATION_ENV_NAME_PATTERN,
  isReservedAgentIntegrationEnvName,
  looksLikeSecretEnvName,
  type AgentIntegrationText,
  type CompanyIntegrationDefinition,
} from "@paperclipai/shared";
import type { CompanyIntegrationDefinitionRequest, LocalizedTextInput } from "../../../api/agentIntegrations";
import { localizedText, type PermissionLanguage } from "./integration-status";

/**
 * Pure rules of the "Başka bir sistem tanımla" form: a company's own outside
 * system with its variable names, key steps, suggested limits and renewal.
 * They mirror the server's checks so a person sees a problem before saving.
 * The form never asks for a key value.
 */

const LIMITS = COMPANY_INTEGRATION_DEFINITION_LIMITS;

export interface DefinitionVariableDraft {
  /** Local row id (React key, focus). */
  id: number;
  name: string;
  label: string;
  secret: boolean;
  required: boolean;
  /** A variable the system already had when the form opened. */
  existing: boolean;
}

export interface DefinitionDraft {
  name: string;
  description: string;
  variables: DefinitionVariableDraft[];
  /** One step per line. */
  instructionsTr: string;
  instructionsEn: string;
  /** One limit per line. */
  allowed: string;
  needsDecision: string;
  /** Days as typed; empty for no renewal. */
  renewDays: string;
}

export type VariableIssue = "format" | "reserved" | "duplicate" | "taken" | "mustBeSecret" | "labelTooLong";
export type TextIssue = "tooMany" | "tooLong";

export interface DefinitionCheck {
  valid: boolean;
  name: "required" | "tooLong" | null;
  description: "tooLong" | null;
  /** Too many variables. */
  variableCount: boolean;
  variables: Record<number, VariableIssue>;
  /** For `taken`: the system that already uses the name. */
  takenBy: Record<number, string>;
  instructionsTr: TextIssue | null;
  instructionsEn: TextIssue | null;
  allowed: TextIssue | null;
  needsDecision: TextIssue | null;
  renewDays: "invalid" | null;
}

/** Upper case, `_` for spaces and dashes, nothing else that a variable name cannot hold. */
export function normalizeVariableName(input: string): string {
  return input
    .toLocaleUpperCase("en-US")
    .replace(/[\s-]+/g, "_")
    .replace(/[^A-Z0-9_]/g, "");
}

/** Non-empty trimmed lines of a textarea. */
export function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function linesIssue(text: string, maxItems: number, maxLength: number): TextIssue | null {
  const items = lines(text);
  if (items.length > maxItems) return "tooMany";
  if (items.some((item) => item.length > maxLength)) return "tooLong";
  return null;
}

/**
 * A new variable row. While agents hold the system it starts optional: making it
 * required at once would stop their permissions until each key is renewed (the
 * server refuses that).
 */
export function newVariableRow(id: number, held: boolean): DefinitionVariableDraft {
  return { id, name: "", label: "", secret: true, required: !held, existing: false };
}

export function emptyDefinitionDraft(nextId: () => number): DefinitionDraft {
  return {
    name: "",
    description: "",
    variables: [newVariableRow(nextId(), false)],
    instructionsTr: "",
    instructionsEn: "",
    allowed: "",
    needsDecision: "",
    renewDays: "90",
  };
}

/** The form for an existing system, in the person's language. */
export function draftFromDefinition(
  definition: Pick<CompanyIntegrationDefinition, "name" | "description" | "envVars" | "instructions" | "recommendedLimits" | "renewDays">,
  language: PermissionLanguage,
  nextId: () => number,
): DefinitionDraft {
  return {
    name: definition.name,
    description: definition.description ?? "",
    variables: definition.envVars.map((envVar) => ({
      id: nextId(),
      name: envVar.name,
      label: localizedText(envVar.label, language) === envVar.name ? "" : localizedText(envVar.label, language),
      secret: envVar.secret,
      required: envVar.required,
      existing: true,
    })),
    instructionsTr: definition.instructions.tr.join("\n"),
    instructionsEn: definition.instructions.en.join("\n"),
    allowed: definition.recommendedLimits.allowed.map((item) => localizedText(item, language)).join("\n"),
    needsDecision: definition.recommendedLimits.needsDecision.map((item) => localizedText(item, language)).join("\n"),
    renewDays: definition.renewDays === null ? "" : String(definition.renewDays),
  };
}

/**
 * Checks the form. `takenNames`: variable name → the system already using it
 * (built-in systems and the company's other systems; not this one).
 */
export function checkDefinitionDraft(draft: DefinitionDraft, takenNames: ReadonlyMap<string, string>): DefinitionCheck {
  const name = draft.name.trim();
  const variables: Record<number, VariableIssue> = {};
  const takenBy: Record<number, string> = {};
  const seen = new Set<string>();
  for (const variable of draft.variables) {
    const variableName = variable.name.trim();
    if (!CUSTOM_AGENT_INTEGRATION_ENV_NAME_PATTERN.test(variableName)) variables[variable.id] = "format";
    else if (isReservedAgentIntegrationEnvName(variableName)) variables[variable.id] = "reserved";
    else if (seen.has(variableName)) variables[variable.id] = "duplicate";
    else if (takenNames.has(variableName)) {
      variables[variable.id] = "taken";
      takenBy[variable.id] = takenNames.get(variableName)!;
    } else if (!variable.secret && looksLikeSecretEnvName(variableName)) variables[variable.id] = "mustBeSecret";
    else if (variable.label.trim().length > LIMITS.labelLength) variables[variable.id] = "labelTooLong";
    seen.add(variableName);
  }
  const renew = draft.renewDays.trim();
  const renewNumber = Number(renew);
  const check: DefinitionCheck = {
    valid: false,
    name: !name ? "required" : name.length > LIMITS.nameLength ? "tooLong" : null,
    description: draft.description.trim().length > LIMITS.descriptionLength ? "tooLong" : null,
    variableCount: draft.variables.length > LIMITS.envVars,
    variables,
    takenBy,
    instructionsTr: linesIssue(draft.instructionsTr, LIMITS.instructionItems, LIMITS.instructionLength),
    instructionsEn: linesIssue(draft.instructionsEn, LIMITS.instructionItems, LIMITS.instructionLength),
    allowed: linesIssue(draft.allowed, AGENT_INTEGRATION_LIMITS_MAX.items, AGENT_INTEGRATION_LIMITS_MAX.itemLength),
    needsDecision: linesIssue(draft.needsDecision, AGENT_INTEGRATION_LIMITS_MAX.items, AGENT_INTEGRATION_LIMITS_MAX.itemLength),
    renewDays:
      renew === "" || (/^\d+$/.test(renew) && renewNumber >= 1 && renewNumber <= LIMITS.renewDaysMax) ? null : "invalid",
  };
  check.valid =
    check.name === null &&
    check.description === null &&
    !check.variableCount &&
    Object.keys(variables).length === 0 &&
    check.instructionsTr === null &&
    check.instructionsEn === null &&
    check.allowed === null &&
    check.needsDecision === null &&
    check.renewDays === null;
  return check;
}

/**
 * A text written in the person's language. When it is unchanged from the
 * original system, the original pair is kept so the other language survives.
 */
function pairFor(text: string, language: PermissionLanguage, original: AgentIntegrationText | undefined): LocalizedTextInput {
  if (original && localizedText(original, language) === text) return { tr: original.tr, en: original.en };
  return language === "tr" ? { tr: text, en: "" } : { tr: "", en: text };
}

/** The request body; the server fills an empty language from the other one. */
export function definitionRequest(
  draft: DefinitionDraft,
  language: PermissionLanguage,
  original?: Pick<CompanyIntegrationDefinition, "envVars" | "recommendedLimits"> | null,
): CompanyIntegrationDefinitionRequest {
  const originalLimits = (list: AgentIntegrationText[] | undefined) =>
    new Map((list ?? []).map((item) => [localizedText(item, language), item]));
  const allowedOriginal = originalLimits(original?.recommendedLimits.allowed);
  const decisionOriginal = originalLimits(original?.recommendedLimits.needsDecision);
  const renew = draft.renewDays.trim();
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    envVars: draft.variables.map((variable) => {
      const name = variable.name.trim();
      const label = variable.label.trim();
      const originalVar = original?.envVars.find((envVar) => envVar.name === name);
      return {
        name,
        ...(label ? { label: pairFor(label, language, originalVar?.label) } : {}),
        secret: variable.secret,
        required: variable.required,
        // The form has no field for it; a help text set through the API stays.
        ...(originalVar?.help ? { help: { tr: originalVar.help.tr, en: originalVar.help.en } } : {}),
      };
    }),
    instructions: { tr: lines(draft.instructionsTr), en: lines(draft.instructionsEn) },
    recommendedLimits: {
      allowed: lines(draft.allowed).map((line) => pairFor(line, language, allowedOriginal.get(line))),
      needsDecision: lines(draft.needsDecision).map((line) => pairFor(line, language, decisionOriginal.get(line))),
    },
    renewDays: renew === "" ? null : Number(renew),
  };
}

/** Variable name → system name for every system except `exceptKey`. */
export function takenVariableNames(
  systems: ReadonlyArray<{ key: string; name: string; envVars: ReadonlyArray<{ name: string }> }>,
  exceptKey: string | null = null,
): Map<string, string> {
  const taken = new Map<string, string>();
  for (const system of systems) {
    if (system.key === exceptKey) continue;
    for (const envVar of system.envVars) taken.set(envVar.name, system.name);
  }
  return taken;
}
