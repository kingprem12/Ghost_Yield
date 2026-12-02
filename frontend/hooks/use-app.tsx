"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useInterwovenKit } from "@initia/interwovenkit-react";
import { getAddress, type Address } from "viem";
import type { AppConfig } from "@/lib/config";
import { createReadClient, type ReadClient } from "@/lib/clients";

type AppContextValue = { config: AppConfig; client: ReadClient };

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ config, children }: { config: AppConfig; children: ReactNode }) {
  const value = useMemo(() => ({ config, client: createReadClient(config.jsonRpcUrl) }), [config]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside <AppProvider>");
  return value;
}

export type ConnectedAccount = {
  /** init1... address: the Cosmos signer and the authz granter. */
  initiaAddress: string;
  /** The same 20 bytes as an EVM address: msg.sender inside the vault. */
  evmAddress: Address;
};

/** The connected account in both encodings, or null when no wallet is connected. */
export function useAccount(): ConnectedAccount | null {
  const { initiaAddress, hexAddress, isConnected } = useInterwovenKit();
  return useMemo(() => {
    if (!isConnected || !initiaAddress || !hexAddress) return null;
    return { initiaAddress, evmAddress: getAddress(hexAddress) };
  }, [initiaAddress, hexAddress, isConnected]);
}
