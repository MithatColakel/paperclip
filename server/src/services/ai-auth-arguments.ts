/**
 * Fork (owner, 2026-12-03): Claude CLI arguments that can change how a run authenticates. A managed or pool
 * credential is refused when the agent's `extraArgs`/`args` carry one of them, because a config or settings
 * source could route the credential away from the provider.
 *
 * One exception: `--settings` followed by (or `--settings=` holding) an inline JSON object whose only keys are
 * `hooks` and `$schema`. Hooks cannot route a credential, and the project's `.claude/settings*.json` may already
 * carry hooks under the same check; a settings file path, an empty object, or any other key stays an override.
 */
const AUTH_OVERRIDE_ARGUMENT_RE = /^(--config|-c|--settings|--setting-sources|--api-key|--auth-token)(=|$)/;
const HOOKS_ONLY_SETTINGS_KEYS = new Set(["hooks", "$schema"]);

/** True for an inline JSON settings object with a `hooks` key and nothing else but `$schema`. */
export function isHooksOnlyInlineSettings(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (!text.startsWith("{")) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const keys = Object.keys(parsed);
  return keys.includes("hooks") && keys.every((key) => HOOKS_ONLY_SETTINGS_KEYS.has(key));
}

/** True when the arguments hold an authentication override (see the module comment for the one exception). */
export function hasAuthOverrideArgument(args: readonly unknown[]): boolean {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (typeof arg !== "string" || !AUTH_OVERRIDE_ARGUMENT_RE.test(arg)) continue;
    if (arg === "--settings" && isHooksOnlyInlineSettings(args[index + 1])) {
      index += 1;
      continue;
    }
    if (arg.startsWith("--settings=") && isHooksOnlyInlineSettings(arg.slice("--settings=".length))) continue;
    return true;
  }
  return false;
}
