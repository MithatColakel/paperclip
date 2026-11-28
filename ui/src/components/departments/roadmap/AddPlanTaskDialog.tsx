import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { RoadmapItemDetail } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { issuesApi } from "../../../api/issues";
import { roadmapApi } from "../../../api/roadmap";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { PLAN_SUMMARY_MAX } from "./release-notes-model";
import { OPEN_TASK_STATUSES, taskReference } from "./task-actions";
import { useRoadmapRefresh } from "./use-plan-mutations";
import { taskStatusLabel } from "../task-status";

const SEARCH_LIMIT = 20;

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/**
 * Links an open task to this release or campaign with its "in this plan"
 * summary. A task already in another plan of the same kind moves here.
 */
export function AddPlanTaskDialog({
  item,
  open,
  onOpenChange,
}: {
  item: RoadmapItemDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const refresh = useRoadmapRefresh();
  const ids = useId();
  const [query, setQuery] = useState("");
  const [productOnly, setProductOnly] = useState(Boolean(item.projectId));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [showError, setShowError] = useState(false);
  const search = useDebounced(query.trim(), 250);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setProductOnly(Boolean(item.projectId));
    setSelectedId(null);
    setSummary("");
    setShowError(false);
  }, [open, item.projectId]);

  const inPlan = useMemo(() => new Set(item.issues.map((issue) => issue.id)), [item.issues]);
  const results = useQuery({
    queryKey: ["roadmap", "add-task-search", item.companyId, productOnly ? item.projectId : null, search],
    queryFn: () =>
      issuesApi.list(item.companyId, {
        q: search || undefined,
        projectId: productOnly && item.projectId ? item.projectId : undefined,
        status: OPEN_TASK_STATUSES.join(","),
        limit: SEARCH_LIMIT,
      }),
    enabled: open,
  });
  const candidates = (results.data ?? []).filter((issue) => !inPlan.has(issue.id));
  const selected = candidates.find((issue) => issue.id === selectedId) ?? null;
  const currentPlans = useQuery({
    queryKey: ["roadmap", "issue-plans", selectedId],
    queryFn: () => roadmapApi.issueItems(selectedId!),
    enabled: open && Boolean(selectedId),
  });
  const elsewhere = (currentPlans.data ?? []).find((link) => link.kind === item.kind && link.id !== item.id) ?? null;

  const add = useMutation({
    mutationFn: () =>
      roadmapApi.setIssueItem(selectedId!, {
        kind: item.kind,
        roadmapItemId: item.id,
        summary: summary.trim() ? summary.trim().slice(0, PLAN_SUMMARY_MAX) : null,
      }),
    onSuccess: async () => {
      onOpenChange(false);
      pushToast({ title: t("roadmap.item.tasks.add.done"), body: selected ? taskReference(selected) : undefined, tone: "success" });
      await refresh();
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ title: t("roadmap.item.tasks.add.error", { message }), tone: "error" });
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShowError(true);
    if (selectedId) add.mutate();
  };

  const product = item.project?.name ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="flex max-h-(--sz-85vh) flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-col gap-1.5 border-b border-border px-6 py-4">
            <DialogTitle>{t("roadmap.item.tasks.add.title")}</DialogTitle>
            <DialogDescription>{t("roadmap.item.tasks.add.text")}</DialogDescription>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-search`}>{t("roadmap.item.tasks.add.search")}</Label>
              <Input
                id={`${ids}-search`}
                type="search"
                value={query}
                autoComplete="off"
                placeholder={t("roadmap.item.tasks.add.searchPlaceholder")}
                onChange={(event) => setQuery(event.target.value)}
              />
              {product ? (
                <div className="flex items-center gap-2 pt-1">
                  <Checkbox
                    id={`${ids}-product`}
                    checked={productOnly}
                    onCheckedChange={(value) => setProductOnly(value === true)}
                  />
                  <Label htmlFor={`${ids}-product`} className="font-normal">
                    {t("roadmap.item.tasks.add.productOnly", { product })}
                  </Label>
                </div>
              ) : null}
            </div>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="pb-1.5 text-sm font-medium text-foreground">{t("roadmap.item.tasks.add.results")}</legend>
              {results.isLoading ? <p className="text-sm text-muted-foreground">{t("roadmap.item.tasks.add.loading")}</p> : null}
              {results.isError ? (
                <p role="alert" className="text-sm text-destructive">
                  {results.error instanceof Error ? results.error.message : String(results.error)}
                </p>
              ) : null}
              {results.isSuccess && candidates.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("roadmap.item.tasks.add.none")}</p>
              ) : null}
              {candidates.length > 0 ? (
                <ul className="flex max-h-64 flex-col overflow-y-auto rounded-lg border border-border">
                  {candidates.map((issue) => {
                    const id = `${ids}-issue-${issue.id}`;
                    const active = issue.id === selectedId;
                    return (
                      <li key={issue.id} className="border-t border-border first:border-t-0">
                        <label
                          htmlFor={id}
                          className={cn(
                            "flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2 text-sm",
                            active ? "bg-accent" : "hover:bg-accent/60",
                          )}
                        >
                          <input
                            id={id}
                            type="radio"
                            name={`${ids}-issue`}
                            className="mt-1"
                            checked={active}
                            onChange={() => setSelectedId(issue.id)}
                          />
                          <span className="flex min-w-0 flex-col">
                            <span className="font-medium text-foreground">{issue.title}</span>
                            <span className="text-xs text-muted-foreground">
                              {[issue.identifier, taskStatusLabel(issue.status, t)].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {showError && !selectedId ? (
                <p role="alert" className="text-xs text-destructive">
                  {t("roadmap.item.tasks.add.pick")}
                </p>
              ) : null}
            </fieldset>

            {elsewhere ? (
              <p className="rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
                {t("roadmap.item.tasks.add.inOther", { plan: elsewhere.title })}
              </p>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-summary`}>{t("roadmap.item.tasks.add.summary")}</Label>
              <Textarea
                id={`${ids}-summary`}
                rows={2}
                value={summary}
                maxLength={PLAN_SUMMARY_MAX}
                onChange={(event) => setSummary(event.target.value)}
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border px-6 py-4">
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" className="h-11 sm:h-10" disabled={add.isPending}>
              {t("roadmap.item.tasks.add.submit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
