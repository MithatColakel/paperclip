// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { DECISION_DELEGATION_EXCLUDED_CATEGORIES, type DecisionDetail, type DesignRevision } from "@paperclipai/shared";
import { DECISION_OUTCOME_LABEL_KEYS, DECISION_OUTCOME_TONES } from "../../DecisionCenterCard";
import {
  answeredByKey,
  categoryWord,
  decidedCompareDefaults,
  decidedRevisionDefaults,
  decisionDetailHref,
  decisionDetailKeys,
  decisionTitle,
  delegationDismissalKey,
  delegationRuleDraft,
  delegationSuggestion,
  formatWhen,
  isDecisionPath,
  isDelegationDismissed,
  outcomeLabelKey,
  outcomeTone,
  personName,
  readDelegationDismissal,
  roadmapItemName,
  taskStatusKey,
  writeDelegationDismissal,
} from "./decision-detail-model";

const ID = "9779881e-59dd-4ac5-8331-c3f403e91ad2";

/** A translator that shows the key and its values, so the tests read what was asked for. */
const t = (key: string, options?: Record<string, unknown>) =>
  options && Object.keys(options).length ? `${key}(${JSON.stringify(options)})` : key;

const room = { id: "room-1", key: "teknoloji", name: "Teknoloji", color: null };
const hint = {
  room,
  category: "technical" as const,
  approvedInARow: 5,
  streakStartsAt: "2026-11-20T08:00:00.000Z",
  streakEndsAt: "2026-11-25T08:00:00.000Z",
};
const card = {
  question: "Panel tablosuna yeni sütun eklensin mi?",
  what: "Tabloya ülke sütunu eklenir.",
  why: "Destek ekibi ülkeyi görmek istiyor.",
  ifYes: "Bu hafta eklenir.",
  ifNo: "Tablo böyle kalır.",
  technicalDetails: null,
};

