import type { DesignRevision } from "@paperclipai/shared";
import { Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { ToneChip } from "../creative/CreativeChips";
import { VERDICT_TONE, localeOf } from "../creative/creative-model";
import { PROPOSAL_STATE_TONE, designIntentKey, proposalHistoryState, revisionLabelParts } from "./design-model";

interface RevisionListProps {
  /** Newest first; the baseline and the replaced pictures last. */
  revisions: DesignRevision[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  /** The screen's baseline version label ("5.0.8"), for the baseline's line. */
  baselineVersionLabel: string | null;
  /** The open proposal: its older revisions offer "Buna dön". */
  openProposalId: string | null;
  /** Selects the revision and fills the chat with "Şu revizyona dönelim: vN", so the message is about it. */
  onGoBack?: (label: string, key: string) => void;
}

/**
 * Every revision of every proposal of the screen; picking one shows it.
 * Fork (design fix): each version names its proposal's intent (fix or change)
 * and state (open, approved, in the app, cancelled…), the decider's reason
 * when it was turned down, and the screen's current design; pictures an
 * approved fix replaced stay listed as "Önceki".
 */
export function RevisionList({
  revisions,
  selectedKey,
  onSelect,
  baselineVersionLabel,
  openProposalId,
  onGoBack,
}: RevisionListProps) {
  const { t, i18n } = useForkTranslation();
  const dateFormat = new Intl.DateTimeFormat(localeOf(i18n.language), { day: "numeric", month: "short" });
  /** The newest revision of the open proposal: the one its decision waits on. */
  const newestOpenKey = revisions.find((revision) => revision.proposal?.id === openProposalId)?.key ?? null;
  /** Fork (design fix): each proposal's newest revision (the list is newest first) carries the proposal's state. */
  const newestOfProposal = new Set<string>();
  const seenProposals = new Set<string>();
  for (const revision of revisions) {
    const proposalId = revision.proposal?.id;
    if (!proposalId || seenProposals.has(proposalId)) continue;
    seenProposals.add(proposalId);
    newestOfProposal.add(revision.key);
  }

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby="design-revisions-title">
      <h2 id="design-revisions-title" className="text-sm font-semibold text-foreground">
        {t("designs.revisions.title")}{" "}
        <span className="text-xs font-medium text-muted-foreground">{revisions.length}</span>
      </h2>
      {revisions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("designs.revisions.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {revisions.map((revision) => {
            const selected = revision.key === selectedKey;
            const label = revisionLabelParts(revision, baselineVersionLabel);
            const labelText = t(label.key, label.values);
            const author = revision.createdBy?.name ?? null;
            const intentKey = designIntentKey(revision.proposal?.intent);
            const state = revision.proposal ? proposalHistoryState(revision.proposal.stage) : null;
            // A proposal's state shows once, on its newest revision, and only when the revision's own decision
            // chip does not already say it: an open or approved proposal reads from its versions' decisions.
            const stateKey =
              state && newestOfProposal.has(revision.key) && state !== "open" && state !== "approved"
                ? `designs.revisions.state.${state}`
                : null;
            const reason = revision.decisionNote?.trim()
              ? revision.decidedByName
                ? t("designs.revisions.reasonBy", { name: revision.decidedByName, note: revision.decisionNote.trim() })
                : t("designs.revisions.reason", { note: revision.decisionNote.trim() })
              : null;
            const meta = [
              revision.createdAt ? dateFormat.format(new Date(revision.createdAt)) : null,
              author ? t("designs.revisions.by", { name: author }) : null,
            ]
              .filter(Boolean)
              .join(" · ");
            const canGoBack =
              Boolean(onGoBack) &&
              revision.kind === "version" &&
              Boolean(openProposalId) &&
              revision.proposal?.id === openProposalId &&
              revision.key !== newestOpenKey &&
              Boolean(revision.attachment);
            return (
              <li key={revision.key} className="flex flex-col gap-1">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelect(revision.key)}
                  className={cn(
                    "flex min-h-11 w-full flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors",
                    selected ? "border-foreground bg-card" : "border-border bg-muted/40 hover:bg-accent",
                  )}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{labelText}</span>
                    {revision.isLive ? <ToneChip tone="--status-task-done">{t("designs.revisions.live")}</ToneChip> : null}
                    {revision.isCurrent && !revision.isLive ? (
                      <ToneChip tone="--status-task-done">{t("designs.revisions.current")}</ToneChip>
                    ) : null}
                    {revision.verdict !== "none" ? (
                      <ToneChip tone={VERDICT_TONE[revision.verdict]}>{t(`designs.revisions.verdict.${revision.verdict}`)}</ToneChip>
                    ) : null}
                  </span>
                  {intentKey || stateKey ? (
                    <span className="flex flex-wrap items-center gap-1.5 text-xs">
                      {intentKey ? <span className="font-medium text-foreground">{t(intentKey)}</span> : null}
                      {stateKey && state ? <ToneChip tone={PROPOSAL_STATE_TONE[state]}>{t(stateKey)}</ToneChip> : null}
                      {revision.proposal?.identifier ? (
                        <span className="text-muted-foreground">{revision.proposal.identifier}</span>
                      ) : null}
                    </span>
                  ) : null}
                  {meta ? <span className="text-xs text-muted-foreground">{meta}</span> : null}
                  {revision.note ? <span className="text-sm leading-snug text-foreground">{revision.note}</span> : null}
                  {reason ? <span className="text-sm leading-snug text-muted-foreground">{reason}</span> : null}
                </button>
                {canGoBack ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11 self-start md:min-h-9"
                    aria-label={t("designs.revisions.goBackLabel", { label: labelText })}
                    onClick={() => onGoBack?.(`v${revision.versionNumber}`, revision.key)}
                  >
                    <Undo2 aria-hidden="true" />
                    {t("designs.revisions.goBack")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
