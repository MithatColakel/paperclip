import { useEffect, useId, useState } from "react";
import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { NativeSelect } from "@/components/ui/select";
import { useForkTranslation } from "../../../i18n";
import { mediaKindOf } from "../creative/creative-model";

/** A revision the comparison can show: its key, its label (already translated) and its picture. */
export interface CompareOption {
  key: string;
  label: string;
  attachment: { url: string; contentType: string | null } | null;
}

interface RevisionCompareProps {
  /** Newest first. */
  options: CompareOption[];
  defaultLeft: string | null;
  defaultRight: string | null;
}

type CompareMode = "side" | "selected";

function Pane({ option }: { option: CompareOption | undefined }) {
  const { t } = useForkTranslation();
  if (!option?.attachment) {
    return (
      <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-xl bg-muted p-6 text-center text-sm text-muted-foreground">
        <ImageIcon className="size-6" aria-hidden="true" />
        <p>{t("designs.compare.noPicture")}</p>
      </div>
    );
  }
  const kind = mediaKindOf(option.attachment.contentType);
  return kind === "video" ? (
    <video
      key={option.attachment.url}
      src={option.attachment.url}
      controls
      preload="metadata"
      className="mx-auto block max-h-(--sz-70vh) w-full rounded-xl bg-muted"
    />
  ) : (
    <img
      src={option.attachment.url}
      alt={t("designs.compare.imageAlt", { label: option.label })}
      className="mx-auto block max-h-(--sz-70vh) max-w-full rounded-xl bg-muted"
    />
  );
}

/**
 * Two revisions next to each other (stacked on a phone): two pickers, the
 * live picture against the newest revision by default, and a switch to show
 * only the one picked on the right.
 */
export function RevisionCompare({ options, defaultLeft, defaultRight }: RevisionCompareProps) {
  const { t } = useForkTranslation();
  const leftId = useId();
  const rightId = useId();
  const [left, setLeft] = useState<string | null>(defaultLeft);
  const [right, setRight] = useState<string | null>(defaultRight);
  const [mode, setMode] = useState<CompareMode>("side");

  // A revision that is gone (or a new screen) falls back to the defaults.
  useEffect(() => {
    if (!left || !options.some((option) => option.key === left)) setLeft(defaultLeft);
    if (!right || !options.some((option) => option.key === right)) setRight(defaultRight);
  }, [options, defaultLeft, defaultRight, left, right]);

  if (options.length < 2) {
    return <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">{t("designs.compare.tooFew")}</p>;
  }

  const leftOption = options.find((option) => option.key === left);
  const rightOption = options.find((option) => option.key === right);
  const picker = (id: string, label: string, value: string | null, onChange: (key: string) => void) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <NativeSelect
        id={id}
        value={value ?? ""}
        className="min-h-11 w-full min-w-0 md:min-h-9"
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
  const modeButton = (value: CompareMode, label: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      onClick={() => setMode(value)}
      className={cn(
        "min-h-11 rounded-lg border px-3 text-sm font-medium transition-colors md:min-h-9",
        mode === value ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-accent",
      )}
    >
      {label}
    </button>
  );

  return (
    <section className="flex flex-col gap-3" aria-label={t("designs.compare.label")}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {picker(leftId, t("designs.compare.left"), left, setLeft)}
        {picker(rightId, t("designs.compare.right"), right, setRight)}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("designs.compare.mode")}>
        {modeButton("side", t("designs.compare.sideBySide"))}
        {modeButton("selected", t("designs.compare.onlySelected"))}
      </div>
      <div className={cn("grid grid-cols-1 gap-4", mode === "side" ? "md:grid-cols-2" : "")}>
        {mode === "side" ? (
          <figure className="flex min-w-0 flex-col gap-2">
            <figcaption className="text-sm font-semibold text-foreground">{leftOption?.label ?? "—"}</figcaption>
            <Pane option={leftOption} />
          </figure>
        ) : null}
        <figure className="flex min-w-0 flex-col gap-2">
          <figcaption className="text-sm font-semibold text-foreground">{rightOption?.label ?? "—"}</figcaption>
          <Pane option={rightOption} />
        </figure>
      </div>
    </section>
  );
}
