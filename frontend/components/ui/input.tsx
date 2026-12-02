import * as React from "react";

import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-11 w-full min-w-0 rounded-md border border-rule-strong bg-sheet px-3 text-base text-ink tabular-nums outline-none placeholder:text-graphite/70",
        "focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink",
        "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-critical",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
