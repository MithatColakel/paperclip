import { useQuery } from "@tanstack/react-query";
import { requestKeys, requestsApi } from "../api/requests";

/**
 * Fork (Talepler, 2026-12-04): how many open requests wait for the signed-in
 * person in the selected company. Drives the "Talepler" menu count; read once
 * a minute (the only notification of the first version, owner decision).
 */
export function useRequestCounts(companyId: string | null) {
  const counts = useQuery({
    queryKey: requestKeys.counts(companyId ?? ""),
    queryFn: () => requestsApi.counts(companyId!),
    enabled: Boolean(companyId),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  return { waitingOnMe: counts.data?.waitingOnMe ?? 0, open: counts.data?.open ?? 0 };
}
