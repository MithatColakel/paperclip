import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { DESIGN_OPEN_PROPOSAL_STAGES, designProposalIntentOf, type CreativeItemDetail, type CreativeVersion } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { creativeKeys } from "../../../api/creative";
import { designScreenKeys } from "../../../api/designScreens";
import { departmentsApi } from "../../../api/departments";
import { issuesApi } from "../../../api/issues";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { DECISION_OUTCOME_LABEL_KEYS, formatDeadline, outcomeOfAction } from "../DecisionCenterCard";
import { ToneChip } from "./CreativeChips";
import { VERDICT_TONE, isPastDeadline, pendingDecisionMode, verdictLabelKey } from "./creative-model";
import { payloadButtonWord } from "../decisions/decision-card-model";
// Fork (UI tour B6): with rooms the version's decision is answered in the Karar merkezi.
import { useDecisionsOnlyInCenter } from "../../../lib/fork-decisions";
import { CenterDecisionLink } from "../decisions/links/CenterDecisionLink";
import { centerAnswersKind, questionCenterPath } from "../decisions/links/decision-link-model";
// Fork (design fix): a design card says what a "no" does, and always asks for a reason.
import { DesignRejectHint } from "../designs/DesignRejectHint";
import { designIntentKey } from "../designs/design-model";

/**
 * `reject` is the card's own no (its label may be "İptal et"); `change` is
 * "Düzeltme iste…": the server records it as a request for changes, apart
 * from a plain no, and the note goes to the agent doing the work.
 */
type DecisionAction = { type: "approve" } | { type: "reject"; note?: string } | { type: "change"; note: string };

type NoteMode = "reject" | "change";

interface CreativeDecisionPanelProps {
  item: CreativeItemDetail;
  version: CreativeVersion | null;
  canDecide: boolean;
  issueHref: string;
  /** The viewer's access could not be loaded, so the answer buttons may be missing. */
  loadFailed?: boolean;
  now?: Date;
}

/**
 * The decision about the selected version, from the version's own card:
 * answered here by the people the card was routed to or a company owner;
 * everyone else sees who decides.
 */
