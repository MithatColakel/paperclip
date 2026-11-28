import { beforeAll, describe, expect, it } from "vitest";
import type { DecisionHistoryItem } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import {
  FOLLOW_UP_ALARM_OUTCOMES,
  FOLLOW_UP_IDLE_TONE,
  FOLLOW_UP_TONES,
  HISTORY_DEFAULT_DAYS,
  HISTORY_REFETCH_MS,
  followUpItems,
  followUpView,
  formatAnsweredAt,
  historyQuestion,
  nextDecisionLabelKey,
  parseHistoryDays,
  taskHref,
  writeHistoryDays,
} from "./decision-history-model";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, { ns: "fork", ...options });

function row(overrides: Partial<DecisionHistoryItem> = {}): DecisionHistoryItem {
  return {
    subjectKind: "interaction",
    subjectId: "subject-1",
    kind: "request_confirmation",
    question: "Düğme eklensin mi?",
    outcome: "approved",
    answeredAt: "2026-11-26T10:00:00.000Z",
    note: null,
    room: null,
    category: null,
    task: { id: "task-1", identifier: "TES-1", title: "Düğme", status: "in_progress", assignee: null },
    roomLead: null,
    lastActivityAt: null,
    idleHours: 2,
    idle: false,
    waitReason: null,
    nextDecision: null,
    followUp: "started",
    ...overrides,
  };
}

