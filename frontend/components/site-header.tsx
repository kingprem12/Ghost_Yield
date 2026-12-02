"use client";

import { useInterwovenKit } from "@initia/interwovenkit-react";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusIcon } from "@/components/status";
import { BrandMark } from "@/components/brand-mark";
import { formatAmount } from "@/lib/amounts";
import { formatRelative, shortHex } from "@/lib/format";
import { useApp, type ConnectedAccount } from "@/hooks/use-app";
import { useNow } from "@/hooks/use-now";
import type { VaultSnapshot } from "@/hooks/use-vault-snapshot";

type Props = {
  account: ConnectedAccount | null;
  snapshot: VaultSnapshot | undefined;
  snapshotError: boolean;
};

export function SiteHeader({ account, snapshot, snapshotError }: Props) {
  const { openConnect, openWallet, username } = useInterwovenKit();
  const { config } = useApp();
  const now = useNow(1000);

  const ageMs = snapshot ? now - snapshot.receivedAt : null;
  const health = snapshotError ? "offline" : !snapshot ? "connecting" : ageMs !== null && ageMs > 15_000 ? "stale" : "live";

  return (
    <header className="border-b border-rule bg-fog/90 backdrop-blur supports-[backdrop-filter]:bg-fog/75 sticky top-0 z-30">
      <div className="mx-auto flex h-16 max-w-[1180px] items-center gap-4 px-5 sm:px-8">
        <a href="#top" className="flex items-center gap-2 text-ink" aria-label="Ghost Yield, back to top">
          <BrandMark className="size-6" />
          <span className="font-expanded text-[17px] font-bold tracking-tight">Ghost Yield</span>
        </a>

        <div className="ml-2 hidden items-center gap-3 text-meta text-graphite md:flex" aria-live="polite">
          <span className="rounded border border-rule px-1.5 py-0.5 text-ink">{config.chainId}</span>
          {health === "live" && snapshot ? (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-1.5 rounded-full bg-good" />
              Block {snapshot.blockNumber.toLocaleString("en-US")}
              <span className="sr-only">, synced {formatRelative(snapshot.receivedAt, now)}</span>
            </span>
          ) : health === "stale" && snapshot ? (
            <span className="flex items-center gap-1.5">
              <StatusIcon level="warn" className="size-3.5" />
              No new data since {formatRelative(snapshot.receivedAt, now)}
            </span>
          ) : health === "offline" ? (
            <span className="flex items-center gap-1.5 text-critical">
              <StatusIcon level="fail" className="size-3.5" />
              Rollup unreachable
            </span>
          ) : (
            <span>Connecting to the rollup…</span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-3">
          {account ? (
            <>
              {snapshot?.account ? (
                <span className="hidden text-meta text-graphite tabular-nums sm:inline">
                  {formatAmount(snapshot.account.gasBalance, { decimals: config.nativeDecimals, maxFraction: 2 })} {config.nativeDenom}
                </span>
              ) : null}
              <Button variant="outline" size="sm" onClick={openWallet} aria-label="Open wallet">
                <Wallet aria-hidden />
                <span className="max-w-[9rem] truncate">{username ?? shortHex(account.initiaAddress, 8, 4)}</span>
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={openConnect}>
              Connect wallet
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
