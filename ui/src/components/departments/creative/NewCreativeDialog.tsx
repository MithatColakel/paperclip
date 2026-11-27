import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreativeItemKind,
  DecisionCategory,
  DepartmentSummary,
  RoadmapItemSummary,
} from "@paperclipai/shared";
import { useNavigate } from "@/lib/router";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { creativeApi, creativeKeys } from "../../../api/creative";
import { designScreenKeys, designScreensApi } from "../../../api/designScreens";
import { issuesApi } from "../../../api/issues";
import { projectsApi } from "../../../api/projects";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import {
  briefDescription,
  emptyDraft,
  openSourceOptions,
  roadmapItemName,
  toCreateCreativeItem,
  type NewCreativeDraft,
} from "./creative-model";

const KINDS: readonly CreativeItemKind[] = ["creative", "design"];
const FORMAT_PICKS = ["9:16", "1:1", "16:9"] as const;

interface NewCreativeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  departments: DepartmentSummary[];
  categoryRoutes: Partial<Record<DecisionCategory, string>>;
  roadmapItems: RoadmapItemSummary[];
  /** The releases and campaigns could not be loaded, so the "what for" list is incomplete. */
  roadmapFailed?: boolean;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** Thrown when the task exists but making it a creative item failed. */
class LinkError extends Error {
  readonly issueLabel: string;

  constructor(issueLabel: string, original: unknown) {
    super(errorMessage(original));
    this.name = "LinkError";
    this.issueLabel = issueLabel;
  }
}

interface OpenedTask {
  id: string;
  label: string;
}

/**
 * "Yeni kreatif iş": a task is opened first (a creative item always belongs
 * to a task), then the brief, room and context are attached to it. With a
 * release or campaign chosen, the server also lists the task there, with the
 * brief's goal as its line.
 */
