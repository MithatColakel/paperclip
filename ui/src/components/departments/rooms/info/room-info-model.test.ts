import { describe, expect, it } from "vitest";
import { financeAccess, sourceView, deviceView } from "../../finance/finance-test-fixtures";
import { makeCreativeItem as creativeItem, makeItem, makeRoom } from "../test-fixtures";
import {
  ROOM_INFO_FINANCE_LINKS,
  blocksReadFinance,
  connectionLinks,
  creativeQueue,
  deciderAppsflyerCards,
  deciderSourceCards,
  figureWindow,
  financeRefusal,
  liveRelease,
  managementRoomId,
  nextRelease,
  optionalServiceCards,
  ownerSourceCards,
  productReleases,
  readSourceName,
  releaseRollout,
  roomAskBody,
  roomAskState,
  roomConnectionAction,
  roomDecisionCounts,
  roomFinanceViewer,
  roomInfoBlocks,
  sourceFigureLines,
  sourceFigureQuery,
  sourceWay,
} from "./room-info-model";

/** Invented rooms after the `app_company` preset; no real company. */
const management = makeRoom({ id: "room-mgmt", key: "yonetim", categories: ["budget", "legal_privacy", "access_security", "strategy"] });
const tech = makeRoom({ id: "room-tech", key: "teknoloji", categories: ["technical"], projects: [{ id: "project-a", name: "Örnek uygulama A" }] });
const marketing = makeRoom({ id: "room-mkt", key: "pazarlama", categories: ["marketing", "pricing"] });
const creative = makeRoom({ id: "room-kre", key: "kreatif", categories: ["design", "creative"] });
const support = makeRoom({ id: "room-dest", key: "destek", categories: [] });
const ROOMS = [management, tech, marketing, creative, support];

describe("room info blocks", () => {
  it("picks each room's blocks from its own categories and products", () => {
    expect(roomInfoBlocks(marketing, ROOMS)).toEqual(["connections"]);
    expect(roomInfoBlocks(tech, ROOMS)).toEqual(["releases"]);
    expect(roomInfoBlocks(creative, ROOMS)).toEqual(["creative"]);
    expect(roomInfoBlocks(management, ROOMS)).toEqual(["management"]);
    expect(roomInfoBlocks(support, ROOMS)).toEqual([]);
    // One room that decides everything gets every block, in the same order.
    const all = makeRoom({ id: "room-all", categories: ["marketing", "design", "budget"], projects: [{ id: "p", name: "P" }] });
    expect(roomInfoBlocks(all, [all])).toEqual(["connections", "releases", "creative", "management"]);
  });

  it("finds the management room by money first, then by strategy, never an archived room", () => {
    expect(managementRoomId(ROOMS)).toBe("room-mgmt");
    // Money decided elsewhere: that room holds the profit and loss.
    const money = makeRoom({ id: "room-money", categories: ["budget"] });
    const strategy = makeRoom({ id: "room-strategy", categories: ["strategy"] });
    expect(managementRoomId([strategy, money])).toBe("room-money");
    // No room decides money: the room that decides strategy.
    expect(managementRoomId([tech, strategy])).toBe("room-strategy");
    expect(roomInfoBlocks(strategy, [tech, strategy])).toEqual(["management"]);
    // Neither: no management block anywhere.
    expect(managementRoomId([tech, marketing])).toBeNull();
    // An archived room does not count.
    const archived = makeRoom({ id: "room-old", categories: ["budget"], archivedAt: "2026-11-01T00:00:00.000Z" });
    expect(managementRoomId([archived, strategy])).toBe("room-strategy");
  });

  it("reads Finans access only for the blocks that need it", () => {
    expect(blocksReadFinance(["connections"])).toBe(true);
    expect(blocksReadFinance(["management"])).toBe(true);
    expect(blocksReadFinance(["releases", "creative"])).toBe(false);
    expect(blocksReadFinance([])).toBe(false);
  });
});

