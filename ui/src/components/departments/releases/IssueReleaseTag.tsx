import { useContext, useId, useState } from "react";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import type { Issue, IssueReleaseTag, IssueReleaseTagRelease } from "@paperclipai/shared";
import { Clock3, History, PauseCircle, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { departmentsApi } from "../../../api/departments";
import { loadIssueReleaseTag, releaseWorkKeys } from "../../../api/releaseWork";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import {
  RELEASE_STATUS_DOT,
  releaseChipName,
  releaseChipText,
  releaseLocale,
  releaseMoveText,
  waitText,
  type WaitText,
} from "./release-tag-format";
import { WaitReasonDialog, type WaitReasonDialogMode } from "./WaitReasonDialog";

type TagIssue = Pick<Issue, "id" | "companyId" | "status">;

export type IssueReleaseTagVariant = "row" | "header";

interface IssueReleaseTagSlotProps {
  issue: TagIssue;
  /** `row`: compact chips in task lists. `header`: the task page, with the wait editor. */
  variant?: IssueReleaseTagVariant;
}

/**
 * Fork slot for upstream task rows and the task page header: the release the
 * task ships in ("Sürüm: Securezone iOS 5.0.9 · Testte", a link to the release)
 * and, for a blocked task, what it waits for ("Bekliyor: …").
 *
 * Shows nothing until the company's rooms are known to be set up (read from
 * the sidebar's cached rooms query; a row never fetches it), and nothing at
 * all outside a React Query provider, so upstream screens and their tests are
 * unchanged.
 */
export function IssueReleaseTagSlot({ issue, variant = "row" }: IssueReleaseTagSlotProps) {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient || !issue?.companyId || !issue.id) return null;
  return <IssueReleaseTagContent issue={issue} variant={variant} />;
}

