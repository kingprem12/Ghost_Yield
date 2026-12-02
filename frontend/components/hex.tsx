"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { shortHex } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Addresses and hashes: monospace so characters can be compared, shortened, copyable. */
export function Hex({ value, label, head = 6, tail = 4, className }: { value: string; label: string; head?: number; tail?: number; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be denied; the full value is still in the tooltip.
    }
  };
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-default font-mono text-[13px] text-ink" tabIndex={0} aria-label={`${label}: ${value}`}>
            {shortHex(value, head, tail)}
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-none font-mono text-[12px]">{value}</TooltipContent>
      </Tooltip>
      <button
        type="button"
        onClick={copy}
        className="inline-flex size-6 items-center justify-center rounded text-graphite hover:bg-wash hover:text-ink"
        aria-label={copied ? `${label} copied` : `Copy ${label}`}
      >
        {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      </button>
    </span>
  );
}
