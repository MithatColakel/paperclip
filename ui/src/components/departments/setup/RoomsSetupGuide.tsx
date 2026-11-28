import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LayoutGrid } from "lucide-react";
import { DEFAULT_ORGANIZATION_PRESET } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { roomSettingsApi, roomSettingsKeys } from "../../../api/roomSettings";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { RoomChip } from "../RoomChip";
import { ROOMS_SETUP_PATH, useCanSetUpRooms } from "./useCanSetUpRooms";

interface RoomsSetupGuideProps {
  companyId: string;
  /** `h1` when the guide is the whole page (a room's address in a company without rooms). */
  headingLevel?: "h1" | "h2";
  className?: string;
}

/**
 * Fork (UI tour A3): shown in place of the rooms (Bina's room area and
 * `/rooms/:key`) while a company has none. It says what rooms are, shows the
 * ready-made setup's rooms from the setup preview (`GET …/departments/setup-preview`),
 * and sends owners and admins to Settings › Odalar ve kararlar; everyone else
 * learns that the owner sets them up and goes on to the Karar merkezi.
 */
export function RoomsSetupGuide({ companyId, headingLevel = "h2", className }: RoomsSetupGuideProps) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const detailsId = useId();
  const [previewOpen, setPreviewOpen] = useState(false);
  const canSetUp = useCanSetUpRooms(companyId);
  const preview = useQuery({
    queryKey: roomSettingsKeys.setupPreview(companyId, DEFAULT_ORGANIZATION_PRESET),
    queryFn: () => roomSettingsApi.setupPreview(companyId, DEFAULT_ORGANIZATION_PRESET),
    enabled: Boolean(companyId),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const rooms = preview.data?.rooms ?? [];
  const Heading = headingLevel;

  return (
    <section
      aria-labelledby={titleId}
      data-testid="rooms-setup-guide"
      className={cn("flex flex-col gap-4 rounded-xl border border-border bg-card p-5", className)}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted">
          <LayoutGrid aria-hidden="true" className="size-5 text-muted-foreground" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <Heading id={titleId} className="text-base font-semibold text-foreground">
            {t("nav2.setup.title")}
          </Heading>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("nav2.setup.text")} {t("nav2.setup.text2")}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-muted-foreground">{t("nav2.setup.presetLabel")}</span>
        {preview.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("nav2.setup.presetLoading")}</p>
        ) : preview.isError || rooms.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("nav2.setup.presetError")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2" aria-label={t("nav2.setup.presetLabel")}>
            {rooms.map((room) => (
              <li key={room.key}>
                <RoomChip name={room.name} color={room.color} className="px-2.5 py-1 text-sm" />
              </li>
            ))}
          </ul>
        )}
      </div>

      {canSetUp ? (
        <ul id={detailsId} hidden={!previewOpen} className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {rooms.map((room) => (
            <li key={room.key} className="flex flex-col gap-1.5 p-3">
              <RoomChip name={room.name} color={room.color} className="self-start" />
              {room.description ? <p className="text-sm text-foreground wrap-anywhere">{room.description}</p> : null}
              {room.categories.length > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t("nav2.setup.takes", { types: room.categories.map((category) => t(`categories.${category}`)).join(", ") })}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {canSetUp ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 sm:min-h-9"
            aria-expanded={previewOpen}
            aria-controls={detailsId}
            disabled={rooms.length === 0}
            onClick={() => setPreviewOpen((open) => !open)}
          >
            {previewOpen ? t("nav2.setup.hidePreview") : t("nav2.setup.preview")}
          </Button>
          <Button asChild className="min-h-11 sm:min-h-9">
            <Link to={ROOMS_SETUP_PATH}>{t("nav2.setup.setUp")}</Link>
          </Button>
        </div>
      ) : canSetUp === false ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{t("nav2.setup.ownerSetsUp")}</p>
          <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
            <Link to="/decision-center">{t("nav2.setup.openCenter")}</Link>
          </Button>
        </div>
      ) : null}
    </section>
  );
}
