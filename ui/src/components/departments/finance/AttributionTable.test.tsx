// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { AttributionTable } from "./AttributionTable";
import { SAMPLE_ATTRIBUTION } from "./attribution-test-fixtures";

/**
 * Fork (finance) AppsFlyer (doc §8.9): the reusable attribution table. It reads `GET /attribution` itself, says what it
 * is ("AppsFlyer'ın saydığı · kâr-zarara girmez"), lists per product the channels with their campaigns and a total, keeps
 * a cost in the app's currency where no rate converted it, and fails with the code's text. Invented figures only.
 */

const financeApi = vi.hoisted(() => ({ attribution: vi.fn() }));
vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(props: { companyId?: string; month?: string | null; projectId?: string | null } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AttributionTable companyId={props.companyId ?? "company-1"} month={props.month ?? null} projectId={props.projectId ?? null} />
      </QueryClientProvider>,
    );
  });
  for (let attempt = 0; attempt < 10; attempt++) await settle();
}

const text = (selector: string) => [...container.querySelectorAll(selector)].map((node) => node.textContent?.replace(/\s+/g, " ").trim());

beforeAll(async () => {
  await i18n.changeLanguage("tr");
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  financeApi.attribution.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("AttributionTable", () => {
  it("reads the month itself and labels the figures as AppsFlyer's, not P&L", async () => {
    financeApi.attribution.mockResolvedValue(SAMPLE_ATTRIBUTION);
    await render({ month: "2026-11" });
    expect(financeApi.attribution).toHaveBeenCalledWith("company-1", "2026-11");
    const block = container.querySelector("[data-finance-block='attribution']")!;
    expect(block.getAttribute("data-attribution-state")).toBe("ready");
    expect(block.querySelector("h2")?.textContent).toBe("AppsFlyer'ın saydığı · kâr-zarara girmez");
    // One table: app B has no figure this month; app A's channels in order, organic last, then the total.
    expect(text("[data-attribution-product] h3")).toEqual(["Örnek uygulama A"]);
    expect(text("[data-attribution-channel] th")).toEqual(["Apple Ads", "Meta", "Reklamsız (organik)"]);
    expect(text("[data-attribution-total] th")).toEqual(["Toplam"]);
    expect(text("[data-attribution-campaign] td:first-child")).toEqual(["Örnek B", "Örnek A"]);
    expect(text("[data-attribution-last-day]")).toEqual(["Bağlı · son veri günü 27 Kas"]);
  });

  it("keeps a cost in the app's currency where a day had no rate, and says why", async () => {
    financeApi.attribution.mockResolvedValue(SAMPLE_ATTRIBUTION);
    await render();
    const cell = (kind: string) => [...container.querySelectorAll(`[data-attribution-cost='${kind}']`)].map((node) => node.textContent ?? "");
    // Örnek B: 50 EUR at a rate of 1,10 is about 55 $; Örnek A's day had no rate, so it stays 100 EUR (and so do the
    // channel's and the product's totals).
    expect(cell("converted")).toEqual([expect.stringMatching(/^50,00\sEUR≈ 55\s\$$/)]);
    expect(cell("unconverted")).toEqual([
      expect.stringMatching(/^150,00\sEURkur yok$/),
      expect.stringMatching(/^100,00\sEURkur yok$/),
      expect.stringMatching(/^150,00\sEURkur yok$/),
    ]);
    expect(cell("none")).toEqual(["—", "—"]);
    expect(container.querySelector("[data-attribution-unconverted]")?.textContent).toContain("Ayarlar'dan kur girilince dolara çevrilir");
  });

  it("keeps one product for a room of one app, and tells no source from no figures", async () => {
    financeApi.attribution.mockResolvedValue(SAMPLE_ATTRIBUTION);
    await render({ projectId: "p-b" });
    expect(container.querySelector("[data-finance-block='attribution']")?.getAttribute("data-attribution-state")).toBe("no_data");
    expect(container.textContent).toContain("Kasım 2026 için AppsFlyer'dan rakam gelmedi.");
    await act(async () => root.unmount());
    root = createRoot(container);
    await render({ projectId: "p-unknown" });
    expect(container.textContent).toContain("Bu şirkette bağlı bir AppsFlyer kaynağı yok.");
  });

  it("names a refused read with the code's text", async () => {
    financeApi.attribution.mockRejectedValue(new ApiError("Forbidden", 403, { error: "Forbidden", code: "business_finance_forbidden" }));
    await render();
    const block = container.querySelector("[data-finance-block='attribution']")!;
    expect(block.getAttribute("data-attribution-state")).toBe("error");
    expect(block.textContent).toContain("AppsFlyer rakamları okunamadı.");
  });
});
