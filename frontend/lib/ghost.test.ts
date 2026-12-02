import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import authzGrants from "./__fixtures__/authz-grants-by-granter.json";
import feegrantIssued from "./__fixtures__/feegrant-issued.json";
import indexerTxs from "./__fixtures__/indexer-txs-by-session-key.json";
import {
  assessDelegate,
  CALL_AUTHORIZATION,
  findSessionStart,
  GENERIC_AUTHORIZATION,
  groupDelegates,
  MSG_EXEC_TYPE_URL,
  parseGhostActivity,
  parseGranterGrants,
  parseIssuedAllowances,
  type AuthzGrant,
  type FeeAllowance,
} from "./ghost";
import { MSG_CALL_TYPE_URL } from "./msgs";

// The fixtures are real responses from the local rollup (see lib/__fixtures__):
// a grant and fee allowance like InterwovenKit's, created from the CLI and then revoked, and the
// indexer's list of transactions for a session key used by the browser journey test.
const GRANTER = "init1t60ns3suuj4qkq7xfmgenxtpzts8ztdzmz07r9";
const GRANTEE = "init1gjsu2y8tr9r9cmk9yn43l6ftsjsqgemeed8s6x";
const EXPIRES = Date.parse("2026-12-02T11:10:36Z");
const VAULT = getAddress("0x9cA609EE5675212561A71c1b59dF9A813DC8C652");
const TOKEN = getAddress("0x4dF1be74dDD03604FF9302464BCB21a120a0Fc2C");
const NOW = EXPIRES - 5 * 60_000;

describe("parsing the chain's grants", () => {
  it("reads the authz grants a wallet has issued", () => {
    expect(parseGranterGrants(authzGrants)).toEqual<AuthzGrant[]>([
      { granter: GRANTER, grantee: GRANTEE, authorizationType: GENERIC_AUTHORIZATION, msg: MSG_CALL_TYPE_URL, contracts: null, expiresAt: EXPIRES },
    ]);
  });

  it("reads the fee allowances, unwrapping the message filter", () => {
    expect(parseIssuedAllowances(feegrantIssued)).toEqual<FeeAllowance[]>([
      {
        granter: GRANTER,
        grantee: GRANTEE,
        allowanceType: "/cosmos.feegrant.v1beta1.BasicAllowance",
        allowedMessages: [MSG_EXEC_TYPE_URL],
        spendLimit: [],
        expiresAt: Date.parse("2026-12-02T11:10:37Z"),
      },
    ]);
  });

  it("reads a contract-scoped CallAuthorization and an unwrapped allowance", () => {
    const grants = parseGranterGrants({
      grants: [{ granter: GRANTER, grantee: GRANTEE, authorization: { "@type": CALL_AUTHORIZATION, contracts: [VAULT, 7] }, expiration: null }],
    });
    expect(grants[0]).toMatchObject({ authorizationType: CALL_AUTHORIZATION, contracts: [VAULT], msg: null, expiresAt: null });

    const allowances = parseIssuedAllowances({
      allowances: [{ granter: GRANTER, grantee: GRANTEE, allowance: { "@type": "/cosmos.feegrant.v1beta1.BasicAllowance", spend_limit: [{ denom: "GAS", amount: "100" }] } }],
    });
    expect(allowances[0]).toMatchObject({ allowedMessages: null, spendLimit: [{ denom: "GAS", amount: "100" }], expiresAt: null });
  });

  it("survives malformed responses instead of throwing", () => {
    for (const junk of [null, 42, "grants", { grants: "nope" }, { grants: [null, { granter: 1 }, { authorization: {} }] }]) {
      expect(parseGranterGrants(junk)).toEqual([]);
      expect(parseIssuedAllowances(junk)).toEqual([]);
    }
    const unknown = parseIssuedAllowances({ allowances: [{ granter: GRANTER, grantee: GRANTEE, allowance: { "@type": "/cosmos.feegrant.v1beta1.PeriodicAllowance" } }] });
    expect(unknown[0]).toMatchObject({ allowanceType: "/cosmos.feegrant.v1beta1.PeriodicAllowance", spendLimit: null, expiresAt: null });
  });
});

describe("groupDelegates", () => {
  const grants = parseGranterGrants(authzGrants);
  const allowances = parseIssuedAllowances(feegrantIssued);

  it("joins each key's grants and fee allowance, current session first", () => {
    const other: AuthzGrant = { ...grants[0], grantee: "init1other", expiresAt: null };
    const delegates = groupDelegates([other, ...grants], allowances, GRANTEE, NOW);
    expect(delegates.map((d) => [d.grantee, d.isCurrentSession])).toEqual([
      [GRANTEE, true],
      ["init1other", false],
    ]);
    expect(delegates[0]).toMatchObject({ allowance: allowances[0], expiresAt: EXPIRES });
    expect(delegates[1]).toMatchObject({ allowance: null, expiresAt: null });
  });

  it("drops grants and allowances the chain no longer honours", () => {
    expect(groupDelegates(grants, allowances, GRANTEE, EXPIRES + 1_000)).toEqual([]);
  });

  it("keeps a fee allowance whose grant is gone, so it can be revoked", () => {
    const delegates = groupDelegates([], allowances, undefined, NOW);
    expect(delegates).toEqual([{ grantee: GRANTEE, grants: [], allowance: allowances[0], expiresAt: null, isCurrentSession: false }]);
  });
});

