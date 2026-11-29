import { useEffect, useState } from "react";
import { FINANCE_PHONE_MEDIA_QUERY } from "./overview-model";

function phoneMediaQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(FINANCE_PHONE_MEDIA_QUERY);
}

/**
 * Fork (finance): true below 768 px, where Genel bakış becomes the phone summary (doc §11.1, draft TelefonFinans).
 * Follows the window as it is resized; a browser without `matchMedia` gets the desktop page.
 */
export function useFinancePhoneWidth(): boolean {
  const [phone, setPhone] = useState(() => phoneMediaQuery()?.matches ?? false);
  useEffect(() => {
    const query = phoneMediaQuery();
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => setPhone(event.matches);
    setPhone(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return phone;
}
