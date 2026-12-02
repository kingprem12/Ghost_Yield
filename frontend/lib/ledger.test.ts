import { describe, expect, it } from "vitest";
import { encodeAbiParameters, getAddress, pad, toEventSelector, type AbiEvent, type Address, type Hex, type Log } from "viem";
import { ghostYieldVaultAbi } from "./abi/ghost-yield-vault";
import {
  buildPositionHistory,
  buildVaultHistory,
  clipToRange,
  decodeVaultLogs,
  reconcile,
  type LedgerEntry,
  type LedgerKind,
  type SeriesPoint,
} from "./ledger";

const E18 = 10n ** 18n;
const VAULT = getAddress("0x9cA609EE5675212561A71c1b59dF9A813DC8C652");
const ALICE = getAddress("0xcab62afdae4303fbe7f98f5b7495ab9885a8ca34");
const BOB = getAddress("0x1ba5000000000000000000000000000000823766");
const OWNER = getAddress("0x5e9f38461ce4aa0b03c64ed199996112e0712da2");

/** ABI-encodes a vault event the way the chain returns it from eth_getLogs. */
function vaultLog(name: string, args: Record<string, Address | bigint>, block: number, index: number): Log {
  const event = ghostYieldVaultAbi.find((item): item is AbiEvent & typeof item => item.type === "event" && item.name === name);
  if (!event) throw new Error(`no event ${name}`);
  const indexed = event.inputs.filter((input) => input.indexed);
  const data = event.inputs.filter((input) => !input.indexed);
  return {
    address: VAULT,
    topics: [toEventSelector(event), ...indexed.map((input) => pad(args[input.name as string] as Hex))] as [Hex, ...Hex[]],
    data: encodeAbiParameters(data, data.map((input) => args[input.name as string])),
    blockNumber: BigInt(block),
    logIndex: index,
    transactionHash: pad(`0x${block.toString(16)}${index}`) as Hex,
    transactionIndex: 0,
    blockHash: pad("0x01"),
    removed: false,
  };
}

describe("decodeVaultLogs", () => {
  it("decodes every vault event into a ledger entry, oldest first", () => {
    const logs = [
      vaultLog("Withdrawn", { user: ALICE, amount: 40n, newPrincipal: 65n }, 30, 0),
      vaultLog("RewardsFunded", { funder: OWNER, amount: 1_000n, newRewardReserve: 1_000n }, 10, 0),
      vaultLog("Deposited", { user: ALICE, amount: 100n, newPrincipal: 100n }, 20, 0),
      vaultLog("Compounded", { user: ALICE, reward: 5n, newPrincipal: 105n }, 20, 1),
      vaultLog("EmergencyWithdrawn", { user: ALICE, amount: 65n, forfeitedRewards: 2n }, 40, 0),
      vaultLog("UnallocatedRewardsWithdrawn", { to: OWNER, amount: 100n, newRewardReserve: 895n }, 50, 0),
      vaultLog("AprUpdated", { previousAprBps: 1200n, newAprBps: 900n }, 60, 0),
      vaultLog("Paused", { account: OWNER }, 70, 0),
      vaultLog("Unpaused", { account: OWNER }, 71, 0),
      vaultLog("OwnershipTransferStarted", { previousOwner: OWNER, newOwner: BOB }, 80, 0),
      vaultLog("OwnershipTransferred", { previousOwner: OWNER, newOwner: BOB }, 81, 0),
    ];
    const entries = decodeVaultLogs(logs);
    expect(entries.map((e) => e.kind)).toEqual<LedgerKind[]>([
      "fund", "deposit", "compound", "withdraw", "emergency-exit", "reclaim", "apr", "pause", "unpause", "ownership", "ownership",
    ]);
    expect(entries[1]).toMatchObject({ kind: "deposit", account: ALICE, amount: 100n, principalAfter: 100n, blockNumber: 20n, logIndex: 0 });
    expect(entries[2]).toMatchObject({ kind: "compound", amount: 5n, principalAfter: 105n });
    expect(entries[4]).toMatchObject({ kind: "emergency-exit", amount: 65n, principalAfter: 0n, forfeited: 2n });
    expect(entries[5]).toMatchObject({ kind: "reclaim", account: OWNER, amount: 100n, reserveAfter: 895n });
    expect(entries[6]).toMatchObject({ kind: "apr", aprFrom: 1200n, aprTo: 900n, account: null });
    expect(entries[9]).toMatchObject({ kind: "ownership", account: BOB });
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });

  it("ignores events from other contracts' ABIs and logs that aren't in a block yet", () => {
    const transfer: Log = {
      ...vaultLog("Deposited", { user: ALICE, amount: 1n, newPrincipal: 1n }, 5, 0),
      topics: [toEventSelector("Transfer(address,address,uint256)"), pad(ALICE), pad(BOB)],
    };
    const pending: Log = { ...vaultLog("Deposited", { user: ALICE, amount: 1n, newPrincipal: 1n }, 6, 0), blockNumber: null, logIndex: null, transactionHash: null, blockHash: null, transactionIndex: null };
    expect(decodeVaultLogs([transfer, pending])).toEqual([]);
  });
});

