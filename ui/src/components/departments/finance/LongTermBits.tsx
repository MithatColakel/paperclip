import { useId } from "react";
import { Check } from "lucide-react";
import type { BusinessLongTermView } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { ToneBox } from "./FinanceBits";
import { sourceCodeText } from "./finance-errors";
import { financeToneIconColor, type FinanceTone } from "./finance-model";
import { instantDay } from "./history-model";
import {
  longTermMinHistory,
  longTermProduct,
  longTermReadIssues,
  type LongTermExpected,
  type LongTermReadSource,
  type LongTermRow,
} from "./long-term-model";
import { useOverviewFormat } from "./overview-format";
import { RETURNS_VERDICT_TONE, returnsChannelKey } from "./returns-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Fork (finance, phase 3): the pieces of "60 günden sonrası" (draft FinansUzunVade, doc §6.5, §11.1) that the table and
 * the detail share: the line under a campaign's name, the dashed "12 ayda beklenen" pill and the "Tahmin nasıl
 * yapılır" panel. Tokens only.
 */

/**
 * "Örnek uygulama A · Apple Ads" (the draft's line under the name, in Getiri's words): the product from the view's
 * `products` ("Görme iznin olmayan bir ürün" when the server hides its name) and the channel, both always sent since
 * decision 7 of the phase-3 integration.
 */
export function longTermRowSub(row: Pick<LongTermRow, "projectId" | "channel">, products: BusinessLongTermView["products"], t: Translate): string {
  const product = longTermProduct(row, products);
  const productText =
    product.kind === "named" ? product.name : product.kind === "hidden" ? t("financeReturns.product.hidden") : t("financeReturns.product.all");
  return [productText, ...(row.channel ? [t(`financeReturns.channels.${returnsChannelKey(row.channel)}`)] : [])].join(" · ");
}

/**
 * "12 ayda beklenen" as a dashed pill (the drafts' mark of an expectation built on a forecast): the expected verdict
 * ("Kârlı olması bekleniyor" when it differs from the 60-day one), "Erken" while there is no forecast for a new campaign,
 * else "Tahmin yok". It sits next to the solid 60-day verdict and never replaces it (§6.5).
 */
export function ExpectedVerdictPill({ expected, className }: { expected: LongTermExpected; className?: string }) {
  const { t } = useForkTranslation();
  const tone: FinanceTone =
    expected.kind === "verdict" ? RETURNS_VERDICT_TONE[expected.verdict] : expected.kind === "early" ? "progress" : "neutral";
  const label =
    expected.kind === "verdict"
      ? expected.changed
        ? t(`financeLongTerm.expected.changed.${expected.verdict}`)
        : t(`financeReturns.verdicts.${expected.verdict}`)
      : expected.kind === "early"
        ? t("financeReturns.verdicts.early")
        : t("financeLongTerm.expected.noForecast");
  const color = financeToneIconColor(tone);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-dashed bg-card px-2 py-0.5 text-xs font-semibold",
        className,
      )}
      style={{ color, borderColor: color }}
      data-finance-expected={expected.kind === "verdict" ? expected.verdict : expected.kind}
    >
      {label}
    </span>
  );
}

function readSourceText(source: LongTermReadSource, t: Translate): string {
  if (source.kind === "named") return t("financeLongTerm.reads.source.named", { name: source.name });
  return t(`financeLongTerm.reads.source.${source.kind}`);
}

/**
 * Decision 2 of the phase-3 integration: a notice above the table while an Adapty source's reads beyond 60 days are not
 * verified yet ("doğrulanmadı") or failed ("okunamadı", with the source error's text, the day it failed and the day of
 * the last read that worked). Only this page is affected: the source's status, the daily figures and the next pull stay
 * as they are, so the notice says the 4–12 month values may be missing or older. Nothing shows while every read works.
 */
export function LongTermReads({ view }: { view: Pick<BusinessLongTermView, "reads" | "products"> }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const issues = longTermReadIssues(view);
  if (issues.length === 0) return null;
  const dayOf = (iso: string | null) => {
    const day = instantDay(iso);
    return day ? fmt.day(day) : null;
  };
  const line = (read: (typeof issues)[number]) => {
    const source = readSourceText(read.source, t);
    if (read.state === "unverified") return t("financeLongTerm.reads.unverified", { source });
    const reason = sourceCodeText(read.code, null, t);
    const failedDay = dayOf(read.failedAt);
    const readDay = dayOf(read.readAt);
    return [
      failedDay ? t("financeLongTerm.reads.failedOn", { source, day: failedDay, reason }) : t("financeLongTerm.reads.failed", { source, reason }),
      readDay ? t("financeLongTerm.reads.lastRead", { day: readDay }) : t("financeLongTerm.reads.neverRead"),
    ].join(" ");
  };
  return (
    <ToneBox tone="warn" role="status" aria-labelledby={titleId} data-finance-long-term-reads="" className="flex flex-col gap-2 px-5 py-4">
      <span id={titleId} className="text-sm font-semibold">
        {t("financeLongTerm.reads.title")}
      </span>
      <ul className="flex flex-col gap-1.5">
        {issues.map((read) => (
          <li
            key={read.sourceId}
            data-finance-long-term-read={read.state}
            data-finance-long-term-read-source={read.sourceId}
            className="text-(length:--text-compact) leading-relaxed"
          >
            {line(read)}
          </li>
        ))}
      </ul>
      <span className="text-xs leading-relaxed">{t("financeLongTerm.reads.scope")}</span>
    </ToneBox>
  );
}

/**
 * "Tahmin nasıl yapılır" (the draft's side panel): the campaign's own older cohorts after day 60, the minimum history
 * of a forecast (`rules.minHistoryDays`, 180 days), the product's cohorts when the campaign has none of that age, no
 * separate annual-renewal model (§13.3 item 27; the draft's renewal-rate line is dropped) and that the 60-day
 * measurement still gives the verdict.
 */
export function LongTermMethod({ rules }: { rules: BusinessLongTermView["rules"] }) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const history = longTermMinHistory(rules);
  const items = [
    { key: "history", text: t("financeLongTerm.method.history", history) },
    { key: "fallback", text: t("financeLongTerm.method.fallback") },
    { key: "decision", text: t("financeLongTerm.method.decision") },
  ];
  return (
    <aside aria-labelledby={titleId} className="flex flex-col gap-2.5 rounded-xl border border-border bg-muted/40 px-5 py-4" data-finance-long-term-method="">
      <h3 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeLongTerm.method.title")}
      </h3>
      <ul className="flex flex-col gap-2.5">
        {items.map((item) => (
          <li key={item.key} className="flex items-start gap-2.5 text-(length:--text-compact) leading-relaxed text-foreground" data-finance-long-term-rule={item.key}>
            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
