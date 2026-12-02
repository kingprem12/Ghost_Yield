import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import authzGrants from "@/lib/__fixtures__/authz-grants-by-granter.json";
import feegrantIssued from "@/lib/__fixtures__/feegrant-issued.json";
import indexerTxs from "@/lib/__fixtures__/indexer-txs-by-session-key.json";
import { parseConfig } from "@/lib/config";
import { parseGhostActivity, parseGranterGrants, parseIssuedAllowances } from "@/lib/ghost";
import type { AutoCompoundRun } from "@/hooks/use-auto-compound";
import { testConfig, TOKEN, VAULT } from "@/test/fixtures";
import { renderWithApp } from "@/test/render";
import { GhostOperator } from "./ghost-operator";

const mocks = vi.hoisted(() => ({
  ghost: {} as Record<string, unknown>,
  auto: {} as Record<string, unknown>,
  tx: { busy: null as string | null, send: (() => {}) as unknown, sendWithSession: (() => {}) as unknown },
  kit: { openConnect: (() => {}) as unknown },
  toast: { loading: (() => "toast") as unknown, success: (() => {}) as unknown, error: (() => {}) as unknown, info: (() => {}) as unknown },
}));
vi.mock("@/hooks/use-ghost", async (importOriginal) => ({ ...(await importOriginal<object>()), useGhostSession: () => mocks.ghost }));
vi.mock("@/hooks/use-auto-compound", async (importOriginal) => ({ ...(await importOriginal<object>()), useAutoCompound: () => mocks.auto }));
vi.mock("@/hooks/use-tx", () => ({ useTx: () => mocks.tx }));
vi.mock("@initia/interwovenkit-react", () => ({ useInterwovenKit: () => mocks.kit }));
vi.mock("sonner", () => ({ toast: mocks.toast }));

// Real chain responses; see lib/__fixtures__.
const GRANTER = "init1t60ns3suuj4qkq7xfmgenxtpzts8ztdzmz07r9";
const GRANTEE = "init1gjsu2y8tr9r9cmk9yn43l6ftsjsqgemeed8s6x";
const EXPIRES = Date.parse("2026-12-02T11:10:36Z");
const NOW = EXPIRES - 5 * 60_000;
const owner = { initiaAddress: GRANTER, evmAddress: getAddress("0x5e9f38461ce4aa0b03c64ed199996112e0712da2") };
const onChain = { grants: parseGranterGrants(authzGrants), allowances: parseIssuedAllowances(feegrantIssued), fetchedAt: NOW - 2_000 };
const activity = parseGhostActivity(indexerTxs, { vault: VAULT, token: TOKEN, granter: "init1e2mz4ldwgvplhele3adhf9dtnzz63j35ka48kx" });

function setGhost(overrides: Record<string, unknown> = {}) {
  mocks.ghost = {
    active: false,
    expiresAt: null,
    grantee: undefined,
    isLoading: false,
    enable: vi.fn(async () => {}),
    disable: vi.fn(async () => {}),
    onChain: { data: undefined, isLoading: false, isError: false, refetch: vi.fn() },
    indexer: { data: undefined, isLoading: false, isError: false },
    ...overrides,
  };
}

