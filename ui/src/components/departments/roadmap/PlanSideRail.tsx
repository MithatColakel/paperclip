import { useId, useState } from "react";
import { Check, Minus } from "lucide-react";
import { releaseRollout, type RoadmapItemDetail } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Link } from "@/lib/router";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { useRoadmapHref } from "./roadmap-links";
import { dayNumber } from "./roadmap-model";
import { VERDICT_CSS_VAR, formatMetricValue } from "./roadmap-status";
import { hueStyle, useRoadmapDates } from "./roadmap-format";
import { KindBadge, RoadmapStatusPill } from "./RoadmapStatusPill";
import { usePlanUpdate } from "./use-plan-mutations";

const cardClassName = "flex flex-col gap-2 rounded-xl border border-border bg-card p-4";

function OverviewCard({ item, pendingDecisions }: { item: RoadmapItemDetail; pendingDecisions: number }) {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const rollout = item.kind === "release" ? releaseRollout(item.metadata) : null;
  const total = item.issues.length;
  const done = item.issues.filter((issue) => issue.status === "done").length;
  const open = item.issues.filter((issue) => issue.status !== "done" && issue.status !== "cancelled").length;
  return (
    <section aria-labelledby="plan-overview" className={cardClassName}>
      <h2 id="plan-overview" className="text-sm font-semibold text-foreground">
        {t("roadmap.item.rail.overview")}
      </h2>
      <ul className="flex flex-col gap-1 text-sm text-foreground">
        <li>{t("roadmap.item.rail.tasksDone", { done, total })}</li>
        <li className="text-muted-foreground">{t("roadmap.item.rail.openTasks", { count: open })}</li>
        <li className={pendingDecisions > 0 ? "font-medium text-foreground" : "text-muted-foreground"}>
          {t("roadmap.item.rail.pendingDecisions", { count: pendingDecisions })}
        </li>
        {/* Fork (release-work), 2026-11-30: how far a server release has rolled out, and when it was counted. */}
        {rollout ? (
          <li data-testid="release-rollout-rail">
            {t("roadmap.item.rail.rollout", { done: rollout.done, total: rollout.total })}
            {rollout.checkedAt ? (
              <span className="text-muted-foreground">{` · ${t("roadmap.item.rail.rolloutChecked", { date: dates.dateTime(rollout.checkedAt) })}`}</span>
            ) : null}
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function DatesCard({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const { pushToast } = useToastActions();
  const update = usePlanUpdate(item.id);
  const ids = useId();
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState(item.startDate ?? "");
  const [target, setTarget] = useState(item.targetDate ?? "");
  const startDay = dayNumber(start);
  const targetDay = dayNumber(target);
  const invalid = startDay !== null && targetDay !== null && targetDay < startDay;
  const savedStart = dayNumber(item.startDate);
  const savedTarget = dayNumber(item.targetDate);

  const save = () => {
    update.mutate(
      { startDate: startDay === null ? null : start, targetDate: targetDay === null ? null : target },
      {
        onSuccess: () => {
          setEditing(false);
          pushToast({ title: t("roadmap.item.rail.datesSaved"), tone: "success" });
        },
        onError: (error) => {
          const message = error instanceof Error ? error.message : String(error);
          pushToast({ title: t("roadmap.item.notes.saveError", { message }), tone: "error" });
        },
      },
    );
  };

  return (
    <section aria-labelledby="plan-dates" className={cardClassName}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="plan-dates" className="text-sm font-semibold text-foreground">
          {t("roadmap.item.rail.dates")}
        </h2>
        {!editing ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setStart(item.startDate ?? "");
              setTarget(item.targetDate ?? "");
              setEditing(true);
            }}
          >
            {t("roadmap.item.rail.editDates")}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-start`}>{t("roadmap.dialog.startDate")}</Label>
            <Input id={`${ids}-start`} type="date" value={start} onChange={(event) => setStart(event.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-target`}>{t("roadmap.dialog.targetDate")}</Label>
            <Input
              id={`${ids}-target`}
              type="date"
              value={target}
              min={start || undefined}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={invalid ? `${ids}-error` : undefined}
              onChange={(event) => setTarget(event.target.value)}
            />
            {invalid ? (
              <p id={`${ids}-error`} className="text-xs text-destructive">
                {t("roadmap.dialog.errors.dates")}
              </p>
            ) : null}
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={() => setEditing(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="button" className="h-11 sm:h-10" disabled={invalid || update.isPending} onClick={save}>
              {t("roadmap.item.notes.save")}
            </Button>
          </div>
        </div>
      ) : (
        <ul className="flex flex-col gap-1 text-sm text-foreground">
          {savedStart === null && savedTarget === null ? (
            <li className="text-muted-foreground">{t("roadmap.item.noDates")}</li>
          ) : null}
          {savedStart !== null ? <li>{t("roadmap.item.start", { date: dates.long(savedStart) })}</li> : null}
          {savedTarget !== null ? <li>{t("roadmap.item.target", { date: dates.long(savedTarget) })}</li> : null}
          {item.completedAt ? (
            <li className="text-muted-foreground">{t("roadmap.item.completed", { date: dates.dateTime(item.completedAt) })}</li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

function DependencyLink({ plan }: { plan: NonNullable<RoadmapItemDetail["dependsOn"]> }) {
  const roadmapHref = useRoadmapHref();
  return (
    <li className="flex flex-wrap items-center gap-2">
      <Link to={roadmapHref(plan.id)} className="text-sm font-medium text-foreground underline-offset-4 hover:underline">
        {plan.title}
      </Link>
      <KindBadge kind={plan.kind} />
      <RoadmapStatusPill status={plan.status} />
    </li>
  );
}

function DependenciesCard({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const none = !item.dependsOn && item.dependents.length === 0;
  return (
    <section aria-labelledby="plan-dependencies" className={cardClassName}>
      <h2 id="plan-dependencies" className="text-sm font-semibold text-foreground">
        {t("roadmap.item.rail.dependencies")}
      </h2>
      {none ? <p className="text-sm text-muted-foreground">{t("roadmap.item.rail.noDependencies")}</p> : null}
      {item.dependsOn ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">{t("roadmap.item.rail.dependsOn")}</h3>
          <ul>
            <DependencyLink plan={item.dependsOn} />
          </ul>
        </div>
      ) : null}
      {item.dependents.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">{t("roadmap.item.rail.dependents")}</h3>
          <ul className="flex flex-col gap-2">
            {item.dependents.map((dependent) => (
              <DependencyLink key={dependent.id} plan={dependent} />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function PerformanceCard({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const performance = item.performance;
  const metrics = performance?.metrics ?? [];
  const verdict = performance?.verdict ?? "no_data";
  return (
    <section aria-labelledby="plan-performance" className={cardClassName}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="plan-performance" className="text-sm font-semibold text-foreground">
          {t("roadmap.item.rail.performance")}
        </h2>
        <span
          className="status-chip inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium"
          style={hueStyle(VERDICT_CSS_VAR[verdict])}
        >
          {t(`roadmap.item.rail.verdict.${verdict}`)}
        </span>
      </div>
      {metrics.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("roadmap.item.rail.noMetrics")}</p>
      ) : (
        <ul className="flex flex-col">
          {metrics.map((metric) => (
            <li key={metric.id} className="flex flex-col gap-0.5 border-t border-border py-2 first:border-t-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-muted-foreground">{metric.label}</span>
                <span className="text-sm font-semibold text-foreground">
                  {formatMetricValue(metric.value, metric.unit, dates.locale)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>
                  {metric.target !== null
                    ? t(metric.betterWhen === "lower" ? "roadmap.item.rail.targetAtMost" : "roadmap.item.rail.targetAtLeast", {
                        value: formatMetricValue(metric.target, metric.unit, dates.locale),
                      })
                    : null}
                </span>
                {metric.onTarget === true ? (
                  <span className="inline-flex items-center gap-1 font-medium text-foreground">
                    <Check aria-hidden="true" className="size-3.5" />
                    {t("roadmap.item.rail.onTarget")}
                  </span>
                ) : metric.onTarget === false ? (
                  <span className="inline-flex items-center gap-1 font-medium text-destructive">
                    <Minus aria-hidden="true" className="size-3.5" />
                    {t("roadmap.item.rail.missedTarget")}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {performance?.updatedAt ? (
        <p className="text-xs text-muted-foreground">
          {t("roadmap.item.rail.updated", { date: dates.dateTime(performance.updatedAt) })}
        </p>
      ) : null}
    </section>
  );
}

/** Right rail of a release or campaign. */
export function PlanSideRail({ item, pendingDecisions }: { item: RoadmapItemDetail; pendingDecisions: number }) {
  return (
    <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
      <OverviewCard item={item} pendingDecisions={pendingDecisions} />
      {item.kind === "campaign" ? <PerformanceCard item={item} /> : null}
      <DatesCard item={item} />
      <DependenciesCard item={item} />
    </aside>
  );
}
