# Ghost Yield

A savings vault on an Initia EVM rollup where a session key, the **Ghost Operator**, compounds your yield for you: no wallet signature for every step, and only within permissions the chain itself enforces.

![Your position, with the action panel](docs/screenshots/dashboard-position.png)

> **Status:** a development project on a local rollup with a test token anyone can mint. The yield is simulated and the contracts haven't been audited. See [Security considerations](#17-security-considerations).

## Contents

1. [Introduction](#1-introduction)
2. [Problem](#2-problem)
3. [Solution](#3-solution)
4. [Key features](#4-key-features)
5. [Technology stack](#5-technology-stack)
6. [Architecture](#6-architecture)
7. [The Ghost Operator](#7-the-ghost-operator)
8. [Smart contract architecture](#8-smart-contract-architecture)
9. [How yield is calculated](#9-how-yield-is-calculated)
10. [Installation](#10-installation)
11. [Local blockchain setup](#11-local-blockchain-setup)
12. [Contract deployment](#12-contract-deployment)
13. [Environment configuration](#13-environment-configuration)
14. [Testing](#14-testing)
15. [Demo walkthrough](#15-demo-walkthrough)
16. [Screenshots](#16-screenshots)
17. [Security considerations](#17-security-considerations)
18. [Known limitations](#18-known-limitations)
19. [Future improvements](#19-future-improvements)

More detail: [ARCHITECTURE.md](ARCHITECTURE.md) · [SECURITY.md](SECURITY.md) · [TESTING.md](TESTING.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [PROJECT_AUDIT.md](PROJECT_AUDIT.md) · [Portfolio notes](docs/PORTFOLIO.md)

## 1. Introduction

Ghost Yield is a savings vault for digital dollars on Initia, in four steps:

1. **Get test dollars.** Mint free mUSDC, a play-money stand-in for a dollar stablecoin.
2. **Deposit them.** Your deposit earns a fixed yearly rate, accruing every second.
3. **Compound.** Moving the yield you've earned into your deposit makes the yield earn yield too.
4. **Withdraw** your deposit and everything it has earned, whenever you like.

**Why "Ghost"?** In most blockchain apps every action asks your wallet for a signature. Ghost Yield uses Initia's auto-signing instead: you approve once, for a limited time, and only for this vault. A session key then compounds for you in the background, the "Ghost Operator", and the dashboard shows exactly what the chain allows it to do.

The project grew out of an Initia hackathon submission (see [the original submission](#original-hackathon-submission)). Version 2 rebuilt the vault around a funded reward reserve, scoped the session key to the vault, and added a transparency dashboard and four layers of tests.

## 2. Problem

* **Compounding is tedious on chain.** Each compound is a transaction, and each transaction means a wallet signature. Small, frequent actions are exactly the ones people stop doing.
* **Delegation usually means over-trusting.** Letting a bot or a "session" act for you typically means handing a server your key, or granting a key that can do far more than the job needs. With InterwovenKit's default auto-sign grant, a session key could call *any* contract as the user. On minievm, where even the gas token is an ERC-20, that covers everything in the wallet.
* **"Yield" that is really other people's deposits.** A vault that credits interest without a funded source pays early withdrawers out of later depositors' money. The first version of this vault had exactly that bug ([audit finding C-1](PROJECT_AUDIT.md#c-1--unfunded-rewards-are-paid-out-of-other-depositors-principal-critical-confirmed)).

## 3. Solution

* **A vault that can always pay.** Rewards come only from a reserve funded in advance and are capped by it. The vault's token balance always covers every depositor's principal plus every reward owed. The invariant tests check this after every one of 16,384 random calls per run, and 128,000 in a deeper run.
* **A session key scoped by the chain.** The Ghost Operator's on-chain grant is a minievm `CallAuthorization` that names only the vault contract. The chain rejects anything else the key signs: token transfers, moving GAS, other messages.
* **Nothing to take on trust.** The dashboard reads the grant back from the chain and reports what it actually permits. It also recomputes the vault's solvency from storage and replays every event since deployment to confirm the history explains the current state.

## 4. Key features

**Vault**
* Fixed, owner-set APR (capped at 1,000%), paid only from a funded reserve; rewards stop if the reserve runs out, and principal is never touched
* `compound(user)` callable by anyone, because it can only add to that user's principal
* Withdrawals and an emergency exit that a pause can never block
* Two-step ownership, reentrancy protection, and rejection of tokens that deliver less than requested

**Ghost Operator** (InterwovenKit auto-sign)
* Sessions of 10 minutes, 1 hour or 1 day, scoped on chain to the vault
* A live countdown, plus the on-chain grant and fee allowance explained in plain language
* Opt-in auto-compounding while the tab is open, with the same checks as the Compound button
* A log of what the session key signed, from the rollup indexer
* Renew or end the session in one transaction; revoke keys left over from other sessions
* The session key is kept in memory only, never in browser storage

**Dashboard**
* Your position, ticking between blocks from the contract's own formula and re-synced every block
* Vault transparency: deposits, reserve, rewards owed, free reserve, runway, APR, status, and three solvency checks
* Charts for 24 h, 7 days, 30 days or all time, with a table view and keyboard access
* A ledger of every vault event since deployment
* Exact amounts (no floating point), pre-flight validation, and confirmations that wait for the block

## 5. Technology stack

| Layer | Technology |
|---|---|
| Chain | Initia minievm rollup (v1.2.21): EVM execution plus Cosmos SDK modules (x/authz, x/feegrant); native fee token GAS |
| Contracts | Solidity 0.8.30, Foundry 1.10 (forge, cast), OpenZeppelin Contracts 5.6.1 |
| Wallet and signing | InterwovenKit 2.13.5 (`@initia/interwovenkit-react`), wagmi 2.17 |
| Frontend | Next.js 16.4 (App Router; the page is prerendered statically, with no server code), React 19.2, TypeScript 5.9 (strict), Tailwind CSS 4, Radix UI primitives |
| Data | viem 2 (batched JSON-RPC), TanStack Query 5, Cosmos REST, rollytics indexer (optional) |
| Testing | Foundry unit, fuzz and invariant tests; Vitest 5 and Testing Library; bash integration tests with `minitiad` and `cast`; Playwright 1.65 |
| CI | GitHub Actions: contract and frontend checks |

## 6. Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser: static Next.js app"]
    UI["Dashboard · actions · Ghost Operator"]
    IK["InterwovenKit<br/>(wallet + auto-sign)"]
    KEY["Session key<br/>(memory only)"]
  end
  subgraph Rollup["minievm rollup"]
    EVM["EVM: GhostYieldVault, MockUSDC"]
    COSMOS["Cosmos: x/authz, x/feegrant, x/bank"]
  end
  IDX["rollytics indexer<br/>(optional)"]
  UI -- "eth_call / eth_getLogs (JSON-RPC)" --> EVM
  UI -- "grants, allowances, GAS (REST)" --> COSMOS
  UI -- "session-key activity" --> IDX
  UI --> IK -- "MsgCall, MsgExec (CometBFT RPC)" --> Rollup
  IK --- KEY
  IDX -. "follows blocks" .-> Rollup
```

* No backend. Every figure is read from the chain when the page needs it; a snapshot is taken at one pinned block every 3 seconds.
* Writes are Cosmos transactions carrying EVM calls (`MsgCall`), signed through InterwovenKit. Ghost Operator transactions are `MsgExec`s signed by the session key.
* History and charts are rebuilt from the vault's events and reconciled against storage. The indexer only adds what EVM logs can't show: which transactions the session key signed.

Flows, data refresh and the design decisions with their trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md).

## 7. The Ghost Operator

The Ghost Operator is InterwovenKit's **auto-sign** session, configured so the chain limits it to this vault.

**Starting a session** asks your wallet to sign twice:

1. A signature over a message bound to the site's origin. InterwovenKit derives the session key from it and keeps the key **in this tab's memory only**.
2. One transaction that grants the key:
   * an **x/authz `CallAuthorization`** listing only the vault contract, and
   * an **x/feegrant allowance** that pays fees from your GAS, only for `MsgExec`.

   Both expire with the session.

```mermaid
sequenceDiagram
  actor You
  participant App as Ghost Yield
  participant Key as Session key
  participant Chain as Rollup
  You->>App: Start session (10 min, 1 h or 1 day)
  App->>Chain: grant CallAuthorization(vault) + fee allowance (MsgExec only)
  loop Compound automatically
    App->>Key: compound(you)
    Key->>Chain: MsgExec(MsgCall vault.compound), fee from your allowance
    Chain-->>App: accepted (vault only, before expiry)
  end
  You->>App: End session
  App->>Chain: revoke grant + allowance
```

**What the chain lets it do**

| The session key can | The chain rejects |
|---|---|
| Call the vault as you: compound, deposit, withdraw (withdrawals always pay out to you) | Calls to any other contract, including token transfers and GAS's own ERC-20 |
| Pay fees from your GAS, through the allowance, for `MsgExec` only | Any non-EVM message (`MsgSend`, staking, new grants) |
| Act until the session expires or you end it | Anything after expiry or revocation |

**In the app:** the Ghost Operator panel shows a countdown, what the session can do, and a "Verified on chain" list built from the live grant. An optional auto-compounder runs every 1, 5 or 15 minutes while the tab is open and the session is active. Each run re-checks pending rewards, the pause state and your GAS balance first. If a run ever falls back to a wallet prompt and you decline it, auto-compounding switches itself off.

Remaining caveats (the fee allowance has no cap; the scope is the whole vault contract rather than single functions) are covered in [SECURITY.md](SECURITY.md#ghost-operator-sessions-auto-sign).

## 8. Smart contract architecture

| Contract | Role |
|---|---|
| [`GhostYieldVault.sol`](ghost-yield-contract/src/GhostYieldVault.sol) | The vault: principal, reward index, funded reserve, owner controls |
| [`MockUSDC.sol`](ghost-yield-contract/src/MockUSDC.sol) | Test token, 18 decimals, `mint` open to anyone |

Built on OpenZeppelin's `Ownable2Step`, `Pausable`, `ReentrancyGuard` and `SafeERC20`.

| Function | Who | What it does |
|---|---|---|
| `deposit(amount)` | Anyone | Compounds pending rewards, then pulls exactly `amount` (rejects tokens that deliver less) |
| `withdraw(amount)` / `withdrawAll()` | Depositor | Compounds, then pays out; `withdrawAll` leaves no dust |
| `compound(user)` | Anyone | Moves `user`'s pending rewards from the reserve into their principal |
| `emergencyWithdraw()` | Depositor | Returns principal without touching reward accounting; forfeits pending rewards |
| `fundRewards(amount)` | Anyone | Adds to the reward reserve (never retroactive) |
| `withdrawUnallocatedRewards(to, amount)` | Owner | Reclaims only reserve that isn't owed to anyone |
| `setAprBps(bps)` | Owner | Changes the APR (≤ 100,000 bps), accruing at the old rate first |
| `pause()` / `unpause()` | Owner | Stops deposits and compounding; **never withdrawals or exits** |
| `getVaultStats()` / `getPosition(user)` | View | Everything the dashboard shows, as of the current block |

Events (`Deposited`, `Withdrawn`, `Compounded`, `EmergencyWithdrawn`, `RewardsFunded`, `UnallocatedRewardsWithdrawn`, `AprUpdated`, plus the pause and ownership events) carry the amount and the resulting balance, so the full history can be replayed.

**Invariants**, checked after every call in the invariant suite:

1. The vault's token balance ≥ total principal + reward reserve.
2. Rewards owed to depositors ≤ the reserve.
3. The sum of everyone's pending rewards ≤ rewards owed.
4. Per-user principal sums to the total.
5. Everything funded is still in the reserve, paid to users or reclaimed by the owner.

After each random sequence, every depositor also withdraws in full.

## 9. How yield is calculated

The rate is **simulated**: an APR in basis points set by the owner, paid out of the funded reserve. Nothing is invested.

**Accrual.** Over `dt` seconds the vault owes depositors, in total:

```
owed = totalPrincipal × aprBps × dt / (10,000 × 31,536,000)     (capped at the unallocated reserve)
```

That amount is spread pro rata through a global reward index:

```
rewardIndex += owed × 10^27 / totalPrincipal
pending(user) = principal(user) × (rewardIndex − indexSnapshot(user)) / 10^27
```

**Compounding.** `compound`, and every deposit or withdrawal, moves pending rewards into the user's principal, so later rewards are earned on a larger base. Between compounds growth is simple interest; across compounds it is compound interest.

| At 12% APR, compounded… | Effective annual yield |
|---|---|
| Never (simple interest) | 12.00% |
| Monthly | 12.68% |
| Daily | 12.75% |
| Continuously (the limit) | 12.75% |

The contract tests check this directly. Twelve monthly compounds match `P × (1 + r/12)^12` to within 12 wei, and 10,000 mUSDC grows to about 11,268.25 in a year with monthly compounding against 11,200 with none.

**Worked example.** 10,000 mUSDC at 12% earns 10,000 × 0.12 ÷ 365 ≈ 3.288 mUSDC a day, which the dashboard shows as "about 3.28 mUSDC a day" (it rounds down).

**Rounding and limits.** Allocation rounds up and user rewards round down, so claims can never exceed what was set aside. If the reserve runs out, accrual stops until someone funds it again. The dashboard shows the **runway**:

```
runway = unallocated reserve / (totalPrincipal × APR)
```

For example, with 20,000 mUSDC deposited at 12% and 999,999.70 mUSDC unallocated: 999,999.70 ÷ 2,400 per year ≈ 416.7 years, which the dashboard shows as 416 years.

**Between blocks** the dashboard projects your pending rewards with the same formula and re-syncs to the contract every block. The "Your position" figure keeps moving smoothly without ever drifting from what the contract reports.

## 10. Installation

Requirements:

* Node.js 22 and npm
* [Foundry](https://getfoundry.sh) 1.10
* `minitiad` (minievm v1.2.21) and `jq`
* An EVM browser wallet (for example MetaMask) to use the app; Google Chrome to run the browser tests

```bash
git clone https://github.com/kingprem12/Ghost_Yield.git
cd Ghost_Yield
cd frontend && npm ci && cd ..
cd ghost-yield-contract && forge build && cd ..
```

## 11. Local blockchain setup

**Option A: a standalone local rollup.** No testnet funds needed. This is what the project is developed and tested on.

```bash
minitiad init operator --chain-id ghost-yield --denom GAS
minitiad keys add operator --keyring-backend test
OP=$(minitiad keys show operator -a --keyring-backend test)
minitiad genesis add-genesis-account "$OP" 1000000000000000000000000000GAS
minitiad genesis add-genesis-validator operator --keyring-backend test
jq --arg op "$OP" '.app_state.opchild.params.admin=$op | .app_state.opchild.params.bridge_executors=[$op]' \
  ~/.minitia/config/genesis.json > /tmp/genesis.json && mv /tmp/genesis.json ~/.minitia/config/genesis.json

# Produce a block at least every 2 s, so time-based reads (pending rewards) keep moving
sed -i.bak 's/^create_empty_blocks_interval = .*/create_empty_blocks_interval = "2s"/' ~/.minitia/config/config.toml

minitiad start
```

`minitiad init` already enables the REST API and JSON-RPC with CORS, which the browser needs. The app uses the default ports: CometBFT RPC `26657`, REST `1317`, JSON-RPC `8545`. These settings are for local development only.

**Option B: a rollup connected to the Initia testnet.** Run `weave rollup launch` and choose EVM. Its gas station account needs testnet INIT from the faucet.

**Optional: the indexer.** The Ghost Operator's activity log reads from the rollytics indexer. `weave rollup indexer start` runs it with Docker on port 6767. `deploy-local.sh` assumes `http://127.0.0.1:8080` unless you set `INDEXER_URL`, or you can edit `NEXT_PUBLIC_INDEXER_URL` afterwards. Without an indexer, everything else works and the activity log says it's unavailable.

## 12. Contract deployment

```bash
scripts/deploy-local.sh
```

The script:

1. builds the contracts;
2. deploys `MockUSDC`, then `GhostYieldVault` (12% APR, owned by the deployer);
3. mints 1,000,000 mUSDC, funds the reward reserve with it, and checks the reserve on chain;
4. writes the addresses and the deploy block to `frontend/.env.local` (backing up any previous file to `.env.local.bak`).

Options, all through environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `DEPLOYER_KEY` | `operator` | Key in the `minitiad` test keyring that pays for and owns the deployment |
| `APR_BPS` | `1200` | Simulated APR in basis points (1200 = 12%) |
| `RESERVE` | `1000000` | Reward reserve to fund, in whole mUSDC |
| `CHAIN_ID`, `RPC_NODE`, `JSON_RPC_URL`, `REST_URL`, `MINITIA_HOME` | local defaults | See `scripts/lib.sh` |

A fresh chain gives fresh addresses, so rerun the script after resetting the chain, then restart `npm run dev`.

## 13. Environment configuration

The frontend reads only public `NEXT_PUBLIC_*` variables. `deploy-local.sh` writes them; [`frontend/.env.example`](frontend/.env.example) documents each one.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_CHAIN_ID` | Yes | — | Rollup chain ID (`ghost-yield`) |
| `NEXT_PUBLIC_RPC_URL` | Yes | — | CometBFT RPC, used for signing and broadcasting |
| `NEXT_PUBLIC_REST_URL` | Yes | — | Cosmos REST: grants, allowances, GAS balance |
| `NEXT_PUBLIC_JSON_RPC_URL` | Yes | — | EVM JSON-RPC: contract reads and event logs |
| `NEXT_PUBLIC_MOCK_USDC` | Yes | — | MockUSDC address |
| `NEXT_PUBLIC_GHOST_YIELD_VAULT` | Yes | — | Vault address |
| `NEXT_PUBLIC_INDEXER_URL` | No | — | rollytics indexer, for the session-key activity log |
| `NEXT_PUBLIC_NATIVE_DENOM` | No | `GAS` | Fee denom |
| `NEXT_PUBLIC_NATIVE_DECIMALS` | No | `18` | Decimals of the fee denom |
| `NEXT_PUBLIC_GAS_PRICE` | No | `0.015` | Gas price in base units |
| `NEXT_PUBLIC_DEPLOY_BLOCK` | No | `0` | First block to scan for vault events |

There are deliberately no default contract addresses. If anything is missing or malformed, the app lists the problems instead of quietly using another deployment's contracts. Never put a key or mnemonic in these files: every `NEXT_PUBLIC_*` value ships to the browser.

## 14. Testing

| Suite | Command | Latest result |
|---|---|---|
| Contracts (unit, fuzz, invariants) | `cd ghost-yield-contract && forge test` | 42 tests + 5 invariants passing (16,384 invariant calls, 0 reverts) |
| Frontend (units, components, hooks) | `cd frontend && npm test` | 193 passing |
| Chain integration | `scripts/integration-test.sh` | 42 / 42 checks passing |
| End to end (Playwright) | `cd frontend && npm run test:e2e` | 3 passing (journey; smoke on desktop and mobile) |
| Static checks | `npm run lint`, `npm run typecheck`, `forge fmt --check`, `forge lint` | Clean |

The integration and end-to-end suites need the local rollup and a deployment. The browser test drives the real InterwovenKit flow with an injected test wallet whose key stays in the test process. It asserts the session's on-chain grant, and checks that the session key never appears in browser storage.

Everything about the suites, including a deeper fuzz run and what each file covers: [TESTING.md](TESTING.md).

## 15. Demo walkthrough

With the rollup running, the contracts deployed and `npm run dev` serving `http://localhost:3000`:

1. **Fund your wallet with GAS** for fees. Use your wallet's `init1…` address, shown in InterwovenKit after connecting:

   ```bash
   minitiad tx bank send operator <your init1… address> 1000000000000000000000GAS \
     --keyring-backend test --chain-id ghost-yield -y
   ```

2. **Look before connecting.** The public dashboard shows the vault's real state: deposits, reserve, runway, the three solvency checks, charts and the ledger.
3. **Connect** through InterwovenKit.
4. **Mint** 10,000 mUSDC under "Test tokens".
5. **Deposit.** The drawer shows two calls in one transaction: an approval for exactly this amount, and the deposit. Your position starts ticking.
6. **Start a Ghost Operator session** (10 minutes is plenty). Then check:
   * "Verified on chain" says *Limited to the vault contract*.
   * The session key's address matches this browser.
7. **Turn on "Compound automatically".** The first run happens at once without any wallet prompt, and "What the session key has signed" lists the `compound()` call (with the indexer running).
8. **End the session.** One transaction revokes both the grant and the fee allowance.
9. **Withdraw everything** with Max, which uses `withdrawAll` so nothing is left behind. Your deposits, compounds and withdrawal appear in the ledger.

## 16. Screenshots

Captured by the Playwright suite (`npm run screenshots`) against the local rollup. The activity in them comes from the automated test runs.

**A Ghost Operator session, verified on chain**

![Ghost Operator panel during an active session](docs/screenshots/ghost-operator-active.png)

**Approving and depositing in one transaction**

![InterwovenKit confirmation drawer showing two calls](docs/screenshots/confirm-approve-and-deposit.png)

**The public dashboard:** [desktop](docs/screenshots/dashboard-public.png) · [mobile](docs/screenshots/dashboard-public-mobile.png)

<img src="docs/screenshots/dashboard-public.png" alt="Public dashboard with vault transparency, charts and ledger" width="720">

## 17. Security considerations

* **Solvency by construction.** Rewards are paid only from a funded reserve and capped by it. Five invariants and an exit check hold across 16,384 random calls per test run (128,000 in the deeper run).
* **Exits can't be blocked.** Pausing stops deposits and compounding, never withdrawals or the emergency exit. The owner can reclaim only reserve that nobody is owed.
* **The session key is scoped by the chain**, not just by the UI: a `CallAuthorization` for the vault only. It is kept in memory only, never in browser storage.
* **No secrets in the frontend**: it is a static page with public configuration only.
* **Exact amounts and confirmed results.** `bigint` amounts, pre-flight validation, and every transaction confirmed in a block.

What is still open: the fee allowance has no cap; the key can call any vault function, so don't start a session from the owner's wallet; there is no third-party audit; and `npm audit` reports advisories, mostly in tooling and wallet SDK dependencies. Full threat model, test evidence and dependency analysis: [SECURITY.md](SECURITY.md).

## 18. Known limitations

* **Simulated yield.** The APR is set by the owner and paid from a reserve someone funded; nothing is invested.
* **Test token.** mUSDC can be minted by anyone, has no value, and uses 18 decimals (USDC uses 6).
* **Local, standalone rollup.** Development and tests run on a single local minievm node without an L1 bridge.
* **Fee allowance without a spend cap.** InterwovenKit doesn't offer one, so session fees are bounded only by the session length.
* **Contract-level session scope.** minievm's `CallAuthorization` restricts contracts, not functions.
* **Memory-only session key.** Reloading the page ends the usable session; its grant then expires or can be revoked from the panel.
* **Auto-compounding runs in the tab.** It stops when the tab closes; there's no keeper service.
* **History scans from the deploy block** over JSON-RPC. That's fine locally; a long-lived chain would want indexer-backed history.
* **No revert data from minievm**, so the app explains failures through pre-flight checks and mapped error messages.
* **Not audited.**

## 19. Future improvements

* **A capped fee allowance** for sessions, once InterwovenKit can issue one (the chain already enforces spend limits; see the integration test).
* **A keeper** that compounds for everyone. `compound(user)` is already permissionless, so a keeper needs no new trust.
* **A multisig owner behind a timelock**, and alerts on reserve runway and owner actions.
* **Deployment on a testnet-connected rollup** with `weave rollup launch`, and a public demo.
* **Indexer-backed history** with the same reconciliation against storage.
* **A real yield source and a real asset**, only after the independent audit and the security, legal and economic review listed in [SECURITY.md](SECURITY.md#before-using-real-assets).

## Original hackathon submission

Ghost Yield was first submitted to an Initia hackathon. Its details are recorded in [`.initia/submission.json`](.initia/submission.json) (native feature: auto-signing; [demo video](https://www.youtube.com/watch?v=_OXf9lVz0ns)). That version (v1) was deployed to a rollup that no longer exists:

| | v1 address |
|---|---|
| MockUSDC | `0x44cd6afa6CEAEd1A1046fdE4F5a05148b2d07304` |
| GhostYieldVault | `0x717ec1BfBc56c19fE4635f2Ed9a0bE598e21bE28` |

The current version (v2) changes the vault's ABI and accounting, so it is deployed fresh with `scripts/deploy-local.sh`. [PROJECT_AUDIT.md](PROJECT_AUDIT.md) records what v1 got wrong and how v2 addresses it.
