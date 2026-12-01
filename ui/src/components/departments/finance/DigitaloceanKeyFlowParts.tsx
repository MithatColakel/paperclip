import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import type { BusinessDigitaloceanTestPass, BusinessSourceView } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { ProjectNamesField } from "./DigitaloceanSourceParts";
import { ErrorNote, ToneBox } from "./FinanceBits";
import { parseProjectNames, projectNamesText, sameProjectNames } from "./admob-digitalocean-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";

/**
 * Fork (finance) AdMob/DigitalOcean: the DigitalOcean parts of "Anahtar girişi" (`SourceKeyFlowPage`, doc §8.11). "Dene"
 * shows each chosen project as found on the invoice or not, the project names the items carried (names only), the
 * items without a project (booked by no source), the chosen projects' last invoice and this month's estimate (or that
 * this month's amount comes with the invoice). When a chosen name is not seen (`project_not_found`), the owner fixes the
 * names here (`PATCH /sources/:id { projectNames }`, which clears the stored "Dene") and tests again.
 */

function Row({ label, value, tone }: { label: string; value: string | null; tone?: "muted" }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-sm">
      <span className={cn("min-w-0", tone === "muted" && "text-muted-foreground")}>{label}</span>
      {value !== null ? <span className="shrink-0 font-semibold tabular-nums">{value}</span> : null}
    </div>
  );
}

/** A passing "Dene" of a DigitalOcean source. */
export function DigitaloceanTestPass({ result }: { result: BusinessDigitaloceanTestPass }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const estimate = result.previewReadable ? result.estimate : null;
  return (
    <ToneBox tone="ok" role="status" data-finance-test="ok" data-finance-test-kind="digitalocean" className="flex flex-col gap-2.5 px-3.5 py-3">
      <span className="flex items-center gap-2 text-sm font-semibold">
        <Check aria-hidden="true" className="size-4 shrink-0" />
        {t("finance.key.s3.okTitle")}
      </span>
      <div className="max-w-md overflow-hidden rounded-lg border border-border bg-background text-foreground">
        <div className="bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">{t("financeDigitalocean.key.s3.projects")}</div>
        {result.projects.map((project) => (
          <div
            key={project.name}
            data-finance-do-project={project.seen ? "seen" : "missing"}
            className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-sm"
          >
            <span className="min-w-0 break-all">{project.name}</span>
            <span className={cn("flex shrink-0 items-center gap-1 text-(length:--text-compact)", project.seen ? "text-foreground" : "text-destructive")}>
              {project.seen ? <Check aria-hidden="true" className="size-3.5" /> : <X aria-hidden="true" className="size-3.5" />}
              {t(project.seen ? "financeDigitalocean.key.s3.found" : "financeDigitalocean.key.s3.notFound")}
            </span>
          </div>
        ))}
        <div data-finance-do-invoice="">
          {result.invoice ? (
            <Row label={t("financeDigitalocean.key.s3.invoice", { month: fmt.month(result.invoice.month) })} value={fmt.money(result.invoice.cents, 2)} />
          ) : (
            <Row label={t("financeDigitalocean.key.s3.invoiceNone")} value={null} tone="muted" />
          )}
        </div>
        <div data-finance-do-estimate={estimate ? "" : "none"}>
          {estimate ? (
            <Row label={t("financeDigitalocean.key.s3.estimate", { month: fmt.month(estimate.month) })} value={fmt.money(estimate.cents, 2)} />
          ) : (
            <Row label={t("financeDigitalocean.key.s3.estimateNone")} value={null} tone="muted" />
          )}
        </div>
      </div>
      <div className="flex flex-col gap-1.5" data-finance-do-names-seen="">
        <span className="text-(length:--text-compact) font-medium text-foreground">{t("financeDigitalocean.key.s3.namesSeen")}</span>
        {result.namesSeen.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {result.namesSeen.map((name, index) => (
              <li key={`${index}:${name}`} className="rounded-md border border-border bg-background px-1.5 py-0.5 text-xs text-foreground">
                {name}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-(length:--text-compact) text-muted-foreground">{t("financeDigitalocean.key.s3.namesSeenNone")}</span>
        )}
      </div>
      <span data-finance-do-unassigned="" className="text-(length:--text-compact) text-foreground">
        {result.unassignedItems > 0
          ? t("financeDigitalocean.key.s3.unassigned", { count: result.unassignedItems })
          : t("financeDigitalocean.key.s3.unassignedNone")}
      </span>
      <span className="text-(length:--text-compact) text-foreground">{t("financeDigitalocean.key.s3.okNote")}</span>
    </ToneBox>
  );
}

/**
 * The project names of a DigitalOcean source, changed from the key flow (after `project_not_found`, or to check the
 * projects after a pass). Saving clears the stored "Dene" on the server, so the flow tests again (`onSaved`).
 */
export function DigitaloceanProjectsEditor({
  companyId,
  source,
  onSaved,
  onCancel,
}: {
  companyId: string;
  source: BusinessSourceView;
  onSaved: () => void;
  /** Null when the editor stays open (a chosen name was not found: it must change). */
  onCancel: (() => void) | null;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const current = source.digitalocean?.projectNames ?? [];
  const [text, setText] = useState(() => projectNamesText(current));
  const parsed = parseProjectNames(text);
  const unchanged = parsed.ok && sameProjectNames(parsed.names, current);
  const save = useMutation({
    mutationFn: (names: string[]) => businessFinanceApi.updateSource(companyId, source.id, { projectNames: names }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
      onSaved();
    },
  });
  return (
    <div data-finance-do-editor="" className="flex w-full max-w-md flex-col gap-3 rounded-lg border border-border bg-background px-3.5 py-3">
      <ProjectNamesField
        value={text}
        onChange={(value) => {
          setText(value);
          if (save.isError) save.reset();
        }}
      />
      <p className="text-xs leading-relaxed text-muted-foreground">{t("financeDigitalocean.key.edit.note")}</p>
      {save.isError ? <ErrorNote>{financeErrorText(save.error, t)}</ErrorNote> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={!parsed.ok || unchanged || save.isPending}
          onClick={() => {
            if (parsed.ok) save.mutate(parsed.names);
          }}
        >
          {save.isPending ? t("financeDigitalocean.key.edit.saving") : t("financeDigitalocean.key.edit.save")}
        </Button>
        {onCancel ? (
          <Button type="button" size="sm" variant="outline" disabled={save.isPending} onClick={onCancel}>
            {t("financeDigitalocean.key.edit.cancel")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
