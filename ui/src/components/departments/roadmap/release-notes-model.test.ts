import { describe, expect, it } from "vitest";
import { RELEASE_NOTE_ERROR_CODES, type RoadmapItemSummary } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { FORK_NAMESPACE, i18n } from "../../../i18n";
import {
  addableStoreLocales,
  charactersLeft,
  checkNewStoreLocale,
  clip,
  companyIdentifierTest,
  defaultStoreLocale,
  noteChangedSince,
  noteEditBase,
  noteSegments,
  orderStoreLocales,
  releaseErrorCode,
  storeLocaleDir,
  storeLocaleName,
  storeLocaleTag,
} from "./release-notes-model";
import {
  FixLinkError,
  canMoveTask,
  canReworkTask,
  finishFix,
  fixTaskCreateBody,
  moveTargetName,
  moveTargets,
  pendingFix,
  rememberFixCreated,
  startFix,
  taskReference,
} from "./task-actions";

describe("release note helpers", () => {
  it("names store languages in the viewer's language and keeps the code", () => {
    expect(storeLocaleName("tr", "tr-TR")).toBe("Türkçe (tr)");
    expect(storeLocaleName("en-US", "en-US")).toBe("American English (en-US)");
    expect(storeLocaleTag("en-US")).toBe("EN-US");
    expect(storeLocaleDir("ar-SA")).toBe("rtl");
    expect(storeLocaleDir("he")).toBe("rtl");
    expect(storeLocaleDir("tr")).toBe("ltr");
  });

  it("orders store languages steadily and opens the viewer's own first", () => {
    expect(orderStoreLocales(["ar-SA", "zz", "en-US", "tr", "aa"])).toEqual(["tr", "en-US", "ar-SA", "aa", "zz"]);
    expect(defaultStoreLocale(["tr", "en-US"], "en")).toBe("en-US");
    expect(defaultStoreLocale(["ar-SA", "tr"], "en")).toBe("tr");
    expect(defaultStoreLocale(["tr", "en-US"], "tr")).toBe("tr");
  });

  it("offers the common store languages that have no text yet", () => {
    const offered = addableStoreLocales(["tr", "en-US"]);
    expect(offered[0]).toBe("en-GB");
    expect(offered).not.toContain("tr");
    expect(offered).toContain("ar-SA");
  });

  it("accepts a typed language code in the form the server stores", () => {
    expect(checkNewStoreLocale("EN_gb", ["tr"])).toEqual({ ok: true, locale: "en-GB" });
    expect(checkNewStoreLocale("tr", ["tr"])).toEqual({ ok: false, reason: "exists" });
    expect(checkNewStoreLocale("türkçe", [])).toEqual({ ok: false, reason: "invalid" });
  });

  it("counts characters as the stores count them", () => {
    expect(charactersLeft("abc", 5)).toBe(2);
    expect(charactersLeft("🎉🎉", 2)).toBe(0);
    expect(charactersLeft("a".repeat(501), 500)).toBe(-1);
  });

  it("links only the identifiers of the plan's tasks", () => {
    expect(noteSegments("- Restore fixed. (TES-1)\n- Login (TES-22, OTHER-3)", new Set(["TES-1", "TES-22"]))).toEqual([
      { text: "- Restore fixed. (" },
      { text: "TES-1", identifier: "TES-1" },
      { text: ")\n- Login (" },
      { text: "TES-22", identifier: "TES-22" },
      { text: ", OTHER-3)" },
    ]);
    expect(noteSegments("No ids here.", new Set(["TES-1"]))).toEqual([{ text: "No ids here." }]);
    // The version history links the company's own identifiers.
    const isCompanyTask = companyIdentifierTest("tes");
    expect(isCompanyTask("TES-9")).toBe(true);
    expect(isCompanyTask("OTHER-9")).toBe(false);
    expect(companyIdentifierTest(null)("TES-9")).toBe(false);
  });

  it("reads the stable code and params of a release-note error", () => {
    const error = new ApiError("Metin çok uzun", 422, {
      error: "Metin çok uzun",
      code: "release_note_too_long",
      details: { code: "release_note_too_long", params: { max: 500, length: 501 } },
    });
    expect(releaseErrorCode(error)).toEqual({ code: "release_note_too_long", params: { max: 500, length: 501 } });
    expect(releaseErrorCode(new ApiError("x", 500, { error: "x", code: "something_else" }))).toBeNull();
    expect(releaseErrorCode(new Error("network"))).toBeNull();
  });

  it("has a Turkish and an English text for every release-note error code", () => {
    for (const code of RELEASE_NOTE_ERROR_CODES) {
      for (const lng of ["tr", "en"]) {
        expect(i18n.exists(`roadmap.releaseNotes.errors.${code}`, { ns: FORK_NAMESPACE, lng }), `${lng}: ${code}`).toBe(true);
      }
    }
    expect(releaseErrorCode(new ApiError("x", 403, { error: "x", code: "release_note_remove_requires_person" }))?.code).toBe(
      "release_note_remove_requires_person",
    );
  });

  it("tells when a note moved on since editing started", () => {
    const base = noteEditBase({ updatedAt: "2026-11-25T10:00:00.000Z" });
    expect(base).toEqual({ updatedAt: "2026-11-25T10:00:00.000Z" });
    expect(noteChangedSince(base, { updatedAt: "2026-11-25T10:00:00.000Z" })).toBe(false);
    // Changed by someone else, or removed meanwhile.
    expect(noteChangedSince(base, { updatedAt: "2026-11-26T09:00:00.000Z" })).toBe(true);
    expect(noteChangedSince(base, null)).toBe(true);
    // A new language: someone else wrote it first.
    expect(noteChangedSince(noteEditBase(null), null)).toBe(false);
    expect(noteChangedSince(noteEditBase(undefined), { updatedAt: "2026-11-26T09:00:00.000Z" })).toBe(true);
    expect(noteChangedSince(null, { updatedAt: "2026-11-26T09:00:00.000Z" })).toBe(false);
  });

  it("shortens long text with an ellipsis", () => {
    expect(clip("  short  ", 10)).toBe("short");
    expect(clip("abcdefghij", 5)).toBe("abcd…");
  });
});

