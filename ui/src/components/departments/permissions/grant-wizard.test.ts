import { describe, expect, it } from "vitest";
import {
  AGENT_INTEGRATION_LIMITS_MAX,
  AGENT_INTEGRATION_VALUE_MAX_LENGTH,
  getAgentIntegration,
  type AgentIntegrationCatalogEntry,
} from "@paperclipai/shared";
import {
  LAST_STEP_INDEX,
  WIZARD_STEPS,
  buildGrantRequest,
  buildRotateRequest,
  canAdvance,
  checkCredentials,
  checkLimits,
  checkOutcomeKeys,
  credentialIssue,
  filledSecretNames,
  finalStepKeys,
  holdWhileBusy,
  initialLimitsDraft,
  isMultilineSecret,
  limitsForRequest,
  moveLimitRow,
  normalizeLimitItems,
  secretsToRefill,
  withoutSecretValues,
  type LimitsDraft,
} from "./grant-wizard";

function entry(key: string): AgentIntegrationCatalogEntry {
  const found = getAgentIntegration(key);
  if (!found) throw new Error(`missing catalog entry ${key}`);
  return found;
}

const EMPTY_LIMITS: LimitsDraft = { allowed: [], needsDecision: [], note: "" };

describe("wizard steps", () => {
  it("has the four steps in the approved order", () => {
    expect(WIZARD_STEPS).toEqual(["instructions", "key", "limits", "test"]);
    expect(LAST_STEP_INDEX).toBe(3);
  });
});

describe("recommended limits", () => {
  it("prefills step 3 from the catalog's split lists in the person's language", () => {
    const digitalocean = entry("digitalocean");
    const tr = initialLimitsDraft(digitalocean, "tr");
    expect(tr).toEqual({
      allowed: digitalocean.recommendedLimits.allowed.map((item) => item.tr),
      needsDecision: digitalocean.recommendedLimits.needsDecision.map((item) => item.tr),
      note: "",
    });
    expect(tr.needsDecision).toHaveLength(2);
    const en = initialLimitsDraft(digitalocean, "en");
    expect(en.allowed).toEqual(digitalocean.recommendedLimits.allowed.map((item) => item.en));
  });

  it("keeps App Store Connect's one-team rule out of the limit lists", () => {
    const appStore = entry("app_store_connect");
    const draft = initialLimitsDraft(appStore, "tr");
    expect([...draft.allowed, ...draft.needsDecision].some((line) => line.includes("Apple ekibinin"))).toBe(false);
    expect(appStore.instructions.tr.some((line) => line.includes("tek bir Apple ekibinin"))).toBe(true);
  });

  it("falls back to the other language and drops empty lines", () => {
    const custom = {
      recommendedLimits: {
        allowed: [{ tr: "Okuma", en: "" }, { tr: "", en: "" }],
        needsDecision: [{ tr: "", en: "Deleting" }],
      },
    };
    expect(initialLimitsDraft(custom, "en")).toEqual({ allowed: ["Okuma"], needsDecision: ["Deleting"], note: "" });
  });
});

