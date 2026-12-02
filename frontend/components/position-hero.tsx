"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { formatAmount, formatTokenAuto, TOKEN_SYMBOL } from "@/lib/amounts";
import { formatDuration, formatRelative } from "@/lib/format";
import { formatAprBps, projectPending, rewardsOver, runwayOrNull } from "@/lib/vault-math";
import type { ConnectedAccount } from "@/hooks/use-app";
import { useNow, usePrefersReducedMotion } from "@/hooks/use-now";
import type { VaultSnapshot } from "@/hooks/use-vault-snapshot";

type Props = {
  account: ConnectedAccount | null;
  snapshot: VaultSnapshot | undefined;
  /** Net deposits from the ledger, if it has loaded. */
  netDeposited: bigint | null;
};

function Figure({ label, value, unit, swatch }: { label: string; value: string; unit?: string; swatch?: string }) {
  return (
    <div className="min-w-0 py-3 sm:border-l sm:border-rule sm:pl-5 first:sm:border-l-0 first:sm:pl-0">
      <dt className="flex items-center gap-1.5 text-meta text-graphite">
        {swatch ? <span aria-hidden className="inline-block h-0.5 w-3 rounded-full" style={{ background: swatch }} /> : null}
        {label}
      </dt>
      <dd className="mt-1 truncate font-wide text-[17px] font-semibold text-ink tabular-nums">
        {value}
        {unit ? <span className="ml-1 text-meta font-normal text-graphite">{unit}</span> : null}
      </dd>
    </div>
  );
}

export function PositionHero({ account, snapshot, netDeposited }: Props) {
  const reducedMotion = usePrefersReducedMotion();
  const now = useNow(reducedMotion ? 30_000 : 1000);

  if (!snapshot) {
    return (
      <div aria-busy="true" aria-label="Loading your position">
        <Skeleton className="h-5 w-40 bg-wash" />
        <Skeleton className="mt-5 h-14 w-full max-w-md bg-wash" />
        <Skeleton className="mt-6 h-12 w-full bg-wash" />
      </div>
    );
  }

  const { stats } = snapshot;
  const apr = formatAprBps(stats.aprBps);
  const runway = runwayOrNull(stats.runwaySeconds);

  if (!account) {
    return (
      <div>
        <h1 className="max-w-xl font-expanded text-[34px] leading-[1.1] font-semibold tracking-tight text-ink sm:text-figure">
          Earn {apr} APR on test {TOKEN_SYMBOL}
        </h1>
        <p className="mt-4 max-w-[62ch] text-[17px] leading-relaxed text-graphite">
          Rewards are paid from a reserve the vault already holds:{" "}
          <span className="text-ink tabular-nums">{formatAmount(stats.rewardReserve)} {TOKEN_SYMBOL}</span>
          {runway !== null ? <>, enough for {formatDuration(runway)} at today’s deposits</> : <>, untouched until someone deposits</>}. Connect a
          wallet to deposit, then let a Ghost Operator session compound for you without wallet pop-ups.
        </p>
      </div>
    );
  }

  const state = snapshot.account;
  if (!state) return null;

  const pending = reducedMotion
    ? state.pendingRewards
    : projectPending({
        principal: state.principal,
        pending: state.pendingRewards,
        aprBps: stats.aprBps,
        runwaySeconds: stats.runwaySeconds,
        elapsedMs: now - snapshot.receivedAt,
      });
  const total = state.principal + pending;
  const hasPosition = state.principal > 0n || state.pendingRewards > 0n;
  const perDay = rewardsOver(state.principal, stats.aprBps, 86_400n);

  if (!hasPosition) {
    return (
      <div>
        <h1 className="text-title font-semibold text-ink">Your position</h1>
        <p className="mt-5 font-expanded text-[34px] leading-[1.1] font-semibold tracking-tight text-ink sm:text-figure">
          Nothing deposited yet
        </p>
        <p className="mt-4 max-w-[60ch] text-[17px] leading-relaxed text-graphite">
          {state.walletBalance > 0n ? (
            <>
              You have <span className="text-ink tabular-nums">{formatAmount(state.walletBalance)} {TOKEN_SYMBOL}</span> in your wallet. Deposit
              it to start earning {apr} APR, paid from the vault’s funded reserve.
            </>
          ) : (
            <>Mint some test {TOKEN_SYMBOL} in the panel, then deposit it to start earning {apr} APR.</>
          )}
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-title font-semibold text-ink">Your position</h1>
        <p className="text-meta text-graphite" aria-live="off">
          Synced at block {snapshot.blockNumber.toLocaleString("en-US")}, {formatRelative(snapshot.receivedAt, now)}
        </p>
      </div>

      <p className="mt-4 flex flex-wrap items-baseline gap-x-3" aria-label={`Position value ${formatAmount(total, { maxFraction: 6 })} ${TOKEN_SYMBOL}`}>
        <span className="font-expanded text-[40px] leading-none font-semibold tracking-tight text-ink tabular-nums sm:text-hero">
          {formatAmount(total, { maxFraction: 6, minFraction: 6 })}
        </span>
        <span className="text-title text-graphite">{TOKEN_SYMBOL}</span>
      </p>
      <p className="mt-2 text-meta text-graphite">
        {reducedMotion
          ? "Principal plus pending rewards, as of the latest block."
          : "Principal plus pending rewards. Between blocks the last digits are an estimate from the contract’s formula; every block re-syncs them."}
      </p>

      <dl className="mt-6 grid grid-cols-2 gap-x-5 border-y border-rule sm:grid-cols-4">
        <Figure label="Principal" value={formatAmount(state.principal)} swatch="var(--copper)" />
        <Figure label="Pending rewards" value={formatTokenAuto(pending)} swatch="var(--verdigris)" />
        <Figure label="Earned to date" value={formatTokenAuto(state.rewardsEarned)} />
        <Figure label="In your wallet" value={formatAmount(state.walletBalance)} />
      </dl>

      <p className="mt-4 max-w-[68ch] text-[15px] leading-relaxed text-graphite">
        Earning about <span className="text-ink tabular-nums">{formatTokenAuto(perDay)} {TOKEN_SYMBOL}</span> a day at {apr} APR.
        {netDeposited !== null ? (
          <>
            {" "}
            You’ve put in <span className="text-ink tabular-nums">{formatAmount(netDeposited)}</span> net of withdrawals.
          </>
        ) : null}{" "}
        Pending rewards join your principal whenever you, a keeper or your Ghost Operator compounds.
      </p>
    </div>
  );
}
