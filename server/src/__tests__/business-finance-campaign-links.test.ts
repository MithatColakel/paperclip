import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  businessAreas,
  businessCampaigns,
  businessCohortReturns,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMeasures,
  businessSourceKeys,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import type { BusinessIngestWriter, NormalizedBusinessBatch } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { cohortRowCampaignKey, measureRowCampaignKey } from "../services/business-finance/campaign-links.js";
import { loadBusinessCampaignNumbers } from "../services/business-finance/campaign-numbers.js";
import { listBusinessCampaigns, updateBusinessCampaign } from "../services/business-finance/campaigns.js";
import { ingestBusinessBatch } from "../services/business-finance/ingest.js";
import type { BusinessIngestReplaces } from "../services/business-finance/ingest-plan.js";
import { attachUnassignedAdSpend } from "../services/business-finance/ledger-default-area.js";
import { BUSINESS_RETURNS_COHORT_REPLACES, BUSINESS_RETURNS_FUNNEL_REPLACES } from "../services/business-finance/pull-returns.js";
import { lockBusinessSourceForIngest } from "../services/business-finance/source-lock.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Fork (finance) phase-2 integration, decision 3 (2026-11-29), and the archived-area follow-up. An Adapty row names its ad
 * campaign by Adapty's attribution value; it belongs to the one campaign that holds that value now. Rows written before
 * their campaign existed join it in the transaction that creates it; a campaign's mapping or attribution-key change moves
 * the rows of its old and new value in that transaction, so after a key change the old value's rows leave the campaign
 * and no install day counts twice; a value two campaigns share links none. A campaign mapped to an archived area sends
 * its new spend to the default area. Synthetic companies, campaign ids and amounts only; nothing calls Adapty or Apple.
 */

const NOW = new Date("2026-11-28T09:00:00.000Z"); // 12:00 in Istanbul: the last complete day is 27 November
const LEASE = "5d0c2b9e-4f3a-4c1e-8b7d-3a2f1e0d9c8b";
const E = "1500000101";
const K = "1599990001";
const support = await getEmbeddedPostgresTestSupport();

type SourceRow = typeof businessDataSources.$inferSelect;

const usd = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;