describe("decision history model", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  it("reads and writes the window in the address, 30 days by default, and refreshes every five minutes", () => {
    expect(HISTORY_DEFAULT_DAYS).toBe(30);
    expect(HISTORY_REFETCH_MS).toBe(5 * 60 * 1000);
    expect(parseHistoryDays(null)).toBe(30);
    expect(parseHistoryDays("7")).toBe(7);
    expect(parseHistoryDays("90")).toBe(90);
    expect(parseHistoryDays("45")).toBe(30);
    expect(parseHistoryDays("abc")).toBe(30);
    expect(writeHistoryDays(new URLSearchParams("tab=history"), 7).toString()).toBe("tab=history&days=7");
    expect(writeHistoryDays(new URLSearchParams("tab=history&days=7"), 30).toString()).toBe("tab=history");
  });

  it("words each follow-up state in plain Turkish, in its own hue", () => {
    const words = (item: DecisionHistoryItem) => {
      const view = followUpView(item);
      return t(view.key, view.values);
    };
    expect(words(row({ followUp: "started" }))).toBe("İş başladı");
    expect(words(row({ followUp: "done" }))).toBe("Bitti");
    expect(words(row({ followUp: "asked_again" }))).toBe("Yeni karar bekliyor");
    expect(words(row({ followUp: "cancelled" }))).toBe("Görev iptal edildi");
    expect(words(row({ followUp: "waiting_decision" }))).toBe("Karar bekliyor");
    expect(words(row({ followUp: "not_started" }))).toBe("Henüz başlamadı");
    expect(words(row({ followUp: "no_task", task: null }))).toBe("Görevi yok");
    expect(words(row({ followUp: "waiting", waitReason: { kind: "device", note: "Cihaz testi" } }))).toBe("Bekliyor: Cihaz testi");
    expect(words(row({ followUp: "waiting", waitReason: null }))).toBe("Bekliyor");
    expect(followUpView(row({ followUp: "done" })).tone).toBe(FOLLOW_UP_TONES.done);
    expect(followUpView(row({ followUp: "started" }))).toMatchObject({ tone: "--status-task-in_progress", idleHours: null });
    // Waiting on another card is the person's move, in the same hue as "asked again".
    expect(followUpView(row({ followUp: "waiting_decision" })).tone).toBe(FOLLOW_UP_TONES.asked_again);
  });

  it("turns work idle for over a day yellow and adds the hours", () => {
    const idle = followUpView(row({ followUp: "idle", idle: true, idleHours: 26 }));
    expect(idle).toMatchObject({ key: "decisionCenter.history.followUp.idle", tone: FOLLOW_UP_IDLE_TONE, idleHours: 26 });
    expect(t(idle.key)).toBe("Hareket yok");
    expect(t("decisionCenter.history.hours", { hours: idle.idleHours })).toBe("26 sa");
    // A blocked task idle for a day still says what it waits for, in yellow.
    const waiting = followUpView(row({ followUp: "waiting", idle: true, idleHours: 30, waitReason: { kind: "person", note: "Onay" } }));
    expect(waiting).toMatchObject({ tone: FOLLOW_UP_IDLE_TONE, idleHours: 30, values: { reason: "Onay" } });
    // Not idle: no hours, whatever the server counted.
    expect(followUpView(row({ followUp: "started", idle: false, idleHours: 20 })).idleHours).toBeNull();
    // After "change it" or an answer the work should move too.
    expect(followUpView(row({ outcome: "changes_requested", followUp: "idle", idle: true, idleHours: 30 })).tone).toBe(FOLLOW_UP_IDLE_TONE);
    expect(followUpView(row({ outcome: "answered", followUp: "idle", idle: true, idleHours: 30 })).tone).toBe(FOLLOW_UP_IDLE_TONE);
  });

  it("gives no warning when nothing has to happen: after a plain no or a cancelled question", () => {
    expect([...FOLLOW_UP_ALARM_OUTCOMES].sort()).toEqual(["answered", "approved", "changes_requested"]);
    for (const outcome of ["rejected", "cancelled"] as const) {
      const view = followUpView(row({ outcome, followUp: "idle", idle: true, idleHours: 28 }));
      expect(view).toMatchObject({ key: "decisionCenter.history.followUp.idle", tone: FOLLOW_UP_TONES.idle, idleHours: null });
      expect(view.tone).not.toBe(FOLLOW_UP_IDLE_TONE);
      expect(t(view.key)).toBe("Hareket yok");
    }
    // A blocked task after a no keeps its reason, calmly.
    expect(
      followUpView(row({ outcome: "rejected", followUp: "waiting", idle: true, idleHours: 30, waitReason: { kind: "person", note: "Onay" } })),
    ).toMatchObject({ tone: FOLLOW_UP_TONES.waiting, idleHours: null });
  });

  it("words the link to the open card: a new question when asked again, else the waiting decision", () => {
    expect(t(nextDecisionLabelKey(row({ followUp: "asked_again" })), { question: "Koyu renk olsun mu?" })).toBe(
      "Yeni soru: Koyu renk olsun mu?",
    );
    expect(t(nextDecisionLabelKey(row({ followUp: "waiting_decision" })), { question: "Eski soru?" })).toBe("Bekleyen karar: Eski soru?");
    // A closed task with a card still open: the card still waits.
    expect(nextDecisionLabelKey(row({ followUp: "done" }))).toBe("decisionCenter.history.openDecision");
  });

  it("names a decision without a question by its type", () => {
    expect(historyQuestion(row(), t)).toBe("Düğme eklensin mi?");
    expect(historyQuestion(row({ question: null, subjectKind: "approval", kind: "hire_agent" }), t)).toBe("Yeni ajan işe alma isteği");
    expect(historyQuestion(row({ question: "  ", kind: "suggest_tasks" }), t)).toBe("Önerilen görevler açılsın mı?");
    expect(historyQuestion(row({ question: null, kind: "request_confirmation" }), t)).toBe("Başlıksız karar");
  });

  it("says when a decision was given: today, yesterday, or the date", () => {
    const now = new Date(2026, 10, 27, 15, 0);
    const today = new Date(2026, 10, 27, 9, 5).toISOString();
    const yesterday = new Date(2026, 10, 26, 22, 30).toISOString();
    const older = new Date(2026, 10, 20, 8, 0).toISOString();
    expect(formatAnsweredAt(today, "tr", t, now)).toBe("Bugün 09:05");
    expect(formatAnsweredAt(yesterday, "tr", t, now)).toBe("Dün 22:30");
    expect(formatAnsweredAt(older, "tr", t, now)).toMatch(/^20 Kas 08:00$/);
    expect(formatAnsweredAt("not a date", "tr", t, now)).toBe("");
  });

  it("links a task by its key, else its id", () => {
    expect(taskHref({ id: "task-1", identifier: "TES-1", title: "x", status: "todo", assignee: null })).toBe("/issues/TES-1");
    expect(taskHref({ id: "task-1", identifier: null, title: "x", status: "todo", assignee: null })).toBe("/issues/task-1");
  });

  it("follows up the approved work not finished yet, each task once, the idle ones first", () => {
    const items = [
      row({ subjectId: "a-new", task: { id: "a", identifier: null, title: "A", status: "todo", assignee: null }, idleHours: 1 }),
      row({ subjectId: "a-old", task: { id: "a", identifier: null, title: "A", status: "todo", assignee: null }, idleHours: 40, idle: true }),
      row({ subjectId: "b", task: { id: "b", identifier: null, title: "B", status: "blocked", assignee: null }, idleHours: 30, idle: true }),
      // Waiting on a newer card for 60 hours: the person's move, not idle work, so after the idle ones.
      row({ subjectId: "c", task: { id: "c", identifier: null, title: "C", status: "todo", assignee: null }, idleHours: 60, followUp: "asked_again" }),
      row({ subjectId: "no", outcome: "rejected", idleHours: 99 }),
      row({ subjectId: "done", task: { id: "d", identifier: null, title: "D", status: "done", assignee: null }, idleHours: 99 }),
    ];
    expect(followUpItems(items).map((item) => item.subjectId)).toEqual(["b", "c", "a-new"]);
  });
});
