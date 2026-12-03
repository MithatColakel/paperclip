import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, LayoutGrid } from "lucide-react";
import type { ArchivedDepartmentSummary, DepartmentSummary, DepartmentsResponse } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Link, useNavigate, useSearchParams } from "@/lib/router";
import { departmentsApi } from "../../api/departments";
import { roomSettingsApi, roomSettingsKeys } from "../../api/roomSettings";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useToastActions } from "../../context/ToastContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { AddRoomDialog } from "./room-settings/AddRoomDialog";
import { RoomEditor } from "./room-settings/RoomEditor";
import { RoomsOverview } from "./room-settings/RoomsOverview";
import { SetupPanel } from "./room-settings/SetupPanel";
import { errorText, moveBy, roomEditAccess, suggestColor } from "./room-settings/room-form";

const ROOMS_PATH = "/company/settings/rooms";

/**
 * Settings › Odalar (fork; plan §3, §4, §5.3, §7.5, §8–9): the company owner
 * sets up the rooms and later changes them without the API — rooms, who is
 * Responsible (Sorumlu) and who is in the team, agents and the lead,
 * products, which decision types go to which room, the order, archiving. A
 * room's Responsible person changes that room (owner decision 2026-12-03,
 * `manageableRoomIds`); everyone else of the company sees it read-only.
 * `?room=<id>` opens one room's editor.
 */
