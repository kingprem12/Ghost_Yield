import { act, renderHook } from "@testing-library/react";
import { decodeFunctionData } from "viem";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ghostYieldVaultAbi } from "@/lib/abi/ghost-yield-vault";
import { E18, makeSnapshot, testAccount, testConfig } from "@/test/fixtures";
import { AppWrapper, createTestQueryClient } from "@/test/render";
import { AUTO_COMPOUND_MIN_REWARD, useAutoCompound } from "./use-auto-compound";
import { snapshotQueryKey } from "./use-vault-snapshot";

const mocks = vi.hoisted(() => ({
  tx: { busy: null as string | null, send: (() => {}) as unknown, sendWithSession: (() => {}) as unknown },
}));
vi.mock("@/hooks/use-tx", () => ({ useTx: () => mocks.tx }));
vi.mock("@initia/interwovenkit-react", () => ({ useInterwovenKit: () => ({}) }));

type Outcome = { status: "confirmed"; txHash: string; height: number } | { status: "cancelled" } | { status: "busy" } | { status: "failed"; title: string };
let sendWithSession: ReturnType<typeof vi.fn<(request: { messages: { value: { input: `0x${string}` } }[] }) => Promise<Outcome>>>;

function setup(pendingRewards: bigint, options: { sessionActive?: boolean } = {}) {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(
    snapshotQueryKey(testConfig.vaultAddress, testAccount.evmAddress),
    makeSnapshot({ account: { principal: 10_000n * E18, pendingRewards } }),
  );
  const wrapper = ({ children }: { children: ReactNode }) => <AppWrapper queryClient={queryClient}>{children}</AppWrapper>;
  return renderHook(({ active }) => useAutoCompound(testAccount, active), { wrapper, initialProps: { active: options.sessionActive ?? true } });
}

async function enable(result: { current: ReturnType<typeof useAutoCompound> }) {
  await act(async () => {
    result.current.setEnabled(true);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 2, 11, 0, 0) });
  sendWithSession = vi.fn(async () => ({ status: "confirmed" as const, txHash: "ABC", height: 2291 }));
  mocks.tx = { busy: null, send: vi.fn(), sendWithSession };
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useAutoCompound", () => {
  it("compounds straight away, then on every interval, with the session key", async () => {
    const { result } = setup(152n * 10n ** 12n);
    await enable(result);

    expect(sendWithSession).toHaveBeenCalledOnce();
    const call = sendWithSession.mock.calls[0][0];
    expect(decodeFunctionData({ abi: ghostYieldVaultAbi, data: call.messages[0].value.input })).toEqual({ functionName: "compound", args: [testAccount.evmAddress] });
    expect(result.current.runs[0]).toMatchObject({ outcome: "compounded", message: "Compounded about 0.000152 mUSDC.", height: 2291 });
    expect(result.current.nextRunAt).toBe(Date.now() + 60_000);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(sendWithSession).toHaveBeenCalledTimes(2);
  });

  it("waits while rewards are too small to be worth a transaction", async () => {
    const { result } = setup(AUTO_COMPOUND_MIN_REWARD - 1n);
    await enable(result);
    expect(sendWithSession).not.toHaveBeenCalled();
    expect(result.current.runs[0]).toMatchObject({ outcome: "skipped", message: "Waiting: pending rewards are below 0.0001 mUSDC." });
  });

  it("never runs without an active session", async () => {
    const { result, rerender } = setup(E18, { sessionActive: false });
    await enable(result);
    expect(result.current.running).toBe(false);
    expect(sendWithSession).not.toHaveBeenCalled();

    rerender({ active: true });
    await act(async () => {});
    expect(sendWithSession).toHaveBeenCalledOnce();
  });

  it("stops itself if signing falls back to the wallet", async () => {
    sendWithSession.mockResolvedValue({ status: "cancelled" });
    const { result } = setup(E18);
    await enable(result);
    expect(result.current.enabled).toBe(false);
    expect(result.current.runs[0]).toMatchObject({ outcome: "stopped" });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });
    expect(sendWithSession).toHaveBeenCalledOnce();
  });

  it("records a failure and keeps the schedule", async () => {
    sendWithSession.mockResolvedValue({ status: "failed", title: "The vault rejected the transaction" });
    const { result } = setup(E18);
    await enable(result);
    expect(result.current.runs[0]).toMatchObject({ outcome: "failed", message: "The vault rejected the transaction" });
    expect(result.current.nextRunAt).not.toBeNull();
  });
});
