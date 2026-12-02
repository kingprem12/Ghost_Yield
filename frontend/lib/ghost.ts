import { decodeFunctionData, getAddress, isAddress, isAddressEqual, type Address, type Hex } from "viem";
import { ghostYieldVaultAbi } from "./abi/ghost-yield-vault";
import { mockUsdcAbi } from "./abi/mock-usdc";
import { MSG_CALL_TYPE_URL } from "./msgs";

/**
 * The Ghost Operator is InterwovenKit's auto-sign session: a key derived in the browser that
 * the user authorizes on chain with an x/authz grant (what it may sign) and an x/feegrant
 * allowance (who pays the fee). Everything below reads those grants back from the chain so
 * the panel shows what is actually enforced, not what the UI intends.
 */

export const GENERIC_AUTHORIZATION = "/cosmos.authz.v1beta1.GenericAuthorization";
export const CALL_AUTHORIZATION = "/minievm.evm.v1.CallAuthorization";
export const MSG_EXEC_TYPE_URL = "/cosmos.authz.v1beta1.MsgExec";
export const MSG_GRANT_TYPE_URL = "/cosmos.authz.v1beta1.MsgGrant";
export const MSG_GRANT_ALLOWANCE_TYPE_URL = "/cosmos.feegrant.v1beta1.MsgGrantAllowance";
const ALLOWED_MSG_ALLOWANCE = "/cosmos.feegrant.v1beta1.AllowedMsgAllowance";
const BASIC_ALLOWANCE = "/cosmos.feegrant.v1beta1.BasicAllowance";

/** Session lengths InterwovenKit accepts for `autoSign.enable` (it ignores any other value). */
export const SESSION_DURATIONS = [
  { ms: 10 * 60_000, label: "10 minutes" },
  { ms: 60 * 60_000, label: "1 hour" },
  { ms: 24 * 60 * 60_000, label: "1 day" },
] as const;

export type AuthzGrant = {
  granter: string;
  grantee: string;
  authorizationType: string;
  /** GenericAuthorization: the message type it allows. */
  msg: string | null;
  /** CallAuthorization: the contracts it allows. */
  contracts: string[] | null;
  /** ms since epoch; null means no expiry. */
  expiresAt: number | null;
};

export type Coin = { denom: string; amount: string };