export function NewCreativeDialog({
  open,
  onOpenChange,
  companyId,
  departments,
  categoryRoutes,
  roadmapItems,
  roadmapFailed = false,
}: NewCreativeDialogProps) {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const [draft, setDraft] = useState<NewCreativeDraft>(emptyDraft);
  const [productTouched, setProductTouched] = useState(false);
  const [assignLead, setAssignLead] = useState(true);
  const [titleMissing, setTitleMissing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** The task opened by an earlier attempt whose later step failed; a retry reuses it. */
  const openedTask = useRef<OpenedTask | null>(null);

  useEffect(() => {
    if (open) return;
    setDraft(emptyDraft());
    setProductTouched(false);
    setAssignLead(true);
    setTitleMissing(false);
    setFailure(null);
    openedTask.current = null;
  }, [open]);

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
    enabled: open && Boolean(companyId),
  });

  const routedRoom = useMemo(() => {
    const roomId = categoryRoutes[draft.kind === "design" ? "design" : "creative"];
    return departments.find((room) => room.id === roomId) ?? null;
  }, [categoryRoutes, departments, draft.kind]);
  // Fork (design revisions): a design piece of a product goes to that product's designer; else the room's lead.
  const rolesQuery = useQuery({
    queryKey: designScreenKeys.list(draft.projectId),
    queryFn: () => designScreensApi.list(draft.projectId),
    enabled: open && draft.kind === "design" && Boolean(draft.projectId),
    retry: false,
  });
  const productDesigner = draft.kind === "design" && draft.projectId ? rolesQuery.data?.roles.designer ?? null : null;
  const lead = productDesigner ?? routedRoom?.leadAgent ?? null;
  const deciderNames = routedRoom
    ? routedRoom.members
        .filter((member) => member.role === "decider")
        .map((member) => member.name ?? "—")
        .join(", ")
    : "";

  const sources = useMemo(() => openSourceOptions(roadmapItems), [roadmapItems]);
  const campaigns = sources.filter((item) => item.kind === "campaign");
  const releases = sources.filter((item) => item.kind === "release");
  const source = sources.find((item) => item.id === draft.sourceItemId) ?? null;

  const products = useMemo(() => {
    const list: Array<{ id: string; name: string }> = (projectsQuery.data ?? [])
      .filter((project) => !project.archivedAt && !project.personalOwnerUserId)
      .map((project) => ({ id: project.id, name: project.name }));
    // The chosen release's product stays selectable even if the list does not offer it.
    if (source?.project && !list.some((project) => project.id === source.project?.id)) list.push(source.project);
    return list;
  }, [projectsQuery.data, source]);

  const update = (patch: Partial<NewCreativeDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const chooseSource = (sourceItemId: string) => {
    const next = sources.find((item) => item.id === sourceItemId) ?? null;
    update({ sourceItemId, ...(productTouched ? {} : { projectId: next?.projectId ?? "" }) });
  };

  const create = useMutation({
    mutationFn: async () => {
      if (!openedTask.current) {
        const description = briefDescription(draft, {
          goal: t("creative.context.goal"),
          audience: t("creative.context.audience"),
          message: t("creative.context.message"),
          successMetric: t("creative.context.successMetric"),
          format: t("creative.context.format"),
          channel: t("creative.context.channel"),
          dueDate: t("creative.context.dueDate"),
        });
        const issue = await issuesApi.create(companyId, {
          title: draft.title.trim(),
          ...(description ? { description } : {}),
          ...(draft.projectId ? { projectId: draft.projectId } : {}),
          ...(assignLead && lead ? { assigneeAgentId: lead.id } : {}),
        });
        openedTask.current = { id: issue.id, label: issue.identifier ?? issue.title };
      }
      const task = openedTask.current;
      try {
        return await creativeApi.create(companyId, toCreateCreativeItem(draft, task.id));
      } catch (error) {
        throw new LinkError(task.label, error);
      }
    },
    onSuccess: async (created) => {
      openedTask.current = null;
      pushToast({ title: t("creative.form.created"), body: draft.title.trim(), tone: "success" });
      onOpenChange(false);
      navigate(`/creative/${created.id}`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: creativeKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
        queryClient.invalidateQueries({ queryKey: ["roadmap"] }),
      ]);
    },
    onError: (error) => {
      setFailure(
        error instanceof LinkError
          ? t("creative.form.linkError", { task: error.issueLabel, message: error.message })
          : t("creative.form.error", { message: errorMessage(error) }),
      );
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft.title.trim().length === 0) {
      setTitleMissing(true);
      return;
    }
    setFailure(null);
    create.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-(--sz-85vh) overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("creative.form.title")}</DialogTitle>
          <DialogDescription>{t("creative.form.intro")}</DialogDescription>
        </DialogHeader>

        <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-semibold text-foreground">{t("creative.form.whatSection")}</legend>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("creative.form.kind")}>
              {KINDS.map((kind) => (
                <label
                  key={kind}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                    draft.kind === kind ? "border-foreground bg-accent" : "border-border hover:bg-accent/50",
                  )}
                >
                  <input
                    type="radio"
                    name="creative-kind"
                    value={kind}
                    checked={draft.kind === kind}
                    onChange={() => update({ kind })}
                    className="mt-0.5"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">{t(`creative.form.kinds.${kind}`)}</span>
                    <span className="text-xs text-muted-foreground">{t(`creative.form.kindHints.${kind}`)}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-title">{t("creative.form.name")}</Label>
              <Input
                id="creative-title"
                value={draft.title}
                maxLength={240}
                aria-invalid={titleMissing || undefined}
                aria-describedby={titleMissing ? "creative-title-error" : undefined}
                onChange={(event) => {
                  update({ title: event.target.value });
                  if (event.target.value.trim()) setTitleMissing(false);
                }}
              />
              {titleMissing ? (
                <p id="creative-title-error" className="text-xs text-destructive">
                  {t("creative.form.nameRequired")}
                </p>
              ) : null}
            </div>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-foreground">{t("creative.form.whoSection")}</legend>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-room">{t("creative.form.room")}</Label>
              <NativeSelect
                id="creative-room"
                value={draft.requestedByDepartmentId}
                onChange={(event) => update({ requestedByDepartmentId: event.target.value })}
              >
                <option value="">{t("creative.form.roomNone")}</option>
                {departments.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-source">{t("creative.form.source")}</Label>
              <NativeSelect
                id="creative-source"
                value={draft.sourceItemId}
                aria-describedby="creative-source-hint"
                onChange={(event) => chooseSource(event.target.value)}
              >
                <option value="">{t("creative.form.sourceNone")}</option>
                {campaigns.length > 0 ? (
                  <optgroup label={t("creative.form.campaigns")}>
                    {campaigns.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.displayLabel ?? roadmapItemName(item.title, item.label)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {releases.length > 0 ? (
                  <optgroup label={t("creative.form.releases")}>
                    {releases.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.displayLabel ?? roadmapItemName(item.title, item.label)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </NativeSelect>
              <p id="creative-source-hint" className="text-xs text-muted-foreground">
                {t("creative.form.sourceHint")}
              </p>
              {roadmapFailed ? (
                <p role="alert" className="text-xs text-destructive">
                  {t("creative.form.sourceError")}
                </p>
              ) : null}
            </div>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-foreground">{t("creative.form.detailsSection")}</legend>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="creative-format">{t("creative.context.format")}</Label>
              <Input
                id="creative-format"
                value={draft.format}
                maxLength={80}
                placeholder={t("creative.form.formatPlaceholder")}
                onChange={(event) => update({ format: event.target.value })}
              />
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("creative.form.formatPicks")}>
                {FORMAT_PICKS.map((format) => (
                  <button
                    key={format}
                    type="button"
                    aria-pressed={draft.format === format}
                    onClick={() => update({ format })}
                    className={cn(
                      "inline-flex min-h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors",
                      draft.format === format
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-background text-foreground hover:bg-accent",
                    )}
                  >
                    {format}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-channel">{t("creative.context.channel")}</Label>
              <Input
                id="creative-channel"
                value={draft.channel}
                maxLength={80}
                placeholder={t("creative.form.channelPlaceholder")}
                onChange={(event) => update({ channel: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-product">{t("creative.form.product")}</Label>
              <NativeSelect
                id="creative-product"
                value={draft.projectId}
                onChange={(event) => {
                  update({ projectId: event.target.value });
                  setProductTouched(true);
                }}
              >
                <option value="">{t("creative.form.productNone")}</option>
                {products.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </NativeSelect>
              {projectsQuery.isError ? (
                <p role="alert" className="text-xs text-destructive">
                  {t("creative.form.productError")}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-due">{t("creative.context.dueDate")}</Label>
              <Input
                id="creative-due"
                type="date"
                value={draft.dueDate}
                onChange={(event) => update({ dueDate: event.target.value })}
              />
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-semibold text-foreground">{t("creative.form.briefSection")}</legend>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-goal">{t("creative.context.goal")}</Label>
              <Textarea
                id="creative-goal"
                rows={2}
                value={draft.goal}
                maxLength={600}
                onChange={(event) => update({ goal: event.target.value })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="creative-audience">{t("creative.context.audience")}</Label>
                <Input
                  id="creative-audience"
                  value={draft.audience}
                  maxLength={600}
                  onChange={(event) => update({ audience: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="creative-message">{t("creative.context.message")}</Label>
                <Input
                  id="creative-message"
                  value={draft.message}
                  maxLength={600}
                  onChange={(event) => update({ message: event.target.value })}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-success">{t("creative.context.successMetric")}</Label>
              <Input
                id="creative-success"
                value={draft.successMetric}
                maxLength={300}
                placeholder={t("creative.form.successPlaceholder")}
                onChange={(event) => update({ successMetric: event.target.value })}
              />
            </div>
          </fieldset>

          <div className="flex flex-col gap-2 rounded-lg bg-muted p-3 text-sm">
            <p className="text-foreground">
              {routedRoom
                ? t("creative.form.route", {
                    room: routedRoom.name,
                    names: deciderNames || t("decisionCenter.noDeciders"),
                  })
                : t("creative.form.routeOwners")}
            </p>
            {lead ? (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="creative-assign"
                  checked={assignLead}
                  onCheckedChange={(value) => setAssignLead(value === true)}
                />
                <Label htmlFor="creative-assign" className="font-normal">
                  {productDesigner
                    ? t("creative.form.assignDesigner", { agent: lead.name })
                    : t("creative.form.assignLead", { agent: lead.name })}
                </Label>
              </div>
            ) : (
              <p className="text-muted-foreground">{t("creative.form.noLead")}</p>
            )}
            <p className="text-xs text-muted-foreground">{t("creative.rules.everyone")}</p>
          </div>

          {failure ? (
            <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              {failure}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" className="min-h-11" disabled={create.isPending}>
              {create.isPending ? t("creative.form.creating") : t("creative.form.create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
