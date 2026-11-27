import { ChevronRight, Clapperboard, Inbox, Map as MapIcon, type LucideIcon } from "lucide-react";
import type { DepartmentSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { roomShortcutKeys, type RoomShortcutKey } from "./room-helpers";

interface Shortcut {
  key: string;
  to: string;
  icon: LucideIcon;
  title: string;
  text: string;
}

export function RoomShortcuts({ room }: { room: Pick<DepartmentSummary, "key" | "categories" | "projects"> }) {
  const { t } = useForkTranslation();
  const all: Record<RoomShortcutKey, Shortcut> = {
    creative: {
      key: "creative",
      to: "/creative",
      icon: Clapperboard,
      title: t("rooms.shortcuts.creative"),
      text: t("rooms.shortcuts.creativeText"),
    },
    roadmap: {
      key: "roadmap",
      to: `/roadmap?room=${encodeURIComponent(room.key)}`,
      icon: MapIcon,
      title: t("rooms.shortcuts.roadmap"),
      text: t("rooms.shortcuts.roadmapText"),
    },
    decisionCenter: {
      key: "decisionCenter",
      to: "/decision-center",
      icon: Inbox,
      title: t("rooms.shortcuts.decisionCenter"),
      text: t("rooms.shortcuts.decisionCenterText"),
    },
  };
  const shortcuts = roomShortcutKeys(room).map((key) => all[key]);

  return (
    <section aria-labelledby="room-shortcuts-title" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
      <h2 id="room-shortcuts-title" className="text-sm font-semibold text-foreground">
        {t("rooms.shortcuts.title")}
      </h2>
      <ul className="flex flex-col gap-1">
        {shortcuts.map(({ key, to, icon: Icon, title, text }) => (
          <li key={key}>
            <Link
              to={to}
              className="flex min-h-11 items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-accent"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">{title}</span>
                <span className="text-xs text-muted-foreground">{text}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
