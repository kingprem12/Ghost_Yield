import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";
import { AccAddress } from "@initia/initia.js";
import { createPublicClient, erc20Abi, getAddress, http, type Address } from "viem";
import { ghostYieldVaultAbi } from "../../lib/abi/ghost-yield-vault";

loadEnvConfig(join(__dirname, "..", ".."));

export const env = {
  restUrl: required("NEXT_PUBLIC_REST_URL"),
  jsonRpcUrl: required("NEXT_PUBLIC_JSON_RPC_URL"),
  vault: getAddress(required("NEXT_PUBLIC_GHOST_YIELD_VAULT")),
  token: getAddress(required("NEXT_PUBLIC_MOCK_USDC")),
};

function required(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set. Run scripts/deploy-local.sh first.`);
  return value;
}

export const client = createPublicClient({ transport: http(env.jsonRpcUrl) });
const repoRoot = join(__dirname, "..", "..", "..");

export function toBech32(address: Address): string {
  return AccAddress.fromHex(address);
}

/** Sends native GAS from the funder key in the local test keyring (scripts/lib.sh `tx`). */
export function fundWithGas(address: Address, wholeGas: number) {
  const recipient = toBech32(address);
  const funder = process.env.E2E_FUNDER_KEY ?? "operator";
  execFileSync(
    "bash",
    ["-c", `source scripts/lib.sh && tx "$1" bank send "$1" "$2" "$3"`, "fund", funder, recipient, `${wholeGas}000000000000000000GAS`],
    { cwd: repoRoot, stdio: "pipe" },
  );
}

export async function readPosition(user: Address) {
  const [position, wallet, allowance] = await Promise.all([
    client.readContract({ address: env.vault, abi: ghostYieldVaultAbi, functionName: "getPosition", args: [user] }),
    client.readContract({ address: env.token, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
    client.readContract({ address: env.token, abi: erc20Abi, functionName: "allowance", args: [user, env.vault] }),
  ]);
  return { ...position, wallet, allowance };
}

export async function readGrants(granter: string) {
  const response = await fetch(`${env.restUrl}/cosmos/authz/v1beta1/grants/granter/${granter}`);
  return (await response.json()) as { grants: { grantee: string; authorization: Record<string, unknown>; expiration: string | null }[] };
}

export async function readAllowances(granter: string) {
  const response = await fetch(`${env.restUrl}/cosmos/feegrant/v1beta1/issued/${granter}`);
  return (await response.json()) as { allowances: { grantee: string }[] };
}