function useIssueReleaseTag(issue: TagIssue) {
  const rooms = useQuery({
    queryKey: queryKeys.departments.list(issue.companyId),
    queryFn: () => departmentsApi.list(issue.companyId),
    // Only what the sidebar already loaded: task rows never ask for the rooms.
    enabled: false,
  });
  const enabled = rooms.data?.enabled === true;
  // A status change (blocked or not) asks again at once; other changes show within a minute.
  const tag = useQuery({
    queryKey: releaseWorkKeys.issueTag(issue.companyId, issue.id, issue.status),
    queryFn: () => loadIssueReleaseTag(issue.companyId, issue.id),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  return { enabled, tag: tag.data ?? null };
}

function IssueReleaseTagContent({ issue, variant }: { issue: TagIssue; variant: IssueReleaseTagVariant }) {
  const { t, i18n } = useForkTranslation();
  const { enabled, tag } = useIssueReleaseTag(issue);
  const [dialog, setDialog] = useState<WaitReasonDialogMode | null>(null);
  if (!enabled) return null;
  return (
    <ReleaseTagView
      issue={issue}
      tag={tag}
      variant={variant}
      t={t}
      locale={releaseLocale(i18n.language)}
      dialog={dialog}
      onDialogChange={setDialog}
    />
  );
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The chips themselves (exported for render tests). */
export function ReleaseTagView({
  issue,
  tag,
  variant,
  t,
  locale,
  dialog,
  onDialogChange,
}: {
  issue: TagIssue;
  tag: IssueReleaseTag | null;
  variant: IssueReleaseTagVariant;
  t: Translate;
  locale: string;
  dialog: WaitReasonDialogMode | null;
  onDialogChange: (mode: WaitReasonDialogMode | null) => void;
}) {
  const holdHintId = useId();
  const header = variant === "header";
  const release = tag?.release ?? null;
  const wait = issue.status === "blocked" && tag?.wait ? waitText(tag.wait, t, locale) : null;
  const canHold = header && issue.status !== "blocked" && issue.status !== "done" && issue.status !== "cancelled";
  const canEdit = header && issue.status === "blocked";
  if (!release && !wait && !canHold && !canEdit) return null;

  return (
    <span
      data-testid={header ? "issue-release-tag-header" : "issue-release-tag"}
      className={cn(
        "relative z-10 min-w-0 items-center",
        // The task page wraps; a row gives the title its room first, then the chips shrink.
        header ? "inline-flex max-w-full flex-wrap gap-2" : "flex min-w-24 flex-1 basis-0 gap-1 overflow-hidden",
      )}
    >
      {release ? (
        // A phone row has room for one chip: the wait of a blocked task wins.
        <ReleaseChip release={release} header={header} t={t} className={!header && wait ? "hidden shrink-0 sm:inline-flex" : undefined} />
      ) : null}
      {header && release?.movedFrom ? <MoveNote release={release} t={t} locale={locale} /> : null}
      {wait ? <WaitChip wait={wait} header={header} t={t} /> : null}
      {canEdit ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="size-11 sm:size-6"
          aria-label={t("releases.tag.editWait")}
          title={t("releases.tag.editWait")}
          onClick={() => onDialogChange("edit")}
        >
          <Pencil aria-hidden />
        </Button>
      ) : null}
      {canHold ? (
        // Named by its visible word ("Beklet", WCAG 2.5.3); the longer hint is only its description.
        <>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-11 sm:h-6"
            aria-describedby={holdHintId}
            onClick={() => onDialogChange("hold")}
          >
            <PauseCircle aria-hidden />
            {t("releases.tag.hold")}
          </Button>
          <span id={holdHintId} className="sr-only">
            {t("releases.tag.holdLabel")}
          </span>
        </>
      ) : null}
      {header ? (
        <WaitReasonDialog
          issueId={issue.id}
          companyId={issue.companyId}
          mode={dialog ?? "hold"}
          current={tag?.wait?.reason ?? null}
          open={dialog !== null}
          onOpenChange={(open) => onDialogChange(open ? dialog ?? "hold" : null)}
        />
      ) : null}
    </span>
  );
}

function ReleaseChip({
  release,
  header,
  t,
  className,
}: {
  release: IssueReleaseTagRelease;
  header: boolean;
  t: Translate;
  className?: string;
}) {
  const status = t(`releases.status.${release.status}`);
  const dot = RELEASE_STATUS_DOT[release.status] ?? null;
  return (
    <Link
      to={`/roadmap/${encodeURIComponent(release.id)}`}
      // Starts with the visible text, so voice control finds it (WCAG 2.5.3).
      aria-label={releaseChipName(release, header, t)}
      title={releaseChipText(release, t)}
      data-testid="issue-release-chip"
      className={cn(
        "relative z-10 inline-flex items-center gap-1.5 rounded-md border border-border bg-background font-medium text-foreground no-underline hover:bg-accent",
        header ? "min-w-0 max-w-full px-2 py-0.5 text-xs" : "min-w-0 max-w-40 shrink px-1.5 py-0.5 text-xs",
        className,
      )}
      onClick={(event) => event.stopPropagation()}
    >
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
        style={dot ? { backgroundColor: dot } : undefined}
      />
      {header ? (
        <span className="min-w-0 truncate">{t("releases.tag.release", { label: release.label })}</span>
      ) : (
        // A phone row has room for the version only; the link's name keeps the whole label.
        <span className="min-w-0 truncate">
          <span data-size="phone" className="sm:hidden">{release.version ?? release.label}</span>
          <span data-size="wide" className="hidden sm:inline">{release.label}</span>
        </span>
      )}
      {header ? <span className="shrink-0 text-muted-foreground">· {status}</span> : null}
      {release.archived ? <span className="shrink-0 text-muted-foreground">· {t("releases.tag.archived")}</span> : null}
    </Link>
  );
}

/** "Taşındı: 5.0.8 → 5.0.9 · 26 Kas" on the task page (the move is also in the task's history). */
function MoveNote({ release, t, locale }: { release: IssueReleaseTagRelease; t: Translate; locale: string }) {
  if (!release.movedFrom) return null;
  const move = releaseMoveText(release.movedFrom, release.label, t, locale);
  return (
    <span
      data-testid="issue-release-move"
      title={move.title}
      className="inline-flex min-w-0 max-w-full items-center gap-1 text-xs text-muted-foreground"
    >
      <History className="size-3 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{move.text}</span>
    </span>
  );
}

function WaitChip({ wait, header, t }: { wait: WaitText; header: boolean; t: Translate }) {
  const text = t("releases.tag.waiting", { what: wait.what });
  return (
    <span
      data-testid="issue-wait-chip"
      data-wait-source={wait.source}
      title={wait.note ? t("releases.tag.waitingTitle", { what: wait.what, note: wait.note }) : text}
      className={cn(
        "inline-flex min-w-0 items-center gap-1 rounded-md bg-muted font-medium text-foreground",
        header ? "max-w-full px-2 py-0.5 text-xs" : "max-w-64 shrink px-1.5 py-0.5 text-xs lg:max-w-md",
      )}
    >
      <Clock3 className="size-3 shrink-0" aria-hidden style={{ color: "var(--status-task-blocked)" }} />
      {/* The task page has room for the whole wait; rows keep one line, and a phone row
          drops the "Waiting:" word (the clock says it) so the wait itself shows. */}
      {header ? (
        <span className="min-w-0 break-words">{text}</span>
      ) : (
        <span className="min-w-0 truncate">
          <span className="sr-only sm:hidden">{text}</span>
          <span aria-hidden="true" data-size="phone" className="sm:hidden">{wait.what}</span>
          <span data-size="wide" className="hidden sm:inline">{text}</span>
        </span>
      )}
    </span>
  );
}
