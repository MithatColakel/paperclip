import { useEffect, useMemo, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { RequestColumn } from "@paperclipai/shared";
import { ClipboardList, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { authApi } from "../../api/auth";
import { requestKeys, requestsApi } from "../../api/requests";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { RequestBoardSettingsDialog } from "../../components/requests/RequestBoardSettingsDialog";
import { RequestCard } from "../../components/requests/RequestCard";
import { RequestFormDialog } from "../../components/requests/RequestFormDialog";
import {
  REQUEST_BOARD_FILTERS,
  countFor,
  filterColumns,
  type RequestBoardFilter,
} from "../../components/requests/request-model";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";

function toggleClass(active: boolean) {
  return cn(
    "inline-flex min-h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors",
    active ? "border-foreground bg-foreground text-background" : "border-border bg-background text-foreground hover:bg-accent",
  );
}

/**
 * Talepler (fork, 2026-12-04): a Trello-like board of the requests people
 * entered. Columns follow each request's state; the request assistant and the
 * planner move the cards, people answer, accept or send them back.
 */
export function RequestBoard() {
  const { t } = useForkTranslation();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const companyId = selectedCompanyId ?? "";
  const [filter, setFilter] = useState<RequestBoardFilter>("all");
  const [formOpen, setFormOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);
  const [showArchive, setShowArchive] = useState(false);

  useEffect(() => {
    setBreadcrumbs([{ label: t("requests.title") }]);
  }, [setBreadcrumbs, t]);

  const { data: session } = useQuery({ queryKey: queryKeys.auth.session, queryFn: () => authApi.getSession() });
  const viewerUserId = session?.user?.id ?? session?.session?.userId ?? null;

  const boardQuery = useQuery({
    queryKey: requestKeys.board(companyId, showCancelled),
    queryFn: () => requestsApi.board(companyId, { includeCancelled: showCancelled }),
    enabled: Boolean(companyId),
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
  const archiveQuery = useQuery({
    queryKey: requestKeys.archive(companyId),
    queryFn: () => requestsApi.archive(companyId),
    enabled: Boolean(companyId) && showArchive,
  });

  const board = boardQuery.data;
  const settings = board?.settings ?? null;
  const columns = useMemo(() => filterColumns(board?.columns ?? [], filter, viewerUserId), [board, filter, viewerUserId]);
  const total = (board?.columns ?? []).reduce((sum, column) => sum + column.cards.length, 0);

  if (!selectedCompanyId) return null;

  return (
    <div className="flex flex-col gap-5 p-4 md:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-xl font-semibold text-foreground">{t("requests.title")}</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("requests.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {settings?.canManage ? (
            <Button type="button" variant="outline" onClick={() => setSettingsOpen(true)}>
              <Settings2 className="size-4" aria-hidden="true" />
              {t("requests.settings")}
            </Button>
          ) : null}
          {settings?.canCreate ? (
            <Button type="button" onClick={() => setFormOpen(true)}>
              <Plus className="size-4" aria-hidden="true" />
              {t("requests.new")}
            </Button>
          ) : null}
        </div>
      </header>

      {boardQuery.isLoading ? <PageSkeleton /> : null}
      {boardQuery.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
          <span>{t("requests.loadError")}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void boardQuery.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}

      {settings && !settings.configured ? (
        <section className="flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-4" aria-labelledby="requests-setup-title">
          <h2 id="requests-setup-title" className="text-base font-semibold text-foreground">
            {t("requests.notSetUp.title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t(settings.canManage ? "requests.notSetUp.admin" : "requests.notSetUp.member")}</p>
          {settings.canManage ? (
            <Button type="button" onClick={() => setSettingsOpen(true)}>
              {t("requests.notSetUp.action")}
            </Button>
          ) : null}
        </section>
      ) : null}

      {board ? (
        <>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("requests.filters.label")}>
            {REQUEST_BOARD_FILTERS.map((key) => (
              <button key={key} type="button" aria-pressed={key === filter} onClick={() => setFilter(key)} className={toggleClass(key === filter)}>
                {t(`requests.filters.${key}`)}
                <span className="font-semibold">{countFor(board.columns, key, viewerUserId)}</span>
              </button>
            ))}
          </div>

          {total === 0 && settings?.configured ? (
            <EmptyState
              icon={ClipboardList}
              title={t("requests.emptyTitle")}
              message={t("requests.emptyText")}
              action={settings.canCreate ? t("requests.new") : undefined}
              onAction={settings.canCreate ? () => setFormOpen(true) : undefined}
            />
          ) : (
            <div className="overflow-x-auto pb-2">
              <div className="flex items-start gap-3">
                {columns.map((column) => (
                  <BoardColumn
                    key={column.key}
                    column={column.key}
                    count={column.cards.length}
                    canAdd={column.key === "new" && Boolean(settings?.canCreate)}
                    onAdd={() => setFormOpen(true)}
                  >
                    {column.cards.map((card) => (
                      <RequestCard key={card.id} card={card} />
                    ))}
                  </BoardColumn>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {board.cancelledCount > 0 ? (
              <Button type="button" variant="link" className="h-auto min-h-9 px-0" onClick={() => setShowCancelled((value) => !value)}>
                {showCancelled ? t("requests.cancelledHide") : t("requests.cancelledShow", { count: board.cancelledCount })}
              </Button>
            ) : null}
            {board.archivedCount > 0 ? (
              <Button type="button" variant="link" className="h-auto min-h-9 px-0" onClick={() => setShowArchive((value) => !value)}>
                {showArchive ? t("requests.archiveHide") : t("requests.archiveShow", { count: board.archivedCount })}
              </Button>
            ) : null}
          </div>

          {showCancelled && board.cancelled.length > 0 ? (
            <CardList title={t("requests.cancelledTitle")}>
              {board.cancelled.map((card) => (
                <RequestCard key={card.id} card={card} />
              ))}
            </CardList>
          ) : null}
          {showArchive && archiveQuery.data ? (
            <CardList title={t("requests.archiveTitle")}>
              {archiveQuery.data.items.map((card) => (
                <RequestCard key={card.id} card={card} />
              ))}
            </CardList>
          ) : null}
        </>
      ) : null}

      <RequestFormDialog open={formOpen} onOpenChange={setFormOpen} companyId={companyId} />
      <RequestBoardSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} companyId={companyId} settings={settings} />
    </div>
  );
}

function BoardColumn({
  column,
  count,
  canAdd,
  onAdd,
  children,
}: {
  column: RequestColumn;
  count: number;
  canAdd: boolean;
  onAdd: () => void;
  children: ReactNode;
}) {
  const { t } = useForkTranslation();
  const titleId = `request-column-${column}`;
  return (
    <section
      aria-labelledby={titleId}
      data-column={column}
      className="flex w-72 shrink-0 flex-col gap-2 rounded-xl bg-muted/60 p-2 md:w-auto md:min-w-44 md:flex-1 md:shrink"
    >
      <div className="flex flex-col gap-0.5 px-1 py-0.5">
        <div className="flex items-center justify-between gap-2 text-sm font-semibold text-foreground">
          <h2 id={titleId} className="min-w-0 break-words">
            {t(`requests.columns.${column}`)}
          </h2>
          <span className="font-medium text-muted-foreground">{count}</span>
        </div>
        <span className="text-xs text-muted-foreground">{t(`requests.columnHints.${column}`)}</span>
      </div>
      {count === 0 ? <p className="px-1 py-3 text-xs text-muted-foreground">{t("requests.columnEmpty")}</p> : children}
      {canAdd ? (
        <Button type="button" variant="ghost" className="min-h-9 justify-start text-muted-foreground" onClick={onAdd}>
          <Plus className="size-4" aria-hidden="true" />
          {t("requests.addCard")}
        </Button>
      ) : null}
    </section>
  );
}

function CardList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
    </section>
  );
}

