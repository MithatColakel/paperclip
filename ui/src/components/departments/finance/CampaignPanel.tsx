import { useId, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { MessageSquare, PanelLeft } from "lucide-react";
import type { BusinessFinanceAccess, BusinessMonth, BusinessReturnsView } from "@paperclipai/shared";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { agentKnowledgeApi } from "../../../api/agentKnowledge";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { AgentKnowledgePanel } from "./AgentKnowledgePanel";
import { CampaignChat } from "./CampaignChat";
import { CampaignDailyTable } from "./CampaignDailyTable";
import { CampaignFunnel } from "./CampaignFunnel";
import { CampaignKeywordsTable } from "./CampaignKeywordsTable";
import { CampaignWindowPicker } from "./CampaignWindowPicker";
import { CountryTable } from "./CountryTable";
import { useOverviewFormat } from "./overview-format";
import { ReturnDetail } from "./ReturnDetail";
import { DecisionStatePill, ReturnsVerdictPill } from "./ReturnsBits";
import { campaignAgeDays, campaignWindowQuery, type CampaignWindowChoice } from "./campaign-panel-model";
import { returnsChannelKey, rowDecision, type ReturnsRow } from "./returns-model";

type PanelTab = "returns" | "daily" | "countries" | "funnel" | "keywords";
const AD_TABS: readonly PanelTab[] = ["returns", "daily", "countries", "funnel", "keywords"];

function Fact({ label, value, note, kind }: { label: string; value: ReactNode; note?: string; kind: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-finance-panel-fact={kind}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium text-foreground">{value}</dd>
      {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

/**
 * Fork (finance campaign panel, owner 2026-12-03): Getiri's selected campaign in a sheet from the right ("Herhangi bir
 * kampanya seçildiği zaman altta verilerin güncellenmesi yerine sağdan yeni bir sayfa açalım"). On top the campaign's
 * facts; on the left the date range and the campaign's contents (returns with the dated curve, days, countries, steps,
 * keywords); on the right the chat with the campaign agent and the agent's knowledge. On a phone the two columns are
 * switched with "Bilgiler / Sohbet". A row without ads (a Paperclip campaign, an area) shows its returns only.
 */
export function CampaignPanel({
  companyId,
  access,
  view,
  row,
  month,
  windowChoice,
  onWindowChange,
  onClose,
  onOpenStop,
  openingStop,
  stopError,
  areaNames,
}: {
  companyId: string;
  access: BusinessFinanceAccess;
  view: BusinessReturnsView;
  row: ReturnsRow;
  month: BusinessMonth | null;
  windowChoice: CampaignWindowChoice;
  onWindowChange: (choice: CampaignWindowChoice) => void;
  onClose: () => void;
  onOpenStop: (row: ReturnsRow) => void;
  openingStop: boolean;
  stopError: unknown;
  /** Area id → name (archived areas included); null while unknown. */
  areaNames: ReadonlyMap<string, string> | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const descriptionId = useId();
  const tabsId = useId();
  const [tab, setTab] = useState<PanelTab>("returns");
  const [view2, setView2] = useState<"info" | "chat">("info");
  const [memoryScope, setMemoryScope] = useState<"campaign" | "all">("campaign");
  const ad = row.kind === "ad_campaign";
  const owner = access.role === "owner";

  // The window needs the campaign's start for "Başından beri"; until the first answer the presets count from asOfDay.
  const startGuess = useQuery({
    queryKey: queryKeys.businessFinance.returnDetail(companyId, row.id, month),
    queryFn: () => businessFinanceApi.returnDetail(companyId, row.id, month),
    enabled: ad && windowChoice.preset === "all",
  });
  const windowQuery = campaignWindowQuery(windowChoice, { asOfDay: view.asOfDay, startDay: startGuess.data?.campaign?.startDay ?? null });
  const detailQuery = useQuery({
    queryKey: queryKeys.businessFinance.returnDetail(companyId, row.id, month, windowQuery),
    queryFn: () => businessFinanceApi.returnDetail(companyId, row.id, month, windowQuery),
    enabled: ad,
    placeholderData: keepPreviousData,
  });
  const detail = detailQuery.data;

  const chatQuery = useQuery({
    queryKey: queryKeys.businessFinance.campaignChat(companyId, row.id),
    queryFn: () => businessFinanceApi.campaignChat(companyId, row.id),
    enabled: ad && access.role !== "agent_reader" && access.role !== "none",
  });
  const agent = chatQuery.data?.agent ?? null;
  const knowledgeQuery = useQuery({
    queryKey: queryKeys.agents.knowledge(agent?.id ?? "none", memoryScope === "campaign" ? row.id : null),
    queryFn: () =>
      agentKnowledgeApi.list(agent!.id, memoryScope === "campaign" ? { subjectKind: "business_campaign", subjectId: row.id } : null),
    enabled: Boolean(agent),
  });
  const knowledge = knowledgeQuery.data;
  const campaignEntries = (knowledge?.entries ?? []).filter((entry) => entry.subjectKind === "business_campaign" && entry.subjectId === row.id);

  const decision = rowDecision(row);
  const facts = detail?.campaign ?? null;
  const age = campaignAgeDays(facts?.startDay ?? null, view.asOfDay);
  const productName = row.projectIds
    .map((id) => view.products.find((product) => product.projectId === id)?.name)
    .filter((name): name is string => Boolean(name))
    .join(", ");
  const areaName = row.areaId ? (areaNames?.get(row.areaId) ?? null) : null;
  const statusText = facts?.providerStatus
    ? t(`financeReturns.panel.providerStatus.${facts.providerStatus}`, { defaultValue: facts.providerStatus })
    : t("financeReturns.panel.providerStatus.unknown");
  const none = t("financeReturns.panel.facts.none");

  const details = (
    <>
      {ad ? (
        <CampaignWindowPicker value={windowChoice} onChange={onWindowChange} window={detail?.window ?? null} />
      ) : null}
      {ad ? (
        <div className="flex flex-col gap-4">
          {/* The campaign's contents ("kampanyaların içeriklerini de genişletip de görebilmemiz lazım"), one at a time. */}
          <div role="tablist" aria-label={t("financeReturns.panel.tabs.label")} className="flex flex-wrap gap-1 border-b border-border">
            {AD_TABS.map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`${tabsId}-${key}`}
                aria-selected={tab === key}
                aria-controls={`${tabsId}-${key}-panel`}
                onClick={() => setTab(key)}
                className={cn(
                  "-mb-px border-b-2 px-3 py-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  tab === key ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
                data-finance-panel-tab={key}
              >
                {t(`financeReturns.panel.tabs.${key}`)}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`${tabsId}-${tab}-panel`} aria-labelledby={`${tabsId}-${tab}`} data-finance-panel-tabpanel={tab}>
            {tab === "returns" ? (
              <ReturnDetail
                companyId={companyId}
                access={access}
                view={view}
                row={row}
                month={month}
                onOpenStop={onOpenStop}
                openingStop={openingStop}
                stopError={stopError}
                panel={{ detail, loading: detailQuery.isLoading, error: detailQuery.error, onRetry: () => void detailQuery.refetch() }}
              />
            ) : tab === "daily" ? (
              detail?.daily ? <CampaignDailyTable daily={detail.daily} /> : null
            ) : tab === "countries" ? (
              detail ? <CountryTable countries={detail.countries} /> : null
            ) : tab === "funnel" ? (
              detail ? <CampaignFunnel funnel={detail.funnel} month={detail.month ?? view.month} /> : null
            ) : (
              <CampaignKeywordsTable
                companyId={companyId}
                campaignId={row.id}
                window={detail?.window ? { from: detail.window.fromDay, to: detail.window.throughDay } : windowQuery}
              />
            )}
          </div>
        </div>
      ) : (
        <ReturnDetail
          companyId={companyId}
          access={access}
          view={view}
          row={row}
          month={month}
          onOpenStop={onOpenStop}
          openingStop={openingStop}
          stopError={stopError}
          panel={{ detail: undefined, loading: false, error: null, onRetry: () => undefined }}
        />
      )}
    </>
  );

  const chatColumn =
    ad && chatQuery.data !== undefined ? (
      <>
        <CampaignChat
          companyId={companyId}
          campaignId={row.id}
          owner={owner}
          knowledgeEntries={campaignEntries}
          canWriteKnowledge={knowledge?.canWrite === true}
        />
        {agent ? (
          <AgentKnowledgePanel
            agent={agent}
            campaignId={row.id}
            campaignName={row.name}
            scope={memoryScope}
            onScopeChange={setMemoryScope}
            list={knowledge}
            loading={knowledgeQuery.isLoading}
            error={knowledgeQuery.error}
          />
        ) : null}
      </>
    ) : ad && chatQuery.isLoading ? (
      <p role="status" className="text-(length:--text-compact) text-muted-foreground">
        {t("financeReturns.panel.chat.loading")}
      </p>
    ) : null;

  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      {/* Below lg the sheet is the screen's width: anchor it left, so a page that is wider than the screen (a wide table)
          cannot push it off the visible area. */}
      <SheetContent
        side="right"
        className="w-(--sz-calc-44) max-w-none gap-0 p-0 sm:max-w-none max-lg:right-auto max-lg:left-0 max-lg:overflow-y-auto"
        aria-describedby={descriptionId}
        data-finance-campaign-panel={row.id}
      >
        <SheetHeader className="gap-3 border-b border-border px-5 py-4 pr-12">
          <div className="flex flex-wrap items-center gap-2.5">
            <SheetTitle className="text-base font-semibold text-foreground">{row.name}</SheetTitle>
            <ReturnsVerdictPill verdict={row.verdict} />
            {decision ? <DecisionStatePill decision={decision} /> : null}
          </div>
          <SheetDescription id={descriptionId} className="sr-only">
            {t("financeReturns.panel.description")}
          </SheetDescription>
          <dl aria-label={t("financeReturns.panel.facts.label")} className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4 xl:grid-cols-6" data-finance-panel-facts="">
            <Fact kind="channel" label={t("financeReturns.panel.facts.channel")} value={t(`financeReturns.channels.${returnsChannelKey(row.channel)}`)} />
            {ad ? <Fact kind="externalId" label={t("financeReturns.panel.facts.externalId")} value={facts?.externalId ?? none} /> : null}
            {ad ? <Fact kind="status" label={t("financeReturns.panel.facts.status")} value={statusText} /> : null}
            <Fact
              kind="start"
              label={t("financeReturns.panel.facts.start")}
              value={facts?.startDay ? fmt.day(facts.startDay) : none}
              note={facts?.startDay ? t("financeReturns.panel.facts.startNote") : undefined}
            />
            {ad ? <Fact kind="lastData" label={t("financeReturns.panel.facts.lastData")} value={facts?.lastSeenDay ? fmt.day(facts.lastSeenDay) : none} /> : null}
            <Fact kind="age" label={t("financeReturns.panel.facts.age")} value={age === null ? none : t("financeReturns.panel.facts.ageValue", { count: age })} />
            {ad ? <Fact kind="countries" label={t("financeReturns.panel.facts.countries")} value={facts && facts.countries.length > 0 ? facts.countries.join(", ") : none} /> : null}
            <Fact kind="area" label={t("financeReturns.panel.facts.area")} value={areaName ?? none} />
            <Fact kind="product" label={t("financeReturns.panel.facts.product")} value={productName || none} />
            {ad ? <Fact kind="campaign" label={t("financeReturns.panel.facts.campaign")} value={detail?.money?.title ?? none} /> : null}
            <Fact kind="monthSpend" label={t("financeReturns.panel.facts.monthSpend", { month: fmt.monthName(view.month) })} value={fmt.money(row.monthSpendCents)} />
            <Fact kind="lifetime" label={t("financeReturns.panel.facts.lifetime")} value={fmt.money(row.lifetimeSpendCents)} />
            <Fact kind="paid" label={t("financeReturns.panel.facts.paid")} value={row.paidSubscribers === null ? none : fmt.count(row.paidSubscribers)} />
            <Fact
              kind="perSubscriber"
              label={t("financeReturns.panel.facts.perSubscriber")}
              value={row.costPerSubscriberCents === null ? none : fmt.money(row.costPerSubscriberCents, 2)}
            />
            <Fact
              kind="payback"
              label={t("financeReturns.panel.facts.payback")}
              value={row.payback.day !== null ? t("financeReturns.panel.facts.paybackDays", { count: row.payback.day }) : t("financeReturns.panel.facts.paybackNone")}
            />
          </dl>
          {ad ? (
            <div role="group" aria-label={t("financeReturns.panel.views.label")} className="inline-flex self-start rounded-full border border-border p-0.5 lg:hidden">
              {(["info", "chat"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={view2 === value}
                  onClick={() => setView2(value)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    view2 === value ? "bg-foreground text-background" : "text-muted-foreground",
                  )}
                  data-finance-panel-view={value}
                >
                  {value === "info" ? <PanelLeft aria-hidden="true" className="size-3.5" /> : <MessageSquare aria-hidden="true" className="size-3.5" />}
                  {t(`financeReturns.panel.views.${value}`)}
                </button>
              ))}
            </div>
          ) : null}
        </SheetHeader>
        <div className={cn("grid lg:min-h-0 lg:flex-1", ad ? "lg:grid-cols-(--grid-campaign-panel)" : null)}>
          <div className={cn("flex flex-col gap-5 px-5 py-4 lg:min-h-0 lg:overflow-y-auto", ad && view2 === "chat" ? "hidden lg:flex" : null)} data-finance-panel-details="">
            {details}
          </div>
          {ad ? (
            <aside
              aria-label={t("financeReturns.panel.chat.title")}
              className={cn("flex-col gap-5 border-border px-4 py-4 lg:flex lg:min-h-0 lg:overflow-y-auto lg:border-l", view2 === "chat" ? "flex" : "hidden")}
              data-finance-panel-chat=""
            >
              {chatColumn}
            </aside>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
