import type { DecisionCenterItem, MyDecisionCompanyCount, MyDecisionItem } from "@paperclipai/shared";
import { normalizeCompanyPrefix } from "../../../lib/company-routes";
import { answerModeOf, confirmationExtrasOf, rejectNeedsNote } from "./decision-card-model";
import { decisionDetailPath } from "./decision-list-model";

/**
 * Fork (Kararlarım): the page that lists one person's open decisions in every
 * company they belong to. Pure helpers: the order, the groups, the summary and
 * the addresses into each company.
 */

/** The page's address inside any company (the list itself is the same in every company). */
export const MY_DECISIONS_PATH = "/my-decisions";

export const MY_DECISIONS_VIEWS = ["company", "urgency"] as const;
export type MyDecisionsView = (typeof MY_DECISIONS_VIEWS)[number];

/** The page's state in the address bar. */
export interface MyDecisionsQuery {
  /** `company`: company by company (default); `urgency`: one list. */
  view: MyDecisionsView;
  /** One company only; null: every company. */
  company: string | null;
  /** Owners: another person's list (`?for=`); null: the viewer's own. */
  person: string | null;
}

export function parseMyDecisionsQuery(params: URLSearchParams): MyDecisionsQuery {
  return {
    view: params.get("view") === "urgency" ? "urgency" : "company",
    company: params.get("company")?.trim() || null,
    person: params.get("for")?.trim() || null,
  };
}

export function writeMyDecisionsQuery(current: URLSearchParams, patch: Partial<MyDecisionsQuery>): URLSearchParams {
  const next = new URLSearchParams(current);
  const set = (key: string, value: string | null | undefined) => {
    if (value) next.set(key, value);
    else next.delete(key);
  };
  if (patch.view !== undefined) set("view", patch.view === "company" ? null : patch.view);
  if (patch.company !== undefined) set("company", patch.company);
  if (patch.person !== undefined) set("for", patch.person);
  return next;
}

/** How pressing a decision is: 0 its time is up, 1 its time runs out later today, 2 anything else. */
export type UrgencyRank = 0 | 1 | 2;

export function urgencyRank(item: Pick<DecisionCenterItem, "deadlineAt">, now: Date): UrgencyRank {
  if (!item.deadlineAt) return 2;
  const deadline = new Date(item.deadlineAt);
  if (Number.isNaN(deadline.getTime())) return 2;
  if (deadline.getTime() < now.getTime()) return 0;
  return deadline.toDateString() === now.toDateString() ? 1 : 2;
}

function createdMs(item: Pick<DecisionCenterItem, "createdAt">): number {
  const ms = Date.parse(item.createdAt);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
}

/** The one-list order: time up first, then due later today, then the longest waiting. */
export function compareByUrgency(
  a: Pick<DecisionCenterItem, "deadlineAt" | "createdAt" | "subjectId">,
  b: Pick<DecisionCenterItem, "deadlineAt" | "createdAt" | "subjectId">,
  now: Date,
): number {
  return urgencyRank(a, now) - urgencyRank(b, now) || createdMs(a) - createdMs(b) || a.subjectId.localeCompare(b.subjectId);
}

export function sortByUrgency<T extends Pick<DecisionCenterItem, "deadlineAt" | "createdAt" | "subjectId">>(
  items: readonly T[],
  now: Date,
): T[] {
  return [...items].sort((a, b) => compareByUrgency(a, b, now));
}

export function itemsOfCompany<T extends Pick<MyDecisionItem, "companyId">>(items: readonly T[], companyId: string | null): T[] {
  return companyId ? items.filter((item) => item.companyId === companyId) : [...items];
}

export interface MyDecisionCompanyGroup {
  companyId: string;
  /** In the one-list order. */
  items: MyDecisionItem[];
  /** When the longest waiting decision was asked. */
  oldestCreatedAt: string | null;
}

/**
 * Company by company: the company with the most pressing decision first (its
 * time up, then due today, then the longest wait); inside a company, the
 * one-list order.
 */
