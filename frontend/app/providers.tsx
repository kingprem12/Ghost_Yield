"use client";

import {
  type ComponentType,
  type PropsWithChildren,
  type ReactNode,
  useEffect,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  InterwovenKitProvider,
  TESTNET,
  injectStyles,
} from "@initia/interwovenkit-react";
import InterwovenKitStyles from "@initia/interwovenkit-react/styles.js";
import type { Chain } from "@initia/initia-registry-types";
import { WagmiProvider, createConfig, http } from "wagmi";
import { mainnet } from "wagmi/chains";

const InterwovenKitProviderAny = InterwovenKitProvider as ComponentType<{
  children: ReactNode;
  [key: string]: unknown;
}>;

const queryClient = new QueryClient();

const wagmiConfig = createConfig({
  chains: [mainnet],
  transports: {
    [mainnet.id]: http(),
  },
});

const chainId = process.env.NEXT_PUBLIC_CHAIN_ID ?? "ghost-yield";
const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL ?? "http://127.0.0.1:26657";
const restUrl = process.env.NEXT_PUBLIC_REST_URL ?? "http://127.0.0.1:1317";
const indexerUrl =
  process.env.NEXT_PUBLIC_INDEXER_URL ?? "http://127.0.0.1:8080";
const jsonRpcUrl =
  process.env.NEXT_PUBLIC_JSON_RPC_URL ?? "http://127.0.0.1:8545";
const nativeDenom = process.env.NEXT_PUBLIC_NATIVE_DENOM ?? "GAS";

const customChain = {
  chain_id: chainId,
  chain_name: "ghost-yield",
  pretty_name: "Ghost Yield Local",
  network_type: "testnet",
  bech32_prefix: "init",
  fees: {
    fee_tokens: [
      {
        denom: nativeDenom,
        fixed_min_gas_price: 0.015,
        low_gas_price: 0,
        average_gas_price: 0,
        high_gas_price: 0,
      },
    ],
  },
  staking: {
    staking_tokens: [{ denom: nativeDenom }],
  },
  native_assets: [
    {
      denom: nativeDenom,
      name: nativeDenom,
      symbol: nativeDenom,
      decimals: 18,
      metadata: "",
    },
  ],
  apis: {
    rpc: [{ address: rpcUrl }],
    rest: [{ address: restUrl }],
    indexer: [{ address: indexerUrl }],
    "json-rpc": [{ address: jsonRpcUrl }],
  },
  metadata: {
    is_l1: false,
    minitia: { type: "minievm", version: "1" },
  },
} as unknown as Chain;

export function Providers({ children }: PropsWithChildren) {
  useEffect(() => {
    injectStyles(InterwovenKitStyles);
  }, []);

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <InterwovenKitProviderAny
          {...TESTNET}
          defaultChainId={customChain.chain_id}
          customChain={customChain}
          customChains={[customChain]}
          enableAutoSign={true}
        >
          {children}
        </InterwovenKitProviderAny>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
