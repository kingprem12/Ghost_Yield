#!/usr/bin/env bash
# Build and deploy MockUSDC + GhostYieldVault to a minievm rollup, fund the reward reserve,
# and write the addresses to frontend/.env.local.
#
#   scripts/deploy-local.sh
#
# Environment (all optional):
#   DEPLOYER_KEY   key in the minitiad test keyring that pays for and owns the deployment (operator)
#   APR_BPS        simulated APR in basis points (1200 = 12%)
#   RESERVE        reward reserve to fund, in whole mUSDC (1000000)
#   CHAIN_ID, MINITIA_HOME, RPC_NODE, JSON_RPC_URL, REST_URL  see scripts/lib.sh
set -euo pipefail
source "$(dirname "$0")/lib.sh"

APR_BPS="${APR_BPS:-1200}"
RESERVE="${RESERVE:-1000000}"

require minitiad forge cast jq

log "Building contracts"
(cd "$CONTRACTS_DIR" && forge build --quiet)

DEPLOYER=$(key_address "$DEPLOYER_KEY")
DEPLOYER_HEX=$(to_hex "$DEPLOYER")
RESERVE_WEI=$(cast to-wei "$RESERVE")
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

bytecode() { jq -r .bytecode.object "$CONTRACTS_DIR/out/$1.sol/$1.json" | sed 's/^0x//' | tr -d '\n'; }

log "Deploying MockUSDC from $DEPLOYER"
bytecode MockUSDC >"$WORK/MockUSDC.bin"
USDC_TX=$(tx "$DEPLOYER_KEY" evm create "$WORK/MockUSDC.bin")
MOCK_USDC=$(created_contract "$USDC_TX")

log "Deploying GhostYieldVault (APR ${APR_BPS} bps, owner $DEPLOYER_HEX)"
{
  bytecode GhostYieldVault
  cast abi-encode "constructor(address,uint256,address)" "$MOCK_USDC" "$APR_BPS" "$DEPLOYER_HEX" | sed 's/^0x//'
} | tr -d '\n' >"$WORK/GhostYieldVault.bin"
VAULT_TX=$(tx "$DEPLOYER_KEY" evm create "$WORK/GhostYieldVault.bin")
VAULT=$(created_contract "$VAULT_TX")

log "Funding the reward reserve with $RESERVE mUSDC"
evm_call "$DEPLOYER_KEY" "$MOCK_USDC" "mint(address,uint256)" "$DEPLOYER_HEX" "$RESERVE_WEI" >/dev/null
evm_call "$DEPLOYER_KEY" "$MOCK_USDC" "approve(address,uint256)" "$VAULT" "$RESERVE_WEI" >/dev/null
evm_call "$DEPLOYER_KEY" "$VAULT" "fundRewards(uint256)" "$RESERVE_WEI" >/dev/null

[ "$(view "$VAULT" "rewardReserve()(uint256)")" = "$RESERVE_WEI" ] || die "reward reserve was not funded"

ENV_FILE="$FRONTEND_DIR/.env.local"
[ -f "$ENV_FILE" ] && cp "$ENV_FILE" "$ENV_FILE.bak"
cat >"$ENV_FILE" <<EOF
NEXT_PUBLIC_CHAIN_ID=$CHAIN_ID
NEXT_PUBLIC_RPC_URL=http://127.0.0.1:26657
NEXT_PUBLIC_REST_URL=$REST_URL
NEXT_PUBLIC_INDEXER_URL=${INDEXER_URL:-http://127.0.0.1:8080}
NEXT_PUBLIC_JSON_RPC_URL=$JSON_RPC_URL
NEXT_PUBLIC_NATIVE_DENOM=GAS
NEXT_PUBLIC_MOCK_USDC=$MOCK_USDC
NEXT_PUBLIC_GHOST_YIELD_VAULT=$VAULT
NEXT_PUBLIC_DEPLOY_BLOCK=$(jq -r .height <<<"$USDC_TX")
EOF

cat <<EOF

Deployed to $CHAIN_ID
  MockUSDC         $MOCK_USDC  (tx $(jq -r .txhash <<<"$USDC_TX"))
  GhostYieldVault  $VAULT  (tx $(jq -r .txhash <<<"$VAULT_TX"))
  APR              $APR_BPS bps
  Reward reserve   $RESERVE mUSDC
Wrote $ENV_FILE (restart \`npm run dev\` to pick it up)
EOF
