"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Segmented } from "@/components/ui/segmented";
import { ChartFrame, TimeSeries } from "@/components/charts/time-series";
import { Hex } from "@/components/hex";
import { StatusLine } from "@/components/status";
import { RANGE_OPTIONS, toChartPoints, VIEW_OPTIONS } from "@/components/position-charts";
import { formatAmount, formatChartNumber, formatTokenAuto, TOKEN_SYMBOL } from "@/lib/amounts";
import { formatDuration } from "@/lib/format";
import { buildVaultHistory, clipToRange, reconcile, type RangeKey } from "@/lib/ledger";
import { formatAprBps, runwayOrNull } from "@/lib/vault-math";
import { useApp } from "@/hooks/use-app";
import type { Ledger } from "@/hooks/use-ledger";
import { useNow } from "@/hooks/use-now";
import type { VaultSnapshot } from "@/hooks/use-vault-snapshot";

type Props = {
  snapshot: VaultSnapshot | undefined;
  ledger: Ledger | undefined;
  ledgerError: boolean;
};

function Row({ label, value, note }: { label: string; value: ReactNode; note: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-0.5 border-t border-rule py-2.5 first:border-t-0">
      <dt className="text-[15px] text-ink">{label}</dt>
      <dd className="text-right text-[15px] font-medium text-ink tabular-nums">{value}</dd>
      <p className="col-span-2 text-meta text-graphite">{note}</p>
    </div>
  );
}

