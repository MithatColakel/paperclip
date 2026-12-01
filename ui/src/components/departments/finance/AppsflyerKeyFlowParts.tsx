import { Check } from "lucide-react";
import {
  formatCurrencyCents,
  type BusinessAttributionTestPass,
  type BusinessProviderShapeSeen,
  type BusinessSourceService,
} from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { ToneBox } from "./FinanceBits";
import { useFinanceFormat } from "./finance-format";

/**
 * Fork (finance) AppsFlyer (doc §8.9): the AppsFlyer parts of "Anahtar girişi" (`SourceKeyFlowPage`). The steps an
 * AppsFlyer admin takes (the token is created in Security Center as "Paperclip Finans" and handed to the owner outside
 * Paperclip, never to an agent; one token serves both apps), the "Dene" result (the app AppsFlyer named and yesterday's
 * UTC counts and cost) and the names an answer of an unexpected shape carried (never a value). The steps and the side
 * panel's lines are in `key-flow-profiles.ts` with the other services'.
 */

/** A passing "Dene" of an AppsFlyer source: the app, then yesterday's (UTC) counts and cost in the app's currency. */
export function AppsflyerTestPass({ result }: { result: BusinessAttributionTestPass }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const rows: Array<[string, string]> = [
    ["app", result.appName ? `${result.appName} (${result.appId})` : result.appId],
    ["currency", result.currency],
    ["installs", fmt.count(result.installs)],
    ["clicks", fmt.count(result.clicks)],
    ["impressions", fmt.count(result.impressions)],
    [
      "cost",
      result.costCents === null
        ? t("financeAttribution.key.s3.costNone")
        : formatCurrencyCents(result.costCents, result.currency, { locale: fmt.locale }),
    ],
  ];
  return (
    <ToneBox tone="ok" role="status" data-finance-test="ok" data-finance-test-kind="attribution" className="flex flex-col gap-2.5 px-3.5 py-3">
      <span className="flex items-center gap-2 text-sm font-semibold">
        <Check aria-hidden="true" className="size-4 shrink-0" />
        {t("finance.key.s3.okTitle")}
      </span>
      <div className="max-w-md overflow-hidden rounded-lg border border-border bg-background text-foreground">
        <div className="bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">
          {t("financeAttribution.key.s3.okDay", { day: fmt.day(result.day) })}
        </div>
        {rows.map(([key, value]) => (
          <div key={key} className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-sm">
            <span>{t(`financeAttribution.key.s3.${key}`)}</span>
            <span className="min-w-0 break-all text-right font-semibold tabular-nums">{value}</span>
          </div>
        ))}
      </div>
      <span className="text-(length:--text-compact) text-foreground">{t("financeAttribution.key.s3.okNote")}</span>
    </ToneBox>
  );
}

/**
 * What the names of a part are called: AppsFlyer's report header and app list; Fork (finance) AdMob/DigitalOcean: AdMob's
 * token, account and report answers, DigitalOcean's invoice list, items and the projects the items carried.
 */
function seenLabelKey(part: BusinessProviderShapeSeen["part"], service: BusinessSourceService | null): string {
  if (service === "admob" && (part === "token" || part === "account" || part === "report")) return `financeAdmob.seen.${part}`;
  if (service === "digitalocean" && (part === "invoices" || part === "items" || part === "projects")) return `financeDigitalocean.seen.${part}`;
  if (part === "report") return "financeAttribution.key.s3.seenReport";
  if (part === "app_list") return "financeAttribution.key.s3.seenAppList";
  return "finance.key.s3.seenFields";
}

/**
 * The names an unexpected answer carried (the report's CSV header or the app list's fields), for the developer. A
 * DigitalOcean `projects` list is the project names the invoice items carried: the owner fixes a chosen name from it,
 * so its note says that instead (`note`).
 */
export function ProviderShapeSeen({
  seen,
  service = null,
  note,
}: {
  seen: BusinessProviderShapeSeen;
  service?: BusinessSourceService | null;
  note?: string;
}) {
  const { t } = useForkTranslation();
  return (
    <div className="flex flex-col gap-1.5" data-finance-test-seen={seen.part}>
      <span className="text-(length:--text-compact) font-medium text-foreground">{t(seenLabelKey(seen.part, service))}</span>
      {seen.names.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {seen.names.map((name, index) => (
            <li key={`${index}:${name}`} className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-xs text-foreground">
              {name}
            </li>
          ))}
        </ul>
      ) : null}
      <span className="text-xs leading-relaxed text-muted-foreground">{note ?? t("financeAttribution.key.s3.seenNote")}</span>
    </div>
  );
}
