"use client";

import { useMemo, useState } from "react";
import { useInterwovenKit } from "@initia/interwovenkit-react";
import { Switch } from "radix-ui";
import { toast } from "sonner";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { BrandMark } from "@/components/brand-mark";
import { Hex } from "@/components/hex";
import { StatusIcon, StatusLine, type StatusLevel } from "@/components/status";
import { formatCountdown, formatRelative, formatTimestamp } from "@/lib/format";
import {
  assessDelegate,
  CALL_AUTHORIZATION,
  groupDelegates,
  SESSION_DURATIONS,
  type Delegate,
  type GhostActivity,
} from "@/lib/ghost";
import { describeTxError } from "@/lib/tx-errors";
import { cn } from "@/lib/utils";
import { useApp, type ConnectedAccount } from "@/hooks/use-app";
import { AUTO_COMPOUND_INTERVALS, useAutoCompound, type AutoCompoundRun } from "@/hooks/use-auto-compound";
import { revokeMessages, useGhostSession } from "@/hooks/use-ghost";
import { useNow } from "@/hooks/use-now";
import { useTx } from "@/hooks/use-tx";

const DURATION_OPTIONS = SESSION_DURATIONS.map((d) => ({ value: String(d.ms), label: d.label }));

export function GhostOperator({ account }: { account: ConnectedAccount | null }) {
  const { config } = useApp();
  const { openConnect } = useInterwovenKit();
  const ghost = useGhostSession(account);
  const auto = useAutoCompound(account, ghost.active);
  const { send, busy } = useTx();
  const now = useNow(1000);
  const [duration, setDuration] = useState(DURATION_OPTIONS[0].value);
  const [working, setWorking] = useState<"start" | "renew" | "end" | null>(null);

  const delegates = useMemo(
    () => (ghost.onChain.data ? groupDelegates(ghost.onChain.data.grants, ghost.onChain.data.allowances, ghost.grantee, now) : []),
    [ghost.onChain.data, ghost.grantee, now],
  );
  const current = ghost.active ? (delegates.find((d) => d.isCurrentSession) ?? null) : null;
  const others = delegates.filter((d) => !d.isCurrentSession || !ghost.active);

  const run = async (kind: "start" | "renew" | "end") => {
    setWorking(kind);
    const toastId = toast.loading(kind === "end" ? "Ending the session" : "Starting a session", {
      description: "Continue in the Initia drawer.",
    });
    try {
      if (kind === "end") await ghost.disable(config.chainId);
      else await ghost.enable(config.chainId, { defaultDuration: Number(duration) });
      toast.success(kind === "end" ? "Session ended: the key can no longer sign" : kind === "renew" ? "Session renewed" : "Session started", {
        id: toastId,
      });
      if (kind === "end") auto.setEnabled(false);
    } catch (error) {
      const info = describeTxError(error);
      if (info.kind === "cancelled") toast.info(info.title, { id: toastId, description: info.detail });
      else toast.error(info.title, { id: toastId, description: info.detail });
    } finally {
      setWorking(null);
      void ghost.onChain.refetch();
    }
  };

  const revokeOther = (delegate: Delegate) => {
    if (!account) return;
    void send({
      label: "Revoking an old session key",
      success: "Old session key revoked",
      messages: revokeMessages(account.initiaAddress, delegate),
    });
  };

  const remaining = ghost.expiresAt !== null ? ghost.expiresAt - now : null;
  const endingSoon = remaining !== null && remaining < 60_000;

  return (
    <section
      id="ghost-operator"
      aria-labelledby="ghost-title"
      className={cn(
        "rounded-sheet p-5 transition-colors sm:p-7",
        ghost.active ? "border-2 border-solid border-ink bg-sheet" : "border-2 border-dashed border-rule-strong",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-[66ch]">
          <h2 id="ghost-title" className="flex items-center gap-2.5 font-expanded text-title font-semibold text-ink">
            <BrandMark className="size-6" />
            Ghost Operator
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-graphite">
            A session key that signs vault transactions for you, without wallet pop-ups, until it expires. It lives only in this tab’s
            memory; what it may do is enforced by the chain, and shown below exactly as the chain reports it.
          </p>
        </div>
        <SessionState active={ghost.active} endingSoon={endingSoon} loading={ghost.isLoading && account !== null} />
      </div>

      {!account ? (
        <div className="mt-6">
          <Button variant="outline" onClick={openConnect}>
            Connect a wallet to start a session
          </Button>
        </div>
      ) : ghost.isLoading ? (
        <div className="mt-6 space-y-3" aria-busy="true" aria-label="Loading session">
          <Skeleton className="h-8 w-64 bg-wash" />
          <Skeleton className="h-24 w-full bg-wash" />
        </div>
      ) : !ghost.active ? (
        <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <p className="text-sm font-medium text-ink">Session length</p>
            <Segmented className="mt-2" value={duration} onChange={setDuration} options={DURATION_OPTIONS} label="Session length" size="md" />
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button onClick={() => void run("start")} disabled={working !== null || busy !== null}>
                {working === "start" ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
                Start session
              </Button>
            </div>
            <p className="mt-3 text-meta text-graphite">
              Your wallet signs twice: once to derive the session key, once to grant it permissions on chain. You can pick a length again in the
              drawer; sessions that never expire aren’t offered here.
            </p>
          </div>
          <div>
            <p className="text-sm font-medium text-ink">What a session will be allowed to do</p>
            <Permissions delegate={null} />
          </div>
        </div>
      ) : (
        <ActiveSession
          remaining={remaining}
          expiresAt={ghost.expiresAt}
          start={ghost.indexer.data?.sessionStart ?? null}
          grantee={ghost.grantee}
          current={current}
          onChainLoading={ghost.onChain.isLoading}
          onChainError={ghost.onChain.isError}
          checkedAt={ghost.onChain.data?.fetchedAt ?? null}
          now={now}
          auto={auto}
          duration={duration}
          setDuration={setDuration}
          working={working}
          busy={busy !== null}
          onRenew={() => void run("renew")}
          onEnd={() => void run("end")}
        />
      )}

      {account && ghost.active ? (
        <Activity
          indexerConfigured={config.indexerUrl !== null}
          loading={ghost.indexer.isLoading}
          error={ghost.indexer.isError}
          activity={ghost.indexer.data?.activity ?? []}
          now={now}
        />
      ) : null}

      {account && others.length > 0 ? (
        <div className="mt-8 border-t border-rule pt-5">
          <h3 className="text-[15px] font-medium text-ink">Other keys you’ve authorized</h3>
          <p className="mt-1 text-meta text-graphite">
            These grants from your account are still live on chain but don’t belong to this browser’s active session. Revoke any you
            don’t recognise.
          </p>
          <ul className="mt-3 divide-y divide-rule">
            {others.map((delegate) => (
              <li key={delegate.grantee} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <Hex value={delegate.grantee} label="Grantee address" head={10} tail={6} />
                  <p className="text-meta text-graphite">
                    {delegate.grants.length} grant{delegate.grants.length === 1 ? "" : "s"}
                    {delegate.allowance ? " and a fee allowance" : ""},{" "}
                    {delegate.expiresAt === null ? "no expiry" : `ends ${formatTimestamp(delegate.expiresAt, now)}`}
                  </p>
                </div>
                <Button variant="destructive" size="sm" onClick={() => revokeOther(delegate)} disabled={busy !== null}>
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <details className="mt-8 border-t border-rule pt-4 text-[15px] text-graphite">
        <summary className="cursor-pointer text-sm font-medium text-ink">How the session works</summary>
        <ol className="mt-3 max-w-[70ch] list-decimal space-y-2 pl-5 leading-relaxed">
          <li>Your wallet signs a message bound to this site. InterwovenKit derives the session key from it and keeps it in memory only.</li>
          <li>
            Your wallet grants that key two things on chain: an x/authz CallAuthorization for EVM calls to the vault contract only, and an
            x/feegrant allowance so its transactions are paid from your GAS. Both expire.
          </li>
          <li>The key signs MsgExec transactions on your behalf. The chain checks the grant on every one and rejects anything outside it.</li>
        </ol>
        <p className="mt-3 max-w-[70ch] leading-relaxed">
          Because the grant names only the vault, the chain rejects any call from this key to another contract, including token contracts
          and GAS’s own ERC-20. Inside the vault it can call any function as you, and withdrawals always pay out to your wallet. The fee
          allowance has no spending cap of its own; it ends with the session.
        </p>
      </details>
    </section>
  );
}

function SessionState({ active, endingSoon, loading }: { active: boolean; endingSoon: boolean; loading: boolean }) {
  if (loading) return <span className="text-sm text-graphite">Checking…</span>;
  const level: StatusLevel = !active ? "info" : endingSoon ? "warn" : "pass";
  const text = !active ? "No active session" : endingSoon ? "Ending soon" : "Active";
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm", active ? "border-ink text-ink" : "border-dashed border-rule-strong text-graphite")}>
      <StatusIcon level={level} decorative />
      {text}
    </span>
  );
}

function Permissions({ delegate }: { delegate: Delegate | null }) {
  const scoped = delegate?.grants.some((g) => g.authorizationType === CALL_AUTHORIZATION) ?? false;
  const items: { level: StatusLevel; label: string; detail: string }[] = [
    { level: "pass", label: "Compound, deposit and withdraw in this vault", detail: "Without a wallet pop-up for each transaction." },
    scoped
      ? { level: "pass", label: "Nothing outside the listed contracts", detail: "The grant is a CallAuthorization." }
      : {
          level: "warn",
          label: "Call any other contract as you",
          detail: "That includes moving tokens, and GAS too, because on minievm GAS is also an ERC-20 contract.",
        },
    {
      level: "info",
      label: "No other kind of transaction",
      detail: "It can’t use MsgSend, stake, vote or create new grants. Only EVM calls are granted.",
    },
    { level: "info", label: "Fees come from your GAS", detail: "Through a fee allowance that only pays for MsgExec." },
  ];
  return (
    <ul className="mt-2 space-y-3">
      {items.map((item) => (
        <li key={item.label}>
          <StatusLine level={item.level} label={item.label} detail={item.detail} />
        </li>
      ))}
    </ul>
  );
}

type ActiveSessionProps = {
  remaining: number | null;
  expiresAt: number | null;
  start: number | null;
  grantee: string | undefined;
  current: Delegate | null;
  onChainLoading: boolean;
  onChainError: boolean;
  checkedAt: number | null;
  now: number;
  auto: ReturnType<typeof useAutoCompound>;
  duration: string;
  setDuration: (value: string) => void;
  working: "start" | "renew" | "end" | null;
  busy: boolean;
  onRenew: () => void;
  onEnd: () => void;
};

function ActiveSession(props: ActiveSessionProps) {
  const { config } = useApp();
  const { remaining, expiresAt, start, now } = props;
  const total = start !== null && expiresAt !== null ? expiresAt - start : null;
  const fraction = total && remaining !== null ? Math.min(Math.max(remaining / total, 0), 1) : null;
  const endingSoon = remaining !== null && remaining < 60_000;
  const checks = props.current ? assessDelegate(props.current, { vault: config.vaultAddress, now }) : [];

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div>
          <p className="text-sm text-graphite">{expiresAt === null ? "Session length" : "Time left"}</p>
          <p className="mt-1 font-expanded text-figure font-semibold tracking-tight text-ink tabular-nums">
            {expiresAt === null ? "Until revoked" : formatCountdown(remaining ?? 0)}
          </p>
        </div>
        <p className="text-meta text-graphite">
          {start !== null ? <>Started {formatTimestamp(start, now)}. </> : null}
          {expiresAt !== null ? <>Ends {formatTimestamp(expiresAt, now)}.</> : <>No expiry: end it yourself when you’re done.</>}
        </p>
      </div>
      {expiresAt !== null ? (
        <div
          className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-wash"
          role="progressbar"
          aria-label="Session time left"
          aria-valuemin={0}
          aria-valuemax={total !== null ? Math.round(total / 1000) : undefined}
          aria-valuenow={remaining !== null ? Math.max(Math.round(remaining / 1000), 0) : undefined}
          aria-valuetext={remaining !== null ? `${formatCountdown(remaining)} left` : undefined}
        >
          <div
            className={cn("h-full rounded-full transition-[width] duration-1000 ease-linear", endingSoon ? "bg-warning" : "bg-ink")}
            style={{ width: `${(fraction ?? 1) * 100}%` }}
          />
        </div>
      ) : null}

      <div className="mt-7 grid gap-8 lg:grid-cols-3">
        <div>
          <h3 className="text-[15px] font-medium text-ink">What it can do</h3>
          <Permissions delegate={props.current} />
        </div>

        <div>
          <h3 className="text-[15px] font-medium text-ink">Verified on chain</h3>
          <p className="mt-0.5 text-meta text-graphite">
            {props.checkedAt !== null ? <>Read from x/authz and x/feegrant {formatRelative(props.checkedAt, now)}.</> : "Reading x/authz and x/feegrant…"}
          </p>
          {props.onChainError ? (
            <StatusLine className="mt-3" level="fail" label="Couldn’t read the grants" detail="The REST endpoint didn’t respond. The session may still be active." />
          ) : props.onChainLoading ? (
            <Skeleton className="mt-3 h-24 w-full bg-wash" />
          ) : !props.current ? (
            <StatusLine
              className="mt-3"
              level="warn"
              label="No grant found for this session key"
              detail="InterwovenKit reports a session, but the chain has no matching grant. It may have just expired."
            />
          ) : (
            <ul className="mt-3 space-y-3">
              {checks.map((check) => (
                <li key={check.id}>
                  <StatusLine level={check.level} label={check.label} detail={check.detail} />
                </li>
              ))}
            </ul>
          )}
          {props.grantee ? (
            <p className="mt-3 flex flex-wrap items-center gap-1.5 text-meta text-graphite">
              Session key <Hex value={props.grantee} label="Session key address" head={10} tail={6} />
            </p>
          ) : null}
        </div>

        <AutoCompound auto={props.auto} now={now} />
      </div>

      <div className="mt-7 flex flex-wrap items-center gap-3 border-t border-rule pt-5">
        <Segmented value={props.duration} onChange={props.setDuration} options={DURATION_OPTIONS} label="Renewal length" />
        <Button variant="outline" size="sm" onClick={props.onRenew} disabled={props.working !== null || props.busy}>
          {props.working === "renew" ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Renew session
        </Button>
        <Button variant="destructive" size="sm" onClick={props.onEnd} disabled={props.working !== null || props.busy}>
          {props.working === "end" ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          End session now
        </Button>
        <p className="w-full text-meta text-graphite">
          Renewing replaces the grant with a fresh one in a single transaction. Ending it revokes both the grant and the fee allowance.
        </p>
      </div>
    </div>
  );
}

function AutoCompound({ auto, now }: { auto: ReturnType<typeof useAutoCompound>; now: number }) {
  const label = "Compound automatically";
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h3 id="auto-compound-label" className="text-[15px] font-medium text-ink">
          {label}
        </h3>
        <Switch.Root
          checked={auto.enabled}
          onCheckedChange={auto.setEnabled}
          aria-labelledby="auto-compound-label"
          className="relative h-6 w-11 shrink-0 rounded-full border border-rule-strong bg-wash transition-colors data-[state=checked]:border-ink data-[state=checked]:bg-ink"
        >
          <Switch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-sheet shadow-[0_0_0_1px_var(--rule-strong)] transition-transform data-[state=checked]:translate-x-[1.3rem]" />
        </Switch.Root>
      </div>
      <p className="mt-0.5 text-meta text-graphite">
        Only while this tab is open and the session lasts. Each run checks the same rules as the Compound button first.
      </p>
      <Segmented
        className="mt-3"
        value={String(auto.intervalMs)}
        onChange={(value) => auto.setIntervalMs(Number(value))}
        options={AUTO_COMPOUND_INTERVALS}
        label="How often"
      />
      <p className="mt-3 text-sm text-ink" aria-live="polite">
        {auto.running && auto.nextRunAt !== null
          ? `Next check in ${formatCountdown(auto.nextRunAt - now)}`
          : auto.running
            ? "Checking now…"
            : "Off"}
      </p>
      {auto.runs.length > 0 ? (
        <ul className="mt-2 space-y-1.5">
          {auto.runs.slice(0, 4).map((runItem: AutoCompoundRun) => (
            <li key={runItem.at} className="flex gap-2 text-meta text-graphite">
              <StatusIcon
                level={runItem.outcome === "compounded" ? "pass" : runItem.outcome === "skipped" ? "info" : runItem.outcome === "stopped" ? "warn" : "fail"}
                className="mt-px size-3.5"
                decorative
              />
              <span>
                <span className="text-ink tabular-nums">{formatTimestamp(runItem.at, now)}</span> {runItem.message}
                {runItem.height ? ` Block ${runItem.height.toLocaleString("en-US")}.` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Activity({
  indexerConfigured,
  loading,
  error,
  activity,
  now,
}: {
  indexerConfigured: boolean;
  loading: boolean;
  error: boolean;
  activity: GhostActivity[];
  now: number;
}) {
  return (
    <div className="mt-8 border-t border-rule pt-5">
      <h3 className="text-[15px] font-medium text-ink">What the session key has signed</h3>
      <p className="mt-0.5 text-meta text-graphite">From the rollup indexer, newest first. The key is the same for every session from this wallet on this site.</p>
      {!indexerConfigured ? (
        <StatusLine className="mt-3" level="info" label="Activity needs the indexer" detail="Set NEXT_PUBLIC_INDEXER_URL to see what the key has signed." />
      ) : error ? (
        <StatusLine className="mt-3" level="warn" label="The indexer didn’t respond" detail="The on-chain checks above don’t depend on it." />
      ) : loading ? (
        <Skeleton className="mt-3 h-16 w-full bg-wash" />
      ) : activity.length === 0 ? (
        <p className="mt-3 text-sm text-graphite">Nothing yet. Turn on automatic compounding, or use Compound now while the session is active.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm tabular-nums">
            <thead className="text-left text-meta text-graphite">
              <tr>
                <th className="py-2 pr-4 font-medium">When</th>
                <th className="py-2 pr-4 font-medium">Call</th>
                <th className="py-2 pr-4 font-medium">Result</th>
                <th className="py-2 pr-4 font-medium">Block</th>
                <th className="py-2 font-medium">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {activity.slice(0, 8).map((item) => (
                <tr key={item.txHash} className="border-t border-rule">
                  <td className="py-2 pr-4 text-graphite">{formatTimestamp(item.time, now)}</td>
                  <td className="py-2 pr-4 text-ink">
                    {item.calls.map((call) => `${call.fn}()${call.target === "vault" ? "" : call.target === "token" ? " on mUSDC" : " on another contract"}`).join(", ")}
                  </td>
                  <td className="py-2 pr-4">
                    <span className="inline-flex items-center gap-1.5">
                      <StatusIcon level={item.ok ? "pass" : "fail"} className="size-3.5" decorative />
                      {item.ok ? "Succeeded" : "Failed"}
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-graphite">{item.height.toLocaleString("en-US")}</td>
                  <td className="py-2">
                    <Hex value={item.txHash} label="Transaction hash" head={8} tail={6} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
