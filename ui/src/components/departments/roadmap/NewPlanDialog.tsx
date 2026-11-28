import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import {
  RELEASE_PLATFORMS,
  ROADMAP_TERMINAL_STATUSES,
  type DepartmentsResponse,
  type ReleasePlatform,
  type RoadmapChecklistTemplateItem,
  type RoadmapItemKind,
  type RoadmapItemSummary,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useNavigate } from "@/lib/router";
import { projectsApi } from "../../../api/projects";
import { roadmapApi, roadmapKeys } from "../../../api/roadmap";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { RoomChip } from "../RoomChip";
import { PLAN_FORM_LIMITS, buildCreatePayload, validatePlanForm, type PlanFormState } from "./plan-form";
import { useChecklistStepText } from "./roadmap-format";
import { useRoadmapHref } from "./roadmap-links";
import { dayToIso, localDayNumber } from "./roadmap-model";
import { checklistOwnerRole, guessReleasePlatform } from "./roadmap-status";

function emptyForm(kind: RoadmapItemKind, departmentId: string): PlanFormState {
  return {
    kind,
    projectId: "",
    label: "",
    name: "",
    platform: "other",
    departmentId,
    startDate: dayToIso(localDayNumber(new Date())),
    targetDate: "",
    summary: "",
    dependsOnItemId: "",
  };
}

