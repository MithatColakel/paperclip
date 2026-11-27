import { describe, expect, it } from "vitest";
import { AGENT_INTEGRATION_CATALOG, type CompanyIntegrationDefinition } from "@paperclipai/shared";
import {
  checkDefinitionDraft,
  definitionRequest,
  draftFromDefinition,
  emptyDefinitionDraft,
  lines,
  newVariableRow,
  normalizeVariableName,
  takenVariableNames,
  type DefinitionDraft,
} from "./definition-form";

function counter() {
  let id = 0;
  return () => {
    id += 1;
    return id;
  };
}

function draft(overrides: Partial<DefinitionDraft> = {}): DefinitionDraft {
  return {
    ...emptyDefinitionDraft(counter()),
    name: "Sentry",
    variables: [{ id: 1, name: "SENTRY_AUTH_TOKEN", label: "", secret: true, required: true, existing: false }],
    ...overrides,
  };
}

const NO_TAKEN = new Map<string, string>();

const sentry: CompanyIntegrationDefinition = {
  id: "def-1",
  companyId: "company-1",
  key: "custom-sentry",
  name: "Sentry",
  description: "Hata kayıtları",
  envVars: [
    { name: "SENTRY_AUTH_TOKEN", label: { tr: "Erişim anahtarı", en: "Auth token" }, secret: true, required: true },
    { name: "SENTRY_ORG", label: { tr: "SENTRY_ORG", en: "SENTRY_ORG" }, secret: false, required: false },
  ],
  instructions: { tr: ["Settings sayfasını aç."], en: ["Open Settings."] },
  recommendedLimits: {
    allowed: [{ tr: "Kayıtları okuma", en: "Reading events" }],
    needsDecision: [{ tr: "Silme", en: "Deleting" }],
  },
  renewDays: 90,
  createdByUserId: "user-1",
  archivedAt: null,
  createdAt: "2026-11-26T09:00:00.000Z",
  updatedAt: "2026-11-26T09:00:00.000Z",
};

