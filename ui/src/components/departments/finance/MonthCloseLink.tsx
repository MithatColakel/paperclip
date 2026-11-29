import { useId } from "react";
import type { BusinessDay, BusinessFinanceAccess, BusinessMonth } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { closeLinkMonth } from "./close-model";
import { useFinanceFormat } from "./finance-format";
import { financeClosePath } from "./finance-model";

/** Ay kapanışı opens for owners only, once `features.monthClose` is on (doc §11.3: hidden until phase 3 ships). */
export function monthCloseLinkVisible(access: Pick<BusinessFinanceAccess, "role" | "features"> | null | undefined): boolean {
  return access?.role === "owner" && access.features?.monthClose === true;
}

/**
 * Fork (finance, phase 3): "{Ay YYYY} kapanışını aç" on Genel bakış (the note box, where draft FinansGenel put its
 * phase-3 link): the viewed month once it has ended, else the month before (`closeLinkMonth`).
 */
export function MonthCloseLink({
  access,
  month,
  asOfDay,
  className,
}: {
  access: Pick<BusinessFinanceAccess, "role" | "features">;
  month: BusinessMonth;
  asOfDay: BusinessDay;
  className?: string;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  if (!monthCloseLinkVisible(access)) return null;
  const target = closeLinkMonth(month, asOfDay);
  return (
    <Link to={financeClosePath(target)} data-finance-close-link={target} className={className}>
      {t("financeClose.links.open", { month: fmt.month(target) })}
    </Link>
  );
}

/**
 * Fork (finance, phase 3): "Ay sonu karşılaştırması" on Kaynaklar. Draft FinansKaynaklar drew the month-end comparison
 * there; it moved to Ay kapanışı (§11.4 #21), so Kaynaklar keeps the heading, says what is compared and links the
 * close of the viewed month once it has ended, else of the month before.
 */
export function MonthCloseSection({
  access,
  month,
  asOfDay,
}: {
  access: Pick<BusinessFinanceAccess, "role" | "features">;
  month: BusinessMonth;
  asOfDay: BusinessDay;
}) {
  const { t } = useForkTranslation();
  const titleId = useId();
  if (!monthCloseLinkVisible(access)) return null;
  return (
    <section aria-labelledby={titleId} data-finance-close-section="" className="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-5 py-4">
      <h2 id={titleId} className="text-base font-semibold text-foreground">
        {t("financeClose.links.sectionTitle")}
      </h2>
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeClose.links.sectionText")}</p>
      <MonthCloseLink
        access={access}
        month={month}
        asOfDay={asOfDay}
        className="self-start text-(length:--text-compact) font-medium text-foreground underline underline-offset-4"
      />
    </section>
  );
}
