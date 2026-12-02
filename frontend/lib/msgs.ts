import { encodeFunctionData, type Address, type Hex } from "viem";
import { ghostYieldVaultAbi } from "./abi/ghost-yield-vault";
import { mockUsdcAbi } from "./abi/mock-usdc";

export const MSG_CALL_TYPE_URL = "/minievm.evm.v1.MsgCall";

export type MsgCallObject = {
  typeUrl: typeof MSG_CALL_TYPE_URL;
  value: {
    sender: string;
    contractAddr: Address;
    input: Hex;
    value: string;
    accessList: [];
    authList: [];
  };
};

/**
 * A minievm EVM call wrapped as a Cosmos message. Several of these can travel in one
 * transaction: they execute in order and either all succeed or all revert.
 */
export function msgCall(sender: string, contract: Address, input: Hex): MsgCallObject {
  return {
    typeUrl: MSG_CALL_TYPE_URL,
    value: { sender, contractAddr: contract, input, value: "0", accessList: [], authList: [] },
  };
}

export const vaultCalldata = {
  deposit: (amount: bigint) => encodeFunctionData({ abi: ghostYieldVaultAbi, functionName: "deposit", args: [amount] }),
  withdraw: (amount: bigint) =>
    encodeFunctionData({ abi: ghostYieldVaultAbi, functionName: "withdraw", args: [amount] }),
  withdrawAll: () => encodeFunctionData({ abi: ghostYieldVaultAbi, functionName: "withdrawAll" }),
  compound: (user: Address) => encodeFunctionData({ abi: ghostYieldVaultAbi, functionName: "compound", args: [user] }),
  emergencyWithdraw: () => encodeFunctionData({ abi: ghostYieldVaultAbi, functionName: "emergencyWithdraw" }),
};

export const tokenCalldata = {
  approve: (spender: Address, amount: bigint) =>
    encodeFunctionData({ abi: mockUsdcAbi, functionName: "approve", args: [spender, amount] }),
  mint: (to: Address, amount: bigint) => encodeFunctionData({ abi: mockUsdcAbi, functionName: "mint", args: [to, amount] }),
};
