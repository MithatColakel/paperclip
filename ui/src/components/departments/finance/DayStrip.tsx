import { cn } from "../../../lib/utils";
import { financeHueStyle, type DayCell } from "./finance-model";
import { useFinanceFormat } from "./finance-format";

/**
 * Kaynaklar's day strip: one box per day of the selected month so far, filled when the day's data arrived, hollow
 * amber when it is missing, plain when the source did not exist yet. Read as one image with a text alternative.
 */
export function DayStrip({ cells, label }: { cells: readonly DayCell[]; label: string }) {
  const fmt = useFinanceFormat();
  const first = cells[0];
  const last = cells[cells.length - 1];
  if (!first || !last) return null;
  return (
    <div className="flex flex-col gap-1">
      <div role="img" aria-label={label} className="flex gap-0.5">
        {cells.map((cell) => (
          <span
            key={cell.day}
            data-day-state={cell.state}
            className={cn(
              "h-3.5 min-w-0 flex-1 rounded-xs border",
              cell.state === "full" && "status-fill border-transparent",
              cell.state === "missing" && "bg-background",
              cell.state === "none" && "border-transparent bg-muted",
            )}
            style={
              cell.state === "full"
                ? financeHueStyle("--status-task-icon-done")
                : cell.state === "missing"
                  ? { borderColor: "var(--status-task-icon-todo)" }
                  : undefined
            }
          />
        ))}
      </div>
      <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground">
        <span>{fmt.day(first.day)}</span>
        <span>{fmt.day(last.day)}</span>
      </div>
    </div>
  );
}
