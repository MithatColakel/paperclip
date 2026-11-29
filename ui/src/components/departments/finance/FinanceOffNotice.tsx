import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { ToneBox } from "./FinanceBits";
import { FINANCE_PATH, FINANCE_SETUP_PAGE } from "./finance-model";

/**
 * Fork (finance, decision 10 of round 6; phase 1b): "Finans bu şirkette kapalı" for owners while the module is off, on
 * Kaynaklar, both setup pages and the phase-1b pages (`financeOffForOwner`). `text` says what works on that page
 * meanwhile and what waits for Finance. Since Kurulum exists (phase 1b) the notice no longer switches the module on
 * itself (the phase-1a stop-gap "Finans'ı aç"): "Finans'ı kur" opens Kurulum, whose "Kurulumu başlat" does
 * (`POST /enable`), and every finance query is read again from there. On a phone the link sits under the text.
 */
export function FinanceOffNotice({ text }: { companyId?: string; text: string }) {
  const { t } = useForkTranslation();
  return (
    <ToneBox
      tone="neutral"
      role="status"
      aria-label={t("finance.off.title")}
      data-finance-off=""
      className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="text-sm font-semibold">{t("finance.off.title")}</h2>
        <p className="text-sm leading-relaxed text-foreground">{text}</p>
      </div>
      <Button asChild className="self-start">
        <Link to={FINANCE_SETUP_PAGE ?? FINANCE_PATH} data-finance-off-setup="">
          {t("finance.off.setup")}
        </Link>
      </Button>
    </ToneBox>
  );
}
