import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { useForkTranslation } from "../../../i18n";
import { roadmapLocale } from "./roadmap-format";
import { addableStoreLocales, checkNewStoreLocale, storeLocaleName } from "./release-notes-model";

interface AddStoreLocaleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Languages that already have a store text. */
  existing: readonly string[];
  onAdd: (locale: string) => void;
}

const CUSTOM = "__custom__";

/** Picks a store language: a common App Store language or any typed code. "Vazgeç" left, "Ekle" right. */
export function AddStoreLocaleDialog({ open, onOpenChange, existing, onAdd }: AddStoreLocaleDialogProps) {
  const { t, i18n } = useForkTranslation();
  const ids = useId();
  const viewerLocale = roadmapLocale(i18n.language);
  const options = useMemo(() => addableStoreLocales(existing), [existing]);
  const [choice, setChoice] = useState<string>(options[0] ?? CUSTOM);
  const [custom, setCustom] = useState("");
  const [showError, setShowError] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChoice(options[0] ?? CUSTOM);
    setCustom("");
    setShowError(false);
  }, [open, options]);

  const value = choice === CUSTOM ? custom : choice;
  const check = checkNewStoreLocale(value, existing);
  const error = !check.ok ? (check.reason === "exists" ? t("roadmap.releaseNotes.addLanguage.exists") : t("roadmap.releaseNotes.addLanguage.invalid")) : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!check.ok) {
      setShowError(true);
      return;
    }
    onAdd(check.locale);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <DialogTitle>{t("roadmap.releaseNotes.addLanguage.title")}</DialogTitle>
            <DialogDescription>{t("roadmap.releaseNotes.addLanguage.text")}</DialogDescription>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-choice`}>{t("roadmap.releaseNotes.addLanguage.choose")}</Label>
            <NativeSelect id={`${ids}-choice`} value={choice} onChange={(event) => setChoice(event.target.value)}>
              {options.length > 0 ? (
                <optgroup label={t("roadmap.releaseNotes.addLanguage.common")}>
                  {options.map((locale) => (
                    <option key={locale} value={locale}>
                      {storeLocaleName(locale, viewerLocale)}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              <option value={CUSTOM}>{t("roadmap.releaseNotes.addLanguage.custom")}</option>
            </NativeSelect>
          </div>
          {choice === CUSTOM ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-custom`}>{t("roadmap.releaseNotes.addLanguage.custom")}</Label>
              <Input
                id={`${ids}-custom`}
                value={custom}
                autoComplete="off"
                spellCheck={false}
                placeholder={t("roadmap.releaseNotes.addLanguage.customPlaceholder")}
                aria-invalid={showError && error ? true : undefined}
                aria-describedby={showError && error ? `${ids}-error` : undefined}
                onChange={(event) => setCustom(event.target.value)}
              />
            </div>
          ) : null}
          {showError && error ? (
            <p id={`${ids}-error`} role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" className="h-11 sm:h-10">
              {t("roadmap.releaseNotes.addLanguage.add")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
