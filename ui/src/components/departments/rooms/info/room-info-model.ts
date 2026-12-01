/**
 * Fork (room info, owner decision 2026-11-30): the rules of the room page's "Bilgiler" tab, kept free of React so every
 * room, role and state can be tested. Which blocks a room shows is read from the room's own data (its decision
 * categories and products), and every figure comes from an existing API under that API's own role rules, so the same
 * code serves every company:
 *
 * - the room that decides marketing: its data sources ("Bağlantılar ve veriler"): Finans `GET /sources` for owners, the
 *   `sources` list of `GET /returns` (and, since 2026-11-30, the AppsFlyer sources of `GET /attribution`) for marketing
 *   deciders, and the last 30 days of each source from `GET /entries` totals for owners (the ledger is theirs only);
 *   every marketing service the company has not connected is an optional connection (owner request 2026-11-30:
 *   "İsteğe bağlı · bağlı değil", never "Eksik"), which owners connect and marketing deciders ask the owners for;
 * - a room with products: each product's live version and next release (`GET /roadmap`);
 * - a room that decides creative or design work: the open pieces of the creative pipeline (`GET /creative-items`);
 * - the management room: this month's profit and loss (Finans `GET /summary`, owners only) and the decisions waiting
 *   (the Decision Center's counts).
 */
import {
  BUSINESS_CREATABLE_SOURCE_SERVICES,
  BUSINESS_SOURCE_SERVICES,
  CREATIVE_CLOSED_STAGES,
  CREATIVE_STAGES,
  addDays,
  compareCents,
  releaseRollout as sharedReleaseRollout,
  type BusinessDay,
  type BusinessAttributionView,
  type BusinessConnectionAskBody,
  type BusinessEntriesQueryInput,
  type BusinessEntriesResponse,
  type BusinessFinanceAccess,
  type BusinessReturnsView,
  type BusinessSourceDisplayStatus,
  type BusinessSourceMode,
  type BusinessSourceView,
  type CreativeItemSummary,
  type CreativeStage,
  type DecisionCenterResponse,
  type DepartmentSummary,
  type RoadmapItemSummary,
} from "@paperclipai/shared";
import { connectionGuide, marketingGuideServices } from "../../finance/connection-guides";
import { financeAddSourceParam, financeAddSourcePath, seesFinance, sourceFlowPath } from "../../finance/finance-model";
import { decidesCreativeWork, handlesMarketing, sortOpenItemsByNextDate } from "../room-helpers";

// ---------------------------------------------------------------------------
// Which blocks a room shows
// ---------------------------------------------------------------------------

export const ROOM_INFO_BLOCKS = ["connections", "releases", "creative", "management"] as const;
export type RoomInfoBlock = (typeof ROOM_INFO_BLOCKS)[number];

type InfoRoom = Pick<DepartmentSummary, "id" | "categories" | "projects"> & { archivedAt?: string | null };

/**
 * The management room: the room that decides `budget` (the company's money, so its profit and loss belongs there);
 * in a company where no room decides money, the room that decides `strategy` (the room the fork's "ask the
 * coordinator" already treats as management, `resolveCoordinatorAgent`). A category is routed to one room
 * (`categoryRoutes`), so there is at most one; an archived room never counts.
 */
export function managementRoomId(rooms: readonly InfoRoom[]): string | null {
  const live = rooms.filter((room) => !room.archivedAt);
  const room = live.find((entry) => entry.categories.includes("budget")) ?? live.find((entry) => entry.categories.includes("strategy"));
  return room?.id ?? null;
}

/** The blocks of a room's "Bilgiler" tab, in a fixed order; empty when the room matches none. */
export function roomInfoBlocks(room: InfoRoom, rooms: readonly InfoRoom[]): RoomInfoBlock[] {
  const blocks: RoomInfoBlock[] = [];
  if (handlesMarketing(room)) blocks.push("connections");
  if (room.projects.length > 0) blocks.push("releases");
  if (decidesCreativeWork(room)) blocks.push("creative");
  if (!room.archivedAt && managementRoomId(rooms) === room.id) blocks.push("management");
  return blocks;
}

/** Blocks that read Finans; only they ask for the viewer's Finans access. */
export function blocksReadFinance(blocks: readonly RoomInfoBlock[]): boolean {
  return blocks.includes("connections") || blocks.includes("management");
}

// ---------------------------------------------------------------------------
// Who reads what of Finans
// ---------------------------------------------------------------------------

/**
 * What a viewer may read of Finans here (`GET /access`, the server's own rules): an owner everything, also while Finans
 * is off (owner routes answer then too); a marketing decider budgets and returns while Finans is on, "off" otherwise
 * (the server answers 409 `business_finance_disabled`); everyone else nothing (403).
 */
