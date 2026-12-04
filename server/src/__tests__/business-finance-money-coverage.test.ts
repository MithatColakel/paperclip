import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Router } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Db } from "@paperclipai/db";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceAreaRoutes } from "../routes/business-finance-areas.js";
import { businessFinanceAttributionRoutes } from "../routes/business-finance-attribution.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCampaignMoneyRoutes } from "../routes/business-finance-campaign-money.js";
import { businessFinanceCampaignRoutes } from "../routes/business-finance-campaigns.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { businessFinanceCashRoutes } from "../routes/business-finance-cash.js";
import { businessFinanceDeviceSetupRoutes } from "../routes/business-finance-device-setup.js";
import { businessFinanceKeyEntryRoutes } from "../routes/business-finance-key-entry.js";
import { businessFinanceLedgerRoutes } from "../routes/business-finance-ledger.js";
import { businessFinanceForecastRoutes } from "../routes/business-finance-forecast.js";
import { businessFinanceLongTermRoutes } from "../routes/business-finance-long-term.js";
import { businessFinanceMonthCloseRoutes } from "../routes/business-finance-month-close.js";
import { businessFinanceReturnRoutes } from "../routes/business-finance-returns.js";
import { businessFinanceStopRoutes } from "../routes/business-finance-stops.js";
import { businessFinanceSummaryRoutes } from "../routes/business-finance-summary.js";

/**
 * Fork (finance) phase-2 integration, decision 1 (2026-11-29): every finance response keeps its money fields in the one
 * canonical cents form of doc §3.1 ("300000.0000000"), whatever order `app.ts` mounts the routers in. Each finance router
 * file must install the response-edge normalizer (`businessFinanceMoneyResponses`) on paths that cover every one of its
 * routes; a new router file fails here until it is listed. The routers are built with a database stub that no probe
 * reaches: a probe path sits under a router's prefix, matches none of its routes and falls through to a handler that sends
 * amounts in other forms.
 */

const ROUTES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "routes");
const db = {} as Db;
const COMPANY = "/companies/:companyId/business-finance";

interface FinanceRouterCase {
  file: string;
  build: () => Router;
  /** The paths the router installs the normalizer on (each must cover some of its routes). */
  prefixes: string[];
}

const CASES: FinanceRouterCase[] = [
  { file: "business-finance.ts", build: () => businessFinanceRoutes(db), prefixes: [COMPANY, "/me/business-finance"] },
  { file: "business-finance-areas.ts", build: () => businessFinanceAreaRoutes(db), prefixes: [`${COMPANY}/areas`] },
  // Fork (finance) AppsFlyer: the attribution read's costs (§8.9).
  { file: "business-finance-attribution.ts", build: () => businessFinanceAttributionRoutes(db), prefixes: [`${COMPANY}/attribution`] },
  { file: "business-finance-budgets.ts", build: () => businessFinanceBudgetRoutes(db), prefixes: [`${COMPANY}/budgets`, `${COMPANY}/budget-drafts`] },
  { file: "business-finance-campaign-money.ts", build: () => businessFinanceCampaignMoneyRoutes(db), prefixes: [`${COMPANY}/roadmap-items`] },
  { file: "business-finance-campaigns.ts", build: () => businessFinanceCampaignRoutes(db), prefixes: [`${COMPANY}/campaigns`] },
  // Fork (finance, phase 3): the cash view and the typed bank balance (§6.5).
  { file: "business-finance-cash.ts", build: () => businessFinanceCashRoutes(db), prefixes: [`${COMPANY}/cash`] },
  {
    file: "business-finance-cards.ts",
    build: () => businessFinanceCardRoutes(db),
    prefixes: [`${COMPANY}/budget-requests`, `${COMPANY}/budget-overruns`, `${COMPANY}/connection-requests`, `${COMPANY}/decision-links`],
  },
  {
    file: "business-finance-device-setup.ts",
    build: () => businessFinanceDeviceSetupRoutes(db),
    prefixes: [
      `${COMPANY}/sources/:sourceId/device-candidates`,
      `${COMPANY}/sources/:sourceId/device-setup`,
      `${COMPANY}/sources/:sourceId/setup`,
      `${COMPANY}/device-setups/:setupId`,
    ],
  },
  { file: "business-finance-key-entry.ts", build: () => businessFinanceKeyEntryRoutes(db), prefixes: [`${COMPANY}/sources/:sourceId`] },
  { file: "business-finance-ledger.ts", build: () => businessFinanceLedgerRoutes(db), prefixes: [`${COMPANY}/entries`, `${COMPANY}/fx-rates`] },
  // Fork (finance, phase 3): the month close (§6.5).
  { file: "business-finance-month-close.ts", build: () => businessFinanceMonthCloseRoutes(db), prefixes: [`${COMPANY}/month-closes`] },
  { file: "business-finance-returns.ts", build: () => businessFinanceReturnRoutes(db), prefixes: [`${COMPANY}/returns`] },
  // Fork (finance, phase 3): beyond 60 days (§6.5).
  { file: "business-finance-long-term.ts", build: () => businessFinanceLongTermRoutes(db), prefixes: [`${COMPANY}/returns/long-term`] },
  // Fork (finance) plan 2026-12-04: the 1-year forecast and a new campaign's outlook (§4.12).
  { file: "business-finance-forecast.ts", build: () => businessFinanceForecastRoutes(db), prefixes: [`${COMPANY}/returns/forecast`] },
  { file: "business-finance-stops.ts", build: () => businessFinanceStopRoutes(db), prefixes: [`${COMPANY}/campaign-stops`] },
  { file: "business-finance-summary.ts", build: () => businessFinanceSummaryRoutes(db), prefixes: [`${COMPANY}/summary`, "/me/business-finance/summary"] },
];