describe("assessDelegate", () => {
  const [session] = groupDelegates(parseGranterGrants(authzGrants), parseIssuedAllowances(feegrantIssued), GRANTEE, NOW);
  const levels = (checks: { id: string; level: string }[]) => Object.fromEntries(checks.map((c) => [c.id, c.level]));

  it("states what an InterwovenKit session can really do, including the wide scope", () => {
    const checks = assessDelegate(session, { vault: VAULT, now: NOW });
    expect(checks.map((c) => c.label)).toEqual([
      "Can call any contract as you",
      "Ends on its own",
      "Fee allowance pays only for MsgExec",
      "No cap on fees",
      "Matches this browser’s session key",
    ]);
    expect(levels(checks)).toEqual({ [`scope-${MSG_CALL_TYPE_URL}`]: "warn", expiry: "pass", "fee-scope": "pass", "fee-cap": "warn", key: "pass" });
    expect(checks[0].detail).toContain("GAS included, is an ERC-20 contract");
  });

  it("passes a CallAuthorization limited to the vault", () => {
    const scoped = { ...session, grants: [{ ...session.grants[0], authorizationType: CALL_AUTHORIZATION, msg: null, contracts: [VAULT.toLowerCase()] }] };
    expect(assessDelegate(scoped, { vault: VAULT, now: NOW })[0]).toMatchObject({ level: "pass", label: "Limited to the vault contract" });

    const wider = { ...scoped, grants: [{ ...scoped.grants[0], contracts: [VAULT, TOKEN] }] };
    expect(assessDelegate(wider, { vault: VAULT, now: NOW })[0]).toMatchObject({ level: "info", label: "Can call 2 contracts" });

    const empty = { ...scoped, grants: [{ ...scoped.grants[0], contracts: [] }] };
    expect(assessDelegate(empty, { vault: VAULT, now: NOW })[0]).toMatchObject({ level: "warn", label: "Can call any contract as you" });
  });

  it("warns about long-lived or unrelated permissions", () => {
    expect(levels(assessDelegate({ ...session, expiresAt: null }, { vault: VAULT, now: NOW })).expiry).toBe("warn");
    expect(assessDelegate({ ...session, expiresAt: NOW + 2 * 86_400_000 }, { vault: VAULT, now: NOW })[1].label).toBe("Lasts more than a day");
    const send = { ...session, grants: [{ ...session.grants[0], msg: "/cosmos.bank.v1beta1.MsgSend" }] };
    expect(assessDelegate(send, { vault: VAULT, now: NOW })[0]).toMatchObject({ level: "warn", label: "Can sign /cosmos.bank.v1beta1.MsgSend for you" });
    expect(assessDelegate({ ...session, isCurrentSession: false }, { vault: VAULT, now: NOW }).at(-1)).toMatchObject({ level: "warn", label: "Not this browser’s session key" });
  });

  it("describes the fee allowance precisely", () => {
    const allowance = session.allowance!;
    const anyMessage = assessDelegate({ ...session, allowance: { ...allowance, allowedMessages: null } }, { vault: VAULT, now: NOW });
    expect(anyMessage.find((c) => c.id === "fee-scope")).toMatchObject({ level: "warn", detail: "The allowance isn’t restricted to MsgExec." });
    const capped = assessDelegate({ ...session, allowance: { ...allowance, spendLimit: [{ denom: "GAS", amount: "100" }] } }, { vault: VAULT, now: NOW });
    expect(capped.find((c) => c.id === "fee-cap")).toMatchObject({ level: "pass", detail: "100 GAS" });
    expect(assessDelegate({ ...session, allowance: null }, { vault: VAULT, now: NOW }).find((c) => c.id === "fees")).toMatchObject({ level: "info" });
  });
});

describe("the session key's activity, from the indexer", () => {
  const granter = "init1e2mz4ldwgvplhele3adhf9dtnzz63j35ka48kx";
  const grantee = "init1hzasek4q2zuu3l479ax3mpk044zfjvdjg674hk";

  it("decodes what the key signed and who paid the fee", () => {
    expect(parseGhostActivity(indexerTxs, { vault: VAULT, token: TOKEN, granter })).toEqual([
      {
        txHash: "9C24205E74253FE92D786167CCAEC9BB896192A214F05D60754C1EA3A42491DF",
        height: 2291,
        time: Date.parse("2026-12-02T10:59:01.429359Z"),
        ok: true,
        calls: [{ target: "vault", contract: VAULT, fn: "compound" }],
        fee: "3063 GAS",
        paidByAllowance: true,
      },
    ]);
  });

  it("ignores calls made for anyone else", () => {
    expect(parseGhostActivity(indexerTxs, { vault: VAULT, token: TOKEN, granter: GRANTER })).toEqual([]);
  });

  it("finds when the session was granted", () => {
    expect(findSessionStart(indexerTxs, { granter, grantee })).toBe(Date.parse("2026-12-02T10:59:00.539641Z"));
    expect(findSessionStart(indexerTxs, { granter, grantee: GRANTEE })).toBeNull();
    const failed = { txs: indexerTxs.txs.map((tx) => ({ ...tx, code: 5 })) };
    expect(findSessionStart(failed, { granter, grantee })).toBeNull();
  });
});
