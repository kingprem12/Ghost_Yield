# Testing

Ghost Yield is tested at four levels, from the contract's arithmetic up to a browser driving the real app against a running rollup.

| Level | Tool | What it covers | Needs a chain? | Command |
|---|---|---|---|---|
| Contract | Foundry | Accounting, access control, pause semantics, reentrancy, odd tokens; fuzz properties; solvency invariants | No | `cd ghost-yield-contract && forge test` |
| Frontend units and components | Vitest + Testing Library | Amount parsing, validation, vault maths, ledger replay, session assessment, error mapping, ABI drift, charts, action panel, Ghost Operator panel, tx and auto-compound hooks | No | `cd frontend && npm test` |
| Chain integration | bash + `minitiad` + `cast` | The full user journey and the session-key permission model, on the real rollup | Yes | `scripts/integration-test.sh` |
| End to end | Playwright (system Chrome) | A new user through the real UI and InterwovenKit; public dashboard on desktop and mobile | Yes | `cd frontend && npm run test:e2e` |

## Latest results

All runs on 2026-12-02 against the code on branch `feat/ghost-yield-v2`, on a MacBook running the local `ghost-yield` rollup (minievm v1.2.21).

| Suite | Result | Wall time |
|---|---|---|
| `forge test` | **42 passed** (unit + fuzz, 1,000 runs per fuzz test) **+ 5 invariants** (256 runs × depth 64 = 16,384 calls, 0 reverts). Forge reports this as "43 tests passed" because it counts the invariant contract once. | 1.2–1.5 s |
| `forge test`, deep run¹ | Same tests with 10,000 fuzz runs and 1,000 × 128 = 128,000 invariant calls, 0 reverts: all pass | 9.5 s |
| `forge fmt --check`, `forge lint` | Clean | — |
| `npm test` (Vitest) | **193 passed** in 15 files, 0 skipped | 1.6–1.8 s |
| `npm run lint`, `npm run typecheck` | Clean | — |
| `npm run build` | Succeeds, with and without configuration | — |
| `scripts/integration-test.sh` | **42 passed, 0 failed** | 39–41 s |
| `npm run test:e2e` (Playwright) | **3 passed**: the journey (desktop) and the smoke test (desktop, mobile) | 18–33 s |

¹ `FOUNDRY_FUZZ_RUNS=10000 FOUNDRY_INVARIANT_RUNS=1000 FOUNDRY_INVARIANT_DEPTH=128 forge test`

## Contract tests

`ghost-yield-contract/test/`

* **`GhostYieldVault.t.sol`: 42 unit and fuzz tests.** Constructor validation; deposit, withdraw, `withdrawAll`, compound and emergency-exit paths and their reverts; rewards matching the APR after a year; discrete compounding matching its closed form and beating simple interest; rate changes not being retroactive; funding not being retroactive; the reserve cap; an unfunded vault returning principal; owner-only functions; two-step ownership; pause blocking deposits and compounding but never exits; reentrancy through a malicious token; rejection of a fee-on-transfer token; and a regression test that every depositor can exit. Three fuzz properties: deposit/withdraw round trips, `pendingRewards` following the formula, and two users earning pro rata.
* **`GhostYieldVault.invariant.t.sol`: a stateful invariant suite.** A handler drives random sequences of deposits, withdrawals, `withdrawAll`, compounding, emergency exits, funding, reclaiming, APR changes, pause toggles and time warps across several actors. After every call:
  1. the vault holds at least `totalPrincipal + rewardReserve`;
  2. `accruedRewards ≤ rewardReserve`;
  3. the sum of every actor's pending rewards ≤ accrued rewards;
  4. per-actor principal sums to `totalPrincipal`;
  5. everything funded is still in the reserve, paid to users or reclaimed by the owner.

  After each sequence, `afterInvariant` withdraws every actor in full, proving everyone can still exit.
* **`mocks/`**: `ReentrantToken` (calls back into the vault during a transfer) and `FeeOnTransferToken` (delivers less than requested).

