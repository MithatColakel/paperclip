/**
 * Fork (finance): ad campaign mapping, phase 2 (doc/business-finance.md §6.4, §5.2, §12.1).
 *
 *   GET   /companies/:companyId/business-finance/campaigns?sourceId=&unmapped=true   owner, marketing decider: the ad
 *                                                                                  campaigns with their mapping, the
 *                                                                                  area their spend lands in and this
 *                                                                                  month's spend
 *   PATCH /companies/:companyId/business-finance/campaigns/:campaignId              owner, marketing decider: area,
 *                                                                                  Paperclip campaign, the "Dikkat" mark;
 *                                                                                  the attribution key (owner only)
 *
 * Order of checks (§5.3): path ids (404 before any read), company access and role (`loadFinanceRequestContext`,
 * `requireBudgetWriter`: agents 403 `business_finance_agent_forbidden`, other people 403 `business_finance_forbidden`),
 * the module switch for marketing deciders (409 `business_finance_disabled`; owners work while it is off), the query
 * (400 `invalid_query`) or the strict body (400 Validation error; an `attributionKey` from a marketing decider is 403
 * `business_finance_owner_required`), then the service's rows (404), state conflicts (409 `area_archived`) and semantic
 * problems (422 `link_not_in_company`, `area_channel_mismatch`, `campaign_not_in_area`), each coded from
 * `BUSINESS_FINANCE_ERROR_CODES`. Every response is `Cache-Control: no-store`, with its money fields normalized
 * (`businessFinanceMoneyResponses`). The service (`services/business-finance/campaigns.ts`) writes one activity row
 * (`business_finance.campaign_mapped`) per change, with ids, field names and a row count only (H11). The integration
 * step mounts the router (`api.use(businessFinanceCampaignRoutes(db))`, after `businessFinanceRoutes`) and registers it
 * in OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessCampaignsQuerySchema,
  businessCampaignUpdateSchema,
  type BusinessCampaignListItem,
  type BusinessCampaignsQuery,
  type BusinessCampaignsResponse,
} from "@paperclipai/shared";
import {
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireBudgetWriter,
  requireEnabledFor,
} from "../services/business-finance/access.js";
import { listBusinessCampaigns, updateBusinessCampaign } from "../services/business-finance/campaigns.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";

export interface BusinessFinanceCampaignRoutesOptions {
  /** Tests fix the clock; the month of `monthSpendCents` and the mapping time come from it. */
  now?: () => Date;
}

const CAMPAIGNS_PATH = "/companies/:companyId/business-finance/campaigns";

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?sourceId=&unmapped=true`; empty values count as absent, anything malformed is 400 `invalid_query`. */
function campaignsQuery(req: Request): BusinessCampaignsQuery {
  const query: Record<string, unknown> = { ...req.query };
  for (const key of ["sourceId", "unmapped"]) if (query[key] === "") delete query[key];
  const parsed = businessCampaignsQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw financeError("invalid_query", "Geçersiz süzgeç", {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
  }
  return parsed.data;
}

export function businessFinanceCampaignRoutes(db: Db, options: BusinessFinanceCampaignRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  router.use(CAMPAIGNS_PATH, noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/campaigns", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireBudgetWriter(viewer);
    requireEnabledFor(viewer, settings);
    const query = campaignsQuery(req);
    const body: BusinessCampaignsResponse = {
      campaigns: await listBusinessCampaigns(db, {
        companyId,
        settings,
        now: now(),
        sourceId: query.sourceId,
        unmapped: query.unmapped === "true",
      }),
    };
    res.json(body);
  });

  router.patch("/companies/:companyId/business-finance/campaigns/:campaignId", async (req, res) => {
    const campaignId = financeIdParam(req, "campaignId", "Kampanya bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const writer = requireBudgetWriter(viewer);
    requireEnabledFor(viewer, settings);
    const parsed = businessCampaignUpdateSchema.parse(req.body ?? {});
    // §6.4: Adapty's attribution value decides which cohorts a campaign gets; only an owner changes it.
    if (parsed.attributionKey !== undefined && writer.role !== "owner") {
      throw financeError("business_finance_owner_required", "Only a company owner may change a campaign's attribution key");
    }
    const { campaign } = await updateBusinessCampaign(db, { companyId, campaignId, userId: writer.userId, body: parsed, settings, now: now() });
    const body: BusinessCampaignListItem = campaign;
    res.json(body);
  });

  return router;
}
