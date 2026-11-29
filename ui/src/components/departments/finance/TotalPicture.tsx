import { useId } from "react";
import { compareCents, type BusinessTotalPicture } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { useOverviewFormat } from "./overview-format";

type Origin = "ad" | "organic" | "unknown";

const ORIGIN_SWATCH: Record<Origin, string> = {
  ad: "bg-foreground",
  organic: "bg-muted-foreground",
  unknown: "bg-border",
};

/** A share as a display width (0–100); the shared `percent` already rounded it once. */
function shareWidth(value: string | null): number {
  const share = value === null ? 0 : Number(value);
  return Number.isFinite(share) ? Math.max(0, Math.min(100, share)) : 0;
}

/**
 * Fork (finance, phase 2): "Toplam resim: reklamla gelen, reklamsız gelen" (draft FinansGetiri, doc §4.6). The month's
 * new subscribers by where they came from with what they paid so far, the total ratio (every new subscriber's income ÷
 * the whole marketing spend) and the ad-only ratio, with the two ways the campaign table can mislead. Every figure is
 * the server's `totalPicture` of the chosen product (§4.6); "Belirsiz" shows only when it is not zero.
 */
export function TotalPicture({
  picture,
  scope,
  period,
}: {
  picture: BusinessTotalPicture;
  /** "Bütün ürünler birlikte" or the chosen product's name. */
  scope: string;
  /** The days the figures cover ("1–27 Kas"). */
  period: string;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const unknownShows = picture.unknown.subscribers > 0 || compareCents(picture.unknown.incomeCents, "0") !== 0;
  const origins: Origin[] = unknownShows ? ["ad", "organic", "unknown"] : ["ad", "organic"];
  const share = (origin: Origin) =>
    origin === "ad" ? picture.adSharePercent : origin === "organic" ? picture.organicSharePercent : picture.unknownSharePercent;
  const barLabel =
    picture.newSubscribers > 0
      ? origins.map((origin) => t(`financeReturns.picture.barPart.${origin}`, { share: fmt.percent(share(origin)) })).join(" · ")
      : t("financeReturns.picture.barEmpty");

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5" data-finance-total-picture="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeReturns.picture.title")}
        </h2>
        <span className="text-(length:--text-compact) text-muted-foreground">{t("financeReturns.picture.scope", { scope, period })}</span>
      </div>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-stretch">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div role="img" aria-label={barLabel} className="flex h-3 overflow-hidden rounded-md bg-muted" data-finance-picture-bar="">
            {picture.newSubscribers > 0
              ? origins.map((origin) => (
                  <span key={origin} className={ORIGIN_SWATCH[origin]} style={{ width: `${shareWidth(share(origin))}%` }} />
                ))
              : null}
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-120 border-collapse text-sm">
              <thead>
                <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                  <th scope="col" className="px-4 py-2 font-medium">{t("financeReturns.picture.from")}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeReturns.picture.subscribers")}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeReturns.picture.share")}</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">{t("financeReturns.picture.income")}</th>
                </tr>
              </thead>
              <tbody>
                {origins.map((origin) => (
                  <tr key={origin} className="border-t border-border align-top" data-finance-picture-row={origin}>
                    <th scope="row" className="px-4 py-2.5 text-left font-normal">
                      <span className="flex items-start gap-2.5">
                        <span aria-hidden="true" className={cn("mt-1 size-2.5 shrink-0 rounded-sm", ORIGIN_SWATCH[origin])} />
                        <span className="flex flex-col gap-0.5">
                          <span className="text-foreground">{t(`financeReturns.picture.origin.${origin}`)}</span>
                          <span className="text-xs text-muted-foreground">{t(`financeReturns.picture.originNote.${origin}`)}</span>
                        </span>
                      </span>
                    </th>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{fmt.count(picture[origin].subscribers)}</td>
                    <td className="px-3 py-2.5 text-right text-(length:--text-compact) text-muted-foreground">{fmt.percent(share(origin))}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-foreground">{fmt.money(picture[origin].incomeCents)}</td>
                  </tr>
                ))}
                <tr className="border-t border-border font-semibold text-foreground" data-finance-picture-row="total">
                  <th scope="row" className="px-4 py-2.5 text-left">
                    <span className="flex flex-col gap-0.5 pl-5">
                      <span>{t("financeReturns.picture.origin.total")}</span>
                      <span className="text-xs font-normal text-muted-foreground">{t("financeReturns.picture.originNote.total")}</span>
                    </span>
                  </th>
                  <td className="px-3 py-2.5 text-right tabular-nums">{fmt.count(picture.newSubscribers)}</td>
                  <td className="px-3 py-2.5 text-right text-(length:--text-compact)">{picture.newSubscribers > 0 ? fmt.percent("100") : "—"}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{fmt.money(picture.newIncomeCents)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-muted/40 px-5 py-4 lg:w-80 lg:shrink-0" data-finance-picture-ratio="">
          <span className="text-xs font-medium text-muted-foreground">{t("financeReturns.picture.ratioLabel")}</span>
          <span className="text-2xl font-semibold text-foreground">
            {picture.ratio === null ? "—" : t("financeReturns.picture.brought", { ratio: fmt.ratio(picture.ratio) })}
          </span>
          <span className="text-(length:--text-compact) leading-relaxed text-foreground">
            {picture.ratio === null
              ? t("financeReturns.picture.ratioNone")
              : t("financeReturns.picture.ratioText", { spend: fmt.money(picture.marketingSpendCents), income: fmt.money(picture.newIncomeCents) })}
          </span>
          <div className="flex flex-col gap-0.5 border-t border-border pt-2.5" data-finance-picture-ad-ratio="">
            <span className="text-xs font-medium text-muted-foreground">{t("financeReturns.picture.adRatioLabel")}</span>
            <span className="text-base font-semibold text-foreground">{fmt.ratio(picture.adRatio)}</span>
            <span className="text-(length:--text-compact) leading-relaxed text-foreground">
              {picture.adRatio === null
                ? t("financeReturns.picture.adRatioNone")
                : t("financeReturns.picture.adRatioText", { spend: fmt.money(picture.adSpendCents), income: fmt.money(picture.ad.incomeCents) })}
            </span>
          </div>
          {picture.monthOpen ? (
            <span className="text-xs leading-snug text-muted-foreground" data-finance-picture-open="">
              {t("financeReturns.picture.monthOpen")}
            </span>
          ) : null}
        </div>
      </div>
      <p className="text-(length:--text-compact) leading-relaxed text-foreground">{t("financeReturns.picture.explain")}</p>
    </section>
  );
}
