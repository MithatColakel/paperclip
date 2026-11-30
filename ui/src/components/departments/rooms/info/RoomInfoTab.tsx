import { Info } from "lucide-react";
import type { DepartmentSummary } from "@paperclipai/shared";
import { EmptyState } from "../../../EmptyState";
import { useBusinessFinanceAccess } from "../../../../hooks/useBusinessFinanceAccess";
import { useForkTranslation } from "../../../../i18n";
import { RoomConnectionsBlock } from "./RoomConnectionsBlock";
import { RoomCreativeQueueBlock } from "./RoomCreativeQueueBlock";
import { RoomManagementBlock } from "./RoomManagementBlock";
import { RoomReleasesBlock } from "./RoomReleasesBlock";
import { blocksReadFinance, roomInfoBlocks } from "./room-info-model";

/**
 * Fork (room info, owner decision 2026-11-30): the room page's "Bilgiler" tab (`?tab=info`). The blocks come from the
 * room's own data (`roomInfoBlocks`): data connections for the room that decides marketing, versions for a room with
 * products, the work queue for a room that decides creative or design work, profit and loss with the decisions waiting
 * for the management room; a room that matches none shows a short empty state. Finans access is read only when a block
 * needs it, under the same query key as the rest of the page.
 */
export function RoomInfoTab({
  companyId,
  room,
  rooms,
}: {
  companyId: string;
  room: DepartmentSummary;
  rooms: readonly DepartmentSummary[];
}) {
  const { t } = useForkTranslation();
  const blocks = roomInfoBlocks(room, rooms);
  const finance = useBusinessFinanceAccess(companyId, { enabled: blocksReadFinance(blocks) });

  if (blocks.length === 0) {
    return (
      <div data-room-info="empty">
        <EmptyState icon={Info} title={t("roomInfo.empty.title")} message={t("roomInfo.empty.text")} />
      </div>
    );
  }

  return (
    <div data-room-info="" aria-label={t("roomInfo.label")} role="region" className="flex flex-col gap-8">
      {blocks.includes("connections") ? <RoomConnectionsBlock companyId={companyId} finance={finance} /> : null}
      {blocks.includes("releases") ? <RoomReleasesBlock companyId={companyId} room={room} /> : null}
      {blocks.includes("creative") ? <RoomCreativeQueueBlock companyId={companyId} /> : null}
      {blocks.includes("management") ? <RoomManagementBlock companyId={companyId} room={room} finance={finance} /> : null}
    </div>
  );
}
