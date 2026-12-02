"use client";

import { useMemo, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Segmented } from "@/components/ui/segmented";
import { ChartFrame, TimeSeries, type ChartEstimate, type ChartPoint } from "@/components/charts/time-series";
import { formatChartNumber, toChartNumber, TOKEN_SYMBOL } from "@/lib/amounts";
import { buildPositionHistory, clipToRange, KIND_LABEL, RANGES, type LedgerEntry, type RangeKey, type SeriesPoint } from "@/lib/ledger";
import { projectPending } from "@/lib/vault-math";
import type { ConnectedAccount } from "@/hooks/use-app";
import { useNow } from "@/hooks/use-now";
import type { VaultSnapshot } from "@/hooks/use-vault-snapshot";

export const RANGE_OPTIONS = RANGES.map((r) => ({ value: r.key, label: r.label }));
export const VIEW_OPTIONS = [
  { value: "chart", label: "Chart" },
  { value: "table", label: "Table" },
] as const;

export function toChartPoints(points: SeriesPoint[]): ChartPoint[] {
  return points.map((p) => ({ t: p.t, v: toChartNumber(p.value), label: p.kind ? KIND_LABEL[p.kind] : undefined }));
}

/** Value of a straight line from (t0, v0) to (t1, v1) at time t, used to clip an estimate to the range. */
function interpolate(t: number, t0: number, v0: number, t1: number, v1: number): number {
  if (t1 === t0) return v1;
  return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
}

function estimateWithin(from: ChartPoint, to: ChartPoint, start: number, label: string): ChartEstimate | null {
  if (to.t <= start) return null;
  if (from.t >= start) return { from, to, label };
  return { from: { t: start, v: interpolate(start, from.t, from.v, to.t, to.v) }, to, label };
}

type Props = {
  account: ConnectedAccount;
  snapshot: VaultSnapshot | undefined;
  entries: LedgerEntry[] | undefined;
  ledgerError: boolean;
};

export function PositionCharts({ account, snapshot, entries, ledgerError }: Props) {
  const [range, setRange] = useState<RangeKey>("24h");
  const [view, setView] = useState<"chart" | "table">("chart");
  const now = useNow(5000);

  const history = useMemo(() => (entries ? buildPositionHistory(entries, account.evmAddress) : null), [entries, account.evmAddress]);
  const state = snapshot?.account ?? null;

  const charts = useMemo(() => {
    if (!history || !state || !snapshot) return null;
    const pending = projectPending({
      principal: state.principal,
      pending: state.pendingRewards,
      aprBps: snapshot.stats.aprBps,
      runwaySeconds: snapshot.stats.runwaySeconds,
      elapsedMs: now - snapshot.receivedAt,
    });
    const lastEvent = history.entries[history.entries.length - 1] ?? null;
    const hasPosition = state.principal > 0n;

    const principal = clipToRange(history.principal, range, now);
    const principalPoints = toChartPoints(principal.points);
    const principalEstimate =
      hasPosition && lastEvent
        ? estimateWithin(
            { t: lastEvent.time, v: toChartNumber(state.principal) },
            { t: now, v: toChartNumber(state.principal + pending) },
            principal.start,
            "Now, including pending rewards (estimate)",
          )
        : null;

    // Cumulative rewards start at zero with the first deposit, step at each compound and hold
    // until the latest event, where the pending-rewards estimate takes over.
    const earnedSeries: SeriesPoint[] = [];
    const firstEvent = history.entries[0];
    if (firstEvent && (history.earned.length === 0 || history.earned[0].t > firstEvent.time)) {
      earnedSeries.push({ t: firstEvent.time, value: 0n, kind: firstEvent.kind });
    }
    earnedSeries.push(...history.earned);
    if (lastEvent && earnedSeries.length > 0 && earnedSeries[earnedSeries.length - 1].t < lastEvent.time) {
      earnedSeries.push({ t: lastEvent.time, value: history.totalEarned, kind: lastEvent.kind });
    }
    const earned = clipToRange(earnedSeries, range, now);
    const earnedEstimate =
      hasPosition && lastEvent
        ? estimateWithin(
            { t: lastEvent.time, v: toChartNumber(history.totalEarned) },
            { t: now, v: toChartNumber(history.totalEarned + pending) },
            earned.start,
            "Now, including pending rewards (estimate)",
          )
        : null;

    return {
      principal: { ...principal, points: principalPoints, estimate: principalEstimate },
      earned: { ...earned, points: toChartPoints(earned.points), estimate: earnedEstimate },
    };
  }, [history, state, snapshot, range, now]);

  return (
    <section aria-labelledby="history-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="history-title" className="font-wide text-title font-semibold text-ink">
            Your history
          </h2>
          <p className="mt-1 text-meta text-graphite">Rebuilt from the vault’s events. Dashed segments are estimates for pending rewards.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented value={range} onChange={setRange} options={RANGE_OPTIONS} label="Time range" />
          <Segmented value={view} onChange={setView} options={VIEW_OPTIONS} label="Display as" />
        </div>
      </div>

      {ledgerError ? (
        <p className="mt-6 text-sm text-critical" role="alert">
          Couldn’t read the vault’s events from the JSON-RPC endpoint, so the history can’t be drawn. Balances above are unaffected.
        </p>
      ) : !charts ? (
        <div className="mt-6 grid gap-8 md:grid-cols-2" aria-busy="true" aria-label="Loading history">
          <Skeleton className="h-[220px] w-full bg-wash" />
          <Skeleton className="h-[220px] w-full bg-wash" />
        </div>
      ) : (
        <div className="mt-6 grid gap-x-10 gap-y-8 md:grid-cols-2">
          <ChartFrame title="Principal" description={`${TOKEN_SYMBOL} in the vault, including compounded rewards`}>
            <TimeSeries
              title="Principal"
              unit={TOKEN_SYMBOL}
              tone="copper"
              points={charts.principal.points}
              start={charts.principal.start}
              end={charts.principal.end}
              estimate={charts.principal.estimate}
              formatValue={formatChartNumber}
              emptyMessage="No deposits in this range."
              view={view}
            />
          </ChartFrame>
          <ChartFrame title="Rewards earned" description={`Cumulative ${TOKEN_SYMBOL} compounded into your principal`}>
            <TimeSeries
              title="Rewards earned"
              unit={TOKEN_SYMBOL}
              tone="verdigris"
              points={charts.earned.points}
              start={charts.earned.start}
              end={charts.earned.end}
              estimate={charts.earned.estimate}
              formatValue={formatChartNumber}
              emptyMessage="No rewards in this range yet."
              view={view}
            />
          </ChartFrame>
        </div>
      )}
    </section>
  );
}
