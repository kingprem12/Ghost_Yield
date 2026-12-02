import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeFunctionData } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ghostYieldVaultAbi } from "@/lib/abi/ghost-yield-vault";
import { mockUsdcAbi } from "@/lib/abi/mock-usdc";
import { NO_GAS_MESSAGE } from "@/lib/validation";
import type { TxRequest } from "@/hooks/use-tx";
import { E18, makeSnapshot, testAccount, TOKEN, VAULT } from "@/test/fixtures";
import { renderWithApp } from "@/test/render";
import { ActionPanel } from "./action-panel";

const { tx, kit } = vi.hoisted(() => ({
  tx: { busy: null as string | null, send: (() => {}) as unknown, sendWithSession: (() => {}) as unknown },
  kit: { openConnect: (() => {}) as unknown },
}));
vi.mock("@/hooks/use-tx", () => ({ useTx: () => tx }));
vi.mock("@initia/interwovenkit-react", () => ({ useInterwovenKit: () => kit }));

let send: ReturnType<typeof vi.fn<(request: TxRequest) => Promise<unknown>>>;

beforeEach(() => {
  send = vi.fn(async () => ({ status: "confirmed", txHash: "0xabc", height: 42 }));
  tx.send = send;
  tx.busy = null;
  kit.openConnect = vi.fn();
});

const sentRequest = (call = 0) => send.mock.calls[call][0];

function decodeCall(message: TxRequest["messages"][number]) {
  const { sender, contractAddr, input } = message.value as { sender: string; contractAddr: string; input: `0x${string}` };
  const abi = contractAddr === VAULT ? ghostYieldVaultAbi : mockUsdcAbi;
  return { sender, contractAddr, ...decodeFunctionData({ abi, data: input }) };
}

function renderPanel(snapshot = makeSnapshot({ account: { walletBalance: 500n * E18 } }), account: typeof testAccount | null = testAccount) {
  return renderWithApp(<ActionPanel account={account} snapshot={snapshot} />);
}

