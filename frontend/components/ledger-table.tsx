"use client";

import { useMemo, useState } from "react";
import { isAddressEqual } from "viem";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { Hex } from "@/components/hex";
import { formatTokenAuto, TOKEN_SYMBOL } from "@/lib/amounts";
import { formatFullTimestamp, formatTimestamp } from "@/lib/format";
import { KIND_LABEL, USER_KINDS, type LedgerEntry } from "@/lib/ledger";
import { formatAprBps } from "@/lib/vault-math";
import type { ConnectedAccount } from "@/hooks/use-app";
import { useNow } from "@/hooks/use-now";

const PAGE = 15;

function amountText(entry: LedgerEntry): string {
  if (entry.kind === "apr" && entry.aprFrom !== null && entry.aprTo !== null) {
    return `${formatAprBps(entry.aprFrom)} to ${formatAprBps(entry.aprTo)}`;
  }
  if (entry.amount === null) return "";
  const amount = `${formatTokenAuto(entry.amount)} ${TOKEN_SYMBOL}`;
  if (entry.kind === "emergency-exit" && entry.forfeited) return `${amount}, forfeited ${formatTokenAuto(entry.forfeited)}`;
  return amount;
}

type Props = {
  account: ConnectedAccount | null;
  entries: LedgerEntry[] | undefined;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
};

export function LedgerTable({ account, entries, loading, error, onRetry }: Props) {
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [limit, setLimit] = useState(PAGE);
  const now = useNow(30_000);
  const effectiveScope = account ? scope : "all";

  const rows = useMemo(() => {
    if (!entries) return [];
    const filtered =
      effectiveScope === "mine" && account
        ? entries.filter((e) => USER_KINDS.has(e.kind) && e.account !== null && isAddressEqual(e.account, account.evmAddress))
        : entries;
    return [...filtered].reverse();
  }, [entries, effectiveScope, account]);

  return (
    <section aria-labelledby="ledger-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="ledger-title" className="font-wide text-title font-semibold text-ink">
            Ledger
          </h2>
          <p className="mt-1 text-meta text-graphite">Every event the vault contract has emitted, read from the chain. Newest first.</p>
        </div>
        {account ? (
          <Segmented
            value={scope}
            onChange={(value) => {
              setScope(value);
              setLimit(PAGE);
            }}
            options={[
              { value: "mine", label: "Your activity" },
              { value: "all", label: "Whole vault" },
            ]}
            label="Show"
          />
        ) : null}
      </div>

      {error && !entries ? (
        <div className="mt-6 rounded-md border border-critical/40 p-4" role="alert">
          <p className="text-sm font-medium text-ink">Couldn’t read the vault’s events</p>
          <p className="mt-1 text-meta text-graphite">{error.message}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : loading && !entries ? (
        <div className="mt-6 space-y-2" aria-busy="true" aria-label="Loading ledger">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full bg-wash" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="mt-6 max-w-[60ch] text-[15px] text-graphite">
          {effectiveScope === "mine"
            ? "You haven’t used the vault yet. Your deposits, withdrawals and compounds will appear here, read straight from the contract’s events."
            : "The vault hasn’t emitted any events yet."}
        </p>
      ) : (
        <>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <caption className="sr-only">{effectiveScope === "mine" ? "Your vault activity" : "All vault activity"}</caption>
              <thead className="text-left text-meta text-graphite">
                <tr className="border-b border-rule">
                  <th scope="col" className="py-2 pr-4 font-medium">When</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Event</th>
                  <th scope="col" className="hidden py-2 pr-4 font-medium md:table-cell">Account</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Amount</th>
                  <th scope="col" className="hidden py-2 pr-4 text-right font-medium sm:table-cell">Block</th>
                  <th scope="col" className="hidden py-2 font-medium lg:table-cell">Transaction</th>
                </tr>
              </thead>
              <tbody className="font-narrow">
                {rows.slice(0, limit).map((entry) => {
                  const isYou = account && entry.account && isAddressEqual(entry.account, account.evmAddress);
                  return (
                    <tr key={entry.id} className="border-b border-rule align-top">
                      <td className="py-2.5 pr-4 whitespace-nowrap text-graphite">
                        <time dateTime={new Date(entry.time).toISOString()} title={formatFullTimestamp(entry.time)}>
                          {formatTimestamp(entry.time, now)}
                        </time>
                      </td>
                      <td className="py-2.5 pr-4 text-ink">{KIND_LABEL[entry.kind]}</td>
                      <td className="hidden py-2.5 pr-4 md:table-cell">
                        {entry.account ? (
                          <span className="inline-flex items-center gap-1.5">
                            <Hex value={entry.account} label="Account" />
                            {isYou ? <span className="rounded border border-rule px-1 text-meta text-graphite">You</span> : null}
                          </span>
                        ) : (
                          <span className="text-graphite">None</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-right whitespace-nowrap text-ink">{amountText(entry)}</td>
                      <td className="hidden py-2.5 pr-4 text-right text-graphite sm:table-cell">{entry.blockNumber.toLocaleString("en-US")}</td>
                      <td className="hidden py-2.5 lg:table-cell">
                        <Hex value={entry.txHash} label="EVM transaction hash" head={8} tail={6} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 text-meta text-graphite">
            <span>
              Showing {Math.min(limit, rows.length).toLocaleString("en-US")} of {rows.length.toLocaleString("en-US")} events
            </span>
            {rows.length > limit ? (
              <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
                Show older events
              </Button>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
