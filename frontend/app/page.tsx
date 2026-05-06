"use client";

import { useCallback, useMemo, useState } from "react";
import { useInterwovenKit } from "@initia/interwovenkit-react";
import { AccAddress } from "@initia/initia.js";
import {
  createPublicClient,
  encodeFunctionData,
  formatUnits,
  http,
  parseUnits,
} from "viem";
import { mainnet } from "viem/chains";
import {
  ArrowDownToLine,
  ArrowUpRight,
  Coins,
  Ghost,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wallet,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const MOCK_USDC = (process.env.NEXT_PUBLIC_MOCK_USDC ??
  "0x44cd6afa6CEAEd1A1046fdE4F5a05148b2d07304") as `0x${string}`;
const GHOST_YIELD_VAULT = (process.env.NEXT_PUBLIC_GHOST_YIELD_VAULT ??
  "0x717ec1BfBc56c19fE4635f2Ed9a0bE598e21bE28") as `0x${string}`;
const CHAIN_ID = process.env.NEXT_PUBLIC_CHAIN_ID ?? "ghost-yield";
const JSON_RPC_URL =
  process.env.NEXT_PUBLIC_JSON_RPC_URL ?? "http://127.0.0.1:8545";

const erc20Abi = [
  { type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
] as const;

const vaultAbi = [
  { type: "function", name: "deposit", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "compound", stateMutability: "nonpayable", inputs: [{ name: "user", type: "address" }], outputs: [{ name: "reward", type: "uint256" }] },
  { type: "function", name: "pendingYield", stateMutability: "view", inputs: [{ name: "user", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "stakedBalance", stateMutability: "view", inputs: [{ name: "user", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
] as const;

function shortenAddress(addr: string) {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function fmt(val: string) {
  const n = parseFloat(val);
  if (isNaN(n)) return "0.00";
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

function toSafeNumericString(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return value.toFixed(6).replace(/\.?0+$/, "");
}

export default function Home() {
  const {
    initiaAddress,
    address,
    openConnect,
    openWallet,
    requestTxSync,
    autoSign,
  } = useInterwovenKit();
  const [mintAmount, setMintAmount] = useState("1000");
  const [depositAmount, setDepositAmount] = useState("100");
  const [withdrawAmount, setWithdrawAmount] = useState("0");
  const [walletBal, setWalletBal] = useState("0");
  const [allowance, setAllowance] = useState("0");
  const [stakedBal, setStakedBal] = useState("0");
  const [pendingYield, setPendingYield] = useState("0");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isTxPending, setIsTxPending] = useState(false);
  const isAutoSignEnabled = autoSign?.isEnabledByChain?.[CHAIN_ID] ?? false;

  const publicClient = useMemo(
    () => createPublicClient({ chain: mainnet, transport: http(JSON_RPC_URL) }),
    []
  );

  const userHexAddress = useMemo(() => {
    if (!initiaAddress) return null;
    return AccAddress.toHex(initiaAddress).toLowerCase() as `0x${string}`;
  }, [initiaAddress]);

  const refresh = useCallback(async () => {
    if (!userHexAddress) return;
    setIsRefreshing(true);
    try {
      const [tokenBal, allowanceBal, staked, pending] = await Promise.all([
        publicClient.readContract({ address: MOCK_USDC, abi: erc20Abi, functionName: "balanceOf", args: [userHexAddress] }),
        publicClient.readContract({ address: MOCK_USDC, abi: erc20Abi, functionName: "allowance", args: [userHexAddress, GHOST_YIELD_VAULT] }),
        publicClient.readContract({ address: GHOST_YIELD_VAULT, abi: vaultAbi, functionName: "stakedBalance", args: [userHexAddress] }),
        publicClient.readContract({ address: GHOST_YIELD_VAULT, abi: vaultAbi, functionName: "pendingYield", args: [userHexAddress] }),
      ]);
      setWalletBal(formatUnits(tokenBal, 18));
      setAllowance(formatUnits(allowanceBal, 18));
      setStakedBal(formatUnits(staked, 18));
      setPendingYield(formatUnits(pending, 18));
    } finally {
      setIsRefreshing(false);
    }
  }, [publicClient, userHexAddress]);

  const sendMsgCall = useCallback(
    async (contractAddr: `0x${string}`, input: `0x${string}`) => {
      if (!initiaAddress) throw new Error("Connect wallet first.");
      return requestTxSync(({
        chainId: CHAIN_ID,
        autoSign: isAutoSignEnabled,
        feeDenom: "GAS",
        messages: [{ typeUrl: "/minievm.evm.v1.MsgCall", value: { sender: initiaAddress.toLowerCase(), contractAddr, input, value: "0", accessList: [], authList: [] } }],
      } as unknown) as Parameters<typeof requestTxSync>[0]);
    },
    [initiaAddress, isAutoSignEnabled, requestTxSync]
  );

  const runAction = useCallback(async (label: string, action: () => Promise<unknown>) => {
    setIsTxPending(true);
    const id = toast.loading(`${label}…`, { position: "bottom-left" });
    try {
      await action();
      toast.success(`${label} submitted`, { id });
      await refresh();
    } catch (err) {
      toast.error(`${label} failed: ${err instanceof Error ? err.message : "Unknown error"}`, { id });
    } finally {
      setIsTxPending(false);
    }
  }, [refresh]);

  const onMint = async () => {
    if (!userHexAddress) return;
    await sendMsgCall(MOCK_USDC, encodeFunctionData({ abi: erc20Abi, functionName: "mint", args: [userHexAddress, parseUnits(mintAmount || "0", 18)] }));
  };
  const onApprove = async () => {
    await sendMsgCall(MOCK_USDC, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [GHOST_YIELD_VAULT, parseUnits(depositAmount || "0", 18)] }));
  };
  const onDeposit = async () => {
    await sendMsgCall(GHOST_YIELD_VAULT, encodeFunctionData({ abi: vaultAbi, functionName: "deposit", args: [parseUnits(depositAmount || "0", 18)] }));
  };
  const onCompound = async () => {
    if (!userHexAddress) return;
    await sendMsgCall(GHOST_YIELD_VAULT, encodeFunctionData({ abi: vaultAbi, functionName: "compound", args: [userHexAddress] }));
  };
  const onWithdraw = async () => {
    const requested = Number.parseFloat(withdrawAmount || "0");
    if (!Number.isFinite(requested) || requested <= 0) {
      throw new Error("Enter a valid withdraw amount greater than zero.");
    }
    if (requested > stakedFloat) {
      throw new Error(
        `Amount exceeds staked balance (${toSafeNumericString(stakedFloat)}). Use Set 95% or Max.`
      );
    }
    await sendMsgCall(GHOST_YIELD_VAULT, encodeFunctionData({ abi: vaultAbi, functionName: "withdraw", args: [parseUnits(withdrawAmount || "0", 18)] }));
  };
  const onEnableAutoSign = async () => {
    await autoSign?.enable(CHAIN_ID, ({
      permissions: ["/minievm.evm.v1.MsgCall"],
    } as unknown) as never);
  };
  const onDisableAutoSign = async () => {
    await autoSign?.disable(CHAIN_ID);
  };

  const [activeTab, setActiveTab] = useState("mint");
  const isConnected = Boolean(userHexAddress);
  const total = parseFloat(walletBal) + parseFloat(stakedBal);
  const stakedPct = total > 0 ? (parseFloat(stakedBal) / total) * 100 : 0;
  const stakedFloat = Number.parseFloat(stakedBal) || 0;

  return (
    <div style={{ minHeight: "100vh", background: "#0f172a" }}>

      {/* Navbar */}
      <nav style={{ position: "sticky", top: 0, zIndex: 50, borderBottom: "1px solid #334155", background: "rgba(15,23,42,0.95)", backdropFilter: "blur(12px)" }}>
        <div style={{ maxWidth: 900, margin: "0 auto", padding: "12px 24px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: "rgba(99,102,241,0.2)", border: "1px solid rgba(99,102,241,0.4)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Ghost style={{ width: 16, height: 16, color: "#a5b4fc" }} />
            </div>
            <span style={{ fontSize: 16, fontWeight: 600, color: "#f1f5f9" }}>Ghost Yield</span>
            <span style={{ fontSize: 12, fontWeight: 500, color: "#34d399", background: "rgba(52,211,153,0.15)", border: "1px solid rgba(52,211,153,0.3)", borderRadius: 999, padding: "2px 10px" }}>
              Live
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {isConnected && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => runAction("Refresh", refresh)}
                    disabled={isRefreshing || isTxPending}
                    style={{ width: 32, height: 32, borderRadius: 8, border: "1px solid #334155", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8" }}
                  >
                    <RefreshCw style={{ width: 14, height: 14, animation: isRefreshing ? "spin 1s linear infinite" : "none" }} />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Refresh balances</TooltipContent>
              </Tooltip>
            )}
            {!initiaAddress ? (
              <button
                onClick={openConnect}
                style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, background: "#6366f1", border: "none", color: "#fff", fontSize: 14, fontWeight: 600, cursor: "pointer" }}
              >
                <Wallet style={{ width: 14, height: 14 }} />
                Connect Wallet
              </button>
            ) : (
              <button
                onClick={openWallet}
                style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, background: "#1e293b", border: "1px solid #475569", color: "#e2e8f0", fontSize: 14, fontWeight: 500, cursor: "pointer" }}
              >
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#34d399", display: "inline-block" }} />
                {shortenAddress(initiaAddress)}
              </button>
            )}
          </div>
        </div>
      </nav>

      {/* Page content */}
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "32px 24px", display: "flex", flexDirection: "column", gap: 24 }}>

        {/* Heading */}
        <div>
          <h1 style={{ fontSize: 28, fontWeight: 700, color: "#f1f5f9", margin: 0 }}>Yield Dashboard</h1>
          <p style={{ marginTop: 6, fontSize: 14, color: "#94a3b8" }}>
            Deposit MockUSDC, earn yield, and compound rewards on Initia.
          </p>
        </div>

        {isConnected && (
          <div style={{ padding: "14px 16px", borderRadius: 12, background: isAutoSignEnabled ? "rgba(34,197,94,0.1)" : "rgba(251,191,36,0.1)", border: isAutoSignEnabled ? "1px solid rgba(34,197,94,0.35)" : "1px solid rgba(251,191,36,0.35)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Zap style={{ width: 16, height: 16, color: isAutoSignEnabled ? "#4ade80" : "#fbbf24", flexShrink: 0 }} />
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>
                  Ghost Operator Auto-Signing {isAutoSignEnabled ? "Enabled" : "Disabled"}
                </div>
                <div style={{ fontSize: 12, color: "#94a3b8" }}>
                  Session permissions for `/minievm.evm.v1.MsgCall`
                </div>
              </div>
            </div>
            <button
              onClick={() =>
                runAction(
                  isAutoSignEnabled ? "Disable Auto-Signing" : "Enable Auto-Signing",
                  isAutoSignEnabled ? onDisableAutoSign : onEnableAutoSign
                )
              }
              disabled={isTxPending}
              style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, background: isAutoSignEnabled ? "#14532d" : "#713f12", border: "1px solid rgba(148,163,184,0.25)", color: "#fff", fontSize: 13, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", opacity: isTxPending ? 0.6 : 1 }}
            >
              <Zap style={{ width: 13, height: 13 }} />
              {isAutoSignEnabled ? "Disable" : "Enable"}
            </button>
          </div>
        )}

        {/* Connect alert */}
        {!isConnected && (
          <div style={{ padding: "14px 16px", borderRadius: 12, background: "rgba(99,102,241,0.1)", border: "1px solid rgba(99,102,241,0.35)", display: "flex", alignItems: "center", gap: 10 }}>
            <Wallet style={{ width: 16, height: 16, color: "#818cf8", flexShrink: 0 }} />
            <span style={{ fontSize: 14, color: "#c7d2fe" }}>Connect your wallet to view balances and interact with the vault.</span>
          </div>
        )}

        {/* Stat cards */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 16 }}>
          <StatCard icon={<Coins style={{ width: 16, height: 16, color: "#818cf8" }} />} iconStyle={{ background: "rgba(99,102,241,0.2)", border: "1px solid rgba(99,102,241,0.3)" }} label="Wallet USDC" value={walletBal} isLoading={isRefreshing} valueColor="#e0e7ff" />
          <StatCard icon={<ShieldCheck style={{ width: 16, height: 16, color: "#fbbf24" }} />} iconStyle={{ background: "rgba(251,191,36,0.15)", border: "1px solid rgba(251,191,36,0.3)" }} label="Vault Allowance" value={allowance} isLoading={isRefreshing} valueColor="#fef3c7" />
          <StatCard icon={<TrendingUp style={{ width: 16, height: 16, color: "#34d399" }} />} iconStyle={{ background: "rgba(52,211,153,0.15)", border: "1px solid rgba(52,211,153,0.3)" }} label="Staked Balance" value={stakedBal} isLoading={isRefreshing} valueColor="#a7f3d0" />
          <StatCard icon={<Sparkles style={{ width: 16, height: 16, color: "#fb7185" }} />} iconStyle={{ background: "rgba(251,113,133,0.15)", border: "1px solid rgba(251,113,133,0.3)" }} label="Pending Yield" value={pendingYield} isLoading={isRefreshing} valueColor="#fecdd3" />
        </div>

        {/* Portfolio bar */}
        {isConnected && (
          <div style={{ padding: "16px 20px", borderRadius: 12, background: "#1e293b", border: "1px solid #334155" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#94a3b8", marginBottom: 10 }}>
              <span style={{ fontWeight: 500, color: "#cbd5e1" }}>Portfolio allocation</span>
              <span>{stakedPct.toFixed(1)}% staked</span>
            </div>
            <div style={{ height: 8, borderRadius: 99, background: "#334155", overflow: "hidden" }}>
              <div style={{ height: "100%", borderRadius: 99, width: `${stakedPct}%`, background: "linear-gradient(90deg, #6366f1, #22c55e)", transition: "width 0.5s" }} />
            </div>
            <div style={{ marginTop: 8, display: "flex", justifyContent: "space-between", fontSize: 12, color: "#64748b" }}>
              <span>Wallet: {fmt(walletBal)} USDC</span>
              <span>Vault: {fmt(stakedBal)} USDC</span>
            </div>
          </div>
        )}

        {/* Vault Operations */}
        <div style={{ borderRadius: 16, background: "#1e293b", border: "1px solid #334155", padding: "24px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
            <h2 style={{ fontSize: 18, fontWeight: 600, color: "#f1f5f9", margin: 0 }}>Vault Operations</h2>
            {isTxPending && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 500, color: "#fbbf24", background: "rgba(251,191,36,0.15)", border: "1px solid rgba(251,191,36,0.3)", borderRadius: 999, padding: "2px 10px" }}>
                <Zap style={{ width: 10, height: 10 }} />
                Pending
              </span>
            )}
            <span style={{ marginLeft: "auto", fontSize: 12, fontFamily: "monospace", color: "#475569" }}>
              {CHAIN_ID}{address && ` · ${shortenAddress(address)}`}
            </span>
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", background: "#0f172a", borderRadius: 10, padding: 4, height: "auto", marginBottom: 20, width: "100%" }}>
              {([
                { value: "mint",     icon: <Coins style={{ width: 14, height: 14 }} />,            label: "Mint",     activeColor: "#6366f1" },
                { value: "deposit",  icon: <ArrowDownToLine style={{ width: 14, height: 14 }} />,   label: "Deposit",  activeColor: "#6366f1" },
                { value: "compound", icon: <Sparkles style={{ width: 14, height: 14 }} />,          label: "Compound", activeColor: "#16a34a" },
                { value: "withdraw", icon: <ArrowUpRight style={{ width: 14, height: 14 }} />,      label: "Withdraw", activeColor: "#e11d48" },
              ] as const).map((tab) => {
                const isActive = activeTab === tab.value;
                return (
                  <TabsTrigger
                    key={tab.value}
                    value={tab.value}
                    style={{
                      borderRadius: 8,
                      fontSize: 14,
                      fontWeight: isActive ? 600 : 500,
                      gap: 6,
                      background: isActive ? tab.activeColor : "transparent",
                      color: isActive ? "#fff" : "#94a3b8",
                      border: "none",
                      transition: "background 0.15s, color 0.15s",
                      height: 38,
                    }}
                  >
                    {tab.icon} {tab.label}
                  </TabsTrigger>
                );
              })}
            </TabsList>

            <TabsContent value="mint">
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <label style={{ fontSize: 13, fontWeight: 500, color: "#cbd5e1" }}>Amount (MockUSDC)</label>
                  <input
                    type="number"
                    value={mintAmount}
                    onChange={(e) => setMintAmount(e.target.value)}
                    style={{ height: 42, padding: "0 12px", borderRadius: 8, border: "1px solid #475569", background: "#0f172a", color: "#f1f5f9", fontSize: 15, outline: "none", width: "100%", boxSizing: "border-box" }}
                    placeholder="1000"
                  />
                </div>
                <p style={{ fontSize: 13, color: "#64748b" }}>Mint test USDC tokens directly to your wallet.</p>
                <button
                  onClick={() => runAction("Mint", onMint)}
                  disabled={!isConnected || isTxPending}
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 44, borderRadius: 10, background: "#6366f1", border: "none", color: "#fff", fontSize: 15, fontWeight: 600, cursor: isConnected ? "pointer" : "not-allowed", opacity: !isConnected || isTxPending ? 0.5 : 1, width: "100%" }}
                >
                  <Coins style={{ width: 16, height: 16 }} />
                  Mint MockUSDC
                </button>
              </div>
            </TabsContent>

            <TabsContent value="deposit">
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <label style={{ fontSize: 13, fontWeight: 500, color: "#cbd5e1" }}>Amount (MockUSDC)</label>
                  <input
                    type="number"
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                    style={{ height: 42, padding: "0 12px", borderRadius: 8, border: "1px solid #475569", background: "#0f172a", color: "#f1f5f9", fontSize: 15, outline: "none", width: "100%", boxSizing: "border-box" }}
                    placeholder="100"
                  />
                </div>
                <p style={{ fontSize: 13, color: "#64748b" }}>
                  Current allowance: <span style={{ fontFamily: "monospace", color: "#cbd5e1" }}>{fmt(allowance)} USDC</span>
                </p>
                <div style={{ height: 1, background: "#334155" }} />
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <div>
                    <p style={{ fontSize: 12, color: "#64748b", marginBottom: 6 }}>Step 1</p>
                    <button
                      onClick={() => runAction("Approve", onApprove)}
                      disabled={!isConnected || isTxPending}
                      style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 40, width: "100%", borderRadius: 8, background: "transparent", border: "1px solid #475569", color: "#e2e8f0", fontSize: 14, fontWeight: 500, cursor: isConnected ? "pointer" : "not-allowed", opacity: !isConnected || isTxPending ? 0.5 : 1 }}
                    >
                      <ShieldCheck style={{ width: 14, height: 14 }} />
                      Approve
                    </button>
                  </div>
                  <div>
                    <p style={{ fontSize: 12, color: "#64748b", marginBottom: 6 }}>Step 2</p>
                    <button
                      onClick={() => runAction("Deposit", onDeposit)}
                      disabled={!isConnected || isTxPending}
                      style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 40, width: "100%", borderRadius: 8, background: "#6366f1", border: "none", color: "#fff", fontSize: 14, fontWeight: 600, cursor: isConnected ? "pointer" : "not-allowed", opacity: !isConnected || isTxPending ? 0.5 : 1 }}
                    >
                      <ArrowDownToLine style={{ width: 14, height: 14 }} />
                      Deposit
                    </button>
                  </div>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="compound">
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div style={{ padding: 16, borderRadius: 12, background: "rgba(34,197,94,0.1)", border: "1px solid rgba(34,197,94,0.3)" }}>
                  <p style={{ fontSize: 12, fontWeight: 500, color: "rgba(134,239,172,0.7)", textTransform: "uppercase", letterSpacing: "0.05em", margin: 0 }}>Pending Yield</p>
                  {isRefreshing ? (
                    <div style={{ marginTop: 8, height: 32, width: 120, borderRadius: 6, background: "#334155" }} />
                  ) : (
                    <p style={{ marginTop: 4, fontFamily: "monospace", fontSize: 26, fontWeight: 700, color: "#86efac", margin: "4px 0 0" }}>
                      {fmt(pendingYield)} <span style={{ fontSize: 14, fontWeight: 400, color: "rgba(134,239,172,0.6)" }}>USDC</span>
                    </p>
                  )}
                  <p style={{ marginTop: 6, fontSize: 13, color: "#64748b" }}>Harvests accumulated yield and re-stakes into the vault.</p>
                </div>
                <button
                  onClick={() => runAction("Compound", onCompound)}
                  disabled={!isConnected || isTxPending}
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 44, borderRadius: 10, background: "#16a34a", border: "none", color: "#fff", fontSize: 15, fontWeight: 600, cursor: isConnected ? "pointer" : "not-allowed", opacity: !isConnected || isTxPending ? 0.5 : 1, width: "100%" }}
                >
                  <Sparkles style={{ width: 16, height: 16 }} />
                  Compound Now
                </button>
              </div>
            </TabsContent>

            <TabsContent value="withdraw">
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <label style={{ fontSize: 13, fontWeight: 500, color: "#cbd5e1" }}>Amount (MockUSDC)</label>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <button
                        onClick={() =>
                          setWithdrawAmount(
                            toSafeNumericString(stakedFloat * 0.95)
                          )
                        }
                        style={{ fontSize: 12, fontWeight: 500, color: "#22c55e", background: "none", border: "none", cursor: "pointer", padding: 0 }}
                      >
                        Set 95%
                      </button>
                      <button
                        onClick={() =>
                          setWithdrawAmount(toSafeNumericString(stakedFloat))
                        }
                        style={{ fontSize: 12, fontWeight: 500, color: "#818cf8", background: "none", border: "none", cursor: "pointer", padding: 0 }}
                      >
                        Max: {fmt(stakedBal)}
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    value={withdrawAmount}
                    onChange={(e) => {
                      const next = e.target.value;
                      const parsed = Number.parseFloat(next);
                      if (Number.isFinite(parsed) && parsed > stakedFloat) {
                        setWithdrawAmount(toSafeNumericString(stakedFloat));
                        return;
                      }
                      setWithdrawAmount(next);
                    }}
                    style={{ height: 42, padding: "0 12px", borderRadius: 8, border: "1px solid #475569", background: "#0f172a", color: "#f1f5f9", fontSize: 15, outline: "none", width: "100%", boxSizing: "border-box" }}
                    placeholder="0"
                  />
                </div>
                <p style={{ fontSize: 13, color: "#64748b" }}>
                  Staked: <span style={{ fontFamily: "monospace", color: "#cbd5e1" }}>{fmt(stakedBal)} USDC</span>
                </p>
                <button
                  onClick={() => runAction("Withdraw", onWithdraw)}
                  disabled={!isConnected || isTxPending}
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 44, borderRadius: 10, background: "#e11d48", border: "none", color: "#fff", fontSize: 15, fontWeight: 600, cursor: isConnected ? "pointer" : "not-allowed", opacity: !isConnected || isTxPending ? 0.5 : 1, width: "100%" }}
                >
                  <ArrowUpRight style={{ width: 16, height: 16 }} />
                  Withdraw
                </button>
              </div>
            </TabsContent>
          </Tabs>
        </div>

        <p style={{ textAlign: "center", fontSize: 12, color: "#475569" }}>
          Ghost Yield · Powered by Initia InterwovenKit
        </p>
      </div>
    </div>
  );
}

function StatCard({ icon, iconStyle, label, value, isLoading, valueColor }: {
  icon: React.ReactNode;
  iconStyle: React.CSSProperties;
  label: string;
  value: string;
  isLoading?: boolean;
  valueColor?: string;
}) {
  return (
    <div style={{ padding: "16px", borderRadius: 12, background: "#1e293b", border: "1px solid #334155" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em", color: "#64748b", margin: 0 }}>{label}</p>
          {isLoading ? (
            <div style={{ marginTop: 8, height: 28, width: 96, borderRadius: 6, background: "#334155" }} />
          ) : (
            <p style={{ marginTop: 6, fontFamily: "monospace", fontSize: 22, fontWeight: 700, color: valueColor ?? "#f1f5f9", margin: "6px 0 0", overflowWrap: "break-word" }}>
              {fmt(value)}
            </p>
          )}
          <p style={{ fontSize: 11, color: "#475569", marginTop: 2 }}>USDC</p>
        </div>
        <div style={{ width: 36, height: 36, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginLeft: 12, ...iconStyle }}>
          {icon}
        </div>
      </div>
    </div>
  );
}
