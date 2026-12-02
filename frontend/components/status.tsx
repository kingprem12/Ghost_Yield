import { CircleCheck, Info, OctagonX, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export type StatusLevel = "pass" | "warn" | "fail" | "info";

const ICONS = { pass: CircleCheck, warn: TriangleAlert, fail: OctagonX, info: Info } as const;
const COLORS = { pass: "text-good", warn: "text-warning", fail: "text-critical", info: "text-graphite" } as const;
const WORDS = { pass: "Passed", warn: "Warning", fail: "Failed", info: "Note" } as const;

/**
 * A status icon whose meaning is also spelled out for screen readers; never color alone.
 * Pass `decorative` when the text next to it already names the state ("Active").
 */
export function StatusIcon({ level, className, decorative = false }: { level: StatusLevel; className?: string; decorative?: boolean }) {
  const Icon = ICONS[level];
  return (
    <>
      <Icon aria-hidden className={cn("size-4 shrink-0", COLORS[level], className)} />
      {decorative ? null : <span className="sr-only">{WORDS[level]}:</span>}
    </>
  );
}

export function StatusLine({
  level,
  label,
  detail,
  className,
}: {
  level: StatusLevel;
  label: React.ReactNode;
  detail?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex gap-2.5", className)}>
      <StatusIcon level={level} className="mt-0.5" />
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{label}</p>
        {detail ? <p className="mt-0.5 text-meta break-words text-graphite">{detail}</p> : null}
      </div>
    </div>
  );
}