describe("task action helpers", () => {
  const plan = (overrides: Partial<RoadmapItemSummary> & { id: string }): RoadmapItemSummary =>
    ({
      kind: "release",
      projectId: "project-a",
      title: overrides.id,
      status: "planned",
      targetDate: null,
      archivedAt: null,
      ...overrides,
    }) as RoadmapItemSummary;

  it("reworks finished work and moves open work of a release", () => {
    expect(canReworkTask("done")).toBe(true);
    expect(canReworkTask("in_review")).toBe(false);
    expect(canMoveTask({ kind: "release" }, "todo")).toBe(true);
    expect(canMoveTask({ kind: "release" }, "done")).toBe(false);
    expect(canMoveTask({ kind: "campaign" }, "todo")).toBe(false);
  });

  it("moves only to the product's other open releases, soonest first", () => {
    const targets = moveTargets(
      [
        plan({ id: "current" }),
        plan({ id: "later", targetDate: "2027-01-10" }),
        plan({ id: "undated" }),
        plan({ id: "soon", targetDate: "2026-12-20" }),
        plan({ id: "released", status: "released" }),
        plan({ id: "archived", archivedAt: "2026-11-01T00:00:00.000Z" }),
        plan({ id: "other-product", projectId: "project-b" }),
        plan({ id: "campaign", kind: "campaign" }),
      ],
      { id: "current", kind: "release", projectId: "project-a" },
    );
    expect(targets.map((target) => target.id)).toEqual(["soon", "later", "undated"]);
    expect(moveTargets([plan({ id: "x" })], { id: "y", kind: "campaign", projectId: "project-a" })).toEqual([]);
  });

  it("keeps a task on its platform and lists undated releases in version order", () => {
    const ios = { platform: "ios" };
    const targets = moveTargets(
      [
        plan({ id: "ios-9.10", title: "Deneme iOS 9.10", metadata: ios }),
        plan({ id: "ios-9.9", title: "Deneme iOS 9.9", metadata: ios }),
        plan({ id: "mac-9.12", title: "Deneme macOS 9.12", metadata: { platform: "macos" } }),
        plan({ id: "unknown", title: "Deneme 9.11" }),
      ],
      { id: "current", kind: "release", projectId: "project-a", metadata: ios },
    );
    // No macOS release for an iOS task; a release that names no platform stays possible.
    expect(targets.map((target) => target.id)).toEqual(["unknown", "ios-9.9", "ios-9.10"]);
    // The server's one name wins over the title.
    expect(moveTargetName(plan({ id: "a", title: "Örnek mobil 2.4 (1)", displayLabel: "Örnek mobil uygulama 2.4 (1)" }))).toBe(
      "Örnek mobil uygulama 2.4 (1)",
    );
    expect(moveTargetName(plan({ id: "b", title: "Securezone 5.0.9" }))).toBe("Securezone 5.0.9");
  });

  it("builds a fix task for the same product, goal, priority and assignee", () => {
    expect(
      fixTaskCreateBody({
        source: { projectId: "p", goalId: "g", priority: "high", assigneeAgentId: "a", assigneeUserId: "u" },
        title: "Düzeltme: Black Friday ekranı",
        description: "Ne düzeltilecek: fiyat satırı",
        idempotencyKey: "key-1",
      }),
    ).toEqual({
      title: "Düzeltme: Black Friday ekranı",
      description: "Ne düzeltilecek: fiyat satırı",
      priority: "high",
      idempotencyKey: "key-1",
      projectId: "p",
      goalId: "g",
      assigneeAgentId: "a",
    });
    const forPerson = fixTaskCreateBody({
      source: { projectId: null, priority: "medium", assigneeAgentId: null, assigneeUserId: "u" },
      title: `Düzeltme: ${"x".repeat(300)}`,
      description: "d",
      idempotencyKey: "key-2",
    });
    expect(forPerson.assigneeUserId).toBe("u");
    expect(forPerson).not.toHaveProperty("projectId");
    expect(String(forPerson.title)).toHaveLength(240);
  });

  it("names a task by its identifier and title", () => {
    expect(taskReference({ identifier: "TES-4", title: "Restore" })).toBe("TES-4 Restore");
    expect(taskReference({ identifier: null, title: "Restore" })).toBe("Restore");
  });

  it("keeps one idempotency key per task and plan until the fix task is linked", () => {
    let keys = 0;
    const newKey = () => `key-${(keys += 1)}`;
    expect(pendingFix("plan-1", "task-1")).toBeNull();
    const first = startFix("plan-1", "task-1", "Fiyat satırı kesik", newKey);
    expect(first).toEqual({ idempotencyKey: "key-1", note: "Fiyat satırı kesik", created: null });
    // A retry (also after the dialog closed) reuses the key; the note follows the latest try.
    expect(startFix("plan-1", "task-1", "Fiyat satırı Arapçada kesik", newKey)).toEqual({
      idempotencyKey: "key-1",
      note: "Fiyat satırı Arapçada kesik",
      created: null,
    });
    // Another plan or task is another fix.
    expect(startFix("plan-2", "task-1", "x", newKey).idempotencyKey).toBe("key-2");
    rememberFixCreated("plan-1", "task-1", { id: "issue-9", identifier: "TES-9", title: "Düzeltme: Fiyat" });
    // Once the task is open, its note no longer changes.
    expect(startFix("plan-1", "task-1", "başka not", newKey)).toMatchObject({
      idempotencyKey: "key-1",
      note: "Fiyat satırı Arapçada kesik",
      created: { id: "issue-9" },
    });
    finishFix("plan-1", "task-1");
    finishFix("plan-2", "task-1");
    expect(pendingFix("plan-1", "task-1")).toBeNull();
    expect(startFix("plan-1", "task-1", "yeni düzeltme", newKey).idempotencyKey).toBe("key-3");
    finishFix("plan-1", "task-1");

    const error = new FixLinkError({ id: "issue-9", identifier: "TES-9", title: "x" }, new Error("Release is archived"));
    expect(error.message).toBe("Release is archived");
    expect(error.created.identifier).toBe("TES-9");
  });
});
