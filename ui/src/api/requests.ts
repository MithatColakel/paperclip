import type {
  CreateRequest,
  RequestBoardResponse,
  RequestBoardSettings,
  RequestCardSummary,
  RequestCountsResponse,
  RequestDetail,
  UpdateRequest,
  UpdateRequestBoard,
} from "@paperclipai/shared";
import { api } from "./client";

/**
 * Fork (Talepler, 2026-12-04): the request board. Server routes live in
 * `server/src/routes/requests.ts`; plan: doc/plans/2026-12-04-talepler.md.
 */
export const requestsApi = {
  settings: (companyId: string) =>
    api.get<RequestBoardSettings>(`/companies/${encodeURIComponent(companyId)}/request-board`),
  updateSettings: (companyId: string, input: UpdateRequestBoard) =>
    api.put<RequestBoardSettings>(`/companies/${encodeURIComponent(companyId)}/request-board`, input),
  board: (companyId: string, options: { includeCancelled?: boolean } = {}) =>
    api.get<RequestBoardResponse>(
      `/companies/${encodeURIComponent(companyId)}/requests${options.includeCancelled ? "?include=cancelled" : ""}`,
    ),
  archive: (companyId: string) =>
    api.get<{ items: RequestCardSummary[] }>(`/companies/${encodeURIComponent(companyId)}/requests/archive`),
  counts: (companyId: string) =>
    api.get<RequestCountsResponse>(`/companies/${encodeURIComponent(companyId)}/requests/counts`),
  create: (companyId: string, input: CreateRequest) =>
    api.post<RequestDetail>(`/companies/${encodeURIComponent(companyId)}/requests`, input),
  detail: (requestId: string) => api.get<RequestDetail>(`/requests/${encodeURIComponent(requestId)}`),
  update: (requestId: string, input: UpdateRequest) =>
    api.patch<RequestDetail>(`/requests/${encodeURIComponent(requestId)}`, input),
  accept: (requestId: string) => api.post<RequestDetail>(`/requests/${encodeURIComponent(requestId)}/accept`, {}),
  reopen: (requestId: string, note: string) =>
    api.post<RequestDetail>(`/requests/${encodeURIComponent(requestId)}/reopen`, { note }),
  cancel: (requestId: string, note?: string | null) =>
    api.post<{ request: RequestDetail; openTaskCount: number }>(
      `/requests/${encodeURIComponent(requestId)}/cancel`,
      note ? { note } : {},
    ),
};

/** Every key starts with "requests" and the company, so one invalidation refreshes the board, its counts and cards. */
export const requestKeys = {
  all: ["requests"] as const,
  company: (companyId: string) => ["requests", companyId] as const,
  settings: (companyId: string) => ["requests", companyId, "settings"] as const,
  board: (companyId: string, includeCancelled: boolean) => ["requests", companyId, "board", includeCancelled] as const,
  archive: (companyId: string) => ["requests", companyId, "archive"] as const,
  counts: (companyId: string) => ["requests", companyId, "counts"] as const,
  detail: (requestId: string) => ["requests", "detail", requestId] as const,
};
