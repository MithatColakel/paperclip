import { useMemo, type ReactNode } from "react";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { AttributionTable } from "../../finance/AttributionTable";
import type { BusinessReturnsView } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../../api/business-finance";
import type { BusinessFinanceAccessState } from "../../../../hooks/useBusinessFinanceAccess";
import { useForkTranslation } from "../../../../i18n";
import { queryKeys } from "../../../../lib/queryKeys";
import { ConnectionGuideDisclosure } from "../../finance/ConnectionGuide";
import { ErrorNote, FinancePill, SourceStatusPill } from "../../finance/FinanceBits";
import { FinanceOffNotice } from "../../finance/FinanceOffNotice";
import { MoneyTile } from "../../finance/MoneyTabBits";
import { marketingGuideServices } from "../../finance/connection-guides";
import { financeErrorCode, financeErrorText } from "../../finance/finance-errors";
import { financeOffForOwner } from "../../finance/finance-model";
import { useOverviewFormat } from "../../finance/overview-format";
import { SectionError } from "../SectionError";
import { InfoField, InfoNote, InfoSection, type InfoLink } from "./RoomInfoBits";
import {
  ROOM_INFO_FINANCE_LINKS,
  connectionLinks,
  deciderAppsflyerCards,
  deciderSourceCards,
  figureWindow,
  financeRefusal,
  optionalServiceCards,
  ownerSourceCards,
  roomAskBody,
  roomAskState,
  roomConnectionAction,
  roomFinanceViewer,
  sourceFigureLines,
  sourceFigureQuery,
  type RoomFigureLine,
  type RoomSourceCard,
} from "./room-info-model";

type FigureState = { kind: "loading" } | { kind: "error"; retry: () => void } | { kind: "ready"; lines: RoomFigureLine[] };

function FigureText({ figures }: { figures: FigureState }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  if (figures.kind === "loading") return <>{t("roomInfo.loading")}</>;
  if (figures.kind === "error") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span>{t("roomInfo.connections.figuresError")}</span>
        <Button type="button" variant="outline" size="sm" onClick={figures.retry}>
          {t("common.retry")}
        </Button>
      </span>
    );
  }
  if (figures.lines.length === 0) return <>{t("roomInfo.connections.figuresNone")}</>;
  return <>{figures.lines.map((line) => t(`roomInfo.connections.${line.kind}`, { amount: fmt.money(line.cents) })).join(" · ")}</>;
}

type ConnectionAction = "connect" | "ask" | null;

/**
 * Fork (room info, owner request 2026-11-30): "Bağlanmasını iste" of a marketing decider: asks the company's owners with
 * the "Erişim ve güvenlik" card (`POST /connection-requests`). Asked, already asked by someone, or connected meanwhile is
 * said as a plain status; a failure says why and offers the button again.
 */
