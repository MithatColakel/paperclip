import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import { businessAddMonths, businessMonthReopenSchema, formatMonthName, type BusinessMonth } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useForkTranslation } from "../../../i18n";
import { ErrorNote } from "./FinanceBits";
import { financeErrorCode, financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import { financeClosePath } from "./finance-model";

function DialogHead({ title, description }: { title: string; description: string }) {
  const { t } = useForkTranslation();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1.5">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </div>
      <DialogClose asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t("finance.common.close")}>
          <X aria-hidden="true" />
        </Button>
      </DialogClose>
    </div>
  );
}

/** A refusal with the code's text and, for a neighbouring month that blocks it, the link to that month's close. */
function Refusal({ error, blockingCode, blockingMonth }: { error: unknown; blockingCode: string; blockingMonth: BusinessMonth }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  return (
    <div data-finance-close-refusal={financeErrorCode(error) ?? ""} className="flex flex-col gap-1.5">
      <ErrorNote>{financeErrorText(error, t)}</ErrorNote>
      {financeErrorCode(error) === blockingCode ? (
        <Link to={financeClosePath(blockingMonth)} className="self-start text-sm font-medium text-foreground underline underline-offset-4">
          {t("financeClose.links.open", { month: fmt.month(blockingMonth) })}
        </Link>
      ) : null}
    </div>
  );
}

/**
 * "Ayı kapat" asks first (doc §6.5): closing writes the close adjustments, marks the month's rows final and locks the
 * month. A refusal stays in the dialog with its code's text; `previous_month_open` links the previous month's close.
 */
export function CloseMonthDialog({
  open,
  onOpenChange,
  month,
  pending,
  error,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: BusinessMonth;
  pending: boolean;
  error: unknown;
  onConfirm: () => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const name = formatMonthName(month, fmt.locale);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="flex flex-col gap-5 sm:max-w-lg" data-finance-close-confirm="close">
        <DialogHead
          title={t("financeClose.confirmClose.title", { month: fmt.month(month) })}
          description={t("financeClose.confirmClose.text", { month: name })}
        />
        <p className="text-sm leading-relaxed text-muted-foreground">{t("financeClose.confirmClose.after")}</p>
        {error ? <Refusal error={error} blockingCode="previous_month_open" blockingMonth={businessAddMonths(month, -1)} /> : null}
        <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t("financeClose.confirmClose.cancel")}
            </Button>
          </DialogClose>
          <Button type="button" disabled={pending} onClick={onConfirm}>
            {pending ? t("financeClose.confirmClose.submitting") : t("financeClose.confirmClose.submit")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Yeniden aç" asks for a reason first (`POST …/reopen { reason }`, 1–500 characters, checked with the shared schema).
 * A refusal stays in the dialog; `next_month_closed` links the next month's close.
 */
export function ReopenMonthDialog({
  open,
  onOpenChange,
  month,
  pending,
  error,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: BusinessMonth;
  pending: boolean;
  error: unknown;
  onConfirm: (reason: string) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const reasonId = useId();
  const hintId = useId();
  const problemId = useId();
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setReason("");
      setTried(false);
    }
  }, [open]);
  const parsed = businessMonthReopenSchema.safeParse({ reason });
  const problem = tried && !parsed.success ? t("financeClose.confirmReopen.reasonRequired") : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="flex flex-col gap-5 sm:max-w-lg" data-finance-close-confirm="reopen">
        <DialogHead
          title={t("financeClose.confirmReopen.title", { month: fmt.month(month) })}
          description={t("financeClose.confirmReopen.text", { month: formatMonthName(month, fmt.locale) })}
        />
        <p className="text-sm leading-relaxed text-muted-foreground">{t("financeClose.confirmReopen.after")}</p>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            setTried(true);
            if (parsed.success && !pending) onConfirm(parsed.data.reason);
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={reasonId} className="text-sm font-medium text-foreground">
              {t("financeClose.confirmReopen.reason")}
            </label>
            <Textarea
              id={reasonId}
              value={reason}
              rows={3}
              maxLength={500}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${hintId} ${problemId}` : hintId}
              onChange={(event) => setReason(event.target.value)}
            />
            <span id={hintId} className="text-xs leading-relaxed text-muted-foreground">
              {t("financeClose.confirmReopen.reasonHint")}
            </span>
            {problem ? (
              <ErrorNote id={problemId} className="text-xs">
                {problem}
              </ErrorNote>
            ) : null}
          </div>
          {error ? <Refusal error={error} blockingCode="next_month_closed" blockingMonth={businessAddMonths(month, 1)} /> : null}
          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("financeClose.confirmReopen.cancel")}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? t("financeClose.confirmReopen.submitting") : t("financeClose.confirmReopen.submit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
