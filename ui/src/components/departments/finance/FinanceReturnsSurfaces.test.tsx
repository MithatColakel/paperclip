// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessBudgetsAreaView, BusinessBudgetsView, BusinessFinanceAccess } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { BudgetAreaTable } from "./BudgetAreaTable";
import { BudgetRequestDialog } from "./BudgetRequestDialog";
import { MARKETING_DECIDER_ACCESS, nextBudgetsView, sampleBudgetAreas, sampleBudgetsView } from "./budget-test-fixtures";
import { financeAccess } from "./finance-test-fixtures";
import { CampaignReturnsLink } from "./ReturnsBits";
import { returnsAccess, sampleReturnsView } from "./returns-test-fixtures";

/**
 * Fork (finance, phase 2): the verdict surfaces on phase-1 pages once returns ship (doc §11.3): Bütçe's area line, its
 * campaigns' verdict pills, "Dikkat" marks and "Getiri'de aç" links; the budget request's campaign verdicts with the
 * warning for a weak pick; and Kayıtlar's campaign link with its verdict. Each surface stays as in phase 1 while the
 * returns feature is off.
 */

const financeApi = vi.hoisted(() => ({ access: vi.fn(), returns: vi.fn(), requestBudget: vi.fn(), setAreaBudget: vi.fn(), saveBudgetDraft: vi.fn() }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await settle();
    }
  }
  throw lastError;
}

async function render(node: ReactNode) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/TES/finance/budget"]}>
          <Routes>
            <Route path="/:companyPrefix/finance/budget" element={node} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await settle();
}

const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
function words(element: Element | null | undefined): string {
  if (!element) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? "");
  return n(parts.join(" "));
}

const OFF = (access: BusinessFinanceAccess): BusinessFinanceAccess => ({ ...access, features: { ...access.features, returns: false } });
const ON = (access: BusinessFinanceAccess): BusinessFinanceAccess => ({ ...access, features: { ...access.features, returns: true } });

/** The sample areas with the verdicts and "Dikkat" marks the server adds once returns ship. */
function budgetsWithVerdicts(): BusinessBudgetsView {
  const areas: BusinessBudgetsAreaView[] = sampleBudgetAreas().map((area) => {
    if (area.areaId === "area-a") {
      return {
        ...area,
        children: [
          { kind: "ad_campaign", id: "camp-a1", name: "Örnek kampanya 1", spentCents: "162000.0000000", verdict: "profitable", brandSearch: true },
          { kind: "ad_campaign", id: "camp-a2", name: "Örnek kampanya 2", spentCents: "256000.0000000", verdict: "losing", brandSearch: false },
        ],
      };
    }
    if (area.areaId === "area-b") {
      return {
        ...area,
        children: [
          { kind: "ad_campaign", id: "camp-b1", name: "Örnek kampanya 3", spentCents: "131000.0000000", verdict: "borderline", brandSearch: false },
          { kind: "ad_campaign", id: "camp-b2", name: "Örnek kampanya 4", spentCents: "93000.0000000", verdict: "early", brandSearch: false },
        ],
      };
    }
    if (area.areaId === "area-kr") {
      return { ...area, children: area.children.map((child) => (child.kind === "paperclip_campaign" ? { ...child, verdict: "early" as const } : child)) };
    }
    return area;
  });
  return sampleBudgetsView({ areas });
}

async function expandArea(areaId: string) {
  const button = container.querySelector<HTMLButtonElement>(`[data-finance-area="${areaId}"] button[aria-expanded]`);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
  await settle();
}

