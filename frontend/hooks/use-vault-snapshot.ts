"use client";

import { useQuery } from "@tanstack/react-query";
import { erc20Abi, type Address } from "viem";
import { ghostYieldVaultAbi } from "@/lib/abi/ghost-yield-vault";
import { getJson } from "@/lib/clients";
import { useApp, type ConnectedAccount } from "./use-app";

export type VaultStats = {
  totalPrincipal: bigint;
  rewardReserve: bigint;
  accruedRewards: bigint;
  unallocatedRewards: bigint;
  totalRewardsDistributed: bigint;
  assetBalance: bigint;
  aprBps: bigint;
  rewardsPerSecond: bigint;
  runwaySeconds: bigint;
  lastAccrualTime: bigint;
  paused: boolean;
};

export type AccountState = {
  principal: bigint;
  pendingRewards: bigint;
  rewardsEarned: bigint;
  lastUpdate: bigint;
  walletBalance: bigint;
  allowance: bigint;
  gasBalance: bigint;
};

export type VaultSnapshot = {
  blockNumber: bigint;
  /** Block time, ms. */
  blockTime: number;
  /** Local clock when the snapshot arrived; used to animate accrual without trusting clock sync. */
  receivedAt: number;
  owner: Address;
  stats: VaultStats;
  account: AccountState | null;
};

export const SNAPSHOT_INTERVAL_MS = 3_000;

/** Cache key of the snapshot; the auto-compounder reads the latest one from the cache with it. */
export function snapshotQueryKey(vault: Address, user: Address | null) {
  return ["vault-snapshot", vault, user ?? "anonymous"] as const;
}

/**
 * Everything the dashboard shows about the vault and the connected account, read at one
 * pinned block so the numbers are mutually consistent (e.g. pending rewards and the reserve).
 */
export function useVaultSnapshot(account: ConnectedAccount | null) {
  const { config, client } = useApp();
  const user = account?.evmAddress ?? null;

  return useQuery({
    queryKey: snapshotQueryKey(config.vaultAddress, user),
    queryFn: async ({ signal }): Promise<VaultSnapshot> => {
      const block = await client.getBlock({ blockTag: "latest" });
      const at = { blockNumber: block.number };
      const vault = { address: config.vaultAddress, abi: ghostYieldVaultAbi } as const;
      const token = { address: config.tokenAddress, abi: erc20Abi } as const;

      const [stats, owner, accountState] = await Promise.all([
        client.readContract({ ...vault, functionName: "getVaultStats", ...at }),
        client.readContract({ ...vault, functionName: "owner", ...at }),
        user && account
          ? Promise.all([
              client.readContract({ ...vault, functionName: "getPosition", args: [user], ...at }),
              client.readContract({ ...token, functionName: "balanceOf", args: [user], ...at }),
              client.readContract({ ...token, functionName: "allowance", args: [user, config.vaultAddress], ...at }),
              getJson(
                `${config.restUrl}/cosmos/bank/v1beta1/balances/${account.initiaAddress}/by_denom?denom=${encodeURIComponent(config.nativeDenom)}`,
                signal,
              ),
            ])
          : null,
      ]);

      let accountResult: AccountState | null = null;
      if (accountState) {
        const [position, walletBalance, allowance, gasJson] = accountState;
        const gasAmount = (gasJson as { balance?: { amount?: string } }).balance?.amount ?? "0";
        accountResult = {
          principal: position.principal,
          pendingRewards: position.pendingRewards,
          rewardsEarned: position.rewardsEarned,
          lastUpdate: position.lastUpdate,
          walletBalance,
          allowance,
          gasBalance: BigInt(gasAmount),
        };
      }

      return {
        blockNumber: block.number,
        blockTime: Number(block.timestamp) * 1000,
        receivedAt: Date.now(),
        owner,
        stats: { ...stats },
        account: accountResult,
      };
    },
    refetchInterval: SNAPSHOT_INTERVAL_MS,
    retry: 1,
  });
}
