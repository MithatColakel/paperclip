// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { i18n } from "../../../i18n";
import { BudgetHistory } from "./BudgetHistory";
import { historyRow, sampleHistory } from "./history-test-fixtures";

/**
 * Fork (finance, phase 2): Bütçe's history table (doc §4.8, §11.1, draft FinansButce): every approved request with what
 * it expected and what happened, the result pill, the count of the settled ones, and the empty state.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

/** Text with the no-break space between an amount and "$" read as a plain space. */
const n = (value: string | null | undefined) => (value ?? "").replace(/\u00a0/g, " ");
const row = (id: string) => container.querySelector<HTMLElement>(`[data-finance-history-row="${id}"]`);
const cell = (id: string, part: "expected" | "actual") => n(row(id)?.querySelector(`[data-finance-history-${part}]`)?.textContent);

async function render(history = sampleHistory(), historySummary?: { settled: number; met: number; partial: number; missed: number }) {
  await act(async () => {
    root.render(<BudgetHistory view={{ history, historySummary, asOfDay: "2026-11-27" }} />);
  });
}

describe("Finans › Bütçe › earlier requests", () => {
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

  it("lists each request with what it expected, what happened and its result, oldest first", async () => {
    await render();
    const section = container.querySelector("[data-finance-history]")!;
    expect(section.querySelector("h2")?.textContent).toBe("Önceki bütçe istekleri: beklenen ne idi, ne oldu?");
    expect(section.textContent).toContain("Her istek beklenen sonucu rakamla yazar; dönem bitince Paperclip gerçekleşeni yanına koyar.");
    expect(container.querySelector("[data-finance-history-summary]")?.textContent).toBe("Sonuçlanan 2 istek: 1 tuttu · 1 kısmen");
    expect([...container.querySelectorAll("[data-finance-history-row]")].map((entry) => entry.getAttribute("data-finance-history-row"))).toEqual([
      "budget-a-aug",
      "budget-b-aug",
      "budget-a-oct",
      "budget-ic",
      "budget-kr",
    ]);
    expect([...container.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["İstek", "Beklenen", "Gerçekleşen", "Sonuç"]);

    // Met: the previous and the new amount, the month, who approved; both targets and both results.
    const met = n(row("budget-a-aug")?.querySelector("th")?.textContent);
    expect(met).toContain("Apple Ads · Örnek uygulama A: 3.000 $ → 3.500 $");
    expect(met).toMatch(/Ağustos 2026 bütçesi · onay: Örnek sahip, (28|29|30) Tem/);
    expect(cell("budget-a-aug", "expected")).toBe("Ayda 250 yeni abone · 60 günde her 1 $ en az 1,20 $");
    expect(cell("budget-a-aug", "actual")).toBe("3.500 $ harcandı · 271 yeni abone · 60 günde her 1 $ → 1,36 $");
    expect(row("budget-a-aug")?.querySelector("[data-finance-history-result]")?.textContent).toBe("Tuttu");

    // Partly met: the spend came back, but both targets fell short.
    expect(cell("budget-b-aug", "actual")).toBe(
      "2.500 $ harcandı · 109 yeni abone · 60 günde her 1 $ → 1,02 $Harcama geri döndü ama iki hedefin de altında kaldı.",
    );
    expect(row("budget-b-aug")?.querySelector("[data-finance-history-result]")?.textContent).toBe("Kısmen");

    // Running: no 60-day value yet, and the day it becomes final.
    expect(cell("budget-a-oct", "actual")).toBe("4.500 $ harcandı · 334 yeni abone60 günlük sonuç 30 Ara tarihinde kesinleşir.");
    expect(row("budget-a-oct")?.querySelector("[data-finance-history-result]")?.textContent).toBe("Sürüyor");

    // Not started: a first budget ("yeni bütçe") that spent nothing.
    expect(n(row("budget-ic")?.querySelector("th")?.textContent)).toContain("İçerik ve influencer: yeni bütçe 1.000 $");
    expect(cell("budget-ic", "expected")).toBe("Ayda 120 yeni abone");
    expect(cell("budget-ic", "actual")).toBe("Bu ay için harcama olmadı.");
    expect(row("budget-ic")?.querySelector("[data-finance-history-result]")?.textContent).toBe("Başlamadı");

    // No target stated, and no approver name: the meta names the month and the day only.
    expect(cell("budget-kr", "expected")).toBe("Hedef yazılmadı");
    expect(n(row("budget-kr")?.querySelector("th")?.textContent)).toMatch(/Kasım 2026 bütçesi · onay: (29|30|31) Eki/);
    expect(cell("budget-kr", "actual")).toBe("610 $ harcandı60 günlük sonuç 29 Oca tarihinde kesinleşir.");

    expect(section.textContent).toContain("60 günlük sonuç, harcamanın son günü 60 gününü doldurunca kesinleşir");
  });

  it("names a missed and an unmeasured request, and takes the server's count when it sends one", async () => {
    await render(
      [
        historyRow({ budgetId: "missed", month: "2026-07", result: "missed", actual: { spentCents: "350000.0000000", newSubscribers: 180, ratio60: "0.7000" } }),
        historyRow({ budgetId: "unmeasured", month: "2026-06", result: "not_evaluated", expected: {}, actual: { spentCents: "1000.0000000", newSubscribers: null, ratio60: null } }),
      ],
      { settled: 1, met: 0, partial: 0, missed: 1 },
    );
    expect(container.querySelector("[data-finance-history-summary]")?.textContent).toBe("Sonuçlanan 1 istek: 1 tutmadı");
    expect(cell("missed", "actual")).toBe("3.500 $ harcandı · 180 yeni abone · 60 günde her 1 $ → 0,70 $Harcama 60 günde geri dönmedi.");
    expect(row("missed")?.querySelector("[data-finance-history-result]")?.textContent).toBe("Tutmadı");
    expect(cell("unmeasured", "actual")).toBe("10 $ harcandıHedef yazılmadığı için ölçülmedi.");
    expect(row("unmeasured")?.querySelector("[data-finance-history-result]")?.textContent).toBe("Ölçülmedi");
  });

  it("says when nothing settled yet, and when there is no request at all", async () => {
    await render([historyRow({ budgetId: "running", month: "2026-11", result: "running" })]);
    expect(container.querySelector("[data-finance-history-summary]")?.textContent).toBe("Henüz sonuçlanan istek yok");

    await render([]);
    expect(container.querySelector("[data-finance-history-summary]")).toBeNull();
    expect(container.querySelector("table")).toBeNull();
    expect(container.querySelector("[data-finance-history-empty]")?.textContent).toContain(
      "Henüz karar kartıyla onaylanmış bir bütçe isteği yok.",
    );
  });

  it("speaks English with the English formats", async () => {
    await i18n.changeLanguage("en");
    try {
      await render();
      expect(container.querySelector("h2")?.textContent).toBe("Earlier budget requests: what was expected, what happened?");
      expect(container.querySelector("[data-finance-history-summary]")?.textContent).toBe("2 settled requests: 1 met · 1 partly met");
      expect(cell("budget-a-aug", "expected")).toBe("250 new subscribers per month · every $1 brings at least $1.20 in 60 days");
      expect(cell("budget-a-oct", "actual")).toBe("$4,500 spent · 334 new subscribersThe 60-day result is final on Dec 30.");
      expect(row("budget-b-aug")?.querySelector("[data-finance-history-result]")?.textContent).toBe("Partly met");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
