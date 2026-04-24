## Initia Hackathon Submission

- **Project Name**: Ghost Yield

### Project Overview

Ghost Yield is an Initia-native DeFi vault that lets users deposit MockUSDC into a yield strategy and grow their position over time. Its core innovation is the "Ghost Operator" model: with Initia auto-signing enabled, a session-authorized operator can compound yield on behalf of the user without repeated manual approval for every compound action.

### Implementation Detail

- **The Custom Implementation**: The vault contract tracks principal, reward accrual, and user-level timestamps, then realizes earned yield directly into principal through a public `compound(address)` function. This creates a compounding vault UX where deposits, compounding, and withdrawals are all surfaced through a single simplified flow in the frontend.
- **The Native Feature**: The frontend integrates Initia `InterwovenKit` and enables `auto-signing` for EVM `MsgCall` operations. Users can enable a Ghost Operator session from the UI, after which contract calls like compounding can use the Initia auto-signing flow rather than requiring repeated approval prompts.

### How to Run Locally

1. Start the local Initia rollup and ensure RPC endpoints are reachable from your browser environment (`26657`, `1317`, `8080`, and `8545`).
2. In `frontend`, set `.env.local` with the rollup endpoints, chain ID `ghost-yield`, and the deployed contract addresses for `MockUSDC` and `GhostYieldVault`.
3. Run the frontend with `pnpm dev` from `frontend/`, then open `http://localhost:3000`.
4. Connect with `InterwovenKit`, enable auto-signing in the UI, then demo the flow: mint MockUSDC, approve, deposit, compound, and withdraw.

### Deployment Details

- **Rollup Chain ID**: `ghost-yield`
- **MockUSDC Address**: `0x44cd6afa6CEAEd1A1046fdE4F5a05148b2d07304`
- **GhostYieldVault Address**: `0x717ec1BfBc56c19fE4635f2Ed9a0bE598e21bE28`
- **MockUSDC Deploy Tx**: `5D52B4A23DCFC4C0A4CA9FDEBCA97EF56AD4DF52FE9B1D2F5AAF72E1A4C6E715`
- **GhostYieldVault Deploy Tx**: `7415CB4C7F4B1FBBF400803D1798FAEEA2BB4A0C0FD244217EB3B895A4C56EE0`
