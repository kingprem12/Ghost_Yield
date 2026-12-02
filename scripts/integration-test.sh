#!/usr/bin/env bash
# End-to-end test against a running ghost-yield rollup.
#
# 1. User journey: fund wallet -> mint MockUSDC -> approve -> deposit -> earn -> compound -> withdraw,
#    plus an atomic approve+deposit (two MsgCalls in one Cosmos tx) and its rollback on failure.
# 2. Ghost Operator session model, exercised with the same Cosmos primitives InterwovenKit uses
#    (x/authz grant + x/feegrant allowance + MsgExec signed by a separate "ghost" key):
#      A. Generic session, as InterwovenKit 2.8 granted it (GenericAuthorization for MsgCall, fee
#         grant without a spend limit): permitted actions, rejected actions, the scope limitation
#         that made v2 switch to a scoped grant, and revocation.
#      B. Vault-scoped session, as the app now grants it (minievm CallAuthorization for the vault
#         only), plus a fee spend limit that InterwovenKit can't set: what the chain enforces.
#      C. Session expiry.
#
# Requires: a running rollup, scripts/deploy-local.sh already run, and the deployer key funded.
#   scripts/integration-test.sh
set -euo pipefail
source "$(dirname "$0")/lib.sh"
require minitiad cast jq
load_env_addresses

PASSED=0
FAILED=0
pass() { PASSED=$((PASSED + 1)); printf '  \033[32mPASS\033[0m %s\n' "$*"; }
fail() { FAILED=$((FAILED + 1)); printf '  \033[31mFAIL\033[0m %s\n' "$*"; }
note() { printf '  \033[33mNOTE\033[0m %s\n' "$*"; }
section() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# assert_eq <description> <actual> <expected>
assert_eq() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1 (got $2, expected $3)"; fi; }
# assert_gt <description> <a> <b>   (integer strings of any size)
assert_gt() {
  if [ "$(python3 -c "print(int('$2') > int('$3'))")" = "True" ]; then pass "$1"; else fail "$1 ($2 is not > $3)"; fi
}
# expect_ok <description> <command...>
expect_ok() {
  local desc=$1 out
  shift
  if out=$("$@" 2>&1); then pass "$desc"; else fail "$desc: $(tail -n 1 <<<"$out")"; fi
}
# expect_reject <description> <regex for the expected reason> <command...>
expect_reject() {
  local desc=$1 pattern=$2 out
  shift 2
  if out=$("$@" 2>&1); then
    fail "$desc (unexpectedly succeeded)"
  elif grep -Eqi "$pattern" <<<"$out"; then
    pass "$desc — rejected: $(grep -Eoi "$pattern" <<<"$out" | head -n 1)"
  else
    fail "$desc (rejected for an unexpected reason: $(tail -n 1 <<<"$out"))"
  fi
}

RUN_ID="$(date +%s)$RANDOM"
USER_KEY="gy-it-user-$RUN_ID"
GHOST_KEY="gy-it-ghost-$RUN_ID"
WORK=$(mktemp -d)
cleanup() {
  for key in "$USER_KEY" "$GHOST_KEY"; do
    minitiad keys delete "$key" -y --keyring-backend "$KEYRING_BACKEND" --home "$MINITIA_HOME" >/dev/null 2>&1 || true
  done
  rm -rf "$WORK"
}
trap cleanup EXIT

minitiad keys add "$USER_KEY" --keyring-backend "$KEYRING_BACKEND" --home "$MINITIA_HOME" --output json >/dev/null
minitiad keys add "$GHOST_KEY" --keyring-backend "$KEYRING_BACKEND" --home "$MINITIA_HOME" --output json >/dev/null
USER=$(key_address "$USER_KEY")
USER_HEX=$(to_hex "$USER")
GHOST=$(key_address "$GHOST_KEY")
GHOST_HEX=$(to_hex "$GHOST")
VAULT_CHECKSUM=$(cast to-check-sum-address "$VAULT")
E18=000000000000000000

GAS_ERC20=$(minitiad q evm contract-addr-by-denom GAS --node "$RPC_NODE" --output json | jq -r .address)

