import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";
import { businessFinanceApi } from "./business-finance";

afterEach(() => vi.restoreAllMocks());

/**
 * Fork (finance, phase-2 integration): the campaign budget calls of a campaign's "Para" tab (doc §6.4, §6.3.5): the
 * owner's direct approval goes to `PUT /budgets/campaigns/:roadmapItemId`, and a marketing decider's request and draft
 * name the campaign (`roadmapItemId`, no month) on the routes areas use.
 */
describe("businessFinanceApi campaign budgets", () => {
  it("puts the owner's campaign budget on its own route, with the ids encoded", async () => {
    const put = vi.spyOn(api, "put").mockResolvedValue({ id: "budget-1" });
    await businessFinanceApi.setCampaignBudget("company/1", "item 1", { amountCents: "75000.0000000", note: "Not" });
    expect(put).toHaveBeenCalledWith("/companies/company%2F1/business-finance/budgets/campaigns/item%201", {
      amountCents: "75000.0000000",
      note: "Not",
    });
  });

  it("sends a campaign's request and draft to the routes areas use", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({});
    const put = vi.spyOn(api, "put").mockResolvedValue({});
    const roadmapItemId = "3f2b7c1e-8d4a-4b6f-9a2e-5c7d1e0f4a21";
    await businessFinanceApi.requestBudget("company-1", { roadmapItemId, amountCents: "80000.0000000", reason: "Neden" });
    expect(post).toHaveBeenCalledWith("/companies/company-1/business-finance/budget-requests", {
      roadmapItemId,
      amountCents: "80000.0000000",
      reason: "Neden",
    });
    await businessFinanceApi.saveBudgetDraft("company-1", { roadmapItemId, amountCents: "80000.0000000" });
    expect(put).toHaveBeenCalledWith("/companies/company-1/business-finance/budget-drafts", { roadmapItemId, amountCents: "80000.0000000" });
  });
});
