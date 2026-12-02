/**
 * Client-side mirrors of the vault's reward formula, used only to animate values between
 * blocks and to estimate outcomes. Every displayed balance is re-synced from the contract
 * on each poll; nothing here is used to decide what the user is owed.
 *
 * Contract formula (GhostYieldVault._accrualFor):
 *   owed over dt = totalPrincipal * aprBps * dt / (BPS * SECONDS_PER_YEAR), capped by the
 *   unallocated reward reserve, then split pro rata through a global reward index.
 */
export const BPS = 10_000n;
export const SECONDS_PER_YEAR = 31_536_000n;
export const MAX_UINT256 = 2n ** 256n - 1n;

/** Rewards a principal earns over `seconds` at `aprBps`, ignoring the reserve cap. */
export function rewardsOver(principal: bigint, aprBps: bigint, seconds: bigint): bigint {
  if (principal <= 0n || aprBps <= 0n || seconds <= 0n) return 0n;
  return (principal * aprBps * seconds) / (BPS * SECONDS_PER_YEAR);
}

export type PendingProjection = {
  principal: bigint;
  /** pendingRewards(user) as read from the contract at the snapshot block. */
  pending: bigint;
  aprBps: bigint;
  /** Seconds until the vault's unallocated reserve runs out at the snapshot's emission rate. */
  runwaySeconds: bigint;
  /** Milliseconds since the snapshot block. */
  elapsedMs: number;
};

/**
 * Pending rewards a moment after a snapshot. Accrual stops when the reserve runs out,
 * exactly as the contract caps allocation at the unallocated reserve.
 */
export function projectPending({ principal, pending, aprBps, runwaySeconds, elapsedMs }: PendingProjection): bigint {
  if (principal <= 0n || aprBps <= 0n || !Number.isFinite(elapsedMs) || elapsedMs <= 0) return pending;
  const elapsed = BigInt(Math.floor(elapsedMs));
  const capMs = runwaySeconds >= MAX_UINT256 / 1000n ? elapsed : runwaySeconds * 1000n;
  const effectiveMs = elapsed < capMs ? elapsed : capMs;
  return pending + (principal * aprBps * effectiveMs) / (BPS * SECONDS_PER_YEAR * 1000n);
}

export function formatAprBps(aprBps: bigint): string {
  const whole = aprBps / 100n;
  const fraction = aprBps % 100n;
  return fraction === 0n ? `${whole}%` : `${whole}.${fraction.toString().padStart(2, "0").replace(/0$/, "")}%`;
}

/** Runway in seconds, or null when nothing is being emitted (no deposits or a zero APR). */
export function runwayOrNull(runwaySeconds: bigint): bigint | null {
  return runwaySeconds >= MAX_UINT256 ? null : runwaySeconds;
}
