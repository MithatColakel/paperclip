import { Fragment, useId, useState } from "react";
import { ChevronDown, ChevronUp, Wallet } from "lucide-react";
import {
  compareCents,
  formatPercent,
  type BusinessBudgetsAreaView,
  type BusinessBudgetsView,
  type BusinessFinanceAccess,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../EmptyState";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { FinancePill } from "./FinanceBits";
import {
  BUDGET_BAR_HUE,
  areaMonthProposals,
  areaOpenOverrunCard,
  budgetAreaBarTone,
  budgetBarWidth,
  budgetForecastDiff,
  budgetPacePill,
  formatSignedMoney,
  joinNames,
} from "./budget-model";
import { entriesFilterHref, entriesLineValue } from "./entries-model";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import { financeHueStyle, financeTabPath, financeToneIconColor } from "./finance-model";
// Fork (finance, phase 2): the verdict pieces of Getiri.
import { AreaVerdictLine, CampaignChildReturns, ReturnsVerdictPill } from "./ReturnsBits";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Where an area's money goes: "Apple Ads · Örnek uygulama A · karar: Karar veren 1 veya Karar veren 2". An area without a
 * product is shared by every product; one whose product the viewer may not read comes without its name (decision 6 of
 * the phase-1b integration) and says so, never "bütün ürünler".
 */
export function budgetAreaSubline(area: BusinessBudgetsAreaView, t: Translate): string {
  const product =
    area.projectName ?? (area.projectId ? t("financeBudget.table.productHidden") : t("financeBudget.table.allProducts"));
  const parts = [t(`financeBudget.channels.${area.channel}`), product];
  const names = joinNames(
    area.deciders.marketing.map((person) => person.name),
    t("financeBudget.table.or"),
  );
  if (names) parts.push(t("financeBudget.table.deciders", { names }));
  return parts.join(" · ");
}

/** A small spend bar against the plan, with the month's elapsed share as a tick (§4.3 item 10). */
export function BudgetSpendBar({
  percent,
  hue,
  label,
  markerPercent,
}: {
  percent: string | null;
  hue: string;
  label: string;
  /** The elapsed share of the month (current month only). */
  markerPercent: string | null;
}) {
  const marker = markerPercent === null ? null : budgetBarWidth(markerPercent);
  return (
    <span role="img" aria-label={label} className="relative block h-2 w-full min-w-20">
      <span className="absolute inset-0 overflow-hidden rounded-full bg-muted">
        <span
          className="status-fill absolute inset-y-0 left-0 rounded-full"
          style={{ ...financeHueStyle(hue), width: `${budgetBarWidth(percent)}%` }}
        />
      </span>
      {marker !== null ? (
        <span aria-hidden="true" data-finance-bar-marker="" className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground" style={{ left: `${marker}%` }} />
      ) : null}
    </span>
  );
}

function ChildRows({
  area,
  month,
  owner,
  fmt,
  returnsOn = false,
  returnsMonth = null,
  campaignMoneyOn = false,
}: {
  area: BusinessBudgetsAreaView;
  month: string;
  owner: boolean;
  fmt: FinanceFormat;
  /** Fork (finance, phase 2): returns shipped (`access.features.returns`): verdict pills and "Getiri'de aç". */
  returnsOn?: boolean;
  /** The month Getiri opens on: the viewed month when it is a past one, else the current month (null). */
  returnsMonth?: string | null;
  /** Phase-2 integration: campaign money shipped (`access.features.campaignMoney`): a campaign opens on its "Para" tab. */
  campaignMoneyOn?: boolean;
}) {
  const { t } = useForkTranslation();
  const entriesPath = owner ? financeTabPath("entries") : null;
  const work = area.channel === "creative";
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-muted/40 px-4 py-3" data-finance-children={area.areaId}>
      <span className="pb-1 text-xs font-medium text-muted-foreground">
        {work ? t("financeBudget.table.childrenWork") : t("financeBudget.table.childrenCampaigns", { month: fmt.month(month) })}
      </span>
      <ul className="flex flex-col">
        {area.children.map((child, index) => (
          <li
            key={`${child.kind}:${child.id ?? index}`}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border py-2 text-sm first:border-t-0"
            data-finance-child={child.kind}
          >
            {/* The server sends the entries child without a name (§6.3.5: "the screen labels it", review 1b #10). */}
            <span className="min-w-0 flex-1 text-foreground">
              {child.kind === "entries" ? t("financeBudget.table.entriesChild") : child.name}
            </span>
            <span className="tabular-nums text-foreground">{fmt.money(child.spentCents)}</span>
            {/* Fork (finance, phase 2): an ad campaign's verdict, its "Dikkat" mark and its Getiri row (draft FinansButce). */}
            {returnsOn && child.kind === "ad_campaign" && child.id ? (
              <CampaignChildReturns campaignId={child.id} verdict={child.verdict} brandSearch={child.brandSearch} month={returnsMonth} />
            ) : child.kind === "paperclip_campaign" && child.id ? (
              <span className="flex flex-wrap items-center gap-2">
                {returnsOn && child.verdict ? <ReturnsVerdictPill verdict={child.verdict} /> : null}
                <Link
                  to={`/roadmap/${encodeURIComponent(child.id)}${campaignMoneyOn ? "?tab=money" : ""}`}
                  className="text-(length:--text-compact) font-medium text-foreground underline-offset-4 hover:underline"
                >
                  {t("financeBudget.table.openCampaign")}
                </Link>
              </span>
            ) : child.kind === "entries" && entriesPath ? (
              <Link
                to={entriesFilterHref(entriesPath, { month, line: entriesLineValue({ kind: "area", id: area.areaId }) })}
                className="text-(length:--text-compact) font-medium text-foreground underline-offset-4 hover:underline"
              >
                {t("financeBudget.table.openEntries")}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The current month's own draft or open request of an area (review 1b #5): `GET /budgets` reports a month's drafts
 * and requests in the `next` of the month before, so the page reads that answer too and the line shows it here.
 */
function MonthProposalLine({
  proposals,
  canEdit,
  onOpenDraft,
  fmt,
}: {
  proposals: ReturnType<typeof areaMonthProposals>;
  canEdit: boolean;
  onOpenDraft: (() => void) | null;
  fmt: FinanceFormat;
}) {
  const { t } = useForkTranslation();
  if (!proposals) return null;
  if (proposals.requested) {
    return (
      <span className="flex flex-col items-end gap-0.5 text-xs text-muted-foreground" data-finance-month-request="">
        <span>{t("financeBudget.table.monthRequest", { amount: fmt.money(proposals.requested.amountCents) })}</span>
        <Link
          to={decisionDetailPath({ subjectKind: "interaction", subjectId: proposals.requested.interactionId })}
          className="font-medium text-foreground underline-offset-4 hover:underline"
        >
          {t("financeBudget.table.openRequest")}
        </Link>
      </span>
    );
  }
  if (!proposals.draft) return null;
  return (
    <span className="flex flex-col items-end gap-0.5 text-xs text-muted-foreground" data-finance-month-draft="">
      <span>{t("financeBudget.table.monthDraft", { amount: fmt.money(proposals.draft.amountCents) })}</span>
      {proposals.draft.draftedByAgentName ? (
        <span>{t("financeBudget.next.agentDraft", { agent: proposals.draft.draftedByAgentName })}</span>
      ) : null}
      {canEdit && onOpenDraft ? (
        <Button type="button" variant="outline" size="sm" onClick={onOpenDraft}>
          {t("financeBudget.next.openDraft")}
        </Button>
      ) : null}
    </span>
  );
}

/**
 * Fork (finance): the area table of Bütçe ("{Ay}: alan alan", draft FinansButce, doc §11.1): each area's plan, spend
 * against it, the month-end forecast with its difference, the status and, folded, where the money went. Every number
 * comes from `GET /budgets` (§4.3); once returns ship (phase 2, `access.features.returns`) each area names its campaigns'
 * verdicts and each ad campaign its verdict pill, its "Dikkat" mark and "Getiri'de aç" (§11.3). For the current month,
 * `proposals` (`GET /budgets` of the month before) adds each area's own draft or open request of this month.
 */
export function BudgetAreaTable({
  view,
  kind,
  access,
  onOpenOverrun,
  openingOverrunAreaId,
  proposals = null,
  onOpenDraft,
}: {
  view: BusinessBudgetsView;
  kind: "current" | "past";
  access: BusinessFinanceAccess;
  onOpenOverrun: (area: BusinessBudgetsAreaView) => void;
  openingOverrunAreaId: string | null;
  /** `GET /budgets` of the month before `view` (current month only): its `next` holds this month's drafts and requests. */
  proposals?: BusinessBudgetsView | null;
  /** Opens the request dialog on this area and month, filled from its draft. */
  onOpenDraft?: (areaId: string) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const owner = access.role === "owner";
  const past = kind === "past";
  const canEdit = access.can.setBudget || access.can.requestBudget;
  // Fork (finance, phase 2): verdicts and Getiri links once returns ship (§11.3).
  const returnsOn = access.features.returns === true;
  const percentText = (value: string | null) => formatPercent(value, { locale: fmt.locale });
  const elapsed = percentText(view.monthElapsedPercent);
  const missing = view.areas.some((area) => area.missingDays > 0);

  const toggle = (areaId: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(areaId)) next.delete(areaId);
      else next.add(areaId);
      return next;
    });

  if (view.areas.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border" data-finance-empty="">
        <EmptyState
          icon={Wallet}
          title={t("financeBudget.table.emptyTitle")}
          message={owner ? t("financeBudget.table.emptyOwner") : t("financeBudget.table.emptyOther")}
        />
      </div>
    );
  }

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3" data-finance-budget-table={kind}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeBudget.table.title", { month: fmt.month(view.month) })}
        </h2>
        {!past ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden="true" className="h-3 w-0.5 rounded-full bg-foreground" />
            {t("financeBudget.table.legend", { percent: elapsed })}
          </span>
        ) : null}
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-180 border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
              <th scope="col" className="px-4 py-2.5 font-medium">{t("financeBudget.table.area")}</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("financeBudget.table.plan")}</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("financeBudget.table.spent")}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t("financeBudget.table.bar")}</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                {past ? t("financeBudget.table.forecastPast") : t("financeBudget.table.forecast")}
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t("financeBudget.table.status")}</th>
              <th scope="col" className="px-3 py-2.5">
                <span className="sr-only">{t("financeBudget.table.more")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {view.areas.map((area) => {
              const pill = budgetPacePill(area);
              const diff = budgetForecastDiff(area);
              const tone = budgetAreaBarTone(area);
              // Only this month's overrun card: one left open from an earlier month is not this row's card (review 1b #8).
              const overrunCard = areaOpenOverrunCard(area, view.month);
              const monthProposals = past ? null : areaMonthProposals(proposals, view.month, area.areaId);
              const expanded = open.has(area.areaId);
              const work = area.channel === "creative";
              const barLabel = past
                ? t("financeBudget.table.barLabelPast", { spent: percentText(area.spentPercent) })
                : t("financeBudget.table.barLabel", { spent: percentText(area.spentPercent), elapsed });
              return (
                <Fragment key={area.areaId}>
                  <tr className="border-t border-border align-top" data-finance-area={area.areaId}>
                    <td className="px-4 py-3">
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium text-foreground">{area.name}</span>
                        <span className="text-xs leading-snug text-muted-foreground">{budgetAreaSubline(area, t)}</span>
                        {/* Fork (finance, phase 2): "Getiri: 2 Kârlı · 1 Sınırda" once returns ship. */}
                        {returnsOn ? <AreaVerdictLine area={area} /> : null}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span className="flex flex-col items-end gap-0.5">
                        <span className="text-foreground">{area.plan ? fmt.money(area.plan.amountCents) : "—"}</span>
                        {area.plan?.carriedOverFrom ? (
                          <span className="text-xs text-muted-foreground" data-finance-carried="">
                            {t("financeBudget.table.carried", { month: fmt.month(area.plan.carriedOverFrom) })}
                          </span>
                        ) : null}
                        <MonthProposalLine
                          proposals={monthProposals}
                          canEdit={canEdit && area.status !== "archived"}
                          onOpenDraft={onOpenDraft ? () => onOpenDraft(area.areaId) : null}
                          fmt={fmt}
                        />
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-foreground">{fmt.money(area.spentCents)}</td>
                    <td className="px-3 py-3">
                      {area.plan ? (
                        <span className="flex items-center gap-2">
                          <BudgetSpendBar
                            percent={area.spentPercent}
                            hue={BUDGET_BAR_HUE[tone]}
                            label={barLabel}
                            markerPercent={past ? null : view.monthElapsedPercent}
                          />
                          <span
                            className="shrink-0 text-xs tabular-nums text-muted-foreground"
                            data-finance-bar={tone}
                            style={tone === "neutral" ? undefined : { color: financeToneIconColor(tone === "over" ? "danger" : "warn") }}
                          >
                            {percentText(area.spentPercent)}
                            {area.warn && tone !== "over" ? <span className="sr-only"> ({t("financeBudget.table.warn")})</span> : null}
                          </span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span className="flex flex-col items-end gap-0.5">
                        <span className="text-foreground">{fmt.money(area.forecastCents)}</span>
                        {diff ? (
                          <span
                            className={cn("text-xs", diff.kind === "over" ? "font-medium text-destructive" : "text-muted-foreground")}
                            data-finance-diff={diff.kind}
                          >
                            {diff.kind === "exact"
                              ? t("financeBudget.table.exact")
                              : diff.kind === "over"
                                ? t(past ? "financeBudget.table.overPast" : "financeBudget.table.over", {
                                    amount: formatSignedMoney(diff.cents, fmt.locale),
                                  })
                                : t(past ? "financeBudget.table.leftPast" : "financeBudget.table.left", { amount: fmt.money(diff.cents) })}
                          </span>
                        ) : null}
                        {area.missingDays > 0 ? (
                          <span className="text-xs" style={{ color: financeToneIconColor("warn") }} data-finance-missing="">
                            {t("financeBudget.table.missing", { count: area.missingDays })}
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span className="flex flex-col items-start gap-1.5">
                        <FinancePill tone={pill.tone} data-finance-pace={area.paceStatus}>
                          {t(`financeBudget.pace.${pill.key}`, pill.day ? { day: fmt.day(pill.day) } : undefined)}
                        </FinancePill>
                        {overrunCard ? (
                          <Link
                            to={decisionDetailPath({ subjectKind: "interaction", subjectId: overrunCard })}
                            className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
                          >
                            {t("financeBudget.table.openCard")}
                          </Link>
                        ) : area.cardNeeded && access.can.openOverrunCard && !past ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={openingOverrunAreaId !== null}
                            onClick={() => onOpenOverrun(area)}
                          >
                            {openingOverrunAreaId === area.areaId ? t("financeBudget.table.openingOverrun") : t("financeBudget.table.openOverrun")}
                          </Button>
                        ) : null}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right">
                      {area.children.length > 0 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-expanded={expanded}
                          aria-label={t(
                            work
                              ? expanded ? "financeBudget.table.hideWork" : "financeBudget.table.showWork"
                              : expanded ? "financeBudget.table.hideCampaigns" : "financeBudget.table.showCampaigns",
                            { area: area.name },
                          )}
                          onClick={() => toggle(area.areaId)}
                        >
                          {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                  {expanded ? (
                    <tr className="border-t border-border">
                      <td colSpan={7} className="px-4 pb-3">
                        <ChildRows
                          area={area}
                          month={view.month}
                          owner={owner}
                          fmt={fmt}
                          returnsOn={returnsOn}
                          returnsMonth={past ? view.month : null}
                          campaignMoneyOn={access.features.campaignMoney === true}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
            {view.unmapped && compareCents(view.unmapped.spentCents, "0") > 0 ? (
              <tr className="border-t border-border align-top" data-finance-area="unmapped">
                <td className="px-4 py-3">
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium text-foreground">{t("financeBudget.table.unmapped")}</span>
                    <span className="text-xs text-muted-foreground">{t("financeBudget.table.unmappedNote")}</span>
                  </span>
                </td>
                <td className="px-3 py-3 text-right text-muted-foreground">—</td>
                <td className="px-3 py-3 text-right tabular-nums text-foreground">{fmt.money(view.unmapped.spentCents)}</td>
                <td colSpan={4} />
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr className="border-t border-border bg-muted/50 font-semibold text-foreground" data-finance-total="">
              <td className="px-4 py-2.5">{t("financeBudget.table.total")}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt.money(view.totals.planCents)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt.money(view.totals.spentCents)}</td>
              <td className="px-3 py-2.5 tabular-nums">{percentText(view.totals.spentPercent)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{fmt.money(view.totals.forecastCents)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
        {past ? t("financeBudget.table.footnotePast") : t("financeBudget.table.footnote")}
      </p>
      {missing ? (
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-missing-note="">
          {t("financeBudget.table.missingNote")}
        </p>
      ) : null}
    </section>
  );
}
