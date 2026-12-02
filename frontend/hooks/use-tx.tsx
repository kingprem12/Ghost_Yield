"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useInterwovenKit } from "@initia/interwovenkit-react";
import { toast } from "sonner";
import { describeTxError } from "@/lib/tx-errors";
import { useApp } from "./use-app";

export type TxMessage = { typeUrl: string; value: unknown };

export type TxRequest = {
  /** Shown while the transaction is pending, e.g. "Depositing 100 mUSDC". */
  label: string;
  /** Shown once it is in a block, e.g. "Deposited 100 mUSDC". */
  success: string;
  messages: TxMessage[];
};

export type TxOutcome =
  | { status: "confirmed"; txHash: string; height: number }
  | { status: "cancelled" }
  | { status: "failed"; title: string; detail?: string }
  | { status: "busy" };

type TxContextValue = {
  /** Label of the transaction in flight, if any. One at a time avoids sequence mismatches. */
  busy: string | null;
  /** Opens InterwovenKit's confirmation drawer, then waits for the transaction to be in a block. */
  send: (request: TxRequest) => Promise<TxOutcome>;
  /**
   * Signs without the drawer. With an active Ghost Operator session InterwovenKit signs with
   * the session key (every message must be a granted MsgCall). Only the Ghost Operator uses this.
   */
  sendWithSession: (request: TxRequest) => Promise<TxOutcome>;
};

const TxContext = createContext<TxContextValue | null>(null);

// Generous fixed limit for the fee field. With an active session InterwovenKit re-simulates and
// replaces this fee; it is only used as written if signing falls back to the wallet.
const SESSION_GAS_LIMIT = 600_000;

export function TxProvider({ children }: { children: ReactNode }) {
  const { requestTxBlock, submitTxBlock } = useInterwovenKit();
  const { config } = useApp();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["vault-snapshot"] });
    void queryClient.invalidateQueries({ queryKey: ["ghost-grants"] });
    void queryClient.invalidateQueries({ queryKey: ["ghost-indexer"] });
  }, [queryClient]);

  const execute = useCallback(
    async (request: TxRequest, mode: "drawer" | "session"): Promise<TxOutcome> => {
      if (busyRef.current) {
        if (mode === "drawer") toast.info("Another transaction is still in progress.", { description: busyRef.current });
        return { status: "busy" };
      }
      busyRef.current = request.label;
      setBusy(request.label);
      const toastId = toast.loading(request.label, {
        description: mode === "drawer" ? "Review and approve it in the Initia drawer." : "Signed by the Ghost Operator session.",
      });
      try {
        const result =
          mode === "drawer"
            ? await requestTxBlock({ chainId: config.chainId, messages: request.messages })
            : await submitTxBlock({
                chainId: config.chainId,
                messages: request.messages,
                fee: {
                  amount: [{ denom: config.nativeDenom, amount: String(Math.ceil(SESSION_GAS_LIMIT * config.gasPrice)) }],
                  gas: String(SESSION_GAS_LIMIT),
                },
              });
        toast.success(request.success, { id: toastId, description: `Included in block ${result.height.toLocaleString("en-US")}.` });
        refresh();
        return { status: "confirmed", txHash: result.transactionHash, height: result.height };
      } catch (error) {
        const info = describeTxError(error);
        if (info.kind === "cancelled") {
          toast.info(info.title, { id: toastId, description: info.detail });
          return { status: "cancelled" };
        }
        toast.error(info.title, { id: toastId, description: info.detail });
        refresh();
        return { status: "failed", title: info.title, detail: info.detail };
      } finally {
        busyRef.current = null;
        setBusy(null);
      }
    },
    [config.chainId, config.gasPrice, config.nativeDenom, refresh, requestTxBlock, submitTxBlock],
  );

  const value = useMemo<TxContextValue>(
    () => ({
      busy,
      send: (request) => execute(request, "drawer"),
      sendWithSession: (request) => execute(request, "session"),
    }),
    [busy, execute],
  );

  return <TxContext.Provider value={value}>{children}</TxContext.Provider>;
}

export function useTx(): TxContextValue {
  const value = useContext(TxContext);
  if (!value) throw new Error("useTx must be used inside <TxProvider>");
  return value;
}