describe("ActionPanel", () => {
  it("asks for a wallet before anything else", async () => {
    renderPanel(makeSnapshot({ account: null }), null);
    await userEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    expect(kit.openConnect).toHaveBeenCalledOnce();
  });

  it("shows a placeholder until the balances load", () => {
    renderPanel(makeSnapshot({ account: null }));
    expect(screen.getByLabelText("Loading balances")).toHaveAttribute("aria-busy", "true");
  });

  it("approves the exact amount and deposits in one transaction", async () => {
    const user = userEvent.setup();
    renderPanel();
    const field = screen.getByLabelText("Amount to deposit");
    await user.type(field, "250.5");

    expect(screen.getByText("Exact amount, same transaction")).toBeVisible();
    expect(screen.getByText("250.50 mUSDC")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Approve and deposit" }));

    const request = sentRequest();
    expect(request.label).toBe("Depositing 250.5 mUSDC");
    expect(request.messages.map(decodeCall)).toEqual([
      { sender: testAccount.initiaAddress, contractAddr: TOKEN, functionName: "approve", args: [VAULT, 2505n * 10n ** 17n] },
      { sender: testAccount.initiaAddress, contractAddr: VAULT, functionName: "deposit", args: [2505n * 10n ** 17n] },
    ]);
    expect(field).toHaveValue("");
  });

  it("skips the approval when the allowance already covers the deposit", async () => {
    const user = userEvent.setup();
    renderPanel(makeSnapshot({ account: { walletBalance: 500n * E18, allowance: 1_000n * E18 } }));
    await user.type(screen.getByLabelText("Amount to deposit"), "100");
    expect(screen.getByText("Not needed")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Deposit" }));
    expect(sentRequest().messages.map(decodeCall).map((call) => call.functionName)).toEqual(["deposit"]);
  });

  it("explains a rejected amount before anything is signed", async () => {
    const user = userEvent.setup();
    renderPanel();
    const field = screen.getByLabelText("Amount to deposit");
    expect(screen.queryByRole("alert")).toBeNull();

    await user.type(field, "600");
    expect(screen.getByRole("alert")).toHaveTextContent("You have 500.00 mUSDC in your wallet.");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Approve and deposit" })).toBeDisabled();

    await user.clear(field);
    await user.type(field, "1,0");
    expect(screen.getByRole("alert")).toHaveTextContent("Use digits and one decimal point, without commas or signs.");
    expect(send).not.toHaveBeenCalled();
  });

  it("fills in the wallet balance exactly with Max", async () => {
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Use the maximum: 500.00 mUSDC" }));
    expect(screen.getByLabelText("Amount to deposit")).toHaveValue("500");
  });

  it("says straight away when the account can't pay fees", () => {
    renderPanel(makeSnapshot({ account: { walletBalance: 500n * E18, gasBalance: 0n } }));
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toContain(NO_GAS_MESSAGE);
  });

  it("announces a pause, blocks deposits and still allows withdrawals", async () => {
    const user = userEvent.setup();
    renderPanel(makeSnapshot({ stats: { paused: true }, account: { walletBalance: 500n * E18, principal: 100n * E18 } }));
    expect(screen.getByText("The vault owner has paused deposits and compounding")).toBeVisible();
    await user.type(screen.getByLabelText("Amount to deposit"), "10");
    expect(screen.getByRole("button", { name: "Approve and deposit" })).toBeDisabled();

    await user.click(screen.getByRole("tab", { name: "withdraw" }));
    await user.type(screen.getByLabelText("Amount to withdraw"), "10");
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeEnabled();
  });

  it("withdraws a partial amount", async () => {
    const user = userEvent.setup();
    renderPanel(makeSnapshot({ account: { principal: 100n * E18, pendingRewards: E18 } }));
    await user.click(screen.getByRole("tab", { name: "withdraw" }));
    await user.type(screen.getByLabelText("Amount to withdraw"), "40");
    expect(screen.getByText("61.00 mUSDC")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(sentRequest().messages.map(decodeCall)).toEqual([
      { sender: testAccount.initiaAddress, contractAddr: VAULT, functionName: "withdraw", args: [40n * E18] },
    ]);
  });

  it("uses withdrawAll for Max so rewards accrued meanwhile aren't left behind", async () => {
    const user = userEvent.setup();
    renderPanel(makeSnapshot({ account: { principal: 100n * E18, pendingRewards: E18 } }));
    await user.click(screen.getByRole("tab", { name: "withdraw" }));
    await user.click(screen.getByRole("button", { name: "Use the maximum: 101.00 mUSDC" }));
    await user.click(screen.getByRole("button", { name: "Withdraw everything" }));
    expect(sentRequest().label).toBe("Withdrawing everything");
    expect(sentRequest().messages.map(decodeCall).map((call) => call.functionName)).toEqual(["withdrawAll"]);
  });

  it("asks for confirmation before an emergency exit forfeits rewards", async () => {
    const user = userEvent.setup();
    renderPanel(makeSnapshot({ account: { principal: 100n * E18, pendingRewards: E18 } }));
    await user.click(screen.getByRole("tab", { name: "withdraw" }));

    await user.click(screen.getByRole("button", { name: "Exit without rewards" }));
    const dialog = screen.getByRole("alertdialog", { name: "Exit without rewards?" });
    expect(dialog).toHaveTextContent("Your pending rewards of 1.00 mUSDC are forfeited");
    await user.click(within(dialog).getByRole("button", { name: "Keep my position" }));
    expect(send).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Exit without rewards" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Exit and forfeit rewards" }));
    expect(sentRequest().messages.map(decodeCall).map((call) => call.functionName)).toEqual(["emergencyWithdraw"]);
  });

  it("compounds the connected account's rewards", async () => {
    const user = userEvent.setup();
    renderPanel(makeSnapshot({ account: { principal: 100n * E18, pendingRewards: 2n * E18 } }));
    await user.click(screen.getByRole("tab", { name: "compound" }));
    await user.click(screen.getByRole("button", { name: "Compound now" }));
    expect(sentRequest().messages.map(decodeCall)).toEqual([
      { sender: testAccount.initiaAddress, contractAddr: VAULT, functionName: "compound", args: [testAccount.evmAddress] },
    ]);
  });

  it("says why compounding isn't possible yet", async () => {
    renderPanel(makeSnapshot({ account: { principal: 100n * E18 } }));
    await userEvent.click(screen.getByRole("tab", { name: "compound" }));
    expect(screen.getByRole("status")).toHaveTextContent("There are no rewards to compound yet.");
    expect(screen.getByRole("button", { name: "Compound now" })).toBeDisabled();
  });

  it("mints test tokens to the connected account", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Mint" }));
    expect(sentRequest().label).toBe("Minting 1,000 test mUSDC");
    expect(sentRequest().messages.map(decodeCall)).toEqual([
      { sender: testAccount.initiaAddress, contractAddr: TOKEN, functionName: "mint", args: [testAccount.evmAddress, 1_000n * E18] },
    ]);

    await user.clear(screen.getByLabelText("Test tokens"));
    await user.type(screen.getByLabelText("Test tokens"), "1e5");
    expect(screen.getByRole("alert")).toHaveTextContent("Use digits and one decimal point, without commas or signs.");
    expect(screen.getByRole("button", { name: "Mint" })).toBeDisabled();
  });

  it("locks every form while a transaction is waiting for the wallet", async () => {
    tx.busy = "Depositing 5 mUSDC";
    renderPanel();
    await userEvent.type(screen.getByLabelText("Amount to deposit"), "5");
    const submit = screen.getByRole("button", { name: "Waiting for confirmation" });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Mint" })).toBeDisabled();
  });
});