export type RoomFinanceViewer = "owner" | "decider" | "off" | "noAccess";

export function roomFinanceViewer(access: Pick<BusinessFinanceAccess, "enabled" | "role">): RoomFinanceViewer {
  // Finans's own rule of who sees it (owners and marketing deciders, `seesFinance`).
  if (!seesFinance(access.role)) return "noAccess";
  if (access.role === "owner") return "owner";
  return access.enabled ? "decider" : "off";
}

/** A refused Finans read that says why the figures are not shown (not a failure): Finans is off, or the role may not. */
export function financeRefusal(code: string | null): "off" | "noAccess" | null {
  if (code === "business_finance_disabled") return "off";
  if (code === "business_finance_forbidden" || code === "business_finance_owner_required") return "noAccess";
  return null;
}

/** Finans pages the connections block links to. Kampanyalar is Getiri's campaign list (`?mapping=1`). */
export const ROOM_INFO_FINANCE_LINKS = {
  returns: "/finance/returns",
  campaigns: "/finance/returns?mapping=1",
  sources: "/finance/sources",
  overview: "/finance/overview",
} as const;
export type RoomInfoFinanceLink = keyof typeof ROOM_INFO_FINANCE_LINKS;

type LinkAccess = Pick<BusinessFinanceAccess, "enabled" | "role" | "features"> & { can: Pick<BusinessFinanceAccess["can"], "mapCampaigns"> };

/**
 * The Finans pages a viewer may open from the marketing room: Getiri for owners and marketing deciders once returns
 * have shipped (a decider only while Finans is on), Kampanyalar for those who may map campaigns, Kaynaklar for owners.
 */
export function connectionLinks(access: LinkAccess): RoomInfoFinanceLink[] {
  const viewer = roomFinanceViewer(access);
  const links: RoomInfoFinanceLink[] = [];
  if ((viewer === "owner" || viewer === "decider") && access.features.returns === true) {
    links.push("returns");
    if (access.can.mapCampaigns) links.push("campaigns");
  }
  if (viewer === "owner") links.push("sources");
  return links;
}

// ---------------------------------------------------------------------------
// The marketing room's data sources
// ---------------------------------------------------------------------------

/** How a source's data arrives: Paperclip pulls it on the server, or the app's own Mac sends it (never a shared server). */
export type RoomSourceWay = "server" | "mac";

/**
 * Fork (room info, owner request 2026-11-30): a marketing connection the company may add. It is optional: its card is
 * neutral ("İsteğe bağlı · bağlı değil"), never a warning, and carries the service's "Nasıl bağlanır?" guide.
 */
export interface RoomOptionalConnection {
  /** Finans can add the service in this build (`BUSINESS_CREATABLE_SOURCE_SERVICES`). */
  offered: boolean;
  /** Where an owner's "Bağla" goes: the source's own flow, or Kaynaklar's "Kaynak ekle" on the service; null when not offered. */
  connectPath: string | null;
}

export interface RoomSourceCard {
  /** The source's id, or `optional:<service>` for a marketing service the company has no source of. */
  key: string;
  sourceId: string | null;
  /** The Finans service key; null when the viewer cannot tell it (a decider's source with an owner-typed name). */
  service: string | null;
  /** The service's name ("Adapty"), else the source's own name. */
  title: string;
  product: string | null;
  /** The product's id when the viewer's read names it (a decider's request then names the product); else null. */
  projectId: string | null;
  way: RoomSourceWay | null;
  status: BusinessSourceDisplayStatus;
  lastDataDay: BusinessDay | null;
  /** Owners, server pull: whether the key is in the vault; null otherwise. */
  keyInVault: boolean | null;
  /** Owners, device push: the Mac that sends; null otherwise. */
  deviceName: string | null;
  /** Not connected and optional: a service the company has no source of, or a source of a guided service never connected. */
  optional: RoomOptionalConnection | null;
}

const AUTOMATIC_MODES: readonly string[] = ["server_pull", "device_push"] satisfies readonly BusinessSourceMode[];
const SERVICES = BUSINESS_SOURCE_SERVICES as Readonly<Record<string, { mode: BusinessSourceMode; tr: string } | undefined>>;

function serviceMeta(service: string): { mode: BusinessSourceMode; tr: string } | null {
  return Object.prototype.hasOwnProperty.call(SERVICES, service) ? (SERVICES[service] ?? null) : null;
}

export function sourceWay(mode: string | null | undefined): RoomSourceWay | null {
  if (mode === "server_pull") return "server";
  if (mode === "device_push") return "mac";
  return null;
}

