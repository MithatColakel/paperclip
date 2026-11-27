/**
 * Fork (release-work) hook for upstream task-update toasts: the server's
 * release-work refusals are stored in Turkish, so the toast shows them in the
 * viewer's language from their stable code instead.
 */
import { FORK_NAMESPACE, i18n } from "../../../i18n";
import { releaseWorkRefusalText } from "./release-tag-format";

/** The toast body for a release-work refusal, or null to keep the upstream message. */
export function releaseWorkToastText(error: unknown): string | null {
  const t = i18n.getFixedT(null, FORK_NAMESPACE);
  return releaseWorkRefusalText(error, (key, options) => String(t(key, options)));
}
