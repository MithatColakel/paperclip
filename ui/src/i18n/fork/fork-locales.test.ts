import { describe, expect, it } from "vitest";

import { validateLocaleMessages } from "../locale-validation";
import { mergeForkMessages } from "../fork-messages";

const en = import.meta.glob("./en/*.json", { eager: true, import: "default" }) as Record<string, Record<string, unknown>>;
const tr = import.meta.glob("./tr/*.json", { eager: true, import: "default" }) as Record<string, Record<string, unknown>>;

const stem = (path: string) => path.split("/").pop() ?? path;

describe("fork locale messages", () => {
  it("has the same area files in Turkish and English", () => {
    expect(Object.keys(tr).map(stem).sort()).toEqual(Object.keys(en).map(stem).sort());
  });

  it("keeps every Turkish and English area file key-identical and free of unsafe content", () => {
    for (const [path, messages] of Object.entries(en)) {
      const trMessages = tr[path.replace("./en/", "./tr/")];
      expect(validateLocaleMessages(trMessages, messages), path).toEqual([]);
      expect(validateLocaleMessages(messages, trMessages), path).toEqual([]);
    }
  });

  it("never defines the same top-level key in two area files", () => {
    expect(() => mergeForkMessages(en)).not.toThrow();
    expect(() => mergeForkMessages(tr)).not.toThrow();
  });
});
