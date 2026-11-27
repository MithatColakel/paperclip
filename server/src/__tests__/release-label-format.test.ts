import { describe, expect, it } from "vitest";
import {
  RELEASE_LABEL_DEFAULT_COLOR,
  RELEASE_LABEL_NAME_MAX,
  formatReleaseLabel,
  issueWaitReasonInputSchema,
  productNamesPlatform,
  releaseLabelColor,
  withReleaseLabelSuffix,
} from "@paperclipai/shared";
import { roadmapDisplayLabel } from "../services/departments/roadmap.js";

describe("formatReleaseLabel (plan §7.11)", () => {
  it("reads like the app's own version: product, platform, version", () => {
    expect(formatReleaseLabel({ productName: "Securezone", platform: "ios", version: "5.0.9" })).toBe("Securezone iOS 5.0.9");
    expect(formatReleaseLabel({ productName: "SecureField", platform: "macos", version: "7.7" })).toBe("SecureField macOS 7.7");
    expect(formatReleaseLabel({ productName: "Securezone", platform: "android", version: "5.1" })).toBe("Securezone Android 5.1");
  });

  it("leaves the platform out for servers, backends, panels and other releases", () => {
    expect(formatReleaseLabel({ productName: "VPN-Node", platform: "server", version: "3.1.8" })).toBe("VPN-Node 3.1.8");
    expect(formatReleaseLabel({ productName: "Control Center", platform: "panel", version: "F8" })).toBe("Control Center F8");
    expect(formatReleaseLabel({ productName: "Backend", platform: "backend", version: "2026.11" })).toBe("Backend 2026.11");
    expect(formatReleaseLabel({ productName: "Örnek", platform: "other", version: "1.0" })).toBe("Örnek 1.0");
  });

  it("does not repeat a platform the product name already says", () => {
    expect(formatReleaseLabel({ productName: "Securezone iOS", platform: "ios", version: "5.0.9" })).toBe("Securezone iOS 5.0.9");
    expect(formatReleaseLabel({ productName: "SecureField Mac", platform: "macos", version: "7.7" })).toBe("SecureField Mac 7.7");
    expect(formatReleaseLabel({ productName: "Machine Learning", platform: "macos", version: "1.0" })).toBe("Machine Learning macOS 1.0");
    expect(productNamesPlatform("Deneme iOS", "ios")).toBe(true);
    expect(productNamesPlatform("Machine", "macos")).toBe(false);
  });

  it("keeps a build number in the version text", () => {
    expect(formatReleaseLabel({ productName: "Securezone", platform: "ios", version: "5.0.8 (3)" })).toBe("Securezone iOS 5.0.8 (3)");
  });

  it("uses the title when the release has no version label, without repeating the product", () => {
    expect(formatReleaseLabel({ productName: "Securezone iOS", platform: "ios", title: "5.0.9" })).toBe("Securezone iOS 5.0.9");
    expect(formatReleaseLabel({ productName: "Deneme iOS", platform: "ios", title: "Deneme iOS 3.4" })).toBe("Deneme iOS 3.4");
    expect(formatReleaseLabel({ productName: "Örnek mobil uygulama", platform: "other", title: "Örnek mobil 2.4 (1)" })).toBe(
      "Örnek mobil uygulama 2.4 (1)",
    );
    expect(formatReleaseLabel({ productName: null, platform: "ios", title: "Kış sürümü" })).toBe("iOS Kış sürümü");
    expect(formatReleaseLabel({ productName: null, platform: "server", version: null, title: "Sunucular 3.2" })).toBe("Sunucular 3.2");
  });

  it("uses a version that already names the product as written", () => {
    expect(formatReleaseLabel({ productName: "VPN-Node", platform: "server", version: "VPN-Node 3.1.8" })).toBe("VPN-Node 3.1.8");
    expect(formatReleaseLabel({ productName: "Securezone", platform: "ios", version: "securezone 5.0.9" })).toBe("securezone 5.0.9");
  });

  it("stays within the 48-character label limit and keeps the version readable", () => {
    const label = formatReleaseLabel({
      productName: "Çok uzun isimli bir ürün adı ve devamında daha da uzun bir açıklama",
      platform: "ios",
      version: "12.4.1 (77)",
    });
    expect(label.length).toBeLessThanOrEqual(RELEASE_LABEL_NAME_MAX);
    expect(label.endsWith(" 12.4.1 (77)")).toBe(true);
    expect(label).toContain("…");
    const longVersion = formatReleaseLabel({ productName: "Securezone", platform: "ios", version: "x".repeat(60) });
    expect(longVersion.length).toBe(RELEASE_LABEL_NAME_MAX);
  });

  it("numbers a second release with the same name inside the limit", () => {
    expect(withReleaseLabelSuffix("Securezone iOS 5.0.9", 2)).toBe("Securezone iOS 5.0.9 (2)");
    const long = withReleaseLabelSuffix("x".repeat(48), 3);
    expect(long.length).toBe(RELEASE_LABEL_NAME_MAX);
    expect(long.endsWith(" (3)")).toBe(true);
  });

  it("takes the room colour when it is #rrggbb, else slate", () => {
    expect(releaseLabelColor("#4338ca")).toBe("#4338ca");
    expect(releaseLabelColor(" #ABCDEF ")).toBe("#ABCDEF");
    expect(releaseLabelColor("indigo")).toBe(RELEASE_LABEL_DEFAULT_COLOR);
    expect(releaseLabelColor("#fff")).toBe(RELEASE_LABEL_DEFAULT_COLOR);
    expect(releaseLabelColor(null)).toBe("#64748b");
  });
});