export type FeeAllowance = {
  granter: string;
  grantee: string;
  allowanceType: string;
  /** null when the allowance can pay for any message. */
  allowedMessages: string[] | null;
  /** Empty means no limit. null when the allowance type isn't recognized. */
  spendLimit: Coin[] | null;
  expiresAt: number | null;
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const time = (value: unknown): number | null => {
  const text = str(value);
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
};

/** Parses `/cosmos/authz/v1beta1/grants/granter/{address}`. */
export function parseGranterGrants(json: unknown): AuthzGrant[] {
  if (!isObject(json) || !Array.isArray(json.grants)) return [];
  return json.grants.flatMap((grant): AuthzGrant[] => {
    if (!isObject(grant) || !isObject(grant.authorization)) return [];
    const granter = str(grant.granter);
    const grantee = str(grant.grantee);
    const type = str(grant.authorization["@type"]);
    if (!granter || !grantee || !type) return [];
    const contracts = Array.isArray(grant.authorization.contracts)
      ? grant.authorization.contracts.filter((c): c is string => typeof c === "string")
      : null;
    return [
      {
        granter,
        grantee,
        authorizationType: type,
        msg: str(grant.authorization.msg),
        contracts,
        expiresAt: time(grant.expiration),
      },
    ];
  });
}

function parseCoins(value: unknown): Coin[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((coin) => {
    if (!isObject(coin)) return [];
    const denom = str(coin.denom);
    const amount = str(coin.amount);
    return denom && amount ? [{ denom, amount }] : [];
  });
}

/** Parses `/cosmos/feegrant/v1beta1/issued/{granter}`. */
export function parseIssuedAllowances(json: unknown): FeeAllowance[] {
  if (!isObject(json) || !Array.isArray(json.allowances)) return [];
  return json.allowances.flatMap((entry): FeeAllowance[] => {
    if (!isObject(entry) || !isObject(entry.allowance)) return [];
    const granter = str(entry.granter);
    const grantee = str(entry.grantee);
    const outer = entry.allowance;
    const outerType = str(outer["@type"]);
    if (!granter || !grantee || !outerType) return [];

    let allowedMessages: string[] | null = null;
    let inner: Json = outer;
    if (outerType === ALLOWED_MSG_ALLOWANCE) {
      allowedMessages = Array.isArray(outer.allowed_messages)
        ? outer.allowed_messages.filter((m): m is string => typeof m === "string")
        : [];
      inner = isObject(outer.allowance) ? outer.allowance : {};
    }
    const innerType = str(inner["@type"]);
    const recognized = innerType === BASIC_ALLOWANCE;
    return [
      {
        granter,
        grantee,
        allowanceType: innerType ?? outerType,
        allowedMessages,
        spendLimit: recognized ? parseCoins(inner.spend_limit) : null,
        expiresAt: recognized ? time(inner.expiration) : null,
      },
    ];
  });
}

export type Delegate = {
  grantee: string;
  grants: AuthzGrant[];
  allowance: FeeAllowance | null;
  /** Earliest expiry across the delegate's grants; null if any grant never expires. */
  expiresAt: number | null;
  isCurrentSession: boolean;
};

/** Groups everything a user has delegated by grantee. Expired grants are dropped. */
export function groupDelegates(
  grants: AuthzGrant[],
  allowances: FeeAllowance[],
  currentGrantee: string | undefined,
  now: number,
): Delegate[] {
  const live = <T extends { expiresAt: number | null }>(item: T) => item.expiresAt === null || item.expiresAt > now;
  const byGrantee = new Map<string, Delegate>();
  for (const grant of grants.filter(live)) {
    const existing = byGrantee.get(grant.grantee);
    if (existing) existing.grants.push(grant);
    else {
      byGrantee.set(grant.grantee, {
        grantee: grant.grantee,
        grants: [grant],
        allowance: null,
        expiresAt: null,
        isCurrentSession: grant.grantee === currentGrantee,
      });
    }
  }
  for (const allowance of allowances.filter(live)) {
    const delegate = byGrantee.get(allowance.grantee);
    if (delegate) delegate.allowance = allowance;
    else {
      byGrantee.set(allowance.grantee, {
        grantee: allowance.grantee,
        grants: [],
        allowance,
        expiresAt: null,
        isCurrentSession: allowance.grantee === currentGrantee,
      });
    }
  }
  for (const delegate of byGrantee.values()) {
    const expiries = delegate.grants.map((g) => g.expiresAt);
    delegate.expiresAt = expiries.length === 0 || expiries.includes(null) ? null : Math.min(...(expiries as number[]));
  }
  return [...byGrantee.values()].sort((a, b) => Number(b.isCurrentSession) - Number(a.isCurrentSession));
}

export type CheckLevel = "pass" | "warn" | "info";
export type SessionCheck = { id: string; level: CheckLevel; label: string; detail: string };

const DAY_MS = 86_400_000;

/** Turns a delegate's on-chain grants into plain statements about what it can do. */
export function assessDelegate(delegate: Delegate, context: { vault: Address; now: number }): SessionCheck[] {
  const checks: SessionCheck[] = [];

  for (const grant of delegate.grants) {
    if (grant.authorizationType === GENERIC_AUTHORIZATION && grant.msg === MSG_CALL_TYPE_URL) {
      checks.push({
        id: `scope-${grant.msg}`,
        level: "warn",
        label: "Can call any contract as you",
        detail:
          "The grant is a GenericAuthorization for MsgCall, so it isn’t limited to this vault. On minievm every token, GAS included, is an ERC-20 contract, which means this covers moving all of your funds.",
      });
    } else if (grant.authorizationType === CALL_AUTHORIZATION) {
      const contracts = grant.contracts ?? [];
      const onlyVault =
        contracts.length > 0 && contracts.every((c) => isAddress(c, { strict: false }) && isAddressEqual(getAddress(c), context.vault));
      checks.push(
        onlyVault
          ? { id: "scope-call", level: "pass", label: "Limited to the vault contract", detail: "A CallAuthorization restricts calls to the vault." }
          : {
              id: "scope-call",
              level: contracts.length === 0 ? "warn" : "info",
              label: contracts.length === 0 ? "Can call any contract as you" : `Can call ${contracts.length} contract${contracts.length === 1 ? "" : "s"}`,
              detail: contracts.length === 0 ? "The CallAuthorization lists no contracts, which allows all of them." : contracts.join(", "),
            },
      );
    } else {
      checks.push({
        id: `scope-${grant.authorizationType}-${grant.msg ?? ""}`,
        level: "warn",
        label: `Can sign ${grant.msg ?? grant.authorizationType.split(".").pop()} for you`,
        detail: "This permission isn’t part of a Ghost Yield session. Revoke it if you don’t recognise it.",
      });
    }
  }

  if (delegate.expiresAt === null) {
    checks.push({
      id: "expiry",
      level: "warn",
      label: "Never expires",
      detail: "The grant lasts until you revoke it. Prefer a session that ends on its own.",
    });
  } else if (delegate.expiresAt - context.now > DAY_MS) {
    checks.push({ id: "expiry", level: "warn", label: "Lasts more than a day", detail: "Shorter sessions limit the damage if the key leaks." });
  } else {
    checks.push({ id: "expiry", level: "pass", label: "Ends on its own", detail: "The chain stops accepting the key at the expiry time." });
  }

  const allowance = delegate.allowance;
  if (!allowance) {
    checks.push({ id: "fees", level: "info", label: "No fee allowance", detail: "The session key would have to pay its own fees." });
  } else {
    const onlyExec = allowance.allowedMessages !== null && allowance.allowedMessages.length > 0 && allowance.allowedMessages.every((m) => m === MSG_EXEC_TYPE_URL);
    checks.push(
      onlyExec
        ? { id: "fee-scope", level: "pass", label: "Fee allowance pays only for MsgExec", detail: "The key can’t spend your GAS on its own transactions." }
        : {
            id: "fee-scope",
            level: "warn",
            label: "Fee allowance pays for any transaction",
            detail: allowance.allowedMessages === null ? "The allowance isn’t restricted to MsgExec." : allowance.allowedMessages.join(", "),
          },
    );
    if (allowance.spendLimit === null) {
      checks.push({ id: "fee-cap", level: "info", label: "Fee cap unknown", detail: `Unrecognised allowance type ${allowance.allowanceType}.` });
    } else if (allowance.spendLimit.length === 0) {
      checks.push({
        id: "fee-cap",
        level: "warn",
        label: "No cap on fees",
        detail: "InterwovenKit issues the allowance without a spend limit, so fees are bounded only by the expiry.",
      });
    } else {
      checks.push({
        id: "fee-cap",
        level: "pass",
        label: "Fees are capped",
        detail: allowance.spendLimit.map((c) => `${c.amount} ${c.denom}`).join(", "),
      });
    }
  }

  checks.push(
    delegate.isCurrentSession
      ? { id: "key", level: "pass", label: "Matches this browser’s session key", detail: delegate.grantee }
      : { id: "key", level: "warn", label: "Not this browser’s session key", detail: `${delegate.grantee} may be an old session or another device.` },
  );

  return checks;
}

export type ActivityCall = { target: "vault" | "token" | "other"; contract: string; fn: string };

export type GhostActivity = {
  txHash: string;
  height: number;
  time: number;
  ok: boolean;
  calls: ActivityCall[];
  /** Fee as "amount denom", and whether the user's allowance paid it. */
  fee: string | null;
  paidByAllowance: boolean;
};

function describeCall(contract: string, input: string, context: { vault: Address; token: Address }): ActivityCall {
  const target =
    isAddress(contract, { strict: false }) && isAddressEqual(getAddress(contract), context.vault)
      ? "vault"
      : isAddress(contract, { strict: false }) && isAddressEqual(getAddress(contract), context.token)
        ? "token"
        : "other";
  let fn = input.slice(0, 10);
  try {
    if (target === "vault") fn = decodeFunctionData({ abi: ghostYieldVaultAbi, data: input as Hex }).functionName;
    if (target === "token") fn = decodeFunctionData({ abi: mockUsdcAbi, data: input as Hex }).functionName;
  } catch {
    // keep the selector
  }
  return { target, contract, fn };
}

/** Parses `/indexer/tx/v1/txs/by_account/{grantee}` into what the session key signed. */
export function parseGhostActivity(json: unknown, context: { vault: Address; token: Address; granter: string }): GhostActivity[] {
  if (!isObject(json) || !Array.isArray(json.txs)) return [];
  return json.txs.flatMap((tx): GhostActivity[] => {
    if (!isObject(tx) || !isObject(tx.tx) || !isObject(tx.tx.body) || !Array.isArray(tx.tx.body.messages)) return [];
    const execs = tx.tx.body.messages.filter((m): m is Json => isObject(m) && m["@type"] === MSG_EXEC_TYPE_URL);
    if (execs.length === 0) return [];
    const calls = execs.flatMap((exec) =>
      (Array.isArray(exec.msgs) ? exec.msgs : []).flatMap((inner): ActivityCall[] => {
        if (!isObject(inner) || inner["@type"] !== MSG_CALL_TYPE_URL) return [];
        if (str(inner.sender) !== context.granter) return [];
        return [describeCall(str(inner.contract_addr) ?? "", str(inner.input) ?? "0x", context)];
      }),
    );
    if (calls.length === 0) return [];
    const fee = isObject(tx.tx.auth_info) && isObject(tx.tx.auth_info.fee) ? tx.tx.auth_info.fee : null;
    const coins = fee ? parseCoins(fee.amount) : [];
    const timeMs = time(tx.timestamp);
    return [
      {
        txHash: str(tx.txhash) ?? "",
        height: Number(str(tx.height) ?? tx.height ?? 0),
        time: timeMs ?? 0,
        ok: tx.code === 0,
        calls,
        fee: coins.length > 0 ? coins.map((c) => `${c.amount} ${c.denom}`).join(", ") : null,
        paidByAllowance: fee !== null && str(fee.granter) === context.granter,
      },
    ];
  });
}

/**
 * Finds when the current session was granted. InterwovenKit grants the fee allowance and the
 * authz grant in one transaction, and the indexer lists that transaction under the grantee
 * because the fee allowance message names it.
 */
export function findSessionStart(json: unknown, context: { granter: string; grantee: string }): number | null {
  if (!isObject(json) || !Array.isArray(json.txs)) return null;
  let latest: number | null = null;
  for (const tx of json.txs) {
    if (!isObject(tx) || tx.code !== 0 || !isObject(tx.tx) || !isObject(tx.tx.body) || !Array.isArray(tx.tx.body.messages)) continue;
    const grantsKey = tx.tx.body.messages.some(
      (m) =>
        isObject(m) &&
        (m["@type"] === MSG_GRANT_TYPE_URL || m["@type"] === MSG_GRANT_ALLOWANCE_TYPE_URL) &&
        m.grantee === context.grantee &&
        m.granter === context.granter,
    );
    const ms = time(tx.timestamp);
    if (grantsKey && ms !== null && (latest === null || ms > latest)) latest = ms;
  }
  return latest;
}