function entry(kind: LedgerKind, minute: number, fields: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id: `${kind}-${minute}`,
    kind,
    blockNumber: BigInt(minute),
    logIndex: 0,
    txHash: "0x01",
    time: minute * 60_000,
    account: null,
    amount: null,
    principalAfter: null,
    reserveAfter: null,
    forfeited: null,
    aprFrom: null,
    aprTo: null,
    ...fields,
  };
}

const HISTORY: LedgerEntry[] = [
  entry("fund", 1, { account: OWNER, amount: 1_000n * E18, reserveAfter: 1_000n * E18 }),
  entry("deposit", 2, { account: ALICE, amount: 100n * E18, principalAfter: 100n * E18 }),
  entry("deposit", 3, { account: BOB, amount: 50n * E18, principalAfter: 50n * E18 }),
  entry("compound", 4, { account: ALICE, amount: 2n * E18, principalAfter: 102n * E18 }),
  entry("deposit", 5, { account: getAddress(ALICE).toLowerCase() as Address, amount: 10n * E18, principalAfter: 112n * E18 }),
  entry("compound", 6, { account: ALICE, amount: 1n * E18, principalAfter: 113n * E18 }),
  entry("withdraw", 7, { account: ALICE, amount: 13n * E18, principalAfter: 100n * E18 }),
  entry("reclaim", 8, { account: OWNER, amount: 7n * E18, reserveAfter: 990n * E18 }),
  entry("emergency-exit", 9, { account: BOB, amount: 50n * E18, principalAfter: 0n, forfeited: 1n }),
  entry("apr", 10, { aprFrom: 1200n, aprTo: 1000n }),
];

describe("buildPositionHistory", () => {
  it("follows one depositor, whatever the address casing", () => {
    const history = buildPositionHistory(HISTORY, ALICE);
    expect(history.entries.map((e) => e.kind)).toEqual(["deposit", "compound", "deposit", "compound", "withdraw"]);
    expect(history.principal.map((p) => p.value)).toEqual([100n, 102n, 112n, 113n, 100n].map((v) => v * E18));
    expect(history.earned.map((p) => p.value)).toEqual([2n * E18, 3n * E18]);
    expect(history.totalEarned).toBe(3n * E18);
    // 100 + 10 deposited, 13 withdrawn; compounded rewards aren't deposits.
    expect(history.netDeposited).toBe(97n * E18);
  });

  it("counts an emergency exit as money out", () => {
    const history = buildPositionHistory(HISTORY, BOB);
    expect(history.netDeposited).toBe(0n);
    expect(history.principal.at(-1)?.value).toBe(0n);
  });
});

describe("buildVaultHistory", () => {
  it("replays the vault's totals from event amounts alone", () => {
    const history = buildVaultHistory(HISTORY);
    expect(history.totals).toEqual({
      totalPrincipal: (100n + 50n + 2n + 10n + 1n - 13n - 50n) * E18,
      rewardReserve: (1_000n - 2n - 1n - 7n) * E18,
      rewardsPaid: 3n * E18,
    });
    expect(history.depositors).toBe(2);
    expect(history.totalPrincipal).toHaveLength(7);
    expect(history.rewardReserve.map((p) => p.kind)).toEqual(["fund", "compound", "compound", "reclaim"]);
    expect(history.rewardsPaid.map((p) => p.value)).toEqual([2n * E18, 3n * E18]);
  });

  it("reconciles against the contract's storage line by line", () => {
    const { totals } = buildVaultHistory(HISTORY);
    const matching = reconcile(totals, { totalPrincipal: totals.totalPrincipal, rewardReserve: totals.rewardReserve, totalRewardsDistributed: totals.rewardsPaid });
    expect([matching.totalPrincipal.matches, matching.rewardReserve.matches, matching.rewardsPaid.matches]).toEqual([true, true, true]);

    const offByOneWei = reconcile(totals, { totalPrincipal: totals.totalPrincipal + 1n, rewardReserve: totals.rewardReserve, totalRewardsDistributed: totals.rewardsPaid });
    expect(offByOneWei.totalPrincipal).toEqual({ ledger: totals.totalPrincipal, contract: totals.totalPrincipal + 1n, matches: false });
    expect(offByOneWei.rewardReserve.matches).toBe(true);
  });
});

describe("clipToRange", () => {
  const HOUR = 3_600_000;
  const now = 100 * HOUR;
  const points: SeriesPoint[] = [
    { t: now - 48 * HOUR, value: 1n },
    { t: now - 30 * HOUR, value: 2n },
    { t: now - 2 * HOUR, value: 3n },
    { t: now + HOUR, value: 9n },
  ];

  it("carries the last earlier value to the window's left edge", () => {
    expect(clipToRange(points, "24h", now)).toEqual({
      points: [{ t: now - 24 * HOUR, value: 2n }, { t: now - 2 * HOUR, value: 3n }],
      start: now - 24 * HOUR,
      end: now,
    });
  });

  it("keeps everything for a window that covers the history", () => {
    expect(clipToRange(points, "7d", now).points.map((p) => p.value)).toEqual([1n, 2n, 3n]);
  });

  it("starts 'all' at the first event, or a minute back when there is none", () => {
    expect(clipToRange(points, "all", now).start).toBe(now - 48 * HOUR);
    expect(clipToRange([], "all", now)).toEqual({ points: [], start: now - 60_000, end: now });
  });
});
