"use client";

import { useEffect, useState, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { InterwovenKitProvider, TESTNET, injectStyles } from "@initia/interwovenkit-react";
import InterwovenKitStyles from "@initia/interwovenkit-react/styles.js";
import type { Chain } from "@initia/initia-registry-types";
import { WagmiProvider, createConfig, http } from "wagmi";
import { mainnet } from "wagmi/chains";
import type { AppConfig } from "@/lib/config";
import { configResult } from "@/lib/config";
import { AppProvider } from "@/hooks/use-app";
import { TxProvider } from "@/hooks/use-tx";
import { ConfigProblems } from "@/components/config-problems";

// InterwovenKit signs Cosmos transactions with an EVM wallet through wagmi. The wagmi chain is
// only used for the wallet connection; transactions go to the rollup configured below.
const wagmiConfig = createConfig({
  chains: [mainnet],
  transports: { [mainnet.id]: http() },
});

/** Registry entry for the local rollup, so InterwovenKit can sign and broadcast to it. */
function toRegistryChain(config: AppConfig): Chain {
  return {
    chain_id: config.chainId,
    chain_name: config.chainId,
    pretty_name: "Ghost Yield Local",
    network_type: "testnet",
    bech32_prefix: "init",
    fees: {
      fee_tokens: [
        {
          denom: config.nativeDenom,
          fixed_min_gas_price: config.gasPrice,
          low_gas_price: config.gasPrice,
          average_gas_price: config.gasPrice,
          high_gas_price: config.gasPrice,
        },
      ],
    },
    staking: { staking_tokens: [{ denom: config.nativeDenom }] },
    apis: {
      rpc: [{ address: config.rpcUrl }],
      rest: [{ address: config.restUrl }],
      ...(config.indexerUrl ? { indexer: [{ address: config.indexerUrl }] } : {}),
      "json-rpc": [{ address: config.jsonRpcUrl }],
    },
    // InterwovenKit takes symbols and decimals from here; without it, fees show as bare base units.
    metadata: { is_l1: false, assetlist: "/assetlist.json", minitia: { type: "minievm", version: "1" } },
  } satisfies Chain;
}

export function Providers({ children }: PropsWithChildren) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } }),
  );

  useEffect(() => {
    injectStyles(InterwovenKitStyles);
  }, []);

  if (!configResult.ok) return <ConfigProblems problems={configResult.problems} />;
  const config = configResult.config;
  const chain = toRegistryChain(config);

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <InterwovenKitProvider
          {...TESTNET}
          defaultChainId={config.chainId}
          customChain={chain}
          // Ghost Operator sessions get a minievm CallAuthorization for the vault only, so the
          // chain rejects anything the session key signs for another contract (tokens, GAS's
          // ERC-20). Without this, InterwovenKit grants MsgCall on every contract.
          autoSignGrantPolicy={{ [config.chainId]: { authorization: { kind: "evm", contracts: [config.vaultAddress] } } }}
          // Keep the session key in memory only. InterwovenKit's default persists it in browser
          // storage ("Stay connected"); a reload here ends the key, and its grant simply expires.
          autoSignStorage="memory"
          theme="light"
        >
          <AppProvider config={config}>
            <TxProvider>{children}</TxProvider>
          </AppProvider>
        </InterwovenKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
