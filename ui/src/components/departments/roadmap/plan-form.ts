/**
 * Pure form logic of the "new release" / "new campaign" dialog (fork).
 */
import type { CreateRoadmapItem, ReleasePlatform, RoadmapItemKind } from "@paperclipai/shared";
import { dayNumber } from "./roadmap-model";

export interface PlanFormState {
  kind: RoadmapItemKind;
  projectId: string;
  /** Release version, e.g. the store version. */
  label: string;
  /** Campaign name. */
  name: string;
  platform: ReleasePlatform;
  departmentId: string;
  startDate: string;
  targetDate: string;
  summary: string;
  /** The plan this one waits for ("" for none), e.g. a campaign waiting for a release to reach the store. */
  dependsOnItemId?: string;
}

export type PlanFormField = "product" | "label" | "name" | "room" | "dates";
export type PlanFormErrors = Partial<Record<PlanFormField, true>>;

const TITLE_MAX = 160;
const LABEL_MAX = 40;
const SUMMARY_MAX = 2000;

export const PLAN_FORM_LIMITS = { title: TITLE_MAX, label: LABEL_MAX, summary: SUMMARY_MAX } as const;

/** What is missing or wrong; an empty object means the plan can be created. */
export function validatePlanForm(form: PlanFormState): PlanFormErrors {
  const errors: PlanFormErrors = {};
  if (form.kind === "release") {
    if (!form.projectId) errors.product = true;
    if (!form.label.trim()) errors.label = true;
  } else {
    if (!form.name.trim()) errors.name = true;
    if (!form.departmentId) errors.room = true;
  }
  const start = dayNumber(form.startDate);
  const target = dayNumber(form.targetDate);
  if (start !== null && target !== null && target < start) errors.dates = true;
  return errors;
}

function optional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * The create request. A release is named after its product and version
 * ("<product> <version>") and asks the server for its platform's checklist;
 * a campaign keeps its own name and room.
 */
export function buildCreatePayload(form: PlanFormState, projectName: string | null): CreateRoadmapItem {
  const startDate = dayNumber(form.startDate) === null ? null : form.startDate;
  const targetDate = dayNumber(form.targetDate) === null ? null : form.targetDate;
  const summary = optional(form.summary)?.slice(0, SUMMARY_MAX) ?? null;
  const dependsOn = form.dependsOnItemId ? { dependsOnItemId: form.dependsOnItemId } : {};
  if (form.kind === "release") {
    const label = form.label.trim().slice(0, LABEL_MAX);
    const title = [projectName?.trim(), label].filter(Boolean).join(" ").slice(0, TITLE_MAX);
    return {
      kind: "release",
      title,
      label,
      projectId: form.projectId || null,
      startDate,
      targetDate,
      summary,
      metadata: { platform: form.platform },
      ...dependsOn,
    };
  }
  return {
    kind: "campaign",
    title: form.name.trim().slice(0, TITLE_MAX),
    projectId: form.projectId || null,
    departmentId: form.departmentId || null,
    startDate,
    targetDate,
    summary,
    ...dependsOn,
  };
}
