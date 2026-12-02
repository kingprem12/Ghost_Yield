"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { ActionPanel } from "@/components/action-panel";
import { GhostOperator } from "@/components/ghost-operator";
import { LedgerTable } from "@/components/ledger-table";
import { PositionCharts } from "@/components/position-charts";
import { PositionHero } from "@/components/position-hero";
import { SiteHeader } from "@/components/site-header";
import { StatusLine } from "@/components/status";
import { VaultTransparency } from "@/components/vault-transparency";
import { TOKEN_SYMBOL } from "@/lib/amounts";
import { buildPositionHistory } from "@/lib/ledger";
import { useAccount, useApp } from "@/hooks/use-app";
import { useLedger } from "@/hooks/use-ledger";
import { useVaultSnapshot } from "@/hooks/use-vault-snapshot";

export function Dashboard() {
  const { config } = useApp();
  const account = useAccount();
  const snapshotQuery = useVaultSnapshot(account);
  const snapshot = snapshotQuery.data;
  const ledgerQuery = useLedger(snapshot?.blockNumber);
  const ledger = ledgerQuery.data;

  const netDeposited = useMemo(
    () => (account && ledger ? buildPositionHistory(ledger.entries, account.evmAddress).netDeposited : null),
    [account, ledger],
  );

  const unreachable = snapshotQuery.isError && !snapshot;

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded focus:bg-sheet focus:px-3 focus:py-2">
        Skip to content
      </a>
      <SiteHeader account={account} snapshot={snapshot} snapshotError={snapshotQuery.isError} />

      <main id="main" className="mx-auto max-w-[1180px] px-5 pb-24 sm:px-8">
        <span id="top" />
        {unreachable ? (
          <div className="mt-12 max-w-2xl rounded-sheet border border-critical/40 bg-sheet p-6" role="alert">
            <StatusLine
              level="fail"
              label="Can’t reach the rollup"
              detail={`No response from the JSON-RPC endpoint at ${config.jsonRpcUrl}. Start the chain (weave rollup start -d) and this page reconnects by itself.`}
            />
            <Button variant="outline" size="sm" className="mt-4" onClick={() => void snapshotQuery.refetch()}>
              Try again now
            </Button>
          </div>
        ) : (
          <div className="mt-10 grid items-start gap-x-12 gap-y-10 lg:mt-14 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <PositionHero account={account} snapshot={snapshot} netDeposited={netDeposited} />
            </div>
            <div className="lg:col-span-5">
              <ActionPanel account={account} snapshot={snapshot} />
            </div>
          </div>
        )}

        {account && !unreachable ? (
          <div className="mt-16">
            <PositionCharts account={account} snapshot={snapshot} entries={ledger?.entries} ledgerError={ledgerQuery.isError && !ledger} />
          </div>
        ) : null}

        <div className="mt-16">
          <GhostOperator account={account} />
        </div>

        {!unreachable ? (
          <div className="mt-16">
            <VaultTransparency snapshot={snapshot} ledger={ledger} ledgerError={ledgerQuery.isError && !ledger} />
          </div>
        ) : null}

        <div className="mt-16">
          <LedgerTable
            account={account}
            entries={ledger?.entries}
            loading={ledgerQuery.isLoading || (!snapshot && !snapshotQuery.isError)}
            error={ledgerQuery.error}
            onRetry={() => void ledgerQuery.refetch()}
          />
        </div>
      </main>

      <footer className="border-t border-rule">
        <div className="mx-auto max-w-[1180px] px-5 py-8 text-meta leading-relaxed text-graphite sm:px-8">
          <p className="max-w-[80ch]">
            Ghost Yield is a development deployment on a local Initia minievm rollup ({config.chainId}). {TOKEN_SYMBOL} is a test token anyone can
            mint and has no value. The contracts haven’t been audited; see SECURITY.md in the repository for the threat model and known
            limitations.
          </p>
        </div>
      </footer>
    </>
  );
}