describe("credential fields", () => {
  it("treats key files and service-account JSON as multi-line secrets", () => {
    expect(isMultilineSecret({ name: "APPLE_ADS_PRIVATE_KEY", secret: true })).toBe(true);
    expect(isMultilineSecret({ name: "FIREBASE_SERVICE_ACCOUNT_JSON", secret: true })).toBe(true);
    expect(isMultilineSecret({ name: "DIGITALOCEAN_ACCESS_TOKEN", secret: true })).toBe(false);
    expect(isMultilineSecret({ name: "SOME_JSON", secret: false })).toBe(false);
  });

  it("checks required, length and the identifier rule", () => {
    const token = { name: "DIGITALOCEAN_ACCESS_TOKEN", secret: true };
    const identifier = { name: "APPLE_ADS_CLIENT_ID", secret: false };
    expect(credentialIssue(token, "")).toBe("required");
    expect(credentialIssue(token, "   ")).toBe("required");
    expect(credentialIssue(token, "x".repeat(AGENT_INTEGRATION_VALUE_MAX_LENGTH + 1))).toBe("tooLong");
    expect(credentialIssue(token, "line one\nline two")).toBeNull();
    expect(credentialIssue(identifier, "has a space")).toBe("identifierFormat");
    expect(credentialIssue(identifier, "x".repeat(201))).toBe("identifierFormat");
    expect(credentialIssue(identifier, "  SEARCHADS.abc-123  ")).toBeNull();
  });

  it("needs every value to grant", () => {
    const appleAds = entry("apple_ads");
    const partial = checkCredentials(appleAds, { APPLE_ADS_CLIENT_ID: "client" }, "grant");
    expect(partial.valid).toBe(false);
    expect(partial.issues).toEqual({
      APPLE_ADS_TEAM_ID: "required",
      APPLE_ADS_KEY_ID: "required",
      APPLE_ADS_ORG_ID: "required",
      APPLE_ADS_PRIVATE_KEY: "required",
    });
    const full = checkCredentials(
      appleAds,
      {
        APPLE_ADS_CLIENT_ID: "client",
        APPLE_ADS_TEAM_ID: "team",
        APPLE_ADS_KEY_ID: "key",
        APPLE_ADS_ORG_ID: "123",
        APPLE_ADS_PRIVATE_KEY: "-----BEGIN-----\nabc\n-----END-----",
      },
      "grant",
    );
    expect(full).toEqual({ valid: true, issues: {}, filledCount: 5 });
  });

  it("needs one valid new value to renew and ignores empty ones", () => {
    const appleAds = entry("apple_ads");
    expect(checkCredentials(appleAds, {}, "rotate")).toEqual({ valid: false, issues: {}, filledCount: 0 });
    expect(checkCredentials(appleAds, { APPLE_ADS_PRIVATE_KEY: "new" }, "rotate")).toEqual({
      valid: true,
      issues: {},
      filledCount: 1,
    });
    expect(checkCredentials(appleAds, { APPLE_ADS_ORG_ID: "with space" }, "rotate").issues).toEqual({
      APPLE_ADS_ORG_ID: "identifierFormat",
    });
  });

  it("has nothing to fill for systems without a key", () => {
    expect(checkCredentials(entry("github"), {}, "grant")).toEqual({ valid: true, issues: {}, filledCount: 0 });
    expect(checkCredentials(entry("adapty"), {}, "rotate").valid).toBe(false);
  });

  it("lets a company system's optional variable stay empty", () => {
    const custom = {
      envVars: [
        { name: "SENTRY_AUTH_TOKEN", secret: true, required: true },
        { name: "SENTRY_REGION", secret: false, required: false },
      ],
    };
    expect(checkCredentials(custom, { SENTRY_AUTH_TOKEN: "token" }, "grant")).toEqual({ valid: true, issues: {}, filledCount: 1 });
    expect(checkCredentials(custom, { SENTRY_REGION: "de" }, "grant").issues).toEqual({ SENTRY_AUTH_TOKEN: "required" });
    expect(checkCredentials(custom, { SENTRY_AUTH_TOKEN: "token", SENTRY_REGION: "has space" }, "grant").issues).toEqual({
      SENTRY_REGION: "identifierFormat",
    });
    expect(buildGrantRequest(custom, { SENTRY_AUTH_TOKEN: " token ", SENTRY_REGION: " " }, EMPTY_LIMITS).credentials).toEqual({
      SENTRY_AUTH_TOKEN: "token",
    });
  });
});

describe("limits", () => {
  it("drops empty lines and keeps an optional note", () => {
    expect(normalizeLimitItems(["  a ", "", " ", "b"])).toEqual(["a", "b"]);
    expect(limitsForRequest({ allowed: [" a "], needsDecision: [""], note: "  " })).toEqual({ allowed: ["a"], needsDecision: [] });
    expect(limitsForRequest({ allowed: [], needsDecision: ["b"], note: " not " })).toEqual({
      allowed: [],
      needsDecision: ["b"],
      note: "not",
    });
  });

  it("enforces the server's item count and lengths", () => {
    expect(checkLimits(EMPTY_LIMITS)).toEqual({ valid: true, allowed: null, needsDecision: null, note: null });
    const tooMany = Array.from({ length: AGENT_INTEGRATION_LIMITS_MAX.items + 1 }, (_, index) => `line ${index}`);
    expect(checkLimits({ ...EMPTY_LIMITS, allowed: tooMany }).allowed).toBe("tooMany");
    // Empty rows do not count towards the limit.
    expect(checkLimits({ ...EMPTY_LIMITS, allowed: [...tooMany.slice(1), "", ""] }).valid).toBe(true);
    const tooLong = "x".repeat(AGENT_INTEGRATION_LIMITS_MAX.itemLength + 1);
    expect(checkLimits({ ...EMPTY_LIMITS, needsDecision: [tooLong] })).toMatchObject({ valid: false, needsDecision: "tooLong" });
    const longNote = "x".repeat(AGENT_INTEGRATION_LIMITS_MAX.noteLength + 1);
    expect(checkLimits({ ...EMPTY_LIMITS, note: longNote })).toMatchObject({ valid: false, note: "tooLong" });
  });
});

