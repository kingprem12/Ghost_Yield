## Initia Hackathon Submission

- **Project Name**: Ghost Yield

### Ghost Yield in Simple Terms

Ghost Yield is a savings vault for digital dollars on the Initia blockchain.

1. **Get test dollars.** You mint free MockUSDC, a play-money version of a dollar stablecoin.
2. **Deposit them.** Your deposit starts earning yield every second.
3. **Compound.** One click adds the yield you've earned to your deposit, so the yield earns yield too.
4. **Withdraw.** Take back your deposit plus everything it has earned, whenever you want.

**Why "Ghost"?** Usually every click in a blockchain app opens a wallet pop-up that you have to approve. Ghost Yield uses Initia's auto-signing instead. You approve once, for a limited session and only for this kind of action. After that, the app's "Ghost Operator" can do things like compounding quietly in the background, with no more pop-ups.

### Purpose

- **Make DeFi feel like a normal app.** Earning and compounding yield shouldn't mean approving a pop-up for every small step.
- **Show what Initia makes possible.** The project combines a custom vault contract on an Initia EVM rollup with two Initia-native features: InterwovenKit for wallet connection and auto-signing for session permissions.
- **Be a safe sandbox.** Everything uses test tokens. The yield is simulated: a fixed rate is chosen when the vault is deployed and paid out of tokens the vault holds. Ghost Yield demonstrates the user experience. It is not a real investment product.

### Project Overview

Ghost Yield is an Initia-native DeFi vault that lets users deposit MockUSDC into a yield strategy and grow their position over time. Its core innovation is the "Ghost Operator" model: with Initia auto-signing enabled, a session-authorized operator can compound yield on behalf of the user without repeated manual approval for every compound action.

### Implementation Detail

- **The Custom Implementation**: The vault contract tracks principal, reward accrual, and user-level timestamps, then realizes earned yield directly into principal through a public `compound(address)` function. This creates a compounding vault UX where deposits, compounding, and withdrawals are all surfaced through a single simplified flow in the frontend.
- **The Native Feature**: The frontend integrates Initia `InterwovenKit` and enables `auto-signing` for EVM `MsgCall` operations. Users can enable a Ghost Operator session from the UI, after which contract calls like compounding can use the Initia auto-signing flow rather than requiring repeated approval prompts.

### How to Run Locally

Tools: `minitiad` (minievm), Foundry (`forge`, `cast`), `jq` and Node.js.

1. **Start a rollup with chain ID `ghost-yield`.**
   - *Full Initia setup:* `weave rollup launch` (choose EVM). This connects the rollup to the Initia testnet, so the gas station account needs testnet INIT from the faucet.
   - *Local-only chain (no testnet funds needed):*
     ```bash
     minitiad init operator --chain-id ghost-yield --denom GAS
     minitiad keys add operator --keyring-backend test
     OP=$(minitiad keys show operator -a --keyring-backend test)
     minitiad genesis add-genesis-account "$OP" 1000000000000000000000000000GAS
     minitiad genesis add-genesis-validator operator --keyring-backend test
     jq --arg op "$OP" '.app_state.opchild.params.admin=$op | .app_state.opchild.params.bridge_executors=[$op]' \
       ~/.minitia/config/genesis.json > /tmp/genesis.json && mv /tmp/genesis.json ~/.minitia/config/genesis.json
     minitiad start
     ```
   The app uses the default ports: RPC `26657`, REST `1317` and JSON-RPC `8545`.
2. **Deploy the contracts.** Run `forge build` in `ghost-yield-contract/`, then deploy with `minitiad tx evm create`:
   - First `MockUSDC`.
   - Then `GhostYieldVault(<MockUSDC address>, <rewardRate>)`, with the constructor arguments from `cast abi-encode` appended to the bytecode. `rewardRate` is per second, where `1e18` means 100%. The local demo uses `1e15` (0.1% per second) so growth is visible within seconds.
   - Finally, mint some MockUSDC to the vault. The vault pays yield out of its own balance, so it needs a reserve.
3. **(Optional) Start the indexer.** The wallet pop-up uses the rollytics indexer for activity history. `weave rollup indexer start` runs it with Docker on port `6767`. If you run rollytics yourself, the frontend expects it on `8080`.
4. **Configure the frontend** in `frontend/.env.local`:
   ```
   NEXT_PUBLIC_CHAIN_ID=ghost-yield
   NEXT_PUBLIC_RPC_URL=http://127.0.0.1:26657
   NEXT_PUBLIC_REST_URL=http://127.0.0.1:1317
   NEXT_PUBLIC_INDEXER_URL=http://127.0.0.1:8080
   NEXT_PUBLIC_JSON_RPC_URL=http://127.0.0.1:8545
   NEXT_PUBLIC_NATIVE_DENOM=GAS
   NEXT_PUBLIC_MOCK_USDC=<MockUSDC address>
   NEXT_PUBLIC_GHOST_YIELD_VAULT=<GhostYieldVault address>
   ```
5. **Run the app:** `cd frontend && npm install && npm run dev`, then open `http://localhost:3000`.
6. **Fund your wallet and try it.** The wallet you connect needs some GAS for transaction fees:
   ```bash
   minitiad tx bank send operator <your init1... address> 1000000000000000000000GAS --keyring-backend test --chain-id ghost-yield -y
   ```
   Connect with `InterwovenKit`, enable auto-signing, then run the flow: mint MockUSDC, approve, deposit, compound and withdraw.

### Deployment Details

These addresses belong to the rollup used for the original submission. A fresh local chain will give the contracts new addresses, which go in `frontend/.env.local`.

- **Rollup Chain ID**: `ghost-yield`
- **MockUSDC Address**: `0x44cd6afa6CEAEd1A1046fdE4F5a05148b2d07304`
- **GhostYieldVault Address**: `0x717ec1BfBc56c19fE4635f2Ed9a0bE598e21bE28`
- **MockUSDC Deploy Tx**: `5D52B4A23DCFC4C0A4CA9FDEBCA97EF56AD4DF52FE9B1D2F5AAF72E1A4C6E715`
- **GhostYieldVault Deploy Tx**: `7415CB4C7F4B1FBBF400803D1798FAEEA2BB4A0C0FD244217EB3B895A4C56EE0`