describe.skipIf(!support.supported)("finance campaign links: re-linking and attribution key changes (decision 3)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-campaign-links");
    db = createDb(database.connectionString);
  }, 60_000);
  afterEach(async () => {
    await db.execute(sql`truncate table companies restart identity cascade`);
  });
  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
  });

  async function seed() {
    const [company] = await db.insert(companies).values({ name: "Ornek sirket", issuePrefix: "ORN" }).returning();
    const [product] = await db.insert(projects).values({ companyId: company!.id, name: "Ornek uygulama A" }).returning();
    await db.insert(businessFinanceSettings).values({ companyId: company!.id, enabledAt: NOW, enabledByUserId: "synthetic-owner" });
    const [adapty, apple] = await db.insert(businessDataSources).values([
      {
        companyId: company!.id, key: "adapty-ornek-a", name: "Adapty · Ornek uygulama A", mode: "server_pull", service: "adapty",
        projectId: product!.id, connectionStatus: "connected", nextPullAt: NOW, leaseToken: LEASE, leaseExpiresAt: new Date(NOW.getTime() + 600_000),
      },
      {
        companyId: company!.id, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", mode: "device_push", service: "apple_ads",
        projectId: product!.id, connectionStatus: "connected",
      },
    ]).returning();
    const [key] = await db.insert(businessSourceKeys).values({
      companyId: company!.id, sourceId: apple!.id, publicKeySpki: "synthetic-public-key", fingerprint: "b".repeat(64), state: "active", activatedAt: NOW,
    }).returning();
    return { companyId: company!.id, productId: product!.id, adapty: adapty!, apple: apple!, device: { kind: "device", keyId: key!.id, keyFingerprint: key!.fingerprint } as BusinessIngestWriter };
  }

  async function write(source: SourceRow, batch: NormalizedBusinessBatch, writer: BusinessIngestWriter, replaces?: BusinessIngestReplaces) {
    return db.transaction(async (tx) => ingestBusinessBatch(tx as unknown as Db, [], { companyId: source.companyId, source, writer, batch, now: NOW, replaces }));
  }
  const pull: BusinessIngestWriter = { kind: "pull", leaseToken: LEASE };
  const empty = (batchKey: string, from: string, to: string): NormalizedBusinessBatch => ({
    batchKey, window: { from, to }, currency: "USD", providerTimeZone: null, ledger: [], measures: [], campaigns: [], cohorts: [],
  });
  /** Adapty cohort rows (age 7) of one attribution value: install day → net revenue in dollars. */
  const cohortBatch = (key: string, netByDay: Record<string, number>, tag: string): NormalizedBusinessBatch => {
    const days = Object.keys(netByDay).sort();
    return {
      ...empty(`pull:cohorts:${tag}`, days[days.length - 1]!, days[days.length - 1]!),
      cohorts: days.map((installDay) => ({
        scope: "campaign" as const, campaignKey: key, installDay, ageDays: 7,
        grossCents: usd(netByDay[installDay]! * 1.25), proceedsCents: usd(netByDay[installDay]! * 1.1), netCents: usd(netByDay[installDay]!),
      })),
      cohortWindow: { from: days[0]!, to: days[days.length - 1]! },
    };
  };
  /** One install day's funnel: every value Adapty lists that day with its paid count (the batch replaces the day). */
  const funnelBatch = (day: string, paidByKey: Record<string, number>, tag: string): NormalizedBusinessBatch => ({
    ...empty(`pull:funnel:${tag}`, day, day),
    measures: Object.entries(paidByKey).map(([key, paid]) => ({ day, metric: "new_paid_by_install" as const, value: String(paid), campaignExternalId: key })),
  });
  /** An Apple device batch: the campaign's spend per day (dollars). */
  const deviceBatch = (externalId: string, spendByDay: Record<string, number>, tag: string): NormalizedBusinessBatch => {
    const days = Object.keys(spendByDay).sort();
    return {
      ...empty(`dev:${tag}`, days[0]!, days[days.length - 1]!),
      providerTimeZone: "UTC",
      ledger: days.map((day) => ({ day, category: "ad_spend" as const, amountCents: usd(spendByDay[day]!), campaignExternalId: externalId })),
      campaigns: [{ externalId, name: `Ornek kampanya ${externalId.slice(-3)}` }],
    };
  };

  const campaignOf = async (companyId: string, externalId: string) =>
    (await db.select().from(businessCampaigns).where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.externalId, externalId))))[0]!;
  const cohortRows = async (sourceId: string) => db.select().from(businessCohortReturns).where(eq(businessCohortReturns.sourceId, sourceId));
  const paidRows = async (sourceId: string) =>
    db.select().from(businessMeasures).where(and(eq(businessMeasures.sourceId, sourceId), eq(businessMeasures.metric, "new_paid_by_install")));
  const cohortKey = (row: { dedupeKey: string }) => cohortRowCampaignKey(row.dedupeKey);
  const paidKey = (row: { dedupeKey: string }) => measureRowCampaignKey(row.dedupeKey);
  const numbers = async (companyId: string, campaignId: string) =>
    (await loadBusinessCampaignNumbers(db, { companyId, settings: null, campaignIds: [campaignId], now: NOW })).campaigns.get(campaignId)!;
  const patch = (companyId: string, campaignId: string, body: Parameters<typeof updateBusinessCampaign>[1]["body"]) =>
    updateBusinessCampaign(db, { companyId, campaignId, userId: "synthetic-owner", body, settings: null, now: NOW });

  it("links the Adapty rows written before a campaign in the transaction that creates it, and only that value's rows", async () => {
    const { companyId, productId, adapty, apple, device } = await seed();
    // Adapty read the value before any device batch named it, and a value that only starts with it (ids may hold ':').
    await write(adapty, cohortBatch(E, { "2026-11-10": 40 }, "1"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    await write(adapty, cohortBatch(`${E}:9`, { "2026-11-10": 30 }, "2"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    await write(adapty, funnelBatch("2026-11-10", { [E]: 3, [`${E}:9`]: 1 }, "1"), pull, BUSINESS_RETURNS_FUNNEL_REPLACES);
    expect((await cohortRows(adapty.id)).every((row) => row.businessCampaignId === null)).toBe(true);
    expect((await paidRows(adapty.id)).every((row) => row.businessCampaignId === null)).toBe(true);

    const result = await write(apple, deviceBatch(E, { "2026-11-10": 80, "2026-11-11": 80 }, "1"), device);
    expect(result.campaigns).toEqual({ inserted: 1, updated: 0 });
    const campaign = await campaignOf(companyId, E);
    // The device batch's activity row counts the rows it took over (a count only, H11).
    const [ingested] = await db.select().from(activityLog).where(and(eq(activityLog.entityId, apple.id), eq(activityLog.action, "business_finance.device_ingested")));
    expect(ingested!.details).toMatchObject({ batchKey: "dev:1", relinkedRows: 2 });
    const cohorts = await cohortRows(adapty.id);
    expect(cohorts.find((row) => cohortKey(row) === E)).toMatchObject({ businessCampaignId: campaign.id, netCents: usd(40), revision: 2 });
    expect(cohorts.find((row) => cohortKey(row) === `${E}:9`)).toMatchObject({ businessCampaignId: null, revision: 1 });
    const paid = await paidRows(adapty.id);
    expect(paid.find((row) => paidKey(row) === E)).toMatchObject({ businessCampaignId: campaign.id, projectId: productId, value: "3.0000000", revision: 2 });
    expect(paid.find((row) => paidKey(row) === `${E}:9`)).toMatchObject({ businessCampaignId: null });
    // The campaign's numbers see them at once: 40 $ back on 80 $ at day 7, three paid subscribers in November.
    const read = await numbers(companyId, campaign.id);
    expect(read.ratios.d7).toBe("0.5000");
    expect(read.paidSubscribers).toBe(3);
  });

  it("after an attribution key change the old value's rows leave the campaign and the new value's join it: no day counts twice", async () => {
    const { companyId, adapty, apple, device } = await seed();
    await write(apple, deviceBatch(E, { "2026-11-01": 100, "2026-11-02": 100 }, "1"), device);
    const campaign = await campaignOf(companyId, E);
    // Under the external id (the Apple campaign id): 50 $ back per day, two paid subscribers a day.
    await write(adapty, cohortBatch(E, { "2026-11-01": 50, "2026-11-02": 50 }, "e"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    // Adapty also lists another value: the one the owner will set, linked to nothing yet.
    await write(adapty, cohortBatch(K, { "2026-11-01": 120 }, "k"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    await write(adapty, funnelBatch("2026-11-01", { [E]: 2, [K]: 5 }, "1"), pull, BUSINESS_RETURNS_FUNNEL_REPLACES);
    await write(adapty, funnelBatch("2026-11-02", { [E]: 2 }, "2"), pull, BUSINESS_RETURNS_FUNNEL_REPLACES);
    let read = await numbers(companyId, campaign.id);
    expect(read.ratios.d7).toBe("0.5000");
    expect(read.paidSubscribers).toBe(4);

    const changed = await patch(companyId, campaign.id, { attributionKey: K });
    expect(changed.changed).toEqual(["attributionKey"]);
    // In the same transaction the old value's two cohort and two funnel rows leave, and the new value's two rows join.
    const cohorts = await cohortRows(adapty.id);
    expect(cohorts.filter((row) => cohortKey(row) === E).map((row) => row.businessCampaignId)).toEqual([null, null]);
    expect(cohorts.filter((row) => cohortKey(row) === K).map((row) => row.businessCampaignId)).toEqual([campaign.id]);
    const paid = await paidRows(adapty.id);
    expect(paid.filter((row) => paidKey(row) === E).map((row) => row.businessCampaignId)).toEqual([null, null]);
    expect(paid.find((row) => paidKey(row) === K)).toMatchObject({ businessCampaignId: campaign.id });
    expect(changed.relinkedRows).toBe(6);
    const [logged] = await db.select().from(activityLog).where(and(eq(activityLog.entityId, campaign.id), eq(activityLog.action, "business_finance.campaign_mapped")));
    expect(logged!.details).toEqual({ campaignId: campaign.id, changed: ["attributionKey"], relinkedRows: 6 });
    // Nothing is deleted: the old value's rows are still there, for a campaign that takes that value later.
    expect(cohorts).toHaveLength(3);
    read = await numbers(companyId, campaign.id);
    // Only 1 November has a row under the new value: 120 $ back on its 100 $ (2 November waits for its read).
    expect(read.ratios.d7).toBe("1.2000");
    expect(read.paidSubscribers).toBe(5);

    // The next read under the new value covers both days: each day counts once, never 50 $ + 120 $.
    await write(adapty, cohortBatch(K, { "2026-11-01": 120, "2026-11-02": 80 }, "k2"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    const linked = (await cohortRows(adapty.id)).filter((row) => row.businessCampaignId === campaign.id);
    expect(linked.map((row) => [row.installDay, row.netCents]).sort()).toEqual([["2026-11-01", usd(120)], ["2026-11-02", usd(80)]]);
    read = await numbers(companyId, campaign.id);
    expect(read.ratios.d7).toBe("1.0000");

    // Back to the external id: the rows follow again (nothing was lost), and the other value's rows leave.
    const back = await patch(companyId, campaign.id, { attributionKey: null });
    expect(back.relinkedRows).toBe(7);
    read = await numbers(companyId, campaign.id);
    expect(read.ratios.d7).toBe("0.5000");
    expect(read.paidSubscribers).toBe(4);
  });

  it("links a value two campaigns share to neither, until one of them lets it go", async () => {
    const { companyId, adapty, apple, device } = await seed();
    // One device batch carries both campaigns (a batch is authoritative for its window, §6.6.4).
    const both = deviceBatch(E, { "2026-11-01": 100 }, "1");
    const other = deviceBatch("1500000102", { "2026-11-01": 60 }, "1");
    await write(apple, { ...both, ledger: [...both.ledger, ...other.ledger], campaigns: [...both.campaigns, ...other.campaigns] }, device);
    const first = await campaignOf(companyId, E);
    const second = await campaignOf(companyId, "1500000102");
    await write(adapty, cohortBatch(E, { "2026-11-01": 50 }, "e"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    expect((await cohortRows(adapty.id))[0]).toMatchObject({ businessCampaignId: first.id });

    // The second campaign takes the same value: it is ambiguous now, so the row leaves the first campaign.
    await patch(companyId, second.id, { attributionKey: E });
    expect((await cohortRows(adapty.id))[0]).toMatchObject({ businessCampaignId: null });
    expect((await numbers(companyId, first.id)).ratios.d7).toBeNull();
    // A later read of the value links none either.
    await write(adapty, cohortBatch(E, { "2026-11-01": 55 }, "e2"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    expect((await cohortRows(adapty.id))[0]).toMatchObject({ businessCampaignId: null, netCents: usd(55) });

    // The second campaign lets it go: the first one holds it alone again, and its row comes back.
    await patch(companyId, second.id, { attributionKey: null });
    expect((await cohortRows(adapty.id))[0]).toMatchObject({ businessCampaignId: first.id });
    expect((await numbers(companyId, first.id)).ratios.d7).toBe("0.5500");
  });

  it("a mapping PATCH links the rows of the campaign's value that no campaign held", async () => {
    const { companyId, adapty, apple, device } = await seed();
    await write(apple, deviceBatch(E, { "2026-11-01": 100 }, "1"), device);
    const campaign = await campaignOf(companyId, E);
    // A row the campaign's value carries but no campaign holds (written while the value was shared, say).
    await write(adapty, cohortBatch(E, { "2026-11-01": 50 }, "e"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    await db.update(businessCohortReturns).set({ businessCampaignId: null }).where(eq(businessCohortReturns.sourceId, adapty.id));
    const result = await patch(companyId, campaign.id, { brandSearch: true });
    expect(result.relinkedRows).toBe(1);
    expect((await cohortRows(adapty.id))[0]).toMatchObject({ businessCampaignId: campaign.id });
  });

  it("a batch rewrite moves a row to its value's holder, also away from a campaign that no longer holds it", async () => {
    const { companyId, adapty, apple, device } = await seed();
    await write(apple, deviceBatch(E, { "2026-11-01": 100 }, "1"), device);
    const campaign = await campaignOf(companyId, E);
    // A row of a value no campaign holds, left on the campaign (as a key change racing a pull could leave it).
    await write(adapty, cohortBatch(K, { "2026-11-01": 70 }, "k"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    await write(adapty, funnelBatch("2026-11-01", { [K]: 4 }, "1"), pull, BUSINESS_RETURNS_FUNNEL_REPLACES);
    await db.update(businessCohortReturns).set({ businessCampaignId: campaign.id }).where(eq(businessCohortReturns.sourceId, adapty.id));
    await db.update(businessMeasures).set({ businessCampaignId: campaign.id }).where(eq(businessMeasures.sourceId, adapty.id));
    // The next read writes the same values: the rows leave the campaign, so its numbers never count them.
    expect((await write(adapty, cohortBatch(K, { "2026-11-01": 70 }, "k2"), pull, BUSINESS_RETURNS_COHORT_REPLACES)).cohorts).toMatchObject({ updated: 1 });
    expect((await write(adapty, funnelBatch("2026-11-01", { [K]: 4 }, "2"), pull, BUSINESS_RETURNS_FUNNEL_REPLACES)).measures).toMatchObject({ updated: 1 });
    expect((await cohortRows(adapty.id))[0]).toMatchObject({ businessCampaignId: null, netCents: usd(70) });
    expect((await paidRows(adapty.id))[0]).toMatchObject({ businessCampaignId: null, value: "4.0000000" });
    expect((await numbers(companyId, campaign.id)).paidSubscribers).toBeNull();
  });

  it("sends a campaign's new spend to the default area once its mapped area is archived", async () => {
    const { companyId, productId, apple, device } = await seed();
    const area = (key: string, status = "active") => ({
      companyId, key, name: `Apple Ads · ${key}`, channel: "apple_ads", projectId: productId, returnMeasure: "campaign", status,
    });
    const [first] = await db.insert(businessAreas).values(area("alan-bir")).returning();
    await write(apple, deviceBatch(E, { "2026-11-01": 100 }, "1"), device);
    const campaign = await campaignOf(companyId, E);
    await patch(companyId, campaign.id, { areaId: first!.id });
    const spendRows = async () =>
      db.select({ day: businessLedgerEntries.day, areaId: businessLedgerEntries.areaId }).from(businessLedgerEntries).where(eq(businessLedgerEntries.businessCampaignId, campaign.id));
    expect(await spendRows()).toEqual([{ day: "2026-11-01", areaId: first!.id }]);

    // The area is archived: the campaign's next spend lands in no area (no other live area holds the pair), never in it.
    await db.update(businessAreas).set({ status: "archived", archivedAt: NOW }).where(eq(businessAreas.id, first!.id));
    await write(apple, deviceBatch(E, { "2026-11-02": 100 }, "2"), device);
    expect((await spendRows()).find((row) => row.day === "2026-11-02")).toEqual({ day: "2026-11-02", areaId: null });
    const listed = await listBusinessCampaigns(db, { companyId, settings: null, now: NOW, unmapped: true });
    expect(listed.map((item) => [item.id, item.areaId, item.resolvedAreaId])).toEqual([[campaign.id, first!.id, null]]);

    // A new live area of the pair takes that spend (decision B's attach), and the next spend lands in it.
    const [second] = await db.insert(businessAreas).values(area("alan-iki")).returning();
    const attached = await db.transaction(async (tx) =>
      attachUnassignedAdSpend(tx, { companyId, areas: [{ id: second!.id, channel: "apple_ads", projectId: productId }], now: NOW }));
    expect(attached.get(second!.id)).toBe(1);
    await write(apple, deviceBatch(E, { "2026-11-03": 100 }, "3"), device);
    expect((await spendRows()).sort((a, b) => (a.day < b.day ? -1 : 1))).toEqual([
      { day: "2026-11-01", areaId: first!.id },
      { day: "2026-11-02", areaId: second!.id },
      { day: "2026-11-03", areaId: second!.id },
    ]);
    expect((await listBusinessCampaigns(db, { companyId, settings: null, now: NOW }))[0]).toMatchObject({ areaId: first!.id, resolvedAreaId: second!.id });
    // Getiri and the cards read the campaign in the area its spend lands in now, not the archived one.
    expect((await numbers(companyId, campaign.id)).areaId).toBe(second!.id);
  });

  // Phase-2 review decision F (2026-11-29): a key is checked with the rule the Adapty pull reads keys with.
  it("refuses an attribution key the Adapty pull cannot read with 422 and unlinks nothing", async () => {
    const { companyId, adapty, apple, device } = await seed();
    await write(apple, deviceBatch(E, { "2026-11-10": 80 }, "1"), device);
    await write(adapty, cohortBatch(E, { "2026-11-10": 40 }, "e"), pull, BUSINESS_RETURNS_COHORT_REPLACES);
    await write(adapty, funnelBatch("2026-11-10", { [E]: 3 }, "1"), pull, BUSINESS_RETURNS_FUNNEL_REPLACES);
    const campaign = await campaignOf(companyId, E);
    const linked = async () => [...(await cohortRows(adapty.id)), ...(await paidRows(adapty.id))].map((row) => [row.businessCampaignId, row.revision]);
    const before = await linked();
    expect(before).toEqual([[campaign.id, 1], [campaign.id, 1]]);
    // A space, more than 64 characters, and Apple's test campaign (which Adapty lists with installs only).
    for (const [key, reason] of [["Apple Ads 1500000101", "pattern"], ["1".repeat(65), "pattern"], ["1234567890", "test_campaign"]] as const) {
      await expect(patch(companyId, campaign.id, { attributionKey: key }), key)
        .rejects.toMatchObject({ status: 422, details: { code: "attribution_key_invalid", field: "attributionKey", reason } });
    }
    // Nothing moved: the key, the rows and their revisions are as before, and no activity row was written.
    expect((await campaignOf(companyId, E)).attributionKey).toBeNull();
    expect(await linked()).toEqual(before);
    expect(await db.select().from(activityLog).where(and(eq(activityLog.entityId, campaign.id), eq(activityLog.action, "business_finance.campaign_mapped")))).toEqual([]);
    expect((await numbers(companyId, campaign.id)).ratios.d7).toBe("0.5000");
    // A key the pull reads is still taken (the old value's rows leave, decision 3).
    expect((await patch(companyId, campaign.id, { attributionKey: K })).changed).toEqual(["attributionKey"]);
  });

  /**
   * Phase-2 review #7 (2026-11-29): one lock order for `PATCH /campaigns` and the batch writers. A writer holds its
   * source's lock and then inserts rows whose foreign keys check the campaign or area row (`FOR KEY SHARE`), while the
   * mapping change waits for that source's lock. The writer's insert must not wait for the change in turn: before the
   * fix it waited on the campaign row (`FOR UPDATE`) or the area row, a deadlock that Postgres broke by aborting one side.
   */
  async function raceWithWriter(sourceId: string, writeRows: (tx: DbTransaction) => Promise<void>, change: () => Promise<unknown>) {
    let ready!: (pid: number) => void;
    let release!: () => void;
    const held = new Promise<number>((resolve) => { ready = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const writer = db.transaction(async (tx) => {
      await lockBusinessSourceForIngest(tx, sourceId);
      ready((await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`))[0]!.pid);
      await gate;
      // Bounded, so a regression fails here at once instead of waiting for the deadlock detector.
      await tx.execute(sql`set local lock_timeout = '3s'`);
      await writeRows(tx);
    });
    const pid = await held;
    const changed = change().then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
    try {
      // The change now waits for the writer's source lock.
      await expect.poll(async () => (await db.execute<{ waiting: boolean }>(sql`select exists(
        select 1 from pg_stat_activity where datname = current_database() and ${pid} = any(pg_blocking_pids(pid))) as waiting`))[0]!.waiting,
      { timeout: 5_000 }).toBe(true);
    } finally {
      release();
    }
    await writer;
    return changed;
  }

  it("never deadlocks a mapping change with an Adapty writer that writes the campaign's rows under its source lock", async () => {
    const { companyId, productId, adapty, apple, device } = await seed();
    await write(apple, deviceBatch(E, { "2026-11-10": 80 }, "1"), device);
    const campaign = await campaignOf(companyId, E);
    // The owner toggles "Dikkat" while the Adapty pull's outcome write holds its source and inserts the campaign's cohort.
    const result = await raceWithWriter(adapty.id, async (tx) => {
      await tx.insert(businessCohortReturns).values({
        companyId, sourceId: adapty.id, projectId: productId, scope: "campaign", businessCampaignId: campaign.id, installDay: "2026-11-10",
        ageDays: 7, grossCents: usd(50), proceedsCents: usd(44), netCents: usd(40), measuredAt: NOW, dedupeKey: `src:${adapty.id}:c:campaign:${E}:2026-11-10:7`,
      });
    }, () => patch(companyId, campaign.id, { brandSearch: true }));
    expect(result.error).toBeNull();
    expect(result.value).toMatchObject({ changed: ["brandSearch"] });
    expect((await cohortRows(adapty.id)).map((row) => row.businessCampaignId)).toEqual([campaign.id]);
  });

  it("never deadlocks a mapping to an area with a device batch that writes spend into that area under its source lock", async () => {
    const { companyId, productId, apple, device } = await seed();
    await write(apple, deviceBatch(E, { "2026-11-10": 80 }, "1"), device);
    const campaign = await campaignOf(companyId, E);
    const [area] = await db.insert(businessAreas).values({
      companyId, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", channel: "apple_ads", projectId: productId, returnMeasure: "campaign", status: "active",
    }).returning();
    // The owner maps the campaign while the device's daily batch holds its source and inserts a spend row of that area.
    const result = await raceWithWriter(apple.id, async (tx) => {
      await tx.insert(businessLedgerEntries).values({
        companyId, day: "2026-11-11", direction: "expense", category: "ad_spend", entryKind: "source", areaId: area!.id, projectId: productId,
        businessCampaignId: campaign.id, sourceId: apple.id, amountCents: usd(80), currency: "USD", fxRate: "1", usdCents: usd(80),
        dedupeKey: `src:${apple.id}:l:2026-11-11:ad_spend:${E}:-`, writerKind: "device",
      });
    }, () => patch(companyId, campaign.id, { areaId: area!.id }));
    expect(result.error).toBeNull();
    expect(result.value).toMatchObject({ changed: ["areaId"] });
    // Both days are in the area now: the earlier row moved with the mapping, the writer's row came in it.
    const rows = await db.select({ areaId: businessLedgerEntries.areaId }).from(businessLedgerEntries).where(eq(businessLedgerEntries.businessCampaignId, campaign.id));
    expect(rows.map((row) => row.areaId)).toEqual([area!.id, area!.id]);
  });
});
