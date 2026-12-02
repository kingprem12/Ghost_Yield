# Security

Ghost Yield is a development project. It runs on a local Initia minievm rollup with a test token that anyone can mint. **The contracts have not been audited by a third party.** Nothing here is ready for real assets: that would need the review listed at the end of this document.

This document describes the security model as it is implemented on branch `feat/ghost-yield-v2`, what each part relies on, and the limitations that remain. The findings that led to this design are in [PROJECT_AUDIT.md](PROJECT_AUDIT.md).

## Reporting a vulnerability

Please don't open a public issue for a problem that could put funds at risk. Report it privately through the repository's GitHub **Security** tab ("Report a vulnerability"). If private reporting isn't enabled, contact the maintainer through their GitHub profile first and disclose publicly once there is a fix.

## Contents

1. [Threat model](#threat-model)
2. [Vault contract](#vault-contract)
3. [Ghost Operator sessions (auto-sign)](#ghost-operator-sessions-auto-sign)
4. [Frontend](#frontend)
5. [Dependencies](#dependencies)
6. [Known limitations](#known-limitations)
7. [Before using real assets](#before-using-real-assets)

## Threat model

| Asset | Where it lives | Who could put it at risk |
|---|---|---|
| Depositors' principal (mUSDC) | `GhostYieldVault` | A contract bug, the owner, a leaked session key |
| Rewards owed to depositors | The vault's reward reserve | A contract bug, the owner |
| The user's wallet balances (mUSDC, GAS) | The user's account | A leaked session key, a malicious frontend |
| The Ghost Operator session key | Browser memory (this tab only) | Script running on the app's origin (XSS, a compromised dependency) |
| Displayed figures | Read from the RPC, REST and indexer endpoints | A dishonest or broken endpoint |

**Actors**

| Actor | Can do |
|---|---|
| Depositor | Deposit, withdraw, compound and emergency-exit their own position |
| Anyone | Call `compound(user)` for any user (it can only add to that user's principal) and fund the reward reserve |
| Owner (`Ownable2Step`) | Pause deposits and compounding, change the APR (capped at 1,000%), reclaim reserve that isn't owed to anyone, transfer ownership in two steps |
| Session key | Sign `MsgExec` transactions for the user, within the grant described [below](#ghost-operator-sessions-auto-sign), until it expires or is revoked |

**Trust assumptions**

* The rollup's sequencer sets block timestamps. Rewards accrue with time, so timestamp drift shifts rewards slightly, never past the reserve cap.
* The dashboard trusts the JSON-RPC, REST and indexer endpoints it is configured with. The [ledger reconciliation](ARCHITECTURE.md#adr-7-the-event-log-is-the-history-and-is-reconciled-with-storage) detects event history that doesn't explain the contract's storage, but a node that lies consistently about both would not be caught.
* The user trusts the JavaScript served by the app's origin, as with any web wallet integration.

## Vault contract

`ghost-yield-contract/src/GhostYieldVault.sol` (Solidity 0.8.30, OpenZeppelin Contracts 5.6.1).

### Properties and how they're enforced

| Property | Mechanism | Tested by |
|---|---|---|
| The vault can always pay everyone: `asset.balanceOf(vault) ≥ totalPrincipal + rewardReserve` | Rewards come only from an explicitly funded reserve. Deposits are never used to pay rewards. | `invariant_vaultIsSolvent` |
| Rewards owed never exceed the reserve: `accruedRewards ≤ rewardReserve` | Accrual is capped at the unallocated reserve | `invariant_accruedRewardsWithinReserve`, `test_rewardsAreCappedByReserve` |
| What users can claim is covered: `Σ pendingRewards ≤ accruedRewards` | Allocations round up and user rewards round down, so rounding always favours the vault | `invariant_claimsCoveredByAccruedRewards` |
| Per-user principal adds up to the total | Every path updates both | `invariant_principalSumsToTotal` |
| Reward funds are conserved | Everything funded is still in the reserve, paid to users, or reclaimed by the owner | `invariant_rewardFundsAreConserved` |
| Every depositor can exit | Withdrawals and `emergencyWithdraw` are never paused; `emergencyWithdraw` doesn't depend on reward accounting | `afterInvariant` (every actor exits in full after each random sequence), `test_regression_everyDepositorCanExit`, `test_pause_blocksDepositsAndCompounding_butNeverExits` |
| No reentrancy | `ReentrancyGuard` on every state-changing entry point | `test_reentrancyIsBlocked` (malicious token mock) |
| Tokens that deliver less than requested are rejected | `_pullExact` compares the balance before and after (`SafeERC20` plus a balance-delta check) | `test_deposit_rejectsFeeOnTransferToken` |
| No absurd rates | `MAX_APR_BPS = 100_000` (1,000%), enforced in the constructor and `setAprBps` | `test_setApr_revertsAboveMax`, `test_constructor_revertsOnAprAboveMax` |
| A rate change isn't retroactive | `setAprBps` accrues at the old rate first | `test_setApr_accruesAtPreviousRateFirst` |
| Funding isn't retroactive | `fundRewards` accrues first; time with an empty reserve earns nothing | `test_fundingIsNotRetroactive` |

The invariant suite runs a handler that mixes deposits, withdrawals, compounding, emergency exits, funding, reclaiming, APR changes, pausing and time warps. The default run makes 256 × 64 = 16,384 calls. A deeper run (1,000 × 128 = 128,000 calls) also passes with 0 reverts; see [TESTING.md](TESTING.md).

### What the owner can and can't do

| The owner can | The owner can't |
|---|---|
| Pause and unpause deposits and compounding | Pause withdrawals or emergency exits |
| Change the APR, up to 1,000% | Change it retroactively |
| Reclaim reserve that isn't owed to anyone (`withdrawUnallocatedRewards`) | Touch principal or rewards already accrued to depositors |
| Hand over ownership (two steps: transfer, then accept) | Freeze or confiscate MockUSDC (the token has no owner; anyone can mint it) |

The owner is a single key in this deployment. For anything beyond a demo it should be a multisig behind a timelock, so that APR changes and reclaims are visible before they take effect.

## Ghost Operator sessions (auto-sign)

The Ghost Operator is InterwovenKit's auto-sign feature: a session key that the user authorizes on chain, which then signs transactions for them without a wallet signature request each time.

### What a session is, on chain

Starting a session sends one transaction, signed by the user's wallet, that contains:

1. **`MsgGrant` (x/authz)** with a **`/minievm.evm.v1.CallAuthorization` whose `contracts` list holds only the vault address.** The chain executes a `MsgExec` from the session key only if every inner `MsgCall` targets a listed contract.
2. **`MsgGrantAllowance` (x/feegrant)**: an `AllowedMsgAllowance` that pays only for `MsgExec`, wrapping a `BasicAllowance` with an expiry and **no spend limit**.

Both expire at the end of the session. The app's buttons request 10 minutes, 1 hour or 1 day. InterwovenKit's own confirmation drawer also offers 7 days and "until revoked"; the panel flags any session longer than a day, or without an expiry, as a warning. Ending the session revokes both in a single transaction.

This scope comes from `autoSignGrantPolicy` in [`frontend/app/providers.tsx`](frontend/app/providers.tsx), which needs InterwovenKit 2.13 or later. The browser test reads the grant back from the chain and asserts its exact type and contract list.

### What the chain enforces

Proven against the running rollup by [`scripts/integration-test.sh`](scripts/integration-test.sh) (section 2B), using the same Cosmos messages InterwovenKit sends:

| The session key tries to… | Result |
|---|---|
| Call `compound` on the vault | ✅ Executes; the fee is paid from the user's allowance |
| Call the MockUSDC contract (for example `transfer`) | ❌ `unauthorized` |
| Move GAS through its ERC-20 contract | ❌ `unauthorized` |
| Send a `MsgSend` or any non-`MsgCall` message | ❌ `authorization not found` |
| Use the fee allowance for anything except `MsgExec` | ❌ `message does not exist in allowed messages` |
| Act after the session expired or was revoked | ❌ `authorization not found` |

### Where the key lives

* The provider sets `autoSignStorage="memory"`. The session key is **derived from a wallet signature over a message bound to the site's origin** and kept in this tab's memory only. A reload drops it; the on-chain grant then expires on its own, or the user can revoke it from the panel.
* InterwovenKit stores the user's **wallet public key** in `localStorage`. That is public information. The signature and the derived private key are not stored.
* InterwovenKit's default (`"browser"`, "Stay connected") would persist the session key: encrypted with a non-extractable AES-GCM key in IndexedDB, or as raw hex in `sessionStorage` for tab-only sessions. Either way, any script on the origin could use it. The browser test checks `localStorage`, `sessionStorage` and IndexedDB during a live session and fails if InterwovenKit's key store appears. Switching the provider to `"browser"` makes that test fail, which confirms the check works.

### What a leaked session key could still do

Until the session ends, someone holding the key could:

* **Call any function of the vault as the user.** `deposit` moves the user's own mUSDC into the user's own position (only up to the user's allowance for the vault). `withdraw`, `withdrawAll` and `emergencyWithdraw` always pay out to the user. `compound` only adds to the user's principal. `emergencyWithdraw` forfeits pending rewards, a small loss.
* **Call `fundRewards` as the user**, donating up to the user's outstanding allowance for the vault to the reward reserve. The app never leaves a standing allowance: it approves the exact deposit amount inside the same transaction as the deposit, so the allowance is normally zero.
* **Call the owner's functions, if the user is the vault owner.** Don't start a Ghost Operator session from the owner's wallet.
* **Spend the user's GAS on fees** for `MsgExec` transactions. InterwovenKit issues the allowance without a spend limit (it has no option for one), so fees are bounded only by the session length. The panel shows this as a warning.

Function-level restrictions exist only in the SDK. InterwovenKit can check four-byte selectors before it auto-signs (`selectors` in the policy), but the chain doesn't enforce them, so they would not stop a leaked key. The app doesn't use them, which keeps deposits and withdrawals free of wallet signature requests during a session.

### Sessions from older versions

InterwovenKit 2.8, which this project used before, granted `GenericAuthorization` for `MsgCall`: the session key could call **any** contract as the user, including moving all their tokens and their GAS through its ERC-20 contract. Section 2A of the integration test still reproduces this, to keep the difference visible.

A grant like that can still exist on chain, for example from a session started before the upgrade or by another app. The Ghost Operator panel reads every grant the wallet has issued. Grants to other keys appear under "Other keys you’ve authorized", each with a one-click revoke. If the current session key itself holds a generic grant, the "Verified on chain" list flags it as "Can call any contract as you".

## Frontend

* **No secrets.** The app is a static Next.js page. Every configuration value is a public `NEXT_PUBLIC_*` endpoint or address ([`frontend/.env.example`](frontend/.env.example)). There is no server, API key or private key in the code or the environment.
* **No silent defaults for addresses.** Missing or malformed configuration shows a list of problems instead of falling back to addresses from another deployment.
* **Exact amounts.** Amounts are parsed into `bigint` base units and validated (decimals, range, balance, allowance, paused state, GAS for fees) before anything is signed. minievm returns no revert data for failed calls, so this pre-flight validation is what turns a would-be revert into a readable message.
* **Results are confirmed.** Every transaction waits for block inclusion and reports the block height or the chain's error, mapped to plain language in `lib/tx-errors.ts`.
* **One transaction at a time**, which avoids account-sequence races between the drawer and the Ghost Operator.
* **Exact approvals.** When a deposit needs an approval, the app approves exactly the deposit amount in the same Cosmos transaction (two `MsgCall`s), so a failed deposit also rolls back the approval. The integration test checks both cases.
* **Auto-compounding is opt-in and bounded.** It runs only while the tab is open and the session is active, checks the same rules as the Compound button first, and stops if InterwovenKit would ask the wallet to sign.

## Dependencies

`npm audit` on 2026-12-02, after upgrading to Next.js 16.4.6 (which removed the Next.js advisories) and InterwovenKit 2.13.5:

| | Critical | High | Moderate | Low | Total |
|---|---|---|---|---|---|
| All dependencies | 3 | 32 | 33 | 3 | 71 |
| Production tree (`--omit=dev`) | 3 | 32 | 27 | 3 | 65 |

Where they come from:

| Advisories in | Brought in by | Runs in the app? |
|---|---|---|
| `cross-spawn` (critical) | `eslint` | No: lint tooling |
| `proxy-addr` (critical), `express`, `body-parser`, `hono`, `ip-address`, `fast-uri` | `shadcn` → `@modelcontextprotocol/sdk` | No: the shadcn CLI's MCP server. `shadcn` is a dependency only because `globals.css` imports `shadcn/tailwind.css` at build time. |
| `shell-quote` (critical), `image-size` | `@initia/interwovenkit-react` → `@initia/icons-react` → `react-native-svg` → `react-native` | No: React Native development tooling |
| `axios`, `follow-redirects`, `form-data` | `@initia/initia.js` | No: only the browser-test helpers import it |
| `ws`, `zod`, `decode-uri-component`, `socket.io-parser`, `nanoid` | `wagmi`, `viem`, InterwovenKit and the WalletConnect, MetaMask SDK and Reown packages under them | Partly: this is wallet SDK code. The advisories are mostly denial of service (memory or CPU exhaustion on malformed input). `ws`'s memory-disclosure advisory concerns its Node implementation, which browsers replace with the native WebSocket. |

None of the flagged packages' names appear in the production client chunks. For many advisories npm reports **no fix within the current version ranges** (`ws`, `zod`, `decode-uri-component`, `viem`, `wagmi`, the WalletConnect and Reown packages); those need releases upstream.

A non-forced `npm audit fix` would add 120, remove 75 and change 86 packages, including a new major version of `zod` and a newer `shadcn` CLI. That is a lot of churn to take without separate review, so it hasn't been run. Run `npm audit` again before any public deployment.

## Known limitations

* **Not audited.** The tests are extensive (see [TESTING.md](TESTING.md)) but they are not an audit.
* **Fee allowance without a cap** (see above). Fees are bounded only by the session length.
* **Session-key scope is the vault contract, not individual functions.** minievm's `CallAuthorization` restricts contracts only.
* **No revert data from minievm.** The UI explains failures through pre-flight checks and error-message mapping rather than by decoding custom errors.
* **Simulated yield.** The APR is a number the owner sets, paid out of a reserve someone funded. Nothing is invested.
* **MockUSDC is a faucet token.** Anyone can mint it, it has no value, and it uses 18 decimals (real USDC uses 6).
* **Local, standalone rollup.** The local chain runs a single minievm node without an L1 bridge, so it says nothing about bridge or sequencer security.
* **A single owner key** (see above).

## Before using real assets

Real funds would need, at least:

1. An independent audit of the contracts and of the session-key integration.
2. A real asset with its actual decimals, and a decision on where the yield comes from. The current design only redistributes a funded reserve.
3. A multisig owner behind a timelock, and on-chain monitoring of reserve runway and owner actions.
4. A fee cap for session keys (a spend limit on the fee allowance), and a decision on whether contract-level scope is enough.
5. A dependency review that resolves or accepts each remaining advisory.
6. The separate security, legal and economic review this project's rules require before any mainnet deployment.
