import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../../../api/client";
import { departmentsApi } from "../../../../api/departments";

afterEach(() => vi.restoreAllMocks());

describe("departmentsApi.decisionDetail", () => {
  it("reads one decision under its company, with every part of the path encoded", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({});
    await departmentsApi.decisionDetail("company-1", "interaction", "9779881e-59dd-4ac5-8331-c3f403e91ad2");
    expect(get).toHaveBeenCalledWith(
      "/companies/company-1/decision-center/items/interaction/9779881e-59dd-4ac5-8331-c3f403e91ad2",
    );
    await departmentsApi.decisionDetail("a b", "approval", "x/y");
    expect(get).toHaveBeenLastCalledWith("/companies/a%20b/decision-center/items/approval/x%2Fy");
  });
});
