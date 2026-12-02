import { describe, expect, it } from "vitest";
import { decodeFunctionData, getAddress, toFunctionSelector } from "viem";
import indexerTxs from "./__fixtures__/indexer-txs-by-session-key.json";
import { ghostYieldVaultAbi } from "./abi/ghost-yield-vault";
import { mockUsdcAbi } from "./abi/mock-usdc";
import { MSG_CALL_TYPE_URL, msgCall, tokenCalldata, vaultCalldata } from "./msgs";

const VAULT = getAddress("0x9cA609EE5675212561A71c1b59dF9A813DC8C652");
const USER = getAddress("0xcab62afdae4303fbe7f98f5b7495ab9885a8ca34");

describe("msgCall", () => {
  it("wraps calldata as a minievm MsgCall with no value attached", () => {
    expect(msgCall("init1sender", VAULT, "0x1234")).toEqual({
      typeUrl: MSG_CALL_TYPE_URL,
      value: { sender: "init1sender", contractAddr: VAULT, input: "0x1234", value: "0", accessList: [], authList: [] },
    });
  });
});

describe("calldata builders", () => {
  it("encode the vault functions the UI calls", () => {
    expect(decodeFunctionData({ abi: ghostYieldVaultAbi, data: vaultCalldata.deposit(5n) })).toEqual({ functionName: "deposit", args: [5n] });
    expect(decodeFunctionData({ abi: ghostYieldVaultAbi, data: vaultCalldata.withdraw(7n) })).toEqual({ functionName: "withdraw", args: [7n] });
    expect(vaultCalldata.withdrawAll()).toBe(toFunctionSelector("withdrawAll()"));
    expect(vaultCalldata.emergencyWithdraw()).toBe(toFunctionSelector("emergencyWithdraw()"));
  });

  it("encode the token functions", () => {
    expect(decodeFunctionData({ abi: mockUsdcAbi, data: tokenCalldata.approve(VAULT, 9n) })).toEqual({ functionName: "approve", args: [VAULT, 9n] });
    expect(decodeFunctionData({ abi: mockUsdcAbi, data: tokenCalldata.mint(USER, 3n) })).toEqual({ functionName: "mint", args: [USER, 3n] });
  });

  it("produce exactly the compound call the session key sent on chain", () => {
    // indexer-txs-by-session-key.json was captured from the local rollup after a browser test run.
    const exec = indexerTxs.txs.find((tx) => tx.tx.body.messages[0]["@type"] === "/cosmos.authz.v1beta1.MsgExec");
    const inner = (exec?.tx.body.messages[0] as { msgs: { input: string }[] }).msgs[0];
    expect(vaultCalldata.compound(USER)).toBe(inner.input);
  });
});