describe("verdict surfaces on phase-1 pages", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(returnsAccess());
    financeApi.returns.mockReset().mockResolvedValue(sampleReturnsView());
    financeApi.requestBudget.mockReset();
    financeApi.setAreaBudget.mockReset();
    financeApi.saveBudgetDraft.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    client?.clear();
  });

  describe("Bütçe", () => {
    const table = (access: BusinessFinanceAccess, kind: "current" | "past" = "current", view = budgetsWithVerdicts()) => (
      <BudgetAreaTable view={view} kind={kind} access={access} onOpenOverrun={() => undefined} openingOverrunAreaId={null} />
    );

    it("names each area's verdicts and links each ad campaign to its Getiri row", async () => {
      await render(table(ON(financeAccess())));
      const line = (areaId: string) => words(container.querySelector(`[data-finance-area="${areaId}"] [data-finance-area-verdicts]`));
      expect(line("area-a")).toBe("Getiri: 1 Kârlı · 1 Zararda");
      expect(line("area-b")).toBe("Getiri: 1 Sınırda · 1 Erken");
      expect(line("area-kr")).toBe("Getiri: kampanyanın getirisinde ölçülür");
      expect(line("area-mg")).toBe("Getiri: toplam yöntemle, tahmini");
      expect(line("area-ic")).toBe("Getiri: harcama yok");

      await expandArea("area-a");
      const child = (id: string) => container.querySelector(`[data-finance-child-returns="${id}"]`);
      expect(child("camp-a1")?.querySelector('[data-finance-verdict="profitable"]')).not.toBeNull();
      expect(words(child("camp-a1"))).toBe("Dikkat işaretli Kârlı Getiri'de aç");
      expect(child("camp-a1")?.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/returns?campaign=camp-a1");
      expect(child("camp-a2")?.querySelector('[data-finance-verdict="losing"]')).not.toBeNull();
      expect(child("camp-a2")?.querySelector("[data-finance-brand-search]")).toBeNull();

      // A Paperclip campaign keeps its own link, which opens its "Para" tab once campaign money ships, and gets its verdict.
      await expandArea("area-kr");
      const campaign = container.querySelector('[data-finance-children="area-kr"] [data-finance-child="paperclip_campaign"]');
      expect(campaign?.querySelector('[data-finance-verdict="early"]')).not.toBeNull();
      expect([...(campaign?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href"))).toEqual(["/TES/roadmap/roadmap-1?tab=money"]);
    });

    it("opens a Paperclip campaign on its tasks while campaign money is off", async () => {
      const access = ON(financeAccess());
      await render(table({ ...access, features: { ...access.features, campaignMoney: false } }));
      await expandArea("area-kr");
      const campaign = container.querySelector('[data-finance-children="area-kr"] [data-finance-child="paperclip_campaign"]');
      expect([...(campaign?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href"))).toEqual(["/TES/roadmap/roadmap-1"]);
    });

    it("opens a past month's Getiri on that month", async () => {
      await render(table(ON(financeAccess()), "past", { ...budgetsWithVerdicts(), month: "2026-10" }));
      await expandArea("area-a");
      expect(container.querySelector('[data-finance-child-returns="camp-a1"] a')?.getAttribute("href")).toBe("/TES/finance/returns?month=2026-10&campaign=camp-a1");
    });

    it("stays as in phase 1 while the returns feature is off", async () => {
      await render(table(OFF(financeAccess())));
      expect(container.querySelector("[data-finance-area-verdicts]")).toBeNull();
      await expandArea("area-a");
      expect(container.querySelector("[data-finance-child-returns]")).toBeNull();
      expect(container.querySelector("[data-finance-verdict]")).toBeNull();
      expect(container.textContent).not.toContain("Getiri'de aç");
    });
  });

  describe("the budget request", () => {
    const dialog = (access: BusinessFinanceAccess) => (
      <BudgetRequestDialog
        open
        onOpenChange={() => undefined}
        companyId="company-1"
        access={access}
        current={budgetsWithVerdicts()}
        next={nextBudgetsView()}
        initialAreaId="area-a"
        initialMonth={null}
        onDone={() => undefined}
      />
    );
    const dialogRoot = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
    const campaignRow = (name: string) =>
      [...(dialogRoot()?.querySelectorAll("li") ?? [])].find((item) => words(item).startsWith(name)) as HTMLElement | undefined;

    it("shows each campaign's verdict and mark, and flags a weak pick as the card will", async () => {
      await render(dialog(ON(MARKETING_DECIDER_ACCESS)));
      await waitFor(() => expect(dialogRoot()).not.toBeNull());
      expect(words(dialogRoot())).toContain("Yanındaki hüküm Getiri sayfasından gelir.");
      expect(campaignRow("Örnek kampanya 1")?.querySelector('[data-finance-verdict="profitable"]')).not.toBeNull();
      expect(campaignRow("Örnek kampanya 1")?.querySelector("[data-finance-brand-search]")).not.toBeNull();
      expect(campaignRow("Örnek kampanya 2")?.querySelector('[data-finance-verdict="losing"]')).not.toBeNull();

      // Picking the losing campaign shows the warning and puts its verdict on the card's campaign line.
      const box = campaignRow("Örnek kampanya 2")?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      await act(async () => box!.click());
      await settle();
      const warning = dialogRoot()?.querySelector('[data-finance-weak-pick="camp-a2"]');
      expect(words(warning)).toBe("Örnek kampanya 2 şu an Zararda; kart bunu açıkça yazar.");
      expect(words(dialogRoot()?.querySelector("[data-finance-system]"))).toContain("hüküm: Zararda");

      // A profitable pick raises no warning.
      const first = campaignRow("Örnek kampanya 1")?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      await act(async () => first!.click());
      await settle();
      expect(dialogRoot()?.querySelector('[data-finance-weak-pick="camp-a1"]')).toBeNull();
    });

    // Fork (finance, decision 7 of the phase-2 integration): campaigns stay optional on the server; the dialog suggests them.
    it("suggests ticking a campaign while none is ticked, and still sends the request without one", async () => {
      financeApi.requestBudget.mockResolvedValue({
        budget: { id: "budget-new", amountCents: "600000.0000000" },
        link: { id: "link-new", interactionId: "int-new" },
        issue: { id: "issue-1", identifier: "TES-12" },
      });
      // Area B: no request of its own is open for next month, so the card can be asked.
      await render(
        <BudgetRequestDialog
          open
          onOpenChange={() => undefined}
          companyId="company-1"
          access={ON(MARKETING_DECIDER_ACCESS)}
          current={budgetsWithVerdicts()}
          next={nextBudgetsView()}
          initialAreaId="area-b"
          initialMonth={null}
          onDone={() => undefined}
        />,
      );
      await waitFor(() => expect(dialogRoot()).not.toBeNull());
      const suggestion = () => dialogRoot()?.querySelector("[data-finance-pick-suggestion]") ?? null;
      expect(words(suggestion())).toBe(
        "En az bir kampanya işaretlemen önerilir: kart, hükümleri ve beklenen etkiyi işaretli kampanyalardan yazar. İşaretlemeden de gönderebilirsin.",
      );
      // Ticking a campaign drops the suggestion; unticking it brings it back.
      const box = campaignRow("Örnek kampanya 3")?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      await act(async () => box!.click());
      await settle();
      expect(suggestion()).toBeNull();
      await act(async () => box!.click());
      await settle();
      expect(suggestion()).not.toBeNull();

      // Nothing blocks a request without a campaign.
      const fieldNamed = (label: string) => {
        const target = [...(dialogRoot()?.querySelectorAll("label") ?? [])].find((entry) => n(entry.textContent).startsWith(label));
        return document.getElementById(target?.getAttribute("for") ?? "") as HTMLInputElement | HTMLTextAreaElement | null;
      };
      const typeInto = async (label: string, value: string) => {
        const element = fieldNamed(label);
        expect(element, `Missing field "${label}"`).not.toBeNull();
        const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        await act(async () => {
          Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
          element!.dispatchEvent(new Event("input", { bubbles: true }));
        });
      };
      await typeInto("İstenen bütçe", "6.000");
      await typeInto("Neden", "Örnek bir gerekçe.");
      const submit = [...(dialogRoot()?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === "Karar kartını aç");
      expect(submit?.disabled).toBe(false);
      await act(async () => submit!.click());
      await waitFor(() => expect(financeApi.requestBudget).toHaveBeenCalledTimes(1));
      expect(financeApi.requestBudget.mock.calls[0]?.[1]).not.toHaveProperty("campaignIds");
    });

    it("suggests no campaign while the returns feature is off (phase 1)", async () => {
      await render(dialog(OFF(MARKETING_DECIDER_ACCESS)));
      await waitFor(() => expect(dialogRoot()).not.toBeNull());
      expect(dialogRoot()?.querySelector("[data-finance-pick-suggestion]")).toBeNull();
    });

    it("lists spend only while the returns feature is off", async () => {
      await render(dialog(OFF(MARKETING_DECIDER_ACCESS)));
      await waitFor(() => expect(dialogRoot()).not.toBeNull());
      expect(dialogRoot()?.querySelector("[data-finance-verdict]")).toBeNull();
      expect(dialogRoot()?.querySelector("[data-finance-brand-search]")).toBeNull();
      expect(words(dialogRoot())).not.toContain("Getiri sayfasından");
      const box = campaignRow("Örnek kampanya 2")?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      await act(async () => box!.click());
      await settle();
      expect(dialogRoot()?.querySelector("[data-finance-weak-pick]")).toBeNull();
    });
  });

  describe("Kayıtlar", () => {
    const link = () => <CampaignReturnsLink companyId="company-1" campaign={{ id: "camp-abd", name: "ABD genel arama" }} month="2026-11" />;

    it("links the campaign to its Getiri row with its verdict and open stop card", async () => {
      await render(link());
      await waitFor(() => expect(container.querySelector('[data-finance-campaign-link="camp-abd"] [data-finance-verdict]')).not.toBeNull());
      expect(financeApi.returns).toHaveBeenCalledWith("company-1", "2026-11");
      const anchor = container.querySelector('[data-finance-campaign-link="camp-abd"] a');
      expect(anchor?.getAttribute("href")).toBe("/TES/finance/returns?month=2026-11&campaign=camp-abd");
      expect(anchor?.getAttribute("aria-label")).toBe("ABD genel arama: Getiri'de aç");
      expect(container.querySelector('[data-finance-verdict="losing"]')).not.toBeNull();
      expect(container.querySelector('[data-finance-decision="open"]')).not.toBeNull();
    });

    it("keeps the link without a verdict when Getiri's read fails", async () => {
      financeApi.returns.mockRejectedValue(new ApiError("forbidden", 403, { error: "Forbidden", code: "business_finance_forbidden" }));
      await render(link());
      await waitFor(() => expect(financeApi.returns).toHaveBeenCalled());
      await settle();
      expect(container.querySelector('[data-finance-campaign-link="camp-abd"] a')).not.toBeNull();
      expect(container.querySelector("[data-finance-verdict]")).toBeNull();
      expect(container.querySelector('[role="alert"]')).toBeNull();
    });

    it("shows the plain name and reads nothing while the returns feature is off", async () => {
      financeApi.access.mockResolvedValue(OFF(financeAccess()));
      await render(link());
      await waitFor(() => expect(financeApi.access).toHaveBeenCalled());
      await settle();
      expect(container.textContent).toBe("ABD genel arama");
      expect(container.querySelector("a")).toBeNull();
      expect(financeApi.returns).not.toHaveBeenCalled();
    });
  });
});