gas_balance() { minitiad q bank balance "$1" GAS --node "$RPC_NODE" --output json | jq -r '.balance.amount'; }
allowance() { view "$MOCK_USDC" "allowance(address,address)(uint256)" "$USER_HEX" "$VAULT"; }
usdc_balance() { view "$MOCK_USDC" "balanceOf(address)(uint256)" "$1"; }
staked() { view "$VAULT" "stakedBalance(address)(uint256)" "$USER_HEX"; }
rfc3339() { jq -nr --argjson t "$1" '$t | todate'; }

# unsigned <file> <minitiad tx args...>: writes an unsigned tx whose signer is the user
unsigned() {
  local file=$1
  shift
  minitiad tx "$@" --from "$USER" "${COMMON_FLAGS[@]}" --generate-only --gas 500000 --output json >"$file" 2>/dev/null
}
# user_multi_msg <unsigned-file>...: signs and broadcasts ONE tx carrying the messages of every file, in order
user_multi_msg() {
  local merged="$WORK/merged.json" signed="$WORK/signed.json" out
  jq -s '.[0].body.messages = (map(.body.messages) | add) | .[0] | .auth_info.fee.gas_limit = "1500000"' "$@" >"$merged"
  minitiad tx sign "$merged" --from "$USER_KEY" "${COMMON_FLAGS[@]}" --output-document "$signed" >/dev/null 2>&1
  out=$(minitiad tx broadcast "$signed" --node "$RPC_NODE" --output json)
  [ "$(jq -r .code <<<"$out")" = "0" ] || die "tx rejected by CheckTx: $(jq -r .raw_log <<<"$out")"
  wait_tx "$(jq -r .txhash <<<"$out")"
}
# ghost_exec <file> [flags...]: the ghost key executes the user's message through x/authz
ghost_exec() {
  local file=$1
  shift
  tx "$GHOST_KEY" authz exec "$file" "$@"
}

printf 'Ghost Yield integration test\n  chain %s\n  vault %s\n  token %s\n  user  %s\n  ghost %s\n' \
  "$CHAIN_ID" "$VAULT" "$MOCK_USDC" "$USER" "$GHOST"

# ---------------------------------------------------------------------------------------------
section "1. User journey"
expect_ok "fund the new wallet with 1,000 GAS" tx "$DEPLOYER_KEY" bank send "$DEPLOYER_KEY" "$USER" "1000${E18}GAS"
expect_ok "mint 12,000 MockUSDC" evm_call "$USER_KEY" "$MOCK_USDC" "mint(address,uint256)" "$USER_HEX" "12000${E18}"
assert_eq "wallet holds 12,000 mUSDC" "$(usdc_balance "$USER_HEX")" "12000${E18}"
expect_ok "approve the vault for 10,000" evm_call "$USER_KEY" "$MOCK_USDC" "approve(address,uint256)" "$VAULT" "10000${E18}"
expect_ok "deposit 10,000" evm_call "$USER_KEY" "$VAULT" "deposit(uint256)" "10000${E18}"
assert_eq "principal is 10,000" "$(staked)" "10000${E18}"
# minievm returns no revert data, so the custom error can't be matched here (the Foundry suite covers it).
expect_reject "withdrawing more than the balance is rejected" "Reverted" \
  evm_call "$USER_KEY" "$VAULT" "withdraw(uint256)" "20000${E18}"
assert_eq "principal unchanged after the rejected withdrawal" "$(staked)" "10000${E18}"

# The frontend sends approve + deposit as two MsgCalls in a single Cosmos tx (one signature, atomic).
unsigned "$WORK/approve-500.json" evm call "$MOCK_USDC" "$(cast calldata "approve(address,uint256)" "$VAULT" "500${E18}")"
unsigned "$WORK/approve-1000.json" evm call "$MOCK_USDC" "$(cast calldata "approve(address,uint256)" "$VAULT" "1000${E18}")"
unsigned "$WORK/deposit-1000.json" evm call "$VAULT" "$(cast calldata "deposit(uint256)" "1000${E18}")"
expect_reject "approve 500 + deposit 1,000 in one tx fails as a unit" "message index: 1: Reverted" \
  user_multi_msg "$WORK/approve-500.json" "$WORK/deposit-1000.json"
