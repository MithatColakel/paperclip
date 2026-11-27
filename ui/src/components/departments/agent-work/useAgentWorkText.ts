import { useCallback } from "react";
import { useForkTranslation } from "../../../i18n";
import type { Translate } from "../../../pages/departments/agent-work/time";

/** Fork copy for the agent work page as a plain `(key, options) => string`, plus the UI language. */
export function useAgentWorkText(): { t: Translate; language: string } {
  const { t, i18n } = useForkTranslation();
  const translate = useCallback<Translate>((key, options) => String(t(key, options ?? {})), [t]);
  return { t: translate, language: i18n.language ?? "en" };
}