The handler bounds its inputs and skips actions that would be invalid in the current state (depositing or compounding while paused, withdrawing from an empty position), which is why the suite reports 0 reverts. The reverting paths are covered by the unit tests instead.

## Frontend unit and component tests

`frontend/vitest.config.mts` defines two projects:

* **`unit`** (Node): `lib/**/*.test.ts`
* **`dom`** (jsdom with Testing Library): `{components,hooks,app}/**/*.test.tsx`, with `test/setup.ts`

Tests run in UTC so formatted times are stable.

| File | Tests | Focus |
|---|---|---|
| `lib/amounts.test.ts` | 35 | Exact decimal parsing into `bigint`, formatting, chart ticks |
| `lib/format.test.ts` | 23 | Timestamps, relative times, countdowns, durations, address shortening |
| `lib/validation.test.ts` | 17 | Every pre-flight rule for deposit, withdraw, compound, exit and mint |
| `lib/tx-errors.test.ts` | 16 | Mapping InterwovenKit, CosmJS, authz, feegrant and minievm errors to plain language |
| `lib/ghost.test.ts` | 14 | Parsing real `x/authz`, `x/feegrant` and indexer responses; assessing generic and contract-scoped grants |
| `lib/vault-math.test.ts` | 14 | Reward projection between blocks, APR formatting, runway |
| `lib/ledger.test.ts` | 9 | Decoding ABI-encoded logs, position history, vault replay, reconciliation, range clipping |
| `lib/config.test.ts` | 6 | Environment validation and its error messages |
| `lib/msgs.test.ts` | 4 | `MsgCall` encoding, including calldata identical to a real on-chain compound |
| `lib/abi/abi-sync.test.ts` | 2 | Generated ABIs match the compiled contracts (skipped if `forge build` hasn't run) |
| `components/charts/time-series.test.tsx` | 15 | Axis ticks, marker thinning, reading points from the keyboard, the live estimate, the table view, empty ranges |
| `components/action-panel.test.tsx` | 15 | Exact approval batched with the deposit, validation messages, Max and `withdrawAll`, pause handling, compound, mint, emergency-exit confirmation, locking while a transaction is pending |
| `components/ghost-operator.test.tsx` | 12 | Starting a session (and cancelling the prompt), the active session as the chain reports it, indexer activity, expiry warning, renew and end, a session the chain doesn’t confirm, unreadable grants, no indexer |
| `hooks/use-tx.test.tsx` | 6 | Drawer versus session signing, one transaction at a time, cancellations, failures, refreshes |
| `hooks/use-auto-compound.test.tsx` | 5 | Compounds at once and then on schedule, waits while rewards are too small, never runs without a session, stops if the wallet would be asked, records failures |

**Real chain data as fixtures.** `lib/__fixtures__/` holds JSON captured from the running rollup (a session's grant, its fee allowance and the indexer's view of the session key's transactions), so the parsers are tested against what the chain actually returns.

**Mocks.** Component tests mock InterwovenKit and the chain clients at the module boundary. Nothing in the app ships a mock: the tests mock dependencies, never the code under test.

## Chain integration test

`scripts/integration-test.sh` runs against the live rollup after `scripts/deploy-local.sh`. It creates fresh accounts with `minitiad` and checks results with `cast` and the REST API.

| Section | Checks |
|---|---|
| 1. User journey | Fund a new wallet, mint, approve, deposit; an over-withdrawal is rejected and changes nothing; approve and deposit in one transaction succeed together, and fail together (the approval is rolled back) |
| 2A. Generic session (the old InterwovenKit 2.8 grant) | The session key compounds without the user's signature, paid from the user's fee grant; it can't use `MsgSend`; the fee grant only pays for `MsgExec`; the documented limitation is reproduced (the key moves mUSDC, and GAS through its ERC-20, out of the user's wallet); revocation works |
| 2B. Scoped session (what the app now creates) | `CallAuthorization` for the vault only: compounding works; calls to the token and to GAS's ERC-20 are rejected (`unauthorized`); a fee spend limit is enforced when set |
| 2C. Expiry | After an 8-second session ends, the key is rejected |
| 3. Exit and solvency | `withdrawAll` empties the position; the vault holds exactly principal plus reserve; rewards owed never exceed the reserve |

Section 2B sets a fee spend limit that InterwovenKit can't (see [SECURITY.md](SECURITY.md#ghost-operator-sessions-auto-sign)), to show what the chain would enforce.

## End-to-end tests

`frontend/e2e/`, run with Playwright 1.65 in the system Chrome (no browser download).

**Test wallet.** `support/test-wallet.ts` injects an EIP-6963 wallet into the page. It holds a fresh random key **in the Node test process**. The page only ever sees an address and signatures returned through `exposeFunction`. Like a real wallet, it reports no accounts until the site asks to connect.

**`journey.spec.ts`** (desktop) takes a brand-new wallet through the real UI and InterwovenKit:

1. Connect, mint test tokens, then approve and deposit in one confirmed transaction.
2. Validation explains a rejected amount before anything is signed.
3. Start a Ghost Operator session. The test reads the grant from the chain and asserts it is a `CallAuthorization` listing only the vault; the panel says "Limited to the vault contract".
4. **The session key stays out of browser storage.** The test inspects `localStorage`, `sessionStorage` and IndexedDB during the session. Setting the provider to `autoSignStorage="browser"` makes this step fail, which confirms the check works.
5. The session key compounds with no wallet involved, and the indexer lists the `compound()` call.
6. End the session; the chain shows the grant and the allowance revoked.
7. Withdraw everything; the ledger shows the user's history; no console errors.

**`smoke.spec.ts`** (desktop and mobile, Pixel 7) checks the public dashboard: the transparency checks pass; the reward reserve shown equals `getVaultStats()` read in the test; the ledger has rows; a chart is keyboard reachable and announces its newest point; nothing overflows horizontally; and no console errors.

**Screenshots.** `npm run screenshots` runs the same suite and saves the images in `docs/screenshots/`.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests:

* **Contracts:** `forge fmt --check`, `forge lint`, `forge test`.
* **Frontend:** `forge build` (for the ABI drift test), `npm ci`, lint, typecheck, `npm test`, and `npm run build` without configuration.

The integration and end-to-end suites need a running minievm rollup, so they run locally. The workflow hasn't run on GitHub yet; it will on the first push or pull request.

## Running everything locally

```bash
# 1. Contracts
cd ghost-yield-contract && forge fmt --check && forge lint && forge test

# 2. Frontend checks
cd ../frontend && npm ci && npm run lint && npm run typecheck && npm test && npm run build

# 3. With the rollup running (see README → Local blockchain setup)
cd .. && scripts/deploy-local.sh          # only once per fresh chain
scripts/integration-test.sh
cd frontend && npm run test:e2e           # starts `npm run dev` if nothing is on :3000
```

Useful variables:

| Variable | Used by | Default |
|---|---|---|
| `RPC_NODE`, `JSON_RPC_URL`, `REST_URL`, `CHAIN_ID` | scripts | the local ports, `ghost-yield` |
| `DEPLOYER_KEY` | scripts | `operator` (test keyring) |
| `E2E_BASE_URL` | Playwright | `http://localhost:3000` (it starts the dev server if unset) |
| `E2E_FUNDER_KEY` | Playwright | `operator`, which funds each new test wallet with GAS |
| `CAPTURE_SCREENSHOTS` | Playwright | unset; `npm run screenshots` sets it |

## Writing tests

* Put pure logic in `lib/` and test it in the `unit` project. Components and hooks go in the `dom` project.
* Assert on what the user sees (roles, labels, text) rather than on implementation details.
* When you change a contract, run `forge build && npm run sync-abi` in `frontend/`. The ABI drift test fails until you do.
* New user-facing flows should get a step in `e2e/journey.spec.ts` that checks the chain state, not only the UI.
