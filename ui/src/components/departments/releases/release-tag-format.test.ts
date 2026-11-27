import { describe, expect, it } from "vitest";
import type { IssueWaitSummary } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import {
  compactReleaseMove,
  dateInputToIso,
  isoToDateInput,
  releaseChipName,
  releaseChipText,
  releaseMoveText,
  releaseWorkErrorText,
  releaseWorkRefusalText,
  waitText,
} from "./release-tag-format";
import { releaseWorkToastText } from "./release-work-toast";

const tr = i18n.getFixedT("tr", "fork") as unknown as (key: string, options?: Record<string, unknown>) => string;
const en = i18n.getFixedT("en", "fork") as unknown as (key: string, options?: Record<string, unknown>) => string;

function wait(overrides: Partial<IssueWaitSummary> = {}): IssueWaitSummary {
  return { reason: null, blockers: [], hiddenBlockerCount: 0, pendingDecision: false, ...overrides };
}

const blocker = (identifier: string) => ({ id: identifier, identifier, title: `Task ${identifier}`, status: "todo" });

describe("releaseChipText", () => {
  it("names the release and its live status in the viewer's language", () => {
    const release = { id: "r1", label: "Securezone iOS 5.0.9", version: "5.0.9", status: "testing" as const, projectId: null, archived: false };
    expect(releaseChipText(release, tr)).toBe("Sürüm: Securezone iOS 5.0.9 · Testte");
    expect(releaseChipText(release, en)).toBe("Release: Securezone iOS 5.0.9 · In testing");
  });
});

describe("releaseChipName", () => {
  it("starts with the chip's visible text: the task page says Release, a row starts with the label", () => {
    const release = { id: "r1", label: "Securezone iOS 5.0.9", version: "5.0.9", status: "testing" as const, projectId: null, archived: false };
    expect(releaseChipName(release, true, tr)).toBe("Sürüm: Securezone iOS 5.0.9 · Testte");
    expect(releaseChipName(release, false, tr)).toBe("Securezone iOS 5.0.9 · Testte");
    expect(releaseChipName({ ...release, archived: true }, false, en)).toBe("Securezone iOS 5.0.9 · In testing · Archived");
  });
});

describe("release moves", () => {
  it("drops the words both names share, keeping at least one word on each side", () => {
    expect(compactReleaseMove("Securezone iOS 5.0.8", "Securezone iOS 5.0.9")).toEqual({ from: "5.0.8", to: "5.0.9" });
    expect(compactReleaseMove("Securezone iOS 5.0.8", "SecureField iOS 7.6")).toEqual({
      from: "Securezone iOS 5.0.8",
      to: "SecureField iOS 7.6",
    });
    expect(compactReleaseMove("VPN-Node 3.1.8", "VPN-Node")).toEqual({ from: "VPN-Node 3.1.8", to: "VPN-Node" });
  });

  it("reads like the task history, with the day of the move", () => {
    const move = { releaseId: "r508", label: "Securezone iOS 5.0.8", at: "2026-11-26T12:00:00.000Z" };
    expect(releaseMoveText(move, "Securezone iOS 5.0.9", tr, "tr-TR")).toEqual({
      text: "Taşındı: 5.0.8 → 5.0.9 · 26 Kas",
      title: "Sürüm değişti: Securezone iOS 5.0.8 → Securezone iOS 5.0.9, 26 Kasım 2026",
    });
    expect(releaseMoveText(move, "Securezone iOS 5.0.9", en, "en-US").text).toBe("Moved: 5.0.8 → 5.0.9 · Nov 26");
    expect(releaseMoveText({ ...move, at: "not a date" }, "Securezone iOS 5.0.9", en, "en-US").text).toBe("Moved: 5.0.8 → 5.0.9");
  });
});

