import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";
import { businessFinanceApi } from "./business-finance";

afterEach(() => vi.restoreAllMocks());

/**
 * Fork (finance, phase 3): the month close calls of Ay kapanışı (doc §6.5): the month's view, the close, the reopen with
 * its reason and "Girildi say" on a recurring invoice, every path segment encoded (a recurring key holds a colon).
 */
describe("businessFinanceApi month close", () => {
  it("reads, closes and reopens a month on its own route", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ month: "2026-11" });
    const post = vi.spyOn(api, "post").mockResolvedValue({ month: "2026-11" });
    await businessFinanceApi.monthClose("company/1", "2026-11");
    expect(get).toHaveBeenCalledWith("/companies/company%2F1/business-finance/month-closes/2026-11");
    await businessFinanceApi.closeMonth("company-1", "2026-11");
    expect(post).toHaveBeenLastCalledWith("/companies/company-1/business-finance/month-closes/2026-11/close", {});
    await businessFinanceApi.reopenMonth("company-1", "2026-11", { reason: "Geç gelen fatura" });
    expect(post).toHaveBeenLastCalledWith("/companies/company-1/business-finance/month-closes/2026-11/reopen", {
      reason: "Geç gelen fatura",
    });
  });

  it("dismisses a recurring invoice's reminder for the month with the key encoded", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({ month: "2026-11" });
    await businessFinanceApi.dismissMonthReminder("company-1", "2026-11", "tools:ornek-arac");
    expect(post).toHaveBeenCalledWith(
      "/companies/company-1/business-finance/month-closes/2026-11/reminders/tools%3Aornek-arac/dismiss",
      {},
    );
  });
});
