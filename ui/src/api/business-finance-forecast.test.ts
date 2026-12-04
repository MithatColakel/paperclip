import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";
import { businessFinanceApi } from "./business-finance";

afterEach(() => vi.restoreAllMocks());

/**
 * Fork (finance) plan 2026-12-04 Faz 3: the 1-year forecast read (doc §4.12): `GET /returns/forecast`, with the month and
 * the product only when picked, and a new campaign's outlook (`GET /returns/forecast/proposal`), the company id encoded.
 */
describe("businessFinanceApi.forecastReturns", () => {
  it("reads the current month without a query, and a picked month and product with one", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ campaigns: [] });
    await businessFinanceApi.forecastReturns("company/1");
    expect(get).toHaveBeenLastCalledWith("/companies/company%2F1/business-finance/returns/forecast");
    await businessFinanceApi.forecastReturns("company-1", null, null);
    expect(get).toHaveBeenLastCalledWith("/companies/company-1/business-finance/returns/forecast");
    await businessFinanceApi.forecastReturns("company-1", "2026-10");
    expect(get).toHaveBeenLastCalledWith("/companies/company-1/business-finance/returns/forecast?month=2026-10");
    await businessFinanceApi.forecastReturns("company-1", "2026-10", "project-a");
    expect(get).toHaveBeenLastCalledWith("/companies/company-1/business-finance/returns/forecast?month=2026-10&projectId=project-a");
  });
});

describe("businessFinanceApi.forecastProposal", () => {
  it("sends the product and only the inputs that are set", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ forecast: null });
    await businessFinanceApi.forecastProposal("company-1", { projectId: "project-a" });
    expect(get).toHaveBeenLastCalledWith("/companies/company-1/business-finance/returns/forecast/proposal?projectId=project-a");
    await businessFinanceApi.forecastProposal("company-1", { projectId: "project-a", country: "AE", cpiCents: "150.0000000", spendCents: null });
    expect(get).toHaveBeenLastCalledWith(
      "/companies/company-1/business-finance/returns/forecast/proposal?projectId=project-a&country=AE&cpiCents=150.0000000",
    );
  });
});
