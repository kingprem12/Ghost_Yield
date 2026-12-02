# Ghost Yield — Project Audit

**Audit date:** 2026-12-02
**Audited revision:** `c219286` (branch `docs/readme-plain-summary`). The v2 changes on `feat/ghost-yield-v2` are summarised in [section 10](#10-status-after-v2).
**Scope:** everything tracked in the repository except vendored libraries (`ghost-yield-contract/lib/**`), plus the Initia SDK code paths the app relies on (InterwovenKit 2.8.0 auto-sign, minievm v1.2.21 authz).

This audit describes the code **as it was found**, before any v2 changes. A feature counts as "complete" only if it was verified in code or by running it, not because the README mentions it. Sections 1–9 keep the original findings, with later notes marked as such. Section 10 records what v2 changed.

---

## 1. Existing architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js page (app/page.tsx, one 544-line client component)"]
    IK["InterwovenKit 2.8 (wallet + auto-sign)"]
    VI["viem publicClient (reads)"]
  end
  subgraph Rollup["minievm rollup 'ghost-yield'"]
    RPC["CometBFT RPC :26657"]
    REST["REST :1317"]
    JRPC["EVM JSON-RPC :8545"]
    VAULT["GhostYieldVault.sol"]
    USDC["MockUSDC.sol"]
  end
  IDX["rollytics indexer :8080 (optional, unused by app code)"]
  UI --> IK -- "MsgCall txs" --> RPC
  UI --> VI -- "eth_call" --> JRPC
  JRPC --> VAULT
  JRPC --> USDC
  IDX -. polls .-> RPC
```

* **Writes** are Cosmos `MsgCall` transactions built in the page and signed through InterwovenKit (`requestTxSync`).
* **Reads** are `eth_call`s through viem against the rollup's EVM JSON-RPC endpoint.
* There is no backend. The rollytics indexer is configured in the chain metadata (`apis.indexer`), but **no app code reads from it**.

## 2. Technology stack

| Layer | Technology (version found) |
|---|---|
| Frontend | Next.js 16.2 (App Router), React 19.2, TypeScript 5 (strict), Tailwind CSS 4, shadcn/ui (new-york) |
| Wallet / signing | `@initia/interwovenkit-react` 2.8.0, wagmi 2, `@tanstack/react-query` 5 |
| Chain reads | viem 2 (JSON-RPC), `@initia/initia.js` 1.1 (address conversion only) |
| Contracts | Solidity `^0.8.20`, Foundry (forge 1.10.1), OpenZeppelin Contracts 5.6.1 and forge-std, **vendored as plain files** (not git submodules) |
| Chain | Initia minievm rollup, chain ID `ghost-yield`, native fee denom `GAS` (run locally as a standalone minievm v1.2.21 node) |
| Indexer | rollytics v1.0.60 (optional) |

## 3. Baseline results (before any change)

| Check | Command | Result |
|---|---|---|
| Contract tests | `forge test` | **9 passed, 0 failed** |
| Frontend lint | `npm run lint` | clean |
| Frontend type check | `npx tsc --noEmit` | clean |
| Frontend tests | — | **none exist** |
| Integration tests | — | **none exist** |
| Manual chain smoke test | mint → approve → deposit → compound → withdraw via `minitiad` | passes (single user) |

## 4. Feature inventory

| Feature | Status | Evidence |
|---|---|---|
| Wallet connection (InterwovenKit) | ✅ Complete | `openConnect` / `openWallet` in `page.tsx` |
| Mint MockUSDC | ✅ Complete | public `mint(address,uint256)` |
| Approve + deposit | ✅ Complete | two separate `MsgCall`s |
| Withdraw | ⚠️ Works, imprecise | float math (`parseFloat`); the "Set 95% / Max" workaround leaves dust |
| Compound | ✅ Complete (manual button) | `compound(address)` |
| Auto-sign enable/disable | ✅ Works | `autoSign.enable / disable` |
| "Ghost Operator compounds in the background" | ❌ **Not implemented** | No scheduler or background action exists. Auto-sign only removes pop-ups for actions the user clicks. |
| Session expiry / permissions shown in UI | ❌ Missing | UI shows enabled/disabled only |
| Vault-level stats (TVL, reserves, APR) | ❌ Missing | The contract exposes no aggregates |
| Transaction history | ❌ Missing | — |
| Analytics / charts | ❌ Missing | — |
| Indexer integration | ❌ Not used by the app | — |
| Deployment scripts | ❌ Missing | The contract README still references the Foundry template `Counter.s.sol` |
| Automated frontend / integration tests | ❌ Missing | — |

## 5. Security findings

Severity uses the usual scale: Critical (funds can be lost), High, Medium, Low, Informational.

### C-1 — Unfunded rewards are paid out of other depositors' principal (Critical, confirmed)

`GhostYieldVault` credits yield into `stakedBalance` but has no reward reserve. `withdraw` simply transfers tokens from the vault's balance, which is everyone's principal. Early withdrawers are paid with later withdrawers' deposits, so the vault becomes insolvent as soon as yield accrues.

Proof of concept (Foundry, run during the audit against the original contract):

```
Alice deposits 100, Bob deposits 100, 1000 s pass (0.1 %/s)
alice withdrew:      200.0
vault balance left:    0.0
bob is owed:         200.0   → bob.withdraw(1) reverts
```

The original test suite hides this: `setUp()` mints 1,000,000 tokens straight to the vault, which masks the shortfall.

### H-1 — Unrealistic, unbounded rate parameter (High for a finance product; demo-only here)

`rewardRate` is "1e18 = 100 % **per second**", has no upper bound, and is fixed at deploy time. The deployed value `1e15` equals 0.1 % per second, about 3,153,600 % simple APR. This can't be expressed as an honest annual yield, and there is no way to correct it after deployment.

### M-1 — No access control or emergency controls (Medium)

There is no owner, no pause, no way to fund or retire rewards, and no emergency exit. Any accounting bug would be permanent.

### M-2 — Auto-sign session scope is wider than the UI implies (Medium, SDK behaviour, verified in source)

Verified in `@initia/interwovenkit-react` 2.8.0 (`dist/index.js`):

* `autoSign.enable` grants the derived "ghost" wallet a **`GenericAuthorization` for `/minievm.evm.v1.MsgCall`**. While the session is active, the ghost key can call **any** EVM contract on the rollup as the user (for example `MockUSDC.approve`/`transfer`), not just the vault.
* The fee grant is an `AllowedMsgAllowance` (only `MsgExec`) wrapping a `BasicAllowance` with **no `spend_limit`**. Fees are bounded only by the expiry time.
* The duration picker offers 10 minutes (default), 1 hour, 1 day, 7 days and **"until revoked" (no expiry)**.
* Positive: the derived private key is produced from a signature over an origin-bound message and kept **in memory only**. Only the public key is cached in `localStorage`, and the key is zeroed when it is cleared.

minievm itself supports a tighter grant, `/minievm.evm.v1.CallAuthorization{contracts: [...]}` (`x/evm/types/authz.go`). However, InterwovenKit only creates `GenericAuthorization`, and `@initia/amino-converter` 1.0.18 has no amino converter for `evm/CallAuthorization`. EVM wallets (MetaMask, Privy) sign in amino-JSON mode, so the browser **cannot** create contract-scoped grants with the current SDK. This is an SDK limitation, not a choice the app can make.

> **Later findings (same day).**
> * The exposure is wider than token approvals. On minievm the native fee token GAS is also an ERC-20 contract (`0x042adD9e80f7a23Ab71D5e1d392af1d3928B7D05` locally), so a generic `MsgCall` grant lets the session key move the user's GAS as well. The integration test reproduces this (section 2A).
> * InterwovenKit **2.13.5** removes the SDK limitation. It adds `autoSignGrantPolicy` (`{ kind: "evm", contracts: [...] }` issues a `CallAuthorization`) and an amino patch that lets EVM wallets sign it. It also adds persistent key storage, on by default, which v2 turns off. See [section 10](#10-status-after-v2).

### M-3 — Misused SDK API hidden behind type casts (Medium, correctness)

* `requestTxSync({ ..., autoSign, feeDenom })`: neither field exists on `TxRequest` in 2.8.0, so both are silently ignored. The `as unknown as` cast hides this.
* `autoSign.enable(CHAIN_ID, { permissions: [...] })`: `permissions` is not an option. The real permissions come from the provider's `enableAutoSign` flag, which defaults to `MsgCall` for minievm.

The app happens to behave correctly, but the code suggests controls that don't exist.

### M-4 — Success is reported before the transaction is final (Medium, UX/correctness)

`requestTxSync` returns after broadcast (`CheckTx`), not after inclusion in a block. The UI immediately shows "submitted" and refreshes balances, so it can show stale data. A transaction that fails in `DeliverTx` is never reported.

### L-1 — Float arithmetic on 18-decimal amounts (Low)

Withdraw validation uses `parseFloat`. Exact full withdrawals are unreliable, so the UI offers "Set 95%".

### L-2 — Silent fallback to stale contract addresses (Low)

When the env vars are missing, the code silently falls back to addresses from a rollup that no longer exists. Every call then fails with confusing errors.

### L-3 — `transferFrom` without SafeERC20 or balance-delta checks (Low)

This is fine for MockUSDC, but unsafe for non-standard or fee-on-transfer tokens if the vault is ever reused.

### I-1 — Informational

* Repository hygiene: `.DS_Store` and `frontend/.claude/settings.local.json` (machine-specific Windows paths) are tracked, and `.gitignore` contains Windows-style path entries.
* `@initia/icons-react` is an unused dependency. Most shadcn components are unused; the page uses inline styles.
* `Compounded` is emitted even when the reward is 0.
* MockUSDC uses 18 decimals (real USDC uses 6) and anyone can mint it. That is intended for a faucet test token and is documented as such.
* The README "Deployment Details" refer to a rollup that no longer exists, and `.initia/submission.json` points at a different repository URL.

## 6. Performance concerns

* Four sequential React state updates per refresh, and no caching or deduplication of reads. The page re-renders the whole 544-line component on each keystroke.
* Reads are not batched. Each refresh sends 4 separate JSON-RPC requests, although viem's HTTP batching would combine them into one.
* No polling or invalidation strategy: balances only refresh after an action or a manual refresh.
* Locally, the rollup only produces blocks when there are transactions (`create_empty_blocks = false`). As a result, on-chain time (and so any `eth_call` result that depends on time) only moves forward on new blocks.

## 7. Technical debt

* A single monolithic component mixes configuration, ABIs, data fetching, transaction logic and presentation.
* Inline styles duplicate the design tokens already defined in `globals.css`.
* `wagmi` is configured with Ethereum `mainnet` and viem reads use the `mainnet` chain object for a local rollup. This is harmless for reads, but misleading.
* No deployment automation, no local-chain bootstrap script, and no environment validation.

## 8. Recommended improvements and implementation priorities

| Priority | Item | Why |
|---|---|---|
| **P0** | Vault v2: explicitly funded reward reserve, global reward index, annual rate in basis points, cap on rewards owed, `Ownable2Step` + `Pausable`, emergency exit, SafeERC20 plus balance-delta checks | Fixes C-1, H-1, M-1 and L-3 |
| **P0** | Wait for inclusion of every transaction; exact `bigint` amount handling; no fallback addresses; typed config validation | Fixes M-3, M-4, L-1 and L-2 |
| **P1** | Ghost Operator panel built from **on-chain** authz and feegrant data: scope, expiry countdown, fee allowance, revoke/renew, session activity from the indexer, and an opt-in auto-compound that only runs while a session is active | Makes the core idea real and honest about M-2 |
| **P1** | Dashboard with vault transparency (deposits, reserve, rewards owed, runway, APR, last block) and position data | Requirement: real data only |
| **P1** | Tests: Foundry unit, fuzz and invariant tests (solvency); Vitest unit and component tests; chain integration test covering the user journey and session enforcement; Playwright browser smoke test | Proves correctness |
| **P2** | Transaction history and portfolio charts from on-chain event logs; responsive design system; loading, empty and error states | Product polish |
| **P2** | Deployment and local-chain scripts; README, ARCHITECTURE, SECURITY, TESTING and CONTRIBUTING docs; portfolio materials | Reproducibility and presentation |
| ~~Deferred~~ Done | Contract-scoped auto-sign sessions (`CallAuthorization`) | Initially blocked by the SDK (see M-2). Unblocked by InterwovenKit 2.13.5 and implemented in v2. |

## 9. Architectural decisions (trade-offs)

These are recorded in more detail in `ARCHITECTURE.md`.

1. **Reward accounting: global index with a funded reserve, versus per-user timestamps.** A global reward index (the pattern used by Compound and Synthetix) keeps total obligations computable in O(1), stays correct when the rate changes, and makes the solvency invariant `token balance ≥ principal + reserve` and `owed ≤ reserve` provable. It costs a slightly more complex contract and changes the ABI, which requires a redeploy (acceptable: test tokens on a local chain).
2. **Pause semantics.** Pausing stops deposits, compounding and rate changes. **Withdrawals and `emergencyWithdraw` are never paused**, so an admin can't trap user funds. The trade-off is that a pause can't freeze withdrawals during an incident. *As built,* rate changes aren't paused: `setAprBps` still works while the vault is paused, and it accrues at the previous rate first ([ADR 2](ARCHITECTURE.md#adr-2-pausing-never-blocks-exits)).
3. **Auto-sign permission model.** Keep InterwovenKit's built-in auto-sign (it works with EVM wallets), show its real scope from the chain, and document the limitation. The alternative, a custom `CallAuthorization` signer, would break amino signing for MetaMask and Privy users. *Superseded:* InterwovenKit 2.13.5 issues `CallAuthorization` itself, so v2 scopes sessions to the vault ([ARCHITECTURE.md, ADR 3](ARCHITECTURE.md#adr-3-ghost-operator-sessions-scoped-on-chain-to-the-vault)).
4. **Data source for history and charts.** On-chain event logs (`eth_getLogs`) are the primary source: they are always available and verifiable. The indexer is used only where it adds information (session-wallet activity, grant timestamps), with an explicit "indexer unavailable" state.
5. **Charts.** Small dependency-free SVG components instead of a charting library, which keeps the bundle and dependency surface small.
6. **Local block cadence.** Configure the local node to produce an empty block every few seconds, so time-based on-chain reads (pending rewards) progress the way they would on a live rollup.

## 10. Status after v2

Status on 2026-12-02, branch `feat/ghost-yield-v2`. Test evidence refers to [TESTING.md](TESTING.md); all suites pass.

| Finding | Status | What changed | Evidence |
|---|---|---|---|
| **C-1** Unfunded rewards paid from principal | ✅ Fixed | Global reward index paid only from a funded reserve, capped at the unallocated reserve; rounding favours the vault | Invariants `vaultIsSolvent`, `accruedRewardsWithinReserve`, `claimsCoveredByAccruedRewards` (16,384 calls per run; 128,000 in a deep run); `test_regression_everyDepositorCanExit`, `test_rewardsAreCappedByReserve`, `test_unfundedVault_paysNoRewardsButReturnsPrincipal`; integration section 3 |
| **H-1** Unbounded per-second rate | ✅ Fixed | Annual rate in basis points, capped at 1,000%, changeable by the owner without retroactive effect | `test_setApr_revertsAboveMax`, `test_setApr_accruesAtPreviousRateFirst`, `testFuzz_pendingRewards_followsFormula` |
| **M-1** No access control or emergency controls | ✅ Fixed | `Ownable2Step`, `Pausable` (deposits and compounding only), `emergencyWithdraw`, and `withdrawUnallocatedRewards`, which can't touch rewards already owed | `test_onlyOwner_canAdminister`, `test_ownershipTransferIsTwoStep`, `test_pause_blocksDepositsAndCompounding_butNeverExits`, `test_emergencyWithdraw_returnsPrincipalAndForfeitsRewards`, `test_withdrawUnallocated_cannotTouchOwedRewards` |
| **M-2** Session scope wider than the UI implied | ✅ Fixed, with one residual | InterwovenKit 2.13.5 with `autoSignGrantPolicy`: a `CallAuthorization` for the vault only; `autoSignStorage="memory"`; the panel reads and explains the live grant. **Residual:** the fee allowance still has no spend limit (no SDK option), shown as a warning. | Integration 2A (old grant's reach, including GAS) and 2B (scoped grant rejects token and GAS calls); the e2e journey asserts the grant's type and contract list and inspects browser storage (the check is mutation-verified) |
| **M-3** SDK options hidden behind casts | ✅ Fixed | No casts around InterwovenKit calls; only real options are used (`defaultDuration`, the grant policy, storage) | `tsc --noEmit` clean; `use-tx` and `ghost-operator` component tests |
| **M-4** Success reported before inclusion | ✅ Fixed | `requestTxBlock` / `submitTxBlock`; the block height, or the chain's error mapped to plain language | `hooks/use-tx.test.tsx`, `lib/tx-errors.test.ts`, the e2e journey |
| **L-1** Float arithmetic | ✅ Fixed | `bigint` base units end to end; exact parsing; Max uses `withdrawAll` | `lib/amounts.test.ts`, `lib/validation.test.ts`, `components/action-panel.test.tsx` |
| **L-2** Silent fallback addresses | ✅ Fixed | Validated config with no address defaults; problems listed on screen | `lib/config.test.ts`; the production build without configuration in CI |
| **L-3** No SafeERC20 or balance-delta checks | ✅ Fixed | `SafeERC20` plus an exact-receipt check | `test_deposit_rejectsFeeOnTransferToken` |
| **I-1** Hygiene | ◐ Partly | Unused components and `@initia/icons-react` removed; `.gitignore` fixed (Windows path, `.DS_Store`, Playwright output, `.env.example`); `Compounded` no longer emitted for 0 (`test_compound_withoutRewardsDoesNotEmit`); README rewritten | Still tracked, recommended to untrack: `.DS_Store`, `frontend/.claude/settings.local.json`. `.initia/submission.json` is unchanged: it still names the original hackathon submission's repository and v1 contract |

**Feature inventory after v2.** Every ❌ in [section 4](#4-feature-inventory) is now implemented:

* the Ghost Operator does compound in the background (opt-in, while the tab is open and a session is active);
* session expiry and permissions are shown from on-chain state;
* the vault exposes aggregates (`getVaultStats`);
* transaction history, charts with time filters, and the indexer integration (session-key activity) are in place;
* deployment and integration scripts exist;
* frontend, integration and end-to-end tests exist.

**Performance concerns** from [section 6](#6-performance-concerns): reads are now one batched JSON-RPC request per snapshot, cached and polled by TanStack Query, and the local node produces a block at least every 2 s.

**New since the audit**

* Next.js upgraded from 16.2.4 to 16.4.6 for its security advisories.
* InterwovenKit upgraded from 2.8.0 to 2.13.5 to fix M-2. This brings in `@initia/amino-converter` 1.0.19, which can encode the scoped grant.
* `npm audit` still reports 71 advisories (3 critical), almost all in tooling or wallet SDK dependencies. Analysed by dependency path in [SECURITY.md](SECURITY.md#dependencies).
