import type { ReactNode } from "react";
import { formatRatio, type BusinessReturnsView, type BusinessVerdict } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill, ToneBox } from "./FinanceBits";
import { useFinanceFormat } from "./finance-format";
import { financeHueStyle, financeToneIconColor, financeToneStyle, type FinanceTone } from "./finance-model";
import { VERDICT_TONE, ratioBars } from "./money-tabs-model";

/**
 * Fork (finance, phase 2): pieces the campaign and room "Para" tabs share (doc §11.1, §11.3): the verdict pill, a tile
 * and the "Her 1 $ kaç $ getirdi" bars. Tokens only; charts are boxes with `role="img"` and a text alternative.
 */

/** "Kârlı", "Sınırda", "Zararda", "Erken" in the verdict's tone (§4.5). */
export function VerdictPill({ verdict, className }: { verdict: BusinessVerdict; className?: string }) {
  const { t } = useForkTranslation();
  return (
    <FinancePill tone={VERDICT_TONE[verdict]} data-finance-verdict={verdict} className={className}>
      {t(`financeTabs.verdicts.${verdict}`)}
    </FinancePill>
  );
}

/** One summary tile: label, value and note; a tone draws it as a tinted box with the value in the tone's colour. */
export function MoneyTile({
  tileKey,
  label,
  value,
  note,
  tone = null,
  valueTone = null,
  children,
  action,
}: {
  tileKey: string;
  label: ReactNode;
  value: string;
  note?: ReactNode;
  /** Tints the whole tile (the campaign's "Harcanan her 1 $" in its verdict's tone). */
  tone?: FinanceTone | null;
  /** Colours only the value (the room's "Zararda duran harcama"). */
  valueTone?: FinanceTone | null;
  children?: ReactNode;
  /** Under the note (a failed read's "Tekrar dene"). */
  action?: ReactNode;
}) {
  const colour = tone ?? valueTone;
  const body = (
    <>
      <span className="text-xs font-medium">{label}</span>
      <span className="text-2xl font-semibold tabular-nums" style={colour ? { color: financeToneIconColor(colour) } : undefined}>
        {value}
      </span>
      {children}
      {note ? <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{note}</span> : null}
      {action}
    </>
  );
  return tone ? (
    <ToneBox tone={tone} data-finance-tile={tileKey} className="flex flex-col gap-1.5 px-5 py-4">
      {body}
    </ToneBox>
  ) : (
    <div data-finance-tile={tileKey} className="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-5 py-4 text-foreground">
      {body}
    </div>
  );
}

/** A thin decorative bar (0–100) in a status hue of the token layer on the muted track (Bütçe's bar hues). */
export function HueBar({ width, hue, className }: { width: number; hue: string; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("block h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}>
      <span className="status-fill block h-full rounded-full" style={{ ...financeHueStyle(hue), width: `${Math.max(0, Math.min(100, width))}%` }} />
    </span>
  );
}

/**
 * "Her 1 $ kaç $ getirdi": the 7, 30 and 60-day figures of a campaign against its target, the target being the dashed
 * right end of each track (a figure above the target fills the track).
 */
export function RatioBars({
  ratios,
  target,
  tone,
}: {
  ratios: BusinessReturnsView["rows"][number]["ratios"];
  target: string;
  tone: FinanceTone;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const bars = ratioBars(ratios, target);
  const ratio = (value: string | null) => formatRatio(value, { locale: fmt.locale });
  const label = t("financeTabs.ratioBars.label", {
    d7: ratio(ratios.d7),
    d30: ratio(ratios.d30),
    d60: ratio(ratios.d60),
    target: ratio(target),
  });
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5" data-finance-ratio-bars="">
      <span className="text-xs font-semibold text-muted-foreground">{t("financeTabs.ratioBars.title")}</span>
      <div role="img" aria-label={label} className="flex flex-col gap-1.5 text-xs text-muted-foreground">
        {bars.map((bar) => (
          <span key={bar.age} aria-hidden="true" className="flex items-center gap-2">
            <span className="w-16 shrink-0">{t("financeTabs.ratioBars.age", { days: bar.age })}</span>
            <span className="relative block h-2 min-w-0 flex-1 rounded-sm border-r-2 border-dashed border-muted-foreground bg-muted">
              <span
                className="status-fill absolute inset-y-0 left-0 rounded-sm"
                style={{ ...financeToneStyle(tone), width: `${bar.width}%` }}
              />
            </span>
            <span className="w-14 shrink-0 text-right font-semibold tabular-nums text-foreground">{ratio(bar.ratio)}</span>
          </span>
        ))}
      </div>
      <span className="text-xs text-muted-foreground">{t("financeTabs.ratioBars.target", { target: ratio(target) })}</span>
    </div>
  );
}
