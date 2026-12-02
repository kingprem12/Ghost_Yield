import { isAddressEqual, parseEventLogs, type Address, type Hex, type Log } from "viem";
import { ghostYieldVaultAbi } from "./abi/ghost-yield-vault";

export type LedgerKind =
  | "deposit"
  | "withdraw"
  | "compound"
  | "emergency-exit"
  | "fund"
  | "reclaim"
  | "apr"
  | "pause"
  | "unpause"
  | "ownership";

export type LedgerEntry = {
  id: string;
  kind: LedgerKind;
  blockNumber: bigint;
  logIndex: number;
  txHash: Hex;
  /** Block time, ms since epoch. */
  time: number;
  /** The depositor, funder, recipient or admin the event is about. */
  account: Address | null;
  amount: bigint | null;
  principalAfter: bigint | null;
  reserveAfter: bigint | null;
  forfeited: bigint | null;
  aprFrom: bigint | null;
  aprTo: bigint | null;
};

export type DecodedLog = Omit<LedgerEntry, "time">;

export const KIND_LABEL: Record<LedgerKind, string> = {
  deposit: "Deposit",
  withdraw: "Withdrawal",
  compound: "Compound",
  "emergency-exit": "Emergency exit",
  fund: "Rewards funded",
  reclaim: "Unallocated rewards reclaimed",
  apr: "APR changed",
  pause: "Vault paused",
  unpause: "Vault unpaused",
  ownership: "Ownership change",
};

export const USER_KINDS: ReadonlySet<LedgerKind> = new Set(["deposit", "withdraw", "compound", "emergency-exit"]);

export function compareEntries(a: { blockNumber: bigint; logIndex: number }, b: { blockNumber: bigint; logIndex: number }) {
  if (a.blockNumber !== b.blockNumber) return a.blockNumber < b.blockNumber ? -1 : 1;
  return a.logIndex - b.logIndex;
}

/** Decodes raw vault logs. Logs from other contracts or unknown events are ignored. */
export function decodeVaultLogs(logs: Log[]): DecodedLog[] {
  const parsed = parseEventLogs({ abi: ghostYieldVaultAbi, logs });
  const decoded: DecodedLog[] = [];

  for (const log of parsed) {
    if (log.blockNumber === null || log.logIndex === null || log.transactionHash === null) continue;
    const base: DecodedLog = {
      id: `${log.transactionHash}-${log.logIndex}`,
      kind: "deposit",
      blockNumber: log.blockNumber,
      logIndex: log.logIndex,
      txHash: log.transactionHash,
      account: null,
      amount: null,
      principalAfter: null,
      reserveAfter: null,
      forfeited: null,
      aprFrom: null,
      aprTo: null,
    };

    switch (log.eventName) {
      case "Deposited":
        decoded.push({ ...base, kind: "deposit", account: log.args.user, amount: log.args.amount, principalAfter: log.args.newPrincipal });
        break;
      case "Withdrawn":
        decoded.push({ ...base, kind: "withdraw", account: log.args.user, amount: log.args.amount, principalAfter: log.args.newPrincipal });
        break;
      case "Compounded":
        decoded.push({ ...base, kind: "compound", account: log.args.user, amount: log.args.reward, principalAfter: log.args.newPrincipal });
        break;
      case "EmergencyWithdrawn":
        decoded.push({
          ...base,
          kind: "emergency-exit",
          account: log.args.user,
          amount: log.args.amount,
          principalAfter: 0n,
          forfeited: log.args.forfeitedRewards,
        });
        break;
      case "RewardsFunded":
        decoded.push({ ...base, kind: "fund", account: log.args.funder, amount: log.args.amount, reserveAfter: log.args.newRewardReserve });
        break;
      case "UnallocatedRewardsWithdrawn":
        decoded.push({ ...base, kind: "reclaim", account: log.args.to, amount: log.args.amount, reserveAfter: log.args.newRewardReserve });
        break;
      case "AprUpdated":
        decoded.push({ ...base, kind: "apr", aprFrom: log.args.previousAprBps, aprTo: log.args.newAprBps });
        break;
      case "Paused":
        decoded.push({ ...base, kind: "pause", account: log.args.account });
        break;
      case "Unpaused":
        decoded.push({ ...base, kind: "unpause", account: log.args.account });
        break;
      case "OwnershipTransferred":
      case "OwnershipTransferStarted":
        decoded.push({ ...base, kind: "ownership", account: log.args.newOwner });
        break;
    }
  }

  return decoded.sort(compareEntries);
}

export type SeriesPoint = { t: number; value: bigint; kind?: LedgerKind; id?: string };

export type PositionHistory = {
  /** Principal after every change, including rewards compounded into it. */
  principal: SeriesPoint[];
  /** Cumulative rewards compounded into the position. */
  earned: SeriesPoint[];
  netDeposited: bigint;
  totalEarned: bigint;
  entries: LedgerEntry[];
};

