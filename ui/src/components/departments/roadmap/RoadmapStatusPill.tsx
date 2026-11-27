import type { RoadmapItemKind } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { toneSurface } from "./roadmap-format";
import { statusTone, type StatusTone } from "./roadmap-status";

export function RoadmapStatusPill({ status, className }: { status: string; className?: string }) {
  const { t } = useForkTranslation();
  const surface = toneSurface(statusTone(status));
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium",
        surface.className,
        status === "cancelled" && "line-through",
        className,
      )}
      style={surface.style}
    >
      {t(`roadmap.status.${status}`)}
    </span>
  );
}

export function StatusSwatch({ tone }: { tone: StatusTone }) {
  const surface = toneSurface(tone);
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block h-3 w-5 shrink-0 rounded-sm", surface.className)}
      style={surface.style}
      data-tone={tone}
    />
  );
}

export function KindBadge({ kind }: { kind: RoadmapItemKind }) {
  const { t } = useForkTranslation();
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground">
      {t(`roadmap.kinds.${kind}`)}
    </span>
  );
}
