import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";
import { businessFinanceApi } from "./business-finance";

afterEach(() => vi.restoreAllMocks());

/**
 * Fork (finance, phase 3): Getiri's "60 günden sonrası" read (doc §6.5): `GET /returns/long-term`, with the month only
 * when one is picked, and the company id encoded.
 */
describe("businessFinanceApi.longTermReturns", () => {
  it("reads the current month without a query, and a picked month with one", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ rows: [], rules: { minHistoryDays: 180 } });
    await businessFinanceApi.longTermReturns("company/1");
    expect(get).toHaveBeenLastCalledWith("/companies/company%2F1/business-finance/returns/long-term");
    await businessFinanceApi.longTermReturns("company-1", null);
    expect(get).toHaveBeenLastCalledWith("/companies/company-1/business-finance/returns/long-term");
    await businessFinanceApi.longTermReturns("company-1", "2026-10");
    expect(get).toHaveBeenLastCalledWith("/companies/company-1/business-finance/returns/long-term?month=2026-10");
  });
});
