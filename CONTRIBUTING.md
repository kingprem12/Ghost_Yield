# Contributing

Thanks for helping. This guide covers the setup, the conventions the codebase follows and what a change needs before it's merged.

## Setup

You need:

* Node.js 22 and npm
* [Foundry](https://getfoundry.sh) 1.10 (`forge`, `cast`)
* `minitiad` (minievm v1.2.21) and `jq`, to run the rollup and the scripts
* Google Chrome, for the Playwright tests (they use the installed browser)

Then:

1. Start a local rollup and deploy the contracts as described in the [README](README.md#11-local-blockchain-setup). `scripts/deploy-local.sh` writes `frontend/.env.local` for you.
2. Install and run the app:

   ```bash
   cd frontend
   npm ci
   npm run dev        # http://localhost:3000
   ```

Contract work alone needs only Foundry: `cd ghost-yield-contract && forge test`.

## Making a change

1. Branch from `main`: `feat/…`, `fix/…` or `docs/…`.
2. Keep each pull request to one concern. Say what changed and why, and how you tested it.
3. Before opening the pull request, run:

   ```bash
   cd ghost-yield-contract && forge fmt --check && forge lint && forge test
   cd ../frontend && npm run lint && npm run typecheck && npm test && npm run build
   ```

   If you touched a user flow, the contracts or the session model, also run `scripts/integration-test.sh` and `npm run test:e2e` against a local rollup ([TESTING.md](TESTING.md)).
4. CI runs the contract and frontend checks on every pull request. The chain-backed suites run locally only, so mention in the pull request that you ran them.

Commit messages are short and imperative: "Scope session grants to the vault", not "Scoped…" or "Changes".

## Conventions

### Contracts

* Solidity 0.8.30 with the optimizer, `evm_version = "prague"` to match the chain.
* Every state change emits an event carrying the amount and the resulting balance. The frontend rebuilds history from events, and its reconciliation check expects them to explain storage exactly.
* Round in the vault's favour. Keep the invariants in `GhostYieldVault.invariant.t.sol` true, and add one if you introduce a new kind of obligation.
* After changing an ABI, run `forge build`, then `npm run sync-abi` in `frontend/`. The ABI drift test fails until you do.

### Frontend

* TypeScript is strict. Amounts are `bigint` base units from input to signing; never use floating point for token amounts.
* Read the chain through the hooks in `hooks/` and send transactions only through `useTx()`. Don't call InterwovenKit's signing functions from components.
* Validate in `lib/validation.ts` before signing. minievm returns no revert data, so a failed transaction can't explain itself.
* Map new error messages in `lib/tx-errors.ts`, and test them.
* Show real data only. No placeholder figures, sample charts or hardcoded statistics. When data is missing, show a clear empty or error state.
* Accessibility: interactive elements are reachable and operable by keyboard, status is never colour alone (icon plus label), and charts keep their table view and announcements.
* Copy is plain, in sentence case, with curly apostrophes (’). Don't write HTML entities such as `&apos;` in JSX text: an ESLint rule rejects them, because Next's compiler can drop the space before one.

### Configuration and secrets

* The frontend reads only `NEXT_PUBLIC_*` values, which end up in the browser bundle. Never put a mnemonic, private key or API secret in `.env*` files or in code.
* Contract addresses have no defaults on purpose. Add new settings to `lib/config.ts` (validated, with a clear message) and to `frontend/.env.example`.
* Don't commit `.env.local`, test output (`test-results/`, `playwright-report/`) or `.DS_Store`. They are ignored.

## Documentation

Update the docs in the same pull request when behaviour changes:

* [README.md](README.md): features, setup, limitations
* [ARCHITECTURE.md](ARCHITECTURE.md): add a decision record for significant design choices, with the trade-offs
* [SECURITY.md](SECURITY.md): anything that changes what a key, the owner or the frontend can do
* [TESTING.md](TESTING.md): new suites, and the results table when numbers change

Screenshots in `docs/screenshots/` come from `npm run screenshots`. Regenerate them rather than editing images by hand.

## Security issues

Please don't report vulnerabilities in public issues. See [SECURITY.md](SECURITY.md#reporting-a-vulnerability).
