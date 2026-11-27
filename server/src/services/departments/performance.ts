/**
 * Fork: performance numbers of campaigns and creative pieces, judged against
 * their targets, so a live campaign can be continued or stopped on evidence.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { creativeItems, performanceMetrics, roadmapItems } from "@paperclipai/db";
import type {
  PerformanceMetric,
  PerformanceSubjectKind,
  PerformanceSummary,
  RecordPerformanceMetrics,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";

type MetricRow = typeof performanceMetrics.$inferSelect;

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDateString(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

export function toPerformanceMetric(row: MetricRow): PerformanceMetric {
  return {
    id: row.id,
    subjectKind: row.subjectKind as PerformanceSubjectKind,
    subjectId: row.subjectId,
    metricKey: row.metricKey,
    label: row.label,
    value: row.value,
    target: row.target ?? null,
    unit: row.unit ?? null,
    betterWhen: row.betterWhen === "lower" ? "lower" : "higher",
    periodStart: toDateString(row.periodStart),
    periodEnd: toDateString(row.periodEnd),
    source: row.source ?? null,
    createdAt: toIso(row.createdAt)!,
  };
}

/** The newest value of each metric and whether it meets its target. */
export function summarizeMetrics(rows: MetricRow[]): PerformanceSummary {
  const newest = new Map<string, MetricRow>();
  for (const row of rows) {
    const current = newest.get(row.metricKey);
    const rowKey = `${toDateString(row.periodEnd) ?? ""}|${toIso(row.createdAt)}`;
    const currentKey = current ? `${toDateString(current.periodEnd) ?? ""}|${toIso(current.createdAt)}` : "";
    if (!current || rowKey > currentKey) newest.set(row.metricKey, row);
  }
  const metrics = [...newest.values()].map((row) => {
    const metric = toPerformanceMetric(row);
    const onTarget = metric.target === null
      ? null
      : metric.betterWhen === "lower"
        ? metric.value <= metric.target
        : metric.value >= metric.target;
    return { ...metric, onTarget };
  });
  const judged = metrics.filter((metric) => metric.onTarget !== null);
  let verdict: PerformanceSummary["verdict"] = "no_data";
  if (judged.length > 0) {
    const met = judged.filter((metric) => metric.onTarget).length;
    verdict = met === judged.length ? "on_target" : met === 0 ? "below_target" : "mixed";
  }
  const updatedAt = metrics.reduce<string | null>(
    (latest, metric) => (!latest || metric.createdAt > latest ? metric.createdAt : latest),
    null,
  );
  return { metrics, verdict, updatedAt };
}

export function performanceService(db: Db) {
  async function assertSubject(companyId: string, subjectKind: PerformanceSubjectKind, subjectId: string) {
    const table = subjectKind === "roadmap_item" ? roadmapItems : creativeItems;
    const row = await db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, subjectId), eq(table.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) throw unprocessable("The campaign or creative piece must belong to this company");
  }

  return {
    async record(
      companyId: string,
      input: RecordPerformanceMetrics,
      actor: { userId: string | null; agentId: string | null },
    ): Promise<PerformanceMetric[]> {
      await assertSubject(companyId, input.subjectKind, input.subjectId);
      const rows = await db
        .insert(performanceMetrics)
        .values(
          input.metrics.map((metric) => ({
            companyId,
            subjectKind: input.subjectKind,
            subjectId: input.subjectId,
            metricKey: metric.metricKey,
            label: metric.label,
            value: metric.value,
            target: metric.target ?? null,
            unit: metric.unit ?? null,
            betterWhen: metric.betterWhen ?? "higher",
            periodStart: metric.periodStart ?? null,
            periodEnd: metric.periodEnd ?? null,
            source: metric.source ?? null,
            recordedByAgentId: actor.agentId,
            recordedByUserId: actor.userId,
          })),
        )
        .returning();
      return rows.map(toPerformanceMetric);
    },

    async series(companyId: string, subjectKind: PerformanceSubjectKind, subjectId: string): Promise<PerformanceMetric[]> {
      const rows = await db
        .select()
        .from(performanceMetrics)
        .where(
          and(
            eq(performanceMetrics.companyId, companyId),
            eq(performanceMetrics.subjectKind, subjectKind),
            eq(performanceMetrics.subjectId, subjectId),
          ),
        )
        .orderBy(asc(performanceMetrics.periodEnd), asc(performanceMetrics.createdAt));
      return rows.map(toPerformanceMetric);
    },

    async summaries(subjectKind: PerformanceSubjectKind, subjectIds: string[]): Promise<Map<string, PerformanceSummary>> {
      if (subjectIds.length === 0) return new Map();
      const rows = await db
        .select()
        .from(performanceMetrics)
        .where(and(eq(performanceMetrics.subjectKind, subjectKind), inArray(performanceMetrics.subjectId, subjectIds)))
        .orderBy(desc(performanceMetrics.createdAt));
      const bySubject = new Map<string, MetricRow[]>();
      for (const row of rows) {
        const list = bySubject.get(row.subjectId) ?? [];
        list.push(row);
        bySubject.set(row.subjectId, list);
      }
      return new Map([...bySubject.entries()].map(([id, list]) => [id, summarizeMetrics(list)]));
    },
  };
}
