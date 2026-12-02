export type TxErrorInfo = {
  /** "cancelled" is the user's own choice and is not shown as an error. */
  kind: "cancelled" | "failed";
  title: string;
  detail?: string;
};

type Rule = { pattern: RegExp; info: TxErrorInfo };

// Ordered: the first match wins. Patterns cover messages from InterwovenKit, CosmJS,
// the Cosmos SDK (authz, feegrant, ante handler) and minievm.
const RULES: Rule[] = [
  {
    pattern: /user rejected|user denied|rejected the request|request rejected|user cancel/i,
    info: { kind: "cancelled", title: "Request cancelled", detail: "Nothing was sent." },
  },
  {
    pattern: /authorization not found|authorization (has )?expired/i,
    info: {
      kind: "failed",
      title: "The Ghost Operator session is no longer valid",
      detail: "It expired or was revoked. Start a new session, or sign with your wallet.",
    },
  },
  {
    pattern: /fee allowance|fee-allowance|feegrant|basic allowance|fee limit exceeded|allowance (has )?expired/i,
    info: {
      kind: "failed",
      title: "The session’s fee allowance can’t pay for this",
      detail: "Renew the Ghost Operator session to issue a fresh allowance.",
    },
  },
  {
    pattern: /insufficient fee|insufficient funds|insufficient balance.*(gas|fee)|spendable balance/i,
    info: { kind: "failed", title: "Not enough GAS for the network fee", detail: "Top up GAS and try again." },
  },
  {
    pattern: /account sequence mismatch|incorrect account sequence/i,
    info: {
      kind: "failed",
      title: "Another transaction from this account was still pending",
      detail: "Wait for it to land, then try again.",
    },
  },
  {
    pattern: /not yet found on the chain|was submitted but|timed? ?out/i,
    info: {
      kind: "failed",
      title: "Sent, but not confirmed yet",
      detail: "The transaction wasn’t in a block within 30 seconds. Check the ledger before you retry.",
    },
  },
  {
    pattern: /out of gas/i,
    info: { kind: "failed", title: "The transaction ran out of gas", detail: "Try again; the fee estimate is recalculated each time." },
  },
  {
    pattern: /reverted/i,
    info: {
      kind: "failed",
      title: "The vault rejected the transaction",
      detail:
        "Nothing changed on chain. minievm doesn’t return revert reasons, so refresh your balances and check the amount.",
    },
  },
  {
    pattern: /failed to fetch|fetch failed|networkerror|network error|load failed|econnrefused/i,
    info: { kind: "failed", title: "Can’t reach the rollup", detail: "Check that the local chain is running, then retry." },
  },
];

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "";
}

export function describeTxError(error: unknown): TxErrorInfo {
  const message = messageOf(error);
  for (const rule of RULES) {
    if (rule.pattern.test(message)) return rule.info;
  }
  const firstLine = message.split("\n")[0]?.trim();
  return {
    kind: "failed",
    title: "Transaction failed",
    detail: firstLine ? (firstLine.length > 200 ? `${firstLine.slice(0, 200)}…` : firstLine) : undefined,
  };
}
