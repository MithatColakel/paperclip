import { useMemo } from "react";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { noteSegments, type LinkableIdentifiers } from "./release-notes-model";

/** A note's text with the plan's task identifiers as links. */
export function NoteText({
  body,
  identifiers,
  lang,
  dir,
  className,
}: {
  body: string;
  identifiers: LinkableIdentifiers;
  lang?: string;
  dir?: "rtl" | "ltr";
  className?: string;
}) {
  const segments = useMemo(() => noteSegments(body, identifiers), [body, identifiers]);
  return (
    <div lang={lang} dir={dir} className={cn("whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground", className)}>
      {segments.map((segment, index) =>
        segment.identifier ? (
          <Link
            key={`${index}-${segment.identifier}`}
            to={`/issues/${segment.identifier}`}
            className="font-medium underline underline-offset-4"
          >
            {segment.text}
          </Link>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </div>
  );
}