describe("who reads Finans here", () => {
  it("follows the server's roles: owners always, deciders while Finans is on, others never", () => {
    expect(roomFinanceViewer({ role: "owner", enabled: true })).toBe("owner");
    expect(roomFinanceViewer({ role: "owner", enabled: false })).toBe("owner");
    expect(roomFinanceViewer({ role: "marketing_decider", enabled: true })).toBe("decider");
    expect(roomFinanceViewer({ role: "marketing_decider", enabled: false })).toBe("off");
    expect(roomFinanceViewer({ role: "none", enabled: true })).toBe("noAccess");
    expect(roomFinanceViewer({ role: "none", enabled: false })).toBe("noAccess");
    expect(roomFinanceViewer({ role: "agent_reader", enabled: true })).toBe("noAccess");
  });

  it("reads a refused Finans request as off or no access, and anything else as a failure", () => {
    expect(financeRefusal("business_finance_disabled")).toBe("off");
    expect(financeRefusal("business_finance_forbidden")).toBe("noAccess");
    expect(financeRefusal("business_finance_owner_required")).toBe("noAccess");
    expect(financeRefusal("invalid_query")).toBeNull();
    expect(financeRefusal(null)).toBeNull();
  });

  it("links Getiri and Kampanyalar for readers of returns and Kaynaklar for owners only", () => {
    expect(connectionLinks(financeAccess())).toEqual(["returns", "campaigns", "sources"]);
    expect(connectionLinks(financeAccess({ enabled: false }))).toEqual(["returns", "campaigns", "sources"]);
    const decider = financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] });
    expect(connectionLinks(decider)).toEqual(["returns", "campaigns"]);
    expect(connectionLinks({ ...decider, can: { ...decider.can, mapCampaigns: false } })).toEqual(["returns"]);
    expect(connectionLinks({ ...decider, enabled: false })).toEqual([]);
    expect(connectionLinks(financeAccess({ role: "none", tabs: [], counts: null }))).toEqual([]);
    expect(connectionLinks(financeAccess({ features: { ...financeAccess().features, returns: false } }))).toEqual(["sources"]);
    expect(ROOM_INFO_FINANCE_LINKS.campaigns).toBe("/finance/returns?mapping=1");
  });
});

