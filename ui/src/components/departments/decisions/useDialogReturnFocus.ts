import { useCallback, useRef } from "react";

/**
 * Gives the keyboard focus back to what opened a dialog or sheet when it
 * closes (fork, UI tour B3). Radix only returns the focus to its own trigger
 * element, so a dialog opened by a plain button or a shortcut ("?") left the
 * focus on the page body.
 *
 * `remember(element)` names the opener (call it from the opening button's
 * click: Safari does not focus a clicked button). Otherwise the element that
 * had the focus when the dialog opened is used, for example the decision card
 * "?" was pressed on. Spread `contentProps` on `DialogContent` or `SheetContent`.
 */
export function useDialogReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);

  const remember = useCallback((element: EventTarget | null) => {
    opener.current =
      typeof HTMLElement !== "undefined" && element instanceof HTMLElement && element !== element.ownerDocument.body
        ? element
        : null;
  }, []);

  const onOpenAutoFocus = useCallback(() => {
    if (!opener.current && typeof document !== "undefined") remember(document.activeElement);
  }, [remember]);

  const onCloseAutoFocus = useCallback((event: Event) => {
    const element = opener.current;
    opener.current = null;
    // Gone (the card was answered and left the list) or never known: Radix decides.
    if (!element || !element.isConnected) return;
    event.preventDefault();
    element.focus({ preventScroll: true });
  }, []);

  return { remember, contentProps: { onOpenAutoFocus, onCloseAutoFocus } };
}
