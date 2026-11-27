/**
 * Merge per-area fork message files into one namespace object. Area files must
 * not share a top-level key; a clash would silently drop copy, so it throws.
 */
export function mergeForkMessages(modules: Record<string, Record<string, unknown>>) {
  const merged: Record<string, unknown> = {};
  const owner: Record<string, string> = {};
  for (const [path, messages] of Object.entries(modules).sort(([a], [b]) => a.localeCompare(b))) {
    for (const [key, value] of Object.entries(messages ?? {})) {
      if (key in merged) {
        throw new Error(`Fork message key "${key}" is defined in both ${owner[key]} and ${path}`);
      }
      merged[key] = value;
      owner[key] = path;
    }
  }
  return merged;
}