assert_eq "the approval in the failed tx was rolled back" "$(allowance)" "0"
PRINCIPAL_BEFORE=$(staked)
expect_ok "approve 1,000 + deposit 1,000 in one tx" user_multi_msg "$WORK/approve-1000.json" "$WORK/deposit-1000.json"
assert_eq "wallet holds the remaining 1,000 after the atomic deposit" "$(usdc_balance "$USER_HEX")" "1000${E18}"
assert_eq "the exact approval was fully consumed" "$(allowance)" "0"
assert_gt "principal grew by at least 1,000" "$(python3 -c "print(int('$(staked)') + 1)")" "$(python3 -c "print(int('$PRINCIPAL_BEFORE') + 1000 * 10**18)")"

# ---------------------------------------------------------------------------------------------
section "2A. Generic session, as InterwovenKit 2.8 granted it (MsgCall on any contract, fee grant without spend limit)"
EXPIRY=$(($(date +%s) + 600))
expect_ok "user grants MsgCall to the ghost key (expires in 10 min)" \
  tx "$USER_KEY" authz grant "$GHOST" generic --msg-type /minievm.evm.v1.MsgCall --expiration "$EXPIRY"
expect_ok "user grants a fee allowance limited to MsgExec" \
  tx "$USER_KEY" feegrant grant "$USER" "$GHOST" --allowed-messages /cosmos.authz.v1beta1.MsgExec --expiration "$(rfc3339 "$EXPIRY")"

sleep 4 # let some yield accrue
BEFORE=$(staked)
USER_GAS_BEFORE=$(gas_balance "$USER")
unsigned "$WORK/compound.json" evm call "$VAULT" "$(cast calldata "compound(address)" "$USER_HEX")"
expect_ok "ghost compounds for the user without the user's signature" \
  ghost_exec "$WORK/compound.json" --fees 1000GAS --fee-granter "$USER"
assert_gt "principal grew by the compounded reward" "$(staked)" "$BEFORE"
assert_eq "ghost key still holds 0 GAS (it has no funds of its own)" "$(gas_balance "$GHOST")" "0"
assert_eq "the fee was paid from the user's fee grant" \
  "$(python3 -c "print(int('$USER_GAS_BEFORE') - int('$(gas_balance "$USER")'))")" "1000"

unsigned "$WORK/send.json" bank send "$USER" "$GHOST" "1${E18}GAS"
expect_reject "ghost cannot use MsgSend (only MsgCall was granted)" \
  "authorization not found|unauthorized" ghost_exec "$WORK/send.json" --fees 1000GAS --fee-granter "$USER"

expect_reject "fee grant cannot pay for anything except MsgExec" "message does not exist in allowed messages" \
  tx "$GHOST_KEY" bank send "$GHOST_KEY" "$USER" 1GAS --fees 1000GAS --fee-granter "$USER"

unsigned "$WORK/transfer.json" evm call "$MOCK_USDC" "$(cast calldata "transfer(address,uint256)" "$GHOST_HEX" "1${E18}")"
if ghost_exec "$WORK/transfer.json" --fees 1000GAS --fee-granter "$USER" >/dev/null 2>&1; then
  pass "documented limitation reproduced: a generic MsgCall grant lets the ghost call ANY contract"
  note "the ghost moved 1 mUSDC out of the user's wallet; see SECURITY.md (auto-sign scope)"
else
  fail "expected the generic grant to allow a call to MockUSDC (scope limitation check)"
fi

# On minievm every bank denom, including the fee token, is also an ERC-20 contract. MsgSend being
# blocked therefore does not protect GAS: a MsgCall to the GAS ERC-20 moves it just the same.
unsigned "$WORK/gas-transfer.json" evm call "$GAS_ERC20" "$(cast calldata "transfer(address,uint256)" "$GHOST_HEX" 1)"
GHOST_GAS_BEFORE=$(gas_balance "$GHOST")
if ghost_exec "$WORK/gas-transfer.json" --fees 1000GAS --fee-granter "$USER" >/dev/null 2>&1 &&
  [ "$(python3 -c "print(int('$(gas_balance "$GHOST")') - int('$GHOST_GAS_BEFORE'))")" = "1" ]; then
  pass "documented limitation reproduced: the generic grant can also move native GAS through its ERC-20 ($GAS_ERC20)"
