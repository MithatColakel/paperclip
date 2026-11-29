import { useId, type ReactNode } from "react";
import { CheckCircle2, Lock } from "lucide-react";
import {
  BUSINESS_DEVICE_SCHEDULE_UTC,
  formatMoneyCents,
  formatRatio,
  type BusinessFinanceAccess,
  type BusinessReturnsView,
  type DecisionCenterItem,
  type DepartmentSummary,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { decisionQuestion } from "../decisions/decision-card-model";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { DecisionLinkList } from "../decisions/links/DecisionLinkRow";
import { DecisionLinkMeta } from "../decisions/links/DecisionLinkMeta";
import { membersByRole } from "../rooms/room-helpers";
import { ErrorNote } from "./FinanceBits";
import { joinNames } from "./budget-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import { FINANCE_BUDGET_PATH, FINANCE_OVERVIEW_PATH } from "./finance-model";
import { RatioBars, VerdictPill } from "./MoneyTabBits";
import { VERDICT_TONE, stopCardRow, verdictRuleLines, type StopLinkFigures } from "./money-tabs-model";
import { rowRule } from "./returns-model";

function AsideSection({ title, children, block, muted = false, icon }: { title: string; children: ReactNode; block: string; muted?: boolean; icon?: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      data-finance-block={block}
      className={cn("flex flex-col gap-2 rounded-xl border border-border px-5 py-4", muted ? "bg-muted/40" : "bg-card")}
    >
      <h2 id={id} className="flex items-center gap-2 text-base font-semibold text-foreground">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * One open stop card: its question and facts, the campaign's 7/30/60-day figures and the link to its Decision Center
 * page. The figures come from the campaign's returns row of the viewed month, else from the numbers frozen on the card
 * when it opened (its decision link, phase-2 integration).
 */
function StopCard({
  item,
  returns,
  link,
  areaTargets,
}: {
  item: DecisionCenterItem;
  returns: BusinessReturnsView | null;
  link: StopLinkFigures | null;
  areaTargets: ReadonlyMap<string, string> | null;
}) {
  const { t } = useForkTranslation();
  const row = stopCardRow(returns, item.subjectId);
  return (
    <li data-finance-room-card={item.subjectId} className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4">
      <span className="text-sm font-semibold leading-snug text-foreground wrap-anywhere">{decisionQuestion(item, t)}</span>
      <DecisionLinkMeta item={item} />
      {row && returns ? (
        // Review 2 #16: against the campaign's area's own target (as its verdict and the card), else the company's.
        <RatioBars ratios={row.ratios} target={rowRule(row, returns.rule, areaTargets).profitableMin} tone={VERDICT_TONE[row.verdict]} />
      ) : link ? (
        <RatioBars ratios={link.ratios} target={link.target} tone={VERDICT_TONE[link.verdict]} />
      ) : null}
      <Link
        to={decisionDetailPath(item)}
        className="self-start text-(length:--text-compact) font-medium text-foreground underline underline-offset-4"
      >
        {t("financeTabs.room.decisions.open")}
      </Link>
    </li>
  );
}

/**
 * Fork (finance, phase 2): the aside of the marketing room's "Para" tab (doc §10.4, §11.1, §11.3, draft FinansPazarlama):
 * "Senden beklenen karar" (the room's open finance cards the viewer may answer, each opened in the Decision Center; no
 * answer buttons, no "Geri al" here, H10), "Burada ne var?", "Kim ne yapar?" worded by role without names of people the
 * viewer may not know, and "Hüküm ne demek?" with the company's thresholds and this month's counts.
 */
export function RoomMoneyAside({
  room,
  access,
  returns,
  cards,
  stopLinks,
  areaTargets,
  areaTargetsFailed = false,
  decisionsState,
  linkState,
}: {
  room: DepartmentSummary;
  access: BusinessFinanceAccess;
  returns: BusinessReturnsView | null;
  cards: { stop: DecisionCenterItem[]; budget: DecisionCenterItem[] };
  /** Open stop cards found through their decision links, with the figures frozen when they opened. */
  stopLinks?: ReadonlyMap<string, StopLinkFigures>;
  /** Review 2 #16: each area's own target (`GET /areas`); null while unknown. */
  areaTargets?: ReadonlyMap<string, string> | null;
  /** `GET /areas` failed: the stop cards' bars use the company's target, and the aside says so. */
  areaTargetsFailed?: boolean;
  decisionsState: { loading: boolean; error: unknown; retry: () => void };
  /** A marketing card's decision link that could not be read (not a 404 or 403): it may be a stop card. */
  linkState?: { error: unknown; retry: () => void };
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const owner = access.role === "owner";
  const deciders = joinNames(membersByRole(room).deciders.map((person) => person.name ?? ""), t("financeTabs.room.or"));
  const total = cards.stop.length + cards.budget.length;
  const verdictLines = returns ? verdictRuleLines(returns.rule) : [];

  return (
    <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0" aria-label={t("financeTabs.room.asideLabel")}>
      <AsideSection block="room-decisions" title={t("financeTabs.room.decisions.title")}>
        <span className="flex items-center gap-2 text-(length:--text-compact) text-muted-foreground" data-finance-room-decisions-sub="">
          {total === 0 && !decisionsState.loading && !decisionsState.error ? (
            <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
          ) : null}
          {total > 0
            ? deciders
              ? t("financeTabs.room.decisions.countWithDeciders", { count: total, names: deciders })
              : t("financeTabs.room.decisions.count", { count: total })
            : t("financeTabs.room.decisions.none")}
        </span>
        {decisionsState.error ? (
          <span className="flex flex-wrap items-center gap-2">
            <ErrorNote>{t("financeTabs.room.decisions.loadError", { reason: financeErrorText(decisionsState.error, t) })}</ErrorNote>
            <Button type="button" variant="ghost" size="sm" onClick={decisionsState.retry}>
              {t("finance.common.retry")}
            </Button>
          </span>
        ) : decisionsState.loading ? (
          <span className="text-(length:--text-compact) text-muted-foreground">{t("financeTabs.room.loading")}</span>
        ) : null}
        {linkState?.error ? (
          <span className="flex flex-wrap items-center gap-2" data-finance-room-link-error="">
            <ErrorNote>{t("financeTabs.room.decisions.linkError", { reason: financeErrorText(linkState.error, t) })}</ErrorNote>
            <Button type="button" variant="ghost" size="sm" onClick={linkState.retry}>
              {t("finance.common.retry")}
            </Button>
          </span>
        ) : null}
        {cards.stop.length > 0 ? (
          <ul className="flex flex-col gap-2" aria-label={t("financeTabs.room.decisions.stopCards")}>
            {cards.stop.map((item) => (
              <StopCard
                key={item.subjectId}
                item={item}
                returns={returns}
                link={stopLinks?.get(item.subjectId) ?? null}
                areaTargets={areaTargets ?? null}
              />
            ))}
          </ul>
        ) : null}
        {cards.stop.length > 0 && areaTargetsFailed && returns ? (
          <span className="text-xs text-muted-foreground" data-finance-room-area-targets-failed="">
            {t("financeTabs.room.decisions.areaTargetsFailed", { ratio: formatRatio(returns.rule.profitableMin, { locale: fmt.locale }) })}
          </span>
        ) : null}
        {cards.budget.length > 0 ? (
          <div className="flex flex-col gap-1.5" data-finance-room-budget-cards="">
            <span className="text-xs font-semibold text-muted-foreground">{t("financeTabs.room.decisions.budgetCards")}</span>
            <DecisionLinkList items={cards.budget} label={t("financeTabs.room.decisions.budgetCards")} />
          </div>
        ) : null}
        <Link to="/decision-center" className="self-start text-(length:--text-compact) font-medium text-foreground underline underline-offset-4">
          {t("financeTabs.room.decisions.center")}
        </Link>
      </AsideSection>

      <AsideSection
        block="room-whats-here"
        title={t("financeTabs.room.here.title")}
        muted
        icon={<Lock aria-hidden="true" className="size-4 shrink-0" />}
      >
        <p className="text-sm leading-relaxed text-muted-foreground">
          {owner ? t("financeTabs.room.here.owner") : t("financeTabs.room.here.other")}
        </p>
        {owner ? (
          <Link to={FINANCE_OVERVIEW_PATH} className="self-start text-sm font-medium text-foreground underline underline-offset-4">
            {t("financeTabs.room.here.openOverview")}
          </Link>
        ) : null}
        {access.can.requestBudget || access.can.setBudget ? (
          <p className="text-sm text-muted-foreground">
            {owner ? t("financeTabs.room.here.requestLeadOwner") : t("financeTabs.room.here.requestLeadOther")}{" "}
            <Link to={`${FINANCE_BUDGET_PATH}?request=new`} className="font-medium text-foreground underline underline-offset-4">
              {owner ? t("financeTabs.room.budget.changeBudget") : t("financeTabs.room.budget.request")}
            </Link>
          </p>
        ) : null}
      </AsideSection>

      <AsideSection block="room-who" title={t("financeTabs.room.who.title")}>
        <dl className="flex flex-col text-(length:--text-compact) leading-relaxed">
          {[
            { key: "budget", text: owner ? t("financeTabs.room.who.budgetOwner") : t("financeTabs.room.who.budgetOther") },
            {
              key: "marketing",
              text: deciders ? t("financeTabs.room.who.marketing", { names: deciders }) : t("financeTabs.room.who.marketingOwners"),
            },
            { key: "stop", text: t("financeTabs.room.who.stop") },
            { key: "numbers", text: t("financeTabs.room.who.numbers", { time: BUSINESS_DEVICE_SCHEDULE_UTC }) },
          ].map((entry) => (
            <div key={entry.key} data-finance-room-who={entry.key} className="flex flex-col gap-0.5 border-t border-border py-2 first:border-t-0">
              <dt className="font-semibold text-foreground">{t(`financeTabs.room.who.heads.${entry.key}`)}</dt>
              <dd className="text-muted-foreground">{entry.text}</dd>
            </div>
          ))}
        </dl>
      </AsideSection>

      {returns ? (
        <AsideSection block="room-verdicts" title={t("financeTabs.room.verdicts.title")}>
          <ul className="flex flex-col gap-2 text-(length:--text-compact)">
            {verdictLines.map((line) => (
              <li key={line.verdict} data-finance-room-verdict={line.verdict} className="flex items-start gap-3">
                <span className="w-18 shrink-0">
                  <VerdictPill verdict={line.verdict} />
                </span>
                <span className="min-w-0 flex-1 text-muted-foreground">
                  {t(`financeTabs.room.verdicts.rules.${line.verdict}`, {
                    days: line.params.days,
                    early: line.params.early,
                    min: line.params.min ? formatRatio(String(line.params.min), { locale: fmt.locale }) : undefined,
                    low: line.params.low ? formatRatio(String(line.params.low), { locale: fmt.locale }) : undefined,
                    high: line.params.high ? formatRatio(String(line.params.high), { locale: fmt.locale }) : undefined,
                    spend: line.params.spend ? formatMoneyCents(String(line.params.spend), { locale: fmt.locale }) : undefined,
                  })}
                </span>
                <span className="font-semibold tabular-nums text-foreground">{returns.summary.verdictCounts[line.verdict]}</span>
              </li>
            ))}
          </ul>
          <span className="border-t border-border pt-2 text-xs text-muted-foreground">
            {t("financeTabs.room.verdicts.footnote", { month: fmt.month(returns.month) })}
          </span>
        </AsideSection>
      ) : null}
    </aside>
  );
}
