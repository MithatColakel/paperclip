import { afterEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("../../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/client")>()),
  api: { get: client.get, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { loadIssueReleaseTag } from "../../../api/releaseWork";

afterEach(() => client.get.mockReset());

describe("loadIssueReleaseTag", () => {
  it("asks once per company for the rows of one render", async () => {
    client.get.mockImplementation(async (path: string) => {
      const ids = decodeURIComponent(path.split("issueIds=")[1] ?? "").split(",");
      return {
        companyId: path.split("/")[2],
        tags: ids.filter((id) => id !== "missing").map((issueId) => ({ issueId, release: null, wait: null })),
      };
    });
    const results = await Promise.all([
      loadIssueReleaseTag("c1", "a"),
      loadIssueReleaseTag("c1", "b"),
      loadIssueReleaseTag("c1", "a"),
      loadIssueReleaseTag("c2", "z"),
      loadIssueReleaseTag("c1", "missing"),
    ]);
    expect(client.get).toHaveBeenCalledTimes(2);
    expect(client.get).toHaveBeenCalledWith("/companies/c1/issue-release-tags?issueIds=a,b,missing");
    expect(client.get).toHaveBeenCalledWith("/companies/c2/issue-release-tags?issueIds=z");
    expect(results.map((tag) => tag?.issueId ?? null)).toEqual(["a", "b", "a", "z", null]);
  });

  it("rejects every waiting row when the request fails", async () => {
    client.get.mockRejectedValue(new Error("offline"));
    const outcome = await Promise.allSettled([loadIssueReleaseTag("c1", "a"), loadIssueReleaseTag("c1", "b")]);
    expect(outcome.map((entry) => entry.status)).toEqual(["rejected", "rejected"]);
    expect(client.get).toHaveBeenCalledTimes(1);
  });
});
