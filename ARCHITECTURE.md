# Architecture

How Ghost Yield is put together and why. For the security model see [SECURITY.md](SECURITY.md); for how it's tested see [TESTING.md](TESTING.md).

## Contents

1. [System overview](#system-overview)
2. [Repository layout](#repository-layout)
3. [Vault contract](#vault-contract)
4. [Frontend](#frontend)
5. [Key flows](#key-flows)
6. [Decision records](#decision-records)

## System overview

Ghost Yield has no backend. A static Next.js page talks directly to an Initia minievm rollup and, optionally, to the rollup's indexer.

```mermaid
flowchart LR
  subgraph Browser["Browser (static Next.js app)"]
    UI["Dashboard · action panel · Ghost Operator panel"]
    RQ["TanStack Query cache"]
    VIEM["viem read client<br/>(JSON-RPC batching)"]
    IK["InterwovenKit 2.13<br/>wallet + auto-sign"]
    KEY["Session key<br/>(memory only)"]
  end
  subgraph Rollup["minievm rollup 'ghost-yield'"]
    JRPC["EVM JSON-RPC :8545"]
    REST["Cosmos REST :1317"]
    RPC["CometBFT RPC :26657"]
    subgraph State
      VAULT["GhostYieldVault"]
      USDC["MockUSDC"]
      AUTHZ["x/authz grants"]
      FEE["x/feegrant allowances"]
    end
  end
  IDX["rollytics indexer :8080<br/>(optional)"]

  UI --> RQ
  RQ -- "eth_call · eth_getLogs<br/>(pinned block)" --> VIEM --> JRPC
  RQ -- "grants · allowances · GAS balance" --> REST
  RQ -- "session-key activity" --> IDX
  UI -- "MsgCall / MsgExec" --> IK --> RPC
  IK --- KEY
  JRPC --> VAULT & USDC
  REST --> AUTHZ & FEE
  IDX -. "follows blocks" .-> RPC
```

* **Reads** go straight to the chain: contract state and event logs through the EVM JSON-RPC, session grants and GAS balances through the Cosmos REST API.
* **Writes** are Cosmos transactions carrying `/minievm.evm.v1.MsgCall` messages, signed through InterwovenKit by the user's EVM wallet. Ghost Operator transactions are `MsgExec`s signed by the session key.
* **The indexer is optional.** It supplies the history of what the session key signed (a Cosmos-level fact that EVM logs don't record). Without it, that one list shows an "unavailable" state and everything else keeps working.

## Repository layout

```
ghost-yield-contract/        Foundry project
  src/GhostYieldVault.sol    the vault (reward index + funded reserve)
  src/MockUSDC.sol           faucet test token, 18 decimals
  test/                      unit + fuzz tests, invariant suite, malicious-token mocks
  lib/                       forge-std, OpenZeppelin (vendored, not submodules)
frontend/                    Next.js 16 app (App Router, React 19, Tailwind 4)
  app/                       layout, providers (wagmi, Query, InterwovenKit), asset-list route
  components/                dashboard, position hero, action panel, Ghost Operator,
                             vault transparency, ledger, charts/, ui/ primitives
  hooks/                     vault snapshot, ledger, Ghost session, tx pipeline, auto-compound
  lib/                       config, amounts, validation, vault math, msgs, ledger replay,
                             session assessment, tx error mapping, generated ABIs
  e2e/                       Playwright journey + smoke tests, injected test wallet
scripts/                     deploy-local.sh, integration-test.sh, lib.sh (bash, minitiad)
docs/screenshots/            captured by the Playwright suite
.github/workflows/ci.yml     contracts + frontend checks that don't need a chain
```

## Vault contract

`GhostYieldVault` is a single-asset savings vault. It pays a fixed, owner-set APR, **only out of a reward reserve that someone has funded in advance**.

### Accounting

Each user has a `principal`: deposits plus compounded rewards, minus withdrawals. Rewards accrue through a global index, the pattern used by Compound and Synthetix staking:

```
owed over dt seconds = totalPrincipal × aprBps × dt / (10,000 × 31,536,000)   capped at the unallocated reserve
rewardIndex         += owed × 1e27 / totalPrincipal
a user's pending     = principal × (rewardIndex − user's indexSnapshot) / 1e27
```

* Between two updates the vault accrues **simple interest**. Each time a user's rewards are realized (`compound`, or any deposit or withdrawal, which compound first), they move from the reserve into that user's principal, so the user's growth compounds in discrete steps. `test_multipleCompounds_followDiscreteCompoundingFormula` and `test_compoundingBeatsSimpleInterest` check this.
* **Allocation rounds up and user rewards round down**, so the sum of what users can claim never exceeds what the vault has set aside.
* **Accrual is capped at the unallocated reserve.** If the reserve runs dry, rewards stop; principal is never touched. Funding the reserve again isn't retroactive.
* Updating the index costs O(1) whatever the number of depositors. Total obligations are always known, which is what makes the solvency invariants checkable.

### State and views

| Storage | Meaning |
|---|---|
| `totalPrincipal` | Owed to depositors as principal |
| `rewardReserve` | Funded rewards not yet moved into any principal |
| `accruedRewards` | Part of the reserve already earned by depositors |
| `totalRewardsDistributed` | Lifetime rewards realized into principals |
| `aprBps`, `rewardIndex`, `lastAccrualTime` | Accrual state |

`getVaultStats()` returns these as of the current block, plus the vault's token balance, `rewardsPerSecond` and `runwaySeconds` (how long the unallocated reserve lasts at today's deposits and APR). `getPosition(user)` returns principal, pending rewards, lifetime rewards and the last update time.

### Events

Every state change emits an event carrying the amount and the resulting balance: `Deposited`, `Withdrawn`, `Compounded`, `EmergencyWithdrawn`, `RewardsFunded`, `UnallocatedRewardsWithdrawn`, `AprUpdated`, plus OpenZeppelin's `Paused`, `Unpaused` and ownership events. The frontend rebuilds all history and charts from these.

## Frontend

### Data flow

| Data | Hook | Source | Refresh |
|---|---|---|---|
| Vault stats, owner, position, wallet balance, allowance, GAS balance | `useVaultSnapshot` | `eth_call`s pinned to one block, plus REST for GAS | Every 3 s |
| Every vault event since deployment, with block times | `useLedger` | `eth_getLogs` in 50,000-block chunks, cached per vault | When the snapshot's block advances |
| Session grants and fee allowances | `useGhostSession` | REST `x/authz` and `x/feegrant` | Every 10 s |
| What the session key has signed, when the session started | `useGhostSession` | rollytics indexer | Every 10 s |

`viem` batches concurrent JSON-RPC calls, so a snapshot costs one HTTP request.

### Transactions

`TxProvider` (`hooks/use-tx.tsx`) is the only place that sends transactions:

* `send` uses InterwovenKit's `requestTxBlock`: it opens the confirmation drawer and resolves once the transaction is **in a block**. During a session, approving the drawer signs with the session key instead of asking the wallet.
* `sendWithSession` uses `submitTxBlock`, which signs without the drawer. Only the Ghost Operator's auto-compounding uses it.
* One transaction is in flight at a time. Toasts show progress, the block height on success, or a plain-language error from `lib/tx-errors.ts`. Relevant queries are invalidated afterwards.

Before anything is signed, `lib/validation.ts` checks the same conditions the contract would (amount format and range, balance, pause state, GAS for fees). minievm returns no revert data, so these checks are what explain a failure to the user.

### Presentation

* **Position hero.** Principal plus pending rewards. Between blocks, the last digits are projected from the contract's formula (`lib/vault-math.ts`, anchored to the local clock when the snapshot arrived) and re-synced on every block.
* **Vault transparency.** Every figure from `getVaultStats`, plus three checks recomputed in the browser: the vault holds every token it owes; rewards owed are covered by the reserve; and the event history explains the current state (see [ADR 7](#adr-7-the-event-log-is-the-history-and-is-reconciled-with-storage)).
* **Charts.** Dependency-free SVG step charts with 24 h / 7 d / 30 d / all ranges and a table view. They are keyboard operable (arrow keys, Home, End, Escape) and announce the focused point through an `aria-live` region.
* **Design tokens** live in `app/globals.css`: a pale "fog" ground with ink text, copper for principal and verdigris for rewards, and reserved status colours (good, warning, critical) that always come with an icon and a label. Type is Archivo. Motion is limited and respects `prefers-reduced-motion`.

## Key flows

### Deposit (approval and deposit in one transaction)

```mermaid
sequenceDiagram
  actor U as User
  participant A as Action panel
  participant IK as InterwovenKit
  participant C as Rollup
  U->>A: Deposit 100 mUSDC
  A->>A: validateDeposit (amount, balance, paused, GAS)
  A->>IK: requestTxBlock([MsgCall approve(vault, 100), MsgCall deposit(100)])
  IK->>U: Confirm drawer, then wallet signature
  IK->>C: broadcast one Cosmos tx
  C->>C: approve, then deposit (both succeed or both revert)
  C-->>IK: included in block N
  IK-->>A: height N
  A->>A: toast "Deposited", refresh snapshot and ledger
```

The approval appears only when the current allowance is too small, and it's for the exact amount, so no standing allowance is left behind. The integration test shows that when the deposit half fails, the approval is rolled back too.

### Ghost Operator session and auto-compound

```mermaid
sequenceDiagram
  actor U as User
  participant P as Ghost Operator panel
  participant IK as InterwovenKit
  participant C as Rollup
  U->>P: Start session (10 min)
  P->>IK: autoSign.enable(chainId, defaultDuration)
  IK->>U: Sign origin-bound message (derives the session key, kept in memory)
  IK->>U: Confirm drawer
  IK->>C: MsgGrant (CallAuthorization, vault only) + MsgGrantAllowance (MsgExec only)
  C-->>P: grants readable via REST
  P->>P: assessDelegate checks scope, expiry, fee scope, key match
  U->>P: Compound automatically (every minute)
  loop while the tab is open and the session is active
    P->>P: re-check the latest snapshot (pending rewards, paused, GAS)
    P->>IK: submitTxBlock(MsgCall compound(user))
    IK->>C: MsgExec signed by the session key, fee from the user's allowance
    C->>C: authz checks the grant (vault only, not expired)
    C-->>P: included, toast "Ghost Operator compounded…"
  end
  U->>P: End session
  P->>IK: autoSign.disable sends MsgRevoke + MsgRevokeAllowance
```

## Decision records

Each record states the context, the decision and its trade-offs.

### ADR 1: Global reward index with a funded reserve

* **Context.** v1 credited yield without any reserve, so early withdrawers were paid out of later depositors' principal (audit finding C-1).
* **Decision.** Accrue through a global index and pay rewards only from an explicitly funded reserve, capped at what is unallocated.
* **Trade-offs.** Solvency becomes a provable invariant and obligations cost O(1) to compute. The contract is more complex and the ABI changed, so it had to be redeployed (acceptable on a local chain with test tokens). Yield stops when the reserve runs out, and the dashboard shows the runway.

### ADR 2: Pausing never blocks exits

* **Decision.** `pause` stops deposits and compounding only. `withdraw`, `withdrawAll` and `emergencyWithdraw` always work.
* **Trade-offs.** An owner can't trap funds, but a pause can't freeze withdrawals during an incident either. For a vault holding other people's money, the guarantee is worth more than the extra lever.

### ADR 3: Ghost Operator sessions scoped on chain to the vault

* **Context.** InterwovenKit 2.8 granted `GenericAuthorization` for `MsgCall`, which lets the session key call any contract as the user. On minievm, GAS is itself an ERC-20, so that covered every asset the user held. 2.8 couldn't build a narrower grant that an EVM wallet could sign.
* **Decision.** Upgrade to InterwovenKit 2.13.5 and set `autoSignGrantPolicy` to `{ kind: "evm", contracts: [vault] }`, which grants a minievm `CallAuthorization` for the vault only. Set `autoSignStorage: "memory"` so the session key is never written to browser storage.
* **Trade-offs.**
  * *Gained:* the chain itself rejects any call from the session key to another contract. This is verified by the integration test, and the browser test asserts the exact grant.
  * *Kept:* deposits and withdrawals during a session still go through the drawer, but without a wallet signature request.
  * *Costs:* a large SDK upgrade, revalidated by the full test suite. Memory-only storage means a reload ends the usable session (the grant then expires or is revoked).
  * *Still open:* the fee allowance has no spend limit (InterwovenKit has no option for one), and function-level limits (`selectors`) would only be enforced in the SDK.
* **Rejected.** A custom signer issuing `CallAuthorization` directly, which would have meant maintaining amino signing for EVM wallets ourselves.

### ADR 4: Approval and deposit in one transaction, for the exact amount

* **Decision.** Put `approve(exact amount)` and `deposit` in the same Cosmos transaction when an approval is needed.
* **Trade-offs.** One confirmation instead of two, no standing allowance a leaked session key could use, and atomicity (a failed deposit leaves no approval). The drawer shows two "Call" messages, which is less self-explanatory than a single call, so the action panel explains it under the button.

### ADR 5: Wait for block inclusion

* **Context.** v1 used `requestTxSync`, which returns after `CheckTx`. Failures during execution were never reported and balances refreshed too early (audit finding M-4).
* **Decision.** Use `requestTxBlock` and `submitTxBlock`, and report the block height or the chain's error.
* **Trade-offs.** The user waits about one block (blocks come at least every 2 s locally) before seeing "Deposited". What they see is then true.

### ADR 6: One snapshot per block

* **Decision.** Read vault stats, position, balance and allowance at a single pinned block number.
* **Trade-offs.** The numbers on screen are always mutually consistent (pending rewards never exceed the reserve shown next to them). It costs one extra `eth_getBlock` per refresh, batched with the reads.

### ADR 7: The event log is the history, and is reconciled with storage

* **Decision.** History and charts come from `eth_getLogs` since the deploy block, not from the indexer. The ledger replays event amounts (never the "after" fields) and compares the resulting totals with the contract's storage at the same block: principal, reserve and rewards paid must match to the last wei.
* **Trade-offs.** It works without the indexer, it is verifiable, and the reconciliation catches a history that doesn't explain the state. The first load scans from the deploy block; ranges are cached because CometBFT blocks are final, and the scan runs in 50,000-block chunks. A long-lived production deployment would want an indexer-backed history with the same reconciliation.

### ADR 8: Dependency-free SVG charts

* **Decision.** Small SVG step charts written for this app, with no charting library.
* **Trade-offs.** A small bundle, full control over accessibility (keyboard navigation, live announcements, table view) and over formatting, at the cost of writing and testing axis, tick and marker logic ourselves (`components/charts/time-series.test.tsx`).

### ADR 9: Validated configuration with no fallback addresses

* **Decision.** `lib/config.ts` validates every `NEXT_PUBLIC_*` value. When something is missing or malformed, the app lists the problems instead of rendering.
* **Trade-offs.** A misconfigured deployment fails loudly instead of quietly talking to another deployment's contracts (audit finding L-2). The production build works without configuration, which CI relies on.

### ADR 10: Auto-compounding in the browser, not a keeper service

* **Decision.** Auto-compounding runs in the open tab, only while a session is active, and checks the same rules as the Compound button before each run.
* **Trade-offs.** No server holds keys and no infrastructure is needed, but nothing compounds after the tab closes. `compound(user)` is permissionless, so a keeper could be added later without any new trust: it can only ever add to a user's principal.

### ADR 11: Smaller UI decisions

* **Toasts at the top.** InterwovenKit's Approve and Reject buttons sit at the bottom of its drawer, where bottom toasts covered them. The toaster is at the top centre, offset below the header.
* **An asset list for InterwovenKit.** InterwovenKit reads symbols and decimals from `chain.metadata.assetlist`. The app serves `/assetlist.json` from its own config, so the drawer shows fees in GAS rather than as bare base units. Local fees are tiny (gas price 0.015 base units, 18 decimals), so the drawer shows them as 0.00000000 GAS.
* **No HTML entities in JSX text.** Next's compiler dropped the space before an entity in multi-line JSX text ("12%APR"). An ESLint rule forbids entities in JSX text, and the browser tests check the affected sentences.
* **Local block cadence.** The local node is configured with `create_empty_blocks_interval = "2s"`. Time-based reads such as pending rewards then advance as they would on a live rollup, instead of only when someone sends a transaction.
