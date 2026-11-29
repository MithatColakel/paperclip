// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ISSUE_ORIGIN_KINDS } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { FINANCE_ISSUE_ORIGIN_KINDS, FinanceIssueOriginBadge, isFinanceIssueOriginKind } from "./FinanceIssueOriginBadge";

/** Fork (finance): the task page header names the tasks Finans opens itself (device setup and re-check). */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("FinanceIssueOriginBadge", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    act(() => root.unmount());
    container.remove();
    await i18n.changeLanguage("en");
  });

  function render(originKind: string | null | undefined) {
    act(() => root.render(<FinanceIssueOriginBadge originKind={originKind} />));
    return container.querySelector("[data-finance-origin]");
  }

  it("labels the device setup and re-check tasks in Turkish and English", async () => {
    await i18n.changeLanguage("tr");
    expect(render("business_finance_device_setup")?.textContent).toBe("Finans kurulumu");
    expect(render("business_finance_device_recheck")?.textContent).toBe("Finans kontrolü");
    expect(render("business_finance_device_recheck")?.getAttribute("title")).toBe("Bu görev Finans › Kaynaklar ekranından sahibin isteğiyle açıldı.");
    await i18n.changeLanguage("en");
    expect(render("business_finance_device_setup")?.textContent).toBe("Finance setup");
    expect(render("business_finance_device_recheck")?.textContent).toBe("Finance check");
  });

  it("labels a finance decision card's host task, with where the card is answered", async () => {
    await i18n.changeLanguage("tr");
    expect(render("business_finance_card")?.textContent).toBe("Finans kararı");
    expect(render("business_finance_card")?.getAttribute("title")).toBe(
      "Bu görev bir Finans karar kartını taşır; kart Karar merkezinde cevaplanır.",
    );
    await i18n.changeLanguage("en");
    expect(render("business_finance_card")?.textContent).toBe("Finance decision");
    expect(render("business_finance_card")?.getAttribute("title")).toBe(
      "This task carries a Finance decision card; the card is answered in the Decision Center.",
    );
  });

  it("shows nothing for every other origin", () => {
    for (const kind of ["manual", "routine_execution", "task_watchdog", "plugin:example:operation", "", null, undefined]) {
      expect(render(kind)).toBeNull();
      expect(container.textContent).toBe("");
    }
    expect(isFinanceIssueOriginKind("business_finance_device_setup")).toBe(true);
    expect(isFinanceIssueOriginKind("business_finance")).toBe(false);
  });

  it("uses kinds that are in the shared issue origin list", () => {
    for (const kind of FINANCE_ISSUE_ORIGIN_KINDS) expect(ISSUE_ORIGIN_KINDS).toContain(kind);
  });
});
