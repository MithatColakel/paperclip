import { useCallback } from "react";
import { useActiveCompanyPrefix } from "@/lib/router";

const PLAN_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Releases and campaigns have UUID ids; any other text in the address cannot be a plan. */
export function isPlanId(value: string | null | undefined): boolean {
  return Boolean(value && PLAN_ID_RE.test(value));
}

/** `/roadmap` or `/roadmap/<id>`, under the company prefix when there is one. */
export function roadmapPath(prefix: string | null | undefined, itemId?: string): string {
  const path = itemId ? `/roadmap/${encodeURIComponent(itemId)}` : "/roadmap";
  return prefix ? `/${prefix}${path}` : path;
}

/** A product's version history: `/roadmap/versions/<projectId>`, under the company prefix when there is one. */
export function versionHistoryPath(projectId: string, prefix?: string | null): string {
  const path = `/roadmap/versions/${encodeURIComponent(projectId)}`;
  return prefix ? `/${prefix}${path}` : path;
}

/** Company-prefixed version history links (like `useRoadmapHref`). */
export function useVersionHistoryHref() {
  const prefix = useActiveCompanyPrefix();
  return useCallback((projectId: string) => versionHistoryPath(projectId, prefix), [prefix]);
}

/**
 * Company-prefixed roadmap links. "roadmap" is a fork route root the shared
 * prefix helper does not list, so the prefix is added here (like `useCaseHref`)
 * instead of every link going through the unprefixed redirect.
 */
export function useRoadmapHref() {
  const prefix = useActiveCompanyPrefix();
  return useCallback((itemId?: string) => roadmapPath(prefix, itemId), [prefix]);
}
