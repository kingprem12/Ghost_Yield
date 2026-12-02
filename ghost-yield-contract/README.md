# Ghost Yield contracts

Foundry project for the Ghost Yield vault. The project overview is in the [root README](../README.md); the design and its trade-offs are in [ARCHITECTURE.md](../ARCHITECTURE.md#vault-contract).

| File | Purpose |
|---|---|
| `src/GhostYieldVault.sol` | Single-asset vault paying a fixed APR out of a funded reward reserve, through a global reward index |
| `src/MockUSDC.sol` | Test token: 18 decimals, `mint` open to anyone |
| `test/GhostYieldVault.t.sol` | 42 unit and fuzz tests |
| `test/GhostYieldVault.invariant.t.sol` | Stateful invariant suite (solvency, reserve coverage, accounting, conservation, exits) |
| `test/mocks/` | A reentrant token and a fee-on-transfer token |
| `lib/` | forge-std and OpenZeppelin Contracts 5.6.1, vendored as plain files (not submodules) |

## Commands

```bash
forge build
forge test                      # unit + fuzz (1,000 runs) + invariants (256 × 64)
forge test --match-contract Invariant -vv
FOUNDRY_FUZZ_RUNS=10000 FOUNDRY_INVARIANT_RUNS=1000 FOUNDRY_INVARIANT_DEPTH=128 forge test   # deeper run
forge fmt --check
forge lint
```

Settings (`foundry.toml`): solc 0.8.30, optimizer with 200 runs, `evm_version = "prague"` to match the minievm chain.

## Deploying

Deployment goes through `minitiad` rather than `forge script`, because minievm deploys contracts with `MsgCreate` transactions. From the repository root:

```bash
scripts/deploy-local.sh          # APR_BPS=1200 RESERVE=1000000 DEPLOYER_KEY=operator by default
```

It deploys both contracts, funds the reward reserve, verifies it on chain and writes the addresses to `frontend/.env.local`. See the [README](../README.md#12-contract-deployment).

## After changing an ABI

The frontend keeps typed copies of the ABIs in `frontend/lib/abi/`. Regenerate them, or the ABI drift test fails:

```bash
forge build && (cd ../frontend && npm run sync-abi)
```

## Security

Properties, owner powers and known limitations: [SECURITY.md](../SECURITY.md#vault-contract). The contracts haven't been audited.
