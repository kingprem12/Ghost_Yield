import { describe, expect, it } from "vitest";
import { parseAmount } from "./amounts";
import {
  MAX_MINT,
  NO_GAS_MESSAGE,
  needsApproval,
  validateCompound,
  validateDeposit,
  validateEmergencyExit,
  validateMint,
  validateWithdraw,
  visibleProblem,
} from "./validation";

const E18 = 10n ** 18n;
const GAS = 10n * E18;

describe("validateDeposit", () => {
  const base = { amount: parseAmount("5"), walletBalance: 10n * E18, paused: false, gasBalance: GAS };

  it("accepts an amount the wallet covers", () => {
    expect(validateDeposit(base)).toEqual({ ok: true });
    expect(validateDeposit({ ...base, amount: parseAmount("10") })).toEqual({ ok: true });
  });

  it("reports a pause before anything else", () => {
    expect(validateDeposit({ ...base, paused: true, gasBalance: 0n, amount: parseAmount("x") })).toEqual({
      ok: false,
      scope: "state",
      message: "Deposits are paused by the vault owner. Withdrawals still work.",
    });
  });

  it("asks for GAS before judging the amount", () => {
    expect(validateDeposit({ ...base, gasBalance: 0n, amount: parseAmount("x") })).toEqual({ ok: false, scope: "state", message: NO_GAS_MESSAGE });
  });

  it("names the wallet balance when the amount is too high", () => {
    expect(validateDeposit({ ...base, amount: parseAmount("10.000000000000000001") })).toEqual({
      ok: false,
      scope: "amount",
      message: "You have 10.00 mUSDC in your wallet.",
    });
  });

  it("passes on the parser's explanation", () => {
    expect(validateDeposit({ ...base, amount: parseAmount("1,000") })).toMatchObject({ ok: false, scope: "amount" });
  });
});

describe("validateWithdraw", () => {
  const base = { amount: parseAmount("5"), available: 10n * E18, gasBalance: GAS };

  it("accepts up to the full position", () => {
    expect(validateWithdraw(base)).toEqual({ ok: true });
    expect(validateWithdraw({ ...base, amount: parseAmount("10") })).toEqual({ ok: true });
  });

  it("says so when there is nothing to withdraw, even without GAS", () => {
    expect(validateWithdraw({ ...base, available: 0n, gasBalance: 0n })).toEqual({
      ok: false,
      scope: "state",
      message: "You have nothing in the vault to withdraw.",
    });
  });

  it("caps the amount at what is available", () => {
    expect(validateWithdraw({ ...base, amount: parseAmount("11") })).toEqual({
      ok: false,
      scope: "amount",
      message: "You can withdraw up to 10.00 mUSDC.",
    });
  });

  it("needs GAS", () => {
    expect(validateWithdraw({ ...base, gasBalance: 0n })).toEqual({ ok: false, scope: "state", message: NO_GAS_MESSAGE });
  });
});

describe("validateCompound", () => {
  it("checks pause, then rewards, then GAS", () => {
    expect(validateCompound({ pending: 0n, paused: true, gasBalance: 0n })).toMatchObject({ message: "Compounding is paused by the vault owner. Withdrawals still work." });
    expect(validateCompound({ pending: 0n, paused: false, gasBalance: 0n })).toMatchObject({ message: "There are no rewards to compound yet." });
    expect(validateCompound({ pending: 1n, paused: false, gasBalance: 0n })).toMatchObject({ message: NO_GAS_MESSAGE });
    expect(validateCompound({ pending: 1n, paused: false, gasBalance: GAS })).toEqual({ ok: true });
  });
});

describe("validateEmergencyExit", () => {
  it("needs a principal and GAS", () => {
    expect(validateEmergencyExit({ principal: 0n, gasBalance: GAS })).toMatchObject({ message: "You have nothing in the vault to withdraw." });
    expect(validateEmergencyExit({ principal: E18, gasBalance: 0n })).toMatchObject({ message: NO_GAS_MESSAGE });
    expect(validateEmergencyExit({ principal: E18, gasBalance: GAS })).toEqual({ ok: true });
  });
});

describe("validateMint", () => {
  it("allows up to one million test tokens at a time", () => {
    expect(MAX_MINT).toBe(1_000_000n * E18);
    expect(validateMint({ amount: parseAmount("1000000"), gasBalance: GAS })).toEqual({ ok: true });
    expect(validateMint({ amount: parseAmount("1000000.000000000000000001"), gasBalance: GAS })).toEqual({
      ok: false,
      scope: "amount",
      message: "Mint at most 1,000,000 test mUSDC at a time.",
    });
  });

  it("needs GAS", () => {
    expect(validateMint({ amount: parseAmount("1"), gasBalance: 0n })).toEqual({ ok: false, scope: "state", message: NO_GAS_MESSAGE });
  });
});

describe("needsApproval", () => {
  it("approves only when the allowance is short", () => {
    expect(needsApproval(0n, 1n)).toBe(true);
    expect(needsApproval(5n, 5n)).toBe(false);
    expect(needsApproval(6n, 5n)).toBe(false);
  });
});

describe("visibleProblem", () => {
  it("shows state problems straight away", () => {
    expect(visibleProblem({ ok: false, scope: "state", message: NO_GAS_MESSAGE }, "")).toBe(NO_GAS_MESSAGE);
  });

  it("waits for the user to type before complaining about the amount", () => {
    const verdict = { ok: false as const, scope: "amount" as const, message: "Enter an amount." };
    expect(visibleProblem(verdict, "")).toBeNull();
    expect(visibleProblem(verdict, "   ")).toBeNull();
    expect(visibleProblem(verdict, "abc")).toBe("Enter an amount.");
  });

  it("shows nothing when the verdict is fine", () => {
    expect(visibleProblem({ ok: true }, "5")).toBeNull();
  });
});
