"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { decodeVaultLogs, type LedgerEntry } from "@/lib/ledger";
import type { ReadClient } from "@/lib/clients";
import { useApp } from "./use-app";

export type Ledger = { entries: LedgerEntry[]; scannedTo: bigint };

const LOG_CHUNK = 50_000n;

// Blocks are final on CometBFT (no reorgs), so scanned ranges never need to be re-read.
const cache = new Map<string, Ledger>();

export async function fetchLedger(client: ReadClient, vault: Address, deployBlock: bigint, toBlock: bigint): Promise<Ledger> {
  const key = vault.toLowerCase();
  const previous = cache.get(key) ?? { entries: [], scannedTo: deployBlock - 1n };
  if (toBlock <= previous.scannedTo) return previous;

  const logs = [];
  for (let from = previous.scannedTo + 1n; from <= toBlock; from += LOG_CHUNK) {
    const to = from + LOG_CHUNK - 1n < toBlock ? from + LOG_CHUNK - 1n : toBlock;
    logs.push(...(await client.getLogs({ address: vault, fromBlock: from, toBlock: to })));
  }

  const decoded = decodeVaultLogs(logs);
  const blockNumbers = [...new Set(decoded.map((entry) => entry.blockNumber))];
  const blocks = await Promise.all(blockNumbers.map((blockNumber) => client.getBlock({ blockNumber })));
  const times = new Map(blocks.map((block) => [block.number, Number(block.timestamp) * 1000]));

  const next: Ledger = {
    entries: [...previous.entries, ...decoded.map((entry) => ({ ...entry, time: times.get(entry.blockNumber) ?? 0 }))],
    scannedTo: toBlock,
  };
  cache.set(key, next);
  return next;
}

/** Every vault event from the deployment block up to `headBlock`, with block times. */
export function useLedger(headBlock: bigint | undefined) {
  const { config, client } = useApp();
  return useQuery({
    queryKey: ["ledger", config.vaultAddress, headBlock?.toString() ?? "none"],
    queryFn: () => fetchLedger(client, config.vaultAddress, config.deployBlock, headBlock ?? 0n),
    enabled: headBlock !== undefined,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    retry: 1,
  });
}
