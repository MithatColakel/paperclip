import { cn } from "@/lib/utils";

interface RoomChipProps {
  name: string;
  /** The room's color as stored on the room (data, not a design token). */
  color: string | null;
  suffix?: string | null;
  className?: string;
}

/** A room (department) label: colored dot + name, optionally "· <suffix>". */
export function RoomChip({ name, color, suffix, className }: RoomChipProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
        style={color ? { backgroundColor: color } : undefined}
      />
      <span>{suffix ? `${name} · ${suffix}` : name}</span>
    </span>
  );
}
