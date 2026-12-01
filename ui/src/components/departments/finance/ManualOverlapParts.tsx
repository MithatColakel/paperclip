import { useCallback, useState } from "react";
import type { BusinessManualOverlapDetails } from "@paperclipai/shared";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { ErrorNote, ToneBox } from "./FinanceBits";
import { manualOverlapDetails, overlapCategoryLabel } from "./admob-digitalocean-model";
import { financeErrorCode, financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";

/**
 * Fork (finance) AdMob/DigitalOcean (design note 2026-11-30 §2.4): one record per money. A source that is activated over
 * manual rows of the same money (AdMob's in-app ad income of its product, DigitalOcean's `servers` invoice it replaces)
 * is refused with 409 `manual_overlap` and the rows on the days it will own. The key flow lists them (day, vendor,
 * line, amount); on the owner's "Kayıtları iptal et ve bağla" each row is voided with the existing void and one fixed
 * reason ("Yerini {service} kaynağı aldı"), then the activation runs again. A row voided meanwhile counts as done.
 */

export interface OverlapFailure {
  done: number;
  total: number;
  error: unknown;
}

export interface OverlapVoiding {
  overlap: BusinessManualOverlapDetails | null;
  /** Takes the rows of a refused activation; false when the refusal was not `manual_overlap` with rows. */
  takeRefusal: (error: unknown) => boolean;
  clear: () => void;
  voiding: boolean;
  failure: OverlapFailure | null;
  /** Voids the listed rows one by one; true once every one is voided (the caller then activates again). */
  voidAll: () => Promise<boolean>;
}

export function useOverlapVoiding({
  companyId,
  serviceName,
  onVoided,
}: {
  companyId: string;
  serviceName: string;
  /** Some rows were voided (the ledger changed): the caller refreshes its reads. */
  onVoided: () => void;
}): OverlapVoiding {
  const { t } = useForkTranslation();
  const [overlap, setOverlap] = useState<BusinessManualOverlapDetails | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [failure, setFailure] = useState<OverlapFailure | null>(null);

  const voidAll = async (): Promise<boolean> => {
    if (!overlap || voiding) return false;
    // The reason is a fixed text with the service's name only (a void reason never carries figures).
    const reason = t("finance.key.overlap.reason", { service: serviceName });
    setVoiding(true);
    setFailure(null);
    let done = 0;
    try {
      for (const entry of overlap.entries) {
        try {
          await businessFinanceApi.voidEntry(companyId, entry.entryId, { reason });
        } catch (error) {
          if (financeErrorCode(error) !== "entry_already_voided") throw error;
        }
        done += 1;
      }
      return true;
    } catch (error) {
      setFailure({ done, total: overlap.entries.length, error });
      return false;
    } finally {
      setVoiding(false);
      if (done > 0) onVoided();
    }
  };

  const takeRefusal = useCallback((error: unknown) => {
    const details = manualOverlapDetails(error);
    if (!details) return false;
    setOverlap(details);
    setFailure(null);
    return true;
  }, []);
  const clear = useCallback(() => {
    setOverlap(null);
    setFailure(null);
  }, []);

  return { overlap, takeRefusal, clear, voiding, failure, voidAll };
}

/** The manual rows the source will replace, with what voiding them means; the footer's button confirms. */
export function ManualOverlapList({
  overlap,
  serviceName,
  failure,
}: {
  overlap: BusinessManualOverlapDetails;
  serviceName: string;
  failure: OverlapFailure | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const cell = "px-3 py-1.5";
  return (
    <ToneBox tone="warn" role="status" data-finance-overlap="" className="flex flex-col gap-2.5 px-3.5 py-3">
      <span className="text-sm font-semibold">{t("finance.key.overlap.title")}</span>
      <span className="text-sm leading-relaxed text-foreground">
        {t("finance.key.overlap.text", { service: serviceName, day: fmt.day(overlap.from) })}
      </span>
      <div className="overflow-x-auto rounded-lg border border-border bg-background text-foreground">
        <table className="w-full text-(length:--text-compact)">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={`${cell} text-left font-medium`}>{t("finance.key.overlap.day")}</th>
              <th scope="col" className={`${cell} text-left font-medium`}>{t("finance.key.overlap.vendor")}</th>
              <th scope="col" className={`${cell} text-left font-medium`}>{t("finance.key.overlap.category")}</th>
              <th scope="col" className={`${cell} text-right font-medium`}>{t("finance.key.overlap.amount")}</th>
            </tr>
          </thead>
          <tbody>
            {overlap.entries.map((entry) => (
              <tr key={entry.entryId} data-finance-overlap-entry={entry.entryId} className="border-t border-border">
                <td className={`${cell} whitespace-nowrap`}>{fmt.day(entry.day)}</td>
                <td className={`${cell} break-words`}>{entry.vendor ?? "—"}</td>
                <td className={cell}>{overlapCategoryLabel(entry.category, t)}</td>
                <td className={`${cell} whitespace-nowrap text-right tabular-nums`}>{fmt.money(entry.usdCents, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {overlap.total > overlap.entries.length ? (
        <span className="text-xs text-muted-foreground">
          {t("finance.key.overlap.more", { shown: fmt.count(overlap.entries.length), total: fmt.count(overlap.total) })}
        </span>
      ) : null}
      {failure ? (
        <ErrorNote>
          {t("finance.key.overlap.voidFailed", {
            done: fmt.count(failure.done),
            total: fmt.count(failure.total),
            reason: financeErrorText(failure.error, t),
          })}
        </ErrorNote>
      ) : null}
    </ToneBox>
  );
}
