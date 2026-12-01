/**
 * Fork (finance, owner request 2026-11-30): a person asks the owners to connect a data source (doc/business-finance.md
 * §6.3.6, §7.6, §7.7, §10.5). "Bu tokenların girilme işini panelde direktif olarak yazalım. Nasıl girileceği
 * açıklansın. Projelerde zorunlu olmasın ama eklenmek istediğinde bildirilsin": connecting stays optional, the panel
 * explains each connection, and when someone wants one added the owners are told, with the same "Erişim ve güvenlik"
 * card an agent's request opens.
 *
 * - Who: a marketing decider (a person who decides the room that decides marketing). Owners connect a source themselves
 *   on Finans › Kaynaklar, so their request is refused with 403 `business_finance_forbidden` and a message that says
 *   so; every other person gets the same 403. Agents keep their own route rules and opener (`openConnectionRequestCard`
 *   in `decision-cards.ts`), unchanged.
 * - What: `{ service, projectId?, reason? }` (`businessConnectionAskSchema`). Without a product the request is for the
 *   company (the owner picks the product in "Kaynak ekle"); the note is the person's own words.
 * - One open request per company, service and product (a request without a product is its own subject): a second one
 *   answers 409 `connection_request_open` with the open link's id, as the module does for every duplicate card. A named
 *   product whose source of that service is connected answers 409 `source_already_connected`; a request without a
 *   product is never refused for another product's working source (it may be about a product still without one).
 * - The card goes to the active owners (`openFinanceDecisionCard`, category `access_security`), names the person, the
 *   service and the product, and points to the guide; approving it keeps today's behaviour per service
 *   (`ensureRequestedSource` in `decision-hook.ts`): a named Adapty or Apple Ads product gets its source, AppsFlyer (its
 *   app id) and a request without a product get none.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { aiAccountHosts, businessDataSources, businessDecisionLinks, projects } from "@paperclipai/db";
import {
  BUSINESS_SOURCE_SERVICES,
  isBusinessSourceServiceCreatable,
  type BusinessCardOpenedResult,
  type BusinessConnectionAskBody,
} from "@paperclipai/shared";
import { financeError, type FinanceViewer } from "./access.js";
import { connectionRequestCardTexts } from "./card-texts.js";
import { connectionFlowOf, openFinanceDecisionCard, type FinanceCardActor } from "./decision-cards.js";
import { userName } from "./decision-numbers.js";
import type { FinanceDbExecutor } from "./sources.js";

/**
 * The people who may ask (§5.2): marketing deciders. Owners are told to connect the source themselves (Turkish, as
 * owner-facing refusals are); everyone else gets the plain refusal. Both are 403 `business_finance_forbidden`.
 */
export function requireConnectionAsker(viewer: FinanceViewer): Extract<FinanceViewer, { role: "marketing_decider" }> {
  if (viewer.role === "marketing_decider") return viewer;
  if (viewer.role === "owner") {
    throw financeError(
      "business_finance_forbidden",
      "Şirketin sahibi kaynağı Finans › Kaynaklar'dan kendisi bağlar; bağlantı isteğini pazarlama kararlarını verenler açar.",
    );
  }
  throw financeError("business_finance_forbidden", "Only marketing deciders and authorized agents ask for a connection");
}

interface AskedSource {
  id: string;
  projectId: string | null;
  connectionStatus: string;
  deviceId: string | null;
}

/**
 * The product's live source of the service (one per service and product); none for a request without a product. Fork
 * (finance) DigitalOcean (doc §8.11): a company-wide service (one source per company) is looked up whatever the product.
 */
async function askedSources(executor: FinanceDbExecutor, companyId: string, service: string, projectId: string | null): Promise<AskedSource[]> {
  const companyWide = (BUSINESS_SOURCE_SERVICES as Record<string, { perProduct: boolean } | undefined>)[service]?.perProduct === false;
  if (!projectId && !companyWide) return [];
  return executor
    .select({
      id: businessDataSources.id,
      projectId: businessDataSources.projectId,
      connectionStatus: businessDataSources.connectionStatus,
      deviceId: businessDataSources.deviceId,
    })
    .from(businessDataSources)
    .where(
      and(
        eq(businessDataSources.companyId, companyId),
        eq(businessDataSources.service, service),
        ...(companyWide ? [] : [eq(businessDataSources.projectId, projectId as string)]),
        isNull(businessDataSources.archivedAt),
      ),
    );
}

