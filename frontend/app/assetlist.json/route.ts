import type { AssetList } from "@initia/initia-registry-types";
import { configResult } from "@/lib/config";

// InterwovenKit reads token symbols and decimals from the registry asset list named in
// chain.metadata.assetlist. A local rollup isn't in the Initia registry, so the app serves the
// entry itself. It mirrors the chain's own bank metadata for the native denom
// (GET /cosmos/bank/v1beta1/denoms_metadata/GAS reports one unit, "GAS", exponent 18).
export const dynamic = "force-static";

export function GET() {
  if (!configResult.ok) return Response.json({ chain_name: "", assets: [] } satisfies AssetList);
  const { chainId, nativeDenom, nativeDecimals } = configResult.config;
  return Response.json({
    chain_name: chainId,
    assets: [
      {
        base: nativeDenom,
        display: nativeDenom,
        name: nativeDenom,
        symbol: nativeDenom,
        type_asset: "sdk.coin",
        denom_units: [{ denom: nativeDenom, exponent: nativeDecimals }],
      },
    ],
  } satisfies AssetList);
}