export function VaultTransparency({ snapshot, ledger, ledgerError }: Props) {
  const { config } = useApp();
  const [range, setRange] = useState<RangeKey>("all");
  const [view, setView] = useState<"chart" | "table">("chart");
  const now = useNow(10_000);

  const history = useMemo(() => (ledger ? buildVaultHistory(ledger.entries) : null), [ledger]);

  if (!snapshot) {
    return (
      <section aria-labelledby="vault-title" aria-busy="true">
        <h2 id="vault-title" className="font-wide text-title font-semibold text-ink">
          Vault transparency
        </h2>
        <Skeleton className="mt-6 h-72 w-full bg-wash" />
      </section>
    );
  }

  const { stats } = snapshot;
  const runway = runwayOrNull(stats.runwaySeconds);
  const synced = ledger !== undefined && ledger.scannedTo === snapshot.blockNumber;
  const reconciliation = history && synced ? reconcile(history.totals, stats) : null;
  const solvent = stats.assetBalance >= stats.totalPrincipal + stats.rewardReserve;
  const covered = stats.accruedRewards <= stats.rewardReserve;

  const deposits = history ? clipToRange(history.totalPrincipal, range, now) : null;
  const paid = history ? clipToRange(history.rewardsPaid, range, now) : null;

  return (
    <section aria-labelledby="vault-title">
      <h2 id="vault-title" className="font-wide text-title font-semibold text-ink">
        Vault transparency
      </h2>
      <p className="mt-1 max-w-[70ch] text-[15px] text-graphite">
        Every figure is read from the contract at block {snapshot.blockNumber.toLocaleString("en-US")}. The checks recompute the vault’s
        promises from that data instead of trusting a summary.
      </p>

      <div className="mt-6 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <dl>
          <Row label="Total deposits" value={`${formatAmount(stats.totalPrincipal)} ${TOKEN_SYMBOL}`} note="Principal held for depositors, including compounded rewards." />
          <Row label="Reward reserve" value={`${formatAmount(stats.rewardReserve)} ${TOKEN_SYMBOL}`} note="Funded in advance. Rewards are only ever paid from here, never from deposits." />
          <Row label="Owed to depositors" value={`${formatTokenAuto(stats.accruedRewards)} ${TOKEN_SYMBOL}`} note="Set aside from the reserve and waiting to be compounded." />
          <Row label="Free reserve" value={`${formatAmount(stats.unallocatedRewards)} ${TOKEN_SYMBOL}`} note="Not yet promised to anyone. It’s the only part the owner can take back." />
          <Row label="Paid out so far" value={`${formatTokenAuto(stats.totalRewardsDistributed)} ${TOKEN_SYMBOL}`} note="Rewards compounded into principal since deployment." />
          <Row label="Tokens in the vault" value={`${formatAmount(stats.assetBalance)} ${TOKEN_SYMBOL}`} note={`${TOKEN_SYMBOL}.balanceOf(vault)`} />
          <Row label="APR" value={formatAprBps(stats.aprBps)} note="Set by the owner; the contract caps it at 1,000%. A change applies from that block on." />
          <Row
            label="Reserve runway"
            value={runway === null ? "Not being drawn" : formatDuration(runway)}
            note={runway === null ? "Nothing is deposited, so no rewards are accruing." : `At ${formatTokenAuto(stats.rewardsPerSecond)} ${TOKEN_SYMBOL} a second for the current deposits.`}
          />
          <Row
            label="Status"
            value={stats.paused ? "Paused" : "Open"}
            note={stats.paused ? "Deposits and compounding are paused. Withdrawals and the emergency exit still work." : "Deposits, compounding and withdrawals are all open."}
          />
        </dl>

        <div>
          <h3 className="text-[15px] font-medium text-ink">Checks</h3>
          <ul className="mt-3 space-y-4">
            <li>
              <StatusLine
                level={solvent ? "pass" : "fail"}
                label={solvent ? "Holds every token it owes" : "Holds fewer tokens than it owes"}
                detail={`${formatAmount(stats.assetBalance)} held, against ${formatAmount(stats.totalPrincipal)} deposits plus ${formatAmount(stats.rewardReserve)} reserve.`}
              />
            </li>
            <li>
              <StatusLine
                level={covered ? "pass" : "fail"}
                label={covered ? "Rewards owed are covered by the reserve" : "Rewards owed exceed the reserve"}
                detail="The contract caps reward accrual at the free reserve, so deposits never pay for rewards."
              />
            </li>
            <li>
              {ledgerError ? (
                <StatusLine level="warn" label="Couldn’t replay the event history" detail="The JSON-RPC endpoint didn’t return the vault’s logs." />
              ) : !reconciliation ? (
                <StatusLine level="info" label="Replaying the event history…" detail={`Reading every vault event since block ${config.deployBlock.toLocaleString("en-US")}.`} />
              ) : (
                <StatusLine
                  level={reconciliation.totalPrincipal.matches && reconciliation.rewardReserve.matches && reconciliation.rewardsPaid.matches ? "pass" : "fail"}
                  label={
                    reconciliation.totalPrincipal.matches && reconciliation.rewardReserve.matches && reconciliation.rewardsPaid.matches
                      ? "The event history explains the current state"
                      : "The event history and the state disagree"
                  }
                  detail={`Replaying ${ledger?.entries.length.toLocaleString("en-US")} events since block ${config.deployBlock.toLocaleString("en-US")} gives deposits ${reconciliation.totalPrincipal.matches ? "equal to" : "different from"} storage, a reserve ${reconciliation.rewardReserve.matches ? "equal to" : "different from"} storage, and payouts ${reconciliation.rewardsPaid.matches ? "equal to" : "different from"} storage, to the last wei.`}
                />
              )}
            </li>
          </ul>

          <h3 className="mt-8 text-[15px] font-medium text-ink">Contracts</h3>
          <dl className="mt-2 space-y-1.5 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-graphite">Vault</dt>
              <dd>
                <Hex value={config.vaultAddress} label="Vault address" />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-graphite">{TOKEN_SYMBOL} token</dt>
              <dd>
                <Hex value={config.tokenAddress} label="Token address" />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-graphite">Owner</dt>
              <dd>
                <Hex value={snapshot.owner} label="Owner address" />
              </dd>
            </div>
          </dl>
          {history ? (
            <p className="mt-3 text-meta text-graphite">
              {history.depositors.toLocaleString("en-US")} address{history.depositors === 1 ? " has" : "es have"} deposited since deployment.
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-10 flex flex-wrap items-end justify-between gap-4">
        <h3 className="text-[15px] font-medium text-ink">Over time</h3>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented value={range} onChange={setRange} options={RANGE_OPTIONS} label="Time range" />
          <Segmented value={view} onChange={setView} options={VIEW_OPTIONS} label="Display as" />
        </div>
      </div>
      {!deposits || !paid ? (
        <div className="mt-4 grid gap-8 md:grid-cols-2" aria-busy="true">
          <Skeleton className="h-[220px] w-full bg-wash" />
          <Skeleton className="h-[220px] w-full bg-wash" />
        </div>
      ) : (
        <div className="mt-4 grid gap-x-10 gap-y-8 md:grid-cols-2">
          <ChartFrame title="Total deposits" description="Principal across all depositors">
            <TimeSeries
              title="Total deposits"
              unit={TOKEN_SYMBOL}
              tone="copper"
              points={toChartPoints(deposits.points)}
              start={deposits.start}
              end={deposits.end}
              holdToEnd
              formatValue={formatChartNumber}
              emptyMessage="No deposits in this range."
              view={view}
            />
          </ChartFrame>
          <ChartFrame title="Rewards paid out" description="Cumulative rewards compounded into principal">
            <TimeSeries
              title="Rewards paid out"
              unit={TOKEN_SYMBOL}
              tone="verdigris"
              points={toChartPoints(paid.points)}
              start={paid.start}
              end={paid.end}
              holdToEnd
              formatValue={formatChartNumber}
              emptyMessage="No rewards paid in this range."
              view={view}
            />
          </ChartFrame>
        </div>
      )}
    </section>
  );
}
