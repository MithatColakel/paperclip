import { createHash, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentApiKeys,
  agents,
  authUsers,
  businessCampaigns,
  businessDataSources,
  businessFinanceSettings,
  businessSourceKeys,
  companies,
  companyMemberships,
  createDb,
  projects,
  roadmapItems,
  type Db,
} from "@paperclipai/db";
import { buildBusinessDeviceCanonicalString, businessAddMonths } from "@paperclipai/shared";
import { createApp } from "../app.js";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceAreaRoutes } from "../routes/business-finance-areas.js";
import { businessFinanceAttributionRoutes } from "../routes/business-finance-attribution.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { businessFinanceDeviceRoutes } from "../routes/business-finance-device.js";
import { businessFinanceDeviceSetupRoutes } from "../routes/business-finance-device-setup.js";
import { businessFinanceKeyEntryRoutes } from "../routes/business-finance-key-entry.js";
import { businessFinanceLedgerRoutes } from "../routes/business-finance-ledger.js";
import { businessFinanceOauthRoutes } from "../routes/business-finance-oauth.js";
import { businessFinanceSummaryRoutes } from "../routes/business-finance-summary.js";
import { businessFinanceCampaignMoneyRoutes } from "../routes/business-finance-campaign-money.js";
import { businessFinanceCampaignRoutes } from "../routes/business-finance-campaigns.js";
import { businessFinanceReturnRoutes } from "../routes/business-finance-returns.js";
import { businessFinanceStopRoutes } from "../routes/business-finance-stops.js";
import { businessFinanceCashRoutes } from "../routes/business-finance-cash.js";
import { businessFinanceLongTermRoutes } from "../routes/business-finance-long-term.js";
import { businessFinanceMonthCloseRoutes } from "../routes/business-finance-month-close.js";
import type { BusinessDeviceAuthStore } from "../services/business-finance/device-auth.js";
import { departmentService } from "../services/departments/index.js";
import { createLocalDiskStorageProvider } from "../storage/local-disk-provider.js";
import { createStorageService } from "../storage/service.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): how app.ts wires the Finans routers (doc/business-finance.md §1.4, §6.1, §6.2.5–§6.2.7, §9.4,
 * §12.2). Two parts:
 *
 * - each finance router on its own answers `Cache-Control: no-store` on its refusals and sends them through the money
 *   normalizer (every router but the device router, which has no amounts), so neither depends on another router
 *   mounted before it (no database: every refusal here comes before the first read);
 * - the real `createApp` on embedded Postgres: the signed device router runs before actorMiddleware (a signed request
 *   needs no Authorization header, a board, agent or browser credential sent along is refused, and its errors reach
 *   the global errorHandler with no `req.actor`), and the key-entry and device-setup routers answer under /api, as do
 *   the phase 1b routers (areas, ledger and rates, budgets, cards, summaries: §6.3) for an owner, while non-members,
 *   other members and agents get the refusals of §5.2; the all-companies summary lists only the companies the caller
 *   owns; the phase 2 routers (returns, campaign mapping, stop cards, campaign money: §6.4) answer owners and marketing
 *   deciders, and authorized agents where §5.2 lets them; of the phase 3 routers (§6.5) the month close and the cash view
 *   answer owners only, and beyond 60 days answers owners, marketing deciders and authorized agents.
 *
 * Probes wrap the global errorHandler, the device authentication and the money normalizer without changing what they
 * do; one controlled fault makes `GET /device/status` throw. Names are samples; keys are generated here and nothing
 * leaves the process.
 */

const probes = vi.hoisted(() => ({
  /** One entry per call of the global errorHandler: the URL and whether an actor was resolved. */
  errorHandler: [] as Array<{ url: string; status: number | null; hasActor: boolean }>,
  /** One entry per device authentication: the URL and whether an actor was resolved. */
  deviceAuth: [] as Array<{ url: string; hasActor: boolean }>,
  /** When set, `deviceStatus` throws this error (a controlled fault inside the device router). */
  statusFault: null as Error | null,
  /** One URL per response that went through the money normalizer (`businessFinanceMoneyResponses`). */
  moneyEdge: [] as string[],
}));

vi.mock("../middleware/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../middleware/index.js")>();
  // Four parameters: Express recognizes an error handler by its arity.
  const recordingErrorHandler = (err: unknown, req: Request, res: Response, next: NextFunction) => {
    const status = err && typeof err === "object" && "status" in err && typeof err.status === "number" ? err.status : null;
    probes.errorHandler.push({ url: req.originalUrl, status, hasActor: (req as { actor?: unknown }).actor !== undefined });
    return actual.errorHandler(err, req, res, next);
  };
  return { ...actual, errorHandler: recordingErrorHandler };
});

vi.mock("../services/business-finance/device-auth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/business-finance/device-auth.js")>();
  return {
    ...actual,
    createBusinessDeviceAuth: (options: Parameters<typeof actual.createBusinessDeviceAuth>[0]) => {
      const auth = actual.createBusinessDeviceAuth(options);
      return {
        authenticate: (req: Request, res: Response, route: Parameters<typeof auth.authenticate>[2]) => {
          probes.deviceAuth.push({ url: req.originalUrl, hasActor: (req as { actor?: unknown }).actor !== undefined });
          return auth.authenticate(req, res, route);
        },
      };
    },
  };
});

// Records each response the money normalizer wraps, then normalizes it exactly as before (decision 1 of phase 2: every
// finance response leaves in the canonical cents form, whatever router answers it).
vi.mock("../services/business-finance/response-money.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/business-finance/response-money.js")>();
  return {
    ...actual,
    businessFinanceMoneyResponses: (req: Request, res: Response, next: NextFunction) => {
      probes.moneyEdge.push(req.originalUrl);
      return actual.businessFinanceMoneyResponses(req, res, next);
    },
  };
});

vi.mock("../services/business-finance/device-channel.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/business-finance/device-channel.js")>();
  return {
    ...actual,
    deviceStatus: async (...args: Parameters<typeof actual.deviceStatus>) => {
      if (probes.statusFault) throw probes.statusFault;
      return actual.deviceStatus(...args);
    },
  };
});

const tag = () => randomUUID().slice(0, 8);

// ---------------------------------------------------------------------------
// Each router on its own: no-store on refusals (§6.1)
// ---------------------------------------------------------------------------

