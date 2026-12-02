import { describe, expect, it } from "vitest";
import { parseConfig, type RawEnv } from "./config";

const VALID: RawEnv = {
  NEXT_PUBLIC_CHAIN_ID: "ghost-yield",
  NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:26657/",
  NEXT_PUBLIC_REST_URL: "http://127.0.0.1:1317",
  NEXT_PUBLIC_JSON_RPC_URL: "http://127.0.0.1:8545",
  NEXT_PUBLIC_MOCK_USDC: "0x4df1be74ddd03604ff9302464bcb21a120a0fc2c",
  NEXT_PUBLIC_GHOST_YIELD_VAULT: "0x9cA609EE5675212561A71c1b59dF9A813DC8C652",
  NEXT_PUBLIC_DEPLOY_BLOCK: "263",
};

function problemsFor(overrides: RawEnv): string[] {
  const result = parseConfig({ ...VALID, ...overrides });
  return result.ok ? [] : result.problems;
}

describe("parseConfig", () => {
  it("normalises a valid environment", () => {
    const result = parseConfig(VALID);
    expect(result).toEqual({
      ok: true,
      config: {
        chainId: "ghost-yield",
        rpcUrl: "http://127.0.0.1:26657",
        restUrl: "http://127.0.0.1:1317",
        jsonRpcUrl: "http://127.0.0.1:8545",
        indexerUrl: null,
        nativeDenom: "GAS",
        nativeDecimals: 18,
        gasPrice: 0.015,
        tokenAddress: "0x4dF1be74dDD03604FF9302464BCB21a120a0Fc2C",
        vaultAddress: "0x9cA609EE5675212561A71c1b59dF9A813DC8C652",
        deployBlock: 263n,
      },
    });
  });

  it("has no fallback contract addresses", () => {
    const result = parseConfig({});
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.problems).toEqual([
      "NEXT_PUBLIC_CHAIN_ID is not set.",
      "NEXT_PUBLIC_RPC_URL is not set.",
      "NEXT_PUBLIC_REST_URL is not set.",
      "NEXT_PUBLIC_JSON_RPC_URL is not set.",
      "NEXT_PUBLIC_MOCK_USDC is not set. Deploy the contracts with scripts/deploy-local.sh, which writes it for you.",
      "NEXT_PUBLIC_GHOST_YIELD_VAULT is not set. Deploy the contracts with scripts/deploy-local.sh, which writes it for you.",
    ]);
  });

  it("rejects URLs that aren't http(s)", () => {
    expect(problemsFor({ NEXT_PUBLIC_RPC_URL: "ws://127.0.0.1:26657" })).toEqual(['NEXT_PUBLIC_RPC_URL must be an http(s) URL, got "ws://127.0.0.1:26657".']);
    expect(problemsFor({ NEXT_PUBLIC_REST_URL: "not a url" })).toEqual(['NEXT_PUBLIC_REST_URL is not a valid URL: "not a url".']);
  });

  it("rejects malformed addresses", () => {
    expect(problemsFor({ NEXT_PUBLIC_GHOST_YIELD_VAULT: "0x123" })).toEqual(['NEXT_PUBLIC_GHOST_YIELD_VAULT is not a valid EVM address: "0x123".']);
  });

  it("validates the numeric settings", () => {
    expect(problemsFor({ NEXT_PUBLIC_DEPLOY_BLOCK: "12a" })).toEqual(['NEXT_PUBLIC_DEPLOY_BLOCK must be a block number, got "12a".']);
    expect(problemsFor({ NEXT_PUBLIC_DEPLOY_BLOCK: "-1" })).toHaveLength(1);
    expect(problemsFor({ NEXT_PUBLIC_GAS_PRICE: "-1" })).toEqual(['NEXT_PUBLIC_GAS_PRICE must be a non-negative number, got "-1".']);
    expect(problemsFor({ NEXT_PUBLIC_GAS_PRICE: "cheap" })).toHaveLength(1);
    expect(problemsFor({ NEXT_PUBLIC_NATIVE_DECIMALS: "37" })).toEqual(['NEXT_PUBLIC_NATIVE_DECIMALS must be a whole number from 0 to 36, got "37".']);
    expect(problemsFor({ NEXT_PUBLIC_NATIVE_DECIMALS: "1.5" })).toHaveLength(1);
  });

  it("reads the optional settings", () => {
    const result = parseConfig({
      ...VALID,
      NEXT_PUBLIC_INDEXER_URL: "http://127.0.0.1:8080/",
      NEXT_PUBLIC_NATIVE_DENOM: "umin",
      NEXT_PUBLIC_NATIVE_DECIMALS: "6",
      NEXT_PUBLIC_GAS_PRICE: "0",
    });
    expect(result.ok && result.config).toMatchObject({ indexerUrl: "http://127.0.0.1:8080", nativeDenom: "umin", nativeDecimals: 6, gasPrice: 0 });
  });
});
