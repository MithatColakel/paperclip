/**
 * Fork (finance): the cash view of phase 3, Nakit (doc/business-finance.md §6.5, §13.3 item 27, §5.2).
 *
 *   GET /companies/:companyId/business-finance/cash?month=&scenario=approved|proposal   owner (also while the module is
 *                                                                                       off): the month's expected
 *                                                                                       inflows (store payouts 34 days
 *                                                                                       after a month's end, in-app ad
 *                                                                                       payouts on day 21 two months
 *                                                                                       later) and outflows (the
 *                                                                                       scenario's marketing plans at
 *                                                                                       once, the costs on their days)
 *                                                                                       from the typed bank balance, the
 *                                                                                       month-end and weekly balances,
 *                                                                                       the low point, the other
 *                                                                                       scenario's totals and the payout
 *                                                                                       table
 *   PUT /companies/:companyId/business-finance/cash/balance                              owner: the bank balance and its
 *                                                                                       day; answers the settings
 *
 * Order of checks (§5.3): the path's company id (404 before any read), company access and role
 * (`loadFinanceRequestContext`, `requireOwner`: agents 403 `business_finance_agent_forbidden`, other people 403
 * `business_finance_owner_required`), then the query (400 `invalid_query`; a month more than 12 months ahead too) or the
 * strict body (400 `invalid_body` with `details.issues`; a day after today or more than 400 days back 400
 * `cash_balance_day_out_of_range` with `{ field: "day", min, max }`: phase-3 integration decision 6, every refusal here
 * carries a code). The
 * read answers 409 `cash_balance_missing` while no balance was typed (and, with `details.reason: "balance_after_month"`,
 * for a month that ends before the balance's day), settles ended finance cards first (§10.6), so a request whose card
 * ended counts as it settled (a rejected one proposes nothing, one sent back to a draft proposes as a draft, as on
 * Bütçe), and writes no activity row. The balance writes `business_finance.cash_balance_set { day }`, never the
 * amount (H11), and nothing when the balance and its day did not change. Agents never write or carry a number here (H2):
 * both routes are owner-only. Every response, refusals included, is `Cache-Control: no-store`, with its amounts in the
 * canonical cents form. The router is mounted by the integration step (with the other finance routers), which also
 * registers OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessCashBalanceSchema,
  businessCashQuerySchema,
  type BusinessCashQuery,
  type BusinessCashView,
  type BusinessFinanceSettings,
} from "@paperclipai/shared";
import { financeError, loadFinanceRequestContext, parseFinanceBody, requireOwner } from "../services/business-finance/access.js";
import { assertBusinessCashMonth, buildBusinessCashView, setBusinessCashBalance } from "../services/business-finance/cash.js";
import { settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { buildFinanceSettingsView, currentFinanceMonth } from "../services/business-finance/settings.js";

export interface BusinessFinanceCashRoutesOptions {
  /** Tests fix the clock; today, the current month, asOfDay and the balance's allowed days are computed from it. */
  now?: () => Date;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?month=YYYY-MM&scenario=approved|proposal` through the shared schema; a bad or repeated value is 400 `invalid_query`. */
function cashQuery(req: Request): BusinessCashQuery {
  const raw: Record<string, unknown> = {};
  for (const key of ["month", "scenario"] as const) {
    const value = req.query[key];
    if (value === undefined || value === "") continue;
    raw[key] = value;
  }
  const parsed = businessCashQuerySchema.safeParse(raw);
  if (!parsed.success) throw financeError("invalid_query", "Invalid cash query", { issues: parsed.error.issues });
  return parsed.data;
}

export function businessFinanceCashRoutes(db: Db, options: BusinessFinanceCashRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Every amount leaves in the canonical cents form whatever the mount order (`businessFinanceMoneyResponses`).
  router.use("/companies/:companyId/business-finance/cash", noStore, businessFinanceMoneyResponses);

  // Owner routes work while the module is off: `requireEnabledFor` lets owners through, so it is not called.
  router.get("/companies/:companyId/business-finance/cash", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const query = cashQuery(req);
    const at = now();
    const context = {
      companyId,
      settings,
      month: query.month ?? currentFinanceMonth(settings, at),
      scenario: query.scenario ?? "approved",
      now: at,
    } as const;
    // The refusals that need no read come before the settle, which writes.
    assertBusinessCashMonth(context);
    // §10.6: a budget request whose card ended without an answer route is settled before the proposal scenario reads it.
    await settleBusinessDecisionLinks(db, companyId, at);
    const body: BusinessCashView = await buildBusinessCashView(db, context);
    res.json(body);
  });

  router.put("/companies/:companyId/business-finance/cash/balance", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const body = parseFinanceBody(businessCashBalanceSchema, req.body);
    const at = now();
    const { row } = await setBusinessCashBalance(db, { companyId, userId: owner.userId, body, settings, now: at });
    const view: BusinessFinanceSettings = await buildFinanceSettingsView(db, companyId, row, at);
    res.json(view);
  });

  return router;
}
