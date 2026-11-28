import { ArrowRight } from "lucide-react";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { cn } from "../../../../lib/utils";

/**
 * "Karar merkezinde aç / cevapla": a real link styled as a button, 44px tall
 * on a phone (fork, UI tour B6).
 */
export function CenterDecisionLink({
  to,
  label,
  variant = "default",
  className,
}: {
  to: string;
  label: string;
  variant?: "default" | "outline";
  className?: string;
}) {
  return (
    <Button asChild variant={variant} className={cn("h-11 sm:h-9", className)}>
      <Link to={to}>
        {label}
        <ArrowRight aria-hidden="true" className="size-4" />
      </Link>
    </Button>
  );
}
