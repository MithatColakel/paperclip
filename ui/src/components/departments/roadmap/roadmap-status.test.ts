import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_CHECKLIST_TEMPLATE,
  CAMPAIGN_STATUSES,
  RELEASE_CHECKLIST_TEMPLATES,
  RELEASE_PLATFORMS,
  RELEASE_STATUSES,
} from "@paperclipai/shared";
import enRoadmap from "../../../i18n/fork/en/roadmap.json";
import trRoadmap from "../../../i18n/fork/tr/roadmap.json";
import {
  RELEASE_FLOW_STEPS,
  RELEASE_FLOW_STEP_BY_STATUS,
  STATUS_TONES,
  TONE_SURFACE,
  canCancel,
  releaseFlow,
  checklistOwnerRole,
  checklistProgress,
  checklistStepId,
  toggleChecklist,
  formatMetricValue,
  guessReleasePlatform,
  hasStoreReview,
  needsConfirmation,
  nextStatuses,
  planPlatform,
  reopenStatus,
  sortPlanTasks,
  statusOrder,
  statusTone,
  stepStates,
  stepperStatuses,
} from "./roadmap-status";

describe("status order", () => {
  it("follows the shared order and leaves cancel out of the stepper", () => {
    expect(statusOrder("release")).toBe(RELEASE_STATUSES);
    expect(statusOrder("campaign")).toBe(CAMPAIGN_STATUSES);
    expect(stepperStatuses("release", "testing")).toEqual([
      "planned",
      "in_progress",
      "testing",
      "ready",
      "in_review",
      "released",
    ]);
    expect(stepperStatuses("campaign", "live")).toEqual(["idea", "planned", "preparing", "live", "measuring", "finished"]);
    expect(stepperStatuses("campaign", "stopped")).toEqual(["idea", "planned", "preparing", "live", "measuring", "stopped"]);
  });

  it("marks steps before the current one as done", () => {
    expect(stepStates("release", "testing").map((step) => step.state)).toEqual([
      "done",
      "done",
      "current",
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
    expect(stepStates("release", "released").at(-1)).toEqual({ status: "released", state: "current" });
    expect(stepStates("campaign", "stopped").at(-1)).toEqual({ status: "stopped", state: "current" });
    expect(stepStates("release", "cancelled").every((step) => step.state === "upcoming")).toBe(true);
  });

  it("moves a release one step forward until it is released", () => {
    const flow = RELEASE_STATUSES.filter((status) => status !== "cancelled");
    for (let index = 0; index < flow.length - 1; index += 1) {
      expect(nextStatuses("release", flow[index]!)).toEqual([flow[index + 1]]);
    }
    expect(nextStatuses("release", "released")).toEqual([]);
    expect(nextStatuses("release", "cancelled")).toEqual([]);
    expect(nextStatuses("release", "unknown")).toEqual([]);
  });

  it("lets a campaign be measured, kept live, finished or stopped", () => {
    expect(nextStatuses("campaign", "idea")).toEqual(["planned"]);
    expect(nextStatuses("campaign", "planned")).toEqual(["preparing"]);
    expect(nextStatuses("campaign", "preparing")).toEqual(["live"]);
    expect(nextStatuses("campaign", "live")).toEqual(["measuring", "stopped"]);
    expect(nextStatuses("campaign", "measuring")).toEqual(["finished", "live", "stopped"]);
    expect(nextStatuses("campaign", "finished")).toEqual([]);
    expect(nextStatuses("campaign", "stopped")).toEqual([]);
  });

  it("allows cancelling only plans that are still running", () => {
    expect(canCancel("planned")).toBe(true);
    expect(canCancel("in_review")).toBe(true);
    expect(canCancel("measuring")).toBe(true);
    for (const status of ["released", "finished", "stopped", "cancelled"]) expect(canCancel(status)).toBe(false);
    expect(needsConfirmation("cancelled")).toBe(true);
    expect(needsConfirmation("stopped")).toBe(true);
    expect(needsConfirmation("testing")).toBe(false);
  });

  it("gives every status a colour from the token layer", () => {
    for (const status of [...RELEASE_STATUSES, ...CAMPAIGN_STATUSES]) {
      expect(STATUS_TONES).toContain(statusTone(status));
    }
    for (const tone of STATUS_TONES) {
      const { className, hue } = TONE_SURFACE[tone];
      if (hue !== null) expect(hue).toMatch(/^--status-task-/);
      // Token classes only: no palette colours such as text-black or bg-zinc-500.
      expect(className).not.toMatch(/\b(?:text|bg|border)-(?:black|white|(?:slate|gray|zinc|neutral|stone|red|green|blue|amber)-\d+)\b/);
    }
    expect(statusTone("released")).toBe("live");
    expect(statusTone("live")).toBe("live");
    expect(statusTone("ready")).toBe("ready");
    expect(statusTone("in_review")).toBe("waiting");
    expect(statusTone("cancelled")).toBe("ended");
  });

  it("draws every tone of the legend differently", () => {
    const looks = STATUS_TONES.map((tone) => {
      const { className, hue } = TONE_SURFACE[tone];
      return `${className.split(/\s+/).sort().join(" ")}|${hue ?? "none"}`;
    });
    expect(new Set(looks).size).toBe(STATUS_TONES.length);
    // Plans that are over must not look like planned ones (same grey hue before).
    expect(TONE_SURFACE.ended.hue).not.toBe(TONE_SURFACE.planned.hue);
    expect(TONE_SURFACE.ended.className).not.toContain("status-chip");
  });
});

describe("store review by platform", () => {
  it("reads the platform stored on a release", () => {
    expect(planPlatform({ kind: "release", metadata: { platform: "server" } })).toBe("server");
    expect(planPlatform({ kind: "release", metadata: { platform: "pc" } })).toBeNull();
    expect(planPlatform({ kind: "release", metadata: {} })).toBeNull();
    expect(planPlatform({ kind: "campaign", metadata: { platform: "ios" } })).toBeNull();
  });

  it("keeps the store review only for store apps and unknown platforms", () => {
    expect(RELEASE_PLATFORMS.filter((platform) => !hasStoreReview(platform))).toEqual(["web", "backend", "server", "panel"]);
    expect(hasStoreReview(null)).toBe(true);
    expect(hasStoreReview("other")).toBe(true);
  });

  it("goes from ready straight to released without a store", () => {
    expect(stepperStatuses("release", "ready", "server")).toEqual(["planned", "in_progress", "testing", "ready", "released"]);
    expect(nextStatuses("release", "ready", "server")).toEqual(["released"]);
    expect(nextStatuses("release", "ready", "ios")).toEqual(["in_review"]);
    expect(nextStatuses("release", "ready", null)).toEqual(["in_review"]);
    expect(stepStates("release", "released", "web").map((step) => step.status)).not.toContain("in_review");
  });

  it("keeps the review step for a server release that already sits in it", () => {
    expect(stepperStatuses("release", "in_review", "server")).toContain("in_review");
    expect(nextStatuses("release", "in_review", "server")).toEqual(["released"]);
    expect(stepStates("release", "in_review", "server").find((step) => step.state === "current")?.status).toBe("in_review");
  });
});

describe("reopening a plan that is over", () => {
  it("steps back to the stage before the last one", () => {
    expect(reopenStatus("release", "released", "ios")).toBe("in_review");
    expect(reopenStatus("release", "released", "server")).toBe("ready");
    expect(reopenStatus("release", "released", null)).toBe("in_review");
    expect(reopenStatus("campaign", "finished")).toBe("measuring");
  });

  it("resumes a stopped campaign and replans a cancelled plan", () => {
    expect(reopenStatus("campaign", "stopped")).toBe("live");
    expect(reopenStatus("release", "cancelled", "ios")).toBe("planned");
    expect(reopenStatus("campaign", "cancelled")).toBe("planned");
  });

  it("offers nothing for plans that are still running", () => {
    for (const status of ["planned", "in_progress", "testing", "ready", "in_review"]) {
      expect(reopenStatus("release", status, "ios")).toBeNull();
    }
    for (const status of ["idea", "planned", "preparing", "live", "measuring"]) {
      expect(reopenStatus("campaign", status)).toBeNull();
    }
  });
});

describe("tasks in a plan", () => {
  it("sorts by priority, then open before closed, keeping the server order otherwise", () => {
    const tasks = [
      { id: "1", priority: "medium", status: "done" },
      { id: "2", priority: null, status: "todo" },
      { id: "3", priority: "critical", status: "done" },
      { id: "4", priority: "medium", status: "in_progress" },
      { id: "5", priority: "high", status: "todo" },
      { id: "6", priority: "medium", status: "todo" },
      { id: "7", priority: "low", status: "todo" },
    ];
    expect(sortPlanTasks(tasks).map((task) => task.id)).toEqual(["3", "5", "4", "6", "1", "7", "2"]);
  });
});

describe("checklist", () => {
  const checklist = [
    { key: "qa", label: "QA", done: true, doneAt: "2026-11-24T10:00:00+03:00", owner: "Ajanlar" },
    { key: "build", label: "Build", done: false, doneAt: null, owner: null },
    { key: "odd", label: "Odd", done: false, doneAt: "2026-11-20T00:00:00.000Z", owner: null },
    { key: "bad", label: "Bad", done: true, doneAt: "yesterday", owner: null },
  ];
  const now = new Date("2026-11-26T09:40:00.000Z");

  it("ticks a step and records when", () => {
    const next = toggleChecklist(checklist, "build", true, now);
    expect(next[1]).toEqual({ key: "build", label: "Build", done: true, doneAt: "2026-11-26T09:40:00.000Z", owner: null });
    expect(checklistProgress(next)).toEqual({ done: 3, total: 4 });
  });

  it("unticks a step and clears its time", () => {
    const next = toggleChecklist(checklist, "qa", false, now);
    expect(next[0]).toMatchObject({ key: "qa", done: false, doneAt: null, owner: "Ajanlar" });
  });

  it("normalises stored times so the server accepts the list", () => {
    const next = toggleChecklist(checklist, "build", true, now);
    expect(next[0]!.doneAt).toBe("2026-11-24T07:00:00.000Z");
    expect(next[2]!.doneAt).toBeNull();
    expect(next[3]!.doneAt).toBeNull();
    expect(checklist[1]!.done).toBe(false);
  });
});

describe("small helpers", () => {
  it("reads checklist owners stored as role keys or Turkish role names", () => {
    expect(checklistOwnerRole("Şirket sahibi")).toBe("company_owner");
    expect(checklistOwnerRole("Karar verenler")).toBe("deciders");
    expect(checklistOwnerRole("Ajanlar")).toBe("agents");
    expect(checklistOwnerRole("agents")).toBe("agents");
    expect(checklistOwnerRole("QA")).toBeNull();
    expect(checklistOwnerRole(null)).toBeNull();
  });

  it("translates every template step the server can store", () => {
    const templateLabels = [
      ...Object.values(RELEASE_CHECKLIST_TEMPLATES).flat(),
      ...CAMPAIGN_CHECKLIST_TEMPLATE,
    ].map((step) => step.label);
    const enSteps = enRoadmap.roadmap.steps as Record<string, string>;
    const trSteps = trRoadmap.roadmap.steps as Record<string, string>;
    for (const label of templateLabels) {
      const id = checklistStepId(label);
      expect(id, label).not.toBeNull();
      expect(enSteps[id!], label).toBeTruthy();
      // Turkish shows the template's own words.
      expect(trSteps[id!], label).toBe(label);
    }
    expect(checklistStepId("  Cihaz testi ")).toBe("device_test");
    expect(checklistStepId("Our own step")).toBeNull();
    expect(checklistStepId(null)).toBeNull();
  });

  it("guesses the release platform from the product name like the server does", () => {
    expect(guessReleasePlatform("Securezone macOS")).toBe("macos");
    expect(guessReleasePlatform("App iOS")).toBe("ios");
    expect(guessReleasePlatform("Android client")).toBe("android");
    expect(guessReleasePlatform("Control Center")).toBe("panel");
    expect(guessReleasePlatform("VPN Platform")).toBe("server");
    expect(guessReleasePlatform("Public API")).toBe("backend");
    expect(guessReleasePlatform("Website")).toBe("other");
    expect(guessReleasePlatform(null)).toBe("other");
  });

  it("formats metric values with their unit", () => {
    expect(formatMetricValue(14, "%", "en-US")).toBe("14%");
    expect(formatMetricValue(12.5, "%", "tr-TR")).toBe("%12,5");
    expect(formatMetricValue(8950, null, "tr-TR")).toBe("8.950");
    expect(formatMetricValue(3.456, "sn", "en-US")).toBe("3.46 sn");
  });
});

describe("a release's flow in the owner's words (roadmap B4)", () => {
  it("maps every release status but cancel to one of the six steps, in order", () => {
    expect(RELEASE_FLOW_STEPS).toEqual(["planned", "building", "testing", "review", "store", "live"]);
    const mapped = RELEASE_STATUSES.flatMap((status) => (status === "cancelled" ? [] : [RELEASE_FLOW_STEP_BY_STATUS[status]]));
    expect(mapped).toEqual(RELEASE_FLOW_STEPS);
  });

  it("marks the steps behind, the current one and the ones ahead", () => {
    const { steps, cancelled } = releaseFlow("ready", "ios");
    expect(cancelled).toBe(false);
    expect(steps.map((entry) => `${entry.step}:${entry.state}`)).toEqual([
      "planned:done",
      "building:done",
      "testing:done",
      "review:current",
      "store:upcoming",
      "live:upcoming",
    ]);
    expect(steps.find((entry) => entry.step === "store")?.status).toBe("in_review");
    expect(releaseFlow("released", "ios").steps.every((entry) => entry.state !== "upcoming")).toBe(true);
  });

  it("skips the store for a release that never goes through one, unless it sits there", () => {
    expect(releaseFlow("testing", "panel").steps.map((entry) => entry.step)).toEqual([
      "planned",
      "building",
      "testing",
      "review",
      "live",
    ]);
    expect(releaseFlow("in_review", "server").steps.map((entry) => entry.step)).toContain("store");
    // An unknown platform may still be a store app.
    expect(releaseFlow("planned", null).steps).toHaveLength(6);
  });

  it("has every step ahead for a cancelled release", () => {
    const { steps, cancelled } = releaseFlow("cancelled", "ios");
    expect(cancelled).toBe(true);
    expect(steps.every((entry) => entry.state === "upcoming")).toBe(true);
  });

  it("names every step in both languages", () => {
    for (const step of RELEASE_FLOW_STEPS) {
      expect(trRoadmap.roadmap.flow.steps[step]).toBeTruthy();
      expect(enRoadmap.roadmap.flow.steps[step]).toBeTruthy();
    }
    expect(trRoadmap.roadmap.flow.steps.review).toBe("İnceleme");
    expect(trRoadmap.roadmap.flow.steps.store).toBe("Mağaza");
  });
});