describe("waitText", () => {
  it("shows the stated wait, with the end date of a date wait", () => {
    const person = waitText(
      wait({ reason: { kind: "person", note: "Mithat'ın cihaz testi", untilAt: null, waitingOnUserId: null, waitingOnUserName: null, updatedAt: "" } }),
      tr,
      "tr-TR",
    );
    expect(person).toEqual({ what: "Mithat'ın cihaz testi", note: null, source: "reason" });
    const dated = waitText(
      wait({ reason: { kind: "date", note: "Apple tatili", untilAt: "2026-12-01T12:00:00.000Z", waitingOnUserId: null, waitingOnUserName: null, updatedAt: "" } }),
      tr,
      "tr-TR",
    );
    expect(dated.what).toBe("Apple tatili · 1 Ara");
  });

  it("lists the blocking tasks when the wait is another task, and counts the rest", () => {
    expect(waitText(wait({ blockers: [blocker("TES-5")] }), tr, "tr-TR").what).toBe("TES-5");
    expect(waitText(wait({ blockers: [blocker("TES-5"), blocker("TES-6"), blocker("TES-7")], hiddenBlockerCount: 1 }), tr, "tr-TR").what).toBe(
      "TES-5, TES-6 +2",
    );
    const taskWait = waitText(
      wait({
        blockers: [blocker("TES-9")],
        reason: { kind: "task", note: "Backend uç noktası", untilAt: null, waitingOnUserId: null, waitingOnUserName: null, updatedAt: "" },
      }),
      tr,
      "tr-TR",
    );
    expect(taskWait).toEqual({ what: "TES-9", note: "Backend uç noktası", source: "blockers" });
    expect(waitText(wait({ hiddenBlockerCount: 2 }), en, "en-US").what).toBe("2 hidden tasks");
  });

  it("falls back to a pending decision, then says no reason was given", () => {
    expect(waitText(wait({ pendingDecision: true }), tr, "tr-TR")).toEqual({ what: "bir karar", note: null, source: "decision" });
    expect(waitText(wait(), tr, "tr-TR")).toEqual({ what: "neden yazılmadı", note: null, source: "unknown" });
    expect(waitText(wait(), en, "en-US").what).toBe("no reason given");
  });
});

describe("releaseWorkErrorText", () => {
  it("translates the server's stable codes and keeps other messages", () => {
    const refusal = new ApiError("Türkçe metin", 422, { error: "Türkçe metin", code: "release_wait_is_not_blocked" });
    expect(releaseWorkErrorText(refusal, en)).toContain("mark the task done");
    expect(releaseWorkErrorText(refusal, tr)).toContain("\"bitti\" yap");
    const unknown = new ApiError("Boom", 500, { error: "Boom" });
    expect(releaseWorkErrorText(unknown, en)).toBe("Could not save. Server reply: Boom");
    expect(releaseWorkErrorText(new Error("offline"), tr)).toBe("Kaydedilemedi. Sunucunun cevabı: offline");
  });

  it("gives no text for errors without a release-work code, so upstream toasts keep theirs", () => {
    expect(releaseWorkRefusalText(new ApiError("Boom", 500, { error: "Boom" }), en)).toBeNull();
    expect(releaseWorkRefusalText(new ApiError("Nope", 422, { error: "Nope", code: "something_else" }), en)).toBeNull();
    expect(releaseWorkRefusalText(new Error("offline"), en)).toBeNull();
    const blocked = new ApiError("Türkçe metin", 422, { error: "Türkçe metin", code: "blocked_needs_wait" });
    expect(releaseWorkRefusalText(blocked, en)).toBe("To put the task on hold, say what it waits for or add the task it waits for.");
  });
});

describe("releaseWorkToastText", () => {
  it("shows a release-work refusal in the interface language and leaves other errors alone", async () => {
    const before = i18n.language;
    const blocked = new ApiError("Türkçe metin", 422, { error: "Türkçe metin", code: "blocked_needs_wait" });
    try {
      await i18n.changeLanguage("en");
      expect(releaseWorkToastText(blocked)).toBe("To put the task on hold, say what it waits for or add the task it waits for.");
      await i18n.changeLanguage("tr");
      expect(releaseWorkToastText(blocked)).toContain("\"Bekliyor\" yapmak için");
      expect(releaseWorkToastText(new Error("offline"))).toBeNull();
    } finally {
      await i18n.changeLanguage(before);
    }
  });
});

describe("date inputs", () => {
  it("round-trips a date input through ISO in the viewer's time zone", () => {
    const iso = dateInputToIso("2026-12-01");
    expect(iso).not.toBeNull();
    expect(isoToDateInput(iso)).toBe("2026-12-01");
    expect(dateInputToIso("1 Aralık")).toBeNull();
    expect(isoToDateInput(null)).toBe("");
  });
});
