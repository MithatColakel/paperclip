import { useContext } from "react";
import { QueryClient, QueryClientContext, useQuery } from "@tanstack/react-query";
import { departmentsApi } from "../api/departments";
import { queryKeys } from "./queryKeys";

/**
 * Fork (UI tour B6, "Karar merkezi tek yer"): when a company has rooms, a
 * pending decision asked of a person is answered only in the Karar merkezi.
 * Other pages still show it, with "Karar merkezinde aç" instead of answer
 * buttons. Set this to `false` to bring Paperclip's answer buttons back
 * everywhere; every upstream hook that reads it is listed in doc/departments.md.
 */
export const DECISIONS_ONLY_IN_CENTER: boolean = true;

/** The rule: the switch is on and the company has rooms. */
export function decisionsOnlyInCenter(switchOn: boolean, companyHasRooms: boolean): boolean {
  return switchOn && companyHasRooms;
}

/**
 * Upstream components also render without a QueryClientProvider (their tests,
 * sandboxes). There the fork hooks read this client, whose queries are never
 * enabled, so the rule stays off and nothing is fetched.
 */
const INERT_QUERY_CLIENT = new QueryClient();

/** The page's query client, or the inert one (`live: false`) outside a provider. */
export function useForkQueryClient(): { client: QueryClient; live: boolean } {
  const contextClient = useContext(QueryClientContext);
  return { client: contextClient ?? INERT_QUERY_CLIENT, live: contextClient !== undefined };
}

/**
 * True only when the switch is on and the company has rooms. It reads the same
 * cached room list as the sidebar, and stays false while that list loads, when
 * it fails, and outside a QueryClientProvider.
 */
export function useDecisionsOnlyInCenter(companyId: string | null | undefined): boolean {
  const { client, live } = useForkQueryClient();
  const active = DECISIONS_ONLY_IN_CENTER && live && Boolean(companyId);
  const rooms = useQuery(
    {
      queryKey: queryKeys.departments.list(companyId ?? ""),
      queryFn: () => departmentsApi.list(companyId ?? ""),
      enabled: active,
      staleTime: 60_000,
    },
    client,
  );
  return decisionsOnlyInCenter(DECISIONS_ONLY_IN_CENTER, active && rooms.data?.enabled === true);
}