export function RoomSettings() {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [searchParams] = useSearchParams();
  const roomId = searchParams.get("room");
  const companyId = selectedCompanyId ?? "";
  const [addOpen, setAddOpen] = useState(false);

  const listQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: companyId.length > 0,
  });
  const settingsQuery = useQuery({
    queryKey: roomSettingsKeys.settings(companyId),
    queryFn: () => roomSettingsApi.settings(companyId),
    enabled: companyId.length > 0,
  });

  const list = listQuery.data;
  const settings = settingsQuery.data;
  const room = roomId && list ? list.departments.find((entry) => entry.id === roomId) ?? null : null;

  useEffect(() => {
    const trail = [
      { label: t("roomSettings.settings"), href: "/company/settings" },
      room ? { label: t("roomSettings.title"), href: ROOMS_PATH } : { label: t("roomSettings.title") },
    ];
    if (room) trail.push({ label: room.name });
    setBreadcrumbs(trail);
  }, [room, setBreadcrumbs, t]);

  // Opening a room from the list (or going back) is a new page: start at its top, with the keyboard on
  // its heading. Only the `?room=` query changes, so the scroll position would otherwise carry over.
  const shownRoomId = room?.id ?? null;
  const lastShown = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!list || !settings) return;
    const previous = lastShown.current;
    lastShown.current = shownRoomId;
    if (previous === undefined || previous === shownRoomId) return;
    const main = document.getElementById("main-content");
    if (main) main.scrollTop = 0;
    document.querySelector<HTMLElement>("[data-room-settings-heading]")?.focus({ preventScroll: true });
  }, [list, settings, shownRoomId]);

  const reorder = useMutation({
    mutationFn: (departmentIds: string[]) => roomSettingsApi.reorder(companyId, departmentIds),
    onMutate: async (departmentIds) => {
      // The list moves at once; a refusal puts it back.
      const key = queryKeys.departments.list(companyId);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<DepartmentsResponse>(key);
      if (previous) {
        const byId = new Map(previous.departments.map((entry) => [entry.id, entry]));
        queryClient.setQueryData<DepartmentsResponse>(key, {
          ...previous,
          departments: departmentIds.map((id) => byId.get(id)).filter((entry): entry is DepartmentSummary => Boolean(entry)),
        });
      }
      return { previous };
    },
    onSuccess: () => pushToast({ title: t("roomSettings.rooms.reordered"), tone: "success" }),
    onError: (error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.departments.list(companyId), context.previous);
      const text = errorText(error);
      pushToast({ title: t(`roomSettings.errors.${text.key}`, text.values), tone: "error" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["departments"] }),
  });

  const restore = useMutation({
    mutationFn: (target: ArchivedDepartmentSummary) => roomSettingsApi.updateRoom(target.id, { archived: false }),
    onSuccess: async (_result, target) => {
      pushToast({ title: t("roomSettings.archived.restored", { room: target.name }), tone: "success" });
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    onError: (error) => {
      const text = errorText(error);
      pushToast({ title: t(`roomSettings.errors.${text.key}`, text.values), tone: "error" });
    },
  });

  if (!selectedCompanyId) {
    return <EmptyState icon={Building2} message={t("roomSettings.noCompany")} />;
  }
  if (listQuery.isLoading || settingsQuery.isLoading) return <PageSkeleton variant="list" />;
  if (!list || !settings) {
    return (
      <div role="alert" className="flex max-w-3xl flex-col gap-2 rounded-xl border border-border bg-card p-4 text-sm">
        <p className="font-medium text-foreground">{t("roomSettings.loadError")}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            void listQuery.refetch();
            void settingsQuery.refetch();
          }}
        >
          {t("common.retry")}
        </Button>
      </div>
    );
  }

  const openRoom = (id: string) => navigate(`${ROOMS_PATH}?room=${encodeURIComponent(id)}`);
  const backToRooms = () => navigate(ROOMS_PATH);
  const addDialog = (
    <AddRoomDialog
      open={addOpen}
      onOpenChange={setAddOpen}
      companyId={companyId}
      suggestedColor={suggestColor(list.departments)}
      firstRoom={!list.enabled}
      onCreated={(created) => openRoom(created.id)}
    />
  );

  if (room) {
    return (
      <div className="flex w-full max-w-5xl flex-col gap-6">
        <RoomEditor
          key={room.id}
          companyId={companyId}
          room={room}
          list={list}
          owners={settings.owners}
          timing={settings.timing}
          access={roomEditAccess({ canManage: settings.canManage, manageableRoomIds: settings.manageableRoomIds, roomId: room.id })}
          memberRoles={settings.memberRoles ?? []}
          skippedRoomPeople={settings.skippedRoomPeople ?? []}
          onBack={backToRooms}
        />
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-5xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <LayoutGrid aria-hidden="true" className="size-5 text-muted-foreground" />
          <h1 tabIndex={-1} data-room-settings-heading="" className="text-lg font-semibold text-foreground outline-none">
            {t("roomSettings.title")}
          </h1>
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("roomSettings.subtitle")}</p>
        {!settings.canManage ? (
          <p className="max-w-3xl rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
            {(settings.manageableRoomIds ?? []).length > 0 ? t("roomSettings.sorumluListNote") : t("roomSettings.readOnly")}
          </p>
        ) : null}
        {roomId ? (
          <p role="status" className="max-w-3xl rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
            {t("roomSettings.editor.notFound")}{" "}
            <Link to={ROOMS_PATH} className="font-medium underline-offset-4 hover:underline">
              {t("roomSettings.editor.back")}
            </Link>
          </p>
        ) : null}
      </header>

      {list.enabled ? (
        <RoomsOverview
          list={list}
          settings={settings}
          reordering={reorder.isPending}
          restoringId={restore.isPending ? restore.variables?.id ?? null : null}
          onMove={(target, delta) => {
            const ids = list.departments.map((entry) => entry.id);
            const next = moveBy(ids, target.id, delta);
            if (next.join(",") !== ids.join(",")) reorder.mutate(next);
          }}
          onAddRoom={() => setAddOpen(true)}
          onRestore={(target) => restore.mutate(target)}
        />
      ) : (
        <SetupPanel
          companyId={companyId}
          canManage={settings.canManage}
          archivedRooms={settings.archivedDepartments}
          restoringId={restore.isPending ? restore.variables?.id ?? null : null}
          onRestore={(target) => restore.mutate(target)}
          onAddRoom={() => setAddOpen(true)}
        />
      )}
      {settings.canManage ? addDialog : null}
    </div>
  );
}
