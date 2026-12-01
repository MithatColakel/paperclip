import { Check } from "lucide-react";
import type { BusinessSourceTestResult } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { AdmobTestPass } from "./AdmobKeyFlowParts";
import { AppsflyerTestPass } from "./AppsflyerKeyFlowParts";
import { DigitaloceanTestPass } from "./DigitaloceanKeyFlowParts";
import { ToneBox } from "./FinanceBits";
import { useFinanceFormat } from "./finance-format";

/**
 * Fork (finance): a passing "Dene" of "Anahtar girişi" (`SourceKeyFlowPage`, doc §7.3) in the service's own words:
 * Adapty's three figures of yesterday, AppsFlyer's counts (§8.9.8), and (Fork (finance) AdMob/DigitalOcean, §8.10,
 * §8.11) AdMob's estimated earnings and DigitalOcean's chosen projects with their invoice and estimate.
 */

type TestPassResult = Extract<BusinessSourceTestResult, { ok: true }>;

/** Adapty's passing "Dene": yesterday's customers-paid, after-commission and net figures. */
function AdaptyTestPass({ result }: { result: Extract<TestPassResult, { kind?: undefined }> }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  return (
    <ToneBox tone="ok" role="status" data-finance-test="ok" className="flex flex-col gap-2.5 px-3.5 py-3">
      <span className="flex items-center gap-2 text-sm font-semibold">
        <Check aria-hidden="true" className="size-4 shrink-0" />
        {t("finance.key.s3.okTitle")}
      </span>
      <div className="max-w-md overflow-hidden rounded-lg border border-border bg-background text-foreground">
        <div className="bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">
          {t("finance.key.s3.okDay", { day: fmt.day(result.day) })}
        </div>
        {(
          [
            ["gross", result.customersPaidCents],
            ["proceeds", result.proceedsCents],
            ["net", result.netCents],
          ] as const
        ).map(([key, cents]) => (
          <div key={key} className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-sm">
            <span>{t(`finance.key.s3.${key}`)}</span>
            <span className="font-semibold tabular-nums">{fmt.money(cents)}</span>
          </div>
        ))}
      </div>
      <span className="text-(length:--text-compact) text-foreground">{t("finance.key.s3.okNote")}</span>
    </ToneBox>
  );
}

/** A passing "Dene" in the service's own words. */
export function KeyFlowTestPass({ result }: { result: TestPassResult }) {
  switch (result.kind) {
    case "attribution":
      return <AppsflyerTestPass result={result} />;
    case "admob":
      return <AdmobTestPass result={result} />;
    case "digitalocean":
      return <DigitaloceanTestPass result={result} />;
    default:
      return <AdaptyTestPass result={result} />;
  }
}