describe("step validation", () => {
  const cloudflare = entry("cloudflare");

  it("always lets the instructions step continue", () => {
    expect(canAdvance(0, { entry: cloudflare, values: {}, limits: EMPTY_LIMITS })).toBe(true);
  });

  it("blocks the key step until the key is filled", () => {
    expect(canAdvance(1, { entry: cloudflare, values: {}, limits: EMPTY_LIMITS })).toBe(false);
    expect(canAdvance(1, { entry: cloudflare, values: { CLOUDFLARE_API_TOKEN: "  " }, limits: EMPTY_LIMITS })).toBe(false);
    expect(canAdvance(1, { entry: cloudflare, values: { CLOUDFLARE_API_TOKEN: "token" }, limits: EMPTY_LIMITS })).toBe(true);
    expect(canAdvance(1, { entry: entry("github"), values: {}, limits: EMPTY_LIMITS })).toBe(true);
  });

  it("blocks the limits step while a list is invalid", () => {
    const tooLong = "x".repeat(AGENT_INTEGRATION_LIMITS_MAX.itemLength + 1);
    expect(canAdvance(2, { entry: cloudflare, values: {}, limits: { ...EMPTY_LIMITS, allowed: [tooLong] } })).toBe(false);
    expect(canAdvance(2, { entry: cloudflare, values: {}, limits: { ...EMPTY_LIMITS, allowed: ["ok"] } })).toBe(true);
  });

  it("never advances past the last step (it submits instead)", () => {
    expect(canAdvance(3, { entry: cloudflare, values: { CLOUDFLARE_API_TOKEN: "token" }, limits: EMPTY_LIMITS })).toBe(false);
  });
});

describe("request bodies", () => {
  it("sends only the system's own variables, trimmed, with normalized limits", () => {
    const body = buildGrantRequest(
      entry("app_store_connect"),
      {
        APP_STORE_CONNECT_ISSUER_ID: " issuer ",
        APP_STORE_CONNECT_KEY_ID: "KEY",
        APP_STORE_CONNECT_PRIVATE_KEY: "-----BEGIN-----\nabc\n-----END-----\n",
        UNRELATED: "never sent",
      },
      { allowed: ["read", " "], needsDecision: ["submit"], note: "" },
    );
    expect(body).toEqual({
      credentials: {
        APP_STORE_CONNECT_ISSUER_ID: "issuer",
        APP_STORE_CONNECT_KEY_ID: "KEY",
        APP_STORE_CONNECT_PRIVATE_KEY: "-----BEGIN-----\nabc\n-----END-----",
      },
      limits: { allowed: ["read"], needsDecision: ["submit"] },
    });
  });

  it("sends no credentials for systems without a key", () => {
    expect(buildGrantRequest(entry("adapty"), { ANYTHING: "x" }, EMPTY_LIMITS)).toEqual({
      credentials: {},
      limits: { allowed: [], needsDecision: [] },
    });
  });

  it("renews only the filled values", () => {
    expect(
      buildRotateRequest(entry("firebase"), { FIREBASE_PROJECT_ID: " project-2 ", FIREBASE_SERVICE_ACCOUNT_JSON: "  " }),
    ).toEqual({ credentials: { FIREBASE_PROJECT_ID: "project-2" } });
  });

  it("keeps no secret value after a submit, only identifiers", () => {
    expect(
      withoutSecretValues(entry("apple_ads"), {
        APPLE_ADS_CLIENT_ID: "client",
        APPLE_ADS_TEAM_ID: "",
        APPLE_ADS_PRIVATE_KEY: "secret pem",
      }),
    ).toEqual({ APPLE_ADS_CLIENT_ID: "client" });
    expect(withoutSecretValues(entry("cloudflare"), { CLOUDFLARE_API_TOKEN: "token" })).toEqual({});
  });
});