describe("marketing data sources", () => {
  const adapty = sourceView(
    { id: "src-adapty", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" },
    { lastDataDay: "2026-11-28", secret: { configured: true, origin: "created", latestVersion: 1, lastRotatedAt: null, testedVersionMatches: true } },
  );
  const appleAds = sourceView(
    { id: "src-apple", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" },
    { displayStatus: "late", lastDataDay: "2026-11-26", device: deviceView({ deviceName: "Örnek Mac A" }) },
  );
  const manual = sourceView({ id: "src-manual", name: "Giderler", service: "manual_expenses", mode: "manual" }, { projectId: null, projectName: null });
  const internal = sourceView({ id: "src-ai", name: "Ajan maliyeti", service: "paperclip_costs", mode: "internal" });

  it("gives an owner one card per automatic source, with service, product, way, key and device", () => {
    const cards = ownerSourceCards([appleAds, manual, adapty, internal]);
    expect(cards.map((card) => card.key)).toEqual(["src-adapty", "src-apple"]);
    expect(cards[0]).toMatchObject({
      service: "adapty",
      title: "Adapty",
      product: "Örnek uygulama A",
      way: "server",
      status: "connected",
      lastDataDay: "2026-11-28",
      keyInVault: true,
      deviceName: null,
      optional: null,
    });
    // Apple Ads only ever comes from the app's own Mac.
    expect(cards[1]).toMatchObject({ service: "apple_ads", title: "Apple Ads", way: "mac", status: "late", keyInVault: null, deviceName: "Örnek Mac A" });
  });

  // Fork (finance) AdMob and DigitalOcean (2026-12-01): in-app ad income and server cost are not marketing data.
  it("leaves AdMob and DigitalOcean sources out of the marketing room", () => {
    const admob = sourceView({ id: "src-admob", name: "AdMob · Örnek uygulama A", service: "admob", mode: "server_pull" });
    const servers = sourceView({ id: "src-do", name: "DigitalOcean", service: "digitalocean", mode: "server_pull" }, { projectId: null, projectName: null });
    expect(ownerSourceCards([admob, adapty, servers]).map((card) => card.key)).toEqual(["src-adapty"]);
  });

  it("shows a source of a service this build does not name under the source's own name, as Finans sends it", () => {
    const future = sourceView({ id: "src-new", name: "Yeni servis · Örnek uygulama B", service: "adapty", mode: "server_pull" });
    const unknown = { ...future, service: "new_service" as never };
    const [card] = ownerSourceCards([unknown]);
    expect(card).toMatchObject({ key: "src-new", service: "new_service", title: "Yeni servis · Örnek uygulama B", way: "server" });
    expect(sourceWay("manual")).toBeNull();
  });

  it("reads a decider's service and product back from the server's own source names only", () => {
    expect(readSourceName("Adapty · Örnek uygulama A")).toEqual({ service: "adapty", product: "Örnek uygulama A" });
    expect(readSourceName("Apple Ads · Örnek uygulama B")).toEqual({ service: "apple_ads", product: "Örnek uygulama B" });
    // A product the viewer may not read: the server sends the service's name alone.
    expect(readSourceName("Apple Ads")).toEqual({ service: "apple_ads", product: null });
    // Owner-typed names and typed-in sources tell nothing.
    expect(readSourceName("Reklam verisi")).toBeNull();
    expect(readSourceName("Adapty yedek")).toBeNull();
    expect(readSourceName("Adapty · ")).toBeNull();
    expect(readSourceName("Sunucu, araç ve abonelik giderleri")).toBeNull();
  });

  it("gives a decider the returns list as cards, keeping an owner-typed name as it is", () => {
    const cards = deciderSourceCards([
      { sourceId: "src-apple", name: "Apple Ads · Örnek uygulama B", displayStatus: "late", lastDataDay: "2026-11-25" },
      { sourceId: "src-adapty", name: "Adapty · Örnek uygulama A", displayStatus: "connected", lastDataDay: "2026-11-27" },
      { sourceId: "src-own", name: "Reklam verisi", displayStatus: "error", lastDataDay: null },
    ]);
    expect(cards.map((card) => [card.key, card.title, card.product, card.way, card.status])).toEqual([
      ["src-adapty", "Adapty", "Örnek uygulama A", "server", "connected"],
      ["src-apple", "Apple Ads", "Örnek uygulama B", "mac", "late"],
      ["src-own", "Reklam verisi", null, null, "error"],
    ]);
    // A decider never gets the owner's key or device details.
    expect(cards.every((card) => card.keyInVault === null && card.deviceName === null)).toBe(true);
  });

  // Fork (room info, owner request 2026-11-30): optional connections replace the "Eksik" cards.
  it("adds a neutral optional card for each marketing service the company has no source of", () => {
    const owner = ownerSourceCards([adapty, appleAds]);
    expect(optionalServiceCards(owner)).toEqual([
      {
        key: "optional:appsflyer",
        sourceId: null,
        service: "appsflyer",
        title: "AppsFlyer",
        product: null,
        projectId: null,
        way: "server",
        status: "not_connected",
        lastDataDay: null,
        keyInVault: null,
        deviceName: null,
        // An owner's "Bağla" opens Kaynak ekle on AppsFlyer.
        optional: { offered: true, connectPath: "/finance/sources?add=appsflyer" },
      },
    ]);
    // A company with no source at all: every marketing service, each optional, none missing.
    expect(optionalServiceCards([]).map((card) => [card.key, card.way, card.optional?.connectPath])).toEqual([
      ["optional:adapty", "server", "/finance/sources?add=adapty"],
      ["optional:apple_ads", "mac", "/finance/sources?add=apple_ads"],
      ["optional:appsflyer", "server", "/finance/sources?add=appsflyer"],
    ]);
    // A service Finans cannot add yet is still optional, with nothing to press.
    expect(optionalServiceCards(owner, ["adapty", "apple_ads"])[0]?.optional).toEqual({ offered: false, connectPath: null });
    // Once the company has an AppsFlyer source it shows as its own card instead.
    const appsflyer = { ...owner[0]!, key: "src-af", sourceId: "src-af", service: "appsflyer", title: "AppsFlyer" };
    expect(optionalServiceCards([...owner, appsflyer])).toEqual([]);
    // A decider's source whose service cannot be told could be any of them: nothing is claimed.
    expect(optionalServiceCards(deciderSourceCards([{ sourceId: "src-own", name: "Reklam verisi", displayStatus: "connected", lastDataDay: null }]))).toEqual([]);
  });

  it("makes a source never connected an optional connection, and nothing else", () => {
    const unconnected = sourceView({ id: "src-b", name: "Adapty · Örnek uygulama B", service: "adapty", mode: "server_pull" }, { displayStatus: "not_connected" });
    const device = sourceView({ id: "src-mac", name: "Apple Ads · Örnek uygulama B", service: "apple_ads", mode: "device_push" }, { displayStatus: "not_connected" });
    const settingUp = sourceView({ id: "src-c", name: "Adapty · Örnek uygulama C", service: "adapty", mode: "server_pull" }, { displayStatus: "setting_up" });
    const failed = sourceView({ id: "src-d", name: "Adapty · Örnek uygulama D", service: "adapty", mode: "server_pull" }, { displayStatus: "error" });
    const cards = ownerSourceCards([unconnected, device, settingUp, failed, adapty, appleAds]);
    const byKey = new Map(cards.map((card) => [card.key, card]));
    // An owner's "Bağla" opens that source's own flow.
    expect(byKey.get("src-b")?.optional).toEqual({ offered: true, connectPath: "/finance/sources/src-b/connect" });
    expect(byKey.get("src-mac")?.optional).toEqual({ offered: true, connectPath: "/finance/sources/src-mac/device-setup" });
    // A started, failing or working connection is not optional: it keeps its own status.
    for (const key of ["src-c", "src-d", "src-adapty", "src-apple"]) expect(byKey.get(key)?.optional, key).toBeNull();
    expect(byKey.get("src-b")?.projectId).toBe("project-a");
    // A decider's unconnected source too, with nothing for the decider to open.
    const [decider] = deciderSourceCards([{ sourceId: "src-b", name: "Adapty · Örnek uygulama B", displayStatus: "not_connected", lastDataDay: null }]);
    expect(decider?.optional).toEqual({ offered: true, connectPath: null });
    expect(deciderSourceCards([{ sourceId: "src-own", name: "Reklam verisi", displayStatus: "not_connected", lastDataDay: null }])[0]?.optional).toBeNull();
  });

  it("gives a decider the AppsFlyer sources of the attribution read, with a product name only where it is readable", () => {
    const cards = deciderAppsflyerCards({
      sources: [
        { sourceId: "af-b", name: "AppsFlyer · Örnek uygulama B", projectId: "project-b", appId: "id200", displayStatus: "not_connected", statusCode: null, lastDataDay: null },
        { sourceId: "af-a", name: "AppsFlyer · Örnek uygulama A", projectId: "project-a", appId: "id100", displayStatus: "connected", statusCode: null, lastDataDay: "2026-11-29" },
      ],
      products: [
        { projectId: "project-a", projectName: "Örnek uygulama A", sourceId: "af-a", currency: "USD", totals: {} as never, channels: [] },
        // Product B is one the decider may not read: no name, even though the stored source name carries it.
        { projectId: "project-b", projectName: null, sourceId: "af-b", currency: null, totals: {} as never, channels: [] },
      ],
    });
    expect(cards.map((card) => [card.key, card.title, card.product, card.projectId, card.way, card.status])).toEqual([
      ["af-b", "AppsFlyer", null, "project-b", "server", "not_connected"],
      ["af-a", "AppsFlyer", "Örnek uygulama A", "project-a", "server", "connected"],
    ]);
    expect(cards[0]?.optional).toEqual({ offered: true, connectPath: null });
    expect(cards[1]?.optional).toBeNull();
    // With them, the decider's room offers no AppsFlyer service card.
    expect(optionalServiceCards(cards).map((card) => card.key)).toEqual(["optional:adapty", "optional:apple_ads"]);
  });

  it("lets owners connect and marketing deciders ask, naming the product only when the read named it", () => {
    expect(roomConnectionAction("owner")).toBe("connect");
    expect(roomConnectionAction("decider")).toBe("ask");
    expect(roomConnectionAction("off")).toBeNull();
    expect(roomConnectionAction("noAccess")).toBeNull();
    expect(roomAskBody({ service: "appsflyer", projectId: null })).toEqual({ service: "appsflyer" });
    expect(roomAskBody({ service: "appsflyer", projectId: "project-b" })).toEqual({ service: "appsflyer", projectId: "project-b" });
    expect(roomAskBody({ service: null, projectId: null })).toBeNull();
    expect(roomAskBody({ service: "meta_ads", projectId: null })).toBeNull();
  });

  it("reads the ask's outcome: asked, already asked, connected meanwhile, or failed", () => {
    expect(roomAskState("idle", null)).toBe("idle");
    expect(roomAskState("pending", null)).toBe("pending");
    expect(roomAskState("success", null)).toBe("asked");
    expect(roomAskState("error", "connection_request_open")).toBe("open");
    expect(roomAskState("error", "source_already_connected")).toBe("connected");
    expect(roomAskState("error", "business_finance_forbidden")).toBe("error");
    expect(roomAskState("error", null)).toBe("error");
  });

  it("reads the last 30 complete days of a source from the ledger totals", () => {
    expect(figureWindow("2026-11-29")).toEqual({ from: "2026-10-31", to: "2026-11-29" });
    expect(figureWindow("2026-03-01", 2)).toEqual({ from: "2026-02-28", to: "2026-03-01" });
    expect(sourceFigureQuery("src-adapty", figureWindow("2026-11-29"))).toEqual({
      sourceId: "src-adapty",
      from: "2026-10-31",
      to: "2026-11-29",
      limit: 1,
      includeAgentCost: "false",
    });
    expect(sourceFigureLines({ incomeCents: "1234500.0000000", expenseCents: "0" })).toEqual([{ kind: "income", cents: "1234500.0000000" }]);
    expect(sourceFigureLines({ incomeCents: "0", expenseCents: "642000.0000000" })).toEqual([{ kind: "expense", cents: "642000.0000000" }]);
    expect(sourceFigureLines({ incomeCents: "100", expenseCents: "50" }).map((line) => line.kind)).toEqual(["income", "expense"]);
    expect(sourceFigureLines({ incomeCents: "0", expenseCents: "0.0000000" })).toEqual([]);
  });
});

describe("product releases", () => {
  const ios = [
    makeItem({ id: "r-100", title: "Örnek 1.0.0", status: "released", projectId: "project-a", completedAt: "2026-10-01T10:00:00.000Z" }),
    makeItem({ id: "r-101", title: "Örnek 1.0.1", status: "released", projectId: "project-a", completedAt: "2026-11-20T10:00:00.000Z" }),
    makeItem({ id: "r-102", title: "Örnek 1.0.2", status: "testing", projectId: "project-a", targetDate: "2026-12-10" }),
    makeItem({ id: "r-103", title: "Örnek 1.1.0", status: "planned", projectId: "project-a", targetDate: "2026-12-04" }),
    makeItem({ id: "r-old", title: "Örnek 0.9", status: "released", projectId: "project-a", completedAt: "2026-12-01T10:00:00.000Z", archivedAt: "2026-12-02T00:00:00.000Z" }),
    makeItem({ id: "r-x", title: "İptal", status: "cancelled", projectId: "project-a", targetDate: "2026-12-01" }),
    makeItem({ id: "c-1", kind: "campaign", title: "Kampanya", status: "live", projectId: "project-a" }),
    makeItem({ id: "r-b", title: "Başka ürün", status: "released", projectId: "project-b", completedAt: "2026-11-29T10:00:00.000Z" }),
  ];

  it("takes the newest released version as live and the nearest open release as next", () => {
    expect(liveRelease(ios.filter((item) => item.projectId === "project-a"))?.id).toBe("r-101");
    expect(nextRelease(ios.filter((item) => item.projectId === "project-a"))?.id).toBe("r-103");
    // A release without a completion moment is placed by its target day.
    const dated = [
      makeItem({ id: "a", status: "released", targetDate: "2026-11-25" }),
      makeItem({ id: "b", status: "released", completedAt: "2026-11-20T08:00:00.000Z" }),
    ];
    expect(liveRelease(dated)?.id).toBe("a");
    expect(liveRelease([])).toBeNull();
    expect(nextRelease([makeItem({ id: "done", status: "released" })])).toBeNull();
  });

  it("lists every product of the room in its order, with or without releases", () => {
    const rows = productReleases(
      [
        { id: "project-a", name: "Örnek uygulama A" },
        { id: "project-c", name: "Örnek panel" },
      ],
      ios,
    );
    expect(rows.map((row) => [row.project.name, row.live?.id ?? null, row.next?.id ?? null])).toEqual([
      ["Örnek uygulama A", "r-101", "r-103"],
      ["Örnek panel", null, null],
    ]);
  });

  it("reads a server release's rollout defensively", () => {
    expect(releaseRollout({ platform: "server", rollout: { done: 45, total: 45, checkedAt: "2026-11-29T14:05:00.000Z" } })).toEqual({
      done: 45,
      total: 45,
      checkedAt: "2026-11-29T14:05:00.000Z",
    });
    expect(releaseRollout({ rollout: { done: 12, total: 45 } })).toEqual({ done: 12, total: 45, checkedAt: null });
    expect(releaseRollout({ rollout: { done: 3, total: 2 } })).toBeNull();
    expect(releaseRollout({ rollout: { done: 0, total: 0 } })).toBeNull();
    expect(releaseRollout({ rollout: { done: "45", total: 45 } })).toBeNull();
    expect(releaseRollout({ rollout: { done: 1.5, total: 4 } })).toBeNull();
    expect(releaseRollout({ rollout: { done: -1, total: 4 } })).toBeNull();
    expect(releaseRollout({ rollout: [45, 45] })).toBeNull();
    // The server refuses a time that is not one on write, so such a rollout never reads as one.
    expect(releaseRollout({ rollout: { done: 1, total: 4, checkedAt: "dün" } })).toBeNull();
    expect(releaseRollout({ rollout: { done: 1, total: 4, nodes: ["a"] } })).toBeNull();
    expect(releaseRollout({})).toBeNull();
    expect(releaseRollout(null)).toBeNull();
  });
});

describe("the creative and design queue", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const items = [
    creativeItem({ id: "a", stage: "brief", createdAt: "2026-11-25T09:00:00.000Z" }),
    creativeItem({ id: "b", stage: "draft", kind: "design", createdAt: "2026-11-18T09:00:00.000Z", latestVersionDecisionPending: true }),
    creativeItem({ id: "c", stage: "draft", createdAt: "2026-11-28T09:00:00.000Z", latestVersionDecisionPending: true }),
    // Out already: open, but no longer waiting in the line.
    creativeItem({ id: "d", stage: "live", createdAt: "2026-10-01T09:00:00.000Z" }),
    // Closed pieces are not open work.
    creativeItem({ id: "e", stage: "finished", createdAt: "2026-09-01T09:00:00.000Z" }),
    creativeItem({ id: "f", stage: "cancelled", createdAt: "2026-09-02T09:00:00.000Z", latestVersionDecisionPending: true }),
  ];

  it("counts open pieces by stage and kind, the ones waiting for a decision and the oldest in line", () => {
    const queue = creativeQueue(items, now);
    expect(queue.openCount).toBe(4);
    expect(queue.byKind).toEqual({ creative: 3, design: 1 });
    expect(queue.byStage).toEqual([
      { stage: "brief", count: 1 },
      { stage: "draft", count: 2 },
      { stage: "live", count: 1 },
    ]);
    expect(queue.decisionPending).toBe(2);
    expect(queue.oldestWaiting?.item.id).toBe("b");
    expect(queue.oldestWaiting?.days).toBe(12);
  });

  it("has no oldest piece when nothing waits", () => {
    const queue = creativeQueue([creativeItem({ id: "x", stage: "measuring" })], now);
    expect(queue.openCount).toBe(1);
    expect(queue.oldestWaiting).toBeNull();
    expect(creativeQueue([], now)).toEqual({ openCount: 0, byKind: { creative: 0, design: 0 }, byStage: [], decisionPending: 0, oldestWaiting: null });
    // A piece that entered the line today has waited 0 days.
    expect(creativeQueue([creativeItem({ id: "y", stage: "brief", createdAt: "2026-11-30T08:00:00.000Z" })], now).oldestWaiting?.days).toBe(0);
  });
});

describe("decisions waiting", () => {
  it("reads the room's, the company's and the viewer's counts from the Decision Center", () => {
    const counts = { mine: 2, all: 7, byDepartment: { yonetim: 3, pazarlama: 4 }, unrouted: 0 };
    expect(roomDecisionCounts(counts, "yonetim")).toEqual({ room: 3, company: 7, mine: 2 });
    expect(roomDecisionCounts(counts, "kreatif")).toEqual({ room: 0, company: 7, mine: 2 });
    // A room key that is also an object property name is still just a key.
    expect(roomDecisionCounts(counts, "constructor")).toEqual({ room: 0, company: 7, mine: 2 });
  });
});