function ChecklistPreview({
  items,
  loading,
  failed,
}: {
  items: RoadmapChecklistTemplateItem[];
  loading: boolean;
  failed: boolean;
}) {
  const { t } = useForkTranslation();
  const stepText = useChecklistStepText();
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
      <span className="text-sm font-medium text-foreground">
        {t("roadmap.dialog.template")}
        {!loading && !failed ? ` · ${t("roadmap.dialog.templateSteps", { count: items.length })}` : ""}
      </span>
      {loading ? <span className="text-xs text-muted-foreground">{t("roadmap.dialog.templateLoading")}</span> : null}
      {failed ? <span className="text-xs text-destructive">{t("roadmap.dialog.templateError")}</span> : null}
      {!loading && !failed && items.length === 0 ? (
        <span className="text-xs text-muted-foreground">{t("roadmap.dialog.noTemplate")}</span>
      ) : null}
      {items.length > 0 ? (
        <ol className="grid gap-1.5 sm:grid-cols-2">
          {items.map((step, index) => {
            const role = checklistOwnerRole(step.owner ?? null);
            return (
              <li key={step.key} className="flex items-start gap-2 text-xs text-foreground">
                <span
                  aria-hidden="true"
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-background text-xs text-muted-foreground"
                >
                  {index + 1}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span>{stepText(step.label)}</span>
                  {role ? <span className="text-muted-foreground">{t(`roadmap.owners.${role}`)}</span> : null}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}

function FieldError({ id, message }: { id: string; message: string | null }) {
  if (!message) return null;
  return (
    <p id={id} className="text-xs text-destructive">
      {message}
    </p>
  );
}

interface NewPlanDialogProps {
  /** Which plan the dialog creates; null keeps it closed. */
  kind: RoadmapItemKind | null;
  onClose: () => void;
  companyId: string;
  departments: DepartmentsResponse["departments"];
  categoryRoutes: DepartmentsResponse["categoryRoutes"];
  /** The company's plans; the open ones can be chosen as the plan this one waits for. */
  plans?: RoadmapItemSummary[];
  /** Fork (roadmap B5): a new release opened from a product's tasks starts with that product chosen. */
  initialProjectId?: string | null;
  /**
   * Fork (roadmap B5, review fixes): stay on the page after creating (the
   * product's tasks can go into the new release right away); the notice links
   * to the new plan instead.
   */
  stayOnCreate?: boolean;
}

/** "Yeni sürüm" / "Yeni kampanya": creates a release or a campaign, then opens it. */
export function NewPlanDialog({
  kind,
  onClose,
  companyId,
  departments,
  categoryRoutes,
  plans = [],
  initialProjectId = null,
  stayOnCreate = false,
}: NewPlanDialogProps) {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const roadmapHref = useRoadmapHref();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const ids = useId();
  const open = kind !== null;
  const defaultRoom = categoryRoutes.marketing ?? "";
  const [form, setForm] = useState<PlanFormState>(() => emptyForm(kind ?? "release", defaultRoom));
  const [platformTouched, setPlatformTouched] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  useEffect(() => {
    if (!kind) return;
    const blank = emptyForm(kind, kind === "campaign" ? defaultRoom : "");
    setForm(kind === "release" && initialProjectId ? { ...blank, projectId: initialProjectId } : blank);
    setPlatformTouched(false);
    setShowErrors(false);
  }, [kind, defaultRoom, initialProjectId]);

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
    enabled: open && Boolean(companyId),
  });
  const templatesQuery = useQuery({
    queryKey: roadmapKeys.templates(),
    queryFn: () => roadmapApi.templates(),
    enabled: open,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const projects = useMemo(
    () => (projectsQuery.data ?? []).filter((project) => !project.archivedAt),
    [projectsQuery.data],
  );
  const selectedProject = projects.find((project) => project.id === form.projectId) ?? null;
  // Fork (roadmap B5): a product chosen before the product list loaded gets its platform guessed once it is known.
  useEffect(() => {
    if (form.kind !== "release" || platformTouched || !selectedProject || form.platform !== "other") return;
    const guessed = guessReleasePlatform(selectedProject.name);
    if (guessed !== "other") setForm((current) => ({ ...current, platform: guessed }));
  }, [form.kind, form.platform, platformTouched, selectedProject]);
  // Fork (release-notes): a new plan may wait for an open plan ("Bağımlılık").
  const dependencyOptions = useMemo(
    () =>
      plans
        .filter((plan) => !plan.archivedAt && !ROADMAP_TERMINAL_STATUSES.includes(plan.status))
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title)),
    [plans],
  );
  const productRoom = form.projectId
    ? departments.find((department) => department.projects.some((project) => project.id === form.projectId)) ?? null
    : null;
  const templateItems =
    form.kind === "release" ? templatesQuery.data?.releases[form.platform] ?? [] : templatesQuery.data?.campaign ?? [];
  const errors = showErrors ? validatePlanForm(form) : {};
  const noProducts = form.kind === "release" && projectsQuery.isSuccess && projects.length === 0;

  const update = (patch: Partial<PlanFormState>) => setForm((current) => ({ ...current, ...patch }));

  const selectProject = (projectId: string) => {
    const project = projects.find((candidate) => candidate.id === projectId);
    update(
      form.kind === "release" && !platformTouched
        ? { projectId, platform: guessReleasePlatform(project?.name ?? null) }
        : { projectId },
    );
  };

  const create = useMutation({
    mutationFn: () => roadmapApi.create(companyId, buildCreatePayload(form, selectedProject?.name ?? null)),
    onSuccess: async (created) => {
      if (stayOnCreate) {
        pushToast({
          title: t("roadmap.dialog.created"),
          body: `${created.title} · ${t("roadmap.unassigned.createdStay")}`,
          tone: "success",
          action: { label: t("roadmap.work.openRelease"), href: roadmapHref(created.id) },
        });
        onClose();
      } else {
        pushToast({ title: t("roadmap.dialog.created"), body: created.title, tone: "success" });
        onClose();
        navigate(roadmapHref(created.id));
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: roadmapKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
      ]);
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ title: t("roadmap.dialog.createError", { message }), tone: "error" });
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShowErrors(true);
    if (Object.keys(validatePlanForm(form)).length > 0 || noProducts) return;
    create.mutate();
  };

  const fieldId = (name: string) => `${ids}-${name}`;
  const describedBy = (name: string, hasError: boolean, help?: boolean) =>
    [hasError ? fieldId(`${name}-error`) : null, help ? fieldId(`${name}-help`) : null].filter(Boolean).join(" ") ||
    undefined;
  const isRelease = form.kind === "release";

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent showCloseButton={false} className="flex max-h-(--sz-85vh) flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
            <div className="flex flex-col gap-1.5">
              <DialogTitle>{isRelease ? t("roadmap.dialog.releaseTitle") : t("roadmap.dialog.campaignTitle")}</DialogTitle>
              <DialogDescription>
                {isRelease ? t("roadmap.dialog.releaseText") : t("roadmap.dialog.campaignText")}
              </DialogDescription>
            </div>
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t("common.close")}>
                <X />
              </Button>
            </DialogClose>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
            {isRelease ? (
              <>
                {noProducts ? (
                  <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-foreground">
                    {t("roadmap.dialog.noProducts")}
                  </p>
                ) : null}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={fieldId("product")}>{t("roadmap.dialog.product")}</Label>
                    <NativeSelect
                      id={fieldId("product")}
                      value={form.projectId}
                      aria-invalid={errors.product ? true : undefined}
                      aria-describedby={describedBy("product", Boolean(errors.product))}
                      onChange={(event) => selectProject(event.target.value)}
                    >
                      <option value="">{t("roadmap.dialog.productPlaceholder")}</option>
                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                        </option>
                      ))}
                    </NativeSelect>
                    <FieldError id={fieldId("product-error")} message={errors.product ? t("roadmap.dialog.errors.product") : null} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={fieldId("label")}>{t("roadmap.dialog.versionLabel")}</Label>
                    <Input
                      id={fieldId("label")}
                      value={form.label}
                      maxLength={PLAN_FORM_LIMITS.label}
                      autoComplete="off"
                      aria-invalid={errors.label ? true : undefined}
                      aria-describedby={describedBy("label", Boolean(errors.label), true)}
                      onChange={(event) => update({ label: event.target.value })}
                    />
                    <p id={fieldId("label-help")} className="text-xs text-muted-foreground">
                      {t("roadmap.dialog.versionHelp")}
                    </p>
                    <FieldError id={fieldId("label-error")} message={errors.label ? t("roadmap.dialog.errors.label") : null} />
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={fieldId("platform")}>{t("roadmap.dialog.platform")}</Label>
                    <NativeSelect
                      id={fieldId("platform")}
                      value={form.platform}
                      onChange={(event) => {
                        setPlatformTouched(true);
                        update({ platform: event.target.value as ReleasePlatform });
                      }}
                    >
                      {RELEASE_PLATFORMS.map((platform) => (
                        <option key={platform} value={platform}>
                          {t(`roadmap.platforms.${platform}`)}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-sm font-medium text-foreground">{t("roadmap.dialog.room")}</span>
                    <div className="flex min-h-9 items-center">
                      {productRoom ? (
                        <RoomChip name={productRoom.name} color={productRoom.color} suffix={t("roadmap.dialog.roomAuto")} />
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          {form.projectId ? t("roadmap.dialog.roomNone") : t("roadmap.dialog.roomAuto")}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={fieldId("name")}>{t("roadmap.dialog.campaignName")}</Label>
                    <Input
                      id={fieldId("name")}
                      value={form.name}
                      maxLength={PLAN_FORM_LIMITS.title}
                      autoComplete="off"
                      aria-invalid={errors.name ? true : undefined}
                      aria-describedby={describedBy("name", Boolean(errors.name))}
                      onChange={(event) => update({ name: event.target.value })}
                    />
                    <FieldError id={fieldId("name-error")} message={errors.name ? t("roadmap.dialog.errors.name") : null} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={fieldId("room")}>{t("roadmap.dialog.room")}</Label>
                    <NativeSelect
                      id={fieldId("room")}
                      value={form.departmentId}
                      aria-invalid={errors.room ? true : undefined}
                      aria-describedby={describedBy("room", Boolean(errors.room))}
                      onChange={(event) => update({ departmentId: event.target.value })}
                    >
                      <option value="">{t("roadmap.dialog.roomPlaceholder")}</option>
                      {departments.map((department) => (
                        <option key={department.id} value={department.id}>
                          {department.name}
                        </option>
                      ))}
                    </NativeSelect>
                    <FieldError id={fieldId("room-error")} message={errors.room ? t("roadmap.dialog.errors.room") : null} />
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={fieldId("product")}>{t("roadmap.dialog.productOptional")}</Label>
                  <NativeSelect
                    id={fieldId("product")}
                    value={form.projectId}
                    onChange={(event) => selectProject(event.target.value)}
                  >
                    <option value="">{t("roadmap.dialog.noProductOption")}</option>
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </>
            )}

            <ChecklistPreview
              items={templateItems}
              loading={templatesQuery.isLoading}
              failed={templatesQuery.isError}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={fieldId("start")}>{t("roadmap.dialog.startDate")}</Label>
                <Input
                  id={fieldId("start")}
                  type="date"
                  value={form.startDate}
                  onChange={(event) => update({ startDate: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={fieldId("target")}>{t("roadmap.dialog.targetDate")}</Label>
                <Input
                  id={fieldId("target")}
                  type="date"
                  value={form.targetDate}
                  min={form.startDate || undefined}
                  aria-invalid={errors.dates ? true : undefined}
                  aria-describedby={describedBy("target", Boolean(errors.dates))}
                  onChange={(event) => update({ targetDate: event.target.value })}
                />
                <FieldError id={fieldId("target-error")} message={errors.dates ? t("roadmap.dialog.errors.dates") : null} />
              </div>
            </div>

            {dependencyOptions.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={fieldId("depends")}>{t("roadmap.dialog.dependsOn")}</Label>
                <NativeSelect
                  id={fieldId("depends")}
                  value={form.dependsOnItemId ?? ""}
                  aria-describedby={fieldId("depends-help")}
                  onChange={(event) => update({ dependsOnItemId: event.target.value })}
                >
                  <option value="">{t("roadmap.dialog.dependsOnNone")}</option>
                  {dependencyOptions.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {`${t(`roadmap.kinds.${plan.kind}`)} · ${plan.title}`}
                    </option>
                  ))}
                </NativeSelect>
                <p id={fieldId("depends-help")} className="text-xs text-muted-foreground">
                  {t("roadmap.dialog.dependsOnHelp")}
                </p>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={fieldId("summary")}>{t("roadmap.dialog.summary")}</Label>
              <Textarea
                id={fieldId("summary")}
                rows={3}
                value={form.summary}
                maxLength={PLAN_FORM_LIMITS.summary}
                aria-describedby={fieldId("summary-help")}
                onChange={(event) => update({ summary: event.target.value })}
              />
              <p id={fieldId("summary-help")} className="text-xs text-muted-foreground">
                {t("roadmap.dialog.summaryHelp")}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-border px-6 py-4">
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" className="h-11 sm:h-10" disabled={create.isPending || noProducts}>
              {create.isPending
                ? t("roadmap.dialog.creating")
                : isRelease
                  ? t("roadmap.dialog.createRelease")
                  : t("roadmap.dialog.createCampaign")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
