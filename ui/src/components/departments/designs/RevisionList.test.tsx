// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DesignRevision } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { RevisionList } from "./RevisionList";
import { compareDefaults, proposalHistoryState, revisionLabelParts } from "./design-model";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function revision(overrides: Partial<DesignRevision>): DesignRevision {
  return {
    key: "v",
    kind: "version",
    proposal: { id: "p-1", issueId: "i-1", identifier: "TES-1", title: "Paywall: düzeltme", stage: "revision", ordinal: 1, intent: "fix" },
    versionId: "v",
    versionNumber: 1,
    label: "Öneri 1 · v1",
    attachment: { id: "a", contentType: "image/png", url: "/api/attachments/a/content" },
    note: null,
    createdBy: null,
    verdict: "none",
    isLive: false,
    createdAt: "2026-12-03T12:00:00.000Z",
    ...overrides,
  };
}

/**
 * Fork (design fix): a screen's history after a rejected fix was approved as v2.
 * Newest first: the approved fix (now the screen's current design), the
 * rejected v1 with its reason, a cancelled design change, the picture the fix
 * replaced.
 */
const HISTORY: DesignRevision[] = [
  revision({
    key: "v2",
    versionId: "v2",
    versionNumber: 2,
    label: "Öneri 2 · v2",
    proposal: { id: "p-2", issueId: "i-2", identifier: "TES-9", title: "Paywall: düzeltme", stage: "final", ordinal: 2, intent: "fix" },
    verdict: "approved",
    isCurrent: true,
  }),
  revision({
    key: "v1",
    versionId: "v1",
    versionNumber: 1,
    label: "Öneri 2 · v1",
    proposal: { id: "p-2", issueId: "i-2", identifier: "TES-9", title: "Paywall: düzeltme", stage: "final", ordinal: 2, intent: "fix" },
    verdict: "rejected",
    decisionNote: "Kapat düğmesi taşmış.",
    decidedByName: "Karar Veren A",
  }),
  revision({
    key: "c1",
    versionId: "c1",
    label: "Öneri 1 · v1",
    proposal: { id: "p-1", issueId: "i-1", identifier: "TES-4", title: "Paywall: tasarım değişikliği", stage: "cancelled", ordinal: 1, intent: "change" },
    verdict: "rejected",
  }),
  revision({
    key: "replaced:p-2",
    kind: "replaced",
    proposal: null,
    versionId: null,
    versionNumber: null,
    label: "Uygulamadaki",
    verdict: "none",
  }),
];

let container: HTMLDivElement;
let root: Root;

async function render(revisions: DesignRevision[]) {
  await act(async () => {
    root.render(
      <RevisionList revisions={revisions} selectedKey={null} onSelect={() => undefined} baselineVersionLabel={null} openProposalId={null} />,
    );
  });
}

function rows() {
  return [...container.querySelectorAll("li")].map((entry) => entry.textContent ?? "");
}

describe("RevisionList (design fix)", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("names each version's proposal intent and state, the current design and the reason of a no", async () => {
    await render(HISTORY);
    const [approved, rejected, cancelled, replaced] = rows();
    expect(approved).toContain("Öneri 2 · v2");
    expect(approved).toContain("Güncel");
    expect(approved).toContain("Düzeltme");
    expect(approved).toContain("Onaylandı");
    expect(approved).toContain("TES-9");
    expect(rejected).toContain("Reddedildi");
    expect(rejected).toContain("Karar Veren A: Kapat düğmesi taşmış.");
    expect(rejected).not.toContain("Güncel");
    // The rejected v1 of an approved fix does not also read "Onaylandı": the proposal's state is not repeated there.
    expect(rejected).not.toContain("Onaylandı");
    expect(cancelled).toContain("Tasarım değişikliği");
    expect(cancelled).toContain("İptal edildi");
    // The picture an approved fix replaced stays in the history.
    expect(replaced).toContain("Önceki · Uygulamadaki");
  });

  it("says nothing of an intent for a proposal made before intents, and leaves an open one's state to its decision chip", async () => {
    await render([
      revision({
        key: "old",
        proposal: { id: "p-0", issueId: "i-0", identifier: "TES-2", title: "Eski", stage: "revision", ordinal: 1 },
        verdict: "pending",
      }),
    ]);
    const [row] = rows();
    expect(row).toContain("Karar bekliyor");
    expect(row).not.toContain("Düzeltme");
    expect(row).not.toContain("Açık");
  });
});

describe("design-model helpers (design fix)", () => {
  it("labels a replaced picture with its stored label, or as the earlier picture in the app", () => {
    expect(revisionLabelParts({ kind: "replaced", proposal: null, versionNumber: null, label: "5.0.8" }, null)).toEqual({
      key: "designs.revisions.replaced",
      values: { label: "5.0.8" },
    });
    expect(revisionLabelParts({ kind: "replaced", proposal: null, versionNumber: null, label: "Uygulamadaki" }, null)).toEqual({
      key: "designs.revisions.replacedBaseline",
      values: {},
    });
  });

  it("reads a proposal's stage as its state in the history", () => {
    expect(proposalHistoryState("revision")).toBe("open");
    expect(proposalHistoryState("brief")).toBe("open");
    expect(proposalHistoryState("final")).toBe("approved");
    expect(proposalHistoryState("live")).toBe("inApp");
    expect(proposalHistoryState("measuring")).toBe("inApp");
    expect(proposalHistoryState("cancelled")).toBe("cancelled");
    expect(proposalHistoryState("stopped")).toBe("stopped");
    expect(proposalHistoryState("finished")).toBe("finished");
  });

  it("compares the current design with the newest version when nothing is in the app yet", () => {
    const defaults = compareDefaults([
      { key: "v3", kind: "version", isLive: false, attachment: HISTORY[0]!.attachment },
      { key: "v2", kind: "version", isLive: false, isCurrent: true, attachment: HISTORY[0]!.attachment },
      { key: "replaced:p-2", kind: "replaced", isLive: false, attachment: HISTORY[0]!.attachment },
    ]);
    expect(defaults).toEqual({ left: "v2", right: "v3" });
  });
});