describe("definition form", () => {
  it("starts with one secret, required variable and a 90-day renewal", () => {
    const empty = emptyDefinitionDraft(counter());
    expect(empty.variables).toEqual([{ id: 1, name: "", label: "", secret: true, required: true, existing: false }]);
    expect(empty.renewDays).toBe("90");
  });

  it("turns what is typed into a variable name", () => {
    expect(normalizeVariableName("sentry auth-token")).toBe("SENTRY_AUTH_TOKEN");
    expect(normalizeVariableName("jira.url!")).toBe("JIRAURL");
    expect(lines("  bir \n\n iki\r\nüç  ")).toEqual(["bir", "iki", "üç"]);
  });

  it("accepts a complete form", () => {
    expect(checkDefinitionDraft(draft(), NO_TAKEN).valid).toBe(true);
    expect(checkDefinitionDraft(draft({ variables: [] }), NO_TAKEN).valid).toBe(true);
    expect(checkDefinitionDraft(draft({ renewDays: "" }), NO_TAKEN).valid).toBe(true);
  });

  it("refuses a missing name, bad, reserved, repeated, taken and key-like plain variables", () => {
    expect(checkDefinitionDraft(draft({ name: "  " }), NO_TAKEN).name).toBe("required");
    const variable = (name: string, secret = true) => ({ id: 7, name, label: "", secret, required: true, existing: false });
    expect(checkDefinitionDraft(draft({ variables: [variable("x")] }), NO_TAKEN).variables).toEqual({ 7: "format" });
    expect(checkDefinitionDraft(draft({ variables: [variable("PAPERCLIP_TOKEN")] }), NO_TAKEN).variables).toEqual({ 7: "reserved" });
    expect(checkDefinitionDraft(draft({ variables: [variable("GITHUB_TOKEN")] }), NO_TAKEN).variables).toEqual({ 7: "reserved" });
    expect(checkDefinitionDraft(draft({ variables: [variable("JIRA_API_TOKEN", false)] }), NO_TAKEN).variables).toEqual({
      7: "mustBeSecret",
    });
    const twice = checkDefinitionDraft(
      draft({ variables: [variable("JIRA_URL", false), { ...variable("JIRA_URL", false), id: 8 }] }),
      NO_TAKEN,
    );
    expect(twice.variables).toEqual({ 8: "duplicate" });
    const taken = checkDefinitionDraft(
      draft({ variables: [variable("DIGITALOCEAN_ACCESS_TOKEN")] }),
      takenVariableNames(AGENT_INTEGRATION_CATALOG),
    );
    expect(taken.variables).toEqual({ 7: "taken" });
    expect(taken.takenBy).toEqual({ 7: "DigitalOcean" });
    expect(taken.valid).toBe(false);
  });

  it("checks line counts, lengths and the renewal days", () => {
    expect(checkDefinitionDraft(draft({ allowed: Array.from({ length: 21 }, (_, i) => `satır ${i}`).join("\n") }), NO_TAKEN).allowed).toBe(
      "tooMany",
    );
    expect(checkDefinitionDraft(draft({ needsDecision: "x".repeat(301) }), NO_TAKEN).needsDecision).toBe("tooLong");
    expect(checkDefinitionDraft(draft({ instructionsEn: "y".repeat(501) }), NO_TAKEN).instructionsEn).toBe("tooLong");
    expect(checkDefinitionDraft(draft({ renewDays: "0" }), NO_TAKEN).renewDays).toBe("invalid");
    expect(checkDefinitionDraft(draft({ renewDays: "3651" }), NO_TAKEN).renewDays).toBe("invalid");
    expect(checkDefinitionDraft(draft({ renewDays: "180" }), NO_TAKEN).renewDays).toBeNull();
  });

  it("builds the request body; the server fills the other language", () => {
    const body = definitionRequest(
      draft({
        description: "  Hata kayıtları ",
        variables: [
          { id: 1, name: "SENTRY_AUTH_TOKEN", label: "Erişim anahtarı", secret: true, required: true, existing: false },
          { id: 2, name: "SENTRY_ORG", label: "", secret: false, required: false, existing: false },
        ],
        instructionsTr: "Aç\nKopyala",
        allowed: "Okuma\n",
        needsDecision: "Silme",
        renewDays: "",
      }),
      "tr",
    );
    expect(body).toEqual({
      name: "Sentry",
      description: "Hata kayıtları",
      envVars: [
        { name: "SENTRY_AUTH_TOKEN", label: { tr: "Erişim anahtarı", en: "" }, secret: true, required: true },
        { name: "SENTRY_ORG", secret: false, required: false },
      ],
      instructions: { tr: ["Aç", "Kopyala"], en: [] },
      recommendedLimits: { allowed: [{ tr: "Okuma", en: "" }], needsDecision: [{ tr: "Silme", en: "" }] },
      renewDays: null,
    });
  });

  it("opens an existing system in the person's language and keeps the other language of unchanged texts", () => {
    const form = draftFromDefinition(sentry, "en", counter());
    expect(form).toMatchObject({
      name: "Sentry",
      description: "Hata kayıtları",
      instructionsTr: "Settings sayfasını aç.",
      instructionsEn: "Open Settings.",
      allowed: "Reading events",
      needsDecision: "Deleting",
      renewDays: "90",
    });
    // A label that only repeats the variable name shows as empty.
    expect(form.variables.map((variable) => [variable.name, variable.label, variable.existing])).toEqual([
      ["SENTRY_AUTH_TOKEN", "Auth token", true],
      ["SENTRY_ORG", "", true],
    ]);
    const body = definitionRequest({ ...form, needsDecision: "Deleting\nResizing" }, "en", sentry);
    expect(body.envVars[0]).toEqual({
      name: "SENTRY_AUTH_TOKEN",
      label: { tr: "Erişim anahtarı", en: "Auth token" },
      secret: true,
      required: true,
    });
    expect(body.recommendedLimits).toEqual({
      allowed: [{ tr: "Kayıtları okuma", en: "Reading events" }],
      needsDecision: [{ tr: "Silme", en: "Deleting" }, { tr: "", en: "Resizing" }],
    });
  });

  it("starts a new variable optional while agents hold the system", () => {
    expect(newVariableRow(7, false)).toEqual({ id: 7, name: "", label: "", secret: true, required: true, existing: false });
    expect(newVariableRow(8, true)).toMatchObject({ id: 8, required: false, existing: false });
  });

  it("keeps a variable's help text, which the form does not show, when the system is saved", () => {
    const withHelp: CompanyIntegrationDefinition = {
      ...sentry,
      envVars: [{ ...sentry.envVars[0]!, help: { tr: "Settings → Auth Tokens", en: "Settings → Auth Tokens" } }],
    };
    const body = definitionRequest(draftFromDefinition(withHelp, "tr", counter()), "tr", withHelp);
    expect(body.envVars[0]).toMatchObject({ help: { tr: "Settings → Auth Tokens", en: "Settings → Auth Tokens" } });
    expect(definitionRequest(draft(), "tr").envVars[0]).not.toHaveProperty("help");
  });

  it("lists every variable name with its system, leaving out the system being edited", () => {
    const taken = takenVariableNames([...AGENT_INTEGRATION_CATALOG, { key: "custom-sentry", name: "Sentry", envVars: sentry.envVars }]);
    expect(taken.get("CLOUDFLARE_API_TOKEN")).toBe("Cloudflare");
    expect(taken.get("SENTRY_ORG")).toBe("Sentry");
    expect(takenVariableNames([{ key: "custom-sentry", name: "Sentry", envVars: sentry.envVars }], "custom-sentry").size).toBe(0);
  });
});
