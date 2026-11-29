/**
 * Fork (finance, phase-2 integration, 2026-11-29): the verdicts of Bütçe's campaign children (`GET /budgets`
 * `areas[].children[].verdict`, doc/business-finance.md §6.3.5, §4.5, §4.9, §11.1). Bütçe's per-area verdict line, the
 * verdict pills of its ad and Paperclip campaign rows, and Bütçe isteği's pills and weak-pick note read them.
 *
 * Each verdict is the returns calculation's own, by the same rule as Getiri: an ad campaign's from
 * `loadBusinessCampaignNumbers` (§4.4–§4.5; Getiri's row, the stop card and the budget request card judge it there), a
 * Paperclip campaign's from `computeBusinessCampaignMoney` (§4.9; its "Para" tab and its Getiri row). So a campaign stays
 * `early` until its value at `verdictDays` exists (owner, 2026-11-28). A verdict is read as of the last complete day, so
 * it does not depend on the month Bütçe shows. `entries` children and roadmap items that are not campaigns carry none.
 *
 * Kept out of `budgets.ts`, which `campaign-money.ts` reaches through `summary.ts`, so no import cycle forms: the
 * budgets route adds the verdicts to the view `buildBusinessBudgetsView` built. Reads only; every query filters by
 * `company_id` (H5). Cost per read: one campaign-numbers read for all ad children together (a handful of queries), and
 * one campaign-money read (about eight queries) per Paperclip campaign child, which an area lists only while that
 * campaign has spend booked in it in the month.
 */
import { and, eq, inArray } from "drizzle-orm";
import { roadmapItems } from "@paperclipai/db";
import { BUSINESS_FINANCE_FEATURES, type BusinessBudgetsView, type BusinessVerdict } from "@paperclipai/shared";
import type { BusinessFinanceSettingsRow } from "./access.js";
import { computeBusinessCampaignMoney } from "./campaign-money.js";
import { loadBusinessCampaignNumbers } from "./campaign-numbers.js";
import type { FinanceDbExecutor } from "./sources.js";

type BudgetChild = BusinessBudgetsView["areas"][number]["children"][number];

/** A campaign child's key in the verdict map: `c:<ad campaign id>`, `r:<roadmap item id>`; null for `entries`. */
function childKey(child: Pick<BudgetChild, "kind" | "id">): string | null {
  if (!child.id) return null;
  if (child.kind === "ad_campaign") return `c:${child.id}`;
  if (child.kind === "paperclip_campaign") return `r:${child.id}`;
  return null;
}

/** The verdicts of the view's campaign children, keyed by `childKey`. */
export async function loadBusinessBudgetChildVerdicts(
  executor: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; now: Date; view: Pick<BusinessBudgetsView, "areas"> },
): Promise<Map<string, BusinessVerdict>> {
  const { companyId, settings, now } = input;
  const verdicts = new Map<string, BusinessVerdict>();
  const children = input.view.areas.flatMap((area) => area.children);
  const idsOf = (kind: BudgetChild["kind"]) =>
    [...new Set(children.filter((child) => child.kind === kind && child.id !== null).map((child) => child.id as string))];
  const adIds = idsOf("ad_campaign");
  const itemIds = idsOf("paperclip_campaign");
  if (adIds.length > 0) {
    const numbers = await loadBusinessCampaignNumbers(executor, { companyId, settings, campaignIds: adIds, now });
    for (const [id, entry] of numbers.campaigns) {
      if (entry.kind === "ad_campaign") verdicts.set(`c:${id}`, entry.verdict.verdict);
    }
  }
  if (itemIds.length > 0) {
    const items = await executor
      .select()
      .from(roadmapItems)
      .where(and(eq(roadmapItems.companyId, companyId), inArray(roadmapItems.id, itemIds), eq(roadmapItems.kind, "campaign")));
    for (const item of items) {
      const money = await computeBusinessCampaignMoney(executor, { companyId, settings, item, now });
      verdicts.set(`r:${item.id}`, money.calc.verdict.verdict);
    }
  }
  return verdicts;
}

/** The view with each campaign child's verdict; a child without one is left as it is. */
export function withBusinessBudgetChildVerdicts<T extends Pick<BusinessBudgetsView, "areas">>(view: T, verdicts: ReadonlyMap<string, BusinessVerdict>): T {
  return {
    ...view,
    areas: view.areas.map((area) => ({
      ...area,
      children: area.children.map((child) => {
        const key = childKey(child);
        const verdict = key ? verdicts.get(key) : undefined;
        return verdict ? { ...child, verdict } : child;
      }),
    })),
  };
}

/** `GET /budgets` with its campaign children's verdicts, once returns ship (`BUSINESS_FINANCE_FEATURES.returns`). */
export async function addBusinessBudgetVerdicts(
  executor: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; now: Date; view: BusinessBudgetsView },
): Promise<BusinessBudgetsView> {
  if (!BUSINESS_FINANCE_FEATURES.returns) return input.view;
  return withBusinessBudgetChildVerdicts(input.view, await loadBusinessBudgetChildVerdicts(executor, input));
}
