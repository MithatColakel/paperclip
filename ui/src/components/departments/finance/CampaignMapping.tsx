import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BusinessCampaignListItem, BusinessCampaignUpdateBody } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { financeTabPath, financeToneIconColor } from "./finance-model";
import { useOverviewFormat } from "./overview-format";
import { returnsChannelKey } from "./returns-model";

/**
 * Ad campaigns whose spend reaches no area: not mapped, and no live area of their channel and product (the server's
 * `resolvedAreaId` is null; Bütçe's "Alana bağlı değil" line). Since one live area serves each channel and product
 * (decision 5 of phase 1b) and a campaign maps only to the area of its own channel and product (422
 * `area_channel_mismatch`, `campaign_not_in_area`), such a campaign gets an area only when the owner adds one in Ayarlar.
 */
export function unmappedCampaigns(campaigns: readonly BusinessCampaignListItem[]): BusinessCampaignListItem[] {
  return campaigns.filter((campaign) => campaign.kind === "ad_campaign" && campaign.resolvedAreaId === null);
}

function useCampaigns(companyId: string) {
  return useQuery({
    queryKey: queryKeys.businessFinance.campaigns(companyId),
    queryFn: () => businessFinanceApi.campaigns(companyId),
  });
}

/** The way to an area for a campaign without one: the owner opens Ayarlar; anyone else is told who does. */
function AreaHint({ owner }: { owner: boolean }) {
  const { t } = useForkTranslation();
  const settingsPath = owner ? financeTabPath("settings") : null;
  return settingsPath ? (
    <Link to={settingsPath} className="text-xs font-medium text-foreground underline underline-offset-4" data-finance-area-hint="owner">
      {t("financeReturns.mapping.areaOwnerHint")}
    </Link>
  ) : (
    <span className="text-xs text-muted-foreground" data-finance-area-hint="other">
      {t("financeReturns.mapping.areaOtherHint")}
    </span>
  );
}

/**
 * Fork (finance, phase 2): the selected ad campaign's mapping on Getiri, for owners and marketing deciders
 * (`can.mapCampaigns`): the "Dikkat" mark of a brand-search campaign (set by marketing deciders, §2.3.4;
 * `PATCH /campaigns/:id { brandSearch }`) and, read-only, the area its spend counts in (`resolvedAreaId`, from
 * `GET /campaigns`), with the way to one when it has none. The owner's attribution key stays with the API (Phase 0: the
 * Apple campaign id, which the default already is).
 */
export function CampaignSettings({ companyId, campaignId, owner }: { companyId: string; campaignId: string; owner: boolean }) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const brandHelpId = useId();
  const queryClient = useQueryClient();
  const campaignsQuery = useCampaigns(companyId);
  const areasQuery = useQuery({
    queryKey: queryKeys.businessFinance.areas(companyId, false),
    queryFn: () => businessFinanceApi.areas(companyId),
  });
  const [saved, setSaved] = useState(false);
  const update = useMutation({
    mutationFn: (body: BusinessCampaignUpdateBody) => businessFinanceApi.updateCampaign(companyId, campaignId, body),
    onMutate: () => setSaved(false),
    onSuccess: async () => {
      setSaved(true);
      // Getiri, Bütçe's campaign lines and the budget cards all read the mark.
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
    },
  });
  const campaign = campaignsQuery.data?.campaigns.find((entry) => entry.id === campaignId) ?? null;
  const area = campaign?.resolvedAreaId ? (areasQuery.data?.areas.find((entry) => entry.id === campaign.resolvedAreaId) ?? null) : null;

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4" data-finance-campaign-settings={campaignId}>
      <h3 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeReturns.mapping.title")}
      </h3>
      {campaignsQuery.isLoading ? (
        <p role="status" className="text-(length:--text-compact) text-muted-foreground">
          {t("financeReturns.mapping.loading")}
        </p>
      ) : campaignsQuery.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <ErrorNote>{t("financeReturns.mapping.loadError", { reason: financeErrorText(campaignsQuery.error, t) })}</ErrorNote>
          <Button type="button" variant="outline" size="sm" onClick={() => void campaignsQuery.refetch()}>
            {t("finance.common.retry")}
          </Button>
        </div>
      ) : !campaign ? (
        <p className="text-(length:--text-compact) text-muted-foreground">{t("financeReturns.mapping.notFound")}</p>
      ) : (
        <>
          <div className="flex items-start justify-between gap-3">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium text-foreground">{t("financeReturns.mapping.brandLabel")}</span>
              <span id={brandHelpId} className="text-xs leading-snug text-muted-foreground">
                {t("financeReturns.mapping.brandHelp")}
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={campaign.brandSearch}
              aria-describedby={brandHelpId}
              aria-label={t("financeReturns.mapping.brandLabel")}
              disabled={update.isPending}
              data-finance-brand-switch={campaign.brandSearch ? "on" : "off"}
              onClick={() => update.mutate({ brandSearch: !campaign.brandSearch })}
              className={cn(
                "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                campaign.brandSearch ? "bg-foreground" : "bg-muted",
              )}
            >
              <span
                aria-hidden="true"
                className={cn("inline-block size-4 rounded-full bg-background shadow-sm transition-transform", campaign.brandSearch ? "translate-x-6" : "translate-x-1")}
              />
            </button>
          </div>
          <div className="flex flex-col gap-0.5" data-finance-campaign-area={campaign.resolvedAreaId ? "mapped" : "none"}>
            <span className="text-xs font-medium text-muted-foreground">{t("financeReturns.mapping.areaLabel")}</span>
            {campaign.resolvedAreaId ? (
              <span className="text-sm text-foreground">{area?.name ?? t("financeReturns.mapping.areaUnknown")}</span>
            ) : (
              <>
                <span className="text-sm" style={{ color: financeToneIconColor("warn") }}>
                  {t("financeReturns.mapping.areaNone")}
                </span>
                <AreaHint owner={owner} />
              </>
            )}
          </div>
          {update.isError ? <ErrorNote>{t("financeReturns.mapping.saveError", { reason: financeErrorText(update.error, t) })}</ErrorNote> : null}
          <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
            {update.isPending ? t("financeReturns.mapping.saving") : saved ? t("financeReturns.mapping.saved") : ""}
          </span>
        </>
      )}
    </section>
  );
}