describe("roadmapDisplayLabel (plan §7.11.3: one name everywhere)", () => {
  it("names a release like the label its tasks carry, else like the label it would get", () => {
    const release = { kind: "release", title: "Securezone 6.0 (kopya)", label: "6.0", metadata: { platform: "ios" } };
    expect(roadmapDisplayLabel(release, "Securezone", "Securezone iOS 6.0 (2)")).toBe("Securezone iOS 6.0 (2)");
    expect(roadmapDisplayLabel(release, "Securezone", null)).toBe("Securezone iOS 6.0");
    expect(roadmapDisplayLabel({ ...release, metadata: {} }, "Deneme iOS", "  ")).toBe("Deneme iOS 6.0");
  });

  it("names a campaign by its title, with its label when the title does not carry it", () => {
    const campaign = { kind: "campaign", title: "Black Friday", label: "BF26", metadata: {} };
    expect(roadmapDisplayLabel(campaign, null, null)).toBe("Black Friday BF26");
    expect(roadmapDisplayLabel({ ...campaign, title: "Black Friday BF26" }, null, null)).toBe("Black Friday BF26");
    expect(roadmapDisplayLabel({ ...campaign, label: null }, null, "ignored")).toBe("Black Friday");
  });
});

describe("issueWaitReasonInputSchema", () => {
  it("accepts a person, device or other wait with a note", () => {
    expect(issueWaitReasonInputSchema.parse({ kind: "device", note: "  Mithat'ın iPhone'unda test  " }).note).toBe(
      "Mithat'ın iPhone'unda test",
    );
    expect(issueWaitReasonInputSchema.safeParse({ kind: "person", note: "Berfu'nun onayı", waitingOnUserId: "u-1" }).success).toBe(true);
  });

  it("refuses a blank note, an unknown kind, unknown keys and a date wait without a date", () => {
    expect(issueWaitReasonInputSchema.safeParse({ kind: "device", note: "   " }).success).toBe(false);
    expect(issueWaitReasonInputSchema.safeParse({ kind: "release", note: "5.0.8" }).success).toBe(false);
    expect(issueWaitReasonInputSchema.safeParse({ kind: "other", note: "x", extra: true }).success).toBe(false);
    expect(issueWaitReasonInputSchema.safeParse({ kind: "date", note: "Apple tatili" }).success).toBe(false);
    expect(
      issueWaitReasonInputSchema.safeParse({ kind: "date", note: "Apple tatili", untilAt: "2026-12-01T09:00:00.000Z" }).success,
    ).toBe(true);
  });
});
