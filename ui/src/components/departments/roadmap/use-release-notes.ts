import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../../api/client";
import { releaseKeys, releasesApi } from "../../../api/releases";
import { useForkTranslation } from "../../../i18n";
import { releaseErrorCode } from "./release-notes-model";

/** The notes of a release (shared by this tab and the checklist's store-page step). */
export function useReleaseNotes(itemId: string, enabled: boolean) {
  return useQuery({
    queryKey: releaseKeys.notes(itemId),
    queryFn: () => releasesApi.notes(itemId),
    enabled,
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 2,
  });
}

/** An error's text in the viewer's language: server codes are translated, other errors show their message. */
export function useReleaseErrorMessage() {
  const { t } = useForkTranslation();
  return (error: unknown) => {
    const known = releaseErrorCode(error);
    if (known) return t(`roadmap.releaseNotes.errors.${known.code}`, known.params);
    return error instanceof Error ? error.message : String(error ?? "");
  };
}

/** The toast text of a failed note change. */
export function useReleaseErrorText() {
  const { t } = useForkTranslation();
  const message = useReleaseErrorMessage();
  return (error: unknown) =>
    releaseErrorCode(error) ? message(error) : t("roadmap.releaseNotes.errors.generic", { message: message(error) });
}
