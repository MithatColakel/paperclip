import { useId } from "react";
import { ChevronRight } from "lucide-react";
import { businessFinanceLocale, type BusinessAttentionItem, type BusinessMonth } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import { attentionText } from "./attention-text";
import { ATTENTION_GROUPS, attentionAction, attentionHref } from "./overview-model";

/**
 * Fork (finance): "Dikkat isteyenler" (doc §4.1.4, draft FinansGenel). Each item the server found, most severe first:
 * its group ("Bütçe ve para", "Pazarlama", "Veri"), its title and detail in the UI language (worded here from the
 * item's kind and values, decision 11 of the phase-1b integration; the server's Turkish text only when this build
 * cannot word it) and one action: the open card in the Decision Center, or the page the server named (Kaynaklar,
 * Bütçe, "Gider gir", Kayıtlar's estimated rows). Items of a later phase are left out by the caller
 * (`visibleAttention`). `compact`: the phone's version, without the section frame. `month`: the list's month when it is
 * not the current one (`attentionLinkMonth`), carried by the ledger links.
 */
export function AttentionList({
  items,
  compact = false,
  month = null,
}: {
  items: readonly BusinessAttentionItem[];
  compact?: boolean;
  month?: BusinessMonth | null;
}) {
  const { t, i18n } = useForkTranslation();
  const locale = businessFinanceLocale(i18n.language);
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      data-finance-block="attention"
      className={cn("flex flex-col gap-1", compact ? "" : "rounded-xl border border-border bg-card px-5 py-4")}
    >
      <h2 id={titleId} className={cn("mb-1.5 font-semibold text-foreground", compact ? "text-sm" : "text-base")}>
        {t("financeOverview.attention.title")}
      </h2>
      {items.length === 0 ? (
        <p data-finance-attention="none" className="text-sm text-muted-foreground">
          {t("financeOverview.attention.none")}
        </p>
      ) : (
        <ul className="flex flex-col">
          {items.map((item, index) => {
            const href = attentionHref(item, { month });
            const action = attentionAction(item);
            const words = attentionText(item, t, locale);
            return (
              <li
                key={`${item.kind}:${index}`}
                data-finance-attention={item.kind}
                data-finance-severity={item.severity}
                className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 py-3"
              >
                <span className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
                  <FinancePill tone={item.severity === "high" ? "danger" : "warn"} className="self-start">
                    {t(`financeOverview.attention.groups.${ATTENTION_GROUPS[item.kind]}`)}
                  </FinancePill>
                  <span className="text-sm font-medium text-foreground">{words.title}</span>
                  {words.detail ? <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{words.detail}</span> : null}
                </span>
                {href ? (
                  <Button asChild variant="outline" size="sm">
                    <Link to={href} data-finance-attention-action={action}>
                      {t(`financeOverview.attention.actions.${action}`)}
                      <ChevronRight aria-hidden="true" />
                    </Link>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