export function buildPositionHistory(entries: readonly LedgerEntry[], user: Address): PositionHistory {
  const principal: SeriesPoint[] = [];
  const earned: SeriesPoint[] = [];
  const mine: LedgerEntry[] = [];
  let netDeposited = 0n;
  let totalEarned = 0n;

  for (const entry of entries) {
    if (!USER_KINDS.has(entry.kind) || !entry.account || !isAddressEqual(entry.account, user)) continue;
    mine.push(entry);
    if (entry.kind === "deposit") netDeposited += entry.amount ?? 0n;
    if (entry.kind === "withdraw" || entry.kind === "emergency-exit") netDeposited -= entry.amount ?? 0n;
    if (entry.kind === "compound") {
      totalEarned += entry.amount ?? 0n;
      earned.push({ t: entry.time, value: totalEarned, kind: entry.kind, id: entry.id });
    }
    if (entry.principalAfter !== null) {
      principal.push({ t: entry.time, value: entry.principalAfter, kind: entry.kind, id: entry.id });
    }
  }

  return { principal, earned, netDeposited, totalEarned, entries: mine };
}

export type VaultHistory = {
  /** Total principal (deposits plus compounded rewards) after every change. */
  totalPrincipal: SeriesPoint[];
  /** Funded reward reserve after every change. */
  rewardReserve: SeriesPoint[];
  /** Cumulative rewards paid out (compounded into principal). */
  rewardsPaid: SeriesPoint[];
  totals: { totalPrincipal: bigint; rewardReserve: bigint; rewardsPaid: bigint };
  depositors: number;
};

/**
 * Replays every vault event from deployment. The totals are computed only from event
 * amounts (never from the "after" fields), so comparing them with the contract's storage is
 * an independent check that the event history fully explains the current state.
 */
export function buildVaultHistory(entries: readonly LedgerEntry[]): VaultHistory {
  const totalPrincipal: SeriesPoint[] = [];
  const rewardReserve: SeriesPoint[] = [];
  const rewardsPaid: SeriesPoint[] = [];
  const depositors = new Set<string>();
  let tvl = 0n;
  let reserve = 0n;
  let paid = 0n;

  for (const entry of entries) {
    const amount = entry.amount ?? 0n;
    let tvlChanged = false;
    let reserveChanged = false;
    switch (entry.kind) {
      case "deposit":
        tvl += amount;
        tvlChanged = true;
        if (entry.account) depositors.add(entry.account.toLowerCase());
        break;
      case "withdraw":
      case "emergency-exit":
        tvl -= amount;
        tvlChanged = true;
        break;
      case "compound":
        tvl += amount;
        reserve -= amount;
        paid += amount;
        tvlChanged = true;
        reserveChanged = true;
        rewardsPaid.push({ t: entry.time, value: paid, kind: entry.kind, id: entry.id });
        break;
      case "fund":
        reserve += amount;
        reserveChanged = true;
        break;
      case "reclaim":
        reserve -= amount;
        reserveChanged = true;
        break;
      default:
        break;
    }
    if (tvlChanged) totalPrincipal.push({ t: entry.time, value: tvl, kind: entry.kind, id: entry.id });
    if (reserveChanged) rewardReserve.push({ t: entry.time, value: reserve, kind: entry.kind, id: entry.id });
  }

  return {
    totalPrincipal,
    rewardReserve,
    rewardsPaid,
    totals: { totalPrincipal: tvl, rewardReserve: reserve, rewardsPaid: paid },
    depositors: depositors.size,
  };
}

export type ReconcileLine = { ledger: bigint; contract: bigint; matches: boolean };
export type Reconciliation = { totalPrincipal: ReconcileLine; rewardReserve: ReconcileLine; rewardsPaid: ReconcileLine };

/** Compares the event replay with the contract's storage read at the same block. */
export function reconcile(
  totals: VaultHistory["totals"],
  contract: { totalPrincipal: bigint; rewardReserve: bigint; totalRewardsDistributed: bigint },
): Reconciliation {
  const line = (ledger: bigint, onChain: bigint): ReconcileLine => ({ ledger, contract: onChain, matches: ledger === onChain });
  return {
    totalPrincipal: line(totals.totalPrincipal, contract.totalPrincipal),
    rewardReserve: line(totals.rewardReserve, contract.rewardReserve),
    rewardsPaid: line(totals.rewardsPaid, contract.totalRewardsDistributed),
  };
}

export const RANGES = [
  { key: "24h", label: "24 h", ms: 86_400_000 },
  { key: "7d", label: "7 days", ms: 7 * 86_400_000 },
  { key: "30d", label: "30 days", ms: 30 * 86_400_000 },
  { key: "all", label: "All", ms: null },
] as const;

export type RangeKey = (typeof RANGES)[number]["key"];

export type ClippedSeries = { points: SeriesPoint[]; start: number; end: number };

/**
 * Keeps the points inside [now - range, now]. A step series holds its value until the next
 * change, so the last value before the window is carried to the window's left edge.
 */
export function clipToRange(points: readonly SeriesPoint[], range: RangeKey, now: number): ClippedSeries {
  const definition = RANGES.find((r) => r.key === range) ?? RANGES[RANGES.length - 1];
  if (definition.ms === null) {
    const first = points[0]?.t ?? now;
    return { points: [...points], start: Math.min(first, now - 60_000), end: now };
  }
  const start = now - definition.ms;
  let carried: SeriesPoint | null = null;
  const inside: SeriesPoint[] = [];
  for (const point of points) {
    if (point.t <= start) carried = point;
    else if (point.t <= now) inside.push(point);
  }
  return { points: carried ? [{ t: start, value: carried.value }, ...inside] : inside, start, end: now };
}
