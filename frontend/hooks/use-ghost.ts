"use client";

import { useQuery } from "@tanstack/react-query";
import { useInterwovenKit } from "@initia/interwovenkit-react";
import { getJson } from "@/lib/clients";
import {
  findSessionStart,
  parseGhostActivity,
  parseGranterGrants,
  parseIssuedAllowances,
  type Delegate,
} from "@/lib/ghost";
import { MSG_CALL_TYPE_URL } from "@/lib/msgs";
import { useApp, type ConnectedAccount } from "./use-app";
import type { TxMessage } from "./use-tx";

export const GHOST_POLL_MS = 10_000;

/**
 * The Ghost Operator session from two independent sources: InterwovenKit's own view (what the
 * browser believes) and the chain's x/authz and x/feegrant state (what is actually enforced).
 */
export function useGhostSession(account: ConnectedAccount | null) {
  const { autoSign } = useInterwovenKit();
  const { config } = useApp();

  const active = autoSign.isEnabledByChain[config.chainId] ?? false;
  const expiresAt = autoSign.expiredAtByChain[config.chainId] ?? null;
  const grantee = autoSign.granteeByChain[config.chainId];
  const granter = account?.initiaAddress ?? null;

  const onChain = useQuery({
    queryKey: ["ghost-grants", granter ?? "none"],
    enabled: granter !== null,
    queryFn: async ({ signal }) => {
      const [grants, allowances] = await Promise.all([
        getJson(`${config.restUrl}/cosmos/authz/v1beta1/grants/granter/${granter}`, signal),
        getJson(`${config.restUrl}/cosmos/feegrant/v1beta1/issued/${granter}`, signal),
      ]);
      return { grants: parseGranterGrants(grants), allowances: parseIssuedAllowances(allowances), fetchedAt: Date.now() };
    },
    refetchInterval: GHOST_POLL_MS,
    retry: 1,
  });

  const indexer = useQuery({
    queryKey: ["ghost-indexer", granter ?? "none", grantee ?? "none"],
    enabled: granter !== null && !!grantee && config.indexerUrl !== null,
    queryFn: async ({ signal }) => {
      const json = await getJson(
        `${config.indexerUrl}/indexer/tx/v1/txs/by_account/${grantee}?pagination.limit=50&pagination.reverse=true`,
        signal,
      );
      const context = { vault: config.vaultAddress, token: config.tokenAddress, granter: granter ?? "" };
      return {
        activity: parseGhostActivity(json, context),
        sessionStart: findSessionStart(json, { granter: granter ?? "", grantee: grantee ?? "" }),
      };
    },
    refetchInterval: GHOST_POLL_MS,
    retry: 1,
  });

  return {
    active,
    expiresAt: expiresAt instanceof Date ? expiresAt.getTime() : null,
    grantee,
    isLoading: autoSign.isLoading,
    enable: autoSign.enable,
    disable: autoSign.disable,
    onChain,
    indexer,
  };
}

/** Revocation messages for a delegate that isn't this browser's session (InterwovenKit can only revoke its own). */
export function revokeMessages(granter: string, delegate: Delegate): TxMessage[] {
  const messages: TxMessage[] = [];
  if (delegate.allowance) {
    messages.push({ typeUrl: "/cosmos.feegrant.v1beta1.MsgRevokeAllowance", value: { granter, grantee: delegate.grantee } });
  }
  const msgTypes = new Set(delegate.grants.map((grant) => grant.msg ?? MSG_CALL_TYPE_URL));
  for (const msgTypeUrl of msgTypes) {
    messages.push({ typeUrl: "/cosmos.authz.v1beta1.MsgRevoke", value: { granter, grantee: delegate.grantee, msgTypeUrl } });
  }
  return messages;
}