function AskConnection({ companyId, card }: { companyId: string; card: RoomSourceCard }) {
  const { t } = useForkTranslation();
  const body = roomAskBody(card);
  const ask = useMutation({
    mutationFn: () => businessFinanceApi.requestConnection(companyId, body!),
  });
  if (!body) return null;
  const state = roomAskState(ask.status, ask.isError ? financeErrorCode(ask.error) : null);
  if (state === "asked" || state === "open" || state === "connected") {
    return (
      <p role="status" data-room-info-ask={state} className="text-sm leading-relaxed text-foreground">
        {t(`roomInfo.connections.optional.${state}`)}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-room-info-ask={state}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        disabled={state === "pending"}
        aria-label={t("roomInfo.connections.optional.askLabel", { service: card.title })}
        onClick={() => ask.mutate()}
      >
        {state === "pending" ? t("roomInfo.connections.optional.asking") : t("roomInfo.connections.optional.ask")}
      </Button>
      {state === "error" ? <ErrorNote>{t("roomInfo.connections.optional.askError", { reason: financeErrorText(ask.error, t) })}</ErrorNote> : null}
    </div>
  );
}

/**
 * Fork (room info, owner request 2026-11-30): what an optional connection's card says and offers: that connecting is
 * optional, the service's "Nasıl bağlanır?" guide, and "Bağla" (owners) or "Bağlanmasını iste" (marketing deciders).
 */
function OptionalConnection({ companyId, card, action }: { companyId: string; card: RoomSourceCard; action: ConnectionAction }) {
  const { t } = useForkTranslation();
  const optional = card.optional;
  if (!optional) return null;
  return (
    <div className="flex flex-col gap-3" data-room-info-optional-connection="">
      <p className="text-sm leading-relaxed text-foreground">
        {t(optional.offered ? "roomInfo.connections.optional.text" : "roomInfo.connections.optional.notOffered", { service: card.title })}
      </p>
      {optional.offered ? <ConnectionGuideDisclosure service={card.service} /> : null}
      {optional.offered && action === "connect" && optional.connectPath ? (
        <Button asChild variant="outline" size="sm" className="self-start">
          <Link to={optional.connectPath} data-room-info-connect="" aria-label={t("roomInfo.connections.optional.connectLabel", { service: card.title })}>
            {t("roomInfo.connections.optional.connect")}
          </Link>
        </Button>
      ) : null}
      {optional.offered && action === "ask" ? <AskConnection companyId={companyId} card={card} /> : null}
    </div>
  );
}

/** One data source: service, product, how its data arrives, status, last data day and (owners) its last 30 days. */
function SourceInfoCard({
  companyId,
  card,
  figures,
  range,
  action,
}: {
  companyId: string;
  card: RoomSourceCard;
  figures: FigureState | null;
  range: string | null;
  action: ConnectionAction;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  let way: string | null = null;
  if (card.way === "server") {
    const key = card.keyInVault === null ? null : t(card.keyInVault ? "finance.card.key.vault" : "finance.card.key.missing");
    way = [t("roomInfo.connections.ways.server"), key].filter(Boolean).join(" · ");
  } else if (card.way === "mac") {
    way = card.deviceName ? t("roomInfo.connections.ways.macNamed", { device: card.deviceName }) : t("roomInfo.connections.ways.mac");
  }
  return (
    <li data-room-info-source={card.key} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 text-sm font-semibold text-foreground wrap-anywhere">{card.title}</h3>
        {card.optional ? (
          // An optional connection is neutral: never a warning, a red state or a count (owner request 2026-11-30).
          <FinancePill tone="neutral" data-room-info-optional="">
            {t("roomInfo.connections.optional.pill")}
          </FinancePill>
        ) : (
          <SourceStatusPill status={card.status} />
        )}
      </div>
      <dl className="flex flex-col gap-2">
        {card.product ? <InfoField label={t("roomInfo.connections.product")}>{card.product}</InfoField> : null}
        {way ? <InfoField label={t("roomInfo.connections.way")}>{way}</InfoField> : null}
        {card.sourceId === null ? null : (
          <InfoField label={t("roomInfo.connections.lastDay")}>
            {card.lastDataDay ? fmt.day(card.lastDataDay) : t("roomInfo.connections.noData")}
          </InfoField>
        )}
        {figures && range ? (
          <InfoField label={t("roomInfo.connections.figures", { range })}>
            <FigureText figures={figures} />
          </InfoField>
        ) : null}
      </dl>
      <OptionalConnection companyId={companyId} card={card} action={action} />
    </li>
  );
}

/** What readers of Getiri see of it: the month's ad spend and what each 1 $ brought back in 30 days (Getiri's own tiles). */
function ReturnsTiles({ returns }: { returns: BusinessReturnsView }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const { summary } = returns;
  return (
    <div role="group" aria-label={t("financeReturns.tiles.label")} data-room-info-returns="" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <MoneyTile
        tileKey="room-info-ad-spend"
        label={t("financeReturns.tiles.adSpend", { month: fmt.monthName(returns.month) })}
        value={fmt.money(summary.adSpendCents)}
        note={t("financeReturns.tiles.adCampaigns", { count: summary.adCampaignCount })}
      />
      <MoneyTile
        tileKey="room-info-ad-return30"
        label={t("financeReturns.tiles.adReturn30")}
        value={summary.adReturn30 === null ? "—" : t("financeReturns.tiles.brought", { ratio: fmt.ratio(summary.adReturn30) })}
        note={summary.adReturn30 === null ? t("financeReturns.tiles.adReturn30None") : t("financeReturns.tiles.adReturn30Note")}
      />
    </div>
  );
}

/** Fork (room info), 2026-11-30: AppsFlyer's own figures show once the company has an AppsFlyer source. */
function hasAppsflyerSource(cards: readonly RoomSourceCard[]): boolean {
  return cards.some((card) => card.service === "appsflyer");
}

function SourceCards({
  companyId,
  cards,
  figuresOf,
  range,
  action,
  unknownServices = [],
}: {
  companyId: string;
  cards: readonly RoomSourceCard[];
  figuresOf: (card: RoomSourceCard) => FigureState | null;
  range: string | null;
  action: ConnectionAction;
  /** Services whose sources could not be read: no optional card is claimed for them. */
  unknownServices?: readonly string[];
}) {
  const { t } = useForkTranslation();
  const optional = optionalServiceCards(
    cards,
    undefined,
    marketingGuideServices().filter((service) => !unknownServices.includes(service)),
  );
  return (
    <>
      {cards.length === 0 ? <InfoNote note="none">{t("roomInfo.connections.none")}</InfoNote> : null}
      <ul aria-label={t("roomInfo.connections.cardsLabel")} className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {[...cards, ...optional].map((card) => (
          <SourceInfoCard key={card.key} companyId={companyId} card={card} figures={figuresOf(card)} range={range} action={action} />
        ))}
      </ul>
    </>
  );
}

/**
 * Fork (room info): "Bağlantılar ve veriler" of the room that decides marketing. One card per automatic Finans source
 * (owners: `GET /sources`; marketing deciders: the sources `GET /returns` lists, and since 2026-11-30 the AppsFlyer
 * sources of `GET /attribution`), each owner card's last 30 days from the ledger totals, and Getiri's two tiles for
 * readers of returns. Owner request 2026-11-30: every marketing service the company has not connected is an optional
 * connection ("İsteğe bağlı · bağlı değil", never "Eksik") with its "Nasıl bağlanır?" guide, "Bağla" for owners and
 * "Bağlanmasını iste" for marketing deciders. A viewer without a Finans role gets one line saying who sees this; Finans
 * off is said as such. Every read keeps its own role rule on the server; nothing here widens one.
 */
export function RoomConnectionsBlock({ companyId, finance }: { companyId: string; finance: BusinessFinanceAccessState }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const access = finance.access;
  const viewer = access ? roomFinanceViewer(access) : null;
  const returnsOn = access?.features.returns === true;

  const sourcesQuery = useQuery({
    queryKey: queryKeys.businessFinance.sources(companyId, null),
    queryFn: () => businessFinanceApi.sources(companyId),
    enabled: viewer === "owner",
    retry: false,
  });
  const returnsQuery = useQuery({
    queryKey: queryKeys.businessFinance.returns(companyId, null),
    queryFn: () => businessFinanceApi.returns(companyId, null),
    enabled: (viewer === "owner" || viewer === "decider") && returnsOn,
    retry: false,
  });
  // Getiri lists only the sources that carry money; a decider's AppsFlyer sources come from the attribution read (the
  // same query AttributionTable makes, so it is read once).
  const attributionQuery = useQuery({
    queryKey: queryKeys.businessFinance.attribution(companyId, null),
    queryFn: () => businessFinanceApi.attribution(companyId, null),
    enabled: viewer === "decider" && returnsOn,
    retry: false,
  });
  const action = viewer ? roomConnectionAction(viewer) : null;

  const days = sourcesQuery.data ? figureWindow(sourcesQuery.data.asOfDay) : null;
  const ownerCards = useMemo(() => (sourcesQuery.data ? ownerSourceCards(sourcesQuery.data.sources) : []), [sourcesQuery.data]);
  const figureQueries = useQueries({
    queries:
      viewer === "owner" && days
        ? ownerCards.map((card) => {
            const query = sourceFigureQuery(card.sourceId ?? card.key, days);
            return {
              queryKey: queryKeys.businessFinance.entries(companyId, query),
              queryFn: () => businessFinanceApi.entries(companyId, query),
              retry: false,
            };
          })
        : [],
  });
  const ownerFigures = (card: RoomSourceCard): FigureState | null => {
    const index = ownerCards.findIndex((entry) => entry.key === card.key);
    const query = index >= 0 ? figureQueries[index] : undefined;
    if (!query) return null;
    if (query.isError) return { kind: "error", retry: () => void query.refetch() };
    if (!query.data) return { kind: "loading" };
    return { kind: "ready", lines: sourceFigureLines(query.data.totals) };
  };

  const links: InfoLink[] = access
    ? connectionLinks(access).map((key) => ({ key, to: ROOM_INFO_FINANCE_LINKS[key], text: t(`roomInfo.connections.${key}Link`) }))
    : [];

  let body: ReactNode;
  if (!access) {
    body = finance.loading ? (
      <InfoNote note="loading">{t("roomInfo.loading")}</InfoNote>
    ) : (
      <SectionError title={t("roomInfo.accessError")} error={financeErrorText(finance.error, t)} onRetry={finance.refetch} />
    );
  } else if (viewer === "noAccess") {
    body = <InfoNote note="noAccess">{t("roomInfo.connections.noAccess")}</InfoNote>;
  } else if (viewer === "off") {
    body = <InfoNote note="off">{t("roomInfo.connections.off")}</InfoNote>;
  } else if (viewer === "owner") {
    body = (
      <>
        {financeOffForOwner(access) ? <FinanceOffNotice text={t("roomInfo.connections.offOwner")} /> : null}
        {sourcesQuery.isError ? (
          <SectionError
            title={t("roomInfo.connections.loadError")}
            error={financeErrorText(sourcesQuery.error, t)}
            onRetry={() => void sourcesQuery.refetch()}
          />
        ) : !sourcesQuery.data ? (
          <InfoNote note="loading">{t("roomInfo.loading")}</InfoNote>
        ) : (
          <SourceCards
            companyId={companyId}
            cards={ownerCards}
            figuresOf={ownerFigures}
            range={days ? fmt.dayRange(days.from, days.to) : null}
            action={action}
          />
        )}
        {sourcesQuery.data && hasAppsflyerSource(ownerCards) ? <AttributionTable companyId={companyId} /> : null}
        {returnsQuery.isError ? (
          <SectionError title={t("roomInfo.connections.returnsError")} error={financeErrorText(returnsQuery.error, t)} onRetry={() => void returnsQuery.refetch()} />
        ) : returnsQuery.data ? (
          <ReturnsTiles returns={returnsQuery.data} />
        ) : null}
      </>
    );
  } else if (!returnsOn) {
    body = <InfoNote note="noReturns">{t("roomInfo.connections.noReturns")}</InfoNote>;
  } else if (returnsQuery.isError) {
    // A refusal says why the figures are not shown (Finans switched off meanwhile, or the role changed); anything else failed.
    const refusal = financeRefusal(financeErrorCode(returnsQuery.error));
    body = refusal ? (
      <InfoNote note={refusal}>{t(`roomInfo.connections.${refusal}`)}</InfoNote>
    ) : (
      <SectionError title={t("roomInfo.connections.loadError")} error={financeErrorText(returnsQuery.error, t)} onRetry={() => void returnsQuery.refetch()} />
    );
  } else if (!returnsQuery.data) {
    body = <InfoNote note="loading">{t("roomInfo.loading")}</InfoNote>;
  } else {
    const deciderCards = [
      ...deciderSourceCards(returnsQuery.data.sources),
      ...(attributionQuery.data ? deciderAppsflyerCards(attributionQuery.data) : []),
    ];
    body = (
      <>
        <SourceCards
          companyId={companyId}
          cards={deciderCards}
          figuresOf={() => null}
          range={null}
          action={action}
          unknownServices={attributionQuery.isSuccess ? [] : ["appsflyer"]}
        />
        {attributionQuery.isError ? (
          <SectionError
            title={t("roomInfo.connections.appsflyerError")}
            error={financeErrorText(attributionQuery.error, t)}
            onRetry={() => void attributionQuery.refetch()}
          />
        ) : null}
        {hasAppsflyerSource(deciderCards) ? <AttributionTable companyId={companyId} /> : null}
        <ReturnsTiles returns={returnsQuery.data} />
      </>
    );
  }

  return (
    <InfoSection block="connections" title={t("roomInfo.connections.title")} subtitle={t("roomInfo.connections.subtitle")} links={links}>
      {body}
    </InfoSection>
  );
}
