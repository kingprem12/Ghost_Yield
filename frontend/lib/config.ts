import { getAddress, isAddress, type Address } from "viem";

export type AppConfig = {
  chainId: string;
  rpcUrl: string;
  restUrl: string;
  jsonRpcUrl: string;
  /** Optional: rollytics indexer. Without it the Ghost Operator activity feed is unavailable. */
  indexerUrl: string | null;
  nativeDenom: string;
  /** Decimals of the native denom, as the chain's bank metadata reports them (GAS: 18). */
  nativeDecimals: number;
  /** Gas price used for fees, in native base units per unit of gas. */
  gasPrice: number;
  tokenAddress: Address;
  vaultAddress: Address;
  /** First block to scan for vault events. 0 scans the whole chain. */
  deployBlock: bigint;
};

export type ConfigResult =
  | { ok: true; config: AppConfig }
  | { ok: false; problems: string[] };

export type RawEnv = Record<string, string | undefined>;

function readUrl(env: RawEnv, key: string, problems: string[], required: boolean): string | null {
  const value = env[key]?.trim();
  if (!value) {
    if (required) problems.push(`${key} is not set.`);
    return null;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      problems.push(`${key} must be an http(s) URL, got "${value}".`);
      return null;
    }
    return value.replace(/\/+$/, "");
  } catch {
    problems.push(`${key} is not a valid URL: "${value}".`);
    return null;
  }
}

function readAddress(env: RawEnv, key: string, problems: string[]): Address | null {
  const value = env[key]?.trim();
  if (!value) {
    problems.push(`${key} is not set. Deploy the contracts with scripts/deploy-local.sh, which writes it for you.`);
    return null;
  }
  if (!isAddress(value, { strict: false })) {
    problems.push(`${key} is not a valid EVM address: "${value}".`);
    return null;
  }
  return getAddress(value);
}

/**
 * Validates the public environment. There are deliberately no fallback contract addresses:
 * a stale default would silently point the app at a contract from another deployment.
 */
export function parseConfig(env: RawEnv): ConfigResult {
  const problems: string[] = [];

  const chainId = env.NEXT_PUBLIC_CHAIN_ID?.trim() ?? "";
  if (!chainId) problems.push("NEXT_PUBLIC_CHAIN_ID is not set.");

  const rpcUrl = readUrl(env, "NEXT_PUBLIC_RPC_URL", problems, true);
  const restUrl = readUrl(env, "NEXT_PUBLIC_REST_URL", problems, true);
  const jsonRpcUrl = readUrl(env, "NEXT_PUBLIC_JSON_RPC_URL", problems, true);
  const indexerUrl = readUrl(env, "NEXT_PUBLIC_INDEXER_URL", problems, false);
  const tokenAddress = readAddress(env, "NEXT_PUBLIC_MOCK_USDC", problems);
  const vaultAddress = readAddress(env, "NEXT_PUBLIC_GHOST_YIELD_VAULT", problems);

  const nativeDenom = env.NEXT_PUBLIC_NATIVE_DENOM?.trim() || "GAS";
  const nativeDecimalsRaw = env.NEXT_PUBLIC_NATIVE_DECIMALS?.trim() || "18";
  const nativeDecimals = Number(nativeDecimalsRaw);
  if (!/^\d+$/.test(nativeDecimalsRaw) || nativeDecimals > 36) {
    problems.push(`NEXT_PUBLIC_NATIVE_DECIMALS must be a whole number from 0 to 36, got "${nativeDecimalsRaw}".`);
  }

  const gasPriceRaw = env.NEXT_PUBLIC_GAS_PRICE?.trim() || "0.015";
  const gasPrice = Number(gasPriceRaw);
  if (!Number.isFinite(gasPrice) || gasPrice < 0) {
    problems.push(`NEXT_PUBLIC_GAS_PRICE must be a non-negative number, got "${gasPriceRaw}".`);
  }

  const deployBlockRaw = env.NEXT_PUBLIC_DEPLOY_BLOCK?.trim() || "0";
  let deployBlock = 0n;
  if (/^\d+$/.test(deployBlockRaw)) {
    deployBlock = BigInt(deployBlockRaw);
  } else {
    problems.push(`NEXT_PUBLIC_DEPLOY_BLOCK must be a block number, got "${deployBlockRaw}".`);
  }

  if (problems.length > 0 || !rpcUrl || !restUrl || !jsonRpcUrl || !tokenAddress || !vaultAddress) {
    return { ok: false, problems };
  }

  return {
    ok: true,
    config: {
      chainId,
      rpcUrl,
      restUrl,
      jsonRpcUrl,
      indexerUrl,
      nativeDenom,
      nativeDecimals,
      gasPrice,
      tokenAddress,
      vaultAddress,
      deployBlock,
    },
  };
}

// Next.js only inlines NEXT_PUBLIC_* variables that are read with a literal property access,
// so each one is listed here instead of passing process.env through.
export const configResult = parseConfig({
  NEXT_PUBLIC_CHAIN_ID: process.env.NEXT_PUBLIC_CHAIN_ID,
  NEXT_PUBLIC_RPC_URL: process.env.NEXT_PUBLIC_RPC_URL,
  NEXT_PUBLIC_REST_URL: process.env.NEXT_PUBLIC_REST_URL,
  NEXT_PUBLIC_JSON_RPC_URL: process.env.NEXT_PUBLIC_JSON_RPC_URL,
  NEXT_PUBLIC_INDEXER_URL: process.env.NEXT_PUBLIC_INDEXER_URL,
  NEXT_PUBLIC_NATIVE_DENOM: process.env.NEXT_PUBLIC_NATIVE_DENOM,
  NEXT_PUBLIC_NATIVE_DECIMALS: process.env.NEXT_PUBLIC_NATIVE_DECIMALS,
  NEXT_PUBLIC_GAS_PRICE: process.env.NEXT_PUBLIC_GAS_PRICE,
  NEXT_PUBLIC_MOCK_USDC: process.env.NEXT_PUBLIC_MOCK_USDC,
  NEXT_PUBLIC_GHOST_YIELD_VAULT: process.env.NEXT_PUBLIC_GHOST_YIELD_VAULT,
  NEXT_PUBLIC_DEPLOY_BLOCK: process.env.NEXT_PUBLIC_DEPLOY_BLOCK,
});
