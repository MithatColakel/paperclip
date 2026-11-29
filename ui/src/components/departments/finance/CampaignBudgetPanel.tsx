import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BusinessCampaignMoney, BusinessFinanceAccess } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { ErrorNote, FinancePill } from "./FinanceBits";
import { BUDGET_REASON_MAX, budgetAmountInputText } from "./budget-model";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import {
  CAMPAIGN_BUDGET_TONE,
  campaignBudgetBlocked,
  campaignBudgetBodies,
  campaignBudgetMode,
  campaignBudgetRefusalText,
  campaignBudgetState,
  campaignBudgetWaitingKey,
  type CampaignBudgetForm,
  type CampaignBudgetMode,
  type CampaignBudgetState,
} from "./campaign-budget-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;
type Done = { kind: "set" | "request" | "draft"; amountCents: string; interactionId: string | null };

const KEY = "financeTabs.campaign.budget";
const LINK_CLASS = "text-(length:--text-compact) font-medium text-foreground underline underline-offset-4";

/** The viewer's own calendar day of an instant (the money view carries no finance time zone). */
function viewerDay(iso: string, fmt: FinanceFormat): string | null {
  return fmt.dayOf(iso, Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** "Onaylı bütçe 600 $. 18 Kas tarihinde onaylandı (Sahip)." and the other states, in the UI language and by role. */
function stateLine(state: CampaignBudgetState, mode: CampaignBudgetMode, fmt: FinanceFormat, t: Translate): string {
  const amount = state.amountCents ? fmt.money(state.amountCents) : "";
  if (state.kind === "approved") {
    const day = state.decidedAt ? viewerDay(state.decidedAt, fmt) : null;
    const decided = day
      ? state.decidedByName
        ? t(`${KEY}.approvedOnBy`, { day: fmt.day(day), name: state.decidedByName })
        : t(`${KEY}.approvedOn`, { day: fmt.day(day) })
      : "";
    return [t(`${KEY}.state.approved`, { amount }), decided].filter(Boolean).join(" ");
  }
  // Review 2 #20: the owners decide a waiting request, so an owner is told it waits for them.
  if (state.kind === "requested") return t(campaignBudgetWaitingKey("requested", mode), { amount });
  return t(`${KEY}.state.${state.kind}`, { amount });
}

/**
 * Fork (finance, phase 2): "Kampanya bütçesi" on a campaign's "Para" tab (doc §2.3.3, §4.9, §6.4, §10.2, draft
 * FinansKampanya). Shows the budget's state (approved with who and when, waiting for the owners' answer, a draft, or
 * none) and the open budget request card, which is answered in the Decision Center (H10). Owners set the budget directly
 * ("Bütçeyi belirle", `PUT /budgets/campaigns/:roadmapItemId`, no card); marketing deciders ask for it ("Bütçe iste",
 * `POST /budget-requests { roadmapItemId }`, a card to the owners); both may keep a draft. While a request card is open,
 * no new budget is offered (the server answers 409 `budget_request_open`). Refusals show the code's text. An archived
 * campaign's budget is read only (review 2 #21: every write answers 404 for an archived item).
 */
export function CampaignBudgetPanel({
  companyId,
  itemId,
  money,
  access,
  archived = false,
}: {
  companyId: string;
  itemId: string;
  money: BusinessCampaignMoney;
  access: BusinessFinanceAccess;
  /** The roadmap item is archived (`archivedAt`): the server refuses every budget write, so none is offered. */
  archived?: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const titleId = useId();
  const amountId = useId();
  const textId = useId();
  // The viewer's role words the texts; an archived campaign leaves them nothing to do.
  const roleMode = campaignBudgetMode(access);
  const mode: CampaignBudgetMode = archived ? "view" : roleMode;
  const state = campaignBudgetState(money);
  const blocked = campaignBudgetBlocked(state);
  const [form, setForm] = useState<CampaignBudgetForm | null>(null);
  const [fromDraftId, setFromDraftId] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const result = form
    ? campaignBudgetBodies({ form, mode, roadmapItemId: itemId, state, fromDraftId, locale: fmt.locale })
    : null;
  const problems = submitted && result ? result.problems : {};

  const mutation = useMutation({
    mutationFn: async (kind: "submit" | "draft"): Promise<Done> => {
      if (!result || result.amountCents === null) throw new Error("The form is not complete");
      if (kind === "draft") {
        if (!result.draft) throw new Error("The draft is not complete");
        await businessFinanceApi.saveBudgetDraft(companyId, result.draft);
        return { kind: "draft", amountCents: result.amountCents, interactionId: null };
      }
      if (mode === "set" && result.set) {
        await businessFinanceApi.setCampaignBudget(companyId, itemId, result.set);
        return { kind: "set", amountCents: result.amountCents, interactionId: null };
      }
      if (mode === "request" && result.request) {
        const created = await businessFinanceApi.requestBudget(companyId, result.request);
        return { kind: "request", amountCents: result.amountCents, interactionId: created.link.interactionId };
      }
      throw new Error("The form is not complete");
    },
    onSuccess: async (next) => {
      setForm(null);
      setSubmitted(false);
      setFromDraftId(null);
      setDone(next);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) }),
        // A new card shows in the Decision Center lists.
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
      ]);
    },
  });

  const open = () => {
    mutation.reset();
    setDone(null);
    setSubmitted(false);
    // A saved draft (an agent's or a person's) fills the amount; a request made from it names it.
    setForm({ amount: state.draft ? budgetAmountInputText(state.draft.amountCents, fmt.locale) : "", text: "" });
    setFromDraftId(state.draft?.budgetId ?? null);
  };
  const close = () => {
    mutation.reset();
    setSubmitted(false);
    setFromDraftId(null);
    setForm(null);
  };
  const edit = (next: CampaignBudgetForm) => {
    setForm(next);
    if (mutation.isError) mutation.reset();
  };
  const submit = () => {
    setSubmitted(true);
    if (mode === "set" ? result?.set : result?.request) mutation.mutate("submit");
  };

  const canDraft = access.can.draftBudget && mode !== "view";
  const amountProblem = problems.amount;
  const textProblem = problems.text;
  const openCard = state.openRequest?.interactionId ?? null;

  return (
    <section
      aria-labelledby={titleId}
      data-finance-block="campaign-budget"
      data-finance-campaign-budget={state.kind}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t(`${KEY}.title`)}
        </h2>
        <FinancePill tone={CAMPAIGN_BUDGET_TONE[state.kind]} data-finance-budget-pill={state.kind}>
          {t(`${KEY}.pill.${state.kind}`)}
        </FinancePill>
      </div>
      <p className="text-sm leading-relaxed text-foreground" data-finance-budget-state="">
        {stateLine(state, roleMode, fmt, t)}
      </p>
      {/* Review 2 #12: a draft saved next to an approved or requested budget stays in sight and fills the form. */}
      {state.draftBesideBudget && state.draft ? (
        <p className="text-sm leading-relaxed text-foreground" data-finance-budget-live-draft="">
          {state.draft.agentName
            ? t(`${KEY}.liveDraftAgent`, { name: state.draft.agentName, amount: fmt.money(state.draft.amountCents) })
            : t(`${KEY}.liveDraft`, { amount: fmt.money(state.draft.amountCents) })}
          {mode !== "view" && !blocked ? ` ${t(`${KEY}.liveDraftUse`)}` : null}
        </p>
      ) : null}
      {state.openRequest ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground" data-finance-budget-request="">
          <span>{state.kind === "requested" ? t(`${KEY}.requestWaiting`) : t(campaignBudgetWaitingKey("newRequest", roleMode))}</span>
          {openCard ? (
            <Link to={decisionDetailPath({ subjectKind: "interaction", subjectId: openCard })} className={LINK_CLASS}>
              {t(`${KEY}.openRequestCard`)}
            </Link>
          ) : null}
        </p>
      ) : null}
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t(`${KEY}.covers`)}</p>
      {archived && roleMode !== "view" ? (
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-budget-archived="">
          {t(`${KEY}.archived`)}
        </p>
      ) : null}
      {mode !== "view" ? (
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-budget-mode={mode}>
          {t(`${KEY}.mode.${mode}`)}
        </p>
      ) : null}

      {done && !form ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground" data-finance-budget-done={done.kind}>
          <span>{t(`${KEY}.done.${done.kind}`, { amount: fmt.money(done.amountCents) })}</span>
          {done.interactionId ? (
            <Link to={decisionDetailPath({ subjectKind: "interaction", subjectId: done.interactionId })} className={LINK_CLASS}>
              {t(`${KEY}.openCard`)}
            </Link>
          ) : null}
        </p>
      ) : null}

      {mode !== "view" && blocked && !form ? (
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-budget-blocked="">
          {t(`${KEY}.blocked.${mode}`)}
        </p>
      ) : null}

      {mode !== "view" && !blocked && !form ? (
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={open}>
          {mode === "set"
            ? state.kind === "approved"
              ? t(`${KEY}.actions.change`)
              : t(`${KEY}.actions.set`)
            : t(`${KEY}.actions.request`)}
        </Button>
      ) : null}

      {form ? (
        <form
          className="flex flex-col gap-4 border-t border-border pt-3"
          data-finance-budget-form={mode}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {fromDraftId && state.draft ? (
            <p className="text-(length:--text-compact) text-muted-foreground" data-finance-budget-from-draft="">
              {t(`${KEY}.fromDraft`)}
            </p>
          ) : null}
          <div className="flex max-w-sm flex-col gap-1.5">
            <label htmlFor={amountId} className="text-sm font-medium text-foreground">
              {t(`${KEY}.fields.${mode === "request" ? "amountRequest" : "amountSet"}`)}
            </label>
            <Input
              id={amountId}
              inputMode="decimal"
              autoComplete="off"
              placeholder={t(`${KEY}.fields.amountPlaceholder`)}
              value={form.amount}
              aria-invalid={amountProblem ? true : undefined}
              aria-describedby={`${amountId}-help`}
              onChange={(event) => edit({ ...form, amount: event.target.value })}
            />
            <span id={`${amountId}-help`} className="text-xs text-muted-foreground">
              {amountProblem ? (
                <span role="alert" className="text-destructive">{t(`${KEY}.problems.amount.${amountProblem}`)}</span>
              ) : state.approvedCents ? (
                t(`${KEY}.fields.amountToday`, { amount: fmt.money(state.approvedCents) })
              ) : (
                t(`${KEY}.fields.amountFirst`)
              )}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={textId} className="text-sm font-medium text-foreground">
              {t(`${KEY}.fields.${mode === "request" ? "reason" : "note"}`)}
            </label>
            <Textarea
              id={textId}
              rows={3}
              maxLength={BUDGET_REASON_MAX}
              value={form.text}
              aria-invalid={textProblem ? true : undefined}
              aria-describedby={`${textId}-help`}
              onChange={(event) => edit({ ...form, text: event.target.value })}
            />
            <span id={`${textId}-help`} className="text-xs text-muted-foreground">
              {textProblem ? (
                <span role="alert" className="text-destructive">{t(`${KEY}.problems.text.${textProblem}`)}</span>
              ) : (
                t(`${KEY}.fields.${mode === "request" ? "reasonHelp" : "noteHelp"}`)
              )}
            </span>
          </div>
          {problems.form ? <ErrorNote>{t(`${KEY}.problems.form`)}</ErrorNote> : null}
          {mutation.isError ? <ErrorNote>{campaignBudgetRefusalText(mutation.error, t, mode)}</ErrorNote> : null}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <Button type="button" variant="ghost" onClick={close} disabled={mutation.isPending}>
              {t(`${KEY}.actions.cancel`)}
            </Button>
            <span className="flex flex-wrap items-center gap-2">
              {canDraft ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={mutation.isPending || !result?.draft}
                  onClick={() => mutation.mutate("draft")}
                >
                  {t(`${KEY}.actions.saveDraft`)}
                </Button>
              ) : null}
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending
                  ? t(`${KEY}.actions.saving`)
                  : mode === "set"
                    ? t(`${KEY}.actions.submitSet`)
                    : t(`${KEY}.actions.submitRequest`)}
              </Button>
            </span>
          </div>
        </form>
      ) : null}
    </section>
  );
}
