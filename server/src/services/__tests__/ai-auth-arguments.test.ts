import { describe, expect, it } from "vitest";
import { hasAuthOverrideArgument, isHooksOnlyInlineSettings } from "../ai-auth-arguments.js";

const HOOKS = JSON.stringify({
  hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/usr/local/bin/tool hook" }] }] },
});

describe("hasAuthOverrideArgument", () => {
  it("lets an inline hooks-only --settings object through", () => {
    expect(hasAuthOverrideArgument(["--settings", HOOKS])).toBe(false);
    expect(hasAuthOverrideArgument([`--settings=${HOOKS}`])).toBe(false);
    expect(hasAuthOverrideArgument(["--model", "m", "--settings", HOOKS, "--verbose"])).toBe(false);
  });

  it("still refuses a settings file, other settings keys and the other authentication arguments", () => {
    expect(hasAuthOverrideArgument(["--settings", "x.json"])).toBe(true);
    expect(hasAuthOverrideArgument(["--settings", "/opt/tools/settings.json"])).toBe(true);
    expect(hasAuthOverrideArgument(["--settings"])).toBe(true);
    expect(hasAuthOverrideArgument(["--settings", "{}"])).toBe(true);
    expect(hasAuthOverrideArgument(["--settings", JSON.stringify({ hooks: {}, apiKeyHelper: "h" })])).toBe(true);
    expect(
      hasAuthOverrideArgument(["--settings", JSON.stringify({ hooks: {}, env: { ANTHROPIC_BASE_URL: "https://example.invalid" } })]),
    ).toBe(true);
    expect(hasAuthOverrideArgument(["--settings", HOOKS, "--settings", "x.json"])).toBe(true);
    expect(hasAuthOverrideArgument(["--setting-sources", "user"])).toBe(true);
    expect(hasAuthOverrideArgument(["--config", "c.toml"])).toBe(true);
    expect(hasAuthOverrideArgument(["-c", "k=v"])).toBe(true);
    expect(hasAuthOverrideArgument(["--api-key=k"])).toBe(true);
    expect(hasAuthOverrideArgument(["--auth-token", "t"])).toBe(true);
  });

  it("ignores unrelated arguments and non-strings", () => {
    expect(hasAuthOverrideArgument(["--model", "m", 42, null, "--settingsx"])).toBe(false);
    expect(hasAuthOverrideArgument([])).toBe(false);
  });
});

describe("isHooksOnlyInlineSettings", () => {
  it("accepts hooks with an optional $schema only", () => {
    expect(isHooksOnlyInlineSettings(HOOKS)).toBe(true);
    expect(isHooksOnlyInlineSettings(JSON.stringify({ $schema: "s", hooks: {} }))).toBe(true);
  });

  it("rejects paths, invalid JSON, arrays and objects without hooks", () => {
    expect(isHooksOnlyInlineSettings("x.json")).toBe(false);
    expect(isHooksOnlyInlineSettings("{not json")).toBe(false);
    expect(isHooksOnlyInlineSettings("[]")).toBe(false);
    expect(isHooksOnlyInlineSettings(JSON.stringify({ $schema: "s" }))).toBe(false);
    expect(isHooksOnlyInlineSettings(JSON.stringify({ permissions: {} }))).toBe(false);
    expect(isHooksOnlyInlineSettings(undefined)).toBe(false);
  });
});
