import { describe, expect, it } from "vitest";
import { describeTxError } from "./tx-errors";

describe("describeTxError", () => {
  it.each([
    "User rejected the request.",
    "MetaMask Tx Signature: User denied transaction signature.",
    "Request rejected",
  ])("treats %j as the user's own choice", (message) => {
    expect(describeTxError(new Error(message))).toEqual({ kind: "cancelled", title: "Request cancelled", detail: "Nothing was sent." });
  });

  it.each([
    ["failed to execute message; message index: 0: authorization not found", "The Ghost Operator session is no longer valid"],
    ["authorization expired", "The Ghost Operator session is no longer valid"],
    ["fee-allowance not found", "The session’s fee allowance can’t pay for this"],
    ["fee limit exceeded", "The session’s fee allowance can’t pay for this"],
    ["insufficient fees; got: 0GAS required: 9000GAS", "Not enough GAS for the network fee"],
    ["account sequence mismatch, expected 7, got 6", "Another transaction from this account was still pending"],
    ["Transaction was submitted but not yet found on the chain", "Sent, but not confirmed yet"],
    ["out of gas in location: WritePerByte; gasWanted: 200000", "The transaction ran out of gas"],
    ["failed to execute message; message index: 1: Reverted", "The vault rejected the transaction"],
    ["Failed to fetch", "Can’t reach the rollup"],
  ])("explains %j", (message, title) => {
    expect(describeTxError(new Error(message))).toMatchObject({ kind: "failed", title });
  });

  it("applies the first matching rule", () => {
    // A revoked session also fails the fee check later in the same message.
    expect(describeTxError(new Error("authorization not found; insufficient funds")).title).toBe("The Ghost Operator session is no longer valid");
  });

  it("falls back to the first line of an unknown error, truncated", () => {
    expect(describeTxError(new Error("codespace: evm\nstack trace here"))).toEqual({ kind: "failed", title: "Transaction failed", detail: "codespace: evm" });
    const long = "x".repeat(250);
    expect(describeTxError(new Error(long)).detail).toBe(`${"x".repeat(200)}…`);
  });

  it("accepts strings, plain objects and nothing at all", () => {
    expect(describeTxError("User rejected").kind).toBe("cancelled");
    expect(describeTxError({ message: "Reverted" }).title).toBe("The vault rejected the transaction");
    expect(describeTxError(undefined)).toEqual({ kind: "failed", title: "Transaction failed", detail: undefined });
  });
});
