import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Lock, X } from "lucide-react";
import {
  businessAddMonths,
  compareCents,
  type BusinessBudgetExpected,
  type BusinessBudgetRequestCreated,
  type BusinessBudgetsView,
  type BusinessBudgetView,
  type BusinessFinanceAccess,
  type BusinessMonth,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { ErrorNote, ToneBox } from "./FinanceBits";
import {
  BUDGET_REASON_MAX,
  BUDGET_REQUEST_MAX_CAMPAIGNS,
  budgetAmountInputText,
  budgetChange,
  budgetMonthName,
  budgetQuestionKey,
  budgetRequestContext,
  budgetRequestMonths,
  defaultRequestMonth,
  formatSignedMoney,
  parseBudgetAmount,
  parseCountInput,
  parseRatioInput,
  ratioInputText,
  type BudgetRequestContext,
} from "./budget-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
// Fork (finance, phase 2): the campaigns' verdicts and "Dikkat" marks from Getiri.
import { BrandSearchMark, ReturnsVerdictPill } from "./ReturnsBits";
import { weakPickedCampaigns } from "./returns-model";

export type BudgetDialogResult =
  | { kind: "requested"; areaName: string; month: BusinessMonth; created: BusinessBudgetRequestCreated }
  | { kind: "set"; areaName: string; month: BusinessMonth; budget: BusinessBudgetView }
  | { kind: "draft"; areaName: string; month: BusinessMonth; budget: BusinessBudgetView };

type Translate = (key: string, options?: Record<string, unknown>) => string;

const SELECT_CLASS =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:text-sm";

function Field({ label, htmlFor, help, children }: { label: ReactNode; htmlFor?: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {htmlFor ? (
        <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
          {label}
        </label>
      ) : (
        <span className="text-sm font-medium text-foreground">{label}</span>
      )}
      {children}
      {help}
    </div>
  );
}

function Help({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <span id={id} className="text-xs leading-snug text-muted-foreground">
      {children}
    </span>
  );
}

/** "Bu ayın durumu": this month's plan, spend and forecast of the area (§10.2 technical details). */
function monthStatusText(ctx: BudgetRequestContext, month: BusinessMonth, fmt: FinanceFormat, t: Translate): string {
  const area = ctx.area;
  if (!area) return "—";
  const values = { month: fmt.month(month), spent: fmt.money(area.spentCents), forecast: fmt.money(area.forecastCents) };
  if (!area.plan) return t("financeBudget.dialog.systemMonthNoPlan", values);
  if (area.paceStatus === "will_exceed" && area.fillDay) {
    return t("financeBudget.dialog.systemMonthOver", { ...values, plan: fmt.money(area.plan.amountCents), day: fmt.day(area.fillDay) });
  }
  return t("financeBudget.dialog.systemMonthPlan", { ...values, plan: fmt.money(area.plan.amountCents) });
}

/**
 * Fork (finance): "Bütçe isteği" (draft FinansButceIstegi, doc §11.1, §10.2). The area, the month, today's plan
 * (read-only), the amount, the campaigns that get the increase, the reason and the expected result, with what
 * Paperclip adds to the card and a preview of its question. A marketing decider opens a "Bütçe ve para" card for the
 * owners (`POST /budget-requests`); the owner changes the budget directly ("Bütçeyi değiştir", `PUT /budgets/areas/…`,
 * §11.4 #28); both may keep it as a draft ("Taslak olarak kaydet", `PUT /budget-drafts`). In phase 1 the campaign list
 * shows spend only and ticking one is optional (§11.4 #6); once returns ship (phase 2) each campaign carries its verdict
 * and "Dikkat" mark from `GET /budgets`, and a picked Sınırda or Zararda campaign is flagged as the card will flag it.
 * No counter-amount and no daily cap (§11.4 #3, #30).
 */
export function BudgetRequestDialog({
  open,
  onOpenChange,
  companyId,
  access,
  current,
  next,
  nextError = null,
  onRetryNext,
  previous = null,
  previousError = null,
  onRetryPrevious,
  initialAreaId,
  initialMonth,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  access: BusinessFinanceAccess;
  /** `GET /budgets` of the current month. */
  current: BusinessBudgetsView;
  /** `GET /budgets` of next month (the drafts and requests of the month after); null while it is read or failed. */
  next: BusinessBudgetsView | null;
  /** Why `next` could not be read (review 1b #21): the month after next then says so with a retry, never "Okunuyor…". */
  nextError?: unknown;
  onRetryNext?: () => void;
  /** `GET /budgets` of the month before the current one: the current month's drafts and requests (review 1b #5). */
  previous?: BusinessBudgetsView | null;
  previousError?: unknown;
  onRetryPrevious?: () => void;
  initialAreaId: string | null;
  initialMonth: BusinessMonth | null;
  onDone: (result: BudgetDialogResult) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const areaFieldId = useId();
  const monthFieldId = useId();
  const amountFieldId = useId();
  const amountHelpId = useId();
  const reasonFieldId = useId();
  const reasonHelpId = useId();
  const subscribersFieldId = useId();
  const ratioFieldId = useId();
  const campaignsLegendId = useId();
  const mode: "set" | "request" = access.can.setBudget ? "set" : "request";
  // Fork (finance, phase 2): the campaigns' verdicts once returns ship (§11.3).
  const returnsOn = access.features.returns === true;
  const areas = useMemo(() => current.areas.filter((area) => area.status !== "archived"), [current.areas]);
  const months = useMemo(() => budgetRequestMonths(current.month), [current.month]);

  const [areaId, setAreaId] = useState("");
  const [month, setMonth] = useState<BusinessMonth>(() => defaultRequestMonth(current.month, initialMonth));
  const [amountText, setAmountText] = useState("");
  const [reason, setReason] = useState("");
  const [subscribersText, setSubscribersText] = useState("");
  const [ratioText, setRatioText] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  /**
   * The draft the fields came from (its id goes with the request as `fromDraftId`). `hadExpected`: the draft carried
   * expected targets; a request from it that leaves `expected` out keeps them on the server, so clearing the fields
   * sends `expected: {}` (review 1b #6).
   */
  const [prefill, setPrefill] = useState<{ draftId: string; agent: string | null; hadExpected: boolean } | null>(null);
  /** The person typed something since the area or the month was chosen: a draft read later no longer overwrites it. */
  const [dirty, setDirty] = useState(false);

  const ctx = areaId ? budgetRequestContext({ areaId, month, current, next, previous }) : null;
  const area = areas.find((entry) => entry.areaId === areaId) ?? null;
  const parsed = parseBudgetAmount(amountText, fmt.locale);
  const amountCents = parsed.ok ? parsed.cents : null;
  const planKnown = ctx !== null && ctx.planState !== "unknown";
  // A month answer that failed (review 1b #21): the month after next needs next month's, the current month's drafts
  // and requests need the month before's. The first blocks sending (no plan to compare with); the second only warns.
  const readFailure: { error: unknown; monthOf: BusinessMonth; retry: (() => void) | undefined; blocking: boolean } | null =
    ctx === null
      ? null
      : !planKnown && nextError
        ? { error: nextError, monthOf: businessAddMonths(current.month, 1), retry: onRetryNext, blocking: true }
        : month === current.month && !ctx.proposalsKnown && previousError
          ? { error: previousError, monthOf: month, retry: onRetryPrevious, blocking: false }
          : null;
  const change = amountCents !== null && planKnown ? budgetChange(ctx.planCents, amountCents) : null;
  const subscribers = parseCountInput(subscribersText, fmt.locale);
  const ratio = parseRatioInput(ratioText);
  const expectedValid = mode === "set" || ((subscribers.ok || subscribers.reason === "empty") && (ratio.ok || ratio.reason === "empty"));
  const expected: BusinessBudgetExpected = {
    ...(mode === "request" && subscribers.ok ? { newSubscribersPerMonth: subscribers.count } : {}),
    ...(mode === "request" && ratio.ok ? { ratio60Min: ratio.ratio } : {}),
  };
  const hasExpected = Object.keys(expected).length > 0;
  const sameAsApproved = change?.kind === "same" && ctx?.planState === "approved";
  const openRequest = ctx?.requested ?? null;
  const tooMany = picked.size > BUDGET_REQUEST_MAX_CAMPAIGNS;
  const amountPositive = amountCents !== null && compareCents(amountCents, "0") > 0;
  const trimmedReason = reason.trim();

  const action = useMutation({
    mutationFn: async (kind: "submit" | "draft"): Promise<BudgetDialogResult> => {
      if (!area || amountCents === null) throw new Error("The form is not complete");
      const base = { areaName: area.name, month };
      if (kind === "draft") {
        const budget = await businessFinanceApi.saveBudgetDraft(companyId, {
          areaId: area.areaId,
          month,
          amountCents,
          ...(trimmedReason ? { reason: trimmedReason } : {}),
          ...(hasExpected ? { expected } : {}),
        });
        return { kind: "draft", ...base, budget };
      }
      if (mode === "set") {
        const budget = await businessFinanceApi.setAreaBudget(companyId, area.areaId, month, {
          amountCents,
          ...(trimmedReason ? { note: trimmedReason } : {}),
        });
        return { kind: "set", ...base, budget };
      }
      const created = await businessFinanceApi.requestBudget(companyId, {
        areaId: area.areaId,
        month,
        amountCents,
        reason: trimmedReason,
        ...(picked.size > 0 ? { campaignIds: [...picked] } : {}),
        // A draft's targets the person cleared are dropped with `expected: {}`; left out, the server keeps them.
        ...(hasExpected ? { expected } : prefill?.hadExpected ? { expected: {} } : {}),
        ...(prefill ? { fromDraftId: prefill.draftId } : {}),
      });
      return { kind: "requested", ...base, created };
    },
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) }),
        // A new card shows in the Decision Center lists.
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
      ]);
      onDone(result);
    },
  });

  const choose = (nextAreaId: string, nextMonth: BusinessMonth) => {
    setAreaId(nextAreaId);
    setMonth(nextMonth);
    setAmountText("");
    setReason("");
    setSubscribersText("");
    setRatioText("");
    setPicked(new Set());
    setPrefill(null);
    setDirty(false);
    action.reset();
  };

  // Opening the dialog chooses the asked area (else the first) and month (else next month).
  useEffect(() => {
    if (!open) return;
    const first = areas.find((entry) => entry.areaId === initialAreaId) ?? areas[0] ?? null;
    choose(first?.areaId ?? "", defaultRequestMonth(current.month, initialMonth));
    // Only on opening: later changes come from the person.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A saved draft of the chosen area and month fills the form until the person types (it may arrive after opening).
  const draft = ctx?.draft ?? null;
  useEffect(() => {
    if (!open || dirty || !draft || prefill?.draftId === draft.budgetId) return;
    setAmountText(budgetAmountInputText(draft.amountCents, fmt.locale));
    setReason(draft.reason ?? "");
    // The draft's expected targets come with it (review #6: the server now sends them), so the form shows what goes on.
    setSubscribersText(draft.expected?.newSubscribersPerMonth !== undefined ? String(draft.expected.newSubscribersPerMonth) : "");
    setRatioText(draft.expected?.ratio60Min ? ratioInputText(draft.expected.ratio60Min, fmt.locale) : "");
    setPrefill({
      draftId: draft.budgetId,
      agent: draft.draftedByAgentName,
      hadExpected: draft.expected?.newSubscribersPerMonth !== undefined || Boolean(draft.expected?.ratio60Min),
    });
  }, [dirty, draft, fmt.locale, open, prefill?.draftId]);

  const edit = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setDirty(true);
    if (action.isError) action.reset();
  };

  const canSubmit =
    Boolean(area) &&
    amountCents !== null &&
    planKnown &&
    !openRequest &&
    !sameAsApproved &&
    !action.isPending &&
    (mode === "set" || (amountPositive && trimmedReason.length > 0 && expectedValid && !tooMany));
  const canDraft = access.can.draftBudget && Boolean(area) && amountCents !== null && expectedValid && !action.isPending;

  const amountError =
    amountText.trim() !== "" && !parsed.ok
      ? t("financeBudget.dialog.amountInvalid")
      : mode === "request" && amountCents !== null && !amountPositive
        ? t("financeBudget.dialog.amountZero")
        : null;
  const changeText =
    change === null
      ? null
      : change.kind === "increase"
        ? t("financeBudget.dialog.increase", { amount: formatSignedMoney(change.cents, fmt.locale) })
        : change.kind === "decrease"
          ? t("financeBudget.dialog.decrease", { amount: formatSignedMoney(change.cents, fmt.locale) })
          : change.kind === "same"
            ? t("financeBudget.dialog.same")
            : t("financeBudget.dialog.newBudget", { amount: fmt.money(change.cents) });
  const monthHelp =
    !ctx || ctx.planState === "unknown"
      ? null
      : ctx.planState === "approved"
        ? t("financeBudget.dialog.monthApproved", { month: fmt.month(month) })
        : ctx.planState === "carried" && ctx.carriedFrom
          ? t("financeBudget.dialog.monthCarried", { month: fmt.month(month), from: fmt.month(ctx.carriedFrom) })
          : t("financeBudget.dialog.monthNoPlan", { month: fmt.month(month) });
  const currentArea = ctx?.area ?? null;
  const currentHelp = currentArea
    ? currentArea.plan
      ? t("financeBudget.dialog.currentHelp", {
          month: fmt.month(current.month),
          spent: fmt.money(currentArea.spentCents),
          forecast: fmt.money(currentArea.forecastCents),
        })
      : t("financeBudget.dialog.currentHelpNoPlan", {
          month: fmt.month(current.month),
          spent: fmt.money(currentArea.spentCents),
          forecast: fmt.money(currentArea.forecastCents),
        })
    : null;
  const campaigns = ctx?.campaigns ?? [];
  const pickedCampaigns = campaigns.filter((campaign) => picked.has(campaign.id));
  const question =
    area && amountCents !== null && planKnown
      ? t(`financeBudget.dialog.${budgetQuestionKey(ctx.planCents, amountCents)}`, {
          area: area.name,
          month: budgetMonthName(month, fmt.locale),
          from: ctx.planCents ? fmt.money(ctx.planCents) : "",
          to: fmt.money(amountCents),
        })
      : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) action.reset();
        onOpenChange(value);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex max-h-(--sz-85vh) flex-col gap-5 overflow-y-auto sm:max-w-3xl"
        data-finance-budget-dialog={mode}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <DialogTitle>{mode === "set" ? t("financeBudget.dialog.titleSet") : t("financeBudget.dialog.titleRequest")}</DialogTitle>
            <DialogDescription>{mode === "set" ? t("financeBudget.dialog.subSet") : t("financeBudget.dialog.subRequest")}</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("finance.common.close")}>
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        {areas.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("financeBudget.dialog.areaNone")}</p>
        ) : (
          <form
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSubmit) action.mutate("submit");
            }}
          >
            {prefill ? (
              <ToneBox tone="progress" role="status" className="px-4 py-2.5 text-sm text-foreground" data-finance-prefill="">
                {/* An owner saves the budget directly and opens no card (review 1b #18), so the words follow the mode. */}
                {prefill.agent
                  ? t(mode === "set" ? "financeBudget.dialog.fromAgentDraftSet" : "financeBudget.dialog.fromAgentDraft", { agent: prefill.agent })
                  : t("financeBudget.dialog.fromDraft")}
              </ToneBox>
            ) : null}
            {readFailure ? (
              <div className="flex flex-wrap items-center gap-2" data-finance-read-failed={readFailure.blocking ? "blocking" : "warning"}>
                <ErrorNote>
                  {t(readFailure.blocking ? "financeBudget.dialog.planReadError" : "financeBudget.dialog.proposalsReadError", {
                    month: fmt.month(readFailure.monthOf),
                    reason: financeErrorText(readFailure.error, t),
                  })}
                </ErrorNote>
                {readFailure.retry ? (
                  <Button type="button" variant="outline" size="sm" onClick={readFailure.retry}>
                    {t("finance.common.retry")}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {openRequest ? (
              <ToneBox tone="warn" role="status" className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5" data-finance-open-request="">
                <span className="text-sm text-foreground">
                  {t("financeBudget.dialog.openRequest", { amount: fmt.money(openRequest.amountCents) })}
                </span>
                <Link
                  to={decisionDetailPath({ subjectKind: "interaction", subjectId: openRequest.interactionId })}
                  className="text-sm font-medium text-foreground underline-offset-4 hover:underline"
                >
                  {t("financeBudget.dialog.openCard")}
                </Link>
              </ToneBox>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("financeBudget.dialog.area")} htmlFor={areaFieldId} help={<Help>{t("financeBudget.dialog.areaHelp")}</Help>}>
                <select id={areaFieldId} value={areaId} className={SELECT_CLASS} onChange={(event) => choose(event.target.value, month)}>
                  {areas.map((entry) => (
                    <option key={entry.areaId} value={entry.areaId}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("financeBudget.dialog.month")} htmlFor={monthFieldId} help={monthHelp ? <Help>{monthHelp}</Help> : null}>
                <select
                  id={monthFieldId}
                  value={month}
                  className={SELECT_CLASS}
                  onChange={(event) => choose(areaId, event.target.value)}
                >
                  {months.map((value) => (
                    <option key={value} value={value}>
                      {fmt.month(value)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("financeBudget.dialog.current")} help={currentHelp ? <Help>{currentHelp}</Help> : null}>
                <div
                  className="flex h-10 items-center gap-2 rounded-md border border-input bg-muted/50 px-3 text-sm"
                  data-finance-current-plan=""
                >
                  <Lock aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="font-medium text-foreground">
                    {!planKnown
                      ? readFailure?.blocking
                        ? t("financeBudget.dialog.currentFailed")
                        : t("financeBudget.dialog.currentLoading")
                      : ctx.planCents
                        ? fmt.money(ctx.planCents)
                        : t("financeBudget.dialog.currentNone")}
                  </span>
                  <span className="ml-auto text-xs text-muted-foreground">{t("financeBudget.dialog.locked")}</span>
                </div>
              </Field>
              <Field
                label={mode === "set" ? t("financeBudget.dialog.amountSet") : t("financeBudget.dialog.amountRequest")}
                htmlFor={amountFieldId}
                help={
                  amountError ? (
                    <ErrorNote id={amountHelpId} className="text-xs">
                      {amountError}
                    </ErrorNote>
                  ) : changeText ? (
                    <Help id={amountHelpId}>
                      <span data-finance-change={change?.kind}>{changeText}</span>
                    </Help>
                  ) : null
                }
              >
                <div className="relative">
                  <Input
                    id={amountFieldId}
                    inputMode="decimal"
                    autoComplete="off"
                    value={amountText}
                    placeholder={t("financeBudget.dialog.amountPlaceholder")}
                    aria-invalid={amountError ? true : undefined}
                    aria-describedby={amountError || changeText ? amountHelpId : undefined}
                    className="pr-8"
                    onChange={(event) => edit(setAmountText)(event.target.value)}
                  />
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
                    $
                  </span>
                </div>
              </Field>
            </div>

            {mode === "request" ? (
              <fieldset className="flex flex-col gap-2" aria-describedby={`${campaignsLegendId}-help`}>
                <legend id={campaignsLegendId} className="text-sm font-medium text-foreground">
                  {t("financeBudget.dialog.campaigns")}
                </legend>
                <Help id={`${campaignsLegendId}-help`}>
                  {t("financeBudget.dialog.campaignsHelp")}
                  {returnsOn ? ` ${t("financeReturns.dialog.verdictHelp")}` : null}
                </Help>
                {campaigns.length === 0 ? (
                  <p className="text-sm text-muted-foreground" data-finance-no-campaigns="">
                    {t("financeBudget.dialog.campaignsNone", { month: fmt.month(current.month) })}
                  </p>
                ) : (
                  <ul className="flex flex-col overflow-hidden rounded-lg border border-border">
                    {campaigns.map((campaign) => {
                      const checked = picked.has(campaign.id);
                      return (
                        <li key={campaign.id} className="border-t border-border first:border-t-0">
                          <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-muted/40">
                            <input
                              type="checkbox"
                              className="size-4 accent-foreground"
                              checked={checked}
                              onChange={() =>
                                edit(setPicked)(
                                  (() => {
                                    const nextPicked = new Set(picked);
                                    if (checked) nextPicked.delete(campaign.id);
                                    else nextPicked.add(campaign.id);
                                    return nextPicked;
                                  })(),
                                )
                              }
                            />
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="text-sm font-medium text-foreground">{campaign.name}</span>
                              <span className="text-xs text-muted-foreground">
                                {t("financeBudget.dialog.campaignSub", {
                                  month: fmt.month(current.month),
                                  amount: fmt.money(campaign.spentCents),
                                })}
                              </span>
                              {returnsOn && campaign.brandSearch ? <BrandSearchMark /> : null}
                            </span>
                            {/* Fork (finance, phase 2): the campaign's verdict from Getiri (draft FinansButceIstegi). */}
                            {returnsOn && campaign.verdict ? <ReturnsVerdictPill verdict={campaign.verdict} /> : null}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {pickedCampaigns.length > 0 ? (
                  <span className="text-xs text-foreground" data-finance-picked="">
                    {t("financeBudget.dialog.campaignsPicked", {
                      count: pickedCampaigns.length,
                      names: pickedCampaigns.map((campaign) => campaign.name).join(", "),
                    })}
                  </span>
                ) : returnsOn && campaigns.length > 0 ? (
                  // Fork (finance, decision 7 of the phase-2 integration): ticking stays optional (the server takes a request
                  // without campaigns), but once verdicts exist the dialog suggests it: the card's verdicts and expected
                  // effect come from the ticked campaigns (§4.10).
                  <ToneBox tone="progress" role="note" className="px-3 py-2 text-xs text-foreground" data-finance-pick-suggestion="">
                    {t("financeReturns.dialog.pickSuggestion")}
                  </ToneBox>
                ) : null}
                {/* Fork (finance, phase 2): a picked Sınırda or Zararda campaign is flagged, as the card will flag it. */}
                {returnsOn
                  ? weakPickedCampaigns(pickedCampaigns).map((campaign) => (
                      <ToneBox key={campaign.id} tone="warn" role="status" className="px-3 py-2 text-xs text-foreground" data-finance-weak-pick={campaign.id}>
                        {t("financeReturns.dialog.weakPick", {
                          name: campaign.name,
                          verdict: t(`financeReturns.verdicts.${campaign.verdict ?? "early"}`),
                        })}
                      </ToneBox>
                    ))
                  : null}
                {tooMany ? <ErrorNote className="text-xs">{t("financeBudget.dialog.campaignsTooMany")}</ErrorNote> : null}
                {campaigns.length > 0 && access.can.draftBudget ? <Help>{t("financeBudget.dialog.campaignsDraftNote")}</Help> : null}
              </fieldset>
            ) : null}

            <Field
              label={
                <>
                  {t("financeBudget.dialog.reason")}
                  {mode === "set" ? <span className="font-normal text-muted-foreground"> {t("financeBudget.dialog.optional")}</span> : null}
                </>
              }
              htmlFor={reasonFieldId}
              help={
                <Help id={reasonHelpId}>
                  {mode === "set"
                    ? t("financeBudget.dialog.reasonHelpSet")
                    : trimmedReason
                      ? t("financeBudget.dialog.reasonHelpRequest")
                      : t("financeBudget.dialog.reasonRequired")}
                </Help>
              }
            >
              <Textarea
                id={reasonFieldId}
                rows={3}
                maxLength={BUDGET_REASON_MAX}
                value={reason}
                aria-describedby={reasonHelpId}
                onChange={(event) => edit(setReason)(event.target.value)}
              />
            </Field>

            {mode === "request" ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium text-foreground">{t("financeBudget.dialog.expected")}</legend>
                <Help>{t("financeBudget.dialog.expectedHelp")}</Help>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label={t("financeBudget.dialog.expectedSubscribers")}
                    htmlFor={subscribersFieldId}
                    help={
                      !subscribers.ok && subscribers.reason === "invalid" ? (
                        <ErrorNote className="text-xs">{t("financeBudget.dialog.expectedSubscribersInvalid")}</ErrorNote>
                      ) : null
                    }
                  >
                    <Input
                      id={subscribersFieldId}
                      inputMode="numeric"
                      autoComplete="off"
                      value={subscribersText}
                      aria-invalid={!subscribers.ok && subscribers.reason === "invalid" ? true : undefined}
                      onChange={(event) => edit(setSubscribersText)(event.target.value)}
                    />
                  </Field>
                  <Field
                    label={t("financeBudget.dialog.expectedRatio")}
                    htmlFor={ratioFieldId}
                    help={
                      !ratio.ok && ratio.reason === "invalid" ? (
                        <ErrorNote className="text-xs">{t("financeBudget.dialog.expectedRatioInvalid")}</ErrorNote>
                      ) : null
                    }
                  >
                    <div className="relative">
                      <Input
                        id={ratioFieldId}
                        inputMode="decimal"
                        autoComplete="off"
                        value={ratioText}
                        className="pr-8"
                        aria-invalid={!ratio.ok && ratio.reason === "invalid" ? true : undefined}
                        onChange={(event) => edit(setRatioText)(event.target.value)}
                      />
                      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
                        $
                      </span>
                    </div>
                  </Field>
                </div>
              </fieldset>
            ) : null}

            {mode === "request" && ctx ? (
              <section aria-label={t("financeBudget.dialog.systemTitle")} className="flex flex-col gap-3 rounded-xl border border-border bg-muted/30 px-4 py-3.5" data-finance-system="">
                <div className="flex flex-col gap-0.5">
                  <h3 className="text-sm font-semibold text-foreground">{t("financeBudget.dialog.systemTitle")}</h3>
                  <span className="text-xs text-muted-foreground">{t("financeBudget.dialog.systemSub")}</span>
                </div>
                <dl className="flex flex-col gap-2 text-sm">
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
                    <dt className="shrink-0 text-muted-foreground sm:w-32">{t("financeBudget.dialog.systemCampaigns")}</dt>
                    <dd className="flex min-w-0 flex-col gap-0.5 text-foreground">
                      {pickedCampaigns.length === 0
                        ? t("financeBudget.dialog.systemCampaignsNone")
                        : pickedCampaigns.map((campaign) => (
                            <span key={campaign.id}>
                              {t("financeBudget.dialog.systemCampaignLine", {
                                name: campaign.name,
                                month: fmt.month(current.month),
                                amount: fmt.money(campaign.spentCents),
                              })}
                              {returnsOn && campaign.verdict
                                ? ` · ${t("financeReturns.dialog.systemVerdict", { verdict: t(`financeReturns.verdicts.${campaign.verdict}`) })}`
                                : null}
                            </span>
                          ))}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
                    <dt className="shrink-0 text-muted-foreground sm:w-32">{t("financeBudget.dialog.systemMonth")}</dt>
                    <dd className="text-foreground" data-finance-month-status="">
                      {monthStatusText(ctx, current.month, fmt, t)}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
                    <dt className="shrink-0 text-muted-foreground sm:w-32">{t("financeBudget.dialog.systemWho")}</dt>
                    <dd className="text-foreground">{t("financeBudget.dialog.systemWhoValue")}</dd>
                  </div>
                </dl>
              </section>
            ) : null}

            {mode === "request" && question ? (
              <div className="flex flex-col gap-2" data-finance-preview="">
                <span className="text-sm font-medium text-foreground">{t("financeBudget.dialog.previewTitle")}</span>
                <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-4 py-3.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{t("financeBudget.dialog.previewCategory")}</span>
                    <span>{t("financeBudget.dialog.previewWho")}</span>
                  </div>
                  <span className="text-base font-semibold leading-snug text-foreground" data-finance-question="">
                    {question}
                  </span>
                  <div aria-hidden="true" className="flex flex-wrap gap-2">
                    <span className="rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background opacity-60">
                      {t("financeBudget.dialog.previewApprove")}
                    </span>
                    <span className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground opacity-60">
                      {t("financeBudget.dialog.previewReject")}
                    </span>
                  </div>
                </div>
                <Help>{t("financeBudget.dialog.previewNote")}</Help>
              </div>
            ) : null}

            {action.isError ? <ErrorNote>{financeErrorText(action.error, t)}</ErrorNote> : null}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  {t("financeBudget.dialog.cancel")}
                </Button>
              </DialogClose>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="text-xs text-muted-foreground">
                  {mode === "set" ? t("financeBudget.dialog.footSet") : t("financeBudget.dialog.footRequest")}
                </span>
                {access.can.draftBudget ? (
                  <Button type="button" variant="outline" disabled={!canDraft} onClick={() => action.mutate("draft")}>
                    {action.isPending && action.variables === "draft" ? t("financeBudget.dialog.savingDraft") : t("financeBudget.dialog.saveDraft")}
                  </Button>
                ) : null}
                <Button type="submit" disabled={!canSubmit}>
                  {action.isPending && action.variables === "submit"
                    ? mode === "set"
                      ? t("financeBudget.dialog.submittingSet")
                      : t("financeBudget.dialog.submittingRequest")
                    : mode === "set"
                      ? t("financeBudget.dialog.submitSet")
                      : t("financeBudget.dialog.submitRequest")}
                  {mode === "request" ? <ArrowRight aria-hidden="true" /> : null}
                </Button>
              </div>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
