import { getAddress } from "viem";
import { parseConfig, type AppConfig } from "@/lib/config";
import type { ConnectedAccount } from "@/hooks/use-app";
import type { AccountState, VaultSnapshot, VaultStats } from "@/hooks/use-vault-snapshot";

export const E18 = 10n ** 18n;
/** The local deployment the captured fixtures in lib/__fixtures__ come from. */
export const VAULT = getAddress("0x9cA609EE5675212561A71c1b59dF9A813DC8C652");
export const TOKEN = getAddress("0x4dF1be74dDD03604FF9302464BCB21a120a0Fc2C");

const parsed = parseConfig({
  NEXT_PUBLIC_CHAIN_ID: "ghost-yield",
  NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:26657",
  NEXT_PUBLIC_REST_URL: "http://127.0.0.1:1317",
  NEXT_PUBLIC_JSON_RPC_URL: "http://127.0.0.1:8545",
  NEXT_PUBLIC_INDEXER_URL: "http://127.0.0.1:8080",
  NEXT_PUBLIC_MOCK_USDC: TOKEN,
  NEXT_PUBLIC_GHOST_YIELD_VAULT: VAULT,
  NEXT_PUBLIC_DEPLOY_BLOCK: "263",
});
if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
export const testConfig: AppConfig = parsed.config;

/** The depositor in indexer-txs-by-session-key.json, in both encodings (same 20 bytes). */
export const testAccount: ConnectedAccount = {
  initiaAddress: "init1e2mz4ldwgvplhele3adhf9dtnzz63j35ka48kx",
  evmAddress: getAddress("0xcab62afdae4303fbe7f98f5b7495ab9885a8ca34"),
};

export function makeStats(overrides: Partial<VaultStats> = {}): VaultStats {
  return {
    totalPrincipal: 20_000n * E18,
    rewardReserve: 999_999n * E18,
    accruedRewards: 0n,
    unallocatedRewards: 999_999n * E18,
    totalRewardsDistributed: 0n,
    assetBalance: 1_019_999n * E18,
    aprBps: 1200n,
    rewardsPerSecond: 76_103_500_761_035n,
    runwaySeconds: 13_140_000_000n,
    lastAccrualTime: 1_796_000_000n,
    paused: false,
    ...overrides,
  };
}

export function makeAccountState(overrides: Partial<AccountState> = {}): AccountState {
  return {
    principal: 0n,
    pendingRewards: 0n,
    rewardsEarned: 0n,
    lastUpdate: 0n,
    walletBalance: 0n,
    allowance: 0n,
    gasBalance: 10n * E18,
    ...overrides,
  };
}

export function makeSnapshot(options: { stats?: Partial<VaultStats>; account?: Partial<AccountState> | null } = {}): VaultSnapshot {
  return {
    blockNumber: 2_300n,
    blockTime: Date.UTC(2026, 11, 2, 11, 0, 0),
    receivedAt: Date.UTC(2026, 11, 2, 11, 0, 0),
    owner: getAddress("0x5e9f38461ce4aa0b03c64ed199996112e0712da2"),
    stats: makeStats(options.stats),
    account: options.account === null ? null : makeAccountState(options.account ?? {}),
  };
}
