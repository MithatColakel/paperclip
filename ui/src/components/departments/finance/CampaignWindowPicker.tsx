import { useEffect, useId, useState } from "react";
import type { BusinessDay } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { CAMPAIGN_WINDOW_PRESETS, campaignWindowValid, type CampaignWindowChoice, type CampaignWindowPreset } from "./campaign-panel-model";
import { useOverviewFormat } from "./overview-format";

/**
 * Fork (finance campaign panel, owner 2026-12-03 "zaman aralığı lazım"): which install days the panel's curve, days and
 * keywords count. Presets (the default 120 days, the last 30/60/90 days, since the start) or a custom range; the
 * range the server used is named under the choices.
 */
export function CampaignWindowPicker({
  value,
  onChange,
  window,
}: {
  value: CampaignWindowChoice;
  onChange: (choice: CampaignWindowChoice) => void;
  /** The window the server counted for the current choice; null while loading. */
  window: { fromDay: BusinessDay; throughDay: BusinessDay } | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const labelId = useId();
  const fromId = useId();
  const toId = useId();
  const [custom, setCustom] = useState(value.preset === "custom");
  const [from, setFrom] = useState(value.from ?? window?.fromDay ?? "");
  const [to, setTo] = useState(value.to ?? window?.throughDay ?? "");
  useEffect(() => {
    if (value.preset === "custom") {
      setCustom(true);
      setFrom(value.from ?? "");
      setTo(value.to ?? "");
    }
  }, [value.preset, value.from, value.to]);
  const valid = campaignWindowValid(from, to);

  const pick = (preset: CampaignWindowPreset) => {
    if (preset === "custom") {
      setCustom(true);
      setFrom(value.from ?? window?.fromDay ?? "");
      setTo(value.to ?? window?.throughDay ?? "");
      return;
    }
    setCustom(false);
    onChange({ preset, from: null, to: null });
  };
  const active = custom ? "custom" : value.preset;

  return (
    <section aria-labelledby={labelId} className="flex flex-col gap-2" data-finance-campaign-window="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={labelId} className="text-sm font-semibold text-foreground">
          {t("financeReturns.panel.window.title")}
        </h3>
        <span className="text-xs text-muted-foreground">{t("financeReturns.panel.window.hint")}</span>
      </div>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {CAMPAIGN_WINDOW_PRESETS.map((preset) => {
          const pressed = active === preset;
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={pressed}
              data-finance-window-preset={preset}
              onClick={() => pick(preset)}
              className={cn(
                "inline-flex min-h-8 items-center rounded-full border px-3 text-(length:--text-compact) font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                pressed ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-muted/40",
              )}
            >
              {t(`financeReturns.panel.window.presets.${preset}`)}
            </button>
          );
        })}
      </div>
      {custom ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) onChange({ preset: "custom", from, to });
          }}
          data-finance-window-custom=""
        >
          <label htmlFor={fromId} className="flex flex-col gap-1 text-xs font-medium text-foreground">
            {t("financeReturns.panel.window.from")}
            <Input id={fromId} type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-9 w-40" />
          </label>
          <label htmlFor={toId} className="flex flex-col gap-1 text-xs font-medium text-foreground">
            {t("financeReturns.panel.window.to")}
            <Input id={toId} type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-9 w-40" />
          </label>
          <Button type="submit" size="sm" disabled={!valid}>
            {t("financeReturns.panel.window.apply")}
          </Button>
          {from && to && !valid ? (
            <span role="alert" className="w-full text-xs text-destructive">
              {t("financeReturns.panel.window.invalid")}
            </span>
          ) : null}
        </form>
      ) : null}
      <span className="text-xs text-muted-foreground" data-finance-window-range="">
        {window
          ? t("financeReturns.panel.window.range", { from: fmt.day(window.fromDay), to: fmt.day(window.throughDay) })
          : null}
        {value.preset === "default" && !custom ? ` · ${t("financeReturns.panel.window.defaultNote")}` : null}
      </span>
    </section>
  );
}
