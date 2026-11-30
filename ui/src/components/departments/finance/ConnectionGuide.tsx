import { useId, useState, type ReactNode } from "react";
import { BookOpen, ChevronDown, ChevronUp } from "lucide-react";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { connectionGuide, guideLineText, guideServiceName, type GuideLine } from "./connection-guides";

function GuideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-semibold text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

/**
 * Fork (finance, owner request 2026-11-30): "Nasıl bağlanır?", a closed disclosure with a service's connection guide
 * (`connection-guides.ts`, doc §7.7): that connecting is optional, how the connection works, what it brings, who creates
 * the key at the provider, the steps there and in Paperclip, and the safety lines. Reading it changes nothing. Shown in
 * "Kaynak ekle", in the marketing room's "Bilgiler" tab and in a connection card's money block; a service without a
 * guide shows nothing.
 */
export function ConnectionGuideDisclosure({ service, className }: { service: string | null | undefined; className?: string }) {
  const { t } = useForkTranslation();
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const guide = connectionGuide(service);
  if (!guide) return null;
  const name = guideServiceName(guide.service);
  const text = (line: GuideLine) => guideLineText(line, t, name);
  const steps = (lines: readonly GuideLine[], part: string, ordered: boolean) => {
    const items = lines.map((line, index) => (
      <li key={`${index}:${line.key}`} className="pl-0.5">
        {text(line)}
      </li>
    ));
    return ordered ? (
      <ol data-connection-guide-steps={part} className="flex list-decimal flex-col gap-1 pl-5">
        {items}
      </ol>
    ) : (
      <ul data-connection-guide-steps={part} className="flex list-disc flex-col gap-1 pl-5">
        {items}
      </ul>
    );
  };
  return (
    <div data-connection-guide={guide.service} className={cn("flex min-w-0 flex-col gap-2", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={() => setOpen((current) => !current)}
        data-connection-guide-toggle=""
        className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-md text-(length:--text-compact) font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        <BookOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {t("financeGuides.toggle")}
        {open ? <ChevronUp aria-hidden="true" className="size-4 shrink-0" /> : <ChevronDown aria-hidden="true" className="size-4 shrink-0" />}
      </button>
      {open ? (
        <div
          id={bodyId}
          role="region"
          aria-label={t("financeGuides.label", { service: name })}
          className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-(length:--text-compact) leading-relaxed text-foreground"
        >
          <p data-connection-guide-optional="" className="font-medium">
            {t("financeGuides.optional")}
          </p>
          <p>{text(guide.how)}</p>
          <GuideSection title={t("financeGuides.sections.brings")}>
            <p>{text(guide.brings)}</p>
          </GuideSection>
          <GuideSection title={t("financeGuides.sections.who")}>
            <p data-connection-guide-who="">{text(guide.who)}</p>
          </GuideSection>
          <GuideSection title={t("financeGuides.sections.provider", { service: name })}>{steps(guide.provider, "provider", true)}</GuideSection>
          <GuideSection title={t("financeGuides.sections.paperclip")}>{steps(guide.paperclip, "paperclip", true)}</GuideSection>
          <GuideSection title={t("financeGuides.sections.safety")}>{steps(guide.safety, "safety", false)}</GuideSection>
        </div>
      ) : null}
    </div>
  );
}