describe("each finance router answers no-store on its own refusals", () => {
  /** Any read fails loudly: every refusal below must come before the database. */
  const untouchedDb = new Proxy({}, {
    get() {
      throw new Error("the database was read before the path checks");
    },
  }) as unknown as Db;
  const untouchedStore: BusinessDeviceAuthStore = {
    findKey: async () => { throw new Error("the key store was read before the header checks"); },
    loadSource: async () => { throw new Error("the key store was read before the header checks"); },
    logRejection: async () => { throw new Error("the key store was written before the header checks"); },
    touchKey: async () => { throw new Error("the key store was written before the header checks"); },
  };
  const company = randomUUID();
  const base = `/api/companies/${company}/business-finance`;

  /** The router alone; `actor` stands in for actorMiddleware where a refusal reads the caller before any row. */
  function alone(router: Router, actor?: Record<string, unknown>) {
    const app = express();
    app.use(express.json());
    if (actor) {
      app.use((req, _res, next) => {
        (req as unknown as { actor: Record<string, unknown> }).actor = actor;
        next();
      });
    }
    app.use("/api", router);
    app.use(errorHandler);
    return app;
  }

  /**
   * The refusal, `no-store`, and (decision 1 of phase 2) the money normalizer installed by the router itself, so amounts
   * leave canonical whatever the mount order. The device router has no money field and opts out.
   */
  async function expectNoStoreRefusal(
    app: express.Express,
    method: "get" | "post" | "put" | "patch" | "delete",
    url: string,
    status: number,
    code: string,
    moneyEdge = true,
  ) {
    probes.moneyEdge.length = 0;
    const call = request(app)[method](url);
    const res = await (method === "get" || method === "delete" ? call : call.send({}));
    expect(res.status, `${method} ${url}: ${JSON.stringify(res.body)}`).toBe(status);
    expect(res.body.code, `${method} ${url}`).toBe(code);
    expect(res.body.details, `${method} ${url}`).toEqual({ code });
    expect(res.headers["cache-control"], `${method} ${url}`).toBe("no-store");
    expect(probes.moneyEdge, `${method} ${url}: money normalizer`).toEqual(moneyEdge ? [url] : []);
  }

  it("the core router", async () => {
    const app = alone(businessFinanceRoutes(untouchedDb));
    await expectNoStoreRefusal(app, "get", "/api/companies/not-a-company/business-finance/access", 404, "not_found");
    await expectNoStoreRefusal(app, "get", "/api/companies/not-a-company/business-finance/sources", 404, "not_found");
    await expectNoStoreRefusal(app, "post", "/api/companies/not-a-company/business-finance/enable", 404, "not_found");
  });

  it("the key-entry router", async () => {
    const app = alone(businessFinanceKeyEntryRoutes(untouchedDb));
    await expectNoStoreRefusal(app, "get", `${base}/sources/not-a-source/secret-options`, 404, "not_found");
    for (const action of ["connect", "test", "activate", "pull-now", "disconnect", "resend"]) {
      await expectNoStoreRefusal(app, "post", `${base}/sources/not-a-source/${action}`, 404, "not_found");
    }
  });

  it("the device-setup router, the setup report included", async () => {
    const app = alone(businessFinanceDeviceSetupRoutes(untouchedDb));
    await expectNoStoreRefusal(app, "get", `${base}/sources/not-a-source/device-candidates`, 404, "not_found");
    await expectNoStoreRefusal(app, "post", `${base}/sources/not-a-source/device-setup`, 404, "not_found");
    await expectNoStoreRefusal(app, "get", `${base}/sources/not-a-source/setup`, 404, "not_found");
    await expectNoStoreRefusal(app, "post", `/api/companies/not-a-company/business-finance/device-setups/${randomUUID()}/report`, 404, "not_found");
    for (const action of ["provider-done", "recheck", "cancel"]) {
      await expectNoStoreRefusal(app, "post", `${base}/device-setups/not-a-setup/${action}`, 404, "not_found");
    }
  });

  it("the signed device router", async () => {
    const app = alone(businessFinanceDeviceRoutes(untouchedDb, { store: untouchedStore }));
    await expectNoStoreRefusal(app, "get", `${base}/device/status`, 401, "device_signature_missing", false);
    for (const route of ["check", "ingest", "rotate"]) {
      await expectNoStoreRefusal(app, "post", `${base}/device/${route}`, 401, "device_signature_missing", false);
    }
  });

  it("the phase 1b area and ledger routers", async () => {
    const areas = alone(businessFinanceAreaRoutes(untouchedDb));
    await expectNoStoreRefusal(areas, "get", "/api/companies/not-a-company/business-finance/areas", 404, "not_found");
    await expectNoStoreRefusal(areas, "post", "/api/companies/not-a-company/business-finance/areas", 404, "not_found");
    await expectNoStoreRefusal(areas, "post", "/api/companies/not-a-company/business-finance/areas/apply-template", 404, "not_found");
    for (const method of ["patch", "delete"] as const) {
      await expectNoStoreRefusal(areas, method, `${base}/areas/not-an-area`, 404, "not_found");
    }
    await expectNoStoreRefusal(areas, "post", `${base}/areas/not-an-area/archive`, 404, "not_found");

    const ledger = alone(businessFinanceLedgerRoutes(untouchedDb));
    await expectNoStoreRefusal(ledger, "get", "/api/companies/not-a-company/business-finance/entries?format=csv", 404, "not_found");
    await expectNoStoreRefusal(ledger, "post", "/api/companies/not-a-company/business-finance/entries", 404, "not_found");
    await expectNoStoreRefusal(ledger, "get", `${base}/entries/not-an-entry`, 404, "not_found");
    await expectNoStoreRefusal(ledger, "post", `${base}/entries/not-an-entry/void`, 404, "not_found");
    for (const method of ["get", "put"] as const) {
      await expectNoStoreRefusal(ledger, method, "/api/companies/not-a-company/business-finance/fx-rates", 404, "not_found");
    }
  });

  it("the phase 1b budget, card and summary routers", async () => {
    const budgets = alone(businessFinanceBudgetRoutes(untouchedDb));
    await expectNoStoreRefusal(budgets, "get", "/api/companies/not-a-company/business-finance/budgets", 404, "not_found");
    await expectNoStoreRefusal(budgets, "put", `${base}/budgets/areas/not-an-area/months/2026-11`, 404, "not_found");
    await expectNoStoreRefusal(budgets, "put", `${base}/budgets/areas/${randomUUID()}/months/november`, 400, "invalid_query");
    await expectNoStoreRefusal(budgets, "put", "/api/companies/not-a-company/business-finance/budget-drafts", 404, "not_found");
    await expectNoStoreRefusal(budgets, "post", "/api/companies/not-a-company/business-finance/budgets/copy-month", 404, "not_found");

    const cards = alone(businessFinanceCardRoutes(untouchedDb));
    for (const route of ["budget-requests", "budget-overruns", "connection-requests"]) {
      await expectNoStoreRefusal(cards, "post", `/api/companies/not-a-company/business-finance/${route}`, 404, "not_found");
    }
    await expectNoStoreRefusal(cards, "get", `${base}/decision-links/not-an-interaction`, 404, "not_found");

    await expectNoStoreRefusal(alone(businessFinanceSummaryRoutes(untouchedDb)), "get", "/api/companies/not-a-company/business-finance/summary", 404, "not_found");
    // The all-companies read has no company in its path: an agent is refused from the caller alone.
    const agentActor = { type: "agent", agentId: randomUUID(), companyId: company, source: "agent_key" };
    await expectNoStoreRefusal(alone(businessFinanceSummaryRoutes(untouchedDb), agentActor), "get", "/api/me/business-finance/summary", 403, "business_finance_agent_forbidden");
  });

  it("the phase 2 returns, campaign, stop card and campaign money routers", async () => {
    const returns = alone(businessFinanceReturnRoutes(untouchedDb));
    await expectNoStoreRefusal(returns, "get", "/api/companies/not-a-company/business-finance/returns", 404, "not_found");
    await expectNoStoreRefusal(returns, "get", `${base}/returns/campaigns/not-a-campaign`, 404, "not_found");

    const campaigns = alone(businessFinanceCampaignRoutes(untouchedDb));
    await expectNoStoreRefusal(campaigns, "get", "/api/companies/not-a-company/business-finance/campaigns", 404, "not_found");
    await expectNoStoreRefusal(campaigns, "patch", `${base}/campaigns/not-a-campaign`, 404, "not_found");

    await expectNoStoreRefusal(alone(businessFinanceStopRoutes(untouchedDb)), "post", "/api/companies/not-a-company/business-finance/campaign-stops", 404, "not_found");

    const money = alone(businessFinanceCampaignMoneyRoutes(untouchedDb));
    await expectNoStoreRefusal(money, "get", `${base}/roadmap-items/not-an-item/money`, 404, "not_found");
    await expectNoStoreRefusal(money, "get", `${base}/roadmap-items/${randomUUID()}/money?month=november`, 400, "invalid_query");
    await expectNoStoreRefusal(money, "put", `${base}/roadmap-items/not-an-item/money-settings`, 404, "not_found");
  });

  it("the phase 3 month close, cash and long-term routers", async () => {
    const closes = alone(businessFinanceMonthCloseRoutes(untouchedDb));
    const elsewhere = "/api/companies/not-a-company/business-finance";
    await expectNoStoreRefusal(closes, "get", `${elsewhere}/month-closes/2026-10`, 404, "not_found");
    for (const action of ["close", "reopen"]) await expectNoStoreRefusal(closes, "post", `${elsewhere}/month-closes/2026-10/${action}`, 404, "not_found");
    // A malformed recurring key is a key the month does not expect; a malformed month is refused before the company.
    await expectNoStoreRefusal(closes, "post", `${base}/month-closes/2026-10/reminders/no-colon/dismiss`, 404, "not_found");
    const badMonth = await request(closes).get(`${base}/month-closes/november`);
    expect(badMonth.status, JSON.stringify(badMonth.body)).toBe(400);
    expect([badMonth.body.code, badMonth.headers["cache-control"]]).toEqual(["invalid_query", "no-store"]);

    const cash = alone(businessFinanceCashRoutes(untouchedDb));
    await expectNoStoreRefusal(cash, "get", `${elsewhere}/cash`, 404, "not_found");
    await expectNoStoreRefusal(cash, "put", `${elsewhere}/cash/balance`, 404, "not_found");
    await expectNoStoreRefusal(alone(businessFinanceLongTermRoutes(untouchedDb)), "get", `${elsewhere}/returns/long-term`, 404, "not_found");
  });

  it("the AppsFlyer attribution router", async () => {
    await expectNoStoreRefusal(
      alone(businessFinanceAttributionRoutes(untouchedDb)),
      "get",
      "/api/companies/not-a-company/business-finance/attribution",
      404,
      "not_found",
    );
  });

  // Fork (finance) AdMob (2026-12-01, §8.10.2): the Google sign-in router refuses before any read, `no-store` too.
  it("the Google sign-in router", async () => {
    const oauth = alone(businessFinanceOauthRoutes(untouchedDb, { authPublicBaseUrl: "https://paperclip.test" }));
    // No money field passes this router, so it installs no money normalizer (like the device router).
    await expectNoStoreRefusal(oauth, "get", "/api/companies/not-a-company/business-finance/sources/not-a-source/oauth/google", 404, "not_found", false);
    await expectNoStoreRefusal(oauth, "post", "/api/companies/not-a-company/business-finance/sources/not-a-source/oauth/google/start", 404, "not_found", false);
  });
});