function compareCards(a: RoomSourceCard, b: RoomSourceCard): number {
  return (
    a.title.localeCompare(b.title, "tr")
    || (a.product ?? "").localeCompare(b.product ?? "", "tr")
    || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

/** A source that is not connected, of a service with a guide, reads as an optional connection (owner request 2026-11-30). */
function optionalSource(service: string | null, status: BusinessSourceDisplayStatus, connectPath: string | null): RoomOptionalConnection | null {
  if (status !== "not_connected" || !connectionGuide(service)) return null;
  return { offered: true, connectPath };
}

/**
 * An owner's cards: every automatic source of `GET /sources` (server pull and device push; typed-in and Paperclip's own
 * sources are not marketing data), by service and product. A service this build does not name yet keeps the source's
 * own name, so a source Finans adds later shows without a change here. A source never connected is an optional
 * connection whose "Bağla" opens its own flow.
 */
export function ownerSourceCards(sources: readonly BusinessSourceView[]): RoomSourceCard[] {
  return sources
    // Fork (finance) AdMob and DigitalOcean (2026-12-01): company money outside marketing (in-app ad income, server
    // cost; their guides say `marketing: false`) stays off the marketing room.
    .filter((source) => AUTOMATIC_MODES.includes(source.mode) && connectionGuide(source.service)?.marketing !== false)
    .map((source) => ({
      key: source.id,
      sourceId: source.id,
      service: source.service,
      title: serviceMeta(source.service)?.tr ?? source.name,
      product: source.projectName,
      projectId: source.projectId,
      way: sourceWay(source.mode),
      status: source.displayStatus,
      lastDataDay: source.lastDataDay,
      keyInVault: source.mode === "server_pull" ? source.secret?.configured === true : null,
      deviceName: source.mode === "device_push" ? (source.device?.deviceName ?? null) : null,
      optional: optionalSource(source.service, source.displayStatus, sourceFlowPath(source)),
    }))
    .sort(compareCards);
}

/**
 * The service and product of a source name the server wrote: "<service> · <product>" when the owner typed no name, and
 * "<service>" alone for a product the viewer may not read (how `GET /returns` names it for a non-owner). An owner-typed
 * name tells neither: null.
 */
export function readSourceName(name: string): { service: string; product: string | null } | null {
  for (const [service, meta] of Object.entries(SERVICES)) {
    if (!meta || !AUTOMATIC_MODES.includes(meta.mode)) continue;
    if (name === meta.tr) return { service, product: null };
    const prefix = `${meta.tr} · `;
    if (name.startsWith(prefix) && name.length > prefix.length) return { service, product: name.slice(prefix.length) };
  }
  return null;
}

/**
 * A marketing decider's cards: the automatic sources `GET /returns` lists (the source routes are owner-only), with their
 * status and last data day; the service, product and way are read back from the server's own naming when it named the
 * source.
 */
export function deciderSourceCards(sources: readonly BusinessReturnsView["sources"][number][]): RoomSourceCard[] {
  return sources
    .map((source) => {
      const read = readSourceName(source.name);
      const meta = read ? serviceMeta(read.service) : null;
      return {
        key: source.sourceId,
        sourceId: source.sourceId,
        service: read?.service ?? null,
        title: meta?.tr ?? source.name,
        product: read?.product ?? null,
        projectId: null,
        way: sourceWay(meta?.mode),
        status: source.displayStatus,
        lastDataDay: source.lastDataDay,
        keyInVault: null,
        deviceName: null,
        optional: optionalSource(read?.service ?? null, source.displayStatus, null),
      };
    })
    .sort(compareCards);
}

/**
 * Fork (room info, owner request 2026-11-30): a marketing decider's AppsFlyer cards. Getiri lists only the sources that
 * carry money, so the AppsFlyer sources come from `GET /attribution` (the same readers): status, last day and product
 * (its name only where the decider may read it, from `products`, never from the source's stored name).
 */
export function deciderAppsflyerCards(view: Pick<BusinessAttributionView, "sources" | "products">): RoomSourceCard[] {
  return view.sources
    .map((source) => ({
      key: source.sourceId,
      sourceId: source.sourceId,
      service: "appsflyer",
      title: serviceMeta("appsflyer")?.tr ?? "AppsFlyer",
      product: view.products.find((product) => product.sourceId === source.sourceId)?.projectName ?? null,
      projectId: source.projectId,
      way: "server" as const,
      status: source.displayStatus,
      lastDataDay: source.lastDataDay,
      keyInVault: null,
      deviceName: null,
      optional: optionalSource("appsflyer", source.displayStatus, null),
    }))
    .sort(compareCards);
}

/**
 * Fork (room info, owner request 2026-11-30, replacing the "Eksik" cards): an "İsteğe bağlı · bağlı değil" card for each
 * marketing service with a connection guide (`marketingGuideServices`: Adapty, Apple Ads, AppsFlyer) that the company
 * has no source of. Connecting stays optional: nothing here is missing or a warning. Owners get "Bağla" to Kaynaklar's
 * "Kaynak ekle" on that service while Finans can add it. Nothing is claimed while a card's service is unknown (a
 * decider's source with an owner-typed name could be any of them).
 */
export function optionalServiceCards(
  cards: readonly RoomSourceCard[],
  creatable: readonly string[] = BUSINESS_CREATABLE_SOURCE_SERVICES,
  services: readonly string[] = marketingGuideServices(),
): RoomSourceCard[] {
  if (cards.some((card) => card.service === null)) return [];
  return services
    .filter((service) => !cards.some((card) => card.service === service))
    .map((service) => {
      const meta = serviceMeta(service);
      const offered = creatable.includes(service);
      const addable = financeAddSourceParam(service);
      return {
        key: `optional:${service}`,
        sourceId: null,
        service,
        title: meta?.tr ?? service,
        product: null,
        projectId: null,
        way: sourceWay(meta?.mode),
        status: "not_connected" as const,
        lastDataDay: null,
        keyInVault: null,
        deviceName: null,
        optional: { offered, connectPath: offered && addable ? financeAddSourcePath(addable) : null },
      };
    });
}

/** What a viewer may do on an optional connection: owners connect it, marketing deciders ask the owners (§7.7). */
export function roomConnectionAction(viewer: RoomFinanceViewer): "connect" | "ask" | null {
  if (viewer === "owner") return "connect";
  if (viewer === "decider") return "ask";
  return null;
}

/** `POST /connection-requests` of a decider's ask: the service, and the product when the viewer's read names it. */
export function roomAskBody(card: Pick<RoomSourceCard, "service" | "projectId">): BusinessConnectionAskBody | null {
  const service = financeAddSourceParam(card.service);
  if (!service) return null;
  return card.projectId ? { service, projectId: card.projectId } : { service };
}

/**
 * "Bağlanmasını iste" after the request: asked (the owners got the card), already open (409 `connection_request_open`,
 * someone asked before: said as done, not as a failure), connected meanwhile (409 `source_already_connected`), or failed.
 */
export type RoomAskState = "idle" | "pending" | "asked" | "open" | "connected" | "error";

export function roomAskState(status: "idle" | "pending" | "success" | "error", code: string | null): RoomAskState {
  if (status === "success") return "asked";
  if (status === "pending") return "pending";
  if (status === "idle") return "idle";
  if (code === "connection_request_open") return "open";
  if (code === "source_already_connected") return "connected";
  return "error";
}

/** "Son 30 gün": the last complete day of the finance time zone (`asOfDay`) and the days before it. */
export const ROOM_FIGURE_DAYS = 30;

export function figureWindow(asOfDay: BusinessDay, days: number = ROOM_FIGURE_DAYS): { from: BusinessDay; to: BusinessDay } {
  return { from: addDays(asOfDay, 1 - days), to: asOfDay };
}

/** The `GET /entries` query of one source's window: only its totals are read (one row, no agent cost rows). */
export function sourceFigureQuery(sourceId: string, window: { from: BusinessDay; to: BusinessDay }): BusinessEntriesQueryInput {
  return { sourceId, from: window.from, to: window.to, limit: 1, includeAgentCost: "false" };
}

export interface RoomFigureLine {
  kind: "income" | "expense";
  cents: string;
}

/** A source's income and spend in the window, from the `GET /entries` totals; empty when nothing came. */
export function sourceFigureLines(totals: Pick<BusinessEntriesResponse["totals"], "incomeCents" | "expenseCents">): RoomFigureLine[] {
  const lines: RoomFigureLine[] = [];
  if (compareCents(totals.incomeCents, "0") !== 0) lines.push({ kind: "income", cents: totals.incomeCents });
  if (compareCents(totals.expenseCents, "0") !== 0) lines.push({ kind: "expense", cents: totals.expenseCents });
  return lines;
}

// ---------------------------------------------------------------------------
// Product releases
// ---------------------------------------------------------------------------

export interface ReleaseRollout {
  done: number;
  total: number;
  checkedAt: string | null;
}

/**
 * `metadata.rollout` of a release ({ done, total, checkedAt }: how many servers already run it), read with the shared
 * rule the server validates on write (`releaseRollout` in packages/shared): anything else reads as none.
 */
export function releaseRollout(metadata: unknown): ReleaseRollout | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const rollout = sharedReleaseRollout(metadata as Record<string, unknown>);
  return rollout ? { done: rollout.done, total: rollout.total, checkedAt: rollout.checkedAt ?? null } : null;
}

/** When a released version went out: the moment it was marked released, else its target day, else when it was made. */
function releasedAt(item: Pick<RoadmapItemSummary, "completedAt" | "targetDate" | "createdAt">): string {
  return item.completedAt ?? item.targetDate ?? item.createdAt;
}

/** The live version: the newest release with status `released`. */
export function liveRelease(items: readonly RoadmapItemSummary[]): RoadmapItemSummary | null {
  const released = items.filter((item) => item.kind === "release" && item.status === "released" && !item.archivedAt);
  released.sort((a, b) => releasedAt(b).localeCompare(releasedAt(a)) || b.createdAt.localeCompare(a.createdAt));
  return released[0] ?? null;
}

/** The next release: the open release whose target day comes first (a missed one first of all), an undated one last. */
export function nextRelease(items: readonly RoadmapItemSummary[]): RoadmapItemSummary | null {
  return sortOpenItemsByNextDate(items.filter((item) => item.kind === "release"))[0] ?? null;
}

export interface ProductReleases {
  project: { id: string; name: string };
  live: RoadmapItemSummary | null;
  next: RoadmapItemSummary | null;
}

/** Each product of the room, in the room's order, with its live version and its next release. */
export function productReleases(
  projects: readonly { id: string; name: string }[],
  items: readonly RoadmapItemSummary[],
): ProductReleases[] {
  return projects.map((project) => {
    const releases = items.filter((item) => item.kind === "release" && item.projectId === project.id);
    return { project: { id: project.id, name: project.name }, live: liveRelease(releases), next: nextRelease(releases) };
  });
}

// ---------------------------------------------------------------------------
// The creative and design queue
// ---------------------------------------------------------------------------

/** Stages a piece waits in before it goes out: being made, or made and waiting to be published or built. */
export const CREATIVE_QUEUE_STAGES: readonly CreativeStage[] = ["brief", "script", "draft", "revision", "final"];

export interface CreativeQueue {
  openCount: number;
  byKind: { creative: number; design: number };
  /** Open pieces per stage, in the pipeline's stage order; stages without a piece are left out. */
  byStage: Array<{ stage: CreativeStage; count: number }>;
  /** Open pieces whose newest version waits for a decision. */
  decisionPending: number;
  /** The piece that entered the line first and has not gone out yet, with the whole days since. */
  oldestWaiting: { item: CreativeItemSummary; days: number } | null;
}

function wholeDaysSince(iso: string, now: Date): number {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return 0;
  return Math.max(0, Math.floor((now.getTime() - time) / 86_400_000));
}

/** The open pieces of the creative pipeline (closed ones: stopped, finished, cancelled are left out). */
export function creativeQueue(items: readonly CreativeItemSummary[], now: Date): CreativeQueue {
  const open = items.filter((item) => !CREATIVE_CLOSED_STAGES.includes(item.stage));
  const waiting = open
    .filter((item) => CREATIVE_QUEUE_STAGES.includes(item.stage))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const oldest = waiting[0] ?? null;
  return {
    openCount: open.length,
    byKind: {
      creative: open.filter((item) => item.kind === "creative").length,
      design: open.filter((item) => item.kind === "design").length,
    },
    byStage: CREATIVE_STAGES.map((stage) => ({ stage, count: open.filter((item) => item.stage === stage).length })).filter(
      (entry) => entry.count > 0,
    ),
    decisionPending: open.filter((item) => item.latestVersionDecisionPending).length,
    oldestWaiting: oldest ? { item: oldest, days: wholeDaysSince(oldest.createdAt, now) } : null,
  };
}

// ---------------------------------------------------------------------------
// Decisions waiting (management)
// ---------------------------------------------------------------------------

export interface RoomDecisionCounts {
  /** Waiting in this room. */
  room: number;
  /** Waiting in the company: every open decision the viewer may read. */
  company: number;
  /** Waiting for the viewer. */
  mine: number;
}

/** The Decision Center's own counts (`GET /decision-center` `counts`, keyed by room key). */
export function roomDecisionCounts(counts: DecisionCenterResponse["counts"], roomKey: string): RoomDecisionCounts {
  const room = Object.prototype.hasOwnProperty.call(counts.byDepartment, roomKey) ? counts.byDepartment[roomKey] : 0;
  return { room: typeof room === "number" ? room : 0, company: counts.all, mine: counts.mine };
}