function activeSession(overrides: Record<string, unknown> = {}) {
  setGhost({
    active: true,
    expiresAt: EXPIRES,
    grantee: GRANTEE,
    onChain: { data: onChain, isLoading: false, isError: false, refetch: vi.fn() },
    indexer: { data: { activity, sessionStart: EXPIRES - 10 * 60_000 }, isLoading: false, isError: false },
    ...overrides,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  setGhost();
  mocks.auto = { enabled: false, setEnabled: vi.fn(), intervalMs: 60_000, setIntervalMs: vi.fn(), runs: [] as AutoCompoundRun[], nextRunAt: null, running: false };
  mocks.tx = { busy: null, send: vi.fn(async () => ({ status: "confirmed", txHash: "0x1", height: 1 })), sendWithSession: vi.fn() };
  mocks.kit = { openConnect: vi.fn() };
  // sonner's mock holds this object, so reset its methods in place.
  Object.assign(mocks.toast, { loading: vi.fn(() => "toast"), success: vi.fn(), error: vi.fn(), info: vi.fn() });
});

afterEach(() => {
  vi.useRealTimers();
});

const panel = () => screen.getByRole("region", { name: "Ghost Operator" });

describe("GhostOperator", () => {
  it("asks for a wallet when none is connected", async () => {
    renderWithApp(<GhostOperator account={null} />);
    expect(within(panel()).getByText("No active session")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Connect a wallet to start a session" }));
    expect(mocks.kit.openConnect).toHaveBeenCalledOnce();
  });

  it("starts a session of the chosen length", async () => {
    const user = userEvent.setup();
    renderWithApp(<GhostOperator account={owner} />);
    expect(screen.getByText("Call any other contract as you")).toBeVisible();

    await user.click(within(screen.getByRole("group", { name: "Session length" })).getByRole("radio", { name: "1 hour" }));
    await user.click(screen.getByRole("button", { name: "Start session" }));
    expect(mocks.ghost.enable).toHaveBeenCalledWith("ghost-yield", { defaultDuration: 3_600_000 });
    expect(mocks.toast.success).toHaveBeenCalledWith("Session started", { id: "toast" });
  });

  it("treats a rejected wallet prompt as a cancellation, not an error", async () => {
    setGhost({ enable: vi.fn(async () => Promise.reject(new Error("User rejected the request."))) });
    renderWithApp(<GhostOperator account={owner} />);
    await userEvent.click(screen.getByRole("button", { name: "Start session" }));
    expect(mocks.toast.info).toHaveBeenCalledWith("Request cancelled", { id: "toast", description: "Nothing was sent." });
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("shows an active session exactly as the chain reports it", () => {
    activeSession();
    renderWithApp(<GhostOperator account={owner} />);
    expect(within(panel()).getByText("Active", { exact: true })).toBeVisible();
    expect(screen.getByText("5:00")).toBeVisible();
    expect(screen.getByRole("progressbar", { name: "Session time left" })).toHaveAttribute("aria-valuetext", "5:00 left");
    expect(screen.getByText("Read from x/authz and x/feegrant just now.")).toBeVisible();

    const verified = screen.getByRole("heading", { name: "Verified on chain" }).parentElement!;
    expect(within(verified).getAllByRole("listitem").map((item) => item.querySelector("p")?.textContent)).toEqual([
      "Can call any contract as you",
      "Ends on its own",
      "Fee allowance pays only for MsgExec",
      "No cap on fees",
      "Matches this browser’s session key",
    ]);
  });

  it("lists what the session key signed, from the indexer", () => {
    activeSession();
    renderWithApp(<GhostOperator account={owner} />);
    const row = screen.getByRole("cell", { name: "compound()" }).closest("tr")!;
    expect(within(row).getByText("Succeeded")).toBeVisible();
    expect(within(row).getByText("2,291")).toBeVisible();
  });

  it("warns when the session is about to end", () => {
    activeSession({ expiresAt: NOW + 30_000 });
    renderWithApp(<GhostOperator account={owner} />);
    expect(within(panel()).getByText("Ending soon")).toBeVisible();
    expect(screen.getByText("0:30")).toBeVisible();
  });

  it("ends the session and stops automatic compounding", async () => {
    activeSession();
    renderWithApp(<GhostOperator account={owner} />);
    await userEvent.click(screen.getByRole("button", { name: "End session now" }));
    expect(mocks.ghost.disable).toHaveBeenCalledWith("ghost-yield");
    expect(mocks.auto.setEnabled).toHaveBeenCalledWith(false);
    expect(mocks.toast.success).toHaveBeenCalledWith("Session ended: the key can no longer sign", { id: "toast" });
  });

  it("renews with the chosen length", async () => {
    const user = userEvent.setup();
    activeSession();
    renderWithApp(<GhostOperator account={owner} />);
    await user.click(within(screen.getByRole("group", { name: "Renewal length" })).getByRole("radio", { name: "1 day" }));
    await user.click(screen.getByRole("button", { name: "Renew session" }));
    expect(mocks.ghost.enable).toHaveBeenCalledWith("ghost-yield", { defaultDuration: 86_400_000 });
  });

  it("shows the auto-compounder's schedule and history", async () => {
    activeSession();
    mocks.auto = {
      ...mocks.auto,
      enabled: true,
      running: true,
      nextRunAt: NOW + 42_000,
      runs: [{ at: NOW - 1_000, outcome: "compounded", message: "Compounded about 0.000152 mUSDC.", height: 2291 }],
    };
    renderWithApp(<GhostOperator account={owner} />);
    expect(screen.getByText("Next check in 0:42")).toBeVisible();
    expect(screen.getByText(/Compounded about 0\.000152 mUSDC\. Block 2,291\./)).toBeVisible();
    await userEvent.click(screen.getByRole("switch", { name: "Compound automatically" }));
    expect(mocks.auto.setEnabled).toHaveBeenCalledWith(false);
  });

  it("flags a session the chain doesn't know and offers to revoke stray keys", async () => {
    activeSession({ grantee: "init1somethingelse" });
    renderWithApp(<GhostOperator account={owner} />);
    expect(screen.getByText("No grant found for this session key")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Revoke" }));
    expect((mocks.tx.send as ReturnType<typeof vi.fn>).mock.calls[0][0].messages).toEqual([
      { typeUrl: "/cosmos.feegrant.v1beta1.MsgRevokeAllowance", value: { granter: GRANTER, grantee: GRANTEE } },
      { typeUrl: "/cosmos.authz.v1beta1.MsgRevoke", value: { granter: GRANTER, grantee: GRANTEE, msgTypeUrl: "/minievm.evm.v1.MsgCall" } },
    ]);
  });

  it("says when the grants can't be read instead of guessing", () => {
    activeSession({ onChain: { data: undefined, isLoading: false, isError: true, refetch: vi.fn() } });
    renderWithApp(<GhostOperator account={owner} />);
    expect(screen.getByText("Couldn’t read the grants")).toBeVisible();
  });

  it("explains that activity needs the indexer", () => {
    const withoutIndexer = parseConfig({
      NEXT_PUBLIC_CHAIN_ID: testConfig.chainId,
      NEXT_PUBLIC_RPC_URL: testConfig.rpcUrl,
      NEXT_PUBLIC_REST_URL: testConfig.restUrl,
      NEXT_PUBLIC_JSON_RPC_URL: testConfig.jsonRpcUrl,
      NEXT_PUBLIC_MOCK_USDC: testConfig.tokenAddress,
      NEXT_PUBLIC_GHOST_YIELD_VAULT: testConfig.vaultAddress,
    });
    if (!withoutIndexer.ok) throw new Error("bad config");
    activeSession({ indexer: { data: undefined, isLoading: false, isError: false } });
    renderWithApp(<GhostOperator account={owner} />, { config: withoutIndexer.config });
    expect(screen.getByText("Activity needs the indexer")).toBeVisible();
  });
});
