import { LayoutGrid } from "lucide-react";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { ROOMS_SETUP_PATH, useCanSetUpRooms } from "./useCanSetUpRooms";

/**
 * Fork (UI tour A3): the one line on top of a fork page that works without
 * rooms (decisions then go to the company's owners). Owners and admins get
 * "Kur", which opens the room setup.
 */
export function RoomlessBand({ companyId, className }: { companyId: string; className?: string }) {
  const { t } = useForkTranslation();
  const canSetUp = useCanSetUpRooms(companyId);
  return (
    <p
      role="note"
      data-testid="roomless-band"
      className={cn(
        "flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <LayoutGrid aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0">
        {t("nav2.band.text")}
        {canSetUp ? (
          <>
            {" "}
            <span aria-hidden="true">·</span>{" "}
            <Link
              to={ROOMS_SETUP_PATH}
              aria-label={t("nav2.band.setUpLabel")}
              className="font-medium text-foreground underline underline-offset-4 hover:no-underline"
            >
              {t("nav2.band.setUp")}
            </Link>
          </>
        ) : null}
      </span>
    </p>
  );
}
