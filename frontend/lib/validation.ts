import { describeAmountError, formatAmount, TOKEN_SYMBOL, type AmountParse } from "./amounts";

/**
 * Pre-flight checks for every vault action.
 *
 * minievm returns a bare "Reverted" without revert data, so the custom errors the contract
 * defines (InsufficientBalance, EnforcedPause, ...) never reach the browser. Checking the same
 * conditions here is the only way to tell the user *why* an action would fail before they
 * pay for it. The contract still enforces everything; these checks only explain.
 *
 * `scope` says whether the problem is with what the user typed ("amount", shown once they
 * start typing) or with the account or vault ("state", shown straight away).
 */
export type Verdict = { ok: true } | { ok: false; message: string; scope: "amount" | "state" };

const OK: Verdict = { ok: true };
const amountProblem = (message: string): Verdict => ({ ok: false, message, scope: "amount" });
const stateProblem = (message: string): Verdict => ({ ok: false, message, scope: "state" });

export const NO_GAS_MESSAGE = "You need a little GAS to pay the network fee.";
export const MAX_MINT = 1_000_000n * 10n ** 18n;

export function validateDeposit(input: {
  amount: AmountParse;
  walletBalance: bigint;
  paused: boolean;
  gasBalance: bigint;
}): Verdict {
  if (input.paused) return stateProblem("Deposits are paused by the vault owner. Withdrawals still work.");
  if (input.gasBalance === 0n) return stateProblem(NO_GAS_MESSAGE);
  if (!input.amount.ok) return amountProblem(describeAmountError(input.amount.reason));
  if (input.amount.value > input.walletBalance) {
    return amountProblem(`You have ${formatAmount(input.walletBalance)} ${TOKEN_SYMBOL} in your wallet.`);
  }
  return OK;
}

export function validateWithdraw(input: { amount: AmountParse; available: bigint; gasBalance: bigint }): Verdict {
  if (input.available === 0n) return stateProblem("You have nothing in the vault to withdraw.");
  if (input.gasBalance === 0n) return stateProblem(NO_GAS_MESSAGE);
  if (!input.amount.ok) return amountProblem(describeAmountError(input.amount.reason));
  if (input.amount.value > input.available) {
    return amountProblem(`You can withdraw up to ${formatAmount(input.available)} ${TOKEN_SYMBOL}.`);
  }
  return OK;
}

export function validateCompound(input: { pending: bigint; paused: boolean; gasBalance: bigint }): Verdict {
  if (input.paused) return stateProblem("Compounding is paused by the vault owner. Withdrawals still work.");
  if (input.pending === 0n) return stateProblem("There are no rewards to compound yet.");
  if (input.gasBalance === 0n) return stateProblem(NO_GAS_MESSAGE);
  return OK;
}

export function validateEmergencyExit(input: { principal: bigint; gasBalance: bigint }): Verdict {
  if (input.principal === 0n) return stateProblem("You have nothing in the vault to withdraw.");
  if (input.gasBalance === 0n) return stateProblem(NO_GAS_MESSAGE);
  return OK;
}

export function validateMint(input: { amount: AmountParse; gasBalance: bigint }): Verdict {
  if (input.gasBalance === 0n) return stateProblem(NO_GAS_MESSAGE);
  if (!input.amount.ok) return amountProblem(describeAmountError(input.amount.reason));
  if (input.amount.value > MAX_MINT) return amountProblem(`Mint at most 1,000,000 test ${TOKEN_SYMBOL} at a time.`);
  return OK;
}

/** Whether a deposit needs an approval first (sent in the same transaction). */
export function needsApproval(allowance: bigint, amount: bigint): boolean {
  return allowance < amount;
}

/** The message to show now: state problems always, amount problems once the user has typed. */
export function visibleProblem(verdict: Verdict, input: string): string | null {
  if (verdict.ok) return null;
  if (verdict.scope === "state") return verdict.message;
  return input.trim() === "" ? null : verdict.message;
}
