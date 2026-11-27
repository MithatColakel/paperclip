import { cn } from "../../../lib/utils";
import { slotMeter } from "../../../pages/departments/agent-work/slots";
import { toneStyle } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";

/** More places than this show as text only. */
const MAX_PILLS = 10;

interface SlotMeterViewProps {
  /** Running runs (a queued run does not take a place). */
  used: number;
  max: number;
  /** Only the pills and "used/max", without the free/full word. */
  compact?: boolean;
  className?: string;
}

/** "▮▯ 1/2 · 1 yer boş": the agent's places for runs at the same time. */
export function SlotMeterView({ used, max, compact = false, className }: SlotMeterViewProps) {
  const { t } = useAgentWorkText();
  const meter = slotMeter(used, max);
  const title = t("agentWork.slots.title", { count: meter.max });
  const state = meter.over > 0
    ? t("agentWork.slots.over")
    : meter.full
      ? t("agentWork.slots.full")
      : t("agentWork.slots.free", { count: meter.free });
  return (
    <span className={cn("flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground", className)} title={title}>
      {meter.pills.length <= MAX_PILLS ? (
        <span className="inline-flex gap-0.5" aria-hidden="true" data-testid="slot-pills">
          {meter.pills.map((pill, index) => (
            <span
              key={index}
              data-pill={pill}
              className={cn(
                "h-2 w-3.5 rounded-full border",
                pill === "free" ? "border-muted-foreground/50 bg-background" : "status-fill border-transparent",
              )}
              style={pill === "free" ? undefined : toneStyle(pill === "over" ? "long" : "running")}
            />
          ))}
        </span>
      ) : null}
      <span className="font-semibold tabular-nums text-foreground">
        {meter.used}/{meter.max}
      </span>
      {compact ? null : <span>{state}</span>}
      <span className="sr-only">{title}</span>
    </span>
  );
}

interface ChatSlotMeterViewProps {
  /** Running chat-lane runs in the chat slots. */
  used: number;
  /** The agent's chat slots. */
  total: number;
  className?: string;
}

/**
 * Fork (chat lane, plan §7.13): "▮▯ Sohbet 1/1": the places kept for people's
 * chats and design comments, next to the agent's normal places.
 */
export function ChatSlotMeterView({ used, total, className }: ChatSlotMeterViewProps) {
  const { t } = useAgentWorkText();
  const safeTotal = Math.max(0, Math.floor(Number.isFinite(total) ? total : 0));
  const safeUsed = Math.min(safeTotal, Math.max(0, Math.floor(Number.isFinite(used) ? used : 0)));
  const title = t("agentWork.lane.meterTitle");
  return (
    <span
      className={cn("flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground", className)}
      title={title}
      data-testid="chat-slot-meter"
    >
      {safeTotal > 0 && safeTotal <= MAX_PILLS ? (
        <span className="inline-flex gap-0.5" aria-hidden="true">
          {Array.from({ length: safeTotal }, (_, index) => (
            <span
              key={index}
              data-pill={index < safeUsed ? "chat" : "free"}
              className={cn(
                "h-2 w-3.5 rounded-full border",
                index < safeUsed ? "status-fill border-transparent" : "border-muted-foreground/50 bg-background",
              )}
              style={index < safeUsed ? toneStyle("review") : undefined}
            />
          ))}
        </span>
      ) : null}
      <span className="font-semibold tabular-nums text-foreground">
        {t("agentWork.lane.meter", { used: safeUsed, total: safeTotal })}
      </span>
      <span className="sr-only">{title}</span>
    </span>
  );
}