// ---------------------------------------------------------------------------
// The real app (embedded Postgres)
// ---------------------------------------------------------------------------

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance app wiring tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

describeEmbeddedPostgres("the app wires the finance routers", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let db!: ReturnType<typeof createDb>;
  let app!: Awaited<ReturnType<typeof createApp>>;
  // Requests reach the app on 127.0.0.1, a hostname the private hostname guard allows.
  let server: Server | undefined;
  let root: string | null = null;
  const signedIn = new Map<string, { id: string; name: string; email: string }>();

  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const projectId = randomUUID();
  const adaptySourceId = randomUUID();
  const appleSourceId = randomUUID();
  let ownerId = "";
  let strangerId = "";
  let agentToken = "";
  let deviceKey!: { id: string; privateKey: KeyObject };

  const financeBase = `/api/companies/${companyId}/business-finance`;
  const devicePath = (route: string) => `${financeBase}/device/${route}`;

  /** The four §9.4 headers for one request, signed now with the device's private key. */
  function signed(key: { id: string; privateKey: KeyObject }, method: "GET" | "POST", target: string, body = "") {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(18).toString("base64url");
    const canonical = buildBusinessDeviceCanonicalString({
      method,
      pathWithQuery: target,
      timestamp,
      nonce,
      bodySha256Hex: createHash("sha256").update(body).digest("hex"),
    });
    return {
      "X-Paperclip-Source-Key": key.id,
      "X-Paperclip-Timestamp": timestamp,
      "X-Paperclip-Nonce": nonce,
      "X-Paperclip-Signature": sign("sha256", Buffer.from(canonical, "utf8"), { key: key.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"),
    };
  }

  /** A board session request; mutations carry a trusted browser origin. */
  function as(userId: string, test: request.Test) {
    return test.set("x-test-user", userId).set("Origin", "http://localhost:3100");
  }

  async function person(memberships: Array<[company: string, role: string]>) {
    const id = `user-${tag()}`;
    const at = new Date();
    const user = { id, name: `Kişi ${id}`, email: `${id}@example.com` };
    await db.insert(authUsers).values({ ...user, emailVerified: true, createdAt: at, updatedAt: at });
    for (const [company, membershipRole] of memberships) {
      await db.insert(companyMemberships).values({ companyId: company, principalId: id, principalType: "user", status: "active", membershipRole });
    }
    signedIn.set(id, user);
    return id;
  }

  beforeAll(async () => {
    // Test values only: the vault needs a master key, and no run may start.
    vi.stubEnv("PAPERCLIP_SECRETS_MASTER_KEY", "c".repeat(64));
    vi.stubEnv("PAPERCLIP_DATABASE_RESTORE_IN_PROGRESS", "true");
    root = await mkdtemp(path.join(process.env.PAPERCLIP_HOME ?? os.tmpdir(), "business-finance-app-wiring-"));
    database = await startEmbeddedPostgresTestDatabase("paperclip-finance-app-wiring-");
    db = createDb(database.connectionString);

    const prefix = (id: string) => `F${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: companyId, name: "Örnek şirket", issuePrefix: prefix(companyId) },
      { id: otherCompanyId, name: "Başka örnek şirket", issuePrefix: prefix(otherCompanyId) },
    ]);
    await db.insert(projects).values({ id: projectId, companyId, name: "Örnek uygulama A" });
    await db.insert(businessFinanceSettings).values({ companyId, enabledAt: new Date() });
    await db.insert(businessDataSources).values([
      { id: adaptySourceId, companyId, key: "adapty-ornek-uygulama-a", name: "Adapty · Örnek uygulama A", mode: "server_pull", service: "adapty", projectId },
      {
        id: appleSourceId, companyId, key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push",
        service: "apple_ads", projectId, connectionStatus: "connected", connectedAt: new Date(),
      },
    ]);
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pem = String(publicKey.export({ type: "spki", format: "pem" }));
    const fingerprint = createHash("sha256").update(createPublicKey(pem).export({ type: "spki", format: "der" })).digest("hex");
    const [key] = await db.insert(businessSourceKeys).values({
      companyId, sourceId: appleSourceId, publicKeySpki: pem, fingerprint, state: "active", activatedAt: new Date(),
    }).returning({ id: businessSourceKeys.id });
    deviceKey = { id: key!.id, privateKey };

    ownerId = await person([[companyId, "owner"]]);
    strangerId = await person([[otherCompanyId, "owner"]]);
    const [agent] = await db.insert(agents).values({
      companyId, name: `Örnek ajan ${tag()}`, adapterType: "claude_local", status: "active", runtimeConfig: { heartbeat: { enabled: false } },
    }).returning();
    agentToken = `pcp_test_${randomUUID().replaceAll("-", "")}`;
    await db.insert(agentApiKeys).values({
      agentId: agent!.id, companyId, name: "test", keyHash: createHash("sha256").update(agentToken).digest("hex"), responsibleUserId: ownerId,
    });

    app = await createApp(db, {
      uiMode: "none",
      serverPort: 0,
      storageService: createStorageService(createLocalDiskStorageProvider(path.join(root, "storage"))),
      deploymentMode: "authenticated",
      deploymentExposure: "private",
      allowedHostnames: ["127.0.0.1"],
      bindHost: "127.0.0.1",
      authReady: true,
      companyDeletionEnabled: false,
      instanceId: `business-finance-app-wiring-${tag()}`,
      localPluginDir: path.join(root, "plugins"),
      managedPluginAutoInstall: [],
      decisionServiceOptions: { wakeOriginAgent: async () => undefined },
      resolveSession: async (req) => {
        const user = signedIn.get(req.header("x-test-user") ?? "");
        return user ? { session: { id: `session-${user.id}`, userId: user.id }, user } : null;
      },
    });
    await app.locals.bundledPluginsStartup;
    server = createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  }, 120_000);

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    await app?.locals.paperclipShutdown?.();
    await database?.cleanup();
    if (root) await rm(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    probes.errorHandler.length = 0;
    probes.deviceAuth.length = 0;
    probes.statusFault = null;
    probes.moneyEdge.length = 0;
  });

  it("serves a signed device request with no Authorization header, before any actor is resolved", async () => {
    const res = await request(server!).get(devicePath("status")).set(signed(deviceKey, "GET", devicePath("status")));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toMatchObject({ sourceId: appleSourceId, keyState: "active", connectionStatus: "connected", schedule: { utcTime: "05:00" } });
    // The device router ran on a request that actorMiddleware had not seen yet.
    expect(probes.deviceAuth).toEqual([{ url: devicePath("status"), hasActor: false }]);
    // The key's last use is recorded; nothing else is readable with it.
    const [key] = await db.select({ lastUsedAt: businessSourceKeys.lastUsedAt }).from(businessSourceKeys);
    expect(key!.lastUsedAt).not.toBeNull();
  });

  it("verifies the signature over the exact body bytes the app's JSON parser kept", async () => {
    const body = JSON.stringify({
      kit: { name: "growth-pull", version: "1.1.0" },
      scope: { accountCount: 1, roles: ["API Account Read Only"], readOk: true, campaignsSeen: 2 },
      credentialExpiresAt: null,
    });
    // Signed over the bytes sent: the signature verifies, the parsed body reaches the handler, and the key (made
    // without a setup here) has no setup to check.
    const verified = await request(server!).post(devicePath("check")).set(signed(deviceKey, "POST", devicePath("check"), body))
      .set("Content-Type", "application/json").send(body);
    expect(verified.status, JSON.stringify(verified.body)).toBe(409);
    expect(verified.body.code).toBe("device_setup_closed");
    expect(verified.headers["cache-control"]).toBe("no-store");
    // Signed over other bytes: refused at the signature.
    const tampered = await request(server!).post(devicePath("check")).set(signed(deviceKey, "POST", devicePath("check"), `${body} `))
      .set("Content-Type", "application/json").send(body);
    expect(tampered.status).toBe(401);
    expect(tampered.body.code).toBe("device_signature_invalid");
    expect(probes.deviceAuth.map((entry) => entry.hasActor)).toEqual([false, false]);
  });

  it("refuses an Authorization header or a cookie sent with the device headers (403 device_sole_credential)", async () => {
    // Alone, this unknown bearer is refused by actorMiddleware with 401 …
    const unknownBearer = `Bearer pcp_test_${randomUUID().replaceAll("-", "")}`;
    const board = await request(server!).get(`${financeBase}/access`).set("Authorization", unknownBearer);
    expect(board.status).toBe(401);
    // … so a 403 device_sole_credential for the same bearer proves the device router answered first.
    for (const extra of [
      { Authorization: unknownBearer },
      { Authorization: `Bearer ${agentToken}` },
      { Cookie: "paperclip_session=not-a-session" },
    ]) {
      const res = await request(server!).get(devicePath("status")).set(signed(deviceKey, "GET", devicePath("status"))).set(extra);
      expect(res.status, `${Object.keys(extra)[0]}: ${JSON.stringify(res.body)}`).toBe(403);
      expect(res.body).toMatchObject({ code: "device_sole_credential", details: { code: "device_sole_credential" } });
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    expect(probes.deviceAuth.map((entry) => entry.hasActor)).toEqual([false, false, false]);
    expect(probes.errorHandler.filter((entry) => entry.url === devicePath("status"))).toEqual([
      { url: devicePath("status"), status: 403, hasActor: false },
      { url: devicePath("status"), status: 403, hasActor: false },
      { url: devicePath("status"), status: 403, hasActor: false },
    ]);
  });

  it("sends a device router error through the global errorHandler without req.actor", async () => {
    // A coded refusal: a well-formed request with a key id nobody registered.
    const unknownKey = { id: randomUUID(), privateKey: deviceKey.privateKey };
    const unknown = await request(server!).post(devicePath("check")).set(signed(unknownKey, "POST", devicePath("check"), "{}"))
      .set("Content-Type", "application/json").send("{}");
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual({ error: "Unknown device key", code: "device_key_unknown", details: { code: "device_key_unknown" } });
    expect(unknown.headers["cache-control"]).toBe("no-store");

    // An unexpected failure inside the router: the generic 500, still private.
    probes.statusFault = new Error("controlled fault in the device router");
    const failed = await request(server!).get(devicePath("status")).set(signed(deviceKey, "GET", devicePath("status")));
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({ error: "Internal server error" });
    expect(failed.headers["cache-control"]).toBe("no-store");

    expect(probes.errorHandler).toEqual([
      { url: devicePath("check"), status: 401, hasActor: false },
      { url: devicePath("status"), status: null, hasActor: false },
    ]);
  });

  it("answers the key-entry and device-setup routes under /api for an owner and refuses others", async () => {
    const adapty = `${financeBase}/sources/${adaptySourceId}`;
    const apple = `${financeBase}/sources/${appleSourceId}`;

    const options = await as(ownerId, request(server!).get(`${adapty}/secret-options`));
    expect(options.status, JSON.stringify(options.body)).toBe(200);
    expect(options.body).toEqual({ options: expect.any(Array) });
    expect(options.headers["cache-control"]).toBe("no-store");
    const setup = await as(ownerId, request(server!).get(`${apple}/setup`));
    expect(setup.status, JSON.stringify(setup.body)).toBe(200);
    expect(setup.body).toMatchObject({ source: { id: appleSourceId, mode: "device_push" }, setup: null });
    const candidates = await as(ownerId, request(server!).get(`${apple}/device-candidates`));
    expect(candidates.status, JSON.stringify(candidates.body)).toBe(200);
    expect(candidates.body).toEqual({ candidates: expect.any(Array) });
    // Mutations pass the board mutation guard and reach their routers' own checks.
    const pull = await as(ownerId, request(server!).post(`${adapty}/pull-now`)).send({});
    expect(pull.status, JSON.stringify(pull.body)).toBe(409);
    expect(pull.body.code).toBe("source_not_connected");
    const cancel = await as(ownerId, request(server!).post(`${financeBase}/device-setups/${randomUUID()}/cancel`)).send({});
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(404);
    expect(cancel.body.code).toBe("not_found");

    // A signed-in person of another company: company access refuses before any finance read.
    for (const url of [`${adapty}/secret-options`, `${apple}/setup`, `${apple}/device-candidates`]) {
      const refused = await as(strangerId, request(server!).get(url));
      expect(refused.status, url).toBe(403);
      expect(refused.headers["cache-control"], url).toBe("no-store");
      expect(JSON.stringify(refused.body), url).not.toMatch(/options|candidates|"source"/);
    }
    const strangerPull = await as(strangerId, request(server!).post(`${adapty}/pull-now`)).send({});
    expect(strangerPull.status).toBe(403);

    // An agent of the company: owner routes refuse it; the setup report answers only the setup's bound run.
    const agentRead = await request(server!).get(`${adapty}/secret-options`).set("Authorization", `Bearer ${agentToken}`);
    expect(agentRead.status).toBe(403);
    expect(agentRead.body.code).toBe("business_finance_agent_forbidden");
    const report = await request(server!).post(`${financeBase}/device-setups/${randomUUID()}/report`)
      .set("Authorization", `Bearer ${agentToken}`).send({ kind: "failure", kit: { name: "growth-pull", version: "1.1.0", sha256: "e".repeat(64) }, code: "other" });
    expect(report.status, JSON.stringify(report.body)).toBe(403);
    expect(report.body.code).toBe("setup_agent_required");
    expect(report.headers["cache-control"]).toBe("no-store");
  });

  /** An agent of the company with its own key; `reader` lists it in the settings' authorized agents. */
  async function companyAgent(reader: boolean) {
    const [agent] = await db.insert(agents).values({
      companyId, name: `Örnek ajan ${tag()}`, adapterType: "claude_local", status: "active", runtimeConfig: { heartbeat: { enabled: false } },
    }).returning();
    const token = `pcp_test_${randomUUID().replaceAll("-", "")}`;
    await db.insert(agentApiKeys).values({
      agentId: agent!.id, companyId, name: "test", keyHash: createHash("sha256").update(token).digest("hex"), responsibleUserId: ownerId,
    });
    if (reader) {
      const [settings] = await db.select({ ids: businessFinanceSettings.agentReaderIds }).from(businessFinanceSettings)
        .where(eq(businessFinanceSettings.companyId, companyId));
      await db.update(businessFinanceSettings).set({ agentReaderIds: [...(settings?.ids ?? []), agent!.id] })
        .where(eq(businessFinanceSettings.companyId, companyId));
    }
    return { id: agent!.id, token };
  }

  let marketingDeciderId: string | null = null;
  /** The decider of the room that decides marketing (app_company preset: "pazarlama" decides `marketing`), made once. */
  async function marketingDecider() {
    if (!marketingDeciderId) {
      const id = await person([[companyId, "operator"]]);
      await departmentService(db).applyPreset(companyId, {
        preset: "app_company",
        people: [{ roomKey: "pazarlama", userId: id, role: "decider" }],
        leads: [],
      });
      marketingDeciderId = id;
    }
    return marketingDeciderId;
  }

  type Call = readonly [method: "get" | "post" | "put" | "patch" | "delete", url: string, status: number, code: string | null];

  /** Each call answers its refusal, `no-store`, and no finance figures or rows. */
  async function expectRefusals(label: string, send: (test: request.Test) => request.Test, calls: readonly Call[]) {
    for (const [method, url, status, code] of calls) {
      const call = send(request(server!)[method](url));
      const res = await (method === "get" || method === "delete" ? call : call.send({}));
      const what = `${label} ${method} ${url}: ${JSON.stringify(res.body)}`;
      expect(res.status, what).toBe(status);
      if (code) expect(res.body.code, what).toBe(code);
      expect(res.headers["cache-control"], what).toBe("no-store");
      // Phase 2 adds the returns rows, the campaign list and the campaign money parts.
      expect(JSON.stringify(res.body), what).not.toMatch(/"(?:areas|entries|totals|rates|pnl|companies|rows|campaigns|cost|revenue|funnel)"/);
    }
  }

  it("answers the phase 1b routers under /api for an owner and refuses others as §5.2 says", async () => {
    // Owner: every router answers with its own body, mutations included (the board mutation guard passes them).
    const created = await as(ownerId, request(server!).post(`${financeBase}/areas`)).send({ name: "Örnek kreatif", channel: "creative", projectId: null });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ name: "Örnek kreatif", channel: "creative", projectId: null, status: "draft", currentPlan: null });
    expect(created.headers["cache-control"]).toBe("no-store");
    const areaId = created.body.id as string;
    const listed = await as(ownerId, request(server!).get(`${financeBase}/areas`));
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    expect(listed.body.areas.map((area: { id: string }) => area.id)).toContain(areaId);

    const budgets = await as(ownerId, request(server!).get(`${financeBase}/budgets`));
    expect(budgets.status, JSON.stringify(budgets.body)).toBe(200);
    expect(budgets.body.areas.map((area: { areaId: string }) => area.areaId)).toContain(areaId);
    const month = budgets.body.month as string;
    expect(month).toMatch(/^\d{4}-\d{2}$/);
    const draft = await as(ownerId, request(server!).put(`${financeBase}/budget-drafts`)).send({ areaId, month, amountCents: "50000" });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(draft.body).toMatchObject({ areaId, month, status: "draft", draftedByUserId: ownerId, draftedByAgentId: null });

    const entries = await as(ownerId, request(server!).get(`${financeBase}/entries?month=${month}`));
    expect(entries.status, JSON.stringify(entries.body)).toBe(200);
    expect(entries.body).toMatchObject({ month, entries: [], nextCursor: null, totals: { count: 0 } });
    const csv = await as(ownerId, request(server!).get(`${financeBase}/entries?month=${month}&format=csv`));
    expect(csv.status, csv.text).toBe(200);
    expect(csv.headers["content-type"]).toMatch(/^text\/csv/);
    expect(csv.headers["content-disposition"]).toBe(`attachment; filename="finans-kayitlar-${month}.csv"`);
    expect(csv.headers["cache-control"]).toBe("no-store");
    const rates = await as(ownerId, request(server!).get(`${financeBase}/fx-rates`));
    expect(rates.status, JSON.stringify(rates.body)).toBe(200);
    expect(rates.body).toEqual({ rates: [] });

    // Phase-2 integration: the campaign budget's direct approval is mounted in the budget router and reaches its
    // service (no campaign item has this id), with no-store.
    const campaignBudget = await as(ownerId, request(server!).put(`${financeBase}/budgets/campaigns/${randomUUID()}`)).send({ amountCents: "50000" });
    expect(campaignBudget.status, JSON.stringify(campaignBudget.body)).toBe(404);
    expect(campaignBudget.body.code).toBe("not_found");
    expect(campaignBudget.headers["cache-control"]).toBe("no-store");

    // The card router reaches its service: a draft area without a plan has no overrun, and no card has this id.
    const overrun = await as(ownerId, request(server!).post(`${financeBase}/budget-overruns`)).send({ areaId, month });
    expect(overrun.status, JSON.stringify(overrun.body)).toBe(409);
    expect(overrun.body.code).toBe("no_overrun");
    const block = await as(ownerId, request(server!).get(`${financeBase}/decision-links/${randomUUID()}`));
    expect(block.status, JSON.stringify(block.body)).toBe(404);
    expect(block.body.code).toBe("not_found");
    expect(block.headers["cache-control"]).toBe("no-store");

    const summary = await as(ownerId, request(server!).get(`${financeBase}/summary?month=${month}`));
    expect(summary.status, JSON.stringify(summary.body)).toBe(200);
    expect(summary.body).toMatchObject({ month, pnl: expect.any(Object), attention: expect.any(Array), freshness: expect.any(Array) });
    expect(summary.headers["cache-control"]).toBe("no-store");

    const unused = await as(ownerId, request(server!).post(`${financeBase}/areas`)).send({ name: "Örnek içerik", channel: "content", projectId: null });
    expect(unused.status, JSON.stringify(unused.body)).toBe(201);
    const removed = await as(ownerId, request(server!).delete(`${financeBase}/areas/${unused.body.id}`));
    expect(removed.status, JSON.stringify(removed.body)).toBe(204);
    expect(removed.headers["cache-control"]).toBe("no-store");

    // A signed-in person of another company: company access refuses every router before any finance read.
    await expectRefusals("non-member", (test) => as(strangerId, test), [
      ["get", `${financeBase}/areas`, 403, null],
      ["post", `${financeBase}/areas`, 403, null],
      ["get", `${financeBase}/entries`, 403, null],
      ["get", `${financeBase}/fx-rates`, 403, null],
      ["get", `${financeBase}/budgets`, 403, null],
      ["put", `${financeBase}/budget-drafts`, 403, null],
      ["post", `${financeBase}/budget-requests`, 403, null],
      ["get", `${financeBase}/decision-links/${randomUUID()}`, 403, null],
      ["get", `${financeBase}/summary`, 403, null],
    ]);

    // A member who is neither an owner nor a marketing decider.
    const operatorId = await person([[companyId, "operator"]]);
    await expectRefusals("member", (test) => as(operatorId, test), [
      ["get", `${financeBase}/areas`, 403, "business_finance_forbidden"],
      ["post", `${financeBase}/areas`, 403, "business_finance_owner_required"],
      ["get", `${financeBase}/entries`, 403, "business_finance_owner_required"],
      ["get", `${financeBase}/budgets`, 403, "business_finance_forbidden"],
      ["put", `${financeBase}/budget-drafts`, 403, "business_finance_forbidden"],
      ["put", `${financeBase}/budgets/campaigns/${randomUUID()}`, 403, "business_finance_owner_required"],
      ["post", `${financeBase}/budget-requests`, 403, "business_finance_forbidden"],
      ["post", `${financeBase}/budget-overruns`, 403, "business_finance_owner_required"],
      ["get", `${financeBase}/decision-links/${randomUUID()}`, 404, "not_found"],
      ["get", `${financeBase}/summary`, 403, "business_finance_owner_required"],
    ]);

    // An agent of the company that is not authorized: owner routes and budget routes refuse it, the money block hides.
    const bearer = (token: string) => (test: request.Test) => test.set("Authorization", `Bearer ${token}`);
    await expectRefusals("agent", bearer(agentToken), [
      ["get", `${financeBase}/areas`, 403, "business_finance_forbidden"],
      ["post", `${financeBase}/areas/apply-template`, 403, "business_finance_agent_forbidden"],
      ["get", `${financeBase}/entries`, 403, "business_finance_agent_forbidden"],
      ["put", `${financeBase}/fx-rates`, 403, "business_finance_agent_forbidden"],
      ["get", `${financeBase}/budgets`, 403, "business_finance_forbidden"],
      ["put", `${financeBase}/budgets/areas/${areaId}/months/${month}`, 403, "business_finance_agent_forbidden"],
      ["put", `${financeBase}/budget-drafts`, 403, "business_finance_forbidden"],
      ["post", `${financeBase}/budgets/copy-month`, 403, "business_finance_forbidden"],
      ["post", `${financeBase}/budget-requests`, 403, "business_finance_agent_forbidden"],
      ["post", `${financeBase}/budget-overruns`, 403, "business_finance_forbidden"],
      ["post", `${financeBase}/connection-requests`, 401, "agent_run_required"],
      ["get", `${financeBase}/decision-links/${randomUUID()}`, 404, "not_found"],
      ["get", `${financeBase}/summary`, 403, "business_finance_agent_forbidden"],
      ["get", "/api/me/business-finance/summary", 403, "business_finance_agent_forbidden"],
    ]);

    // An authorized agent reads areas and budgets and saves drafts through the same mounts; the P&L, the ledger and
    // budget cards stay closed, and an overrun card needs a run.
    const reader = await companyAgent(true);
    const readerAreas = await request(server!).get(`${financeBase}/areas`).set("Authorization", `Bearer ${reader.token}`);
    expect(readerAreas.status, JSON.stringify(readerAreas.body)).toBe(200);
    expect(readerAreas.body.areas.map((area: { id: string }) => area.id)).toContain(areaId);
    const readerBudgets = await request(server!).get(`${financeBase}/budgets`).set("Authorization", `Bearer ${reader.token}`);
    expect(readerBudgets.status, JSON.stringify(readerBudgets.body)).toBe(200);
    const readerDraft = await request(server!).put(`${financeBase}/budget-drafts`).set("Authorization", `Bearer ${reader.token}`)
      .send({ areaId, month, amountCents: "60000", reason: "Kreatif üretim sürsün" });
    expect(readerDraft.status, JSON.stringify(readerDraft.body)).toBe(200);
    expect(readerDraft.body).toMatchObject({ areaId, month, status: "draft", draftedByAgentId: reader.id });
    await expectRefusals("authorized agent", bearer(reader.token), [
      ["get", `${financeBase}/entries`, 403, "business_finance_agent_forbidden"],
      ["get", `${financeBase}/summary`, 403, "business_finance_agent_forbidden"],
      ["post", `${financeBase}/budget-requests`, 403, "business_finance_agent_forbidden"],
      ["put", `${financeBase}/budgets/campaigns/${randomUUID()}`, 403, "business_finance_agent_forbidden"],
      ["post", `${financeBase}/budget-overruns`, 401, "agent_run_required"],
    ]);
  });

  it("lists only the companies the caller owns in the all-companies summary", async () => {
    const me = "/api/me/business-finance/summary";
    // An owner here and an admin in the other company: since 2026-12-03 an admin reads Finance as an owner, so both
    // companies are listed (the other one with Finance off); a plain member's company never is.
    const mixedId = await person([[companyId, "owner"], [otherCompanyId, "admin"]]);
    const own = await as(mixedId, request(server!).get(me));
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.headers["cache-control"]).toBe("no-store");
    expect(own.body.companies.map((row: { companyId: string }) => row.companyId).sort()).toEqual([companyId, otherCompanyId].sort());
    expect(own.body.companies.find((row: { companyId: string }) => row.companyId === companyId)).toMatchObject({ name: "Örnek şirket", enabled: true });
    expect(own.body.totals).toMatchObject({ companyCount: 2, enabledCount: 1 });
    const operatorId = await person([[companyId, "owner"], [otherCompanyId, "operator"]]);
    const memberOwn = await as(operatorId, request(server!).get(me));
    expect(memberOwn.body.companies.map((row: { companyId: string }) => row.companyId)).toEqual([companyId]);
    // The other company's owner sees only that company, which has Finance off: its name and the switch only.
    const stranger = await as(strangerId, request(server!).get(me));
    expect(stranger.status, JSON.stringify(stranger.body)).toBe(200);
    expect(stranger.body.companies).toHaveLength(1);
    expect(stranger.body.companies[0]).toMatchObject({ companyId: otherCompanyId, name: "Başka örnek şirket", enabled: false });
    for (const figures of ["pnl", "marketing", "sixMonths", "waitingMoneyDecisions", "dataHealth"]) {
      expect(stranger.body.companies[0], figures).not.toHaveProperty(figures);
    }
    expect(stranger.body.companies[0].comparison ?? null).toBeNull();
    // A member who owns no company gets an empty list; a caller without credentials is refused.
    const memberId = await person([[companyId, "viewer"]]);
    const member = await as(memberId, request(server!).get(me));
    expect(member.status, JSON.stringify(member.body)).toBe(200);
    expect(member.body).toMatchObject({ companies: [], totals: { companyCount: 0, enabledCount: 0 } });
    const anonymous = await request(server!).get(me);
    expect(anonymous.status).toBe(401);
  });

  it("answers the phase 2 routers under /api for owners and marketing deciders and refuses others as §5.2 says", async () => {
    // The room that decides marketing, with one decider.
    const deciderId = await marketingDecider();
    const [campaign] = await db.insert(businessCampaigns).values({
      companyId, sourceId: appleSourceId, externalId: "1500000001", name: "Örnek kampanya", channel: "apple_ads", projectId,
      firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-02",
    }).returning({ id: businessCampaigns.id });
    const [item] = await db.insert(roadmapItems).values({ companyId, kind: "campaign", title: "Örnek kampanya günü", status: "live" })
      .returning({ id: roadmapItems.id });
    const campaignId = campaign!.id;
    const itemId = item!.id;
    const returns = `${financeBase}/returns`;
    const detail = `${financeBase}/returns/campaigns/${campaignId}`;
    const unmapped = `${financeBase}/campaigns?unmapped=true`;
    const mapping = `${financeBase}/campaigns/${campaignId}`;
    const stops = `${financeBase}/campaign-stops`;
    const money = `${financeBase}/roadmap-items/${itemId}/money`;
    const moneySettings = `${financeBase}/roadmap-items/${itemId}/money-settings`;

    // Owners and marketing deciders: each router answers with its own body; writes pass the board mutation guard.
    for (const [who, id] of [["owner", ownerId], ["marketing decider", deciderId]] as const) {
      const view = await as(id, request(server!).get(returns));
      expect(view.status, `${who}: ${JSON.stringify(view.body)}`).toBe(200);
      expect(view.body).toMatchObject({ month: expect.stringMatching(/^\d{4}-\d{2}$/), rows: expect.any(Array), summary: expect.any(Object) });
      const one = await as(id, request(server!).get(detail));
      expect(one.status, `${who}: ${JSON.stringify(one.body)}`).toBe(200);
      expect(one.body).toMatchObject({ row: { id: campaignId, kind: "ad_campaign" }, funnel: expect.any(Array) });
      const listed = await as(id, request(server!).get(unmapped));
      expect(listed.status, `${who}: ${JSON.stringify(listed.body)}`).toBe(200);
      expect(listed.body.campaigns.map((row: { id: string }) => row.id)).toEqual([campaignId]);
      const marked = await as(id, request(server!).patch(mapping)).send({ brandSearch: who === "owner" });
      expect(marked.status, `${who}: ${JSON.stringify(marked.body)}`).toBe(200);
      expect(marked.body).toMatchObject({ id: campaignId, brandSearch: who === "owner" });
      // The stop card route reaches its service: a campaign without data is `early`, so no card opens.
      const stop = await as(id, request(server!).post(stops)).send({ campaignId });
      expect(stop.status, `${who}: ${JSON.stringify(stop.body)}`).toBe(409);
      expect(stop.body).toMatchObject({ code: "not_losing", details: { verdict: "early" } });
      const tab = await as(id, request(server!).get(money));
      expect(tab.status, `${who}: ${JSON.stringify(tab.body)}`).toBe(200);
      expect(tab.body).toMatchObject({ roadmapItemId: itemId, screens: [], screenSources: expect.any(Array) });
      const saved = await as(id, request(server!).put(moneySettings)).send({});
      expect(saved.status, `${who}: ${JSON.stringify(saved.body)}`).toBe(200);
      expect(saved.body).toMatchObject({ roadmapItemId: itemId });
      for (const res of [view, one, listed, marked, stop, tab, saved]) expect(res.headers["cache-control"], who).toBe("no-store");
    }
    // Decision 1 of phase 2: every phase 2 response, refusals included, went through the money normalizer.
    for (const url of [returns, detail, unmapped, mapping, stops, money, moneySettings]) expect(probes.moneyEdge, url).toContain(url);
    // The attribution key stays with the owners.
    const key = await as(deciderId, request(server!).patch(mapping)).send({ attributionKey: "1500000009" });
    expect(key.status, JSON.stringify(key.body)).toBe(403);
    expect(key.body.code).toBe("business_finance_owner_required");

    // A signed-in person of another company: company access refuses every router before any finance read.
    const all = (status: number, codes: readonly [string | null, string | null, string | null]) => [
      ["get", returns, status, codes[0]],
      ["get", detail, status, codes[0]],
      ["get", unmapped, status, codes[1]],
      ["patch", mapping, status, codes[1]],
      ["post", stops, status, codes[2]],
      ["get", money, status, codes[0]],
      ["put", moneySettings, status, codes[1]],
    ] as const;
    await expectRefusals("non-member", (test) => as(strangerId, test), all(403, [null, null, null]));
    // A member who is neither an owner nor a marketing decider.
    const memberId = await person([[companyId, "operator"]]);
    const forbidden = "business_finance_forbidden";
    await expectRefusals("member", (test) => as(memberId, test), all(403, [forbidden, forbidden, forbidden]));
    // An agent that is not authorized: the readers and the stop card refuse it as role `none`, the writers as an agent.
    const bearer = (token: string) => (test: request.Test) => test.set("Authorization", `Bearer ${token}`);
    await expectRefusals("agent", bearer(agentToken), all(403, [forbidden, "business_finance_agent_forbidden", forbidden]));

    // An authorized agent reads the returns and the campaign money (without `screenSources`, which only people get); it
    // never maps a campaign or sets the money settings, and a stop card needs a run.
    const reader = await companyAgent(true);
    for (const url of [returns, detail, money]) {
      const res = await request(server!).get(url).set("Authorization", `Bearer ${reader.token}`);
      expect(res.status, `${url}: ${JSON.stringify(res.body)}`).toBe(200);
      expect(res.headers["cache-control"], url).toBe("no-store");
      if (url === money) expect(res.body).not.toHaveProperty("screenSources");
    }
    await expectRefusals("authorized agent", bearer(reader.token), [
      ["get", unmapped, 403, "business_finance_agent_forbidden"],
      ["patch", mapping, 403, "business_finance_agent_forbidden"],
      ["post", stops, 401, "agent_run_required"],
      ["put", moneySettings, 403, "business_finance_agent_forbidden"],
    ]);
  });

  it("answers the phase 3 routers under /api: the month close and the cash view for owners only, beyond 60 days for readers", async () => {
    const deciderId = await marketingDecider();
    const longTerm = `${financeBase}/returns/long-term`;
    const closes = `${financeBase}/month-closes`;
    const cash = `${financeBase}/cash`;
    const view = await as(ownerId, request(server!).get(longTerm));
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    expect(view.body).toMatchObject({ month: expect.stringMatching(/^\d{4}-\d{2}$/), rows: [], rules: { minHistoryDays: 180 } });
    const current = view.body.month as string;
    const previous = businessAddMonths(current, -1);
    const dismiss = `${closes}/${previous}/reminders/other_expense:ornek-hizmet/dismiss`;
    const month = await as(ownerId, request(server!).get(`${closes}/${previous}`));
    expect(month.status, JSON.stringify(month.body)).toBe(200);
    expect(month.body).toMatchObject({ month: previous, state: "open", checklist: expect.any(Object), diff: expect.any(Array) });
    // Writes pass the board mutation guard and reach the service: the current month has not ended, a month that is not
    // closed reopens as it is, and the month expects no such invoice.
    const early = await as(ownerId, request(server!).post(`${closes}/${current}/close`)).send({});
    expect([early.status, early.body.code], JSON.stringify(early.body)).toEqual([422, "month_not_past"]);
    const reopened = await as(ownerId, request(server!).post(`${closes}/${previous}/reopen`)).send({ reason: "Örnek neden" });
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(200);
    expect(reopened.body).toMatchObject({ month: previous, state: "open" });
    const unknown = await as(ownerId, request(server!).post(dismiss)).send({});
    expect([unknown.status, unknown.body.code], JSON.stringify(unknown.body)).toEqual([404, "not_found"]);
    const missing = await as(ownerId, request(server!).get(cash));
    expect([missing.status, missing.body.code], JSON.stringify(missing.body)).toEqual([409, "cash_balance_missing"]);
    // Two days before today in UTC lies inside the allowed days (400 back to today) in every finance time zone.
    const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const typed = await as(ownerId, request(server!).put(`${cash}/balance`)).send({ amountCents: "1840000", day });
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    expect(typed.body).toMatchObject({ cashBalanceCents: "1840000.0000000", cashBalanceDay: day });
    const views: request.Response[] = [];
    for (const scenario of ["approved", "proposal"]) {
      const res = await as(ownerId, request(server!).get(`${cash}?scenario=${scenario}`));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ month: current, scenario, openingBalance: expect.any(Object), weeks: expect.any(Array), lowPoint: expect.any(Object) });
      views.push(res);
    }
    // Marketing deciders and authorized agents read beyond 60 days through the same mount.
    const reader = await companyAgent(true);
    const decided = await as(deciderId, request(server!).get(longTerm));
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    const read = await request(server!).get(longTerm).set("Authorization", `Bearer ${reader.token}`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    for (const res of [view, month, early, reopened, unknown, missing, typed, ...views, decided, read]) expect(res.headers["cache-control"]).toBe("no-store");
    for (const url of [longTerm, `${closes}/${previous}`, `${closes}/${current}/close`, dismiss, cash, `${cash}/balance`]) expect(probes.moneyEdge, url).toContain(url);

    const ownerOnly = (status: number, code: string | null) => [
      ["get", `${closes}/${previous}`, status, code],
      ["post", `${closes}/${previous}/close`, status, code],
      ["post", `${closes}/${previous}/reopen`, status, code],
      ["post", dismiss, status, code],
      ["get", cash, status, code],
      ["put", `${cash}/balance`, status, code],
    ] as const;
    const bearer = (token: string) => (test: request.Test) => test.set("Authorization", `Bearer ${token}`);
    await expectRefusals("non-member", (test) => as(strangerId, test), [...ownerOnly(403, null), ["get", longTerm, 403, null]]);
    const memberId = await person([[companyId, "operator"]]);
    await expectRefusals("member", (test) => as(memberId, test), [
      ...ownerOnly(403, "business_finance_owner_required"),
      ["get", longTerm, 403, "business_finance_forbidden"],
    ]);
    await expectRefusals("marketing decider", (test) => as(deciderId, test), ownerOnly(403, "business_finance_owner_required"));
    await expectRefusals("agent", bearer(agentToken), [...ownerOnly(403, "business_finance_agent_forbidden"), ["get", longTerm, 403, "business_finance_forbidden"]]);
    await expectRefusals("authorized agent", bearer(reader.token), ownerOnly(403, "business_finance_agent_forbidden"));
  });

  // Fork (finance) AdMob (2026-12-01, §8.10.2): owner-only, no agent path; the callback comes back through the actor middleware.
  it("wires the Google sign-in for owners only, and Google's callback through the app's actor middleware", async () => {
    const google = `${financeBase}/sources/${randomUUID()}/oauth/google`;
    const bearer = (token: string) => (test: request.Test) => test.set("Authorization", `Bearer ${token}`);
    await expectRefusals("owner, unknown source", (test) => as(ownerId, test), [["get", google, 404, "not_found"]]);
    const memberId = await person([[companyId, "operator"]]);
    await expectRefusals("member", (test) => as(memberId, test), [
      ["get", google, 403, "business_finance_owner_required"],
      ["post", `${google}/start`, 403, "business_finance_owner_required"],
    ]);
    await expectRefusals("agent", bearer(agentToken), [
      ["get", google, 403, "business_finance_agent_forbidden"],
      ["post", `${google}/start`, 403, "business_finance_agent_forbidden"],
    ]);
    const back = await as(ownerId, request(server!).get("/api/business-finance/oauth/google/callback?state=unknown&code=c"));
    expect([back.status, back.headers.location, back.headers["cache-control"]]).toEqual([303, "/finance/sources?google=state_invalid", "no-store"]);
  });

  it("answers the AppsFlyer attribution read under /api for owners, marketing deciders and authorized agents", async () => {
    const attribution = `${financeBase}/attribution`;
    const view = await as(ownerId, request(server!).get(attribution));
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    expect(view.body).toMatchObject({ month: expect.stringMatching(/^\d{4}-\d{2}$/), dayBoundary: "UTC", sources: [], products: [] });
    const deciderId = await marketingDecider();
    const decided = await as(deciderId, request(server!).get(attribution));
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    const reader = await companyAgent(true);
    const read = await request(server!).get(attribution).set("Authorization", `Bearer ${reader.token}`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    const unknown = await as(ownerId, request(server!).get(`${attribution}?projectId=${randomUUID()}`));
    expect([unknown.status, unknown.body.code], JSON.stringify(unknown.body)).toEqual([400, "invalid_query"]);
    for (const res of [view, decided, read, unknown]) expect(res.headers["cache-control"]).toBe("no-store");
    expect(probes.moneyEdge).toContain(attribution);
    const bearer = (token: string) => (test: request.Test) => test.set("Authorization", `Bearer ${token}`);
    await expectRefusals("non-member", (test) => as(strangerId, test), [["get", attribution, 403, null]]);
    const memberId = await person([[companyId, "operator"]]);
    await expectRefusals("member", (test) => as(memberId, test), [["get", attribution, 403, "business_finance_forbidden"]]);
    await expectRefusals("agent", bearer(agentToken), [["get", attribution, 403, "business_finance_forbidden"]]);
  });
});