function hinted(
  overrides: {
    category?: string;
    question?: string | null;
    taskTitle?: string | null;
    hint?: boolean;
    card?: Partial<typeof card> | null;
  } = {},
): Pick<DecisionDetail, "delegationHint" | "question" | "origin" | "card"> {
  return {
    delegationHint: overrides.hint === false ? null : { ...hint, category: (overrides.category ?? "technical") as never },
    question: overrides.question === undefined ? "Panel tablosuna yeni sütun eklensin mi?" : overrides.question,
    card: overrides.card === null ? null : ({ ...card, ...overrides.card } as never),
    origin: {
      task:
        overrides.taskTitle === null
          ? null
          : {
            id: "issue-1",
            identifier: "TES-1",
            title: overrides.taskTitle ?? "Panel düzeltmesi",
            status: "todo",
            project: null,
          },
      parentTask: null,
      roadmapItems: [],
      creative: null,
      preparedBy: null,
      preparedByRoom: null,
      roomLead: null,
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("B7: the suggestion to leave a decision type to its room", () => {
  it("shows the server's suggestion for an ordinary type", () => {
    expect(delegationSuggestion(hinted())).toEqual(hint);
    expect(delegationSuggestion(hinted({ hint: false }))).toBeNull();
  });

  it("never shows it for money, privacy or access decisions", () => {
    expect([...DECISION_DELEGATION_EXCLUDED_CATEGORIES].sort()).toEqual(["access_security", "budget", "legal_privacy", "pricing"]);
    for (const category of DECISION_DELEGATION_EXCLUDED_CATEGORIES) {
      expect(delegationSuggestion(hinted({ category })), category).toBeNull();
    }
  });

  it("never shows it when the question or the task is about a store submission, a release or a device test", () => {
    for (const question of [
      "Uygulama mağazaya gönderilsin mi?",
      "Sürüm yayına çıksın mı?",
      "Panel düzeltmesi canlıya çıksın mı?",
      "Cihaz testi geçti mi?",
      "Submit the build for App Review?",
      "Did the device test pass?",
      "Deploy the panel fix?",
      "Panel düzeltmesi prod'a çıksın mı?",
    ]) {
      expect(delegationSuggestion(hinted({ question, card: { question } })), question).toBeNull();
    }
    expect(delegationSuggestion(hinted({ taskTitle: "TestFlight build 2.4" }))).toBeNull();
  });

  it("reads the card too: a vague question whose proposal or outcome is a store submission or a deploy stays with the owner", () => {
    expect(delegationSuggestion(hinted({ question: "Bunu yapalım mı?", card: { question: "Bunu yapalım mı?", what: "Build App Store'a gönderilir." } }))).toBeNull();
    expect(delegationSuggestion(hinted({ question: "Bunu yapalım mı?", card: { question: "Bunu yapalım mı?", ifYes: "Düzeltme production ortamına çıkar." } }))).toBeNull();
    expect(delegationSuggestion(hinted({ question: "Bunu yapalım mı?", card: { question: "Bunu yapalım mı?", ifNo: "Cihaz testi yapılmaz." } }))).toBeNull();
  });

  it("drafts the rule with the type's name inside the sentence, in the viewer's language", () => {
    const realT = (key: string, options?: Record<string, unknown>) =>
      key === "categories.technical" ? "Teknik" : `${key}:${String(options?.category ?? "")}`;
    expect(categoryWord(realT, "technical", "tr")).toBe("teknik");
    expect(delegationRuleDraft(realT, { category: "technical" }, "tr")).toBe("decisionDetail.delegation.draft:teknik");
    const englishT = (key: string) => (key === "categories.design" ? "Design" : key);
    expect(categoryWord(englishT, "design", "en")).toBe("design");
  });

  it("remembers 'Not now' for this run of approvals only, per viewer, room and type", () => {
    expect(delegationDismissalKey("user-1", hint)).toBe("paperclip.decisionDetail.delegationDismissed.user-1.room-1.technical");
    expect(delegationDismissalKey(null, hint)).toContain(".me.room-1.technical");
    expect(isDelegationDismissed(null, hint)).toBe(false);
    // Said to this run: hidden.
    expect(isDelegationDismissed(hint.streakEndsAt, hint)).toBe(true);
    // One more approval after it: the run still began before the dismissal, so it stays hidden.
    expect(isDelegationDismissed(hint.streakEndsAt, { streakStartsAt: "2026-11-22T08:00:00.000Z" })).toBe(true);
    // A new run, all five approvals after the dismissed one: offered again.
    expect(isDelegationDismissed(hint.streakEndsAt, { streakStartsAt: "2026-11-26T08:00:00.000Z" })).toBe(false);
    expect(isDelegationDismissed("not a date", hint)).toBe(false);
  });

  it("stores the dismissal in the browser and forgets it quietly when storage is blocked", () => {
    const key = delegationDismissalKey("user-1", hint);
    writeDelegationDismissal(key, hint.streakEndsAt);
    expect(readDelegationDismissal(key)).toBe(hint.streakEndsAt);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readDelegationDismissal(key)).toBeNull();
    expect(() => writeDelegationDismissal(key, hint.streakEndsAt)).not.toThrow();
  });
});

describe("which versions a decision's pictures open with", () => {
  const keys = ["v6", "v5", "v4", "v3", "v2", "v1"];

  it("puts the decided version on the right: the one before it when it is the newest, else the newest", () => {
    expect(decidedCompareDefaults(keys, "v6")).toEqual({ left: "v5", right: "v6" });
    expect(decidedCompareDefaults(keys, "v1")).toEqual({ left: "v6", right: "v1" });
    expect(decidedCompareDefaults(keys, "v3")).toEqual({ left: "v6", right: "v3" });
    // Unknown or missing: the two newest.
    expect(decidedCompareDefaults(keys, null)).toEqual({ left: "v5", right: "v6" });
    expect(decidedCompareDefaults(keys, "gone")).toEqual({ left: "v5", right: "v6" });
  });

  function revision(key: string, values: Partial<DesignRevision> = {}): DesignRevision {
    return {
      key,
      kind: "version",
      proposal: null,
      versionId: key,
      versionNumber: 1,
      label: key,
      attachment: { id: `a-${key}`, contentType: "image/png", url: `/files/${key}` },
      note: null,
      createdBy: null,
      verdict: "pending",
      isLive: false,
      createdAt: null,
      ...values,
    } as DesignRevision;
  }

  it("keeps the picture in the app on the left and the decided revision on the right", () => {
    const revisions = [revision("r3"), revision("r2"), revision("r1"), revision("baseline", { kind: "baseline", versionId: null, isLive: true })];
    expect(decidedRevisionDefaults(revisions, "r1")).toEqual({ left: "baseline", right: "r1" });
    expect(decidedRevisionDefaults(revisions, null)).toEqual({ left: "baseline", right: "r3" });
    // The decided revision is the live one now: the revision before it goes on the left.
    const live = [revision("r3"), revision("r2", { isLive: true }), revision("r1"), revision("baseline", { kind: "baseline", versionId: null })];
    expect(decidedRevisionDefaults(live, "r2")).toEqual({ left: "r1", right: "r2" });
  });
});

describe("decision detail helpers", () => {
  it("accepts only an interaction or approval with a UUID as the page's path", () => {
    expect(isDecisionPath("interaction", ID)).toBe(true);
    expect(isDecisionPath("approval", ID.toUpperCase())).toBe(true);
    expect(isDecisionPath("decision", ID)).toBe(false);
    expect(isDecisionPath("interaction", "TES-1")).toBe(false);
    expect(isDecisionPath(undefined, undefined)).toBe(false);
    expect(decisionDetailHref("approval", ID)).toBe(`/decision-center/approval/${ID}`);
  });

  it("keeps the detail under the company's departments key, so an answer on the card refreshes it", () => {
    expect(decisionDetailKeys.detail("company-1", "interaction", ID).slice(0, 2)).toEqual(["departments", "company-1"]);
  });

  it("uses the card's words and colours for its answers and its own for the rest", () => {
    const cardKeys = DECISION_OUTCOME_LABEL_KEYS as Partial<Record<string, string>>;
    const cardTones = DECISION_OUTCOME_TONES as Partial<Record<string, string>>;
    expect(outcomeLabelKey("approved")).toBe("decisionCenter.decidedApproved");
    expect(outcomeLabelKey("changes_requested")).toBe("decisionCenter.decidedChangesRequested");
    for (const outcome of ["answered", "expired", "cancelled"] as const) {
      expect(outcomeLabelKey(outcome), outcome).toBe(cardKeys[outcome] ?? `decisionDetail.outcomes.${outcome}`);
    }
    expect(outcomeTone("approved")).toBe("--status-task-done");
    expect(outcomeTone("answered")).toBe(cardTones.answered ?? "--status-task-done");
    expect(outcomeTone("cancelled")).toBe(cardTones.cancelled ?? "--status-task-cancelled");
  });

  it("says who closed a card that ended without an answer, and who answered the rest", () => {
    expect(answeredByKey("cancelled")).toBe("decisionDetail.summary.closedBy");
    expect(answeredByKey("expired")).toBe("decisionDetail.summary.closedBy");
    expect(answeredByKey("approved")).toBe("decisionDetail.summary.answeredBy");
    expect(answeredByKey("answered")).toBe("decisionDetail.summary.answeredBy");
  });

  it("names a decision by its question, an approval by a plain title for its kind, else untitled", () => {
    const subject = { kind: "approval" as const, id: ID, type: "hire_agent", status: "pending" };
    expect(decisionTitle(t, { question: "Yeni sütun?", subject })).toBe("Yeni sütun?");
    expect(decisionTitle(t, { question: null, subject })).toBe("decisionDetail.hireTitle");
    for (const type of ["approve_ceo_strategy", "budget_override_required", "request_board_approval"]) {
      expect(decisionTitle(t, { question: "  ", subject: { ...subject, type } })).toBe(`decisionDetail.approvalTitles.${type}`);
    }
    expect(decisionTitle(t, { question: null, subject: { ...subject, kind: "interaction", type: "request_confirmation" } })).toBe(
      "decisionDetail.untitled",
    );
  });

  it("names a release by its title, adding the version label only when the title lacks it", () => {
    expect(roadmapItemName({ title: "Deneme iOS 3.4", label: "3.4" })).toBe("Deneme iOS 3.4");
    expect(roadmapItemName({ title: "Demo uygulaması", label: "1.2 (1)" })).toBe("Demo uygulaması · 1.2 (1)");
    expect(roadmapItemName({ title: "Kış kampanyası", label: null })).toBe("Kış kampanyası");
  });

  it("falls back to plain words for unknown names and statuses", () => {
    expect(personName(t, { kind: "agent", name: null })).toBe("decisionDetail.anAgent");
    expect(personName(t, { kind: "user", name: "Ayşe" })).toBe("Ayşe");
    expect(personName(t, null)).toBe("decisionDetail.aPerson");
    expect(taskStatusKey("in_review")).toBe("taskStatus.in_review");
    expect(taskStatusKey("archived")).toBe("taskStatus.other");
  });

  it("formats a time with the year only when it is another year", () => {
    const now = new Date("2026-11-27T12:00:00.000Z");
    expect(formatWhen("2026-11-26T09:30:00.000Z", "en", now)).not.toMatch(/2026/);
    expect(formatWhen("2025-11-26T09:30:00.000Z", "en", now)).toMatch(/2025/);
    expect(formatWhen(null, "tr", now)).toBe("");
    expect(formatWhen("not a date", "tr", now)).toBe("");
  });
});
