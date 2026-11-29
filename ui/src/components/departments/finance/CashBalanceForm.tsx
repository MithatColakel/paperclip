import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  BUSINESS_CASH_BALANCE_MAX_AGE_DAYS,
  businessCashBalanceRange,
  type BusinessCashBalanceBody,
  type BusinessDay,
  type BusinessFinanceSettings,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { ErrorNote } from "./FinanceBits";
import { cashBalanceDayProblem, cashBalanceInputText, parseCashBalanceAmount } from "./cash-model";
import { cashBalanceRefusalText } from "./cash-text";
import { useFinanceFormat } from "./finance-format";

/** A sample amount for the hint and the "write it like" problem, in the UI language ("18.400,50" / "18,400.50"). */
const EXAMPLE_CENTS = "1840050.0000000";

/**
 * Fork (finance, phase 3): the bank balance the cash view starts from (`PUT /cash/balance`, owner): the amount as the
 * owner reads it in the bank's app (a leading minus for an overdrawn account) and its day, between today and 400 days
 * back (the server's `businessCashBalanceRange`). Paperclip never connects to a bank. Refusals show the code's text
 * (AGENTS.md §9). The footer keeps "Vazgeç" left and the primary action right (DESIGN.md); the missing-balance state has
 * no "Vazgeç".
 */
export function CashBalanceForm({
  companyId,
  today,
  onSaved,
  onCancel,
  headingId,
  autoFocus = false,
}: {
  companyId: string;
  /** Today in the finance time zone: the default day and the latest one allowed. */
  today: BusinessDay;
  onSaved: (settings: BusinessFinanceSettings, body: BusinessCashBalanceBody) => void;
  onCancel?: () => void;
  /** The heading that names the form. */
  headingId?: string;
  /** Opened by "Bakiyeyi güncelle": focus moves to the amount. */
  autoFocus?: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const amountId = useId();
  const dayId = useId();
  const hintId = useId();
  const amountProblemId = useId();
  const dayProblemId = useId();
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState<string>(today);
  const [tried, setTried] = useState(false);
  const example = cashBalanceInputText(EXAMPLE_CENTS, fmt.locale);
  const parsed = parseCashBalanceAmount(amount, fmt.locale);
  const dayRange = businessCashBalanceRange(today);
  const dayProblem = cashBalanceDayProblem(day, today);
  const amountProblem = tried && !parsed.ok ? (parsed.reason === "empty" ? t("financeCash.balance.problems.empty") : t("financeCash.balance.problems.invalid", { example })) : null;
  const dayProblemText = tried && dayProblem ? t(`financeCash.balance.problems.${dayProblem}`, { days: BUSINESS_CASH_BALANCE_MAX_AGE_DAYS }) : null;

  const save = useMutation({
    mutationFn: (body: BusinessCashBalanceBody) => businessFinanceApi.setCashBalance(companyId, body),
    onSuccess: (settings, body) => onSaved(settings, body),
  });

  const submit = () => {
    setTried(true);
    if (!parsed.ok || dayProblem) return;
    save.mutate({ amountCents: parsed.cents, day });
  };

  return (
    <form
      aria-labelledby={headingId}
      data-finance-cash-balance-form=""
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-64">
          <label htmlFor={amountId} className="text-xs font-medium text-muted-foreground">
            {t("financeCash.balance.amount")}
          </label>
          <Input
            id={amountId}
            autoFocus={autoFocus}
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              if (save.isError) save.reset();
            }}
            aria-invalid={amountProblem ? true : undefined}
            aria-describedby={amountProblem ? `${hintId} ${amountProblemId}` : hintId}
            data-finance-cash-amount=""
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={dayId} className="text-xs font-medium text-muted-foreground">
            {t("financeCash.balance.day")}
          </label>
          <Input
            id={dayId}
            type="date"
            value={day}
            min={dayRange.min}
            max={dayRange.max}
            onChange={(event) => {
              setDay(event.target.value);
              if (save.isError) save.reset();
            }}
            aria-invalid={dayProblemText ? true : undefined}
            aria-describedby={dayProblemText ? dayProblemId : undefined}
            className="w-44"
            data-finance-cash-day=""
          />
        </div>
      </div>
      <p id={hintId} className="text-xs text-muted-foreground">
        {t("financeCash.balance.amountHint", { example })}
      </p>
      {amountProblem ? <ErrorNote id={amountProblemId}>{amountProblem}</ErrorNote> : null}
      {dayProblemText ? <ErrorNote id={dayProblemId}>{dayProblemText}</ErrorNote> : null}
      {save.isError ? <ErrorNote>{cashBalanceRefusalText(save.error, fmt, t)}</ErrorNote> : null}
      <div className={onCancel ? "flex flex-wrap items-center justify-between gap-2" : "flex flex-wrap items-center justify-end gap-2"}>
        {onCancel ? (
          <Button type="button" variant="outline" onClick={onCancel} disabled={save.isPending}>
            {t("financeCash.balance.cancel")}
          </Button>
        ) : null}
        <Button type="submit" disabled={save.isPending} data-finance-cash-balance-save="">
          {save.isPending ? t("financeCash.balance.saving") : t("financeCash.balance.save")}
        </Button>
      </div>
    </form>
  );
}
