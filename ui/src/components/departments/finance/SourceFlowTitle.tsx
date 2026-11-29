import { useId } from "react";
import { ArrowLeft } from "lucide-react";
import type { BusinessSourceView } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { SourceStatusPill } from "./FinanceBits";
import { FINANCE_SOURCES_PATH } from "./finance-model";

/** The title row of both connection flows: "{name} bağlantısı", the status pill, the route and flow, the way back. */
export function SourceFlowTitle({ source, title, flow }: { source: BusinessSourceView; title: string; flow: string }) {
  const { t } = useForkTranslation();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 id={titleId} className="text-lg font-semibold leading-snug text-foreground">
            {title}
          </h2>
          <SourceStatusPill status={source.displayStatus} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t("finance.flows.way", { way: t(`finance.ways.${source.mode}`), flow })}
        </p>
      </div>
      <Button asChild variant="outline" size="sm">
        <Link to={FINANCE_SOURCES_PATH}>
          <ArrowLeft aria-hidden="true" />
          {t("finance.common.backToSources")}
        </Link>
      </Button>
    </section>
  );
}
