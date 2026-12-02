#!/usr/bin/env bash
# Shared helpers for the Ghost Yield local scripts. Source this file; don't execute it.
# Every value can be overridden through the environment.

CHAIN_ID="${CHAIN_ID:-ghost-yield}"
MINITIA_HOME="${MINITIA_HOME:-$HOME/.minitia}"
KEYRING_BACKEND="${KEYRING_BACKEND:-test}"
# Not called NODE: npm and npx export NODE (the node binary path) to every child process.
RPC_NODE="${RPC_NODE:-tcp://127.0.0.1:26657}"
JSON_RPC_URL="${JSON_RPC_URL:-http://127.0.0.1:8545}"
REST_URL="${REST_URL:-http://127.0.0.1:1317}"
DEPLOYER_KEY="${DEPLOYER_KEY:-operator}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACTS_DIR="$REPO_ROOT/ghost-yield-contract"
FRONTEND_DIR="$REPO_ROOT/frontend"

COMMON_FLAGS=(--keyring-backend "$KEYRING_BACKEND" --home "$MINITIA_HOME" --chain-id "$CHAIN_ID" --node "$RPC_NODE")

log() { printf '\033[1;34m==>\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

require() {
  for bin in "$@"; do
    command -v "$bin" >/dev/null 2>&1 || die "'$bin' is required but not on PATH"
  done
}

# key_address <key-name>  -> init1... address
key_address() { minitiad keys show "$1" -a --keyring-backend "$KEYRING_BACKEND" --home "$MINITIA_HOME"; }

# to_hex <init1...>  -> 0x-prefixed lowercase hex address
to_hex() {
  local bytes
  bytes=$(minitiad keys parse "$1" --output json | jq -r .bytes)
  printf '0x%s\n' "$(tr '[:upper:]' '[:lower:]' <<<"$bytes")"
}

# to_bech32 <0x... | init1...>  -> init1... address
to_bech32() {
  case "$1" in
    init1*) printf '%s\n' "$1" ;;
    0x*|0X*) minitiad keys parse "${1:2}" --output json | jq -r '.formats[0]' ;;
    *) die "not an address: $1" ;;
  esac
}

# wait_tx <hash> -> prints the tx result JSON once it is in a block; fails on a non-zero code
wait_tx() {
  local hash=$1 result
  for _ in $(seq 1 60); do
    if result=$(minitiad q tx "$hash" --output json --node "$RPC_NODE" 2>/dev/null); then
      if [ "$(jq -r .code <<<"$result")" != "0" ]; then
        printf '%s\n' "$result" >&2
        die "tx $hash failed: $(jq -r .raw_log <<<"$result")"
      fi
      printf '%s\n' "$result"
      return 0
    fi
    sleep 1
  done
  die "tx $hash was not included within 60s"
}

# tx <signer-key> <minitiad tx args...> -> broadcasts, waits for inclusion, prints the result JSON
tx() {
  local from=$1 out hash
  shift
  out=$(minitiad tx "$@" --from "$from" "${COMMON_FLAGS[@]}" --gas auto --gas-adjustment 1.5 -y --output json) || return 1
  hash=$(jq -r .txhash <<<"$out")
  [ "$(jq -r .code <<<"$out")" = "0" ] || die "tx rejected by CheckTx: $(jq -r .raw_log <<<"$out")"
  wait_tx "$hash"
}

# evm_call <signer-key> <contract> <signature> [args...] -> sends a MsgCall built with `cast calldata`
evm_call() {
  local from=$1 contract=$2 sig=$3
  shift 3
  tx "$from" evm call "$contract" "$(cast calldata "$sig" "$@")"
}

# created_contract <tx-result-json> -> address of the contract created by the tx
created_contract() {
  jq -r '[.events[] | select(.type=="contract_created") | .attributes[] | select(.key=="contract") | .value][0]' <<<"$1"
}

# view <contract> <signature> [args...] -> first return value of an eth_call, without cast's "[1e18]" annotation
view() {
  local contract=$1 sig=$2
  shift 2
  cast call "$contract" "$sig" "$@" --rpc-url "$JSON_RPC_URL" | awk '{print $1}'
}

# load_env_addresses -> exports MOCK_USDC and VAULT from the environment or frontend/.env.local
load_env_addresses() {
  local env_file="$FRONTEND_DIR/.env.local"
  if [ -z "${MOCK_USDC:-}" ] && [ -f "$env_file" ]; then
    MOCK_USDC=$(grep -E '^NEXT_PUBLIC_MOCK_USDC=' "$env_file" | cut -d= -f2)
  fi
  if [ -z "${VAULT:-}" ] && [ -f "$env_file" ]; then
    VAULT=$(grep -E '^NEXT_PUBLIC_GHOST_YIELD_VAULT=' "$env_file" | cut -d= -f2)
  fi
  [ -n "${MOCK_USDC:-}" ] && [ -n "${VAULT:-}" ] || die "contract addresses not found: run scripts/deploy-local.sh first"
  export MOCK_USDC VAULT
}
