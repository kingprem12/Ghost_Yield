# Ghost Yield: portfolio notes

Material for presenting Ghost Yield: an overview to talk through, a 2-minute demo script, interview questions with answers, and resume and profile copy. Every number here comes from the repository's own test runs ([TESTING.md](../TESTING.md)). There are no users, TVL or audit to report, and none are claimed.

## Contents

1. [Presentation](#presentation)
2. [2-minute demo script](#2-minute-demo-script)
3. [Interview questions](#interview-questions)
4. [Resume and profile copy](#resume-and-profile-copy)

---

## Presentation

### Overview

Ghost Yield is a savings vault on an Initia EVM rollup. Users deposit a test stablecoin, earn a fixed APR paid from a funded reserve, and delegate compounding to a session key, the **Ghost Operator**. The chain itself limits that key to the vault contract. A transparency dashboard proves the vault's solvency from on-chain data and shows exactly what the session key may do.

### Problem and solution

| Problem | Solution |
|---|---|
| Compounding means a wallet signature for every small transaction, so people don't do it | A time-limited session key signs compounds in the background |
| Delegated keys usually get far more power than the task needs. InterwovenKit's default grant lets a session key call *any* contract, which on minievm includes the gas token's ERC-20. | The grant is a minievm `CallAuthorization` naming only the vault, enforced by the chain and read back into the UI |
| Many demo vaults pay "interest" out of other users' deposits. The first version of this one did. | Rewards come only from a pre-funded reserve and are capped by it; solvency is an invariant tested over 128,000 random calls |

### System architecture

No backend: a statically prerendered Next.js app reads the rollup directly (EVM JSON-RPC for contracts and logs, Cosmos REST for grants and balances), signs through InterwovenKit, and optionally reads a rollytics indexer for the session key's history.

![Ghost Operator panel](screenshots/ghost-operator-active.png)

Diagrams: [README § 6](../README.md#6-architecture) and [ARCHITECTURE.md](../ARCHITECTURE.md).

### Technology stack

Solidity 0.8.30 · Foundry · OpenZeppelin 5 · Initia minievm (EVM + Cosmos SDK authz and feegrant) · InterwovenKit 2.13 · Next.js 16 · React 19 · TypeScript · Tailwind 4 · viem · wagmi · TanStack Query · Vitest · Testing Library · Playwright · GitHub Actions

### Key engineering challenges

1. **An insolvent vault.** v1 credited yield with no source of funds: early withdrawers were paid with later depositors' principal. I rebuilt the accounting around a global reward index and a funded reserve. Allocations round up and claims round down, so "claims ≤ set aside" holds by construction, and a stateful invariant suite checks it.
2. **A session key that could empty the wallet.** I reproduced on chain that InterwovenKit 2.8's grant let the key move tokens and GAS. I then found that 2.13 can issue a contract-scoped `CallAuthorization`. Its default storage, though, persists the session key in the browser, so I forced memory-only storage. A browser test inspects storage during a live session, and making the config unsafe makes that test fail.
3. **No revert data.** minievm reports failed calls only as "Reverted". The frontend mirrors the contract's rules in pre-flight validation and maps chain errors to plain language, so users learn why before signing, not after.
4. **Consistent numbers on a live chain.** Every refresh reads all figures at one pinned block. History is replayed from events and reconciled with storage to the last wei. Between blocks, the position is projected with the contract's own formula.
5. **Testing a wallet-driven UI end to end.** Playwright injects an EIP-6963 wallet whose key stays in the Node test process. It drives InterwovenKit's real drawers and checks results on chain, not just on screen.

### Auto-signing, done carefully

InterwovenKit provides auto-signing. This project's work is in using it safely and visibly:

* **Least privilege.** The grant is scoped on chain to the vault (`autoSignGrantPolicy`), and the fee allowance only pays for `MsgExec`.
* **Nothing persisted.** The session key lives in memory only, and a regression test guards this.
* **Verified, not assumed.** The panel reads x/authz and x/feegrant and states what the chain will accept, including the remaining weak point: the fee allowance has no cap.
* **Bounded automation.** Auto-compounding runs only during an active session, re-checks the same rules as a manual compound, and switches off rather than prompting the wallet repeatedly.

### Smart contract design

* `deposit`, `withdraw`, `withdrawAll`, `compound(user)` (permissionless, and it only ever adds to `user`), `emergencyWithdraw` (independent of reward accounting)
* Owner functions: pause (deposits and compounding only, never exits), APR up to 1,000% and never retroactive, reclaim only unallocated reserve, two-step ownership
* `SafeERC20` plus balance-delta checks, `ReentrancyGuard`, events that carry resulting balances so history can be replayed

### Security architecture

Threat model, owner powers, the session-key model with what the chain rejects, dependency audit by path, and a pre-mainnet checklist: [SECURITY.md](../SECURITY.md).

### Testing methodology

| Layer | Evidence |
|---|---|
| Contract | 42 unit and fuzz tests; 5 invariants over 16,384 calls per run, and 128,000 in a deeper run, 0 reverts |
| Frontend | 193 Vitest tests, using real chain responses as fixtures and an ABI drift check |
| Chain integration | 42 checks on the live rollup: the journey, atomic approve and deposit, generic versus scoped sessions, expiry |
| End to end | 3 Playwright runs: a full new-user journey including the storage check; dashboard smoke tests on desktop and mobile |

### Screenshots

| | |
|---|---|
| ![Your position](screenshots/dashboard-position.png) | ![Approve and deposit](screenshots/confirm-approve-and-deposit.png) |

Full dashboard: [desktop](screenshots/dashboard-public.png) · [mobile](screenshots/dashboard-public-mobile.png)

### Demo walkthrough

Follow [README § 15](../README.md#15-demo-walkthrough), or the script below.

---

## 2-minute demo script

About 230 spoken words, which leaves time for the clicks and block confirmations. Start with the dashboard open and disconnected, the wallet funded with GAS and the indexer running.

**0:00–0:20 · The idea**
"This is Ghost Yield, a savings vault on an Initia EVM rollup. You deposit a test dollar token and earn a fixed rate. The twist is the Ghost Operator: a session key that compounds for you without a wallet signature each time, and the chain itself stops it doing anything else."

**0:20–0:45 · Trust, before connecting**
Scroll to Vault transparency. "Everything here is read from the contract at the current block. These checks recompute solvency in the browser: the vault holds every token it owes, rewards are covered by a funded reserve, and replaying every event since deployment matches storage to the last wei."

**0:45–1:10 · Deposit**
Connect, mint 10,000, deposit. "Approval and deposit go in one transaction, for the exact amount, so there's no leftover allowance. My position now ticks every second, projected with the contract's formula and re-synced each block."

**1:10–1:40 · The Ghost Operator**
Start a 10-minute session. "This grant is a minievm CallAuthorization naming only the vault. The panel reads it back from the chain: limited to the vault, ends on its own, and the fee allowance pays only for MsgExec. It also says plainly what's still weak: fees aren't capped." Turn on auto-compound. "That compound was signed by the session key. No wallet prompt, and the indexer shows the call."

**1:40–2:00 · Wrap**
End the session. "One transaction revokes both grants. Behind this: invariant tests over 128,000 random calls, 193 frontend tests, a 42-check integration test on the live chain, and Playwright driving the real wallet flow, including a check that the session key never touches browser storage."

---

## Interview questions

**1. Blockchain architecture: what is a minievm rollup, and how does your app talk to it?**
It's an Initia rollup that runs an EVM inside a Cosmos SDK chain. Contracts are ordinary Solidity, but transactions are Cosmos transactions: an EVM call is a `/minievm.evm.v1.MsgCall` message. So I read contract state and logs through the EVM JSON-RPC, read Cosmos state (authz grants, fee allowances, bank balances) through REST, and broadcast signed Cosmos transactions through the CometBFT RPC. A useful consequence: one Cosmos transaction can carry several `MsgCall`s that succeed or fail together, which I use to make approve and deposit atomic.

**2. Smart contracts: why does `compound(address user)` let anyone call it?**
It can only move rewards already owed to `user` into `user`'s own principal. Nothing can be taken out, and the caller gains nothing. Making it permissionless means a session key, a keeper or the user can all call it without new trust assumptions. The functions that move funds out (`withdraw`, `withdrawAll`, `emergencyWithdraw`) are tied to `msg.sender` and always pay out to them.

**3. DeFi vaults: what was wrong with the first version, and how did you fix it?**
v1 increased balances with a per-second rate but had no source of funds, so withdrawals were paid from the shared balance, which is other users' principal. With two depositors, the first withdrawal took everything and the second reverted. v2 pays rewards only from a funded reserve, through a global reward index capped at the unallocated reserve. I wrote invariants for it: token balance ≥ principal + reserve, owed ≤ reserve, and the sum of claims ≤ owed. A Foundry handler exercises them with random deposits, withdrawals, compounds, pauses, APR changes and time jumps.

**4. Compound interest: how does compounding work on chain when nothing runs automatically?**
Between updates the vault accrues simple interest through the index. Each realization (a compound, deposit or withdrawal) folds pending rewards into principal, so the next period earns on a bigger base. That is discrete compounding: at 12% APR, monthly compounding gives about 12.68% a year, and a test checks twelve monthly compounds against `P(1 + r/12)^12` to within 12 wei. More frequent compounding approaches e^r − 1 ≈ 12.75%, which is why automating it is worthwhile, though each compound costs a transaction.

**5. Auto-signing: how does the Ghost Operator work, and what stops it misbehaving?**
InterwovenKit derives a session key from a wallet signature over an origin-bound message. The user's wallet then grants it an x/authz `CallAuthorization` for the vault contract and an x/feegrant allowance limited to `MsgExec`, both with an expiry. The key signs `MsgExec` transactions wrapping vault calls, and the chain checks the grant on every one: a call to any other contract is rejected as `unauthorized`. I proved both the old generic grant's risk and the scoped grant's enforcement in an integration test, and the browser test asserts the exact grant the app creates.

**6. Wallet integration: what did you have to get right with InterwovenKit?**
First, waiting for inclusion. `requestTxBlock` resolves when the transaction is in a block, so the UI reports truth rather than "submitted". Second, the session model: drawer transactions go through `requestTxBlock`, and only the auto-compounder uses `submitTxBlock` with the session key. Third, configuration: the provider sets a vault-only grant policy and memory-only key storage, and serves an asset list so fees display in GAS rather than base units. I also enforce one transaction at a time to avoid sequence-number races between the drawer and the session key.

**7. Transaction security: how do you stop users signing something that will fail or do harm?**
Every amount is parsed into `bigint` base units with exact decimal checks, with no floating point. Pre-flight validation mirrors the contract (balance, allowance, pause state, GAS for fees), which matters because minievm returns no revert data. Approvals are for the exact amount, inside the same transaction as the deposit, so there's never a standing allowance and a failed deposit rolls the approval back. The emergency exit, which forfeits rewards, needs an explicit confirmation.

**8. Gas fees: who pays for the Ghost Operator's transactions?**
The user does, through an x/feegrant allowance. The session key holds no funds, and the allowance pays only for `MsgExec`, so the key can't spend the user's GAS on anything else. The weak point is that InterwovenKit issues the allowance without a spend limit, so fees are bounded only by the session length. I show that as a warning in the panel, and the integration test shows the chain would enforce a cap if one were set.

**9. Indexing: when do you use the indexer, and when don't you?**
History and charts come from `eth_getLogs` since the deploy block, not from the indexer. The logs are always available, verifiable, and I reconcile their replay against contract storage. The indexer is used for the one thing EVM logs can't show: which Cosmos transactions the session key signed (the `MsgExec`s). If the indexer is down, only that list and the session's start time are missing. For a long-lived chain I'd move history to an indexer and keep the reconciliation.

**10. Testing: how do you test a wallet-driven dApp end to end?**
In four layers. Foundry unit, fuzz and invariant tests cover the accounting. Vitest covers the frontend logic, using real chain responses as fixtures. A bash integration test runs the journey and the permission model against the live rollup with `minitiad`. Playwright drives the real UI with an injected EIP-6963 wallet whose private key stays in the Node test process: it goes through InterwovenKit's real drawers, then checks the chain, including the grant's type and contract list. I also check that the checks themselves work. Switching the provider to persistent key storage makes the storage test fail, as it should.

---

## Resume and profile copy

### Two-line description

Ghost Yield: an Initia EVM-rollup savings vault where a session key compounds yield for the user without repeated wallet signatures, under permissions the chain enforces. Built the Solidity vault, the Next.js dashboard and a four-layer test suite.

### Achievement bullets

* Redesigned a yield vault that was paying rewards out of other depositors' principal into a funded-reserve, global-index design. Its 5 solvency and accounting invariants hold across 128,000 random Foundry calls, alongside 42 unit and fuzz tests.
* Scoped auto-sign session keys on chain to a single contract (minievm `CallAuthorization` through InterwovenKit), kept the key out of browser storage, and proved both properties with on-chain integration checks and a Playwright test that fails if storage is made unsafe.
* Built a Next.js and TypeScript dashboard that reads all figures at one pinned block, rebuilds history from contract events and reconciles it with storage to the wei, and backed it with 193 Vitest tests, a 42-check chain integration test and end-to-end tests with an injected wallet.

### GitHub description

> Savings vault on an Initia EVM rollup. A session key (the Ghost Operator) compounds your yield without wallet prompts, scoped on chain to the vault. Funded-reserve accounting with invariant tests, and a transparency dashboard. Solidity · Foundry · Next.js · InterwovenKit.

### LinkedIn project description

> **Ghost Yield**: a DeFi savings vault on an Initia EVM rollup.
>
> I rebuilt a hackathon project into a carefully engineered dApp. The vault pays a fixed APR only from a pre-funded reserve, with solvency checked by Foundry invariant tests over 128,000 random calls. Users can start a "Ghost Operator" session that compounds for them without wallet prompts. The session key is restricted on chain to the vault contract, kept in memory only, and its permissions are read back from the chain and explained in the UI.
>
> The frontend (Next.js, TypeScript, viem, InterwovenKit) reads every figure at a single block and reconciles the event history with contract storage. Testing covers four layers: Foundry, Vitest, an integration test on the live chain, and Playwright with an injected wallet.
>
> Test tokens on a local rollup; not audited and not a financial product.
