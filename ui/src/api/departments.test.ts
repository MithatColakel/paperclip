import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";
import { departmentsApi } from "./departments";

afterEach(() => vi.restoreAllMocks());

describe("departmentsApi.rejectDecision", () => {
  it("sends the 'change it and ask again' marker only for a request for changes", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({ id: "interaction-1", status: "rejected" });

    await departmentsApi.rejectDecision("issue-1", "interaction-1", { reason: "Logo erken görünsün", changesRequested: true });
    expect(post).toHaveBeenLastCalledWith("/issues/issue-1/interactions/interaction-1/reject", {
      reason: "Logo erken görünsün",
      decisionChangesRequested: true,
    });

    // A plain no ("Reddet") carries no marker, with or without a note.
    await departmentsApi.rejectDecision("issue-1", "interaction-1");
    expect(post).toHaveBeenLastCalledWith("/issues/issue-1/interactions/interaction-1/reject", {});
    await departmentsApi.rejectDecision("issue-1", "interaction-1", { reason: "Bu kampanyada yok", changesRequested: false });
    expect(post).toHaveBeenLastCalledWith("/issues/issue-1/interactions/interaction-1/reject", { reason: "Bu kampanyada yok" });
  });

  it("encodes the ids in the path", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({});
    await departmentsApi.rejectDecision("TES/1", "a b");
    expect(post).toHaveBeenCalledWith("/issues/TES%2F1/interactions/a%20b/reject", {});
  });
});
