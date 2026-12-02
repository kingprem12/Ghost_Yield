import { createPublicClient, http } from "viem";

/**
 * Read-only client for the rollup's JSON-RPC. Concurrent calls are sent as one JSON-RPC
 * batch, so a dashboard refresh costs a single HTTP request. No chain object is needed:
 * reads never depend on the EVM chain id.
 */
export function createReadClient(jsonRpcUrl: string) {
  return createPublicClient({
    transport: http(jsonRpcUrl, { batch: { wait: 16, batchSize: 100 }, retryCount: 1, timeout: 10_000 }),
  });
}

export type ReadClient = ReturnType<typeof createReadClient>;

/** GET a JSON document; throws with the status on non-2xx so react-query surfaces it. */
export async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal, headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} from ${new URL(url).pathname}`);
  return response.json();
}
