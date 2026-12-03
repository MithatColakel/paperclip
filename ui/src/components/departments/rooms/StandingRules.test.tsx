// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const roomsApi = vi.hoisted(() => ({ createStandingRule: vi.fn(), updateStandingRule: vi.fn() }));
const pushToast = vi.hoisted(() => vi.fn());

vi.mock("../../../api/rooms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/rooms")>()),
  roomsApi,
}));
vi.mock("../../../context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));

import { i18n } from "../../../i18n";
import { StandingRules } from "./StandingRules";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const room = {
  id: "room-tech",
  standingRules: [
    { id: "rule-on", body: "Premium kullanıcıya teklif yok.", createdByUserId: "local-board", createdAt: "2026-11-01T00:00:00.000Z", archivedAt: null },
  ],
  archivedStandingRules: [
    {
      id: "rule-off",
      body: "Gece 02:00'den önce sunucu güncellenmez.",
      createdByUserId: "local-board",
      createdAt: "2026-10-01T00:00:00.000Z",
      archivedAt: "2026-11-20T00:00:00.000Z",
    },
  ],
};

describe("StandingRules", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage("tr");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    roomsApi.updateStandingRule.mockImplementation(async (id: string, patch: { archived?: boolean }) => ({
      id,
      archivedAt: patch.archived ? "2026-11-26T10:00:00.000Z" : null,
    }));
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    client.clear();
    container.remove();
  });

  async function render(canManage: boolean | null = true) {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <StandingRules room={room} canManage={canManage} />
        </QueryClientProvider>,
      );
    });
  }

  it("says plainly that rules that are on reach the room's agents in every run and switched-off rules do not", async () => {
    await render();
    const text = container.textContent ?? "";

    expect(text).toContain(
      "Açık kurallar her çalışmada bu odanın ajanlarına ve oda yöneticisine gönderilir; ajanlar bunlara uyar.",
    );
    // A very long list is cut, and the owner learns it.
    expect(text).toContain("Kural çok ya da çok uzunsa en yenileri gönderilir; ajana kalanların sayısı ve tam listenin yeri söylenir.");
    expect(text).toContain("Kapatılan kural gönderilmez; yeniden açılabilir.");
    expect(text).toContain("Kapalı kurallar (1)");
    expect(text).toContain(
      "Bunlar ajanlara gönderilmez, ajanlar bunlara uymaz. Yeniden açılan kural bir sonraki çalışmadan başlayarak gönderilir.",
    );
  });

  it("speaks to people who may only look in neutral words", async () => {
    await render(false);
    const text = container.textContent ?? "";

    expect(text).toContain("Kuralları yalnız bu odanın sorumluları, şirket sahibi ve yöneticiler değiştirebilir.");
    expect(text).not.toContain("Kapattığın");
    expect(text).not.toContain("Açtığında");
  });

  it("refreshes every agent's run brief after a rule is switched, so the Permissions tab shows the new text", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await render();

    const label = [...container.querySelectorAll("li p")].find((element) => element.textContent === "Premium kullanıcıya teklif yok.");
    const toggle = container.querySelector<HTMLButtonElement>(`button[role="switch"][aria-labelledby="${label?.id}"]`);
    expect(toggle).toBeTruthy();
    await act(async () => {
      toggle!.click();
    });
    await act(async () => {
      await vi.waitFor(() => expect(roomsApi.updateStandingRule).toHaveBeenCalledWith("rule-on", { archived: true }));
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ["agent-integrations", "brief"] }),
      );
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["departments"] });
  });
});