export function groupByCompany(items: readonly MyDecisionItem[], now: Date): MyDecisionCompanyGroup[] {
  const byCompany = new Map<string, MyDecisionItem[]>();
  for (const item of items) {
    const list = byCompany.get(item.companyId) ?? [];
    list.push(item);
    byCompany.set(item.companyId, list);
  }
  const groups = [...byCompany.entries()].map(([companyId, list]) => {
    const sorted = sortByUrgency(list, now);
    const oldest = sorted.reduce<MyDecisionItem | null>((best, item) => (!best || createdMs(item) < createdMs(best) ? item : best), null);
    return { companyId, items: sorted, oldestCreatedAt: oldest?.createdAt ?? null };
  });
  return groups.sort(
    (a, b) =>
      compareByUrgency(a.items[0]!, b.items[0]!, now)
      || a.companyId.localeCompare(b.companyId),
  );
}

export interface MyDecisionsSummary {
  waiting: number;
  /** Companies with at least one decision in the list. */
  companiesWithWork: number;
  /** Time up or running out today. */
  dueOrOverdue: number;
  overdue: number;
  /** The longest waiting decision. */
  oldest: MyDecisionItem | null;
  /** Open tasks that wait for these decisions (a task waiting for two decisions counts twice). */
  waitingTasks: number;
}

export function summarize(items: readonly MyDecisionItem[], now: Date): MyDecisionsSummary {
  let dueOrOverdue = 0;
  let overdue = 0;
  let waitingTasks = 0;
  let oldest: MyDecisionItem | null = null;
  const companies = new Set<string>();
  for (const item of items) {
    companies.add(item.companyId);
    const rank = urgencyRank(item, now);
    if (rank === 0) overdue += 1;
    if (rank < 2) dueOrOverdue += 1;
    waitingTasks += item.waitingTaskCount ?? 0;
    if (!oldest || createdMs(item) < createdMs(oldest)) oldest = item;
  }
  return { waiting: items.length, companiesWithWork: companies.size, dueOrOverdue, overdue, oldest, waitingTasks };
}

/**
 * Answered here with one press: a plain yes or no that needs no note and has
 * nothing to look at beyond its short card. Every other decision (steps, items
 * to tick, a reason, pictures or videos, details or a document the agent added,
 * an approval page) opens its full card in its own company's Karar merkezi, so
 * nothing is approved unseen. `question` is the card's question as shown
 * (`decisionQuestion`), which the agent's own text is compared with.
 */
export function isQuickDecision(item: DecisionCenterItem, question: string): boolean {
  if (answerModeOf(item) !== "buttons" || rejectNeedsNote(item)) return false;
  if ((item.media?.length ?? 0) > 0) return false;
  return confirmationExtrasOf(item, question) === null;
}

export type WaitUnit = "minute" | "hour" | "day";

/** How long a decision has waited, in its largest whole unit (at least one minute). */
export function waitedFor(createdAt: string, now: Date): { unit: WaitUnit; count: number } {
  const asked = Date.parse(createdAt);
  const minutes = Number.isNaN(asked) ? 0 : Math.floor(Math.max(0, now.getTime() - asked) / 60_000);
  if (minutes < 60) return { unit: "minute", count: Math.max(1, minutes) };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: "hour", count: hours };
  return { unit: "day", count: Math.floor(hours / 24) };
}

/** A company's own address: the prefix in front opens that company (the layout follows it). */
function companyPath(prefix: string, path: string): string {
  return `/${normalizeCompanyPrefix(prefix)}${path}`;
}

export function companyDecisionCenterPath(prefix: string): string {
  return companyPath(prefix, "/decision-center");
}

/** The full card of a decision in its own company's Karar merkezi. */
export function companyDecisionDetailPath(prefix: string, item: Pick<DecisionCenterItem, "subjectKind" | "subjectId">): string {
  return companyPath(prefix, decisionDetailPath(item));
}

export function companyTaskPath(prefix: string, item: Pick<DecisionCenterItem, "issue">): string | null {
  if (!item.issue) return null;
  return companyPath(prefix, `/issues/${encodeURIComponent(item.issue.identifier ?? item.issue.id)}`);
}

/** The counts of the companies, keyed by company id. */
export function countsByCompany(companies: readonly MyDecisionCompanyCount[] | undefined): Record<string, MyDecisionCompanyCount> {
  return Object.fromEntries((companies ?? []).map((entry) => [entry.companyId, entry]));
}