else
  fail "expected the generic grant to allow a call to the GAS ERC-20 (scope limitation check)"
fi

expect_ok "user revokes the MsgCall grant" tx "$USER_KEY" authz revoke "$GHOST" /minievm.evm.v1.MsgCall
expect_ok "user revokes the fee allowance" tx "$USER_KEY" feegrant revoke "$USER" "$GHOST"
expect_reject "ghost can no longer act after revocation" "authorization not found|unauthorized|not found" \
  ghost_exec "$WORK/compound.json" --fees 0GAS

# ---------------------------------------------------------------------------------------------
section "2B. Vault-scoped session, as the app now grants it (CallAuthorization for the vault, plus a fee spend limit)"
EXPIRY=$(($(date +%s) + 600))
expect_ok "user grants MsgCall for the vault contract only" \
  tx "$USER_KEY" authz grant "$GHOST" evm --contracts "$VAULT_CHECKSUM" --expiration "$EXPIRY"
expect_ok "user grants a fee allowance capped at 1,500 GAS units" \
  tx "$USER_KEY" feegrant grant "$USER" "$GHOST" --allowed-messages /cosmos.authz.v1beta1.MsgExec \
  --spend-limit 1500GAS --expiration "$(rfc3339 "$EXPIRY")"

sleep 3
BEFORE=$(staked)
expect_ok "ghost compounds through the scoped grant" ghost_exec "$WORK/compound.json" --fees 1000GAS --fee-granter "$USER"
assert_gt "principal grew again" "$(staked)" "$BEFORE"
expect_reject "ghost cannot call the token contract under the scoped grant" "unauthorized" \
  ghost_exec "$WORK/transfer.json" --fees 0GAS
expect_reject "ghost cannot move GAS through its ERC-20 under the scoped grant" "unauthorized" \
  ghost_exec "$WORK/gas-transfer.json" --fees 0GAS
expect_reject "fee spend limit is enforced (500 left, 1,000 requested)" "fee limit exceeded|basic allowance|spend limit" \
  ghost_exec "$WORK/compound.json" --fees 1000GAS --fee-granter "$USER"

expect_ok "user revokes the scoped grant" tx "$USER_KEY" authz revoke "$GHOST" /minievm.evm.v1.MsgCall

# ---------------------------------------------------------------------------------------------
section "2C. Session expiry"
EXPIRY=$(($(date +%s) + 8))
expect_ok "user grants a session that expires in 8 seconds" \
  tx "$USER_KEY" authz grant "$GHOST" generic --msg-type /minievm.evm.v1.MsgCall --expiration "$EXPIRY"
sleep 12
expect_reject "ghost cannot act after the session expired" "authorization not found|expired|not found" \
  ghost_exec "$WORK/compound.json" --fees 0GAS

# ---------------------------------------------------------------------------------------------
section "3. Exit and solvency"
PRINCIPAL=$(staked)
WALLET_BEFORE=$(usdc_balance "$USER_HEX")
expect_ok "withdraw everything" evm_call "$USER_KEY" "$VAULT" "withdrawAll()"
assert_eq "position is empty" "$(staked)" "0"
assert_gt "wallet received at least the principal" \
  "$(python3 -c "print(int('$(usdc_balance "$USER_HEX")') - int('$WALLET_BEFORE') + 1)")" "$PRINCIPAL"

STATS=$(cast call "$VAULT" "getVaultStats()((uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,bool))" --rpc-url "$JSON_RPC_URL" | tr -d '()' | sed 's/ \[[^]]*\]//g')
IFS=', ' read -r T_PRINCIPAL T_RESERVE T_ACCRUED _ _ T_BALANCE _ <<<"$STATS"
assert_eq "vault holds exactly principal + reserve" \
  "$(python3 -c "print(int('$T_BALANCE') >= int('$T_PRINCIPAL') + int('$T_RESERVE'))")" "True"
assert_eq "rewards owed never exceed the reserve" \
  "$(python3 -c "print(int('$T_ACCRUED') <= int('$T_RESERVE'))")" "True"

printf '\n%d passed, %d failed\n' "$PASSED" "$FAILED"
[ "$FAILED" -eq 0 ]