/** Router files that send no money field, with the reason. */
const EXCLUDED: Record<string, string> = {
  // Signed device routes (§6.2.7, §9): counts, days and keys only, mounted before the actor middleware; the ingest answer
  // must echo the kit's window exactly (§9.6), so nothing rewrites these bodies.
  "business-finance-device.ts": "no money field",
  // Fork (finance) AdMob (§8.10.2): Finance's own Google sign-in answers a redirect URI, Google's sign-in URL and redirects.
  "business-finance-oauth.ts": "no money field",
  // Fork (finance campaign chat, 2026-12-03): the caller's conversation, the agent in effect and why it cannot answer.
  "business-finance-campaign-chat.ts": "no money field",
};

const ID = "11111111-2222-4333-8444-555555555555";
const fill = (path: string) => path.replace(/:[A-Za-z]+/g, ID);

/** Route paths of an Express 5 router (its route layers). */
function routePaths(router: Router): string[] {
  const stack = (router as unknown as { stack: Array<{ route?: { path: string | string[] } }> }).stack;
  return stack.flatMap((layer) => (layer.route ? ([] as string[]).concat(layer.route.path) : []));
}

function probeApp(router: Router) {
  const app = express();
  app.use("/api", router);
  // Reached only after the router let the probe through: amounts in the forms an older build or a SQL sum may give.
  app.use("/api", (_req, res) => {
    res.json({ amountCents: "5", cents: "0", nested: { list: [{ spentCents: "-12.5" }, { paceCentsPerDay: "7.25" }] }, ratio: "1.5", taps: 3 });
  });
  return app;
}

describe("finance money responses: every router normalizes its money fields (decision 1)", () => {
  it("lists every finance router file, so a new one cannot skip the normalizer", () => {
    const files = readdirSync(ROUTES_DIR).filter((name) => /^business-finance.*\.ts$/.test(name) && !name.endsWith(".test.ts")).sort();
    expect(files).toEqual([...CASES.map((entry) => entry.file), ...Object.keys(EXCLUDED)].sort());
  });

  for (const entry of CASES) {
    it(`${entry.file}: the normalizer covers every route and rewrites amounts to the canonical form`, async () => {
      const router = entry.build();
      const paths = routePaths(router);
      expect(paths.length).toBeGreaterThan(0);
      for (const path of paths) {
        expect(entry.prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)), `${entry.file}: ${path}`).toBe(true);
      }
      for (const prefix of entry.prefixes) {
        const res = await request(probeApp(router)).get(`/api${fill(prefix)}/zz-probe/a/b`);
        expect(res.status, `${entry.file}: ${prefix}`).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.body, `${entry.file}: ${prefix}`).toEqual({
          amountCents: "5.0000000",
          cents: "0.0000000",
          nested: { list: [{ spentCents: "-12.5000000" }, { paceCentsPerDay: "7.2500000" }] },
          ratio: "1.5",
          taps: 3,
        });
      }
    });
  }
});

/**
 * Fork (finance) phase-3 integration (2026-11-29): a router file listed above but never mounted would answer 404 in the
 * app while its own tests pass. `app.ts` imports every finance router file's factory and mounts it under /api: with
 * `api.use(…)`, or `app.use("/api", …)` for the signed device router before the actor middleware.
 */
describe("finance router files: app.ts mounts every one under /api", () => {
  it("imports each router file's factory and mounts it", () => {
    const appSource = readFileSync(join(ROUTES_DIR, "..", "app.ts"), "utf8");
    for (const file of [...CASES.map((entry) => entry.file), ...Object.keys(EXCLUDED)]) {
      const imported = new RegExp(`import \\{ (\\w+) \\} from "\\./routes/${file.replace(/\.ts$/, "")}\\.js";`).exec(appSource);
      expect(imported, `${file}: imported in app.ts`).not.toBeNull();
      const factory = imported![1]!;
      expect(appSource, `${file}: ${factory} mounted under /api`).toMatch(new RegExp(`(?:api\\.use\\(|app\\.use\\("/api", )${factory}\\(`));
    }
  });
});