export function CreativeDecisionPanel({
  item,
  version,
  canDecide,
  issueHref,
  loadFailed = false,
  now,
}: CreativeDecisionPanelProps) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const [noteMode, setNoteMode] = useState<NoteMode | null>(null);
  const [note, setNote] = useState("");
  const noteRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setNoteMode(null);
    setNote("");
  }, [version?.id]);

  useEffect(() => {
    if (noteMode) noteRef.current?.focus();
  }, [noteMode]);

  const decision = version?.decision ?? null;
  const versionLabel = version ? `v${version.versionNumber}` : "";
  const isDesign = item.kind === "design";
  const designIntent = isDesign ? designProposalIntentOf(item.brief) : null;
  const designIntentLabelKey = designIntentKey(designIntent);
  const categoryLabel = designIntentLabelKey
    ? `${t("categories.design")} · ${t(designIntentLabelKey)}`
    : t(isDesign ? "categories.design" : "categories.creative");
  /** A fix that is still open after a "no": the designer makes the next version. */
  const fixStaysOpen =
    designIntent === "fix" && (DESIGN_OPEN_PROPOSAL_STAGES as readonly string[]).includes(item.stage);
  /** The card's own deciders when it has a route; otherwise who decides this kind of piece. */
  const deciders = decision && decision.deciders.length > 0 ? decision.deciders : item.deciders;
  const deciderNames = deciders.map((person) => person.name ?? "—").join(", ") || t("decisionCenter.noDeciders");
  const card = decision?.card ?? null;
  const question = decision?.question ?? t("creative.item.decision.defaultQuestion", { version: versionLabel });
  // The version card's stored words ("Onayla" / "Düzelt") read in the viewer's language.
  const approveLabel = payloadButtonWord(decision, "acceptLabel", t, isDesign) ?? t("common.approve");
  const rejectLabel = payloadButtonWord(decision, "rejectLabel", t, isDesign) ?? t("common.reject");
  const rejectNeedsNote = decision?.rejectRequiresReason === true || isDesign;
  const mode = pendingDecisionMode(decision);
  const overdue = isPastDeadline(decision?.deadlineAt, now);
  // UI tour B6: the panel shows the status and the link; the chat and the versions stay on the page.
  const onlyInCenter = useDecisionsOnlyInCenter(item.companyId);
  const centerPath =
    onlyInCenter && decision && version?.decisionInteractionId && centerAnswersKind("interaction", decision.kind)
      ? questionCenterPath(version.decisionInteractionId)
      : null;

  const answer = useMutation({
    mutationFn: async (action: DecisionAction) => {
      const interactionId = version?.decisionInteractionId;
      if (!interactionId) throw new Error(t("creative.item.decision.missing"));
      if (action.type === "approve") return issuesApi.acceptInteraction(item.issueId, interactionId);
      return departmentsApi.rejectDecision(item.issueId, interactionId, {
        reason: action.note ?? null,
        changesRequested: action.type === "change",
      });
    },
    onSuccess: async (_result, action) => {
      pushToast({ title: t(DECISION_OUTCOME_LABEL_KEYS[outcomeOfAction(action)]), body: question, tone: "success" });
      setNoteMode(null);
      setNote("");
      // The piece first, so its version shows the answer before the decision center drops the card.
      await queryClient.invalidateQueries({ queryKey: creativeKeys.all });
      // Fork (design revisions): the product's screens show the answer too (an approval opens the build task).
      await queryClient.invalidateQueries({ queryKey: designScreenKeys.all });
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ title: t("decisionCenter.actionError", { message }), tone: "error" });
    },
  });

  const sendNote = () => {
    const text = note.trim();
    if (!noteMode || text.length === 0) return;
    answer.mutate(noteMode === "reject" ? { type: "reject", note: text } : { type: "change", note: text });
  };

  const verdict = version?.verdict ?? "none";

  return (
    <section
      id="creative-decision"
      tabIndex={-1}
      className="flex scroll-mt-20 flex-col gap-3 rounded-xl border border-border bg-card p-4 outline-none md:p-5"
      aria-labelledby="creative-decision-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <h2 id="creative-decision-title" className="text-sm font-semibold text-foreground">
          {version
            ? t("creative.item.decision.titleFor", { version: versionLabel })
            : t("creative.item.decision.title")}
        </h2>
        <span>{categoryLabel}</span>
      </div>

      {!version ? (
        <p className="text-sm text-muted-foreground">{t("creative.item.decision.noVersion")}</p>
      ) : verdict === "none" ? (
        <p className="text-sm text-muted-foreground">{t("creative.item.decision.none")}</p>
      ) : verdict === "cancelled" ? (
        <p className="text-sm text-muted-foreground">{t("creative.item.decision.cancelled")}</p>
      ) : verdict !== "pending" ? (
        <div className="flex flex-col gap-2 text-sm">
          <ToneChip tone={VERDICT_TONE[verdict]} className="self-start font-semibold">
            {t(verdictLabelKey(verdict))}
          </ToneChip>
          {decision?.question ? <p className="font-medium text-foreground">{decision.question}</p> : null}
          {version.decidedByName ? (
            <p className="text-foreground">{t("creative.item.decision.decidedBy", { name: version.decidedByName })}</p>
          ) : null}
          {version.decisionNote ? (
            <p className="whitespace-pre-line break-words leading-relaxed text-foreground">
              {t("creative.item.decision.note", { note: version.decisionNote })}
            </p>
          ) : null}
          {verdict === "changes_requested" ? (
            <p className="text-xs text-muted-foreground">{t("creative.item.decision.changesNext")}</p>
          ) : verdict === "rejected" && fixStaysOpen ? (
            <p className="text-xs text-muted-foreground">{t("decisionCenter.card.designFixRejectedNote")}</p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <ToneChip tone={VERDICT_TONE.pending} className="font-semibold">
              {t(verdictLabelKey("pending"))}
            </ToneChip>
            {decision?.urgency === "urgent" ? (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-semibold text-destructive">
                {t("common.urgent")}
              </span>
            ) : null}
            {decision?.escalated ? (
              <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
                {t("decisionCenter.escalated")}
              </span>
            ) : null}
            {decision?.deadlineAt ? (
              <span className={overdue ? "font-medium text-destructive" : "text-muted-foreground"}>
                {overdue
                  ? t("decisionCenter.overdue")
                  : t("decisionCenter.deadline", { time: formatDeadline(decision.deadlineAt, i18n.language) })}
              </span>
            ) : null}
          </div>
          <h3 className="text-base font-semibold leading-snug text-foreground">{question}</h3>
          {centerPath ? (
            <div className="flex flex-col gap-2" data-testid="creative-decision-center-link">
              <p className="text-sm text-muted-foreground">
                {canDecide || loadFailed
                  ? t("decisionLinks.creative.text")
                  : t("creative.item.decision.notDecider", { names: deciderNames })}
              </p>
              <CenterDecisionLink
                to={centerPath}
                label={canDecide ? t("decisionLinks.answerInCenter") : t("decisionLinks.openInCenter")}
                className="self-start"
              />
            </div>
          ) : (
            <>
              {card ? (
                <dl className="flex flex-col gap-1.5 text-sm leading-relaxed">
                  {(
                    [
                      ["what", card.what],
                      ["why", card.why],
                      ["ifYes", card.ifYes],
                      ["ifNo", card.ifNo],
                    ] as const
                  ).map(([key, value]) => (
                    <div key={key} className="flex flex-col gap-0.5">
                      <dt className="text-xs text-muted-foreground">{t(`decisionCenter.labels.${key}`)}</dt>
                      <dd className="break-words text-foreground">{value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}

              {mode === "in_task" ? (
                decision && !canDecide ? (
                  <p className="text-xs text-muted-foreground">
                    {t("creative.item.decision.notDecider", { names: deciderNames })}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    <p className="text-sm text-muted-foreground">
                      {decision ? t("creative.item.decision.optionsInTask") : t("creative.item.decision.notHere")}
                    </p>
                    <Button asChild className="min-h-11">
                      <Link to={issueHref}>{decision ? t("decisionCenter.openInTask") : t("common.openTask")}</Link>
                    </Button>
                  </div>
                )
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      className="min-h-11 flex-1"
                      disabled={!canDecide || answer.isPending}
                      onClick={() => answer.mutate({ type: "approve" })}
                    >
                      {approveLabel}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 flex-1"
                      aria-describedby={isDesign ? "creative-design-reject-hint" : undefined}
                      aria-expanded={rejectNeedsNote ? noteMode === "reject" : undefined}
                      disabled={!canDecide || answer.isPending}
                      onClick={() =>
                        rejectNeedsNote
                          ? setNoteMode((current) => (current === "reject" ? null : "reject"))
                          : answer.mutate({ type: "reject" })
                      }
                    >
                      {rejectLabel}
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11"
                    aria-expanded={noteMode === "change"}
                    disabled={!canDecide || answer.isPending}
                    onClick={() => setNoteMode((current) => (current === "change" ? null : "change"))}
                  >
                    {t("creative.item.decision.requestChanges")}
                  </Button>
                  {isDesign ? <DesignRejectHint id="creative-design-reject-hint" intent={designIntent} /> : null}
                  {noteMode ? (
                    <div className="flex flex-col gap-2">
                      <label className="text-xs text-muted-foreground" htmlFor="creative-decision-note">
                        {noteMode === "reject"
                          ? isDesign
                            ? t("decisionCenter.card.designReasonLabel")
                            : t("creative.item.decision.rejectNoteLabel", { label: rejectLabel })
                          : t("creative.item.decision.changeNoteLabel")}
                      </label>
                      <Textarea
                        id="creative-decision-note"
                        ref={noteRef}
                        rows={3}
                        maxLength={4000}
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <Button type="button" variant="ghost" className="min-h-11" onClick={() => setNoteMode(null)}>
                          {t("common.cancel")}
                        </Button>
                        <Button
                          type="button"
                          className="min-h-11"
                          disabled={answer.isPending || note.trim().length === 0}
                          onClick={sendNote}
                        >
                          {noteMode === "reject" ? rejectLabel : t("common.sendNote")}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  {!canDecide ? (
                    <p className="text-xs text-muted-foreground">
                      {t("creative.item.decision.notDecider", { names: deciderNames })}
                    </p>
                  ) : null}
                </div>
              )}

              {card?.technicalDetails ? (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer py-1.5">{t("common.details")}</summary>
                  <p className="mt-1 whitespace-pre-line break-words leading-relaxed">{card.technicalDetails}</p>
                </details>
              ) : null}
            </>
          )}
        </div>
      )}

      {loadFailed && verdict === "pending" ? (
        <p role="alert" className="text-xs text-destructive">
          {t("creative.item.decision.loadError")}
        </p>
      ) : null}

      <div className="flex flex-col gap-1 border-t border-border pt-3 text-xs text-muted-foreground">
        <span>{t("decisionCenter.deciders", { names: deciderNames })}</span>
        {version?.createdByAgent ? (
          <span>{t("decisionCenter.preparedBy", { agent: version.createdByAgent.name })}</span>
        ) : null}
      </div>
    </section>
  );
}
