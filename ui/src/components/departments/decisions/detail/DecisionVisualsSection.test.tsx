// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreativeVersion, DecisionDetailOrigin, DesignRevision } from "@paperclipai/shared";
import { i18n } from "../../../../i18n";
import { DecisionVisualsSection } from "./DecisionVisualsSection";

const SUBJECT_ID = "1b2c3d4e-0000-4000-8000-000000000001";

const mocks = vi.hoisted(() => ({
  creative: { get: vi.fn() },
  designScreens: { detail: vi.fn() },
}));

vi.mock("../../../../api/creative", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/creative")>()),
  creativeApi: mocks.creative,
}));
vi.mock("../../../../api/designScreens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/designScreens")>()),
  designScreensApi: mocks.designScreens,
}));
vi.mock("../../../../context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    companies: [],
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Creative = NonNullable<DecisionDetailOrigin["creative"]>;

function version(number: number, values: Partial<CreativeVersion> = {}): CreativeVersion {
  return {
    media: [],
    id: `ver-${number}`,
    creativeItemId: "piece-1",
    versionNumber: number,
    attachment: { id: `att-${number}`, contentType: "image/png", url: `/files/v${number}.png` },
    stage: "draft",
    note: null,
    createdByAgent: null,
    createdByUserId: null,
    createdByUserName: null,
    verdict: "none",
    decisionInteractionId: null,
    decision: null,
    decidedByName: null,
    decisionNote: null,
    createdAt: `2026-11-2${number}T08:00:00.000Z`,
    ...values,
  };
}

function revision(key: string, values: Partial<DesignRevision> = {}): DesignRevision {
  return {
    key,
    kind: "version",
    proposal: { id: "proposal-1", issueId: "issue-1", identifier: "TES-5", title: "Yeni ödeme ekranı", stage: "revision", ordinal: 1 },
    versionId: key,
    versionNumber: Number(key.replace(/\D/g, "")) || 1,
    label: key,
    attachment: { id: `att-${key}`, contentType: "image/png", url: `/files/${key}.png` },
    note: null,
    createdBy: null,
    verdict: "none",
    isLive: false,
    createdAt: "2026-11-20T08:00:00.000Z",
    ...values,
  };
}

describe("decision visuals", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  async function render(creative: Creative) {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/TES/decision-center"]}>
          <QueryClientProvider client={client}>
            <DecisionVisualsSection creative={creative} subjectId={SUBJECT_ID} />
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelectorAll("select").length).toBe(2));
    });
  }

  const pickers = () => [...container.querySelectorAll("select")].map((select) => select.value);
  const captions = () => [...container.querySelectorAll("figcaption")].map((caption) => caption.textContent);

  const piece: Creative = { id: "piece-1", kind: "creative", stage: "draft", designScreen: null, decidedVersion: null };
  const sixVersions = [6, 5, 4, 3, 2, 1].map((number) =>
    version(number, number === 1 ? { decisionInteractionId: SUBJECT_ID, verdict: "changes_requested" as never } : {}),
  );

  it("opens an older decision of a piece with six versions on the version it was about, next to the newest", async () => {
    mocks.creative.get.mockResolvedValue({ id: "piece-1", versions: sixVersions, comments: [] });
    await render({ ...piece, decidedVersion: { id: "ver-1", versionNumber: 1 } });
    expect(pickers()).toEqual(["ver-6", "ver-1"]);
    expect(captions()).toEqual(["v6", "v1 · This decision's version"]);
  });

  it("finds the decided version from the piece's own versions when the server names none", async () => {
    mocks.creative.get.mockResolvedValue({ id: "piece-1", versions: sixVersions, comments: [] });
    await render(piece);
    expect(pickers()).toEqual(["ver-6", "ver-1"]);
  });

  it("opens the newest version's decision next to the version before it", async () => {
    const versions = [6, 5, 4, 3, 2, 1].map((number) =>
      version(number, number === 6 ? { decisionInteractionId: SUBJECT_ID } : {}),
    );
    mocks.creative.get.mockResolvedValue({ id: "piece-1", versions, comments: [] });
    await render(piece);
    expect(pickers()).toEqual(["ver-5", "ver-6"]);
    expect(captions()).toEqual(["v5", "v6 · This decision's version"]);
  });

  it("keeps the screen's live picture on the left and the decided revision on the right, with a link to the design chat", async () => {
    mocks.designScreens.detail.mockResolvedValue({
      screen: { id: "screen-1", current: { attachmentId: "att-base", url: "/files/base.png", versionLabel: "5.0.8" } },
      revisions: [
        revision("v3"),
        revision("v2"),
        revision("v1"),
        revision("baseline", { kind: "baseline", proposal: null, versionId: null, versionNumber: null, isLive: true }),
      ],
      openProposal: null,
    });
    await render({
      id: "proposal-1",
      kind: "design",
      stage: "revision",
      designScreen: { id: "screen-1", name: "Ödeme", projectId: "project-1" },
      decidedVersion: { id: "v1", versionNumber: 1 },
    });
    expect(mocks.creative.get).not.toHaveBeenCalled();
    expect(pickers()).toEqual(["baseline", "v1"]);
    expect(captions()[1]).toContain("This decision's version");
    const chat = [...container.querySelectorAll("a")].find((link) => link.textContent === "Open the design chat");
    expect(chat?.getAttribute("href")).toBe("/TES/designs/project-1?screen=screen-1");
  });
});
