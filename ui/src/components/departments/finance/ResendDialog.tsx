import { useEffect, useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { BUSINESS_DEVICE_SCHEDULE_UTC, type BusinessDay, type BusinessSourceView } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import { resendDefaultFrom, resendFromProblem, resendRange } from "./finance-model";

/**
 * Fork (finance): "Şu günden yeniden çek" (phase-0 decision of 2026-11-28, `POST /sources/:id/resend { from }`). The
 * owner picks a first day (by default the first day of the current finance month); a server pull reads every day from
 * there up to yesterday again, a device source sends them again on its next morning run. Changed figures are updated
 * in place with their history, so this is how numbers a provider corrected later (Adapty's recalculated store share)
 * reach Finans.
 */
export function ResendDialog({
  open,
  onOpenChange,
  companyId,
  source,
  asOfDay,
  onRequested,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  /** The source to read again; the dialog stays closed without one. */
  source: BusinessSourceView | null;
  /** Yesterday in the finance time zone (`GET /sources` `asOfDay`). */
  asOfDay: BusinessDay;
  onRequested: (source: BusinessSourceView, from: BusinessDay) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const dayId = useId();
  const hintId = useId();
  const problemId = useId();
  const [from, setFrom] = useState<string>(() => resendDefaultFrom(asOfDay));

  const sourceId = source?.id ?? null;
  useEffect(() => {
    if (open) setFrom(resendDefaultFrom(asOfDay));
  }, [asOfDay, open, sourceId]);

  const device = source?.mode === "device_push";
  const range = resendRange(source?.mode ?? "server_pull", asOfDay);
  const problem = resendFromProblem(from, range);

  const resend = useMutation({
    mutationFn: (input: { source: BusinessSourceView; from: BusinessDay }) =>
      businessFinanceApi.resend(companyId, input.source.id, { from: input.from }),
    onSuccess: async (_view, input) => {
      onRequested(input.source, input.from);
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
    },
  });

  const problemText =
    problem === "future"
      ? t("finance.resend.problems.future", { day: fmt.day(range.max) })
      : problem === "tooOld"
        ? t(device ? "finance.resend.problems.tooOldDevice" : "finance.resend.problems.tooOldServer", {
            days: fmt.count(range.days),
          })
        : problem
          ? t(`finance.resend.problems.${problem}`)
          : null;
  const canSubmit = Boolean(source) && problem === null && !resend.isPending;

  return (
    <Dialog
      open={open && source !== null}
      onOpenChange={(next) => {
        if (!next) resend.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent showCloseButton={false} className="flex flex-col gap-5 sm:max-w-lg">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <DialogTitle>{t("finance.resend.title")}</DialogTitle>
            <DialogDescription>{source ? t("finance.resend.source", { name: source.name }) : null}</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("finance.common.close")}>
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit && source && from) resend.mutate({ source, from });
          }}
        >
          <div className="flex flex-col gap-2 text-sm leading-relaxed text-foreground">
            <p>
              {device
                ? t("finance.resend.device", { time: BUSINESS_DEVICE_SCHEDULE_UTC })
                : t("finance.resend.server")}
            </p>
            <p>{t(source?.service === "adapty" ? "finance.resend.whenAdapty" : "finance.resend.whenOther")}</p>
            <p className="text-muted-foreground">{t("finance.resend.ledger")}</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={dayId} className="text-sm font-medium text-foreground">
              {t("finance.resend.day")}
            </label>
            <Input
              id={dayId}
              type="date"
              value={from}
              min={range.min}
              max={range.max}
              required
              onChange={(event) => {
                setFrom(event.target.value);
                resend.reset();
              }}
              aria-invalid={problem !== null || undefined}
              aria-describedby={problemText ? `${hintId} ${problemId}` : hintId}
              className="sm:max-w-56"
            />
            <span id={hintId} className="text-xs leading-relaxed text-muted-foreground">
              {t("finance.resend.hint", { day: fmt.day(range.max) })}
            </span>
            {problemText ? (
              <p id={problemId} role="alert" data-finance-resend-problem={problem ?? ""} className="text-xs text-destructive">
                {problemText}
              </p>
            ) : null}
          </div>

          {resend.isError ? <ErrorNote>{financeErrorText(resend.error, t)}</ErrorNote> : null}

          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("finance.resend.cancel")}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!canSubmit}>
              {resend.isPending ? t("finance.resend.submitting") : t("finance.resend.submit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