function refuseConnected(sources: readonly AskedSource[]): void {
  const connected = sources.find((source) => source.connectionStatus === "connected");
  if (connected) throw financeError("source_already_connected", "This service is already connected", { sourceId: connected.id });
}

/**
 * `POST /connection-requests` from a marketing decider (the route checked the role, the module switch and the body,
 * and settled the company's cards). Opens the owners' "Erişim ve güvenlik" card in one transaction, as every finance
 * card does (§10.1).
 */
export async function openPersonConnectionRequestCard(
  db: Db,
  input: { companyId: string; actor: FinanceCardActor; body: BusinessConnectionAskBody; now: Date },
): Promise<BusinessCardOpenedResult> {
  const { companyId, body, now } = input;
  const userId = input.actor.userId as string;
  if (!isBusinessSourceServiceCreatable(body.service)) {
    throw financeError("service_not_available", "This service cannot be connected in this phase");
  }
  const reason = body.reason && body.reason.length > 0 ? body.reason : null;
  let project: { id: string; name: string } | null = null;
  if (body.projectId) {
    const [row] = await db
      .select({ id: projects.id, companyId: projects.companyId, name: projects.name })
      .from(projects)
      .where(eq(projects.id, body.projectId));
    if (!row) throw financeError("not_found", "Project not found");
    if (row.companyId !== companyId) throw financeError("link_not_in_company", "The project belongs to another company");
    project = { id: row.id, name: row.name };
  }
  const projectId = project?.id ?? null;
  refuseConnected(await askedSources(db, companyId, body.service, projectId));
  const flow = connectionFlowOf(body.service);
  const opened = await openFinanceDecisionCard(db, {
    companyId,
    kind: "connection_request",
    category: "access_security",
    actor: input.actor,
    now,
    // The agents' lock key for a named product, so a person and an agent asking for the same thing wait for each other.
    lockKeys: [`paperclip:business-finance:connection_request:${companyId}:${body.service}:${projectId ?? "company"}`],
    duplicate: { code: "connection_request_open", message: "A connection request for this service and product is already open" },
    prepare: async (tx) => {
      const [open] = await tx
        .select({ id: businessDecisionLinks.id })
        .from(businessDecisionLinks)
        .where(
          and(
            eq(businessDecisionLinks.companyId, companyId),
            eq(businessDecisionLinks.kind, "connection_request"),
            eq(businessDecisionLinks.requestedService, body.service),
            projectId ? eq(businessDecisionLinks.requestedProjectId, projectId) : isNull(businessDecisionLinks.requestedProjectId),
            eq(businessDecisionLinks.state, "open"),
          ),
        );
      if (open) {
        throw financeError("connection_request_open", "A connection request for this service and product is already open", { linkId: open.id });
      }
      const current = await askedSources(tx, companyId, body.service, projectId);
      refuseConnected(current);
      const own = current[0] ?? null;
      let deviceName: string | null = null;
      if (flow === "device_setup" && own?.deviceId) {
        const [host] = await tx.select({ name: aiAccountHosts.name }).from(aiAccountHosts).where(eq(aiAccountHosts.id, own.deviceId));
        deviceName = host?.name ?? null;
      }
      const texts = connectionRequestCardTexts({
        service: body.service,
        productName: project?.name ?? null,
        flow,
        deviceName,
        reason,
        requesterName: await userName(tx, userId),
        existingSourceState: own?.connectionStatus ?? null,
        requester: "person",
      });
      return {
        link: { sourceId: own?.id ?? null, requestedService: body.service, requestedProjectId: projectId, details: { flow, deviceName } },
        texts,
        projectId,
        result: null,
        activity: (linkId: string) => ({
          action: "business_finance.connection_requested",
          entityType: "business_decision_link",
          entityId: linkId,
          details: { linkId, service: body.service, projectId },
        }),
      };
    },
  });
  return { link: { id: opened.link.id, interactionId: opened.link.interactionId }, issue: opened.issue };
}
