import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient, AppWrapper } from "@/test/render";
import { TxProvider, useTx, type TxRequest } from "./use-tx";

const mocks = vi.hoisted(() => ({
  kit: { requestTxBlock: (() => {}) as unknown, submitTxBlock: (() => {}) as unknown },
  toast: { loading: (() => "toast") as unknown, success: (() => {}) as unknown, error: (() => {}) as unknown, info: (() => {}) as unknown },
}));
vi.mock("@initia/interwovenkit-react", () => ({ useInterwovenKit: () => mocks.kit }));
vi.mock("sonner", () => ({ toast: mocks.toast }));

const REQUEST: TxRequest = {
  label: "Depositing 5 mUSDC",
  success: "Deposited 5 mUSDC",
  messages: [{ typeUrl: "/minievm.evm.v1.MsgCall", value: { sender: "init1x" } }],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const queryClient = createTestQueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AppWrapper queryClient={queryClient}>
      <TxProvider>{children}</TxProvider>
    </AppWrapper>
  );
  return { ...renderHook(() => useTx(), { wrapper }), invalidate };
}

beforeEach(() => {
  mocks.kit = { requestTxBlock: vi.fn(), submitTxBlock: vi.fn() };
  // sonner's mock holds this object, so reset its methods in place.
  Object.assign(mocks.toast, { loading: vi.fn(() => "toast"), success: vi.fn(), error: vi.fn(), info: vi.fn() });
});

describe("TxProvider", () => {
  it("opens the drawer, waits for the block and refreshes what changed", async () => {
    (mocks.kit.requestTxBlock as ReturnType<typeof vi.fn>).mockResolvedValue({ transactionHash: "ABC", height: 42 });
    const { result, invalidate } = setup();

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.send(REQUEST);
    });

    expect(mocks.kit.requestTxBlock).toHaveBeenCalledWith({ chainId: "ghost-yield", messages: REQUEST.messages });
    expect(outcome).toEqual({ status: "confirmed", txHash: "ABC", height: 42 });
    expect(mocks.toast.loading).toHaveBeenCalledWith("Depositing 5 mUSDC", { description: "Review and approve it in the Initia drawer." });
    expect(mocks.toast.success).toHaveBeenCalledWith("Deposited 5 mUSDC", { id: "toast", description: "Included in block 42." });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([["vault-snapshot"], ["ghost-grants"], ["ghost-indexer"]]);
  });

  it("runs one transaction at a time", async () => {
    const pending = deferred<{ transactionHash: string; height: number }>();
    (mocks.kit.requestTxBlock as ReturnType<typeof vi.fn>).mockReturnValue(pending.promise);
    const { result } = setup();

    let first!: Promise<unknown>;
    act(() => {
      first = result.current.send(REQUEST);
    });
    await waitFor(() => expect(result.current.busy).toBe("Depositing 5 mUSDC"));

    let second: unknown;
    await act(async () => {
      second = await result.current.send({ ...REQUEST, label: "Withdrawing" });
    });
    expect(second).toEqual({ status: "busy" });
    expect(mocks.toast.info).toHaveBeenCalledWith("Another transaction is still in progress.", { description: "Depositing 5 mUSDC" });
    expect(mocks.kit.requestTxBlock).toHaveBeenCalledOnce();

    await act(async () => {
      pending.resolve({ transactionHash: "ABC", height: 7 });
      await first;
    });
    expect(result.current.busy).toBeNull();
  });

  it("reports a rejected prompt as a cancellation", async () => {
    (mocks.kit.requestTxBlock as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("User rejected the request."));
    const { result } = setup();
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.send(REQUEST);
    });
    expect(outcome).toEqual({ status: "cancelled" });
    expect(mocks.toast.info).toHaveBeenCalledWith("Request cancelled", { id: "toast", description: "Nothing was sent." });
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("explains a failed transaction", async () => {
    (mocks.kit.requestTxBlock as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("failed to execute message; message index: 1: Reverted"));
    const { result } = setup();
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.send(REQUEST);
    });
    expect(outcome).toMatchObject({ status: "failed", title: "The vault rejected the transaction" });
    expect(mocks.toast.error).toHaveBeenCalledWith("The vault rejected the transaction", expect.objectContaining({ id: "toast" }));
  });

  it("signs session transactions without the drawer, with a fallback fee", async () => {
    (mocks.kit.submitTxBlock as ReturnType<typeof vi.fn>).mockResolvedValue({ transactionHash: "DEF", height: 9 });
    const { result } = setup();
    await act(async () => {
      await result.current.sendWithSession(REQUEST);
    });
    expect(mocks.kit.requestTxBlock).not.toHaveBeenCalled();
    expect(mocks.kit.submitTxBlock).toHaveBeenCalledWith({
      chainId: "ghost-yield",
      messages: REQUEST.messages,
      fee: { amount: [{ denom: "GAS", amount: "9000" }], gas: "600000" },
    });
    expect(mocks.toast.loading).toHaveBeenCalledWith("Depositing 5 mUSDC", { description: "Signed by the Ghost Operator session." });
  });

  it("must be used inside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useTx())).toThrow("useTx must be used inside <TxProvider>");
  });
});
