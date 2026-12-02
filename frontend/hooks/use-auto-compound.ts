"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { formatTokenAuto, TOKEN_SYMBOL } from "@/lib/amounts";
import { msgCall, vaultCalldata } from "@/lib/msgs";
import { validateCompound } from "@/lib/validation";
import { useApp, type ConnectedAccount } from "./use-app";
import { useTx } from "./use-tx";
import { snapshotQueryKey, type VaultSnapshot } from "./use-vault-snapshot";

export const AUTO_COMPOUND_INTERVALS = [
  { value: "60000", label: "Every minute" },
  { value: "300000", label: "Every 5 min" },
  { value: "900000", label: "Every 15 min" },
] as const;

/** Rewards below this aren't worth a transaction. */
export const AUTO_COMPOUND_MIN_REWARD = 10n ** 14n; // 0.0001 mUSDC

export type AutoCompoundRun = {
  at: number;
  outcome: "compounded" | "skipped" | "failed" | "stopped";
  message: string;
  height?: number;
};

/**
 * Opt-in auto-compounding while this tab is open. Each run re-reads the latest snapshot,
 * applies the same pre-flight checks as the Compound button, and signs with the session key
 * (no drawer, no wallet pop-up). It never runs without an active session, and it stops itself
 * if InterwovenKit falls back to asking the wallet, so it can't nag the user in the background.
 */
export function useAutoCompound(account: ConnectedAccount | null, sessionActive: boolean) {
  const { config } = useApp();
  const { sendWithSession } = useTx();
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(false);
  const [intervalMs, setIntervalMs] = useState(60_000);
  const [runs, setRuns] = useState<AutoCompoundRun[]>([]);
  const [nextRunAt, setNextRunAt] = useState<number | null>(null);
  const sendRef = useRef(sendWithSession);

  useEffect(() => {
    sendRef.current = sendWithSession;
  }, [sendWithSession]);

  const running = enabled && sessionActive && account !== null;

  useEffect(() => {
    if (!running || !account) return;
    let cancelled = false;
    let timer: number | undefined;
    const record = (run: AutoCompoundRun) => setRuns((previous) => [run, ...previous].slice(0, 12));

    const tick = async () => {
      const snapshot = queryClient.getQueryData<VaultSnapshot>(snapshotQueryKey(config.vaultAddress, account.evmAddress));
      const state = snapshot?.account;
      if (snapshot && state) {
        const verdict = validateCompound({ pending: state.pendingRewards, paused: snapshot.stats.paused, gasBalance: state.gasBalance });
        if (!verdict.ok) {
          record({ at: Date.now(), outcome: "skipped", message: verdict.message });
        } else if (state.pendingRewards < AUTO_COMPOUND_MIN_REWARD) {
          record({ at: Date.now(), outcome: "skipped", message: `Waiting: pending rewards are below ${formatTokenAuto(AUTO_COMPOUND_MIN_REWARD)} ${TOKEN_SYMBOL}.` });
        } else {
          const expected = formatTokenAuto(state.pendingRewards);
          const outcome = await sendRef.current({
            label: "Ghost Operator is compounding",
            success: `Ghost Operator compounded about ${expected} ${TOKEN_SYMBOL}`,
            messages: [msgCall(account.initiaAddress, config.vaultAddress, vaultCalldata.compound(account.evmAddress))],
          });
          if (cancelled) return;
          if (outcome.status === "confirmed") {
            record({ at: Date.now(), outcome: "compounded", message: `Compounded about ${expected} ${TOKEN_SYMBOL}.`, height: outcome.height });
          } else if (outcome.status === "busy") {
            record({ at: Date.now(), outcome: "skipped", message: "Another transaction was in progress." });
          } else if (outcome.status === "cancelled") {
            // Only possible if InterwovenKit fell back to the wallet: stop rather than ask again.
            record({ at: Date.now(), outcome: "stopped", message: "Stopped: the session key couldn’t sign, so the wallet was asked instead." });
            setEnabled(false);
            return;
          } else {
            record({ at: Date.now(), outcome: "failed", message: outcome.title });
          }
        }
      }
      if (cancelled) return;
      setNextRunAt(Date.now() + intervalMs);
      timer = window.setTimeout(() => void tick(), intervalMs);
    };

    // The first run happens straight away, while the user is looking at the switch they flipped.
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setNextRunAt(null);
    };
  }, [running, account, intervalMs, config.vaultAddress, queryClient]);

  return { enabled, setEnabled, intervalMs, setIntervalMs, runs, nextRunAt: running ? nextRunAt : null, running };
}