describe("refused requests", () => {
  it("remembers which secret fields were sent, ignoring identifiers and empty fields", () => {
    expect(
      filledSecretNames(entry("apple_ads"), {
        APPLE_ADS_CLIENT_ID: "client",
        APPLE_ADS_PRIVATE_KEY: " pem ",
      }),
    ).toEqual(["APPLE_ADS_PRIVATE_KEY"]);
    expect(filledSecretNames(entry("firebase"), { FIREBASE_PROJECT_ID: "p", FIREBASE_SERVICE_ACCOUNT_JSON: "  " })).toEqual([]);
    expect(filledSecretNames(entry("github"), {})).toEqual([]);
  });

  it("asks for the cleared secrets until each is pasted again", () => {
    const cleared = ["APPLE_ADS_PRIVATE_KEY"];
    // Only the kept identifier: a renewal would leave the old key in place, so it is blocked.
    expect(secretsToRefill(cleared, { APPLE_ADS_CLIENT_ID: "client" })).toEqual(["APPLE_ADS_PRIVATE_KEY"]);
    expect(secretsToRefill(cleared, { APPLE_ADS_PRIVATE_KEY: "  " })).toEqual(["APPLE_ADS_PRIVATE_KEY"]);
    expect(secretsToRefill(cleared, { APPLE_ADS_PRIVATE_KEY: "new pem" })).toEqual([]);
    expect(secretsToRefill([], {})).toEqual([]);
  });
});

describe("moving limit lines", () => {
  const allowed = [
    { id: 1, text: "Okur." },
    { id: 2, text: "Main dalına göndermez." },
  ];
  const decision = [{ id: 3, text: "Silme için karar ister." }];

  it("moves one line to the end of the other list and keeps its id", () => {
    expect(moveLimitRow(allowed, decision, 2)).toEqual({
      from: [{ id: 1, text: "Okur." }],
      to: [
        { id: 3, text: "Silme için karar ister." },
        { id: 2, text: "Main dalına göndermez." },
      ],
    });
  });

  it("changes nothing for an unknown line", () => {
    expect(moveLimitRow(allowed, decision, 99)).toEqual({ from: allowed, to: decision });
  });
});

describe("dialog close while busy", () => {
  it("blocks Esc and outside clicks only while a request runs", () => {
    const handler = holdWhileBusy(true)!;
    const event = new Event("keydown", { cancelable: true });
    handler(event);
    expect(event.defaultPrevented).toBe(true);
    expect(holdWhileBusy(false)).toBeUndefined();
  });
});

describe("check wording", () => {
  it("never calls a company system's variable check a connection test", () => {
    expect(checkOutcomeKeys("env_binding")).toEqual({
      running: "permissions.wizard.test.checking",
      okTitle: "permissions.wizard.test.checkOkTitle",
      failedTitle: "permissions.wizard.test.checkFailedTitle",
      at: "permissions.wizard.test.checkAt",
    });
    expect(checkOutcomeKeys("digitalocean_account")).toEqual({
      running: "permissions.wizard.test.testing",
      okTitle: "permissions.wizard.test.okTitle",
      failedTitle: "permissions.wizard.test.failedTitle",
      at: "permissions.wizard.test.at",
    });
  });

  it("names the last step by what it does: a provider test, a variable check or only saving", () => {
    expect(finalStepKeys("env_binding")).toEqual({
      label: "permissions.wizard.steps.check",
      meta: "permissions.wizard.stepMeta.check",
    });
    expect(finalStepKeys("cloudflare_token_verify")).toEqual({
      label: "permissions.wizard.steps.test",
      meta: "permissions.wizard.stepMeta.test",
    });
    expect(finalStepKeys("none")).toEqual({
      label: "permissions.wizard.steps.save",
      meta: "permissions.wizard.stepMeta.save",
    });
  });
});
