import { BUSINESS_SOURCE_SERVICES, isBusinessDay, type BusinessMonth } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { ApiError } from "../../../api/client";
import { useForkTranslation } from "../../../i18n";
import { ErrorNote, ToneBox } from "./FinanceBits";
import { closedMonthOfDay } from "./close-model";
import { financeErrorCode, financeErrorDetail, financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import { financeClosePath } from "./finance-model";

/**
 * Fork (finance, phase 3): the entry dialog in a closed month's correction mode (`adjustsMonth`, doc §6.3.2, §13.3 item
 * 27): the closed month's figures stay; the row is booked on the first day of the first open month as a prior-period
 * adjustment.
 */
export function AdjustmentNote({ month }: { month: BusinessMonth }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  return (
    <ToneBox tone="warn" role="note" data-entry-adjusts-month={month} className="px-3.5 py-3 text-(length:--text-compact) leading-relaxed text-foreground">
      {t("financeClose.adjust.text", { month: fmt.month(month) })}
    </ToneBox>
  );
}

/** The 400 without a code that refuses `adjustsMonth` for an open month or a day of another month (§6.1). */
function adjustsMonthRefused(error: unknown): boolean {
  return error instanceof ApiError && error.status === 400 && financeErrorDetail(error, "field") === "adjustsMonth";
}

/**
 * A refused save at the foot of the entry dialog. A closed month answers 409 `month_closed`: a new row offers to go in
 * as that month's correction instead, and a correction of an existing row of a closed month (its void is refused)
 * points to the month's close page, where the difference is entered as a correction. Fork (finance) AdMob/DigitalOcean
 * (design note 2026-11-30 §2.4): 409 `source_covers_entry` names the connected source that owns this money from
 * `details.from` (AdMob's in-app ad income of the product, DigitalOcean's replaced server invoice) and says a correction
 * goes through void and replacement. Every other refusal shows its code's text.
 */
export function EntryRefusal({
  error,
  day,
  correcting,
  adjusting,
  onUseAdjustment,
}: {
  error: unknown;
  /** The typed day (a new row) or the corrected row's day. */
  day: string;
  correcting: boolean;
  /** Already in correction mode. */
  adjusting: boolean;
  onUseAdjustment: (month: BusinessMonth) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const month = closedMonthOfDay(day);
  if (financeErrorCode(error) === "month_closed" && month) {
    if (correcting) {
      return (
        <div data-entry-refusal="month_closed" className="flex flex-col gap-1.5">
          <ErrorNote>{t("financeClose.adjust.closedEntry")}</ErrorNote>
          <Link to={financeClosePath(month)} className="self-start text-sm font-medium text-foreground underline underline-offset-4">
            {t("financeClose.links.open", { month: fmt.month(month) })}
          </Link>
        </div>
      );
    }
    if (!adjusting) {
      return (
        <div data-entry-refusal="month_closed" className="flex flex-wrap items-center gap-2">
          <ErrorNote>{financeErrorText(error, t)}</ErrorNote>
          <Button type="button" size="sm" variant="outline" onClick={() => onUseAdjustment(month)}>
            {t("financeClose.adjust.useAdjustment", { month: fmt.month(month) })}
          </Button>
        </div>
      );
    }
  }
  if (financeErrorCode(error) === "source_covers_entry") {
    const service = financeErrorDetail(error, "service");
    const from = financeErrorDetail(error, "from");
    const serviceName = service
      ? (BUSINESS_SOURCE_SERVICES as Readonly<Record<string, { tr: string } | undefined>>)[service]?.tr ?? service
      : null;
    return (
      <div data-entry-refusal="source_covers_entry">
        <ErrorNote>
          {serviceName && from && isBusinessDay(from)
            ? t("finance.errors.sourceCovers", { service: serviceName, day: fmt.day(from) })
            : financeErrorText(error, t)}
        </ErrorNote>
      </div>
    );
  }
  if (adjusting && adjustsMonthRefused(error)) return <ErrorNote>{t("financeClose.adjust.refused")}</ErrorNote>;
  return <ErrorNote>{financeErrorText(error, t)}</ErrorNote>;
}
