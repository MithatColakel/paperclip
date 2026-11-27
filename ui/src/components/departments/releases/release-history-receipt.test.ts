import { describe, expect, it } from "vitest";
import { readIssueChangeReceipt } from "../../../lib/issue-change-receipt";

/**
 * The release-work activity entries carry `details.changes`, so the task
 * history (the Activity tab of the classic task page) shows them as receipt
 * rows without any fork code in the upstream renderer (plan §7.11 item 2:
 * "the move shows in the task's history, 5.0.8 → 5.0.9").
 */
describe("release work entries in the task history", () => {
  it("shows a move between releases as one receipt row", () => {
    const details = {
      identifier: "VPN-1201",
      fromRoadmapItemId: "3f2b7c1e-8d4a-4b6f-9a2e-5c7d1e0f4a21",
      toRoadmapItemId: "9a1d2c3b-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
      fromRelease: "Securezone iOS 5.0.8",
      toRelease: "Securezone iOS 5.0.9",
      changes: { release: { from: "Securezone iOS 5.0.8", to: "Securezone iOS 5.0.9" } },
    };
    expect(readIssueChangeReceipt(details)).toEqual([
      { field: "release", label: "Release", from: "Securezone iOS 5.0.8", to: "Securezone iOS 5.0.9", truncated: false },
    ]);
  });

  it("shows a task leaving its release as 'none'", () => {
    const details = { changes: { release: { from: "SecureField macOS 7.6", to: null } } };
    expect(readIssueChangeReceipt(details)).toEqual([
      { field: "release", label: "Release", from: "SecureField macOS 7.6", to: "none", truncated: false },
    ]);
  });

  it("shows what a blocked task waits for, and its removal", () => {
    expect(
      readIssueChangeReceipt({ kind: "device", changes: { waitReason: { from: null, to: "Berna iPhone'unda cihaz testi" } } }),
    ).toEqual([
      { field: "waitReason", label: "Wait reason", from: "none", to: "Berna iPhone'unda cihaz testi", truncated: false },
    ]);
    expect(
      readIssueChangeReceipt({ reason: "left_blocked", changes: { waitReason: { from: "Berna iPhone'unda cihaz testi", to: null } } }),
    ).toEqual([
      { field: "waitReason", label: "Wait reason", from: "Berna iPhone'unda cihaz testi", to: "none", truncated: false },
    ]);
  });
});
