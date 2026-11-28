import { beforeAll, describe, expect, it } from "vitest";
import type { AgentWorkBlockedTask } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { activeRun, blockedTask, makeAgent } from "./testFixtures";
import { HOUR_MS, MINUTE_MS, type Translate } from "./time";
import {
  blockedKindCounts,
  blockedReasonText,
  blockerText,
  limitOpensText,
  stateLine,
  taskStatusText,
  wakeText,
} from "./wording";

const NOW = Date.parse("2026-11-27T20:30:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const t: Translate = (key, options) => String(i18n.t(key, { ns: "fork", ...(options ?? {}) }));

beforeAll(async () => {
  await i18n.changeLanguage("tr");
});

const wake = (fields: Partial<Parameters<typeof wakeText>[0] & object>) => ({
  code: "other" as const,
  issue: null,
  issueStatus: null,
  actor: null,
  ...fields,
});

describe("wakeText (§C2)", () => {
  it("says in plain words why the agent woke", () => {
    const tst90 = { id: "issue-90", identifier: "TST-90", title: "Sunucu taşıma" };
    expect(wakeText(wake({ code: "blockers_resolved", issue: tst90, issueStatus: "done" }), t)).toBe("TST-90 bitti, devam ediyor");
    expect(wakeText(wake({ code: "blockers_resolved", issue: tst90, issueStatus: "cancelled" }), t)).toBe(
      "TST-90 iptal edildi, devam ediyor",
    );
    // The finished task is one the viewer may not read: it is not named.
    expect(wakeText(wake({ code: "blockers_resolved" }), t)).toBe("Beklediği iş bitti, devam ediyor");
    expect(wakeText(wake({ code: "assigned", actor: { kind: "agent", name: "Project Manager" } }), t)).toBe("Yeni görev atandı");
    expect(wakeText(wake({ code: "commented", actor: { kind: "user", name: "Ayşe" } }), t)).toBe("Ayşe yorum yazdı");
    expect(wakeText(wake({ code: "commented" }), t)).toBe("Yeni yorum geldi");
    expect(wakeText(wake({ code: "decision_answered", actor: { kind: "user", name: "Ali" } }), t)).toBe("Ali soruyu cevapladı");
    expect(wakeText(wake({ code: "chat_message", actor: { kind: "user", name: " " } }), t)).toBe("Sohbette yeni mesaj var");
    expect(wakeText(wake({ code: "retry" }), t)).toBe("Yarım kalan çalışma yeniden deneniyor");
    expect(wakeText(wake({ code: "other" }), t)).toBe("Yeni çalışma isteği");
    // A code a newer server sends, or no wake at all, reads as the neutral fallback.
    expect(wakeText(wake({ code: "brand_new" as never }), t)).toBe("Yeni çalışma isteği");
    expect(wakeText(null, t)).toBe("Yeni çalışma isteği");
  });
});

describe("blocked tasks (§C3)", () => {
  const blocked = (fields: Partial<AgentWorkBlockedTask>): AgentWorkBlockedTask =>
    blockedTask({ id: "issue-1", identifier: "TST-1", title: "İş", ...fields });

  it("says what each blocked task waits for", () => {
    const reason = (fields: Partial<AgentWorkBlockedTask>) => blockedReasonText(blocked(fields), t, "tr", NOW);
    expect(reason({ kind: "missing" })).toBe("Neden yazılmamış");
    expect(reason({ kind: "task" })).toBe("Başka bir işi bekliyor");
    expect(reason({ kind: "decision" })).toBe("Karar bekliyor");
    expect(reason({ kind: "device" })).toBe("Cihaz bekliyor");
    expect(reason({ kind: "person", person: "Ayşe" })).toBe("Bir kişiyi bekliyor: Ayşe");
    expect(reason({ kind: "person" })).toBe("Bir kişiyi bekliyor");
    expect(reason({ kind: "release", release: { id: "r", label: "Ürün A iOS 2.0", status: "in_progress" } })).toBe(
      "Sürümü bekliyor: Ürün A iOS 2.0",
    );
    expect(reason({ kind: "limit" })).toBe("Hesap limitini bekliyor");
    expect(reason({ kind: "limit", resumeAt: "2026-11-27T22:00:00Z" })).toMatch(/^Hesap limitini bekliyor · Açılış: /);
    // The opening time passed: it waits for a retry, not for a time that is gone.
    expect(reason({ kind: "limit", resumeAt: ago(HOUR_MS) })).toMatch(
      /^Hesap limitini bekliyor · Açılış saati geçti \(.+\), yeniden deneme bekleniyor$/,
    );
    expect(reason({ kind: "date", untilAt: "2026-11-27T22:00:00Z" })).toMatch(/^Tarih bekliyor: /);
    // Its blockers finished: it waits for the agent's turn, with its queued run's place when it has one.
    expect(reason({ kind: "unblocked" })).toBe("Engeli kalktı, sırasını bekliyor");
    expect(reason({ kind: "unblocked", queuePosition: 3 })).toBe("Engeli kalktı, sırasını bekliyor · 3. sırada");
  });

  it("names a blocker, who holds it and its status", () => {
    const blocker = { id: "b", identifier: "TST-90", title: "Sunucu taşıma", status: "in_progress", release: null };
    expect(blockerText({ ...blocker, holder: { kind: "agent", id: "a", name: "Backend Engineer" } }, t)).toBe(
      "TST-90 · Backend Engineer · Yapılıyor",
    );
    expect(blockerText({ ...blocker, status: "todo", holder: null }, t)).toBe("TST-90 · kimsede değil · Yapılacak");
    // A status Paperclip may add later reads as on every other fork page.
    expect(taskStatusText("something_new", t)).toBe("Başka durum");
  });

  it("lists the kinds with a count in a fixed order", () => {
    expect(blockedKindCounts({ missing: 1, unblocked: 17, task: 34, device: 0 })).toEqual([
      { kind: "task", count: 34 },
      { kind: "unblocked", count: 17 },
      { kind: "missing", count: 1 },
    ]);
  });
});

describe("stateLine (§C1)", () => {
  it("gives every state one plain line", () => {
    const line = (fields: Parameters<typeof makeAgent>[0]) => stateLine(makeAgent(fields), t, "tr", NOW);
    expect(
      line({
        id: "pm",
        name: "PM",
        state: "running",
        stateReason: "running",
        activeRuns: [
          activeRun({ id: "r1", status: "running", createdAt: ago(HOUR_MS), startedAt: ago(HOUR_MS) }),
          activeRun({ id: "r2", status: "running", createdAt: ago(HOUR_MS), startedAt: ago(HOUR_MS) }),
          activeRun({ id: "q1", status: "queued", createdAt: ago(MINUTE_MS), queuePosition: 1 }),
        ],
      }),
    ).toBe("2 çalışma sürüyor · 1 çalışma sırada");
    expect(
      line({
        id: "x",
        name: "X",
        state: "waiting",
        stateReason: "limit",
        limitWait: { kind: "ai_account", reason: "usage_limit", since: ago(HOUR_MS), resumeAt: null },
      }),
    ).toBe("Limit dolu · açılış saati belli değil");
    const limited = (resumeAt: string, reason: "usage_limit" | "credit_balance" = "usage_limit") =>
      line({
        id: "x",
        name: "X",
        state: "waiting",
        stateReason: "limit",
        limitWait: { kind: "ai_account", reason, since: ago(2 * HOUR_MS), resumeAt },
      });
    const later = new Date(NOW + HOUR_MS).toISOString();
    expect(limited(later)).toMatch(/^Limit dolu · Açılış: \S/);
    // The opening time has passed but the limit is still there: the line says a retry is awaited.
    expect(limited(ago(HOUR_MS))).toMatch(/^Limit dolu · Açılış saati geçti \(.+\), yeniden deneme bekleniyor$/);
    expect(limited(ago(HOUR_MS), "credit_balance")).toMatch(/^Kredi bitti · Açılış saati geçti \(.+\), yeniden deneme bekleniyor$/);
    expect(
      line({ id: "x", name: "X", status: "paused", state: "waiting", stateReason: "agent_status", queued: { count: 2, items: [] } }),
    ).toBe("Duraklatıldı · 2 iş bekliyor");
    expect(line({ id: "x", name: "X", state: "queued", stateReason: "queued_tasks", queued: { count: 4, items: [] } })).toBe(
      "4 iş sırada",
    );
    expect(
      line({
        id: "x",
        name: "X",
        state: "waiting",
        stateReason: "blocked",
        blocked: { count: 52, hiddenCount: 0, items: [], byKind: {} },
      }),
    ).toBe("52 iş engelli");
    expect(line({ id: "x", name: "X" })).toBe("Henüz çalışmadı");
  });

  it("speaks English when the viewer picked English", async () => {
    await i18n.changeLanguage("en");
    try {
      expect(wakeText(wake({ code: "commented", actor: { kind: "user", name: "Ayşe" } }), t)).toBe("Ayşe wrote a comment");
      expect(stateLine(makeAgent({ id: "x", name: "X", state: "queued", stateReason: "queued_tasks", queued: { count: 1, items: [] } }), t, "en", NOW)).toBe(
        "1 task in line",
      );
      expect(limitOpensText(ago(HOUR_MS), t, "en", NOW)).toMatch(/^Was due to reset at .+, waiting for a retry$/);
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});

describe("limitOpensText", () => {
  it("says when a limit opens, that its time has passed, or that nobody knows", () => {
    expect(limitOpensText(null, t, "tr", NOW)).toBe("Açılış saati belli değil");
    expect(limitOpensText(new Date(NOW + 2 * HOUR_MS).toISOString(), t, "tr", NOW)).toMatch(/^Açılış: \S/);
    expect(limitOpensText(ago(MINUTE_MS), t, "tr", NOW)).toMatch(/^Açılış saati geçti \(.+\), yeniden deneme bekleniyor$/);
    // Exactly now counts as passed.
    expect(limitOpensText(new Date(NOW).toISOString(), t, "tr", NOW)).toMatch(/^Açılış saati geçti/);
  });
});