/**
 * Fork (finance, phase 2): "Alana bağlı olmayan kampanyalar" on Getiri (`GET /campaigns`): ad campaigns whose spend
 * reaches no area (Bütçe's "Alana bağlı değil" line), each with its channel and this month's spend and the way to an
 * area. Owners and marketing deciders only; nothing shows while every campaign reaches an area. `?mapping=1` (the
 * campaign mapping the attention item `unmapped_spend` points to) scrolls here.
 */
export function UnmappedCampaigns({ companyId, owner, focus = false }: { companyId: string; owner: boolean; focus?: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const campaignsQuery = useCampaigns(companyId);
  const list = unmappedCampaigns(campaignsQuery.data?.campaigns ?? []);
  const sectionRef = useRef<HTMLElement | null>(null);
  const scrolled = useRef(false);
  // Phase-2 integration: the `unmapped_spend` attention item links here; with no campaign left to map, the link still
  // lands on a note (spend without a campaign needs an area of its channel and product, opened in Ayarlar).
  const emptyFocus = focus && campaignsQuery.isSuccess && list.length === 0;
  // `?mapping=1` scrolls here once, when the list (or that note) first shows.
  useEffect(() => {
    if (!focus || (list.length === 0 && !emptyFocus) || scrolled.current) return;
    scrolled.current = true;
    sectionRef.current?.scrollIntoView?.({ block: "start" });
  }, [emptyFocus, focus, list.length]);

  if (campaignsQuery.isError) {
    return (
      <section id="campaign-mapping" aria-labelledby={titleId} className="flex flex-col gap-2 rounded-xl border border-border px-5 py-4" data-finance-unmapped-error="">
        <h2 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeReturns.mapping.unmappedTitle")}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <ErrorNote>{t("financeReturns.mapping.loadError", { reason: financeErrorText(campaignsQuery.error, t) })}</ErrorNote>
          <Button type="button" variant="outline" size="sm" onClick={() => void campaignsQuery.refetch()}>
            {t("finance.common.retry")}
          </Button>
        </div>
      </section>
    );
  }
  if (emptyFocus) {
    return (
      <section
        id="campaign-mapping"
        aria-labelledby={titleId}
        ref={sectionRef}
        className="flex flex-col gap-1 rounded-xl border border-border bg-card px-5 py-4"
        data-finance-unmapped-list="empty"
      >
        <h2 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeReturns.mapping.unmappedTitle")}
        </h2>
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeReturns.mapping.unmappedNone")}</p>
        <AreaHint owner={owner} />
      </section>
    );
  }
  if (list.length === 0) return null;
  return (
    <section
      id="campaign-mapping"
      aria-labelledby={titleId}
      ref={sectionRef}
      className="flex flex-col gap-1 rounded-xl border border-border bg-card px-5 py-4"
      data-finance-unmapped-list=""
    >
      <h2 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeReturns.mapping.unmappedTitle")}
      </h2>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeReturns.mapping.unmappedText", { count: list.length })}</p>
      <ul className="flex flex-col">
        {list.map((campaign) => (
          <li key={campaign.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-2.5 first:border-t-0" data-finance-unmapped={campaign.id}>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium text-foreground">{campaign.name}</span>
              <span className="text-xs text-muted-foreground">
                {t("financeReturns.mapping.unmappedSub", {
                  channel: t(`financeReturns.channels.${returnsChannelKey(campaign.channel)}`),
                  amount: fmt.money(campaign.monthSpendCents),
                })}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <AreaHint owner={owner} />
    </section>
  );
}
