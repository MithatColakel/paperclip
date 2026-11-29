import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";
import { businessFinanceApi } from "./business-finance";

afterEach(() => vi.restoreAllMocks());

/**
 * Fork (finance, phase 3): Nakit's calls (doc §6.5): `GET /cash` always names the scenario and names the month only
 * when one is picked (the server's default is the current finance month); `PUT /cash/balance` sends the typed amount
 * and day as they are.
 */
describe("businessFinanceApi cash", () => {
  it("reads the cash view with the scenario, and the month when one is picked", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({});
    await businessFinanceApi.cash("company/1", null, "approved");
    expect(get).toHaveBeenLastCalledWith("/companies/company%2F1/business-finance/cash?scenario=approved");
    await businessFinanceApi.cash("company-1", "2027-01", "proposal");
    expect(get).toHaveBeenLastCalledWith("/companies/company-1/business-finance/cash?month=2027-01&scenario=proposal");
  });

  it("puts the bank balance on its own route", async () => {
    const put = vi.spyOn(api, "put").mockResolvedValue({ companyId: "company-1" });
    await businessFinanceApi.setCashBalance("company-1", { amountCents: "-125050.0000000", day: "2026-11-30" });
    expect(put).toHaveBeenCalledWith("/companies/company-1/business-finance/cash/balance", {
      amountCents: "-125050.0000000",
      day: "2026-11-30",
    });
  });
});
